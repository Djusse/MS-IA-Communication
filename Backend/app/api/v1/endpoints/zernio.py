"""Connexion guidée à Zernio : une clé API, puis un clic par réseau social."""

from __future__ import annotations

from typing import Any, Literal, Optional
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import get_current_active_user
from app.core.config import settings
from app.core.db import get_db
from app.models.project import Project
from app.models.user import User
from app.models.video_version import VideoVersion
from app.services import zernio_accounts as accounts
from app.services.storage_service import PublicVideoURLUnavailable, storage_service
from app.services.zernio_client import ZernioAPIError, ZernioClient, ZernioConfigurationError

router = APIRouter()

Platform = Literal["tiktok", "linkedin"]


class ApiKeyRequest(BaseModel):
    api_key: str = Field(min_length=8, max_length=512)


class ProfileRequest(BaseModel):
    profile_id: str = Field(min_length=1, max_length=255)


class AttachRequest(BaseModel):
    account_id: Optional[str] = Field(default=None, max_length=255)
    organization_urn: Optional[str] = Field(default=None, max_length=255)


class TestRequest(BaseModel):
    content: str = Field(default="", max_length=3000)
    video_version_id: Optional[str] = None


def _http_error(exc: Exception) -> HTTPException:
    """Erreur lisible. Un refus Zernio ne doit jamais ressembler à une session
    CamerFlow expirée : un 401 renvoyé tel quel déconnecterait l'utilisateur."""
    if isinstance(exc, ZernioAPIError):
        return HTTPException(status_code=502, detail=accounts.explain(exc))
    return HTTPException(status_code=400, detail=str(exc))


_ZERNIO_ERRORS = (ZernioAPIError, ZernioConfigurationError, ValueError)


async def _overview(db: Session, user_id: str) -> dict[str, Any]:
    """État complet de la connexion, sans jamais exposer la clé API."""
    credential = accounts.get_credential(db, user_id)
    client = accounts.client_for_user(db, user_id)
    own_key = bool(credential and credential.api_key_cipher)
    result: dict[str, Any] = {
        "configured": client.is_configured,
        "key_source": "user" if own_key else "server" if client.is_configured else None,
        "key_hint": credential.key_hint if own_key else None,
        "server_key_available": accounts.server_key_available(),
        "profiles": [],
        "profile_id": credential.profile_id if credential else None,
        "error": None,
        "networks": {},
    }
    remote: list[dict[str, Any]] = []
    if client.is_configured:
        try:
            profiles = await client.list_profiles()
            result["profiles"] = [
                {
                    "id": accounts.identifier(profile),
                    "name": profile.get("name") or "Profil sans nom",
                    "is_default": bool(profile.get("isDefault")),
                    "account_count": profile.get("accountCount") or 0,
                }
                for profile in profiles
            ]
            known = {profile["id"] for profile in result["profiles"]}
            if result["profile_id"] not in known:
                result["profile_id"] = accounts.default_profile_id(profiles)
            remote = await client.list_accounts()
        except ZernioAPIError as exc:
            result["error"] = accounts.explain(exc)

    for platform in accounts.PLATFORMS:
        connection = accounts.get_connection(db, user_id, platform)
        ready, reason = accounts.readiness(connection)
        result["networks"][platform] = {
            "connection": _serialize(platform, connection),
            "ready": bool(client.is_configured and ready),
            "reason": reason,
            "available_accounts": [
                {
                    "id": accounts.identifier(account),
                    "name": account.get("displayName") or account.get("username") or "Compte",
                    "username": account.get("username"),
                    "picture": account.get("profilePicture"),
                    "usable": accounts.is_usable(account),
                }
                for account in remote
                if str(account.get("platform") or "").lower() == platform
            ],
        }
    return result


