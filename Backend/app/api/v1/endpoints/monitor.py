"""
Endpoints API pour la surveillance du système (Monitoring).
Permet de consulter l'état des services tiers, l'historique des opérations (logs) 
et les indicateurs clés de performance (KPI) du tableau de bord.
"""
from fastapi import APIRouter, Query, Depends, Request
from fastapi.responses import StreamingResponse
from datetime import datetime
from typing import List, Optional
from sqlalchemy.orm import joinedload, Session
from sqlalchemy import func
import asyncio
import json
import logging

from app.schemas.monitor import (
    ServiceStatus,
    LogEntry,
    LogsResponse,
    DashboardStats,
    PublicationAlert,
    VideoMonitorItem,
)
from app.services import post_metrics
from app.services.monitor_service import monitor
from app.services.publication_alerts import publication_alerts
from app.core.db import get_db
from app.api.deps import get_current_active_user, get_current_user_from_query
from app.models.user import User
from app.models.video_version import VideoVersion
from app.models.project import Project
from app.models.generation_params import GenerationParams
from app.models.pipeline import PipelineRow, PipelineStatus
from app.models.social_metrics import SocialPostMetrics
from app.models.social_oauth import SocialPost
from app.models.script_version import ScriptVersion
from app.models.enums import VideoStatus

logger = logging.getLogger(__name__)
router = APIRouter()


def _project_video_context(
    project: Optional[Project],
    params: Optional[GenerationParams],
    fallback_name: str = "Vidéo Pipeline",
) -> tuple[Optional[str], str, str, int, str]:
    """Construit les informations communes affichées par le moniteur."""
    if project is None:
        return None, fallback_name, "Projet vidéo", 0, ""

    project_type = "Projet vidéo"
    if params and params.objective:
        project_type = params.objective
    elif project.platforms:
        platforms = project.platforms if isinstance(project.platforms, list) else [project.platforms]
        project_type = ", ".join(str(platform).capitalize() for platform in platforms)

    duration = int(params.duration_target_sec or 0) if params else 0
    output_format = ""
    if params:
        output_format = (
            params.format.value
            if hasattr(params.format, "value")
            else str(params.format or "")
        )
    return project.id, project.name, project_type, duration, output_format


def _publication_fields(publications) -> tuple[str, Optional[str]]:
    """Retourne l'état social le plus significatif et son URL éventuelle."""
    if not publications:
        return "NOT_PUBLISHED", None

    statuses = {str(publication.status or "").upper() for publication in publications}
    if "PUBLISHED" in statuses:
        status = "PUBLISHED"
    elif "PROCESSING" in statuses:
        status = "PUBLISHING"
    elif statuses & {"SCHEDULED", "PENDING"}:
        status = "SCHEDULED"
    elif "FAILED" in statuses:
        status = "FAILED"
    else:
        status = "NOT_PUBLISHED"

    published_url = next(
        (publication.post_url for publication in publications if publication.post_url),
        None,
    )
    return status, published_url


def _video_monitor_item(
    video: VideoVersion,
    project: Project,
    params: Optional[GenerationParams],
    posts: list[SocialPost],
    metrics: dict[str, SocialPostMetrics],
) -> VideoMonitorItem:
    project_id, project_name, project_type, duration, output_format = _project_video_context(
        project, params
    )
    created_at = video.created_at
    publication_status, published_url = _publication_fields(posts)
    return VideoMonitorItem(
        id=video.id,
        source="video_version",
        source_id=str(video.id),
        project_id=project_id,
        project_name=project_name,
        project_type=project_type,
        version=video.version,
        status=video.status.value if hasattr(video.status, "value") else str(video.status),
        content_type="video",
        publication_type="video",
        platform=next(iter(project.platforms or []), None),
        publication_status=publication_status,
        published_url=published_url,
        metrics=post_metrics.total(metrics[post.id] for post in posts if post.id in metrics),
        video_url=video.video_url,
        job_id=video.job_id,
        provider=video.provider,
        duration=duration,
        format=output_format,
        created_at=created_at,
        updated_at=created_at,
    )


_PIPELINE_PROCESSING_STATUSES = {
    PipelineStatus.TTS,
    PipelineStatus.SRT,
    PipelineStatus.COMPOSING,
    PipelineStatus.PUBLISHING,
}


