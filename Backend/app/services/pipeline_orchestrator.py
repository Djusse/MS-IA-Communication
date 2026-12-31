"""
PipelineOrchestrator — Chef d'orchestre du Pipeline V2.

Gère un batch de publications issues d'un fichier Excel. Chaque ligne du
batch est traitée de manière asynchrone avec isolation des erreurs : une ligne
en échec ne bloque pas les autres.

Responsabilités de ce module (task 10.1) :
  - `run_batch`      : créer le PipelineBatch en BDD, parser l'Excel, lancer
                       le traitement asynchrone et retourner le batch_id immédiatement.
  - `_update_status` : mettre à jour le statut d'une PipelineRow en BDD.
  - `_process_row`   : stub — implémenté en task 10.3
  - `_run_video_pipeline`   : stub — implémenté en task 10.2
  - `_run_linkedin_pipeline`: stub — implémenté en task 10.3

Requirements : 9.1, 9.2, 10.1, 15.1, 15.2
"""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Callable, Optional
from zoneinfo import ZoneInfo

from sqlalchemy import and_, or_

from app.core.config import settings
from app.models.pipeline import PipelineBatch, PipelineRow, PipelineStatus
from app.services.excel_corrections import Corrections
from app.services.excel_importer import ExcelImporter, ExcelRowV2, serialize_excel_row
from app.services.llm_json import loads_llm_structured, looks_like_structured_payload
from app.services.video_script import (
    fallback_legende,
    hashtags_from_terms,
    legende_caption_from_terms,
    merge_caption_hashtags,
)

if TYPE_CHECKING:
    from sqlalchemy.orm import Session

    from app.services.ai_service_v2 import AIServiceV2
    from app.services.routing_engine import RoutingEngine
    from app.services.social_publisher import SocialPublisher
    from app.services.srt_generator import SRTGenerator
    from app.services.storage_service import StorageService
    from app.services.tts_service import TTSService
    from app.services.video_composer import VideoComposer

logger = logging.getLogger(__name__)


import re as _re

# ---------------------------------------------------------------------------
# Sanitisation TTS — suppression des marqueurs structurels AI
# ---------------------------------------------------------------------------

# Marqueurs de section que l'IA peut inclure dans sa sortie brute.
# Le TTS ne doit jamais prononcer ces balises ni le contenu de la légende.
_MARKER_SCRIPT_RE = _re.compile(
    r"^\s*-{2,}\s*script\s*-{2,}\s*$", _re.IGNORECASE | _re.MULTILINE
)
_MARKER_LEGENDE_RE = _re.compile(
    r"^\s*-{2,}\s*l[eé]gende\s*-{2,}\s*$", _re.IGNORECASE | _re.MULTILINE
)
# Variantes « clé : valeur » (SCRIPT: … LEGENDE: …) sur une seule ligne.
_COLON_SCRIPT_RE = _re.compile(
    r"(?im)^\s*script\s*:\s*$"
)
_COLON_LEGENDE_RE = _re.compile(
    r"(?im)^\s*l[eé]gende\s*:\s*$"
)


def sanitize_narration_for_tts(text: str) -> str:
    """Supprime les marqueurs structurels (---SCRIPT---, ---LEGENDE---, etc.)
    et ne conserve que la narration destinée à la synthèse vocale.

    Gère deux familles de marqueurs :
      - ``---SCRIPT---`` / ``---LEGENDE---`` (dash-style, sur leur propre ligne)
      - ``SCRIPT:`` / ``LEGENDE:`` (colon-style, en-tête seul sur une ligne)

    Si aucun marqueur n'est trouvé, le texte est retourné tel quel (strip).
    Si seul un marqueur SCRIPT est trouvé, tout ce qui suit est retourné.
    Si seul un marqueur LEGENDE est trouvé, tout ce qui précède est retourné.
    """
    if not text:
        return ""

    result = text.strip()

    # --- Dash-style : ---SCRIPT--- ... ---LEGENDE--- ---
    script_m = _MARKER_SCRIPT_RE.search(result)
    legende_m = _MARKER_LEGENDE_RE.search(result)

    if script_m and legende_m:
        # Prendre le texte entre les deux marqueurs
        start = script_m.end()
        end = legende_m.start()
        if start < end:
            return result[start:end].strip()
        # Marqueurs dans le mauvais ordre — retourner ce qui suit ---SCRIPT---
        return result[start:].strip()
    if legende_m:
        # Pas de marqueur SCRIPT : retourner tout ce qui précède ---LEGENDE---
        return result[: legende_m.start()].strip()
    if script_m:
        # Marqueur SCRIPT sans LEGENDE : tout ce qui suit
        return result[script_m.end():].strip()

    # --- Colon-style : SCRIPT:\n...\nLEGENDE:\n... ---
    script_c = _COLON_SCRIPT_RE.search(result)
    legende_c = _COLON_LEGENDE_RE.search(result)

    if script_c and legende_c:
        start = script_c.end()
        end = legende_c.start()
        if start < end:
            return result[start:end].strip()
        return result[start:].strip()
    if legende_c:
        return result[: legende_c.start()].strip()
    if script_c:
        return result[script_c.end():].strip()

    return result


def extract_narration_text(script_content: str) -> str:
    """Retourne uniquement la narration d'un script validé.

    Les scripts de l'interface sont souvent stockés comme une liste JSON de
    scènes. Le JSON complet (notamment les descriptions visuelles) ne doit pas
    être envoyé au TTS. Les anciens scripts en texte brut restent supportés.
    Les éventuels marqueurs structurels (---SCRIPT---, ---LEGENDE---) sont
    également supprimés.
    """
    if not script_content:
        return ""

    try:
        payload = json.loads(script_content)
    except (TypeError, json.JSONDecodeError):
        payload = loads_llm_structured(script_content)
        if payload is None:
            return sanitize_narration_for_tts(str(script_content))

    if isinstance(payload, dict):
        scenes = payload.get("scenes")
        if isinstance(scenes, list):
            payload = scenes
        else:
            for key in ("narration", "script", "text", "texte"):
                value = payload.get(key)
                if isinstance(value, str) and value.strip():
                    return sanitize_narration_for_tts(value)
            return sanitize_narration_for_tts(str(script_content))

    if isinstance(payload, list):
        narrations = []
        for scene in payload:
            if isinstance(scene, str) and scene.strip():
                narrations.append(sanitize_narration_for_tts(scene))
            elif isinstance(scene, dict):
                for key in ("narration", "script", "text", "texte"):
                    value = scene.get(key)
                    if isinstance(value, str) and value.strip():
                        narrations.append(sanitize_narration_for_tts(value))
                        break
        if narrations:
            return " ".join(n for n in narrations if n)

    return sanitize_narration_for_tts(str(script_content))


