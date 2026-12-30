"""
Scheduler de publication automatique basé sur APScheduler.
Toutes les minutes, il cherche les SocialPost planifiés dont :
  - scheduled_at <= maintenant (heure de publication atteinte)
  - status = 'pending'
  - la VideoVersion associée est en statut READY (vidéo générée)
... et les publie automatiquement sur la plateforme correspondante.
"""

import logging
import os
import uuid
import threading
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.interval import IntervalTrigger
from app.core.db import SessionLocal
from app.models.social_oauth import SocialPost
from app.models.generation_params import GenerationParams
from app.models.script_version import ScriptVersion

logger = logging.getLogger(__name__)

# Configuration du retry intelligent
MAX_RETRY_COUNT = 3
# Au-delà, une publication restée en attente (serveur arrêté) n'est plus envoyée par surprise.
MAX_PUBLICATION_DELAY = timedelta(days=1)
RETRY_DELAYS_MINUTES = [5, 15, 60]  # 5min, 15min, 1h
TOKEN_ERROR_KEYWORDS = ["token", "401", "unauthorized", "expired", "expiré"]

def _is_token_error(error_message: str) -> bool:
    """Détecte si une erreur est liée à un token expiré"""
    if not error_message:
        return False
    error_lower = error_message.lower()
    return any(keyword in error_lower for keyword in TOKEN_ERROR_KEYWORDS)

def _schedule_retry(post, error_message: str) -> bool:
    """Planifie un retry intelligent pour un post échoué"""
    from app.models.social_oauth import SocialPost
    current_retry = post.retry_count or 0

    if current_retry >= MAX_RETRY_COUNT:
        logger.warning(f"[Scheduler Retry] Post {post.id} atteint la limite de retry ({MAX_RETRY_COUNT})")
        return False

    if not _is_token_error(error_message):
        logger.info(f"[Scheduler Retry] Post {post.id} erreur non-token, pas de retry automatique")
        return False

    # Calculer le délai de retry
    delay_index = min(current_retry, len(RETRY_DELAYS_MINUTES) - 1)
    delay_minutes = RETRY_DELAYS_MINUTES[delay_index]

    # Planifier le retry
    from datetime import timedelta
    # On stocke en base des datetimes UTC "naïfs" (sans tzinfo)
    new_scheduled_at = datetime.utcnow() + timedelta(minutes=delay_minutes)

    post.scheduled_at = new_scheduled_at
    post.status = "pending"
    post.retry_count = current_retry + 1
    post.error_message = f"Retry #{current_retry + 1}/{MAX_RETRY_COUNT} prévu dans {delay_minutes}min: {error_message}"

    logger.info(f"[Scheduler Retry] Post {post.id} retry #{current_retry + 1}/{MAX_RETRY_COUNT} planifié dans {delay_minutes}min")
    return True

# Scheduler global (démarré dans main.py)
scheduler = AsyncIOScheduler()