def _pipeline_monitor_status(status: PipelineStatus) -> str:
    """Convertit les étapes détaillées du Pipeline V2 en états UI communs."""
    if status in {
        PipelineStatus.PENDING,
        PipelineStatus.SCHEDULED,
        PipelineStatus.REVIEW_PENDING,
        PipelineStatus.REVIEWED,
    }:
        return "PENDING"
    if status in {PipelineStatus.ROUTING, PipelineStatus.GENERATING}:
        return "GENERATING"
    if status in _PIPELINE_PROCESSING_STATUSES:
        return "PROCESSING"
    if status == PipelineStatus.PUBLISHED:
        return "READY"
    return "FAILED"


def _pipeline_monitor_item(
    row: PipelineRow,
    project: Optional[Project],
    params: Optional[GenerationParams],
    metrics: Optional[dict] = None,
) -> VideoMonitorItem:
    is_message = row.type_publication == "message_linkedin"
    fallback_name = row.id_video or f"Publication Pipeline {row.row_number}"
    project_id, project_name, project_type, duration, output_format = _project_video_context(
        project, params, fallback_name=fallback_name
    )
    created_at = row.created_at or row.updated_at or datetime.utcnow()
    updated_at = row.updated_at or created_at
    pipeline_status = row.display_status
    publication_status = (
        "PUBLISHED" if pipeline_status == "PUBLISHED"
        else "FAILED" if pipeline_status == "FAILED"
        else "SCHEDULED" if pipeline_status == "SCHEDULED"
        else "PUBLISHING" if pipeline_status == "PUBLISHING"
        else "NOT_PUBLISHED"
    )
    return VideoMonitorItem(
        id=row.id,
        source="pipeline_row",
        source_id=row.id,
        project_id=project_id,
        project_name=project_name,
        project_type=project_type,
        version=1,
        status=(
            "READY" if row.is_waiting_for_date
            # Annulé avant sa fabrication : il n'y a rien à regarder.
            else "CANCELLED" if pipeline_status == "CANCELLED" and not (is_message or row.video_url)
            else _pipeline_monitor_status(row.status)
        ),
        content_type="message_linkedin" if is_message else "video",
        publication_type=row.type_publication,
        platform=row.plateforme_cible,
        message_text=row.script if is_message else None,
        publication_status=publication_status,
        published_url=row.published_url,
        metrics=metrics,
        video_url=row.video_url,
        job_id=row.id,
        provider="Pipeline V2",
        duration=duration,
        format=output_format or row.plateforme_cible,
        quality=pipeline_status,
        created_at=created_at,
        updated_at=updated_at,
    )


def _video_snapshot(db: Session, user_id: str) -> list[dict]:
    """Retourne les versions legacy et les lignes vidéo du Pipeline V2."""
    metrics = {
        line.post_id: line
        for line in db.query(SocialPostMetrics)
        .join(SocialPost, SocialPost.id == SocialPostMetrics.post_id)
        .filter(SocialPost.user_id == user_id)
    }
    posts_by_video: dict[int, list[SocialPost]] = {}
    message_metrics: dict[str, SocialPostMetrics] = {}
    for post in db.query(SocialPost).filter(SocialPost.user_id == user_id):
        if post.video_version_id is not None:
            posts_by_video.setdefault(post.video_version_id, []).append(post)
        elif post.project_id and post.id in metrics:
            message_metrics[post.project_id] = metrics[post.id]

    legacy_items = [
        _video_monitor_item(video, project, params, posts_by_video.get(video.id, []), metrics)
        for video, project, params in (
            db.query(VideoVersion, Project, GenerationParams)
            .join(Project, VideoVersion.project_id == Project.id)
            .outerjoin(GenerationParams, Project.id == GenerationParams.project_id)
            .filter(Project.user_id == user_id)
            .all()
        )
    ]

    pipeline_items = [
        _pipeline_monitor_item(
            row, project, params,
            post_metrics.total(filter(None, [message_metrics.get(row.project_id)])),
        )
        for row, project, params in (
            db.query(PipelineRow, Project, GenerationParams)
            .outerjoin(Project, PipelineRow.project_id == Project.id)
            .outerjoin(GenerationParams, Project.id == GenerationParams.project_id)
            .filter(PipelineRow.user_id == user_id)
            .all()
        )
    ]

    # Une future liaison VideoVersion/PipelineRow pourra utiliser job_id ou
    # video_url. On évite déjà de présenter deux fois un artefact identique,
    # y compris lorsque les deux lignes possèdent des identifiants techniques
    # différents mais pointent vers le même fichier.
    legacy_job_ids = {item.job_id for item in legacy_items if item.job_id}
    legacy_video_urls = {item.video_url for item in legacy_items if item.video_url}
    # La vidéo d'un lot est aussi une version du projet : elle garde l'annonce de son envoi prévu.
    planned_urls = {
        item.video_url for item in pipeline_items
        if item.video_url and item.publication_status == "SCHEDULED"
    }
    for item in legacy_items:
        if item.video_url in planned_urls and item.publication_status == "NOT_PUBLISHED":
            item.publication_status = "SCHEDULED"
    pipeline_items = [
        item for item in pipeline_items
        if item.job_id not in legacy_job_ids
        and item.video_url not in legacy_video_urls
    ]

    items = legacy_items + pipeline_items
    items.sort(key=lambda item: item.updated_at, reverse=True)
    return [item.model_dump(mode="json") for item in items]


