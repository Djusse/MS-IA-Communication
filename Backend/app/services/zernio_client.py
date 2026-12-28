"""Client HTTP asynchrone pour la publication via Zernio (API v2).

La clé API vient de l'utilisateur (voir ``zernio_accounts``) ou, à défaut, de la
configuration backend. Ce module ne doit
jamais être importé par le frontend et ne contient aucun mode de simulation local :
le choix SIMULATION/REAL_ALLOWED est appliqué par le service Pipeline avant tout
appel à ce client.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Mapping, Optional, Sequence
from urllib.parse import urljoin, urlparse
from uuid import uuid4

import httpx

from app.core.config import ZERNIO_API_V2_URL, settings

logger = logging.getLogger(__name__)


def current_base_url(url: str) -> str:
    """Adresse de l'API v2, même si un ancien fichier .env vise encore la v1.

    Les deux versions n'ont ni les mêmes routes ni les mêmes champs : ce client
    ne sait plus parler à la v1.
    """
    if urlparse(url).path.rstrip("/").endswith("/api/v1"):
        logger.warning("ZERNIO_BASE_URL vise l'ancienne API v1 : la v2 est utilisée à la place")
        return ZERNIO_API_V2_URL
    return url


class ZernioConfigurationError(RuntimeError):
    """Configuration backend insuffisante pour appeler Zernio."""


class ZernioAPIError(RuntimeError):
    """Erreur normalisée renvoyée par l'API Zernio."""

    def __init__(
        self,
        message: str,
        *,
        status_code: Optional[int] = None,
        payload: Any = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.payload = payload

    @property
    def _body(self) -> Mapping[str, Any]:
        """Objet ``error`` commun à toutes les erreurs de l'API v2."""
        body = self.payload.get("error") if isinstance(self.payload, Mapping) else None
        return body if isinstance(body, Mapping) else {}

    @property
    def code(self) -> str:
        return str(self._body.get("code") or "")

    @property
    def reason(self) -> str:
        details = self._body.get("details")
        return str(details.get("reason") or "") if isinstance(details, Mapping) else ""

    @property
    def retryable(self) -> bool:
        return self._body.get("retryable") is True


class _RetryableError(Exception):
    """Échec passager : la même requête peut aboutir un peu plus tard."""

    def __init__(self, error: ZernioAPIError, retry_after: Optional[float] = None) -> None:
        super().__init__(str(error))
        self.error = error
        self.retry_after = retry_after


@dataclass(frozen=True)
class ZernioPostResult:
    """Réponse normalisée de création ou de suivi d'un post Zernio."""

    post_id: Optional[str]
    status: str
    post_url: Optional[str]
    raw: dict[str, Any]
    published_at: Optional[str] = None
    error: Optional[str] = None


class ZernioClient:
    """Accès minimal et typé aux endpoints Zernio nécessaires à CamerFlow."""

    TIKTOK_PUBLIC_PRIVACY = "PUBLIC_TO_EVERYONE"
    TIKTOK_MEDIA_TYPE = "video"
    SUCCESS_CREATE_STATUS_CODES = frozenset({200, 201, 202})
    FAILED_STATUSES = frozenset({"failed", "error", "cancelled"})
    PAGE_SIZE = 100
    MAX_PAGES = 20
    # Attente avant de renvoyer une création dont on ignore l'issue.
    RETRY_DELAYS_SECONDS = (2.0, 5.0)
    MAX_RETRY_AFTER_SECONDS = 30.0

    def __init__(
        self,
        *,
        api_key: Optional[str] = None,
        base_url: Optional[str] = None,
        timeout_seconds: Optional[float] = None,
    ) -> None:
        self.api_key = api_key if api_key is not None else settings.ZERNIO_API_KEY
        configured_base_url = current_base_url(base_url or settings.ZERNIO_BASE_URL)
        self.base_url = configured_base_url.rstrip("/") + "/"
        self.timeout_seconds = timeout_seconds or settings.ZERNIO_TIMEOUT_SECONDS

    @property
    def is_configured(self) -> bool:
        """Indique si la clé API est présente sans révéler sa valeur."""
        return bool(self.api_key and self.base_url)

    def _require_configuration(self) -> None:
        if not self.api_key:
            raise ZernioConfigurationError(
                "Zernio n'est pas configuré : ZERNIO_API_KEY est absent"
            )
        if not self.base_url:
            raise ZernioConfigurationError(
                "Zernio n'est pas configuré : ZERNIO_BASE_URL est absent"
            )

    def _url(self, path: str) -> str:
        return urljoin(self.base_url, path.lstrip("/"))

    async def get_connect_url(
        self,
        platform: str,
        *,
        profile_id: str,
        redirect_uri: Optional[str] = None,
    ) -> str:
        """Ouvre une connexion et renvoie la page d'autorisation du réseau.

        ``hostedSelection`` laisse Zernio présenter ses propres choix (page
        LinkedIn…) : la fenêtre revient chez nous une fois le compte relié.
        """
        if not profile_id or not profile_id.strip():
            raise ValueError("profile_id Zernio obligatoire")

        body: dict[str, Any] = {
            "platform": platform,
            "profileId": profile_id.strip(),
        }
        if redirect_uri and redirect_uri.strip():
            body["redirectUrl"] = redirect_uri.strip()
            body["hostedSelection"] = True
            body["singleSelection"] = True
        _, payload = await self._request("POST", "connections", payload=body)
        auth_url = payload.get("authUrl") if isinstance(payload, Mapping) else None
        if not isinstance(auth_url, str) or not auth_url.strip():
            raise ZernioAPIError(
                f"Zernio n'a pas retourné authUrl pour la connexion {platform}",
                payload=payload,
            )
        return auth_url.strip()

    async def _list(
        self,
        path: str,
        params: Optional[Mapping[str, Any]] = None,
    ) -> list[dict[str, Any]]:
        """Lit une collection entière en suivant le curseur de pagination."""
        query: dict[str, Any] = {"limit": self.PAGE_SIZE, **(params or {})}
        collected: list[dict[str, Any]] = []
        for _ in range(self.MAX_PAGES):
            _, payload = await self._request("GET", path, params=query)
            items = payload.get("data") if isinstance(payload, Mapping) else None
            if not isinstance(items, list):
                raise ZernioAPIError(f"Réponse {path} Zernio invalide", payload=payload)
            collected += [dict(item) for item in items if isinstance(item, Mapping)]
            cursor = (payload.get("pagination") or {}).get("nextCursor")
            if not cursor:
                break
            query = {**query, "cursor": cursor}
        return collected

    async def list_profiles(self) -> list[dict[str, Any]]:
        """Liste les profils du workspace ; sert aussi à vérifier une clé API."""
        return await self._list("profiles", {"include": "accounts"})

    async def list_accounts(
        self,
        *,
        profile_id: Optional[str] = None,
    ) -> list[dict[str, Any]]:
        """Liste les comptes sociaux déjà connectés au workspace Zernio."""
        params = {"profileId": profile_id.strip()} if profile_id and profile_id.strip() else None
        return await self._list("accounts", params)

    async def get_linkedin_organizations(
        self,
        *,
        account_id: str,
    ) -> list[dict[str, Any]]:
        """Liste les pages entreprise administrables par le compte LinkedIn."""
        if not account_id or not account_id.strip():
            raise ValueError("account_id LinkedIn Zernio obligatoire")
        path = f"accounts/{account_id.strip()}/destinations"
        try:
            # Zernio garde une copie de la liste : on lui demande de la relire,
            # sinon une page créée depuis la connexion manquerait.
            destinations = await self._list(path, {"refresh": "true"})
        except ZernioAPIError as exc:
            if exc.status_code != 429:
                raise
            destinations = await self._list(path)
        # Le profil personnel figure aussi dans la liste.
        return [item for item in destinations if item.get("kind") == "organization"]

    async def get_post_metrics(self, post_ids: Sequence[str]) -> list[dict[str, Any]]:
        """Résultats (vues, mentions J'aime…) des posts, au plus 100 par appel."""
        if not post_ids:
            return []
        today = datetime.now(timezone.utc).date()
        return await self._list(
            "metrics/posts",
            {
                "postId": ",".join(post_ids),
                "metrics": "views,impressions,likes,comments,shares",
                "fromDate": (today - timedelta(days=365)).isoformat(),
                "toDate": today.isoformat(),
            },
        )

    async def get_account_health(self, *, account_id: str) -> dict[str, Any]:
        """Récupère les capacités courantes d'un compte Zernio."""
        if not account_id or not account_id.strip():
            raise ValueError("account_id Zernio obligatoire")
        _, payload = await self._request(
            "GET",
            f"accounts/{account_id.strip()}/health",
        )
        if not isinstance(payload, dict):
            raise ZernioAPIError("Réponse account health Zernio invalide", payload=payload)
        return payload

    @staticmethod
    def _json_or_text(response: httpx.Response) -> Any:
        try:
            return response.json()
        except ValueError:
            return response.text

    @classmethod
    def _extract_error_message(cls, payload: Any) -> Optional[str]:
        """Extrait un message utile des différentes réponses d'erreur Zernio."""
        if isinstance(payload, Mapping):
            for key in (
                "errorMessage",
                "message",
                "detail",
                "reason",
                "failureReason",
                "error",
                "errors",
            ):
                value = payload.get(key)
                if value in (None, "", [], {}):
                    continue
                message = cls._extract_error_message(value)
                if message:
                    return message
            return None

        if isinstance(payload, list):
            messages = [
                message
                for item in payload
                if (message := cls._extract_error_message(item))
            ]
            return "; ".join(messages) if messages else None

        if isinstance(payload, str) and payload.strip():
            return payload.strip()
        return None

    @classmethod
    def _error_message(cls, payload: Any, status_code: int) -> str:
        return cls._extract_error_message(payload) or f"Erreur Zernio HTTP {status_code}"

    async def _request(
        self,
        method: str,
        path: str,
        *,
        params: Optional[Mapping[str, Any]] = None,
        payload: Optional[Mapping[str, Any]] = None,
        idempotency_key: Optional[str] = None,
    ) -> tuple[int, Any]:
        """Appelle Zernio.

        Avec ``idempotency_key``, une requête sans réponse est renvoyée avec la
        même clé : Zernio reconnaît la répétition et ne crée pas de doublon.
        """
        self._require_configuration()
        delays = self.RETRY_DELAYS_SECONDS if idempotency_key else ()
        for attempt in range(len(delays) + 1):
            try:
                return await self._send(
                    method, path, params=params, payload=payload, idempotency_key=idempotency_key
                )
            except _RetryableError as failure:
                if attempt == len(delays):
                    raise failure.error from failure.__cause__
                wait = failure.retry_after if failure.retry_after is not None else delays[attempt]
                if wait > self.MAX_RETRY_AFTER_SECONDS:
                    raise failure.error from failure.__cause__
                logger.warning("Zernio %s %s : nouvel essai dans %s s (%s)", method, path, wait, failure.error)
                await asyncio.sleep(wait)
        raise AssertionError("boucle Zernio sans issue")

    async def _send(
        self,
        method: str,
        path: str,
        *,
        params: Optional[Mapping[str, Any]],
        payload: Optional[Mapping[str, Any]],
        idempotency_key: Optional[str],
    ) -> tuple[int, Any]:
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Accept": "application/json",
        }
        if payload is not None:
            headers["Content-Type"] = "application/json"
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key

        try:
            async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
                response = await client.request(
                    method,
                    self._url(path),
                    headers=headers,
                    params=params,
                    json=payload,
                )
        except httpx.TimeoutException as exc:
            message = "Zernio n'a pas répondu à temps."
            if idempotency_key:
                message += " La publication a pu partir : vérifiez dans Zernio avant de la relancer."
            raise _RetryableError(ZernioAPIError(message)) from exc
        except httpx.HTTPError as exc:
            raise _RetryableError(ZernioAPIError(f"Connexion Zernio impossible : {exc}")) from exc

        response_payload = self._json_or_text(response)
        if response.status_code >= 400:
            error = ZernioAPIError(
                self._error_message(response_payload, response.status_code),
                status_code=response.status_code,
                payload=response_payload,
            )
            # « idempotency_conflict » : le premier envoi est encore en cours.
            if error.retryable or error.code == "idempotency_conflict" or response.status_code in {429, 503}:
                retry_after = response.headers.get("Retry-After", "")
                raise _RetryableError(error, float(retry_after) if retry_after.isdigit() else None)
            raise error
        return response.status_code, response_payload

    async def get_tiktok_creator_info(
        self,
        *,
        account_id: str,
        media_type: str = TIKTOK_MEDIA_TYPE,
    ) -> dict[str, Any]:
        """Récupère les capacités TikTok du compte Zernio connecté."""
        if not account_id:
            raise ValueError("account_id Zernio obligatoire pour creator-info")
        _, payload = await self._request(
            "GET",
            f"accounts/{account_id}/publishing-limits",
            params={"mediaType": media_type},
        )
        if not isinstance(payload, dict):
            raise ZernioAPIError("Réponse creator-info Zernio invalide", payload=payload)
        return payload

    @classmethod
    def validate_public_tiktok_capabilities(
        cls,
        creator_info: Mapping[str, Any],
        *,
        publishing_now: bool = False,
    ) -> None:
        """Refuse une publication publique si TikTok ne l'autorise pas.

        ``canPostMore`` ne décrit que l'instant présent : il est ignoré, sauf
        juste avant un envoi, pour ne pas afficher le compte comme inutilisable.
        """
        allowed_values = creator_info.get("privacyLevels")

        if isinstance(allowed_values, list):
            normalized = {
                str(item.get("value") if isinstance(item, Mapping) else item)
                for item in allowed_values
            }
            if cls.TIKTOK_PUBLIC_PRIVACY not in normalized:
                raise ZernioAPIError(
                    "Le compte TikTok Zernio n'autorise pas la visibilité publique"
                )

        if publishing_now and creator_info.get("canPostMore") is False:
            raise ZernioAPIError(
                "TikTok bloque momentanément les envois de ce compte. Réessayez plus tard."
            )

    @classmethod
    def build_tiktok_post_payload(
        cls,
        *,
        account_id: str,
        video_url: str,
        caption: str,
        title: Optional[str] = None,
        is_aigc: Optional[bool] = None,
    ) -> dict[str, Any]:
        """Construit le payload TikTok public documenté par Zernio."""
        if not account_id:
            raise ValueError("account_id Zernio obligatoire pour publier sur TikTok")
        if not video_url or not video_url.lower().startswith("https://"):
            raise ValueError(
                "Zernio exige une URL vidéo HTTPS directement téléchargeable"
            )

        tiktok_settings: dict[str, Any] = {
            "privacyLevel": cls.TIKTOK_PUBLIC_PRIVACY,
            "allowComment": True,
            "allowDuet": True,
            "allowStitch": True,
            "contentPreviewConfirmed": True,
            "expressConsentGiven": True,
        }
        if is_aigc is not None:
            tiktok_settings["videoMadeWithAi"] = bool(is_aigc)

        # L'API v2 refuse tout champ qu'elle ne connaît pas (« unknown_field »).
        payload: dict[str, Any] = {
            "title": title or "Vidéo générée par CamerFlow",
            "content": caption or "",
            "mediaItems": [
                {
                    "type": "video",
                    "url": video_url,
                    "mimeType": "video/mp4",
                }
            ],
            "platforms": [
                {
                    "platform": "tiktok",
                    "accountId": account_id,
                    "platformOptions": tiktok_settings,
                }
            ],
            "publishNow": True,
        }
        return payload

    @staticmethod
    def _validate_linkedin_target(
        account_id: str,
        organization_urn: str,
    ) -> tuple[str, str]:
        account = (account_id or "").strip()
        organization = (organization_urn or "").strip()
        if not account:
            raise ValueError("account_id LinkedIn Zernio obligatoire")
        if not organization.startswith("urn:li:organization:"):
            raise ValueError(
                "organizationUrn LinkedIn obligatoire au format "
                "urn:li:organization:123456"
            )
        return account, organization

    @classmethod
    def build_linkedin_post_payload(
        cls,
        *,
        account_id: str,
        organization_urn: str,
        content: str,
        video_url: Optional[str] = None,
    ) -> dict[str, Any]:
        """Construit un post LinkedIn destiné explicitement à une entreprise."""
        account, organization = cls._validate_linkedin_target(
            account_id,
            organization_urn,
        )
        payload: dict[str, Any] = {
            "content": content or "",
            "platforms": [
                {
                    "platform": "linkedin",
                    "accountId": account,
                    "platformOptions": {
                        "organizationUrn": organization,
                    },
                }
            ],
            "publishNow": True,
        }
        if video_url is not None:
            if not video_url.lower().startswith("https://"):
                raise ValueError(
                    "Zernio exige une URL vidéo HTTPS directement téléchargeable"
                )
            payload["mediaItems"] = [
                {
                    "type": "video",
                    "url": video_url,
                    "mimeType": "video/mp4",
                }
            ]
        return payload

    async def dry_run_linkedin_post(
        self,
        *,
        account_id: str,
        organization_urn: str,
        content: str,
        video_url: Optional[str] = None,
    ) -> dict[str, Any]:
        payload = self.build_linkedin_post_payload(
            account_id=account_id,
            organization_urn=organization_urn,
            content=content,
            video_url=video_url,
        )
        return await self._validate_post(payload)

    async def create_linkedin_post(
        self,
        *,
        account_id: str,
        organization_urn: str,
        content: str,
        video_url: Optional[str] = None,
    ) -> ZernioPostResult:
        payload = self.build_linkedin_post_payload(
            account_id=account_id,
            organization_urn=organization_urn,
            content=content,
            video_url=video_url,
        )
        return await self._create_post(payload, platform="linkedin", label="LinkedIn")

    async def dry_run_post(
        self,
        *,
        account_id: str,
        video_url: str,
        caption: str,
        title: Optional[str] = None,
        is_aigc: Optional[bool] = None,
    ) -> dict[str, Any]:
        """Valide le post auprès de Zernio sans le publier."""
        payload = self.build_tiktok_post_payload(
            account_id=account_id,
            video_url=video_url,
            caption=caption,
            title=title,
            is_aigc=is_aigc,
        )
        return await self._validate_post(payload)

    async def create_tiktok_post(
        self,
        *,
        account_id: str,
        video_url: str,
        caption: str,
        title: Optional[str] = None,
        is_aigc: Optional[bool] = None,
    ) -> ZernioPostResult:
        """Crée une publication TikTok publique via Zernio."""
        payload = self.build_tiktok_post_payload(
            account_id=account_id,
            video_url=video_url,
            caption=caption,
            title=title,
            is_aigc=is_aigc,
        )
        return await self._create_post(payload, platform="tiktok", label="TikTok")

    async def _validate_post(self, payload: Mapping[str, Any]) -> dict[str, Any]:
        """Fait contrôler un post par Zernio sans rien créer.

        Un post refusé revient en HTTP 200 avec ``valid: false`` : il faut lire
        la réponse, le code HTTP ne suffit pas.
        """
        _, report = await self._request("POST", "posts/validations", payload=payload)
        if not isinstance(report, dict) or "valid" not in report:
            raise ZernioAPIError("Réponse de validation Zernio invalide", payload=report)
        if not report["valid"]:
            reasons = [
                str(issue.get("message"))
                for issue in report.get("issues") or []
                if issue.get("severity") == "error" and issue.get("message")
            ]
            raise ZernioAPIError(
                "Zernio refuse ce contenu : " + ("; ".join(reasons) or "raison non précisée"),
                payload=report,
            )
        for destination in report.get("destinations") or []:
            preview = destination.get("tiktokDirectPost")
            if preview and preview.get("canPublish") is False:
                raise ZernioAPIError(
                    f"TikTok n'accepte pas cet envoi pour le moment : {preview.get('reason')}",
                    payload=report,
                )
        return report

    async def _create_post(
        self, payload: Mapping[str, Any], *, platform: str, label: str
    ) -> ZernioPostResult:
        """Crée le post. Zernio répond avant l'envoi : le résultat vient ensuite du suivi."""
        status_code, response_payload = await self._request(
            "POST", "posts", payload=payload, idempotency_key=str(uuid4())
        )
        if status_code not in self.SUCCESS_CREATE_STATUS_CODES or not isinstance(
            response_payload, dict
        ):
            raise ZernioAPIError(
                f"Création du post {label} Zernio non confirmée (HTTP {status_code})",
                status_code=status_code,
                payload=response_payload,
            )
        post = self._normalize_post_result(response_payload, platform=platform)
        if not post.post_id:
            raise ZernioAPIError(
                f"Zernio n'a pas renvoyé l'identifiant du post {label}",
                status_code=status_code,
                payload=response_payload,
            )
        if post.status in self.FAILED_STATUSES:
            raise ZernioAPIError(
                f"{label} a refusé la publication" + (f" : {post.error}" if post.error else "."),
                status_code=status_code,
                payload=response_payload,
            )
        return post

    async def get_post_status(
        self,
        *,
        post_id: str,
        platform: Optional[str] = None,
    ) -> ZernioPostResult:
        """Récupère l'état courant d'un post, lien public compris une fois en ligne."""
        if not post_id or not post_id.strip():
            raise ValueError("post_id Zernio obligatoire pour consulter le statut")

        _, response_payload = await self._request(
            "GET",
            f"posts/{post_id.strip()}",
        )
        if not isinstance(response_payload, Mapping):
            raise ZernioAPIError(
                "Réponse de statut Zernio invalide",
                payload=response_payload,
            )
        return self._normalize_post_result(response_payload, platform=platform)

    # Zernio garde le post en attente et l'enverra de lui-même.
    WAITING_REASONS = {
        "account_inactive": "Le compte est déconnecté de Zernio. Reconnectez-le pour que l'envoi parte.",
        "account_parked": "Le compte est mis en pause dans Zernio. Réactivez-le pour que l'envoi parte.",
        "tiktok_daily_cap": "TikTok limite le nombre d'envois par jour : la vidéo partira à son tour.",
        "tiktok_minute_cap": "TikTok limite le nombre d'envois par minute : la vidéo partira à son tour.",
    }

    @classmethod
    def _normalize_post_result(
        cls,
        payload: Mapping[str, Any],
        *,
        platform: Optional[str] = None,
    ) -> ZernioPostResult:
        """Résume un post v2 du point de vue d'un seul réseau."""
        wanted = (platform or "").strip().lower()
        legs = [leg for leg in payload.get("platforms") or [] if isinstance(leg, Mapping)]
        leg: Mapping[str, Any] = next(
            (leg for leg in legs if not wanted or str(leg.get("platform") or "").lower() == wanted),
            {},
        )
        status = str(leg.get("status") or payload.get("status") or "processing").lower()
        waiting = leg.get("hold") or leg.get("deferral") or {}
        error = cls._extract_error_message(leg.get("error")) or cls.WAITING_REASONS.get(
            waiting.get("reason", "")
        )
        post_id = payload.get("id")
        return ZernioPostResult(
            post_id=str(post_id) if post_id else None,
            status=status,
            post_url=None if status in cls.FAILED_STATUSES else leg.get("platformPostUrl"),
            raw=dict(payload),
            published_at=leg.get("publishedAt"),
            error=error,
        )


zernio_client = ZernioClient()