async def _publish_due_posts() -> None:
    """
    Tâche planifiée : publie tous les SocialPost en attente dont l'heure est venue
    et dont la vidéo est prête.
    """
    from app.core.db import SessionLocal
    from app.models.social_oauth import SocialPost
    from app.models.video_version import VideoVersion
    from app.models.enums import VideoStatus, WorkflowStatus
    from app.services.pipeline_publication_service import pipeline_publication_service, sending_enabled
    from app.services.publication_schedule import claim_due_post
    from app.services.social_publishing import social_publishing_manager
    from app.services.oauth_service import oauth_manager
    from app.services.storage_service import storage_service
    from app.services.video_validation import TEST_VIDEO_NOTICE, is_test_video

    db = SessionLocal()
    try:
        # scheduled_at en base est UTC "naïf" → utiliser utcnow() (naïf) pour comparer
        now = datetime.utcnow()
        logger.info(f"[Scheduler] Heure actuelle UTC (naïf): {now.isoformat()}")

        # Seule une programmation faite depuis la page Publication crée un post « pending » :
        # les lignes Excel et Google Sheets sont envoyées par le pipeline à leur échéance.
        due_posts = (
            db.query(SocialPost)
            .join(VideoVersion, SocialPost.video_version_id == VideoVersion.id)
            .filter(
                SocialPost.status == "pending",
                SocialPost.scheduled_at <= now,
                VideoVersion.status == VideoStatus.READY,
            )
            .all()
        )

        if not due_posts:
            logger.debug(f"[Scheduler] Aucun post à publier (vérification à {now.isoformat()})")
            return

        logger.info(f"[Scheduler] Found {len(due_posts)} posts to publish")

        # Logger les détails des posts pour debugging
        for post in due_posts:
            logger.info(f"[Scheduler] Post {post.id}: scheduled_at={post.scheduled_at.isoformat()}, now={now.isoformat()}, provider={post.provider_name}")

        for post in due_posts:
            try:
                # Annulé ou déplacé pendant l'envoi des vidéos précédentes.
                db.refresh(post)
                if post.status != "pending" or post.scheduled_at > now:
                    continue
                blocked = None
                if not sending_enabled(db, post.user_id):
                    blocked = "L’envoi était désactivé dans Paramètres à l’heure prévue. La vidéo est conservée."
                elif now - post.scheduled_at > MAX_PUBLICATION_DELAY:
                    blocked = "L’heure prévue est dépassée depuis plus d’un jour. Publiez de nouveau si besoin."
                if blocked:
                    post.status = "cancelled"
                    post.error_message = blocked
                    db.commit()
                    logger.info("[Scheduler] Post %s non envoyé : %s", post.id, blocked)
                    continue
                if is_test_video(post.video_version.video_url, storage_service):
                    post.status = "simulated"
                    post.error_message = TEST_VIDEO_NOTICE
                    db.commit()
                    logger.info("[Scheduler] Post %s simulé : vidéo de qualité test", post.id)
                    continue

                if not claim_due_post(db, post, now):
                    logger.info("[Scheduler] Post %s annulé ou déplacé entre-temps", post.id)
                    continue

                logger.info(f"[Scheduler] Publishing post {post.id} to {post.provider_name}")

                post_data = {
                    "title": post.title or (
                        post.project.name
                        if post.project
                        else "Vidéo générée par CamerFlow"
                    ),
                    "description": post.description or "Vidéo générée par CamerFlow",
                    "privacy_level": post.privacy_level or "PUBLIC_TO_EVERYONE",
                    "scheduled_at": None,
                }

                if post.provider_name.strip().lower() in {"tiktok", "tiktok_zernio"}:
                    # Une vidéo TikTok réelle ne doit jamais lire la connexion
                    # OAuth historique : elle passe exclusivement par Zernio.
                    video_version = db.query(VideoVersion).filter(
                        VideoVersion.id == post.video_version_id,
                    ).first()
                    if video_version is None:
                        raise RuntimeError("Version vidéo TikTok introuvable")
                    zernio_result = await pipeline_publication_service.publish_tiktok_video(
                        user_id=post.user_id,
                        video_version=video_version,
                        post_data=post_data,
                        db=db,
                        existing_post=post,
                    )
                    published_post = zernio_result.social_post
                elif post.provider_name.strip().lower() in {
                    "linkedin",
                    "linkedin_zernio",
                }:
                    video_version = db.query(VideoVersion).filter(
                        VideoVersion.id == post.video_version_id,
                    ).first()
                    if video_version is None:
                        raise RuntimeError("Version vidéo LinkedIn introuvable")
                    zernio_result = (
                        await pipeline_publication_service.publish_linkedin_video(
                            user_id=post.user_id,
                            video_version=video_version,
                            post_data=post_data,
                            db=db,
                            existing_post=post,
                        )
                    )
                    published_post = zernio_result.social_post
                else:
                    # Contrat historique conservé pour YouTube et Facebook,
                    # y compris la vérification de leur OAuth.
                    # Une connexion EXPIRED reste éligible : le jeton d'accès est
                    # renouvelé par le publisher avant l'appel à la plateforme.
                    google_connection = oauth_manager.get_publishable_connection(
                        post.user_id, post.provider_name, db=db
                    )
                    if not google_connection:
                        post.status = "failed"
                        post.error_message = f"Connexion {post.provider_name} non trouvée"
                        db.commit()
                        continue

                    result = await social_publishing_manager.publish_to_platforms(
                        user_id=post.user_id,
                        video_version_id=str(post.video_version_id),
                        platforms=[post.provider_name],
                        post_data=post_data,
                        db=db,
                    )
                    # Le publisher enregistre son propre post : la programmation en reprend
                    # le résultat, pour ne garder qu'une entrée dans l'historique.
                    outcome = result[0]
                    published_post = SimpleNamespace(
                        status=outcome.status,
                        post_id=outcome.post_id,
                        post_url=outcome.post_url,
                    )
                    failure = outcome.error_message
                    db.delete(outcome)
                    if published_post.status == "failed":
                        db.commit()
                        raise RuntimeError(failure or "Le réseau a refusé la publication.")

                # Zernio peut confirmer la prise en charge avec le statut
                # ``processing``. Ne pas le transformer prématurément en
                # ``published`` : le service de publication est la source de
                # vérité du statut retourné par le provider.
                published_status = getattr(published_post, "status", None) or "published"
                post.status = published_status
                post.published_at = (
                    datetime.utcnow() if published_status == "published" else None
                )
                post.post_url = published_post.post_url
                post.post_id = published_post.post_id
                if published_status == "published" and post.project:
                    post.project.status = WorkflowStatus.PUBLISHED

                db.commit()
                logger.info(
                    "[Scheduler] ✅ SocialPost %s traité avec le statut %s",
                    post.id,
                    published_status,
                )

            except Exception as pub_err:
                error_message = str(pub_err)
                logger.error(
                    f"[Scheduler] ❌ Erreur publication SocialPost {post.id}: {error_message}",
                    exc_info=True,
                )

                # Tenter un retry intelligent si c'est une erreur de token
                if _schedule_retry(post, error_message):
                    db.commit()
                    logger.info(f"[Scheduler] 🔄 Post {post.id} replanifié pour retry automatique")
                else:
                    # Marquer comme définitivement échoué
                    post.status = "failed"
                    post.error_message = error_message
                    post.retry_count = (post.retry_count or 0) + 1
                    db.commit()
                    logger.error(f"[Scheduler] ❌ Post {post.id} marqué comme échoué définitivement")

    except Exception as e:
        logger.error(f"[Scheduler] ❌ Erreur dans _publish_due_posts: {e}", exc_info=True)
    finally:
        db.close()


