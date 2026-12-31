from sqlalchemy import or_, select
from sqlalchemy.orm import Session
from typing import List, Optional
from app.models.project import Project
from app.schemas.project import ProjectCreate, ProjectUpdate

def create_project(db: Session, project: ProjectCreate, user_id: str):
    """
    Crée un nouveau projet en base de données pour un utilisateur donné.
    Génère un UUID automatiquement via le modèle.
    """
    db_project = Project(
        name=project.name,
        platforms=project.platforms,
        publication_type=project.publication_type,
        user_id=user_id
    )
    db.add(db_project)
    db.commit()
    db.refresh(db_project)
    return db_project

def get_projects(db: Session, user_id: str, skip: int = 0, limit: int = 100) -> List[Project]:
    """
    Récupère la liste paginée des projets d'un utilisateur spécifique.
    """
    return db.query(Project).filter(Project.user_id == user_id).offset(skip).limit(limit).all()

def get_project(db: Session, project_id: str, user_id: str) -> Optional[Project]:
    """
    Récupère un projet par son ID, en s'assurant qu'il appartient à l'utilisateur spécifié.
    """
    return db.query(Project).filter(Project.id == project_id, Project.user_id == user_id).first()

def get_project_by_id(db: Session, project_id: str) -> Optional[Project]:
    """
    Récupère un projet par son ID sans filtre utilisateur. 
    À utiliser principalement pour les tâches de fond (Background Tasks).
    """
    return db.query(Project).filter(Project.id == project_id).first()

def update_project(db: Session, project_id: str, project_update: ProjectUpdate, user_id: str) -> Optional[Project]:
    """
    Met à jour les attributs d'un projet existant.
    Utilise model_dump(exclude_unset=True) pour ne mettre à jour que les champs fournis.
    """
    db_project = get_project(db, project_id, user_id)
    if not db_project:
        return None
    
    update_data = project_update.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(db_project, key, value)
    
    db.add(db_project)
    db.commit()
    db.refresh(db_project)
    return db_project

def delete_project(db: Session, project_id: str, user_id: str) -> Optional[Project]:
    """
    Supprime un projet et effectue un nettoyage en cascade de toutes ses dépendances :
    - Social Posts (publications réseaux sociaux)
    - Script Versions (scripts générés par l'IA)
    - Video Versions (fichiers vidéos)
    - Generation Params (configurations de génération)
    """
    db_project = get_project(db, project_id, user_id)
    if not db_project:
        return None
    
    try:
        # 1. Supprimer les publications, reliées au projet ou à l'une de ses vidéos
        from app.models.publication import Publication
        from app.models.social_oauth import SocialPost
        from app.models.video_version import VideoVersion
        video_ids = select(VideoVersion.id).where(VideoVersion.project_id == project_id)
        db.query(SocialPost).filter(
            or_(SocialPost.project_id == project_id, SocialPost.video_version_id.in_(video_ids))
        ).delete(synchronize_session=False)
        db.query(Publication).filter(Publication.video_version_id.in_(video_ids)).delete(
            synchronize_session=False
        )

        # Les lignes de fabrication gardent leur historique, sans le projet.
        from app.models.pipeline import PipelineRow, PipelineStatus
        # Un projet supprimé ne doit plus rien publier.
        db.query(PipelineRow).filter(
            PipelineRow.project_id == project_id, PipelineRow.status == PipelineStatus.SCHEDULED
        ).update(
            {PipelineRow.status: PipelineStatus.PUBLISHED, PipelineRow.current_step: PipelineRow.STEP_CANCELLED},
            synchronize_session=False,
        )
        db.query(PipelineRow).filter(PipelineRow.project_id == project_id).update(
            {PipelineRow.project_id: None}, synchronize_session=False
        )

        # 2. Supprimer toutes les versions de scripts associées
        from app.models.script_version import ScriptVersion
        db.query(ScriptVersion).filter(ScriptVersion.project_id == project_id).delete()
        
        # 3. Supprimer toutes les versions de vidéos et métadonnées associées
        db.query(VideoVersion).filter(VideoVersion.project_id == project_id).delete()
        
        # 4. Supprimer les paramètres de génération spécifiques au projet
        from app.models.generation_params import GenerationParams
        db.query(GenerationParams).filter(GenerationParams.project_id == project_id).delete()
        
        # 5. Enfin, supprimer l'entrée principale du projet
        db.delete(db_project)
        db.commit()
        
    except Exception as e:
        # En cas d'erreur pendant la cascade, on annule tout pour garder la cohérence de la BD
        db.rollback()
        raise e
    
    return db_project
