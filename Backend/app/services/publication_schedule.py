"""Envois programmés : les lister, les déplacer et les annuler.

Deux origines se partagent le calendrier : les lignes Excel ou Google Sheets
(``PipelineRow``, datées à l'heure de l'application) et les vidéos programmées
étape par étape (``SocialPost``, datées en UTC). Ici, toutes les dates sont à
l'heure de l'application.

Un envoi peut démarrer au moment même où l'utilisateur l'annule : chaque
changement est donc conditionné à l'état attendu, dans la même requête SQL.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal
from zoneinfo import ZoneInfo

from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.pipeline import PipelineBatch, PipelineRow, PipelineStatus
from app.models.project import Project
from app.models.social_oauth import SocialPost
from app.models.video_version import VideoVersion
from app.services.pipeline_orchestrator import (
    STEP_READY, STEP_TO_PRODUCE, PipelineOrchestrator, is_future_publication,
)

Kind = Literal["row", "post"]
STEP_CANCELLED = PipelineRow.STEP_CANCELLED

_CANCELLED_ROW = and_(
    PipelineRow.status == PipelineStatus.PUBLISHED, PipelineRow.current_step == STEP_CANCELLED
)
_IN_REVIEW = (PipelineStatus.REVIEW_PENDING, PipelineStatus.REVIEWED)


class ScheduleNotFound(LookupError):
    """Cet envoi n'existe pas pour cet utilisateur."""


class ScheduleLocked(ValueError):
    """L'envoi n'est plus modifiable : il est parti, en cours, ou en fabrication."""


def _to_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=ZoneInfo(settings.APP_TIMEZONE)).astimezone(timezone.utc).replace(tzinfo=None)


def _to_app(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc).astimezone(ZoneInfo(settings.APP_TIMEZONE)).replace(tzinfo=None)


def claim_due_post(db: Session, post: SocialPost, now: datetime) -> bool:
    """Réserve une vidéo programmée juste avant son envoi.

    ``False`` si elle a été annulée, déplacée ou prise en charge depuis sa lecture.
    TikTok et LinkedIn sont réservés par leur propre service, qui attend « pending ».
    """
    db.refresh(post)
    if post.status != "pending" or post.scheduled_at is None or post.scheduled_at > now:
        return False
    if post.provider_name.strip().lower().removesuffix("_zernio") in {"tiktok", "linkedin"}:
        return True
    claimed = db.query(SocialPost).filter(
        SocialPost.id == post.id, SocialPost.status == "pending", SocialPost.scheduled_at == post.scheduled_at,
    ).update({SocialPost.status: "processing"}, synchronize_session=False)
    db.commit()
    return bool(claimed)


# ── Modifications ─────────────────────────────────────────────────────────────

def _own_row(db: Session, row_id: str, user_id: str) -> PipelineRow:
    row = db.query(PipelineRow).filter(PipelineRow.id == row_id, PipelineRow.user_id == user_id).first()
    if row is None:
        raise ScheduleNotFound("Envoi introuvable.")
    return row


def _own_post(db: Session, post_id: str, user_id: str) -> SocialPost:
    post = db.query(SocialPost).filter(SocialPost.id == post_id, SocialPost.user_id == user_id).first()
    if post is None:
        raise ScheduleNotFound("Envoi introuvable.")
    return post


def _change_row(db: Session, row: PipelineRow, expected: Any, values: dict) -> bool:
    """Applique ``values`` si la ligne est encore dans l'état attendu."""
    changed = db.query(PipelineRow).filter(PipelineRow.id == row.id, expected).update(
        values, synchronize_session=False
    )
    db.commit()
    db.refresh(row)
    if changed:
        PipelineOrchestrator()._finalize_batch(db, row.batch_id, row.batch.total_rows)
    return bool(changed)


