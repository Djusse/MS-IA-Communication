"""Publications qui demandent une action : échouées, retenues ou en retard."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models.pipeline import PipelineRow, PipelineStatus
from app.models.project import Project
from app.models.social_oauth import SocialPost
from app.models.video_version import VideoVersion
from app.services.pipeline_orchestrator import app_now
from app.services.video_validation import TEST_VIDEO_NOTICE

# Au-delà, les envois échoués sont effacés de l'historique.
RECENT = timedelta(days=7)
LATE_AFTER = timedelta(minutes=30)
# Fabriquer une vidéo peut prendre du temps ; au-delà, elle est bloquée.
STUCK_AFTER = timedelta(hours=1)

_WORKING = {
    PipelineStatus.PENDING, PipelineStatus.ROUTING, PipelineStatus.GENERATING,
    PipelineStatus.TTS, PipelineStatus.SRT, PipelineStatus.COMPOSING, PipelineStatus.PUBLISHING,
}


def _network(name: Optional[str]) -> str:
    return (name or "").strip().lower().removesuffix("_zernio")


def _post_problem(post: SocialPost, now: datetime) -> Optional[tuple[str, str]]:
    if post.status == "failed":
        return "failed", post.error_message or "Le réseau a refusé la publication."
    if post.status == "cancelled" and post.error_message:
        return "late", post.error_message
    if post.status == "processing":
        if post.error_message:
            return "late", post.error_message
        if post.updated_at < now - LATE_AFTER:
            return "late", "Le réseau n'a toujours pas confirmé la mise en ligne."
    if post.status == "pending" and post.scheduled_at and post.scheduled_at < now - LATE_AFTER:
        return "late", "L'heure prévue est passée et la vidéo n'est pas encore partie."
    return None


def _row_problem(row: PipelineRow, now: datetime, local_now: datetime) -> Optional[tuple[str, str]]:
    if row.status == PipelineStatus.FAILED:
        return "failed", row.error_message or "La production s'est arrêtée."
    if row.status == PipelineStatus.SCHEDULED and row.date_publication < local_now - LATE_AFTER:
        return "late", "L'heure prévue est passée et le contenu n'est pas encore parti."
    if row.display_status == "READY" and row.error_message and row.error_message != TEST_VIDEO_NOTICE:
        return "late", row.error_message
    if row.status in _WORKING and row.updated_at < now - STUCK_AFTER:
        return "late", "Ce contenu n'avance plus depuis plus d'une heure."
    return None


def publication_alerts(
    db: Session,
    user_id: str,
    now: Optional[datetime] = None,
    local_now: Optional[datetime] = None,
) -> list[dict[str, Any]]:
    now = now or datetime.utcnow()
    # Les lignes de lot sont datées à l'heure de l'application, les envois en UTC.
    local_now = local_now or app_now()
    alerts: list[dict[str, Any]] = []

    # Seul le dernier envoi d'un projet vers un réseau compte : une relance réussie
    # efface l'échec précédent.
    latest: dict[tuple[str, str], SocialPost] = {}
    for post, version_project in (
        db.query(SocialPost, VideoVersion.project_id)
        .outerjoin(VideoVersion, SocialPost.video_version_id == VideoVersion.id)
        .filter(
            SocialPost.user_id == user_id,
            SocialPost.status != "simulated",
            SocialPost.updated_at >= now - RECENT,
        )
        .order_by(SocialPost.created_at.desc())
    ):
        project_id = post.project_id or version_project
        key = (project_id or post.id, _network(post.provider_name))
        if key in latest:
            continue
        latest[key] = post
        problem = _post_problem(post, now)
        if problem:
            alerts.append({
                "id": f"post-{post.id}-{problem[0]}-{post.updated_at:%Y%m%d%H%M%S}",
                "kind": problem[0],
                "platform": key[1],
                "project_id": project_id,
                "title": post.title,
                "message": problem[1],
                "link": f"/projects/{project_id}/publications" if project_id else None,
                "since": post.scheduled_at or post.updated_at,
            })

    for row in db.query(PipelineRow).filter(
        PipelineRow.user_id == user_id, PipelineRow.updated_at >= now - RECENT
    ):
        post = latest.get((row.project_id, _network(row.plateforme_cible)))
        # L'envoi enregistré en dit plus que la ligne de lot, et peut l'avoir remplacée.
        if post is not None and (
            row.status == PipelineStatus.PUBLISHING
            or post.updated_at >= row.updated_at - timedelta(minutes=1)
        ):
            continue
        problem = _row_problem(row, now, local_now)
        if problem:
            alerts.append({
                "id": f"row-{row.id}-{problem[0]}-{row.updated_at:%Y%m%d%H%M%S}",
                "kind": problem[0],
                "platform": _network(row.plateforme_cible),
                "project_id": row.project_id,
                "title": row.id_video,
                "message": problem[1],
                "link": f"/pipeline/monitor/{row.batch_id}",
                "since": row.updated_at,
            })

    names = dict(
        db.query(Project.id, Project.name).filter(
            Project.id.in_({alert["project_id"] for alert in alerts if alert["project_id"]})
        ).all()
    ) if alerts else {}
    for alert in alerts:
        alert["title"] = names.get(alert.pop("project_id")) or alert["title"] or "Publication"
    return sorted(alerts, key=lambda alert: alert["since"], reverse=True)