def _sheet_row_key(snapshot: dict) -> tuple:
    """Contenu qui distingue une ligne, indépendamment de sa position dans la feuille."""
    return tuple(str(snapshot.get(key) or "") for key in (
        "type_publication", "plateforme_cible", "nom_produit", "probleme_resolu",
        "solution_proposee", "date_publication",
    ))


def _imported_sheet_rows(db, user_id: str, spreadsheet_id: str) -> set:
    """Lignes de cette feuille déjà importées à la main, à ne pas publier deux fois."""
    from app.models.pipeline import PipelineBatch, PipelineRow

    rows = (
        db.query(PipelineRow.excel_snapshot)
        .join(PipelineBatch, PipelineBatch.id == PipelineRow.batch_id)
        .filter(
            PipelineBatch.user_id == user_id,
            PipelineBatch.filename == f"google_sheets_{spreadsheet_id}.xlsx",
            PipelineBatch.status != "CANCELLED",
        )
        .all()
    )
    imported = {_sheet_row_key(snapshot) for (snapshot,) in rows if snapshot}
    # L'heure d'envoi a pu être choisie à l'import : dans la feuille, la date est restée sans heure.
    return imported | {(*row_key[:-1], f"{row_key[-1][:10]}T00:00:00") for row_key in imported}