def _locked_reason(row: PipelineRow) -> str:
    if row.status in (PipelineStatus.PUBLISHED, PipelineStatus.PUBLISHING):
        return "Ce contenu est déjà parti ou en cours d'envoi."
    if row.status == PipelineStatus.FAILED:
        return "Ce contenu est en échec. Relancez-le d'abord."
    return "Ce contenu est en fabrication. Réessayez dans quelques minutes."


def _cancel_values() -> dict:
    return {
        PipelineRow.status: PipelineStatus.PUBLISHED,
        PipelineRow.current_step: STEP_CANCELLED,
        PipelineRow.error_message: None,
    }


def cancel(db: Session, kind: Kind, item_id: str, user_id: str) -> None:
    """Annule un envoi programmé. Le contenu déjà fabriqué est conservé."""
    if kind == "row":
        row = _own_row(db, item_id, user_id)
        if row.display_status == "CANCELLED":
            return
        if not _change_row(db, row, PipelineRow.status == PipelineStatus.SCHEDULED, _cancel_values()):
            raise ScheduleLocked(_locked_reason(row))
        return

    post = _own_post(db, item_id, user_id)
    if post.status == "cancelled":
        return
    # Sans raison enregistrée, l'annulation voulue n'est pas signalée comme une anomalie.
    changed = db.query(SocialPost).filter(SocialPost.id == post.id, SocialPost.status == "pending").update(
        {SocialPost.status: "cancelled", SocialPost.error_message: None}, synchronize_session=False
    )
    db.commit()
    if not changed:
        raise ScheduleLocked("Cette vidéo est déjà partie ou en cours d'envoi.")


def cancel_batch(db: Session, batch_id: str, user_id: str) -> int:
    """Annule tous les envois encore programmés d'une campagne ; renvoie leur nombre."""
    batch = db.query(PipelineBatch).filter(
        PipelineBatch.id == batch_id, PipelineBatch.user_id == user_id
    ).first()
    if batch is None:
        raise ScheduleNotFound("Campagne introuvable.")
    cancelled = db.query(PipelineRow).filter(
        PipelineRow.batch_id == batch_id, PipelineRow.status == PipelineStatus.SCHEDULED
    ).update(_cancel_values(), synchronize_session=False)
    db.commit()
    if cancelled:
        PipelineOrchestrator()._finalize_batch(db, batch_id, batch.total_rows)
    return cancelled


def reschedule(db: Session, kind: Kind, item_id: str, user_id: str, date: datetime) -> None:
    """Change la date d'un envoi programmé, ou reprogramme un envoi annulé.

    La date d'origine reste dans ``excel_snapshot`` : c'est elle qui permet de
    reconnaître une ligne Google Sheets déjà importée.
    """
    if not is_future_publication(date):
        raise ValueError("Choisissez une date et une heure à venir.")
    if kind == "row":
        row = _own_row(db, item_id, user_id)
        # Annulé avant sa fabrication, un contenu reste à fabriquer. Un message relu y repasse
        # sans être réécrit.
        restored = STEP_READY if row.video_url and row.project_id else STEP_TO_PRODUCE
        if row.display_status == "CANCELLED":
            expected: Any = _CANCELLED_ROW
            values = {PipelineRow.status: PipelineStatus.SCHEDULED, PipelineRow.current_step: restored}
        else:
            expected, values = PipelineRow.status == PipelineStatus.SCHEDULED, {}
        if not _change_row(db, row, expected, {**values, PipelineRow.date_publication: date}):
            raise ScheduleLocked(_locked_reason(row))
        return

    post = _own_post(db, item_id, user_id)
    # Seule une vidéo qui avait une date se reprogramme ; les autres se publient depuis leur projet.
    changed = db.query(SocialPost).filter(
        SocialPost.id == post.id,
        SocialPost.status.in_(("pending", "cancelled")),
        SocialPost.scheduled_at.isnot(None),
    ).update({
        SocialPost.status: "pending",
        SocialPost.scheduled_at: _to_utc(date),
        SocialPost.error_message: None,
        SocialPost.retry_count: 0,
    }, synchronize_session=False)
    db.commit()
    if not changed:
        raise ScheduleLocked("Cette vidéo est déjà partie ou en cours d'envoi.")