def _split_narration_into_scenes(narration: str, title: str = "Vidéo") -> list[dict]:
    """Découpe une narration continue en plusieurs scènes persistables.

    Filet de sécurité pour les sorties IA qui ne respectent pas le format JSON
    de scènes : sans ce découpage, une vidéo Excel générée par IA ne
    contiendrait qu'une seule scène. Le texte est réparti par phrases, en
    regroupant les fragments courts pour obtenir des scènes lisibles.
    """
    text = sanitize_narration_for_tts(narration or "").strip()
    if not text:
        return []

    fragments = [
        fragment.strip()
        for fragment in _re.split(r"(?<=[.!?…])\s+", text)
        if fragment and fragment.strip()
    ]
    if len(fragments) <= 1:
        return []

    # Regroupe les phrases pour viser au moins 2 scènes équilibrées.
    target_scenes = max(2, min(round(len(fragments) / 2), 10))
    chunk_size = max(1, -(-len(fragments) // target_scenes))
    groups = [
        fragments[i:i + chunk_size]
        for i in range(0, len(fragments), chunk_size)
    ]

    return [
        {
            "id": str(uuid.uuid4()),
            "index": position,
            "title": f"{title} — Scène {position}",
            "narration": " ".join(group),
            "is_dirty": False,
        }
        for position, group in enumerate(groups, start=1)
        if group
    ]


def normalize_generated_script(script_content: str, title: str = "Vidéo") -> tuple[str, list[dict]]:
    """Normalise une sortie IA en narration TTS et scènes persistables."""
    if not script_content:
        return "", []
    try:
        payload = json.loads(script_content)
    except (TypeError, json.JSONDecodeError):
        payload = loads_llm_structured(script_content)
        if payload is None:
            return sanitize_narration_for_tts(str(script_content)), []

    if isinstance(payload, dict) and isinstance(payload.get("scenes"), list):
        payload = payload["scenes"]
    if not isinstance(payload, list):
        return extract_narration_text(script_content), []

    scenes: list[dict] = []
    for position, item in enumerate(payload, start=1):
        if isinstance(item, str):
            narration = sanitize_narration_for_tts(item)
            scene = {"index": position, "title": f"Scène {position}", "narration": narration}
        elif isinstance(item, dict):
            narration = next(
                (sanitize_narration_for_tts(item[key]) for key in ("narration", "script", "text", "texte")
                 if isinstance(item.get(key), str) and item[key].strip()),
                "",
            )
            if not narration:
                continue
            scene = {
                "index": item.get("index", position),
                "title": item.get("title") or f"Scène {position}",
                "narration": narration,
            }
        else:
            continue
        if scene["narration"]:
            scene["id"] = item.get("id") if isinstance(item, dict) and item.get("id") else str(uuid.uuid4())
            scene["is_dirty"] = False
            scenes.append(scene)

    if not scenes:
        return extract_narration_text(script_content), []
    return " ".join(scene["narration"] for scene in scenes), scenes


# Étapes d'une ligne SCHEDULED : contenu à fabriquer, ou prêt et en attente de sa date.
STEP_TO_PRODUCE = "scheduled"
STEP_READY = PipelineRow.STEP_READY
# Une vidéo qui fait tomber le serveur ne doit pas être reprise sans fin.
MAX_RESUMES = 2

# Un montage occupe à lui seul une bonne part de la mémoire du serveur : la limite
# vaut pour tous les lots réunis, pas seulement à l'intérieur de chacun.
_render_slots = asyncio.Semaphore(max(1, settings.PIPELINE_MAX_CONCURRENCY))


def fail_interrupted_rows(db: "Session") -> int:
    """Au démarrage, libère les lignes qu'un arrêt du serveur a laissées en cours.

    Une fabrication dont la date de publication n'est pas passée reprend toute seule ;
    les autres sont signalées en échec, sans quoi l'écran attendrait indéfiniment.
    Une publication en cours est laissée telle quelle : elle a pu partir.

    Returns:
        Nombre de lignes signalées en échec.
    """
    from app.models.project import Project, WorkflowStatus

    rows = db.query(PipelineRow).filter(PipelineRow.status.in_([
        PipelineStatus.PENDING, PipelineStatus.ROUTING, PipelineStatus.GENERATING,
        PipelineStatus.TTS, PipelineStatus.SRT, PipelineStatus.COMPOSING,
    ])).all()
    failed = 0
    for row in rows:
        resumes = (row.log_data or {}).get("resumes", 0)
        if (
            row.current_step != "review_generation"
            and is_future_publication(row.date_publication)
            and resumes < MAX_RESUMES
        ):
            row.status = PipelineStatus.SCHEDULED
            row.current_step = STEP_TO_PRODUCE
            row.log_data = {**(row.log_data or {}), "resumes": resumes + 1}
            continue
        failed += 1
        row.status = PipelineStatus.FAILED
        if row.current_step != "review_generation":
            row.current_step = "failed"
        row.error_message = "Le serveur a redémarré pendant le traitement. Relancez ce contenu."
        # Un projet déjà publié garde son état ; les autres quittent « en fabrication ».
        project = db.query(Project).filter(Project.id == row.project_id).first() if row.project_id else None
        if project and project.status == WorkflowStatus.VIDEO_GENERATING:
            project.status = WorkflowStatus.FAILED
    db.commit()
    return failed


def _was_sent(publication_log: dict) -> bool:
    """Le contenu est-il parti, maintenant ou lors d'un envoi fait à la main avant sa date ?"""
    return bool(publication_log.get("external_call")) or publication_log.get("status") in {
        "published", "processing",
    }


def utc_now() -> datetime:
    """Horloge injectable (patchable dans les tests)."""
    return datetime.utcnow()


def app_now() -> datetime:
    """Horloge applicative : heure locale naïve de ``APP_TIMEZONE``.

    Les dates du Pipeline V2 sont persistées en heure locale applicative naïve
    (cf. ``_to_naive_app_datetime`` côté endpoints). La décision de
    planification doit donc utiliser la même référence temporelle que les
    données stockées, sous peine de fausser le calcul près de l'instant présent.
    """
    return datetime.now(ZoneInfo(settings.APP_TIMEZONE)).replace(tzinfo=None)


def _as_naive_app_datetime(value: datetime) -> datetime:
    """Normalise une date en heure locale applicative naïve.

    Les dates conscientes du fuseau (aware) sont ramenées dans ``APP_TIMEZONE``;
    les dates naïves sont considérées comme déjà exprimées dans ce fuseau.
    """
    if value.tzinfo is None:
        return value
    return value.astimezone(ZoneInfo(settings.APP_TIMEZONE)).replace(tzinfo=None)


# Un ``external_id`` LinkedIn peut être soit une URL déjà exploitable, soit un
# URN brut (``urn:li:share:…``). Seules les valeurs convertibles en URL publique
# sont stockées dans ``published_url`` afin de ne jamais exposer un lien cassé.
_URL_RE = _re.compile(r"^https?://", _re.IGNORECASE)
_LINKEDIN_URN_RE = _re.compile(r"urn:li:(?:share|ugcPost|activity|update):[A-Za-z0-9_\-]+")


def linkedin_public_url(external_id: Optional[str]) -> str:
    """Convertit un identifiant LinkedIn en URL publique cliquable.

    Retourne une chaîne vide lorsque la valeur n'est pas convertible (afin
    d'éviter un lien invalide côté frontend).
    """
    value = (external_id or "").strip()
    if not value:
        return ""
    if _URL_RE.match(value):
        return value
    urn_match = _LINKEDIN_URN_RE.search(value)
    if urn_match:
        return f"https://www.linkedin.com/feed/update/{urn_match.group(0)}"
    return ""


def is_future_publication(date_publication: datetime, *, now: Optional[datetime] = None) -> bool:
    """Retourne True si la date de publication est strictement dans le futur."""
    reference = now if now is not None else app_now()
    return _as_naive_app_datetime(date_publication) > _as_naive_app_datetime(reference)


class PipelineOrchestrator:
    """
    Orchestre le pipeline de génération et publication pour un batch Excel.

    Tous les services sont injectés en paramètres du constructeur. Les valeurs
    par défaut instancient les implémentations réelles, ce qui permet
    l'injection de mocks lors des tests.

    Args:
        excel_importer:   Service d'import et validation du fichier Excel.
        routing_engine:   Moteur de sélection et d'injection des templates prompt.
        ai_service:       Service de génération de texte (stack V2 gratuite).
        tts_service:      Service de synthèse vocale Edge TTS.
        srt_generator:    Générateur de sous-titres .srt.
        video_composer:   Compositeur vidéo MoviePy.
        social_publisher: Service de publication sur les réseaux sociaux.
        storage_service:  Service de stockage MinIO.
    """

    def __init__(
        self,
        excel_importer: Optional["ExcelImporter"] = None,
        routing_engine: Optional["RoutingEngine"] = None,
        ai_service: Optional["AIServiceV2"] = None,
        tts_service: Optional["TTSService"] = None,
        srt_generator: Optional["SRTGenerator"] = None,
        video_composer: Optional["VideoComposer"] = None,
        social_publisher: Optional["SocialPublisher"] = None,
        storage_service: Optional["StorageService"] = None,
    ) -> None:
        # Lazy imports only when building defaults to avoid circular imports
        # and unnecessary heavy instantiation at import time.

        if excel_importer is None:
            excel_importer = ExcelImporter()
        if routing_engine is None:
            from app.services.prompt_template_service import PromptTemplateService
            from app.services.routing_engine import RoutingEngine as _RoutingEngine
            routing_engine = _RoutingEngine(PromptTemplateService())
        if ai_service is None:
            from app.services.ai_service_v2 import AIServiceV2 as _AIServiceV2
            ai_service = _AIServiceV2()
        if tts_service is None:
            from app.services.storage_service import StorageService as _StorageService
            from app.services.tts_service import TTSService as _TTSService
            _storage = storage_service if storage_service is not None else _StorageService()
            tts_service = _TTSService(_storage)
        if srt_generator is None:
            from app.services.srt_generator import SRTGenerator as _SRTGenerator
            srt_generator = _SRTGenerator()
        if video_composer is None:
            from app.services.video_composer import VideoComposer as _VideoComposer
            video_composer = _VideoComposer()
        if storage_service is None:
            from app.services.storage_service import StorageService as _StorageService
            storage_service = _StorageService()

        self._excel_importer: ExcelImporter = excel_importer
        self._routing_engine = routing_engine
        self._ai_service = ai_service
        self._tts_service = tts_service
        self._srt_generator = srt_generator
        self._video_composer = video_composer
        # Un publisher explicite est conservé pour les tests et les intégrations
        # historiques. En production, l'absence de ce paramètre active le service
        # Pipeline V2 qui appelle les publishers OAuth réels.
        self._social_publisher = social_publisher
        from app.services.pipeline_publication_service import (
            pipeline_publication_service,
        )
        self._pipeline_publication_service = pipeline_publication_service
        self._storage_service = storage_service

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    async def prepare_batch(
        self,
        file_bytes: bytes,
        filename: str,
        user_id: str,
        db: "Session",
        script_version_id: Optional[str] = None,
        publication_mode: str = "SIMULATION",
        real_publication_confirmed: bool = False,
        source: str = "google_sheets_review",
        corrections: Optional[Corrections] = None,
    ) -> str:
        """Crée un batch en revue et génère uniquement les contenus textuels."""
        result = self._excel_importer.parse(file_bytes, filename, corrections)
        if result.errors or not result.valid_rows:
            raise ValueError(f"Erreurs lors de l'import du fichier Excel : {result.errors or ['Aucune ligne valide']}")

        from app.services.pipeline_publication_service import PipelinePublicationService
        publication_mode = PipelinePublicationService.normalize_mode(publication_mode)
        if publication_mode == PipelinePublicationService.REAL_MODE and not real_publication_confirmed:
            raise ValueError("Confirmation obligatoire avant toute publication réelle automatique")

        batch = PipelineBatch(
            id=str(uuid.uuid4()), user_id=user_id, filename=filename,
            total_rows=len(result.valid_rows), status="REVIEW_PENDING",
            publication_mode=publication_mode,
            real_publication_confirmed=bool(real_publication_confirmed),
            source=source,
        )
        db.add(batch)
        db.flush()
        self._drop_unknown_projects(result.valid_rows, user_id, db)
        for excel_row in result.valid_rows:
            if script_version_id:
                excel_row.script_version_id = script_version_id
            db.add(PipelineRow(
                id=str(uuid.uuid4()), batch_id=batch.id, user_id=user_id,
                project_id=excel_row.project_id, row_number=excel_row.row_number,
                id_video=excel_row.id_video, type_publication=excel_row.type_publication,
                plateforme_cible=excel_row.plateforme_cible,
                status=PipelineStatus.GENERATING, current_step="review_generation",
                date_publication=excel_row.date_publication,
                excel_snapshot=serialize_excel_row(excel_row), log_data={"steps": []},
            ))
        db.commit()

        # Le batch est retourné immédiatement afin que l'interface puisse afficher
        # une progression réelle pendant la génération des contenus de revue.
        asyncio.create_task(self._prepare_review_batch(batch.id))
        return batch.id

    @staticmethod
    def _unknown_project_ids(rows: list[ExcelRowV2], user_id: str, db: "Session") -> set[str]:
        """Identifiants de projet absents, ou qui appartiennent à un autre compte."""
        from app.models.project import Project

        supplied = {row.project_id.strip() for row in rows if row.project_id and row.project_id.strip()}
        if not supplied:
            return set()
        owned = {
            project_id
            for (project_id,) in db.query(Project.id)
            .filter(Project.id.in_(supplied), Project.user_id == user_id)
            .all()
        }
        return supplied - owned

    def _drop_unknown_projects(self, rows: list[ExcelRowV2], user_id: str, db: "Session") -> None:
        """Détache ces lignes : la production leur créera un nouveau projet."""
        unknown = self._unknown_project_ids(rows, user_id, db)
        for row in rows:
            if row.project_id and (not row.project_id.strip() or row.project_id.strip() in unknown):
                row.project_id = None

    async def _prepare_review_batch(self, batch_id: str) -> None:
        """Génère les contenus de revue en arrière-plan avec une session isolée."""
        from app.core.db import SessionLocal

        async_db = SessionLocal()
        try:
            batch = async_db.query(PipelineBatch).filter(PipelineBatch.id == batch_id).first()
            if not batch or batch.status == "CANCELLED":
                return
            rows = async_db.query(PipelineRow).filter(PipelineRow.batch_id == batch_id).all()
            semaphore = asyncio.Semaphore(settings.PIPELINE_MAX_CONCURRENCY)
            await asyncio.gather(*[
                self._prepare_review_row(row, batch_id, async_db, semaphore)
                for row in rows
            ])
            batch = async_db.query(PipelineBatch).filter(PipelineBatch.id == batch_id).first()
            if batch and batch.status != "CANCELLED":
                failed = async_db.query(PipelineRow).filter(
                    PipelineRow.batch_id == batch_id, PipelineRow.status == PipelineStatus.FAILED
                ).count()
                batch.status = "FAILED" if failed == len(rows) else "REVIEW_PENDING"
                async_db.commit()
        except asyncio.CancelledError:
            logger.info("Préparation de revue annulée pour batch_id=%s", batch_id)
            raise
        except Exception:
            logger.exception("Préparation du batch de revue échouée: %s", batch_id)
        finally:
            async_db.close()

    async def _prepare_review_row(self, pipeline_row: PipelineRow, batch_id: str, db: "Session", semaphore: asyncio.Semaphore) -> None:
        """Génère le texte de revue sans aucun effet vidéo/social."""
        from app.services.excel_importer import deserialize_excel_row
        async with semaphore:
            try:
                batch = db.query(PipelineBatch).filter(PipelineBatch.id == batch_id).first()
                if not batch or batch.status == "CANCELLED":
                    return
                excel_row = deserialize_excel_row(pipeline_row.excel_snapshot or {})
                prompt = self._routing_engine.route(excel_row, db)
                generation = await self._ai_service.generate(prompt, excel_row.type_publication)
                if excel_row.type_publication == "message_linkedin":
                    content = (generation.message_linkedin or "").strip()
                    if not content:
                        raise ValueError("Le message LinkedIn généré est vide")
                    pipeline_row.script = content
                else:
                    content, scenes = normalize_generated_script(
                        generation.script or "",
                        excel_row.nom_produit or "Vidéo",
                    )
                    if not scenes and getattr(generation, "scenes", None):
                        content, scenes = normalize_generated_script(
                            json.dumps({"scenes": generation.scenes}, ensure_ascii=False),
                            excel_row.nom_produit or "Vidéo",
                        )
                    if not content:
                        raise ValueError("Le script vidéo généré est vide")
                    pipeline_row.script = (
                        json.dumps(scenes, ensure_ascii=False) if scenes else content
                    )
                    caption = (generation.legende or "").strip()
                    if looks_like_structured_payload(caption):
                        caption = ""
                    if not caption:
                        caption = await self._generate_legende_fallback(content)
                    pipeline_row.caption = caption
                pipeline_row.status = PipelineStatus.REVIEW_PENDING
                pipeline_row.current_step = "review_pending"
                # Le provider et la taille du contenu sont tracés : sans eux, une
                # sortie tronquée est impossible à rattacher à un modèle.
                pipeline_row.log_data = {"steps": [{
                    "step": "REVIEW_GENERATION",
                    "status": "ok",
                    "provider": getattr(generation, "provider_used", None),
                    "content_length": len(pipeline_row.script or ""),
                    "timestamp": datetime.utcnow().isoformat(),
                }]}
                db.commit()
            except Exception as exc:
                logger.exception("Préparation de revue échouée pour row_id=%s", pipeline_row.id)
                pipeline_row.status = PipelineStatus.FAILED
                pipeline_row.current_step = "review_generation"
                pipeline_row.error_message = str(exc)
                db.commit()

    async def confirm_batch(self, batch_id: str, user_id: str, db: "Session") -> None:
        """Déverrouille un batch et démarre la production en arrière-plan."""
        batch = db.query(PipelineBatch).filter(PipelineBatch.id == batch_id, PipelineBatch.user_id == user_id).first()
        if not batch:
            raise ValueError("Batch introuvable")
        rows = db.query(PipelineRow).filter(PipelineRow.batch_id == batch_id).order_by(PipelineRow.row_number).all()
        if not rows or any(row.status != PipelineStatus.REVIEWED for row in rows):
            raise ValueError("Tous les scripts et messages doivent être validés avant le lancement")
        for row in rows:
            row.status = PipelineStatus.SCHEDULED if is_future_publication(row.date_publication) else PipelineStatus.PENDING
            row.current_step = "scheduled" if row.status == PipelineStatus.SCHEDULED else "pending"
        batch.status = "READY"
        db.commit()

        # Ne pas bloquer la requête HTTP pendant la génération vidéo/publication.
        if any(row.status == PipelineStatus.PENDING for row in rows):
            asyncio.create_task(self._run_confirmed_batch(batch_id))
        if any(row.status == PipelineStatus.SCHEDULED for row in rows):
            self.start_planned_production()

    async def retry_row(self, row_id: str, user_id: str, db: "Session") -> PipelineRow:
        """Relance la production d'une ligne en échec, sans refaire tout le lot."""
        row = db.query(PipelineRow).filter(
            PipelineRow.id == row_id, PipelineRow.user_id == user_id,
        ).first()
        if not row:
            raise ValueError("Ligne introuvable")
        if row.status != PipelineStatus.FAILED or row.current_step == "review_generation":
            raise ValueError("Seul un contenu dont la production a échoué peut être relancé")
        row.status = PipelineStatus.PENDING
        row.current_step = "pending"
        row.error_message = None
        batch = db.query(PipelineBatch).filter(PipelineBatch.id == row.batch_id).first()
        if batch:
            batch.status = "RUNNING"
        db.commit()
        asyncio.create_task(self._run_confirmed_batch(row.batch_id, row.id))
        return row

    async def _run_confirmed_batch(self, batch_id: str, row_id: Optional[str] = None) -> None:
        """Exécute la production immédiate dans une session indépendante."""
        from app.core.db import SessionLocal
        from app.services.excel_importer import deserialize_excel_row

        async_db = SessionLocal()
        try:
            pending = async_db.query(PipelineRow).filter(
                PipelineRow.batch_id == batch_id,
                PipelineRow.status == PipelineStatus.PENDING,
            )
            if row_id:
                pending = pending.filter(PipelineRow.id == row_id)
            rows = pending.order_by(PipelineRow.row_number).all()
            semaphore = asyncio.Semaphore(settings.PIPELINE_MAX_CONCURRENCY)
            await asyncio.gather(*[
                self._process_row(
                    deserialize_excel_row(row.excel_snapshot or {}),
                    batch_id,
                    async_db,
                    semaphore,
                )
                for row in rows
            ])
            self._finalize_batch(async_db, batch_id, len(
                async_db.query(PipelineRow).filter(PipelineRow.batch_id == batch_id).all()
            ))
        except Exception:
            logger.exception("Production du batch confirmé échouée: %s", batch_id)
        finally:
            async_db.close()

    async def update_review_content(self, row_id: str, user_id: str, content: str, db: "Session") -> PipelineRow:
        row = db.query(PipelineRow).filter(PipelineRow.id == row_id, PipelineRow.user_id == user_id).first()
        if not row:
            raise ValueError("Ligne introuvable")
        if not content.strip():
            raise ValueError("Le contenu ne peut pas être vide")
        row.script = content.strip()
        row.status = PipelineStatus.REVIEW_PENDING
        row.current_step = "review_pending"
        row.reviewed_by = None
        row.reviewed_at = None
        db.commit()
        return row

    async def regenerate_review_row(self, row_id: str, user_id: str, db: "Session") -> PipelineRow:
        """Relance la génération du contenu d'une ligne en revue.

        Sert notamment après un échec de tous les fournisseurs LLM (quota
        atteint, service indisponible) : la ligne reste exploitable sans
        reprendre tout le lot depuis le fichier Excel.
        """
        row = db.query(PipelineRow).filter(
            PipelineRow.id == row_id,
            PipelineRow.user_id == user_id,
        ).first()
        if not row:
            raise ValueError("Ligne introuvable")
        if row.status == PipelineStatus.REVIEWED:
            raise ValueError("Ce contenu est déjà validé")

        batch = db.query(PipelineBatch).filter(PipelineBatch.id == row.batch_id).first()
        if batch and batch.status not in ("REVIEW_PENDING", "FAILED"):
            raise ValueError(
                f"Le lot n'est plus en revue (statut {batch.status}) : régénération impossible"
            )

        row.status = PipelineStatus.GENERATING
        row.current_step = "review_generation"
        row.error_message = None
        db.commit()

        await self._prepare_review_row(row, row.batch_id, db, asyncio.Semaphore(1))
        db.refresh(row)

        # Un lot marqué FAILED redevient exploitable dès qu'une ligne aboutit.
        if batch and batch.status == "FAILED" and row.status != PipelineStatus.FAILED:
            batch.status = "REVIEW_PENDING"
            db.commit()

        return row

    def validate_review_row(self, row_id: str, user_id: str, db: "Session") -> PipelineRow:
        row = db.query(PipelineRow).filter(PipelineRow.id == row_id, PipelineRow.user_id == user_id).first()
        if not row:
            raise ValueError("Ligne introuvable")
        previous_pending = db.query(PipelineRow).filter(
            PipelineRow.batch_id == row.batch_id,
            PipelineRow.row_number < row.row_number,
            PipelineRow.status != PipelineStatus.REVIEWED,
        ).first()
        if previous_pending:
            raise ValueError("Validez d'abord le contenu précédent dans l'ordre")
        if not (row.script or "").strip():
            raise ValueError("Le contenu est vide")
        row.status = PipelineStatus.REVIEWED
        row.current_step = "reviewed"
        row.reviewed_by = user_id
        row.reviewed_at = datetime.utcnow()
        db.commit()
        return row

    async def run_batch(
        self,
        file_bytes: bytes,
        filename: str,
        user_id: str,
        db: "Session",
        script_version_id: Optional[str] = None,
        force: bool = False,
        publication_mode: str = "SIMULATION",
        real_publication_confirmed: bool = False,
        source: str = "excel_direct",
    ) -> str:
        """
        Lance le traitement d'un batch de publications Excel.

        Étapes :
        1. Parser le fichier Excel via ExcelImporter.
        2. Créer l'enregistrement PipelineBatch en BDD.
        3. Créer un PipelineRow (PENDING) par ligne valide en BDD.
        4. Lancer le traitement asynchrone (fire-and-forget) avec un Semaphore
           pour limiter la concurrence à settings.PIPELINE_MAX_CONCURRENCY.
        5. Retourner immédiatement le batch_id.

        Args:
            file_bytes: Contenu brut du fichier Excel.
            filename:   Nom d'origine du fichier (utilisé pour la validation d'extension).
            user_id:    Identifiant de l'utilisateur déclenchant le batch.
            db:         Session SQLAlchemy active (fournie par la dépendance FastAPI).

        Returns:
            L'identifiant UUID du PipelineBatch créé.

        Raises:
            ValueError: Si l'ImportResult ne contient aucune ligne valide.
        """
        # 1 — Parsing Excel
        logger.info(
            "PipelineOrchestrator.run_batch : démarrage — fichier=%r user_id=%s",
            filename,
            user_id,
        )
        result = self._excel_importer.parse(file_bytes, filename)

        if result.errors:
            logger.error(
                "PipelineOrchestrator.run_batch : erreurs d'import — %s",
                result.errors,
            )
            raise ValueError(
                f"Erreurs lors de l'import du fichier Excel : {result.errors}"
            )

        # Sécurité d'intégrité : un project_id fourni dans l'Excel mais absent de
        # la table `projects` ferait échouer l'insertion des PipelineRow sur la
        # contrainte de clé étrangère (500). On neutralise ces identifiants
        # orphelins afin de laisser la pipeline autonome créer le projet.
        missing_project_ids = self._unknown_project_ids(result.valid_rows, user_id, db)
        if missing_project_ids:
            logger.warning(
                "PipelineOrchestrator.run_batch : project_id introuvable(s) "
                "ignoré(s) — %s (la pipeline créera automatiquement le projet)",
                sorted(missing_project_ids),
            )

        # Les écrans du workflow manuel peuvent être remontés plusieurs fois
        # (retour arrière, remount React, double clic). Une ligne déjà liée au
        # même projet est donc la source de vérité : on réutilise son batch au
        # lieu de recréer un artefact et de relancer les providers.
        # `force` reste réservé à une relance explicite après un échec ou à une
        # régénération demandée par l'utilisateur.
        #
        # Cette réutilisation est strictement réservée au parcours manuel, qui
        # soumet une seule ligne portant un id_video fabriqué à partir du projet
        # et de la version de script. En mode Excel, id_video est un libellé
        # métier que plusieurs lignes peuvent partager tout en produisant des
        # vidéos différentes : réutiliser un batch y supprimerait des lignes
        # légitimes.
        reusable_keys = (
            {
                (row.project_id, row.type_publication, row.id_video)
                for row in result.valid_rows
                if row.project_id and row.id_video
            }
            if len(result.valid_rows) == 1
            else set()
        )
        if not force and reusable_keys:
            existing_row = (
                db.query(PipelineRow)
                .filter(
                    PipelineRow.user_id == user_id,
                    or_(
                        *(
                            and_(
                                PipelineRow.project_id == project_id,
                                PipelineRow.type_publication == publication_type,
                                PipelineRow.id_video == video_id,
                            )
                            for project_id, publication_type, video_id in reusable_keys
                        )
                    ),
                )
                .order_by(PipelineRow.created_at.desc())
                .first()
            )
            if existing_row:
                logger.info(
                    "PipelineOrchestrator.run_batch : artefact existant réutilisé "
                    "— project_id=%s batch_id=%s status=%s",
                    existing_row.project_id,
                    existing_row.batch_id,
                    existing_row.status,
                )
                return existing_row.batch_id

        # Aucun artefact réutilisable : les project_id orphelins ne doivent pas
        # violer la clé étrangère lors de la création de la nouvelle PipelineRow.
        # Cette neutralisation intervient volontairement après le contrôle
        # d'idempotence afin qu'un batch historique puisse encore être retrouvé.
        if missing_project_ids:
            for row in result.valid_rows:
                if row.project_id and row.project_id.strip() in missing_project_ids:
                    row.project_id = None

        logger.info(
            "PipelineOrchestrator.run_batch : %d ligne(s) valide(s), "
            "%d ignorée(s) — fichier=%r",
            len(result.valid_rows),
            len(result.skipped_rows),
            filename,
        )

        # 2 — Création du PipelineBatch
        from app.services.pipeline_publication_service import PipelinePublicationService
        publication_mode = PipelinePublicationService.normalize_mode(publication_mode)
        if publication_mode == PipelinePublicationService.REAL_MODE and not real_publication_confirmed:
            raise ValueError("Confirmation obligatoire avant toute publication réelle automatique")

        batch = PipelineBatch(
            id=str(uuid.uuid4()),
            user_id=user_id,
            filename=filename,
            total_rows=len(result.valid_rows),
            status="RUNNING",
            publication_mode=publication_mode,
            real_publication_confirmed=bool(real_publication_confirmed),
            source=source,
        )
        db.add(batch)
        db.commit()
        db.refresh(batch)
        batch_id: str = batch.id

        logger.info(
            "PipelineOrchestrator.run_batch : PipelineBatch créé — batch_id=%s total_rows=%d",
            batch_id,
            batch.total_rows,
        )

        # 3 — Création des PipelineRow (une par ligne valide)
        pipeline_rows: list[PipelineRow] = []
        immediate_rows: list[tuple[ExcelRowV2, PipelineRow]] = []
        scheduled_count = 0

        for excel_row in result.valid_rows:
            if script_version_id:
                excel_row.script_version_id = script_version_id
            future = is_future_publication(excel_row.date_publication)
            initial_status = PipelineStatus.SCHEDULED if future else PipelineStatus.PENDING
            initial_step = "scheduled" if future else "PENDING"

            row_record = PipelineRow(
                id=str(uuid.uuid4()),
                batch_id=batch_id,
                user_id=user_id,
                # Le projet choisi dans le workflow manuel est la source de
                # vérité dès la création. Cela évite qu'une ligne soit liée à
                # un projet historique avant la résolution stricte de la
                # version de script demandée.
                project_id=excel_row.project_id,
                row_number=excel_row.row_number,
                id_video=excel_row.id_video,
                type_publication=excel_row.type_publication,
                plateforme_cible=excel_row.plateforme_cible,
                status=initial_status,
                current_step=initial_step,
                date_publication=excel_row.date_publication,
                excel_snapshot=serialize_excel_row(excel_row),
                log_data={"steps": []},
            )
            db.add(row_record)
            pipeline_rows.append(row_record)

            if future:
                scheduled_count += 1
                logger.info(
                    "PipelineOrchestrator.run_batch : ligne %d planifiée — "
                    "id_video=%r date_publication=%s",
                    excel_row.row_number,
                    excel_row.id_video,
                    excel_row.date_publication.isoformat(),
                )
            else:
                immediate_rows.append((excel_row, row_record))

        db.commit()
        for r in pipeline_rows:
            db.refresh(r)

        logger.info(
            "PipelineOrchestrator.run_batch : %d PipelineRow(s) créées "
            "(%d immédiates, %d planifiées) — batch_id=%s",
            len(pipeline_rows),
            len(immediate_rows),
            scheduled_count,
            batch_id,
        )

        # 4 — Lancement asynchrone (fire-and-forget) pour les lignes immédiates
        semaphore = asyncio.Semaphore(settings.PIPELINE_MAX_CONCURRENCY)

        async def _process_all() -> None:
            # Ouvrir une nouvelle session SQLAlchemy dédiée à la tâche async.
            # La session de la requête HTTP sera fermée avant la fin du traitement,
            # donc on ne peut pas la réutiliser ici.
            from app.core.db import SessionLocal as _SessionLocal
            async_db = _SessionLocal()
            try:
                if not immediate_rows:
                    self._finalize_batch(async_db, batch_id, len(pipeline_rows))
                    return

                tasks = [
                    self._process_row(
                        row=excel_row,
                        batch_id=batch_id,
                        db=async_db,
                        semaphore=semaphore,
                    )
                    for excel_row, _ in immediate_rows
                ]
                results = await asyncio.gather(*tasks, return_exceptions=True)

                for i, res in enumerate(results):
                    if isinstance(res, Exception):
                        logger.error(
                            "PipelineOrchestrator: exception non gérée pour la ligne %d — %s",
                            immediate_rows[i][0].row_number,
                            res,
                        )

                self._finalize_batch(async_db, batch_id, len(pipeline_rows))
            finally:
                async_db.close()

        asyncio.create_task(_process_all())
        if scheduled_count:
            self.start_planned_production()

        # 5 — Retour immédiat du batch_id
        return batch_id

    # ------------------------------------------------------------------
    # Status update helper
    # ------------------------------------------------------------------

    def _update_status(
        self,
        db: "Session",
        row_id: str,
        status: "PipelineStatus",
        step: str,
        error: Optional[str] = None,
    ) -> None:
        """
        Met à jour le statut d'une PipelineRow en BDD.

        Args:
            db:     Session SQLAlchemy active.
            row_id: Identifiant UUID de la PipelineRow à mettre à jour.
            status: Nouveau statut (PipelineStatus enum).
            step:   Étape courante (ex : "ROUTING", "GENERATING", …).
            error:  Message d'erreur optionnel (renseigné en cas d'échec).
        """
        try:
            row: Optional[PipelineRow] = db.query(PipelineRow).filter(
                PipelineRow.id == row_id
            ).first()

            if row is None:
                logger.warning(
                    "_update_status : PipelineRow introuvable — row_id=%s", row_id
                )
                return

            row.status = status
            row.current_step = step
            row.updated_at = datetime.utcnow()

            if error is not None:
                row.error_message = error

            db.commit()
            db.refresh(row)  # Rafraîchir pour s'assurer que les changements sont bien appliqués

            logger.info(  # Changé de debug à info pour visibilité
                "_update_status : row_id=%s → status=%s step=%s error=%r",
                row_id,
                status.value,
                step,
                error,
            )
        except Exception as exc:
            logger.error(
                "_update_status : erreur mise à jour statut — row_id=%s status=%s step=%s : %s",
                row_id, status, step, exc
            )

    _planned_production: Optional[asyncio.Task] = None

    @classmethod
    def start_planned_production(cls) -> None:
        """Fabrique en arrière-plan les contenus planifiés, sans attendre leur date.

        Appelé à chaque import et par le scheduler, qui rattrape ainsi les lignes
        laissées par un redémarrage. Une seule fabrication tourne à la fois.
        """
        running = PipelineOrchestrator._planned_production
        if running is None or running.done():
            PipelineOrchestrator._planned_production = asyncio.create_task(cls._produce_in_background())

    @classmethod
    async def _produce_in_background(cls) -> None:
        from app.core.db import SessionLocal

        db = SessionLocal()
        try:
            await cls().produce_planned_rows(db)
        except Exception:  # noqa: BLE001
            logger.exception("Fabrication des contenus planifiés interrompue")
        finally:
            db.close()

    async def produce_planned_rows(self, db: "Session") -> int:
        """Fabrique une à une les lignes planifiées, la plus proche de sa date d'abord.

        Chaque contenu terminé attend ensuite sa date ; si elle est passée entre-temps,
        il est publié aussitôt.
        """
        produced = 0
        while True:
            # Relu à chaque tour : un import plus urgent a pu arriver entre-temps.
            row = (
                db.query(PipelineRow)
                .filter(
                    PipelineRow.status == PipelineStatus.SCHEDULED,
                    or_(PipelineRow.current_step.is_(None), PipelineRow.current_step != STEP_READY),
                )
                .order_by(PipelineRow.date_publication, PipelineRow.row_number)
                .first()
            )
            if row is None:
                return produced
            await self._resume_planned_row(row, db)
            produced += 1

    async def process_due_scheduled_rows(self, db: "Session") -> int:
        """
        Publie les contenus déjà fabriqués dont ``date_publication`` est échue.

        Appelé périodiquement par le scheduler APScheduler. Les contenus encore à
        fabriquer relèvent de ``produce_planned_rows`` : un montage de plusieurs
        minutes ne doit pas retarder une vidéo prête.

        Returns:
            Nombre de lignes traitées.
        """
        from app.services.scheduler_service import MAX_PUBLICATION_DELAY

        due_rows: list[PipelineRow] = (
            db.query(PipelineRow)
            .filter(
                PipelineRow.status == PipelineStatus.SCHEDULED,
                PipelineRow.current_step == STEP_READY,
                PipelineRow.date_publication <= app_now(),
            )
            .order_by(PipelineRow.date_publication)
            .all()
        )
        for row in due_rows:
            if app_now() - row.date_publication > MAX_PUBLICATION_DELAY:
                # Serveur resté éteint : rien ne part par surprise des jours plus tard.
                row.status, row.current_step = PipelineStatus.PUBLISHED, "simulated"
                row.error_message = (
                    "L’heure prévue est dépassée depuis plus d’un jour. "
                    "Rien n’a été envoyé, le contenu est conservé."
                )
                db.commit()
                self._finalize_batch(db, row.batch_id, row.batch.total_rows)
                continue
            if row.date_publication > app_now():
                continue  # Déplacée pendant l'envoi des lignes précédentes.
            await self._resume_planned_row(row, db)
        return len(due_rows)

    async def _resume_planned_row(self, pipeline_row: PipelineRow, db: "Session") -> None:
        """Reprend une ligne planifiée là où elle en est : fabrication ou publication."""
        from app.services.excel_importer import deserialize_excel_row

        row_id, batch_id = pipeline_row.id, pipeline_row.batch_id
        # Réservée d'un seul geste : l'utilisateur peut l'annuler ou la déplacer au même moment.
        claimed = db.query(PipelineRow).filter(
            PipelineRow.id == row_id,
            PipelineRow.status == PipelineStatus.SCHEDULED,
            PipelineRow.date_publication == pipeline_row.date_publication,
        ).update(
            {PipelineRow.status: PipelineStatus.PENDING, PipelineRow.current_step: "pending"},
            synchronize_session=False,
        )
        db.commit()
        db.refresh(pipeline_row)
        if not claimed:
            return
        try:
            if not pipeline_row.excel_snapshot:
                raise ValueError("Données Excel manquantes pour la ligne planifiée.")
            excel_row = deserialize_excel_row(pipeline_row.excel_snapshot)
            excel_row.date_publication = pipeline_row.date_publication
        except Exception as exc:  # noqa: BLE001
            logger.exception("Ligne planifiée illisible — row_id=%s", row_id)
            # Écrit sans intermédiaire : un échec d'écriture doit arrêter la boucle appelante.
            pipeline_row.status = PipelineStatus.FAILED
            pipeline_row.current_step = "failed"
            pipeline_row.error_message = f"Données Excel invalides : {exc}"
            db.commit()
        else:
            logger.info("Reprise d'une ligne planifiée — row_id=%s id_video=%r", row_id, excel_row.id_video)
            await self._process_row(
                row=excel_row, batch_id=batch_id, db=db, semaphore=asyncio.Semaphore(1),
            )

        batch = db.query(PipelineBatch).filter(PipelineBatch.id == batch_id).first()
        if batch is not None:
            self._finalize_batch(db, batch_id, batch.total_rows)

    def _hold_until_publication(self, db: "Session", row_id: str, batch_id: str) -> bool:
        """Met un contenu fabriqué en attente de sa date. ``False`` s'il part maintenant.

        Une simulation n'envoie rien : elle n'a aucune date à attendre.
        """
        from app.services.pipeline_publication_service import PipelinePublicationService

        row = db.query(PipelineRow).filter(PipelineRow.id == row_id).first()
        batch = db.query(PipelineBatch).filter(PipelineBatch.id == batch_id).first()
        if (
            row is None
            or batch is None
            or batch.publication_mode != PipelinePublicationService.REAL_MODE
            or not is_future_publication(row.date_publication)
        ):
            return False
        self._update_status(db, row_id, PipelineStatus.SCHEDULED, STEP_READY)
        logger.info("Contenu prêt, publication prévue le %s — row_id=%s", row.date_publication, row_id)
        return True

    # ------------------------------------------------------------------
    # Stubs — implémentés dans les tâches 10.2 et 10.3
    # ------------------------------------------------------------------

    async def _process_row(
        self,
        row: "ExcelRowV2",
        batch_id: str,
        db: "Session",
        semaphore: asyncio.Semaphore,
    ) -> None:
        """
        Wrapper principal pour le traitement d'une ligne du batch.

        Sélectionne le pipeline adapté au type de publication et isole les
        erreurs : un échec sur cette ligne ne bloque pas les autres.

        Requirements : 8.1, 8.2, 8.3, 9.2

        Args:
            row:       Ligne Excel validée à traiter.
            batch_id:  Identifiant UUID du PipelineBatch.
            db:        Session SQLAlchemy active.
            semaphore: Semaphore asyncio pour limiter la concurrence.
        """
        async with semaphore:
            # Récupérer la PipelineRow correspondante en BDD
            pipeline_row: Optional[PipelineRow] = (
                db.query(PipelineRow)
                .filter(
                    PipelineRow.batch_id == batch_id,
                    PipelineRow.row_number == row.row_number,
                )
                .first()
            )

            if pipeline_row is None:
                logger.error(
                    "_process_row : PipelineRow introuvable — "
                    "batch_id=%s row_number=%d",
                    batch_id,
                    row.row_number,
                )
                return

            try:
                if row.type_publication == "message_linkedin":
                    await self._run_linkedin_pipeline(
                        excel_row=row,
                        pipeline_row_id=pipeline_row.id,
                        batch_id=batch_id,
                        db=db,
                    )
                else:
                    await self._run_video_pipeline(
                        excel_row=row,
                        pipeline_row_id=pipeline_row.id,
                        batch_id=batch_id,
                        db=db,
                    )
            except Exception as exc:  # noqa: BLE001
                logger.exception(
                    "_process_row : FAILED — batch_id=%s row_number=%d — %s",
                    batch_id,
                    row.row_number,
                    exc,
                )
                self._update_status(
                    db,
                    pipeline_row.id,
                    PipelineStatus.FAILED,
                    "failed",
                    str(exc),
                )
                # Sync projet → FAILED
                try:
                    from app.models.project import Project, WorkflowStatus
                    db.refresh(pipeline_row)
                    if pipeline_row.project_id:
                        proj = db.query(Project).filter(Project.id == pipeline_row.project_id).first()
                        if proj:
                            proj.status = WorkflowStatus.FAILED
                            db.commit()
                except Exception:
                    pass

    async def _generate_legende_fallback(self, script: str) -> str:
        """Fournit toujours une légende de publication non vide.

        La légende est le message publié avec le post : elle doit être générée
        par l'IA à partir de la narration validée. Si aucun provider n'est
        disponible ou si la sortie est inexploitable, un extrait déterministe
        de la narration sert de dernier recours afin de ne jamais publier sans
        légende.

        Args:
            script: Narration validée de la vidéo.

        Returns:
            Une légende non vide, ou ``""`` si la narration elle-même est vide.
        """
        narration = extract_narration_text(script or "") or (script or "").strip()
        if not narration or looks_like_structured_payload(narration):
            return ""

        generate_legende = getattr(self._ai_service, "generate_legende", None)
        if callable(generate_legende):
            try:
                candidate = await generate_legende(narration)
            except Exception:
                logger.warning(
                    "_generate_legende_fallback : échec de la génération IA de "
                    "la légende, repli déterministe utilisé.",
                    exc_info=True,
                )
            else:
                if isinstance(candidate, str) and candidate.strip():
                    return candidate.strip()

        return fallback_legende(narration)

    async def _run_video_pipeline(
        self,
        excel_row: "ExcelRowV2",
        pipeline_row_id: str,
        batch_id: str,
        db: "Session",
    ) -> None:
        """
        Pipeline complet pour une publication de type 'video' (6 étapes).

        Étape 1 : ROUTING    — RoutingEngine sélectionne et assemble le prompt.
        Étape 2 : GENERATING — AIServiceV2 génère le script et la légende.
        Étape 3 : TTS        — TTSService synthétise le MP3 + timings.
        Étape 4 : SRT        — SRTGenerator produit le fichier .srt.
        Étape 5 : COMPOSING  — VideoComposer assemble le MP4 final.
        Étape 6 : PUBLISHING — SocialPublisher publie sur la plateforme cible.

        Chaque étape écrit ses résultats dans PipelineRow.log_data.
        Toute exception non gérée doit être interceptée par l'appelant
        (_process_row) qui marquera la ligne FAILED.

        Requirements : 9.1, 9.3, 9.4

        Args:
            excel_row:        Ligne Excel validée.
            pipeline_row_id:  Identifiant UUID de la PipelineRow en BDD.
            batch_id:         Identifiant UUID du PipelineBatch.
            db:               Session SQLAlchemy active.
        """
        from app.services.video_composer import VideoCompositionParams

        row_id = pipeline_row_id

        # ------------------------------------------------------------------
        # Création ou liaison du projet associé
        # ------------------------------------------------------------------
        from app.models.project import Project, WorkflowStatus

        # Vérifier si la pipeline_row a déjà un projet lié
        pipeline_row: Optional[PipelineRow] = db.query(PipelineRow).filter(
            PipelineRow.id == row_id
        ).first()

        # CORRECTION : Si project_id fourni dans Excel (workflow manuel), l'utiliser
        if excel_row.project_id and excel_row.project_id.strip():
            # Workflow manuel : projet existe déjà
            project_id_from_excel = excel_row.project_id.strip()

            logger.info(
                "🔍 Project ID trouvé dans Excel: %s", project_id_from_excel
            )

            project = db.query(Project).filter(Project.id == project_id_from_excel).first()

            if project:
                # Lier le projet existant à la pipeline_row
                if pipeline_row:
                    pipeline_row.project_id = project.id
                    db.commit()

                logger.info(
                    "=" * 80
                )
                logger.info(
                    "✅ ✅ PROJET EXISTANT LIÉ (WORKFLOW MANUEL) ✅ ✅"
                )
                logger.info(
                    "Project ID: %s", project.id
                )
                logger.info(
                    "Nom du projet: %s", project.name
                )
                logger.info(
                    "Pipeline Row ID: %s", pipeline_row.id if pipeline_row else "None"
                )
                logger.info(
                    "=" * 80
                )
            else:
                logger.error(
                    "❌ project_id fourni mais projet introuvable — project_id=%s",
                    project_id_from_excel
                )
        elif pipeline_row and not pipeline_row.project_id:
            # Cas Pipeline V2 autonome : créer automatiquement un projet
            project_name = excel_row.nom_produit or excel_row.id_video or f"Pipeline {row_id[:8]}"
            platforms_list = [excel_row.plateforme_cible] if excel_row.plateforme_cible else []

            project = Project(
                id=str(uuid.uuid4()),
                name=project_name[:255],
                status=WorkflowStatus.DRAFT,
                platforms=platforms_list,
                user_id=pipeline_row.user_id,
                created_at=datetime.utcnow(),
            )
            db.add(project)
            db.commit()

            # Lier le nouveau projet à la pipeline_row
            pipeline_row.project_id = project.id
            db.commit()

            logger.info(
                "_run_video_pipeline : Projet créé automatiquement (pipeline autonome) — project_id=%s name=%r",
                project.id, project_name
            )
        elif pipeline_row and pipeline_row.project_id:
            # Projet déjà lié : le titre et l'identité visuelle en dépendent.
            project = db.query(Project).filter(Project.id == pipeline_row.project_id).first()
            logger.info(
                "_run_video_pipeline : Projet déjà lié — project_id=%s",
                pipeline_row.project_id
            )

        # Helper — met à jour le statut du projet lié
        def _sync_project_status(new_status: WorkflowStatus) -> None:
            if pipeline_row and pipeline_row.project_id:
                proj = db.query(Project).filter(Project.id == pipeline_row.project_id).first()
                if proj:
                    proj.status = new_status
                    db.commit()

        # Helper — ajoute une entrée dans log_data["steps"] et persist.
        def _log_step(step: str, data: dict) -> None:
            pipeline_row: Optional[PipelineRow] = db.query(PipelineRow).filter(
                PipelineRow.id == row_id
            ).first()
            if pipeline_row is None:
                return
            previous = pipeline_row.log_data or {}
            steps = list(previous.get("steps") or [])
            steps.append({
                "step": step,
                "timestamp": datetime.utcnow().isoformat(),
                **data,
            })
            # Une colonne JSON ne détecte pas les mutations en place : seul un
            # nouvel objet marque l'attribut comme modifié, sans quoi seule la
            # première étape du journal était réellement enregistrée.
            pipeline_row.log_data = {**previous, "steps": steps}
            db.commit()

        async def _publish() -> None:
            await self._publish_video_row(
                excel_row=excel_row, row_id=row_id, batch_id=batch_id, db=db,
                log_step=_log_step, sync_project_status=_sync_project_status,
            )

        # Vidéo fabriquée à l'avance, ou dont seul l'envoi a échoué : rien à refaire.
        if pipeline_row and pipeline_row.video_url and pipeline_row.project_id:
            if not self._hold_until_publication(db, row_id, batch_id):
                await _publish()
            return

        # ------------------------------------------------------------------
        # Étape 1 — ROUTING
        # ------------------------------------------------------------------
        self._update_status(db, row_id, PipelineStatus.ROUTING, "routing")
        logger.info(
            "_run_video_pipeline : ROUTING — batch_id=%s row_id=%s id_video=%r",
            batch_id, row_id, excel_row.id_video,
        )

        prompt = self._routing_engine.route(excel_row, db)
        _log_step("ROUTING", {
            "status": "ok",
            "prompt_length": len(prompt),
        })
        logger.debug(
            "_run_video_pipeline : prompt assemblé — %d caractères", len(prompt)
        )

        # ------------------------------------------------------------------
        # Étape 2 — SCRIPT RETRIEVAL (Récupération du script validé)
        # ------------------------------------------------------------------
        self._update_status(db, row_id, PipelineStatus.GENERATING, "script_retrieval")
        logger.info(
            "_run_video_pipeline : SCRIPT RETRIEVAL — batch_id=%s row_id=%s",
            batch_id, row_id,
        )

        # CORRECTION : Récupérer le script validé depuis le projet au lieu de régénérer
        from app.models.script_version import ScriptVersion
        from app.models.generation_params import GenerationParams

        script_version = None
        script = ""
        generated_scenes: list[dict] = []
        legende = ""
        # Le contenu présent ici provient de la revue humaine pour les nouveaux
        # batches. Le statut a déjà été basculé en ROUTING ci-dessus, il ne faut
        # donc pas dépendre de ce statut pour retrouver le script validé.
        # Les anciens batches sans script continuent leur résolution historique.
        if pipeline_row and pipeline_row.script:
            script, generated_scenes = normalize_generated_script(
                pipeline_row.script,
                excel_row.nom_produit or excel_row.id_video or "Vidéo",
            )
            # La légende relue avec le script est celle qui sera publiée.
            legende = (pipeline_row.caption or "").strip()
        # Hashtags validés à concaténer à la légende finale (jamais confondus
        # avec le CTA, qui n'est jamais publié comme légende).
        validated_hashtags = ""
        requested_version_id = (getattr(excel_row, "script_version_id", None) or "").strip()
        logger.info(
            "_run_video_pipeline : script selection — project_id=%s requested_version_id=%s",
            pipeline_row.project_id if pipeline_row else None,
            requested_version_id or None,
        )

        if script:
            pass
        elif pipeline_row and pipeline_row.project_id:
            if requested_version_id:
                # La version est explicitement sélectionnée par l'utilisateur au
                # moment de l'upload (script_version_id). Son appartenance au
                # projet suffit donc : exiger en plus is_validated=True rejetait
                # des versions légitimes simplement parce que le bouton de
                # validation n'avait pas été actionné, bloquant toute la vidéo.
                script_version = db.query(ScriptVersion).filter(
                    ScriptVersion.id == requested_version_id,
                    ScriptVersion.project_id == pipeline_row.project_id,
                ).first()
                if script_version is None:
                    raise ValueError(
                        f"La version de script demandée est introuvable ou "
                        f"n'appartient pas au projet : {requested_version_id}"
                    )
                if not script_version.is_validated:
                    # Sélection explicite => validation implicite : l'utilisateur
                    # a choisi ce contenu pour la vidéo, on fige la version pour
                    # que le rendu et les reprises restent cohérents.
                    script_version.is_validated = True
                    db.commit()
                    logger.info(
                        "_run_video_pipeline : version %s validée implicitement "
                        "(sélection explicite à l'upload)",
                        requested_version_id,
                    )
            else:
                script_version = db.query(ScriptVersion).filter(
                    ScriptVersion.project_id == pipeline_row.project_id,
                    ScriptVersion.is_validated == True
                ).order_by(ScriptVersion.version.desc()).first()
                if script_version is None:
                    # Repli : aucune version marquée validée, on retient la plus
                    # récente du projet plutôt que d'échouer sur un détail de
                    # statut qui n'empêche pas le rendu.
                    script_version = db.query(ScriptVersion).filter(
                        ScriptVersion.project_id == pipeline_row.project_id
                    ).order_by(ScriptVersion.version.desc()).first()
                    if script_version is not None:
                        logger.warning(
                            "_run_video_pipeline : aucune version validée pour "
                            "project_id=%s, repli sur la version la plus récente "
                            "(version=%s)",
                            pipeline_row.project_id,
                            script_version.version,
                        )
        elif requested_version_id:
            raise ValueError(
                f"La version de script demandée nécessite un projet associé : {requested_version_id}"
            )

        if script_version and script_version.content:
            # Script validé trouvé - L'UTILISER
            # Le contenu BDD peut être un JSON de scènes : la voix off doit
            # utiliser uniquement les narrations validées, jamais les champs
            # visuels ou la représentation JSON elle-même.
            script = extract_narration_text(script_version.content)
            logger.info(
                "_run_video_pipeline : script resolved — requested_version_id=%s "
                "resolved_version_id=%s narration_length=%d narration_prefix=%r",
                requested_version_id or None,
                script_version.id,
                len(script),
                script[:120],
            )
            logger.info(
                "=" * 80
            )
            logger.info(
                "✅ ✅ ✅ SCRIPT VALIDÉ RÉCUPÉRÉ ✅ ✅ ✅"
            )
            logger.info(
                "Project ID: %s", pipeline_row.project_id if pipeline_row else "None"
            )
            logger.info(
                "Version: %d", script_version.version
            )
            logger.info(
                "Script (premiers 200 caractères): %s", script[:200]
            )
            logger.info(
                "Longueur totale: %d caractères", len(script)
            )
            logger.info(
                "=" * 80
            )
            _log_step("SCRIPT_RETRIEVAL", {
                "status": "ok",
                "source": "validated_script",
                "requested_version_id": requested_version_id or None,
                "resolved_version_id": script_version.id,
                "version": script_version.version,
                "script_length": len(script),
                "content_length": len(script_version.content),
            })

            # Récupérer la légende depuis generation_params.extracted_terms.
            # La légende est le message publié avec le post : elle provient de
            # l'IA (champ ``legende``/``caption`` des termes validés). Le CTA
            # n'est jamais utilisé comme légende ; les hashtags sont conservés
            # à part pour être ajoutés en fin de légende.
            if pipeline_row.project_id:
                gen_params = db.query(GenerationParams).filter(
                    GenerationParams.project_id == pipeline_row.project_id
                ).first()

                if gen_params and gen_params.extracted_terms:
                    terms = gen_params.extracted_terms
                    legende = legende_caption_from_terms(terms)
                    validated_hashtags = hashtags_from_terms(terms)
                    logger.info(
                        "✅ Légende IA récupérée depuis les termes validés "
                        "(length=%d, hashtags=%s)",
                        len(legende),
                        bool(validated_hashtags),
                    )
        elif requested_version_id:
            raise ValueError(f"La version de script demandée ne contient aucune narration : {requested_version_id}")
        elif not script:
            # Fallback : Générer via IA si aucun script validé ou déjà persisté
            logger.error(
                "=" * 80
            )
            logger.error(
                "❌ ❌ ❌ AUCUN SCRIPT VALIDÉ - UTILISATION IA ❌ ❌ ❌"
            )
            logger.error(
                "Project ID: %s", pipeline_row.project_id if pipeline_row else "None"
            )
            logger.error(
                "Pipeline Row existe: %s", "Oui" if pipeline_row else "Non"
            )
            logger.error(
                "=" * 80
            )
            generation = await self._ai_service.generate(prompt, "video")
            _scene_title = (excel_row.nom_produit or excel_row.id_video or "Vidéo")
            script, generated_scenes = normalize_generated_script(
                generation.script or "",
                title=_scene_title,
            )
            # Le parser vidéo peut exposer directement le tableau de scènes
            # (nouveau format JSON des templates Excel). On le reconstruit si
            # l'analyse du champ ``script`` n'a pas su le retrouver.
            direct_scenes = getattr(generation, "scenes", None)
            if not generated_scenes and isinstance(direct_scenes, list) and direct_scenes:
                script, generated_scenes = normalize_generated_script(
                    json.dumps({"scenes": direct_scenes}, ensure_ascii=False),
                    title=_scene_title,
                )
            # Dernier filet de sécurité : une narration continue est découpée
            # afin de ne jamais persister une vidéo Excel mono-scène.
            if not generated_scenes and script:
                generated_scenes = _split_narration_into_scenes(script, _scene_title)
            legende = generation.legende or ""
            _log_step("SCRIPT_RETRIEVAL", {
                "status": "ok",
                "source": "ai_generated",
                "provider": generation.provider_used,
                "script_length": len(script),
                "legende_length": len(legende),
            })
            logger.info(
                "_run_video_pipeline : script généré via '%s' — %d mots",
                generation.provider_used,
                len(script.split()),
            )

        # La légende est obligatoire : elle accompagne toujours la publication.
        # Si l'IA n'en a pas fourni (script validé sans légende validée), on en
        # demande une à partir de la narration ; en dernier recours, un extrait
        # déterministe évite toute légende vide.
        if not legende:
            legende = await self._generate_legende_fallback(script)

        # Les hashtags validés restent séparés de la légende IA jusqu'à
        # l'assemblage final. Sans termes validés, ceux du classeur s'appliquent.
        validated_hashtags = validated_hashtags or (excel_row.hashtags_suggeres or "").strip()
        if validated_hashtags and validated_hashtags in legende:
            validated_hashtags = ""
        legende = merge_caption_hashtags(legende, validated_hashtags)

        # Stocker le script et la légende dans pipeline_row pour accès ultérieur
        if pipeline_row:
            pipeline_row.script = script
            pipeline_row.caption = legende
            db.commit()

        # CORRECTION : persister un ScriptVersion pour les vidéos générées par Excel.
        # Sans ceci, la page /summary (GET /projects/{id}/script) renvoie une liste
        # vide car elle lit la table script_versions, qui n'était alimentée que par
        # le workflow manuel (workflow_orchestrator.generate_script).
        if pipeline_row and pipeline_row.project_id and script and script_version is None:
            try:
                scenes = generated_scenes or [{
                    "id": str(uuid.uuid4()),
                    "index": 1,
                    "title": (excel_row.nom_produit or excel_row.id_video or "Vidéo"),
                    "narration": script,
                    "is_dirty": False,
                }]
                scenes_payload = json.dumps(scenes, ensure_ascii=False)
                existing = db.query(ScriptVersion).filter(
                    ScriptVersion.project_id == pipeline_row.project_id
                ).order_by(ScriptVersion.version.desc()).first()
                if existing and extract_narration_text(existing.content) == script:
                    # Nouvel essai après un échec : le même texte est déjà enregistré.
                    script_version = existing
                else:
                    new_version_num = (existing.version + 1) if existing else 1
                    script_version = ScriptVersion(
                        project_id=pipeline_row.project_id,
                        version=new_version_num,
                        content=scenes_payload,
                        is_validated=True,
                    )
                    db.add(script_version)
                    db.commit()
                    logger.info(
                        "_run_video_pipeline : ScriptVersion créé (pipeline Excel) — project_id=%s version=%d length=%d",
                        pipeline_row.project_id,
                        new_version_num,
                        len(script),
                    )
            except Exception as exc:
                logger.warning(
                    "_run_video_pipeline : échec création ScriptVersion (non bloquant) : %s", exc
                )

        # Sync projet → SCRIPT_VALIDATED (script prêt)
        _sync_project_status(WorkflowStatus.SCRIPT_VALIDATED)

        # ------------------------------------------------------------------
        # Étape 3 — TTS
        # ------------------------------------------------------------------
        self._update_status(db, row_id, PipelineStatus.TTS, "tts")
        logger.info(
            "_run_video_pipeline : TTS — batch_id=%s row_id=%s",
            batch_id, row_id,
        )

        tts_result = await self._tts_service.synthesize(
            text=script,
            batch_id=batch_id,
            row_id=row_id,
        )
        _log_step("TTS", {
            "status": "ok",
            "mp3_url": tts_result.mp3_url,
            "duration_ms": tts_result.duration_ms,
            "word_count": len(tts_result.timings),
            "script_version_id": script_version.id if script_version else None,
            "script_source": "validated_script" if script_version else "ai_generated",
        })
        logger.info(
            "_run_video_pipeline : TTS terminé — durée=%d ms mp3=%r",
            tts_result.duration_ms, tts_result.mp3_url,
        )
        logger.info(
            "_run_video_pipeline : TTS input — script_version_id=%s source=%s text_prefix=%r",
            script_version.id if script_version else None,
            "validated_script" if script_version else "ai_generated",
            script[:120],
        )

        # ------------------------------------------------------------------
        # Étape 4 — SRT
        # ------------------------------------------------------------------
        self._update_status(db, row_id, PipelineStatus.SRT, "srt")
        logger.info(
            "_run_video_pipeline : SRT — batch_id=%s row_id=%s",
            batch_id, row_id,
        )

        srt_url = await self._srt_generator.generate(
            timings=tts_result.timings,
            batch_id=batch_id,
            row_id=row_id,
            storage_service=self._storage_service,
        )
        _log_step("SRT", {
            "status": "ok",
            "srt_url": srt_url,
        })
        logger.info(
            "_run_video_pipeline : SRT généré — url=%r", srt_url
        )

        # ------------------------------------------------------------------
        # Étape 5 — COMPOSING
        # ------------------------------------------------------------------
        self._update_status(db, row_id, PipelineStatus.COMPOSING, "composing")
        logger.info(
            "_run_video_pipeline : COMPOSING — batch_id=%s row_id=%s",
            batch_id, row_id,
        )
        # Sync projet → VIDEO_GENERATING
        _sync_project_status(WorkflowStatus.VIDEO_GENERATING)

        # Le titre affiché dans la vidéo est le nom du produit fourni dans les
        # termes de génération. L'expression conditionnelle précédente
        # annulait toute la sélection lorsque ``projectName`` n'existait pas.
        video_title = (
            getattr(excel_row, "nom_produit", None)
            or getattr(excel_row, "titre_video", None)
            or (projectName if "projectName" in locals() else None)
            or getattr(project, "name", None)
            or "CAMERFLOW VIDEO"
        )

        # Réinjecter le branding du compte dans le rendu local MoviePy. Une
        # photo active du branding remplace le fond historique de la ligne Excel.
        logo_url = None
        background_image_url = None
        branding_data = None
        primary_color = "#ffffff"
        secondary_color = "#000000"
        try:
            from app.models.company_branding import CompanyBranding

            branding_obj = db.query(CompanyBranding).filter(
                CompanyBranding.user_id == project.user_id
            ).first()
            if branding_obj:
                logo_url = branding_obj.logo_url
                primary_color = branding_obj.primary_color or primary_color
                secondary_color = branding_obj.secondary_color or secondary_color

                format_by_platform = {
                    "tiktok": "portrait",
                    "facebook": "square",
                    "linkedin": "landscape",
                    "youtube": "landscape",
                }
                platform_key = str(excel_row.plateforme_cible or "").strip().lower()
                background_format = format_by_platform.get(platform_key)
                backgrounds = branding_obj.backgrounds if isinstance(branding_obj.backgrounds, list) else []
                selections = (
                    branding_obj.default_backgrounds
                    if isinstance(branding_obj.default_backgrounds, dict)
                    else {}
                )
                selected_background_id = selections.get(background_format) if background_format else None
                selected_background = next(
                    (
                        item for item in backgrounds
                        if isinstance(item, dict) and item.get("id") == selected_background_id
                    ),
                    None,
                )
                background_image_url = selected_background.get("url") if selected_background else None

                branding_data = {
                    key: getattr(branding_obj, key, None)
                    for key in (
                        "company_name", "tagline", "website", "email", "phone", "secondary_phone", "address",
                        "text_color", "background_color", "primary_color", "secondary_color", "font_family", "logo_url"
                    )
                    if getattr(branding_obj, key, None)
                }
                logger.info(
                    "_run_video_pipeline : branding injecté — entreprise=%r logo=%s format=%s fond=%s",
                    branding_obj.company_name,
                    bool(logo_url),
                    background_format,
                    bool(background_image_url),
                )
        except Exception as exc:
            logger.warning("_run_video_pipeline : branding indisponible : %s", exc)

        # Qualité vidéo choisie par l'utilisateur (paramétrable depuis l'interface).
        # Priorité : qualité utilisateur > VIDEO_QUALITY_MODE (.env) > "low".
        # La résolution finale est arbitrée par le compositeur, d'où le try/except
        # non bloquant : une erreur de lecture ne doit jamais interrompre la vidéo.
        quality_mode = None
        try:
            from app.models.video_settings import VideoSettings

            user_settings = db.query(VideoSettings).filter(
                VideoSettings.user_id == project.user_id
            ).first()
            if user_settings and user_settings.quality:
                quality_mode = user_settings.quality
                logger.info(
                    "_run_video_pipeline : qualité utilisateur=%s", quality_mode
                )
        except Exception as exc:
            logger.warning(
                "_run_video_pipeline : préférences vidéo indisponibles, "
                "repli sur la configuration par défaut : %s", exc
            )

        composition_params = VideoCompositionParams(
            title=video_title,
            script=script,
            # CORRECTION : Ne PAS inclure la légende dans la vidéo
            # La légende (hashtags, CTA) est uniquement pour le caption du post
            timings=tts_result.timings,
            audio_url=tts_result.mp3_url,
            audio_duration_ms=tts_result.duration_ms,
            publication_type="video",
            plateforme_cible=excel_row.plateforme_cible,
            background_image_url=background_image_url,
            logo_url=logo_url,
            branding_data=branding_data,
            primary_color=primary_color,
            secondary_color=secondary_color,
            quality_mode=quality_mode,
        )

        logger.info(
            "_run_video_pipeline : Paramètres composition — title=%r plateforme=%s",
            video_title, excel_row.plateforme_cible
        )

        # VideoComposer réalise du téléchargement, du rendu MoviePy/FFmpeg et
        # un upload de manière synchrone.  L'exécuter directement ici bloquerait
        # le thread asyncio et donc les autres requêtes HTTP/SSE.
        async with _render_slots:
            video_url: str = await asyncio.to_thread(
                self._video_composer.compose,
                params=composition_params,
                batch_id=batch_id,
                row_id=row_id,
                storage_service=self._storage_service,
            )
        _log_step("COMPOSING", {
            "status": "ok",
            "video_url": video_url,
        })
        logger.info(
            "_run_video_pipeline : vidéo composée — url=%r", video_url
        )

        # Le Pipeline V2 persistait historiquement uniquement l'URL sur
        # PipelineRow. La page de publication et les publishers sociaux
        # utilisent toutefois VideoVersion : matérialiser la liaison dès que
        # le rendu est disponible, de façon idempotente.
        if pipeline_row is not None:
            from app.services.publication_draft import ensure_pipeline_video_version

            pipeline_row.video_url = video_url
            ensure_pipeline_video_version(db, pipeline_row)
            db.commit()

        # Sync projet → VIDEO_READY (vidéo prête, pas encore publiée)
        _sync_project_status(WorkflowStatus.VIDEO_READY)

        if not self._hold_until_publication(db, row_id, batch_id):
            await _publish()

    async def _publish_video_row(
        self,
        *,
        excel_row: "ExcelRowV2",
        row_id: str,
        batch_id: str,
        db: "Session",
        log_step: Callable[[str, dict], None],
        sync_project_status: Callable[["WorkflowStatus"], None],
    ) -> None:
        """Étape 6 — PUBLISHING : envoie la vidéo déjà fabriquée de la ligne."""
        from app.models.project import WorkflowStatus

        self._update_status(db, row_id, PipelineStatus.PUBLISHING, "publishing")
        logger.info(
            "_publish_video_row : PUBLISHING — batch_id=%s row_id=%s plateforme=%r",
            batch_id, row_id, excel_row.plateforme_cible,
        )

        pipeline_row = db.query(PipelineRow).filter(PipelineRow.id == row_id).first()
        if pipeline_row is None or not pipeline_row.video_url:
            raise ValueError("Vidéo introuvable pour la publication")
        video_url = pipeline_row.video_url
        batch = db.query(PipelineBatch).filter(PipelineBatch.id == batch_id).first()
        platform_key = self._pipeline_publication_service.normalize_platform(
            excel_row.plateforme_cible
        )

        # TikTok vidéo doit toujours passer par le service Zernio, y compris
        # lorsqu'un publisher historique est injecté pour les tests/intégrations.
        # Ce publisher reste inchangé pour LinkedIn, YouTube et Facebook.
        if self._social_publisher is not None and platform_key != "tiktok":
            # Compatibilité explicite avec les tests et intégrations historiques.
            from app.models.enums import Platform as PlatformEnum
            platform_map = {
                "tiktok": PlatformEnum.TIKTOK,
                "linkedin": PlatformEnum.LINKEDIN,
                "youtube": PlatformEnum.YOUTUBE,
                "facebook": PlatformEnum.FACEBOOK,
            }
            publish_result = await asyncio.to_thread(
                self._social_publisher.publish,
                video_url=video_url,
                content=pipeline_row.caption or "",
                platform=platform_map[platform_key],
            )
            published_url = publish_result.get("external_id") or video_url
            publication_log = {
                "status": "ok",
                "platform": platform_key,
                "mode": "LEGACY_INJECTED",
                "external_call": True,
                "external_id": publish_result.get("external_id"),
            }
        else:
            from app.services.publication_draft import ensure_pipeline_video_version

            video_version = ensure_pipeline_video_version(db, pipeline_row) if pipeline_row else None
            if pipeline_row is None or video_version is None:
                raise ValueError("Version vidéo Pipeline V2 introuvable pour la publication")

            result = await self._pipeline_publication_service.publish_pipeline_row(
                pipeline_row=pipeline_row,
                video_version=video_version,
                db=db,
                publication_mode=getattr(batch, "publication_mode", "SIMULATION") if batch else "SIMULATION",
                real_publication_confirmed=bool(
                    getattr(batch, "real_publication_confirmed", False) if batch else False
                ),
            )
            published_url = result.post_url
            publication_log = {
                "status": result.status,
                "platform": result.provider,
                "mode": result.mode,
                "external_call": result.external_call,
                "notice": result.notice,
                "external_id": result.post_id,
            }

        log_step("PUBLISHING", publication_log)

        sent = _was_sent(publication_log)
        # Zernio peut accepter la demande sans que la plateforme ait encore terminé
        # la publication. Dans ce cas, conserver l'état de traitement au lieu
        # de déclarer prématurément la ligne et le projet comme publiés.
        provider_status = str(publication_log.get("status") or "").lower()
        is_processing = (
            platform_key in {"tiktok", "linkedin"}
            and sent
            and provider_status == "processing"
        )

        pipeline_row = db.query(PipelineRow).filter(PipelineRow.id == row_id).first()
        if pipeline_row is not None:
            pipeline_row.status = (
                PipelineStatus.PUBLISHING if is_processing else PipelineStatus.PUBLISHED
            )
            pipeline_row.current_step = (
                "processing"
                if is_processing
                else "published" if sent else "simulated"
            )
            pipeline_row.error_message = publication_log.get("notice")
            pipeline_row.published_url = (
                published_url
                if sent and not is_processing
                else None
            )
            pipeline_row.updated_at = datetime.utcnow()
            db.commit()

        # Le projet ne passe à PUBLISHED qu'après confirmation finale du
        # provider. Une réponse Zernio ``processing`` reste VIDEO_READY, tout
        # comme une simulation, qui n'envoie rien.
        if is_processing or not sent:
            sync_project_status(WorkflowStatus.VIDEO_READY)
        else:
            sync_project_status(WorkflowStatus.PUBLISHED)

        logger.info(
            "_publish_video_row : PUBLISHED — batch_id=%s row_id=%s "
            "plateforme=%r external_id=%r mode=%s",
            batch_id,
            row_id,
            excel_row.plateforme_cible,
            publication_log.get("external_id"),
            publication_log.get("mode"),
        )

    async def _run_linkedin_pipeline(
        self,
        excel_row: "ExcelRowV2",
        pipeline_row_id: str,
        batch_id: str,
        db: "Session",
    ) -> None:
        """
        Pipeline pour une publication de type 'message_linkedin' (3 étapes).

        Étape 1 : ROUTING    — RoutingEngine sélectionne et assemble le prompt.
        Étape 2 : GENERATING — AIServiceV2 génère le message LinkedIn.
        Étape 3 : PUBLISHING — SocialPublisher publie le message sur LinkedIn.

        Les étapes TTS, SRT et VideoComposer ne sont PAS déclenchées pour ce
        type de publication (Requirements 8.1).

        Requirements : 8.1, 8.2, 8.3, 8.4

        Args:
            excel_row:        Ligne Excel validée.
            pipeline_row_id:  Identifiant UUID de la PipelineRow en BDD.
            batch_id:         Identifiant UUID du PipelineBatch.
            db:               Session SQLAlchemy active.
        """
        row_id = pipeline_row_id

        # Les messages LinkedIn doivent, comme les vidéos, être visibles dans
        # la liste des projets. Cette liaison est également nécessaire pour
        # synchroniser le statut du projet à la fin de la publication.
        from app.models.project import PublicationType, Project, WorkflowStatus

        pipeline_row = db.query(PipelineRow).filter(PipelineRow.id == row_id).first()
        if pipeline_row is not None and not pipeline_row.project_id:
            project = None
            if excel_row.project_id and excel_row.project_id.strip():
                project = db.query(Project).filter(Project.id == excel_row.project_id.strip()).first()

            if project is None:
                project = Project(
                    id=str(uuid.uuid4()),
                    name=(excel_row.nom_produit or excel_row.id_video or f"LinkedIn {row_id[:8]}")[:255],
                    status=WorkflowStatus.DRAFT,
                    publication_type=PublicationType.MESSAGE_LINKEDIN,
                    platforms=[excel_row.plateforme_cible or "LinkedIn"],
                    user_id=pipeline_row.user_id,
                    created_at=datetime.utcnow(),
                )
                db.add(project)
                db.flush()

            pipeline_row.project_id = project.id
            db.commit()

        def _sync_project_status(new_status: WorkflowStatus) -> None:
            current_row = db.query(PipelineRow).filter(PipelineRow.id == row_id).first()
            if current_row and current_row.project_id:
                project = db.query(Project).filter(Project.id == current_row.project_id).first()
                if project:
                    project.status = new_status
                    db.commit()

        # Helper — ajoute une entrée dans log_data["steps"] et persist.
        def _log_step(step: str, data: dict) -> None:
            pipeline_row: Optional[PipelineRow] = db.query(PipelineRow).filter(
                PipelineRow.id == row_id
            ).first()
            if pipeline_row is None:
                return
            previous = pipeline_row.log_data or {}
            steps = list(previous.get("steps") or [])
            steps.append({
                "step": step,
                "timestamp": datetime.utcnow().isoformat(),
                **data,
            })
            # Une colonne JSON ne détecte pas les mutations en place : seul un
            # nouvel objet marque l'attribut comme modifié, sans quoi seule la
            # première étape du journal était réellement enregistrée.
            pipeline_row.log_data = {**previous, "steps": steps}
            db.commit()

        # ------------------------------------------------------------------
        # Étape 1 — ROUTING
        # ------------------------------------------------------------------
        self._update_status(db, row_id, PipelineStatus.ROUTING, "routing")
        logger.info(
            "_run_linkedin_pipeline : ROUTING — batch_id=%s row_id=%s id_video=%r",
            batch_id, row_id, excel_row.id_video,
        )

        prompt = self._routing_engine.route(excel_row, db)
        _log_step("ROUTING", {
            "status": "ok",
            "prompt_length": len(prompt),
        })
        logger.debug(
            "_run_linkedin_pipeline : prompt assemblé — %d caractères", len(prompt)
        )

        # ------------------------------------------------------------------
        # Étape 2 — CONTENT RETRIEVAL / GENERATING
        # ------------------------------------------------------------------
        self._update_status(db, row_id, PipelineStatus.GENERATING, "content_retrieval")
        logger.info(
            "_run_linkedin_pipeline : CONTENT RETRIEVAL — batch_id=%s row_id=%s",
            batch_id, row_id,
        )

        pipeline_row: Optional[PipelineRow] = db.query(PipelineRow).filter(
            PipelineRow.id == row_id
        ).first()
        reviewed_content = (pipeline_row.script if pipeline_row else "") or ""
        if reviewed_content.strip():
            # Le contenu généré puis validé/modifié pendant la revue est la
            # seule source autorisée au moment de la publication. Il ne faut
            # surtout pas régénérer le message LinkedIn ici.
            message_linkedin = reviewed_content.strip()
            _log_step("CONTENT_RETRIEVAL", {
                "status": "ok",
                "source": "human_review",
                "message_length": len(message_linkedin),
            })
        else:
            # Compatibilité avec les anciens lots créés avant la revue humaine.
            generation = await self._ai_service.generate(prompt, "message_linkedin")
            message_linkedin = (generation.message_linkedin or "").strip()
            if not message_linkedin:
                raise ValueError("Le message LinkedIn généré est vide")
            if pipeline_row is not None:
                pipeline_row.script = message_linkedin
                db.commit()
            _log_step("GENERATING", {
                "status": "ok",
                "provider": generation.provider_used,
                "message_length": len(message_linkedin),
            })
            logger.info(
                "_run_linkedin_pipeline : message généré via '%s' — %d caractères",
                generation.provider_used,
                len(message_linkedin),
            )

        if self._hold_until_publication(db, row_id, batch_id):
            _sync_project_status(WorkflowStatus.SCRIPT_VALIDATED)
            return

        # ------------------------------------------------------------------
        # Étape 3 — PUBLISHING
        # ------------------------------------------------------------------
        self._update_status(db, row_id, PipelineStatus.PUBLISHING, "publishing")
        logger.info(
            "_run_linkedin_pipeline : PUBLISHING — batch_id=%s row_id=%s",
            batch_id, row_id,
        )

        pipeline_row = db.query(PipelineRow).filter(PipelineRow.id == row_id).first()
        if pipeline_row is None:
            raise ValueError("Ligne Pipeline introuvable pour la publication LinkedIn")
        batch = db.query(PipelineBatch).filter(PipelineBatch.id == batch_id).first()

        if self._social_publisher is not None:
            # Compatibilité explicite avec les tests et intégrations historiques.
            from app.models.enums import Platform as PlatformEnum

            legacy_result: dict = await asyncio.to_thread(
                self._social_publisher.publish,
                video_url="",
                content=message_linkedin,
                platform=PlatformEnum.LINKEDIN,
            )
            external_id = legacy_result.get("external_id")
            provider_post_url = None
            publication_log = {
                "status": "ok",
                "platform": "LinkedIn",
                "mode": "LEGACY_INJECTED",
                "external_call": True,
                "external_id": external_id,
            }
        else:
            # Le service de publication est le seul à décider d'un appel réel :
            # en SIMULATION, aucun message ne part vers LinkedIn.
            result = await self._pipeline_publication_service.publish_linkedin_message(
                pipeline_row=pipeline_row,
                message=message_linkedin,
                db=db,
                publication_mode=getattr(batch, "publication_mode", "SIMULATION") if batch else "SIMULATION",
                real_publication_confirmed=bool(
                    getattr(batch, "real_publication_confirmed", False) if batch else False
                ),
            )
            external_id = result.post_id
            provider_post_url = result.post_url
            publication_log = {
                "status": result.status,
                "platform": "LinkedIn",
                "mode": result.mode,
                "external_call": result.external_call,
                "notice": result.notice,
                "external_id": external_id,
            }

        published_url: str = provider_post_url or linkedin_public_url(external_id)
        sent = _was_sent(publication_log)
        is_processing = (
            sent
            and str(publication_log.get("status") or "").lower() == "processing"
        )
        _log_step("PUBLISHING", {
            **publication_log,
            "published_at": datetime.utcnow().isoformat(),
        })

        # Une réponse Zernio asynchrone reste PUBLISHING jusqu'au polling final.
        pipeline_row = db.query(PipelineRow).filter(PipelineRow.id == row_id).first()
        if pipeline_row is not None:
            pipeline_row.status = (
                PipelineStatus.PUBLISHING if is_processing else PipelineStatus.PUBLISHED
            )
            pipeline_row.current_step = (
                "processing"
                if is_processing
                else "published" if sent else "simulated"
            )
            pipeline_row.error_message = publication_log.get("notice")
            pipeline_row.published_url = (
                published_url
                if sent and not is_processing
                else None
            )
            pipeline_row.updated_at = datetime.utcnow()
            db.commit()

        if not sent:
            _sync_project_status(WorkflowStatus.SCRIPT_VALIDATED)
        elif not is_processing:
            _sync_project_status(WorkflowStatus.PUBLISHED)

        logger.info(
            "_run_linkedin_pipeline : PUBLISHED — batch_id=%s row_id=%s "
            "external_id=%r mode=%s",
            batch_id, row_id, external_id, publication_log.get("mode"),
        )

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _finalize_batch(
        self,
        db: "Session",
        batch_id: str,
        total_rows: int,
    ) -> None:
        """
        Détermine et enregistre le statut final du PipelineBatch.

        Le statut est COMPLETED si au moins une ligne a été publiée avec
        succès, FAILED si toutes les lignes ont échoué.

        Args:
            db:         Session SQLAlchemy active.
            batch_id:   Identifiant du batch.
            total_rows: Nombre total de lignes attendues.
        """
        batch: Optional[PipelineBatch] = db.query(PipelineBatch).filter(
            PipelineBatch.id == batch_id
        ).first()

        if batch is None:
            logger.warning(
                "_finalize_batch : PipelineBatch introuvable — batch_id=%s", batch_id
            )
            return

        failed_count: int = (
            db.query(PipelineRow)
            .filter(
                PipelineRow.batch_id == batch_id,
                PipelineRow.status == PipelineStatus.FAILED,
            )
            .count()
        )

        scheduled_count: int = (
            db.query(PipelineRow)
            .filter(
                PipelineRow.batch_id == batch_id,
                PipelineRow.status == PipelineStatus.SCHEDULED,
            )
            .count()
        )

        in_progress_count: int = (
            db.query(PipelineRow)
            .filter(
                PipelineRow.batch_id == batch_id,
                PipelineRow.status.notin_([
                    PipelineStatus.PUBLISHED,
                    PipelineStatus.FAILED,
                    PipelineStatus.SCHEDULED,
                ]),
            )
            .count()
        )

        if scheduled_count > 0 or in_progress_count > 0:
            batch.status = "RUNNING"
        elif failed_count == total_rows:
            batch.status = "FAILED"
        else:
            batch.status = "COMPLETED"
        batch.updated_at = datetime.utcnow()
        db.commit()

        logger.info(
            "_finalize_batch : batch_id=%s → status=%s "
            "(total=%d, failed=%d, scheduled=%d, in_progress=%d)",
            batch_id,
            batch.status,
            total_rows,
            failed_count,
            scheduled_count,
            in_progress_count,
        )