async def _check_auto_publish_sheets():
    """
    Tâche planifiée : vérifie les configurations d'auto-publication Google Sheets
    et traite les nouvelles lignes.
    """
    from app.models.auto_publish_config import AutoPublishConfig
    from app.models.user import User
    from app.services.oauth_service import oauth_manager
    from app.services.excel_importer import serialize_excel_row
    from app.services.google_sheets_service import google_sheets_service
    from datetime import datetime, timezone

    start_time = datetime.now(timezone.utc)
    logger.info("🚀 [Scheduler AutoPublish] ===== DÉBUT DU CYCLE DE VÉRIFICATION =====")
    logger.info(f"📊 [Scheduler AutoPublish] Heure de début: {start_time.isoformat()}")

    db = SessionLocal()
    try:
        # Récupérer toutes les configurations actives
        configs = db.query(AutoPublishConfig).filter(AutoPublishConfig.is_active == True).all()
        logger.info(f"📋 [Scheduler AutoPublish] {len(configs)} configuration(s) auto-publish trouvée(s)")

        total_configs = len(configs)
        processed_configs = 0

        for idx, config in enumerate(configs, 1):
            logger.info(f"🔄 [Scheduler AutoPublish] --- Traitement configuration {idx}/{total_configs} (user: {config.user_id}) ---")

            # Initialisé avant le try : le bloc except s'y réfère, et une erreur
            # survenue avant son affectation provoquait un NameError masquant
            # l'erreur d'origine.
            google_connection = None

            try:
                # Récupérer l'utilisateur
                user = db.query(User).filter(User.id == config.user_id).first()
                if not user:
                    logger.warning(f"⚠️ [Scheduler AutoPublish] Utilisateur {config.user_id} non trouvé, configuration ignorée")
                    continue

                logger.info(f"👤 [Scheduler AutoPublish] Utilisateur trouvé: {user.email} (ID: {user.id})")
                logger.info(f"📋 [Scheduler AutoPublish] Configuration: sheet_id={config.spreadsheet_id}, range={config.range_name}, last_row={config.last_processed_row}")

                # Récupérer la connexion Google
                logger.info(f"🔐 [Scheduler AutoPublish] Récupération de la connexion Google pour l'utilisateur {user.id}...")
                # Le jeton d'accès Google vit une heure : la connexion est très
                # souvent EXPIRED entre deux cycles alors que son refresh token
                # reste valide. On la conserve donc et on laisse
                # initialize_service renouveler le jeton, au lieu d'interrompre
                # la configuration d'auto-publication.
                google_connection = oauth_manager.get_publishable_connection(user.id, "google", db=db)
                if not google_connection:
                    logger.warning(f"❌ [Scheduler AutoPublish] Pas de connexion Google pour l'utilisateur {user.id}")
                    continue

                logger.info(f"✅ [Scheduler AutoPublish] Connexion Google trouvée (status: {google_connection.connection_status})")
                logger.info(f"⏰ [Scheduler AutoPublish] Token expire le: {google_connection.token_expires_at}")

                # Déchiffrer les tokens
                try:
                    access_token = oauth_manager.decrypt_token(google_connection.access_token_cipher)
                    refresh_token = (
                        oauth_manager.decrypt_token(google_connection.refresh_token_cipher)
                        if google_connection.refresh_token_cipher else None
                    )
                    logger.info(f"🔓 [Scheduler AutoPublish] Tokens déchiffrés avec succès (access_token: {'***' + access_token[-10:] if access_token else 'None'})")
                except Exception as decrypt_err:
                    logger.error(f"❌ [Scheduler AutoPublish] Erreur déchiffrement tokens: {decrypt_err}")
                    continue

                # Initialiser le service Google Sheets
                logger.info(f"🔧 [Scheduler AutoPublish] Initialisation du service Google Sheets...")
                service = await google_sheets_service.initialize_service(
                    access_token,
                    refresh_token,
                    db=db,
                    connection=google_connection
                )
                if not service:
                    logger.error(f"❌ [Scheduler AutoPublish] Impossible d'initialiser le service Google Sheets")
                    continue

                logger.info(f"✅ [Scheduler AutoPublish] Service Google Sheets initialisé avec succès")

                # Récupérer les données du sheet
                logger.info(f"📊 [Scheduler AutoPublish] Lecture des données du sheet {config.spreadsheet_id} (range: {config.range_name})...")
                parse_result = await google_sheets_service.get_spreadsheet_data(
                    service, config.spreadsheet_id, config.range_name
                )

                logger.info(f"📈 [Scheduler AutoPublish] Résultat parsing: {parse_result.total_rows} lignes trouvées, {parse_result.valid_rows} valides")

                if parse_result.warnings:
                    for warning in parse_result.warnings:
                        logger.warning(f"⚠️ [Scheduler AutoPublish] Warning parsing: {warning}")

                if parse_result.errors:
                    for error in parse_result.errors:
                        logger.error(f"❌ [Scheduler AutoPublish] Erreur parsing: {error}")

                # Filtrer les nouvelles lignes
                logger.info(f"🔍 [Scheduler AutoPublish] Filtrage des lignes > {config.last_processed_row}...")
                new_rows = [r for r in parse_result.rows if r.row_number > config.last_processed_row]
                already_imported = _imported_sheet_rows(db, str(user.id), config.spreadsheet_id)
                new_rows = [r for r in new_rows if _sheet_row_key(serialize_excel_row(r)) not in already_imported]
                logger.info(f"🆕 [Scheduler AutoPublish] {len(new_rows)} nouvelle(s) ligne(s) à traiter")

                if not new_rows:
                    processed_configs += 1
                    continue

                try:
                    from app.services.excel_importer import rows_to_xlsx_bytes
                    from app.services.pipeline_orchestrator import PipelineOrchestrator

                    file_bytes = rows_to_xlsx_bytes(new_rows)
                    orchestrator = PipelineOrchestrator()
                    batch_id = await orchestrator.run_batch(
                        file_bytes=file_bytes,
                        filename=f"auto_sheets_{config.spreadsheet_id}.xlsx",
                        user_id=str(user.id),
                        db=db,
                        publication_mode=config.publication_mode or "SIMULATION",
                        real_publication_confirmed=bool(config.real_publication_confirmed),
                        source="google_sheets_auto",
                    )
                    max_row = max(r.row_number for r in new_rows)
                    config.last_processed_row = max_row
                    db.commit()
                    logger.info(
                        "✅ [Scheduler AutoPublish] Pipeline V2 lancé — batch_id=%s "
                        "lignes=%d last_row=%d",
                        batch_id,
                        len(new_rows),
                        max_row,
                    )
                except ValueError as batch_err:
                    logger.error(
                        "❌ [Scheduler AutoPublish] Échec pipeline V2: %s",
                        batch_err,
                    )
                    db.rollback()
                except Exception as batch_err:
                    logger.error(
                        "❌ [Scheduler AutoPublish] Erreur pipeline V2: %s",
                        batch_err,
                        exc_info=True,
                    )
                    db.rollback()

                processed_configs += 1
                logger.info(f"✅ [Scheduler AutoPublish] Configuration {idx}/{total_configs} terminée avec succès")

            except Exception as sheet_err:
                error_message = str(sheet_err)
                logger.error(f"[Scheduler AutoPublish] Erreur globale sur le sheet {config.spreadsheet_id}: {error_message}")

                # Une erreur mentionnant « token » n'implique pas un jeton
                # définitivement invalide : un 401 transitoire, un quota ou une
                # réponse réseau trompeuse déclenchaient ce marquage. Or
                # connection_status="EXPIRED" exclut ensuite la connexion du
                # filtre de publication, la rendant irréparable automatiquement.
                # Le rafraîchissement est déjà géré par le service Google Sheets,
                # qui ne marque EXPIRED que sur un échec définitif ; on se
                # contente ici de journaliser pour retenter au cycle suivant.
                if _is_token_error(error_message):
                    logger.warning(
                        "[Scheduler AutoPublish] Erreur d'authentification détectée, "
                        "nouvelle tentative au prochain cycle (2min)"
                    )
                else:
                    logger.error("[Scheduler AutoPublish] Erreur non-token, poursuite du traitement")

        logger.info(f"📊 [Scheduler AutoPublish] Résumé: {processed_configs}/{total_configs} configuration(s) traitée(s)")
        end_time = datetime.now(timezone.utc)
        duration = (end_time - start_time).total_seconds()
        logger.info(f"⏱️ [Scheduler AutoPublish] Durée du cycle: {duration:.2f}s")
        logger.info("🏁 [Scheduler AutoPublish] ===== FIN DU CYCLE DE VÉRIFICATION =====")

    except Exception as e:
        logger.error(f"[Scheduler AutoPublish] Erreur dans _check_auto_publish_sheets: {e}", exc_info=True)
    finally:
        db.close()


