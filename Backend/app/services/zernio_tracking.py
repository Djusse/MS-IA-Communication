"""Suivi des publications confiées à Zernio.

L'API v2 répond avant l'envoi au réseau : c'est ce suivi, et lui seul, qui
confirme une publication ou signale son échec.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.models.enums import WorkflowStatus
from app.models.pipeline import PipelineRow, PipelineStatus
from app.models.project import Project
from app.models.social_oauth import SocialPost
from app.services.zernio_accounts import client_for_user
from app.services.zernio_client import ZernioAPIError, ZernioConfigurationError, ZernioPostResult

logger = logging.getLogger(__name__)

ZERNIO_PROVIDERS = ("tiktok_zernio", "linkedin_zernio")
# Zernio garde au plus sept jours un envoi en attente d'un compte à reconnecter.
FOLLOW_UP = timedelta(days=8)
# Passé la première heure, un contrôle tous les quarts d'heure suffit.
FREQUENT_FOLLOW_UP = timedelta(hours=1)


async def refresh_zernio_post(post: SocialPost, db: Session) -> None:
    """Actualise un post TikTok ou LinkedIn Zernio."""
    provider = post.provider_name.strip().lower()
    platform_by_provider = {
        "tiktok_zernio": "tiktok",
        "linkedin_zernio": "linkedin",
    }
    platform = platform_by_provider.get(provider)
    if not platform or not post.post_id:
        return
    if post.status not in {"processing", "pending"}:
        return

    try:
        result = await client_for_user(db, str(post.user_id)).get_post_status(
            post_id=post.post_id,
            platform=platform,
        )
    except (ZernioAPIError, ZernioConfigurationError) as exc:
        if getattr(exc, "code", "") != "post_not_found":
            logger.warning("Suivi Zernio indisponible pour %s : %s", post.id, exc)
            return
        result = ZernioPostResult(
            post_id=post.post_id, status="failed", post_url=None, raw={},
            error="Cette publication n'existe plus dans Zernio.",
        )

    normalized_status = (result.status or "processing").lower()
    if normalized_status in {"published", "completed", "success"}:
        local_status = "published"
    elif normalized_status in {"failed", "error", "cancelled", "canceled"}:
        local_status = "failed"
    else:
        local_status = "processing"

    post.status = local_status
    if result.post_id:
        post.post_id = result.post_id
    if result.post_url:
        post.post_url = result.post_url

    if local_status == "published":
        if result.published_at:
            try:
                post.published_at = datetime.fromisoformat(
                    result.published_at.replace("Z", "+00:00")
                )
            except ValueError:
                logger.warning(
                    "Date publishedAt Zernio invalide pour %s : %s",
                    post.id,
                    result.published_at,
                )
        if post.published_at is None:
            post.published_at = datetime.now(timezone.utc)
        post.error_message = None
    elif local_status == "failed":
        post.error_message = (
            result.error or f"Zernio a refusé la publication {platform}."
        )
        post.published_at = None
    else:
        # Compte déconnecté, limite du jour… : la raison de l'attente, s'il y en a une.
        post.error_message = result.error

    db.commit()
    db.refresh(post)

    if local_status in {"published", "failed"} and post.project_id:
        rows = (
            db.query(PipelineRow)
            .filter(
                PipelineRow.user_id == post.user_id,
                PipelineRow.project_id == post.project_id,
                PipelineRow.status == PipelineStatus.PUBLISHING,
            )
            .all()
        )
        for row in rows:
            if (row.plateforme_cible or "").strip().lower() != platform:
                continue
            row.status = (
                PipelineStatus.PUBLISHED
                if local_status == "published"
                else PipelineStatus.FAILED
            )
            row.current_step = local_status
            row.published_url = result.post_url if local_status == "published" else None
            row.error_message = post.error_message
            row.updated_at = datetime.utcnow()
        if local_status == "published":
            project = db.query(Project).filter(Project.id == post.project_id).first()
            if project:
                project.status = WorkflowStatus.PUBLISHED
        db.commit()


async def follow_pending_posts(db: Session, now: datetime | None = None) -> int:
    """Demande à Zernio le résultat des envois en cours, même sans page ouverte."""
    now = now or datetime.utcnow()
    oldest = now - (FOLLOW_UP if now.minute % 15 == 0 else FREQUENT_FOLLOW_UP)
    posts = (
        db.query(SocialPost)
        .filter(
            SocialPost.provider_name.in_(ZERNIO_PROVIDERS),
            SocialPost.status == "processing",
            SocialPost.post_id.isnot(None),
            # Une publication programmée peut avoir été créée bien avant son envoi.
            SocialPost.updated_at >= oldest,
        )
        .all()
    )
    for post in posts:
        await refresh_zernio_post(post, db)
    return len(posts)