@router.get("/videos", response_model=List[VideoMonitorItem])
async def get_video_monitor(
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Retourne toutes les vidéos legacy et Pipeline V2 de l'utilisateur."""
    snapshot = _video_snapshot(db, current_user.id)
    return snapshot[skip:skip + limit]


def _load_video_snapshot(user_id: str) -> list[dict]:
    """Charge un snapshot avec une session courte dans un thread worker."""
    from app.core.db import SessionLocal

    db = SessionLocal()
    try:
        return _video_snapshot(db, user_id)
    finally:
        db.close()


@router.get("/videos/stream")
async def stream_video_monitor(
    request: Request,
    current_user: User = Depends(get_current_user_from_query),
):
    """Diffuse le snapshot global et les changements de vidéos via SSE."""
    user_id = current_user.id

    async def event_generator():
        last_snapshot = None
        while True:
            if await request.is_disconnected():
                break

            # Chaque itération ouvre une session courte : la connexion SSE ne
            # conserve jamais une transaction SQLAlchemy ouverte.
            snapshot = await asyncio.to_thread(_load_video_snapshot, user_id)

            if snapshot != last_snapshot:
                yield f"event: videos_update\ndata: {json.dumps(snapshot, ensure_ascii=False)}\n\n"
                last_snapshot = snapshot
            else:
                yield ": heartbeat\n\n"

            await asyncio.sleep(1)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/alerts", response_model=List[PublicationAlert])
def get_publication_alerts(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Publications échouées ou en retard, les plus récentes d'abord."""
    return publication_alerts(db, current_user.id)


@router.get("/status", response_model=List[ServiceStatus])
async def get_services_status(db: Session = Depends(get_db)):
    """
    Interroge en temps réel tous les composants externes (MinIO, OpenAI, etc.).
    Retourne un bilan de santé (UP/DOWN) pour chaque service.
    """
    try:
        services_status = await monitor.get_all_services_status(db)
        return services_status
    except Exception as e:
        logger.error(f"Erreur lors de la récupération du statut des services: {e}")
        return []

@router.get("/logs", response_model=LogsResponse)
async def get_logs(
    page: int = Query(1, ge=1),
    limit: int = Query(10, ge=1, le=100),
    search: Optional[str] = Query(None),
    severity: Optional[str] = Query(None),
    step: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """
    Extrait l'activité récente du système en se basant sur les changements d'état des vidéos.
    Permet de filtrer par projet, niveau de gravité (INFO, WARN, ERROR) ou étape du workflow.
    """
    try:
        # Construction de la requête avec jointure sur le projet pour le filtrage par nom
        query = db.query(VideoVersion).join(Project).filter(Project.user_id == current_user.id)
        
        # --- Application des filtres ---
        if search:
            query = query.filter(Project.name.contains(search))
        
        if severity:
            if severity.upper() == "ERROR":
                query = query.filter(VideoVersion.status == "FAILED")
            elif severity.upper() == "WARNING":
                query = query.filter(VideoVersion.status.in_(["PROCESSING", "PENDING"]))
        
        if step:
            if step.lower() == "generation":
                query = query.filter(VideoVersion.job_id.isnot(None))
            elif step.lower() == "storage":
                query = query.filter(VideoVersion.bucket_name.isnot(None))
        
        # Pagination et tri par date décroissante
        videos = query.options(joinedload(VideoVersion.project)).order_by(VideoVersion.created_at.desc()).offset((page - 1) * limit).limit(limit).all()
        
        # --- Transformation des records DB en entrées de log lisibles ---
        logs = []
        for video in videos:
            project_name = video.project.name if video.project else f"Projet {video.project_id}"
            
            # Détermination de la sévérité
            if video.status == "FAILED":
                severity_level = "ERROR"
            elif video.status in ["PROCESSING", "PENDING"]:
                severity_level = "WARNING"
            else:
                severity_level = "INFO"
            
            # Catégorisation de l'étape technique
            if video.job_id and not video.video_url:
                step_name = "generation"
            elif video.video_url and video.bucket_name == "internal":
                step_name = "storage"
            elif video.video_url:
                step_name = "completed"
            else:
                step_name = "unknown"
            
            # Formulation du message explicatif
            if video.status == "FAILED":
                message = f"Échec critique du rendu vidéo pour {project_name}"
            elif video.status == "PROCESSING":
                message = f"Travail en cours chez le fournisseur pour {project_name}"
            elif video.status == "READY":
                message = f"Production terminée et disponible pour {project_name}"
            else:
                message = f"Opération {video.status} sur {project_name}"
            
            logs.append(LogEntry(
                id=str(video.id),
                timestamp=video.created_at.isoformat(),
                project_name=project_name,
                step=step_name,
                type="video_generation",
                severity=severity_level,
                message=message
            ))
        
        total = query.count()
        return LogsResponse(items=logs, total=total)
        
    except Exception as e:
        logger.error(f"Erreur de lecture des logs système : {e}")
        return LogsResponse(items=[], total=0)

@router.get("/stats", response_model=DashboardStats)
async def get_dashboard_stats(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user)
):
    """
    Calcule les quatre indicateurs globaux de la vue d'accueil personnalisée.

    Les vidéos et publications legacy sont agrégées avec les lignes du pipeline
    afin que les compteurs restent indépendants du mode de création utilisé.
    """
    user_id = current_user.id

    # Vidéos : une sortie du pipeline est aussi enregistrée comme version du
    # projet, à la même adresse ; elle ne compte qu'une fois.
    version_urls = (
        db.query(VideoVersion.video_url)
        .join(Project)
        .filter(
            Project.user_id == user_id,
            VideoVersion.status == VideoStatus.READY,
            VideoVersion.video_url.isnot(None),
        )
    )
    videos_count = db.query(VideoVersion).join(Project).filter(
        Project.user_id == user_id,
        VideoVersion.status == VideoStatus.READY,
    ).count() + db.query(PipelineRow).filter(
        PipelineRow.user_id == user_id,
        PipelineRow.type_publication == "video",
        PipelineRow.video_url.isnot(None),
        PipelineRow.video_url != "",
        PipelineRow.video_url.not_in(version_urls),
    ).count()

    # Messages : lignes de lot, puis projets rédigés étape par étape.
    batch_messages = db.query(PipelineRow).filter(
        PipelineRow.user_id == user_id,
        PipelineRow.type_publication == "message_linkedin",
        PipelineRow.script.isnot(None),
        PipelineRow.script != "",
    )
    batch_projects = {row.project_id for row in batch_messages}
    project_messages = {
        project_id
        for (project_id,) in db.query(ScriptVersion.project_id)
        .join(Project, ScriptVersion.project_id == Project.id)
        .filter(Project.user_id == user_id, Project.publication_type == "message_linkedin")
        .distinct()
    }
    linkedin_messages_count = batch_messages.count() + len(project_messages - batch_projects)

    # Publications : envois réels enregistrés, puis lignes de lot sans envoi enregistré.
    def count_media(post_statuses: tuple[str, ...], row_status: PipelineStatus) -> int:
        posts = (
            db.query(SocialPost, VideoVersion.project_id)
            .outerjoin(VideoVersion, SocialPost.video_version_id == VideoVersion.id)
            .filter(SocialPost.user_id == user_id, func.lower(SocialPost.status).in_(post_statuses))
            .all()
        )
        recorded = {post.project_id or project_id for post, project_id in posts}
        rows = db.query(PipelineRow).filter(
            PipelineRow.user_id == user_id, PipelineRow.status == row_status
        )
        return len(posts) + sum(
            1 for row in rows
            if row.display_status == row_status.value
            and (row.project_id is None or row.project_id not in recorded)
        )

    return DashboardStats(
        linkedinMessagesGenerated=linkedin_messages_count,
        videosGenerated=videos_count,
        mediaPublished=count_media(("published",), PipelineStatus.PUBLISHED),
        mediaScheduled=count_media(("scheduled", "pending"), PipelineStatus.SCHEDULED),
    )