# ── Calendrier ────────────────────────────────────────────────────────────────

_POST_STATUS = {
    "pending": "SCHEDULED", "scheduled": "SCHEDULED", "processing": "PUBLISHING", "published": "PUBLISHED",
    "simulated": "SIMULATED", "cancelled": "CANCELLED", "failed": "FAILED",
}


def _row_status(row: PipelineRow) -> str:
    if row.status == PipelineStatus.SCHEDULED:
        return "SCHEDULED"
    if row.display_status == "READY":
        return "SIMULATED"
    if row.display_status in ("PUBLISHED", "PUBLISHING", "FAILED", "CANCELLED"):
        return row.display_status
    return "PRODUCING"


def calendar(db: Session, user_id: str, start: datetime, end: datetime) -> list[dict[str, Any]]:
    """Envois prévus, partis ou annulés entre deux dates, du plus proche au plus lointain."""
    rows = [
        row for row in db.query(PipelineRow).join(PipelineBatch).filter(
            PipelineRow.user_id == user_id,
            PipelineRow.date_publication >= start,
            PipelineRow.date_publication < end,
            PipelineRow.status.notin_(_IN_REVIEW),
            or_(PipelineRow.current_step.is_(None), PipelineRow.current_step != "review_generation"),
            PipelineBatch.status != "CANCELLED",
        )
        # L'étape vidéo du mode pas à pas fabrique sans rien prévoir d'envoyer.
        if not (row.batch.source == "excel_direct" and row.batch.publication_mode != "REAL_ALLOWED")
    ]
    row_projects = {
        project_id for (project_id,) in db.query(PipelineRow.project_id).join(PipelineBatch).filter(
            PipelineRow.user_id == user_id,
            PipelineRow.project_id.isnot(None),
            or_(PipelineBatch.source != "excel_direct", PipelineBatch.publication_mode == "REAL_ALLOWED"),
        )
    }
    names = dict(db.query(Project.id, Project.name).filter(Project.user_id == user_id))

    items: list[dict[str, Any]] = [{
        "id": row.id,
        "kind": "row",
        "title": names.get(row.project_id) or (row.excel_snapshot or {}).get("nom_produit") or row.id_video or "Contenu",
        "platform": row.plateforme_cible,
        "content_type": row.type_publication,
        "date": row.date_publication,
        "status": _row_status(row),
        "ready": row.is_waiting_for_date or bool(row.video_url),
        "message": row.error_message,
        "url": row.published_url,
        "link": f"/pipeline/monitor/{row.batch_id}",
    } for row in rows]

    start_utc, end_utc = _to_utc(start), _to_utc(end)
    for post, version_project in (
        db.query(SocialPost, VideoVersion.project_id)
        .outerjoin(VideoVersion, SocialPost.video_version_id == VideoVersion.id)
        .filter(SocialPost.user_id == user_id)
    ):
        planned = post.scheduled_at
        # Une fois partie, la vidéo n'a plus forcément sa date prévue.
        moment = planned or post.published_at or (post.updated_at if post.status != "simulated" else None)
        if moment is None or not start_utc <= moment < end_utc:
            continue
        project_id = post.project_id or version_project
        # L'envoi d'une ligne de campagne est déjà représenté par cette ligne.
        if planned is None and project_id in row_projects:
            continue
        items.append({
            "id": post.id,
            "kind": "post",
            "title": names.get(project_id) or post.title or "Vidéo",
            "platform": post.provider_name.strip().lower().removesuffix("_zernio"),
            "content_type": "video" if post.video_version_id else "message_linkedin",
            "date": _to_app(moment),
            "status": _POST_STATUS.get(post.status, "PUBLISHING"),
            "ready": True,
            "message": post.error_message,
            "url": post.post_url,
            "link": f"/projects/{project_id}/publications" if project_id else None,
        })
    return sorted(items, key=lambda item: item["date"])