async def _process_video_lifecycle() -> None:
    """
    Job pour gérer le cycle complet de vie des vidéos dans le mode automatique:
    - Publie les posts planifiés avec vidéos prêtes
    - Met à jour les statuts des projets
    """
    from app.services.google_sheets_service import google_sheets_service
    from app.models.auto_publish_config import AutoPublishConfig

    db = SessionLocal()
    try:
        logger.info("[Scheduler Lifecycle] 🔄 Début du cycle de vie des vidéos")

        # Récupérer tous les utilisateurs avec des configurations auto-publish
        configs = db.query(AutoPublishConfig).filter(AutoPublishConfig.is_active == True).all()

        for config in configs:
            try:
                # Traiter le cycle de vie pour cet utilisateur
                results = await google_sheets_service.process_video_lifecycle(db, config.user_id)

                if results["videos_validated"] > 0 or results["videos_published"] > 0:
                    logger.info(f"[Scheduler Lifecycle] User {config.user_id}: {results['videos_validated']} vidéos validées, {results['videos_published']} vidéos publiées")

                if results["errors"]:
                    for error in results["errors"]:
                        logger.error(f"[Scheduler Lifecycle] Erreur pour user {config.user_id}: {error}")

            except Exception as user_err:
                logger.error(f"[Scheduler Lifecycle] Erreur traitement user {config.user_id}: {user_err}")

    except Exception as e:
        logger.error(f"[Scheduler Lifecycle] Erreur générale: {e}")
    finally:
        db.close()


