"""
Schémas Pydantic pour le monitoring et les logs système.
Structure les données de statut des services et les entrées de journal.
Utilisé pour le tableau de bord et le diagnostique.
"""

from datetime import datetime
from pydantic import BaseModel
from typing import Literal, List, Optional

class ServiceStatus(BaseModel):
    id: str
    name: str
    provider: str
    status: Literal["operational", "degraded", "down"]
    last_check: str
    error: Optional[str] = None
    details: Optional[str] = None

class LogEntry(BaseModel):
    id: str
    timestamp: str
    project_name: str
    step: str
    type: str
    severity: Literal["ERROR", "WARNING", "CRITICAL", "INFO"]
    message: str

class LogsResponse(BaseModel):
    items: List[LogEntry]
    total: int

class PostMetrics(BaseModel):
    """Résultats d'une publication ; un chiffre absent n'est pas fourni par le réseau."""
    views: Optional[int] = None
    impressions: Optional[int] = None
    likes: Optional[int] = None
    comments: Optional[int] = None
    shares: Optional[int] = None
    note: Optional[str] = None
    synced_at: Optional[datetime] = None


class PublicationAlert(BaseModel):
    """Publication échouée (``failed``) ou en retard (``late``)."""
    id: str
    kind: Literal["failed", "late"]
    platform: str
    title: str
    message: str
    link: Optional[str] = None
    since: datetime


class VideoMonitorItem(BaseModel):
    """Élément de contenu visible dans le moniteur global de l'utilisateur.

    Un élément peut être une vidéo ou un message LinkedIn issu du Pipeline V2.
    ``status`` décrit le traitement et ``publication_status`` décrit la
    diffusion sociale, afin d'afficher simultanément « prête » et « publiée ».
    """
    id: int | str
    source: str = "video_version"
    source_id: Optional[str] = None
    project_id: Optional[str] = None
    project_name: str
    project_type: str
    version: int
    status: str
    content_type: str = "video"
    publication_type: str = "video"
    platform: Optional[str] = None
    message_text: Optional[str] = None
    publication_status: str = "NOT_PUBLISHED"
    published_url: Optional[str] = None
    metrics: Optional[PostMetrics] = None
    video_url: Optional[str] = None
    job_id: Optional[str] = None
    provider: Optional[str] = None
    duration: int = 0
    format: str = ""
    quality: str = "Standard"
    created_at: datetime
    updated_at: datetime


class DashboardStats(BaseModel):
    """Les quatre indicateurs principaux du tableau de bord utilisateur."""
    linkedinMessagesGenerated: int
    videosGenerated: int
    mediaPublished: int
    mediaScheduled: int
