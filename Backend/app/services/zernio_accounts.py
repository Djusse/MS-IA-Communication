"""Rattachement d'un compte Zernio à un utilisateur CamerFlow.

L'utilisateur colle sa clé API puis autorise ses réseaux. Tout le reste
(identifiants de profil et de compte, pages LinkedIn, droits de publication) est
lu dans Zernio : personne n'a d'identifiant technique à recopier.
"""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Any, Mapping, Optional

from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.zernio import (
    ZernioCredential,
    ZernioLinkedInConnection,
    ZernioTikTokConnection,
)
from app.services.zernio_client import ZernioAPIError, ZernioClient, zernio_client

logger = logging.getLogger(__name__)

PLATFORMS = ("tiktok", "linkedin")
_CONNECTIONS = {"tiktok": ZernioTikTokConnection, "linkedin": ZernioLinkedInConnection}


# ---------------------------------------------------------------------------
# Clé API et profil
# ---------------------------------------------------------------------------


def get_credential(db: Session, user_id: str) -> Optional[ZernioCredential]:
    return db.query(ZernioCredential).filter(ZernioCredential.user_id == user_id).first()


def client_for_user(db: Session, user_id: str) -> ZernioClient:
    """Client utilisant la clé de l'utilisateur, ou celle du serveur à défaut."""
    from app.services.oauth_service import oauth_manager

    credential = get_credential(db, user_id)
    if credential is None or not credential.api_key_cipher:
        return zernio_client
    return ZernioClient(api_key=oauth_manager.decrypt_token(credential.api_key_cipher))


def _credential_for_update(db: Session, user_id: str) -> ZernioCredential:
    credential = get_credential(db, user_id)
    if credential is None:
        credential = ZernioCredential(user_id=user_id)
        db.add(credential)
    return credential


async def save_api_key(db: Session, user_id: str, api_key: str) -> None:
    """Vérifie la clé auprès de Zernio puis l'enregistre chiffrée."""
    from app.services.oauth_service import oauth_manager

    profiles = await ZernioClient(api_key=api_key).list_profiles()
    credential = _credential_for_update(db, user_id)
    credential.api_key_cipher = oauth_manager.encrypt_token(api_key)
    credential.key_hint = api_key[-4:]
    known = {identifier(profile) for profile in profiles}
    if credential.profile_id not in known:
        credential.profile_id = default_profile_id(profiles)
        # Les comptes rattachés venaient d'un autre workspace.
        for platform in PLATFORMS:
            disconnect(db, user_id, platform, commit=False)
    db.commit()


def forget_api_key(db: Session, user_id: str) -> None:
    credential = get_credential(db, user_id)
    if credential is not None:
        db.delete(credential)
    for platform in PLATFORMS:
        disconnect(db, user_id, platform, commit=False)
    db.commit()


def select_profile(db: Session, user_id: str, profile_id: str) -> None:
    _credential_for_update(db, user_id).profile_id = profile_id
    db.commit()


def default_profile_id(profiles: list[dict[str, Any]]) -> Optional[str]:
    if not profiles:
        return None
    default = next((item for item in profiles if item.get("isDefault")), profiles[0])
    return identifier(default) or None


# ---------------------------------------------------------------------------
# Lecture des objets Zernio
# ---------------------------------------------------------------------------


def identifier(item: Mapping[str, Any]) -> str:
    return str(item.get("id") or "")


def account_profile_id(account: Mapping[str, Any]) -> str:
    return str(account.get("profileId") or "")


def organization_urn(organization: Mapping[str, Any]) -> str:
    if organization.get("urn"):
        return str(organization["urn"])
    return f"urn:li:organization:{organization['id']}" if organization.get("id") else ""


def organization_name(organization: Mapping[str, Any]) -> str:
    return str(organization.get("name") or "")


def is_usable(account: Mapping[str, Any]) -> bool:
    return account.get("isActive") is not False and not account.get("needsReconnection")


# ---------------------------------------------------------------------------
# Connexions
# ---------------------------------------------------------------------------


def get_connection(db: Session, user_id: str, platform: str) -> Any:
    model = _CONNECTIONS[platform]
    return (
        db.query(model)
        .filter(model.user_id == user_id, model.connection_status == "CONNECTED")
        .order_by(model.updated_at.desc())
        .first()
    )


def disconnect(db: Session, user_id: str, platform: str, *, commit: bool = True) -> None:
    model = _CONNECTIONS[platform]
    db.query(model).filter(model.user_id == user_id).update(
        {"connection_status": "DISCONNECTED"}, synchronize_session="fetch"
    )
    if commit:
        db.commit()