async def _cleanup_old_failed_posts() -> None:
    """
    Tâche planifiée : nettoie les anciens posts échoués pour éviter l'accumulation
    """
    from app.core.db import SessionLocal
    from app.models.social_oauth import SocialPost
    from datetime import datetime, timezone, timedelta

    db = SessionLocal()
    try:
        # Supprimer les posts échoués de plus de 7 jours
        cutoff_date = datetime.now(timezone.utc) - timedelta(days=7)

        old_failed_posts = db.query(SocialPost).filter(
            SocialPost.status == "failed",
            SocialPost.created_at < cutoff_date
        ).all()

        if old_failed_posts:
            count = len(old_failed_posts)
            for post in old_failed_posts:
                db.delete(post)

            db.commit()
            logger.info(f"[Scheduler Cleanup] 🧹 Supprimé {count} posts échoués de plus de 7 jours")

    except Exception as e:
        logger.error(f"[Scheduler Cleanup] Erreur lors du nettoyage: {e}")
    finally:
        db.close()


async def _process_scheduled_pipeline_rows() -> None:
    """Fabrique à l'avance les lignes planifiées et publie celles dont l'heure est venue."""
    from app.services.pipeline_orchestrator import PipelineOrchestrator

    PipelineOrchestrator.start_planned_production()
    db = SessionLocal()
    try:
        orchestrator = PipelineOrchestrator()
        count = await orchestrator.process_due_scheduled_rows(db)
        if count:
            logger.info(
                "[Scheduler Pipeline V2] %d ligne(s) planifiée(s) traitée(s)", count
            )
    except Exception as e:
        logger.error("[Scheduler Pipeline V2] Erreur : %s", e)
    finally:
        db.close()


async def _follow_zernio_posts() -> None:
    """Relève le résultat des envois confiés à Zernio, qui répond avant l'envoi."""
    from app.services.zernio_tracking import follow_pending_posts

    db = SessionLocal()
    try:
        await follow_pending_posts(db)
    except Exception as e:
        logger.error("[Scheduler Zernio] Erreur : %s", e)
    finally:
        db.close()


async def _refresh_post_metrics() -> None:
    """Relève les vues et mentions J'aime des publications récentes."""
    from app.services.post_metrics import refresh_metrics

    db = SessionLocal()
    try:
        await refresh_metrics(db)
    except Exception as e:
        logger.error("[Scheduler Résultats] Erreur : %s", e)
    finally:
        db.close()


def start_scheduler() -> None:
    """Démarre le planificateur de tâches"""
    import logging
    local_logger = logging.getLogger(__name__)

    if not scheduler.running:
        # Tâche de publication toutes les 60 secondes
        scheduler.add_job(_publish_due_posts, IntervalTrigger(seconds=60), id="publish_posts")

        # Tâche de surveillance Google Sheets toutes les 2 minutes
        scheduler.add_job(_check_auto_publish_sheets, IntervalTrigger(minutes=2), id="check_sheets")

        # Le cycle de vie historique retraitait les mêmes SocialPost que
        # _publish_due_posts(). Il est volontairement désactivé pour éviter
        # deux appels Facebook concurrents ; le Pipeline V2 est traité par la
        # tâche dédiée ci-dessous.

        # Tâche de nettoyage toutes les 24 heures
        scheduler.add_job(_cleanup_old_failed_posts, IntervalTrigger(hours=24), id="cleanup_failed_posts")

        # Tâche Pipeline V2 : lignes planifiées (date_publication)
        scheduler.add_job(
            _process_scheduled_pipeline_rows,
            IntervalTrigger(seconds=60),
            id="process_scheduled_pipeline_rows",
        )

        scheduler.add_job(_follow_zernio_posts, IntervalTrigger(seconds=60), id="follow_zernio_posts")
        scheduler.add_job(
            _refresh_post_metrics,
            IntervalTrigger(minutes=30),
            id="refresh_post_metrics",
            next_run_time=datetime.now(timezone.utc) + timedelta(minutes=1),
        )

        scheduler.start()
        local_logger.info("[Scheduler] Scheduler démarré avec succès")


def stop_scheduler() -> None:
    """Arrête le planificateur de tâches"""
    if scheduler.running:
        scheduler.shutdown()
        logger.info("[Scheduler] Scheduler arrêté")