def _serialize(platform: str, connection: Any) -> Optional[dict[str, Any]]:
    if connection is None:
        return None
    if platform == "tiktok":
        handle = str(connection.tiktok_handle or "").lstrip("@")
        detail = f"@{handle}" if handle else None
        name = connection.display_name or detail or "Compte TikTok"
        organization = None
    else:
        name = connection.organization_name or "Page LinkedIn"
        detail = connection.display_name
        organization = connection.organization_urn
    return {
        "account_id": connection.account_id,
        "name": name,
        "detail": detail,
        "organization_urn": organization,
    }


@router.get("/overview")
async def get_overview(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    return await _overview(db, str(current_user.id))


@router.get("/readiness")
def get_readiness(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Version locale et immédiate de l'état, pour l'écran de publication."""
    user_id = str(current_user.id)
    configured = accounts.client_for_user(db, user_id).is_configured
    networks = {}
    for platform in accounts.PLATFORMS:
        connection = accounts.get_connection(db, user_id, platform)
        ready, reason = accounts.readiness(connection)
        networks[platform] = {
            "connection": _serialize(platform, connection),
            "ready": bool(configured and ready),
            "reason": reason,
        }
    return {"configured": configured, "networks": networks}


@router.put("/key")
async def save_key(
    request: ApiKeyRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Vérifie la clé auprès de Zernio puis l'enregistre chiffrée."""
    try:
        await accounts.save_api_key(db, str(current_user.id), request.api_key.strip())
    except _ZERNIO_ERRORS as exc:
        raise _http_error(exc) from exc
    return await _overview(db, str(current_user.id))


@router.delete("/key")
async def delete_key(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    accounts.forget_api_key(db, str(current_user.id))
    return await _overview(db, str(current_user.id))


@router.put("/profile")
async def choose_profile(
    request: ProfileRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    accounts.select_profile(db, str(current_user.id), request.profile_id)
    return await _overview(db, str(current_user.id))


def _callback_url(requested: Optional[str]) -> Optional[str]:
    """Adresse de retour, limitée à la page de rappel de CamerFlow.

    Le navigateur fournit sa propre adresse : la fenêtre revient ainsi toujours
    sur le site d'où elle a été ouverte, sans réglage côté serveur.
    """
    if not requested:
        return settings.OAUTH_REDIRECT_URI
    parsed = urlparse(requested)
    if parsed.scheme not in {"http", "https"} or parsed.path != "/auth/callback":
        raise HTTPException(status_code=422, detail="Adresse de retour invalide")
    return requested


@router.get("/{platform}/connect")
async def connect(
    platform: Platform,
    redirect_url: Optional[str] = Query(None, max_length=500),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """URL d'autorisation à ouvrir dans une fenêtre."""
    user_id = str(current_user.id)
    client = accounts.client_for_user(db, user_id)
    credential = accounts.get_credential(db, user_id)
    callback = _callback_url(redirect_url)
    try:
        profile_id = credential.profile_id if credential else None
        if not profile_id:
            profile_id = accounts.default_profile_id(await client.list_profiles())
        if not profile_id:
            raise ValueError("Créez d'abord un profil dans Zernio, puis réessayez.")
        return {
            "auth_url": await client.get_connect_url(
                platform, profile_id=profile_id, redirect_uri=callback
            )
        }
    except _ZERNIO_ERRORS as exc:
        raise _http_error(exc) from exc


@router.post("/{platform}/attach")
async def attach(
    platform: Platform,
    request: AttachRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Rattache un compte déjà autorisé dans Zernio.

    Sans ``account_id``, le seul compte disponible est choisi ; s'il y en a
    plusieurs, la liste est renvoyée. Même logique pour les pages LinkedIn.
    """
    user_id = str(current_user.id)
    client = accounts.client_for_user(db, user_id)
    try:
        candidates = [
            account
            for account in await client.list_accounts()
            if str(account.get("platform") or "").lower() == platform
        ]
        if request.account_id:
            candidates = [
                item for item in candidates if accounts.identifier(item) == request.account_id
            ]
        elif len(candidates) > 1:
            return {"status": "choose_account", "overview": await _overview(db, user_id)}
        if not candidates:
            raise HTTPException(
                status_code=404,
                detail="Aucun compte autorisé trouvé dans Zernio. Relancez la connexion.",
            )
        account = candidates[0]

        if platform == "tiktok":
            await accounts.attach_tiktok(db, user_id, client, account)
        else:
            organizations = await client.get_linkedin_organizations(
                account_id=accounts.identifier(account)
            )
            pages = [
                {"urn": accounts.organization_urn(item), "name": accounts.organization_name(item)}
                for item in organizations
            ]
            if request.organization_urn:
                organizations = [
                    item
                    for item in organizations
                    if accounts.organization_urn(item) == request.organization_urn
                ]
            if not organizations:
                raise HTTPException(
                    status_code=404,
                    detail="Ce compte LinkedIn n'administre aucune page entreprise.",
                )
            if len(organizations) > 1:
                return {
                    "status": "choose_page",
                    "account_id": accounts.identifier(account),
                    "pages": pages,
                }
            await accounts.attach_linkedin(db, user_id, client, account, organizations[0])
    except _ZERNIO_ERRORS as exc:
        raise _http_error(exc) from exc
    return {"status": "connected", "overview": await _overview(db, user_id)}


@router.post("/{platform}/refresh")
async def refresh(
    platform: Platform,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Relit les droits de publication du compte rattaché."""
    user_id = str(current_user.id)
    connection = _required_connection(db, user_id, platform)
    try:
        await accounts.refresh_rights(db, accounts.client_for_user(db, user_id), connection)
    except _ZERNIO_ERRORS as exc:
        raise _http_error(exc) from exc
    return await _overview(db, user_id)


@router.delete("/{platform}")
async def disconnect(
    platform: Platform,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    accounts.disconnect(db, str(current_user.id), platform)
    return await _overview(db, str(current_user.id))


@router.post("/{platform}/test")
async def test_publication(
    platform: Platform,
    request: TestRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Fait valider une publication par Zernio sans rien publier."""
    user_id = str(current_user.id)
    connection = _required_connection(db, user_id, platform)
    client: ZernioClient = accounts.client_for_user(db, user_id)
    video_url = None
    if request.video_version_id:
        video_url = await _public_video_url(db, user_id, request.video_version_id)
    try:
        if platform == "tiktok":
            if not video_url:
                raise ValueError("Choisissez une vidéo à tester.")
            await client.dry_run_post(
                account_id=connection.account_id,
                video_url=video_url,
                caption=request.content,
                is_aigc=True,
            )
        else:
            if not video_url and not request.content.strip():
                raise ValueError("Écrivez un message ou choisissez une vidéo à tester.")
            await client.dry_run_linkedin_post(
                account_id=connection.account_id,
                organization_urn=connection.organization_urn,
                content=request.content,
                video_url=video_url,
            )
    except _ZERNIO_ERRORS as exc:
        raise _http_error(exc) from exc
    return {"success": True}


def _required_connection(db: Session, user_id: str, platform: str) -> Any:
    connection = accounts.get_connection(db, user_id, platform)
    if connection is None:
        raise HTTPException(status_code=404, detail="Aucun compte connecté pour ce réseau")
    return connection


async def _public_video_url(db: Session, user_id: str, version_id: str) -> str:
    query = (
        db.query(VideoVersion)
        .join(Project)
        .filter(Project.user_id == user_id)
    )
    video = query.filter(VideoVersion.uuid == version_id).first()
    if video is None and version_id.isdigit():
        video = query.filter(VideoVersion.id == int(version_id)).first()
    if video is None or not video.video_url:
        raise HTTPException(status_code=404, detail="Vidéo introuvable")
    try:
        return await storage_service.get_verified_public_video_url(video.video_url)
    except PublicVideoURLUnavailable as exc:
        raise HTTPException(
            status_code=422,
            detail=f"Cette vidéo n'est pas accessible depuis Internet : {exc}",
        ) from exc