def _activate(db: Session, user_id: str, platform: str, **key: str) -> Any:
    """Active une connexion et désactive les autres du même réseau."""
    model = _CONNECTIONS[platform]
    disconnect(db, user_id, platform, commit=False)
    connection = db.query(model).filter_by(user_id=user_id, **key).first()
    if connection is None:
        connection = model(user_id=user_id, **key)
        db.add(connection)
    connection.connection_status = "CONNECTED"
    connection.last_error = None
    return connection


async def attach_tiktok(
    db: Session, user_id: str, client: ZernioClient, account: Mapping[str, Any]
) -> ZernioTikTokConnection:
    connection = _activate(db, user_id, "tiktok", profile_id=account_profile_id(account))
    connection.account_id = identifier(account)
    connection.tiktok_handle = account.get("username")
    connection.display_name = account.get("displayName") or account.get("username")
    connection.creator_info = None
    connection.creator_info_synced_at = None
    db.commit()
    await refresh_rights(db, client, connection)
    return connection


async def attach_linkedin(
    db: Session,
    user_id: str,
    client: ZernioClient,
    account: Mapping[str, Any],
    organization: Mapping[str, Any],
) -> ZernioLinkedInConnection:
    connection = _activate(
        db, user_id, "linkedin", organization_urn=organization_urn(organization)
    )
    connection.profile_id = account_profile_id(account)
    connection.account_id = identifier(account)
    connection.organization_name = organization_name(organization) or None
    connection.display_name = account.get("displayName") or account.get("username")
    connection.account_health = None
    connection.account_health_synced_at = None
    db.commit()
    await refresh_rights(db, client, connection)
    return connection


async def refresh_rights(db: Session, client: ZernioClient, connection: Any) -> None:
    """Relit les droits de publication. Un échec est noté sans tout annuler."""
    try:
        if isinstance(connection, ZernioTikTokConnection):
            connection.creator_info = await client.get_tiktok_creator_info(
                account_id=connection.account_id
            )
            connection.creator_info_synced_at = datetime.utcnow()
        else:
            connection.account_health = await client.get_account_health(
                account_id=connection.account_id
            )
            connection.account_health_synced_at = datetime.utcnow()
        connection.last_error = None
    except ZernioAPIError as exc:
        logger.warning("Droits Zernio non lus pour %s : %s", connection.account_id, exc)
        connection.last_error = str(exc)
    db.commit()


def readiness(connection: Any) -> tuple[bool, Optional[str]]:
    """Indique si la publication réelle est possible, et sinon pourquoi."""
    if connection is None:
        return False, None
    if isinstance(connection, ZernioTikTokConnection):
        if not connection.account_id:
            return False, "Le compte TikTok n'est pas identifié. Reconnectez-le."
        if not isinstance(connection.creator_info, dict):
            return False, connection.last_error or "Les droits TikTok n'ont pas encore été vérifiés."
        try:
            ZernioClient.validate_public_tiktok_capabilities(connection.creator_info)
        except ZernioAPIError as exc:
            return False, str(exc)
        return True, None

    health = connection.account_health
    can_post = health.get("canPost") if isinstance(health, dict) else None
    # Tous les comptes n'exposent pas leur état : seule une réponse explicitement
    # négative bloque la page choisie.
    if can_post is False:
        return False, "Zernio indique que ce compte ne peut pas publier sur cette page."
    return bool(connection.account_id and connection.organization_urn), None


def explain(exc: ZernioAPIError) -> str:
    """Traduit une erreur Zernio en consigne compréhensible."""
    if exc.code in {"reconnect_required", "account_reconnect_required"}:
        return "Zernio a perdu l'accès à ce compte. Reconnectez-le."
    if exc.code == "account_parked":
        return "Ce compte est mis en pause dans Zernio. Réactivez-le là-bas, puis réessayez."
    # Un 401 peut aussi venir du réseau social : seul celui de Zernio vise la clé.
    if exc.status_code == 401 and exc.code != "platform_api_error":
        return "Zernio refuse cette clé API. Copiez-la à nouveau depuis Zernio, rubrique API."
    if exc.reason == "free_tier_exceeded":
        return (
            "Le forfait gratuit Zernio est plein. Utilisez un compte déjà connecté, "
            "ou libérez une place dans Zernio."
        )
    if exc.code == "analytics_addon_required" or exc.code == "feature_not_available":
        return "Votre forfait Zernio ne donne pas accès à cette fonction."
    if exc.status_code == 402:
        return "Zernio demande de régulariser l'abonnement de ce workspace avant de continuer."
    if exc.code == "insufficient_permissions":
        return "Cette clé API n'a pas les droits nécessaires. Créez une clé avec accès complet."
    if exc.code == "profile_not_found":
        return "Ce profil n'existe plus dans Zernio. Choisissez-en un autre."
    if exc.status_code == 429:
        return "Zernio reçoit trop de demandes. Réessayez dans une minute."
    return str(exc)


def server_key_available() -> bool:
    return bool(settings.ZERNIO_API_KEY)
