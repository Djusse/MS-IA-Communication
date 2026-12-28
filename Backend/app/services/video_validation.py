"""Validation technique des vidéos avant leur envoi sur un réseau."""

from __future__ import annotations

import logging
import os
import tempfile
from typing import Any, Callable, Mapping, Optional, TYPE_CHECKING

if TYPE_CHECKING:
    from app.services.storage_service import StorageService

logger = logging.getLogger(__name__)

TIKTOK_MIN_FPS = 23.0
TIKTOK_MAX_FPS = 60.0

# TikTok exige 720 px au minimum sur la plus petite dimension du média.
# En dessous, l'API répond ``picture_size_check_failed`` après avoir accepté la
# requête, ce qui fait échouer la ligne tardivement et sans valeur ajoutée : le
# contrôle local permet de diagnostiquer immédiatement un rendu trop petit.
TIKTOK_MIN_SHORT_SIDE = int(os.getenv("TIKTOK_MIN_SHORT_SIDE", "720"))


# Durées acceptées, en secondes. Un script libre peut donner une vidéo longue :
# mieux vaut un message clair avant l'envoi qu'un refus du réseau après coup.
VIDEO_DURATION_LIMITS: dict[str, tuple[float, float]] = {
    "tiktok": (3, 600),
    "linkedin": (3, 1800),
}
_PLATFORM_LABELS = {"tiktok": "TikTok", "linkedin": "LinkedIn"}


class VideoDurationError(ValueError):
    """La vidéo est trop courte ou trop longue pour le réseau choisi."""


def _spoken_duration(seconds: float) -> str:
    minutes, rest = divmod(int(round(seconds)), 60)
    if not minutes:
        return f"{rest} s"
    return f"{minutes} min {rest:02d} s" if rest else f"{minutes} min"


def _open_and_read(
    video_reference: str,
    storage_service: "StorageService",
    read: Callable[[Any], Any],
) -> Any:
    """Applique ``read`` au fichier vidéo, ou renvoie ``None`` s'il est illisible."""
    video_bytes = storage_service.get_video_bytes(video_reference)
    if not isinstance(video_bytes, bytes) or not video_bytes:
        return None
    temporary_path: Optional[str] = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as temporary_file:
            temporary_file.write(video_bytes)
            temporary_path = temporary_file.name

        from moviepy.editor import VideoFileClip

        clip = VideoFileClip(temporary_path)
        try:
            return read(clip)
        finally:
            clip.close()
    except Exception as exc:
        logger.warning("Vidéo illisible (%s) : %s", video_reference, exc)
        return None
    finally:
        if temporary_path:
            try:
                os.remove(temporary_path)
            except OSError:
                logger.debug("Impossible de supprimer le fichier temporaire", exc_info=True)


def _read_duration(video_reference: str, storage_service: "StorageService") -> Optional[float]:
    return _open_and_read(video_reference, storage_service, lambda clip: float(clip.duration))


TEST_VIDEO_NOTICE = (
    "Vidéo de qualité Test : publication simulée, rien n'a été envoyé. "
    "Pour publier, choisissez une autre qualité dans Paramètres, puis refaites la vidéo."
)


def is_test_video(video_reference: Optional[str], storage_service: "StorageService") -> bool:
    """Vrai pour un brouillon, dont la publication doit toujours être simulée.

    Le fichier lui-même fait foi, pas le réglage actuel : une vidéo fabriquée en
    qualité Test, ou une ancienne vidéo sous le minimum des réseaux, reste un
    brouillon après un changement de réglage. Un fichier illisible ne bloque rien,
    les contrôles propres à chaque réseau s'appliquent ensuite.
    """
    if not video_reference:
        return False
    facts = _open_and_read(
        video_reference, storage_service, lambda clip: (float(clip.fps), min(clip.size))
    )
    if facts is None:
        return False
    fps, short_side = facts
    return short_side < TIKTOK_MIN_SHORT_SIDE or fps < TIKTOK_MIN_FPS


def validate_video_duration(
    platform: str,
    video_reference: str,
    storage_service: "StorageService",
    creator_info: Optional[Mapping[str, Any]] = None,
) -> None:
    """Refuse une vidéo dont le réseau n'accepterait pas la durée.

    TikTok fixe une limite par compte (3, 5 ou 10 minutes) : elle est lue dans
    ``creator_info`` quand Zernio l'a fournie. Une durée illisible ne bloque rien.
    """
    limits = VIDEO_DURATION_LIMITS.get(platform)
    if limits is None:
        return
    shortest, longest = limits
    posting_limits = creator_info.get("postingLimits") if isinstance(creator_info, Mapping) else None
    if isinstance(posting_limits, Mapping):
        account_limit = posting_limits.get("maxVideoDurationSec")
        if isinstance(account_limit, (int, float)) and account_limit > 0:
            longest = min(longest, account_limit)

    duration = _read_duration(video_reference, storage_service)
    if duration is None:
        return
    label = _PLATFORM_LABELS[platform]
    if duration > longest + 0.5:
        raise VideoDurationError(
            f"Vidéo trop longue pour {label} : elle dure {_spoken_duration(duration)} et ce compte "
            f"accepte {_spoken_duration(longest)} au maximum. Raccourcissez le script, puis refaites la vidéo."
        )
    if duration < shortest:
        raise VideoDurationError(
            f"Vidéo trop courte pour {label} : elle dure {_spoken_duration(duration)}, "
            f"il faut au moins {_spoken_duration(shortest)}."
        )


class TikTokVideoValidationError(ValueError):
    """La vidéo ne respecte pas les contraintes techniques TikTok."""


def validate_tiktok_video_fps(
    video_reference: str,
    storage_service: "StorageService",
) -> Optional[float]:
    """Vérifie le FPS réel d'une vidéo disponible dans le stockage local.

    ``None`` signifie que la référence ne peut pas être lue localement (par
    exemple une ancienne URL externe). Dans ce cas, la validation réseau déjà
    effectuée par le service de stockage reste applicable. Lorsqu'un fichier est
    disponible, toute erreur de lecture ou cadence hors plage bloque la
    publication afin de ne jamais envoyer un média invalide à Zernio.
    """
    video_bytes = storage_service.get_video_bytes(video_reference)
    if video_bytes is None:
        logger.info(
            "Validation FPS TikTok ignorée : fichier non disponible localement (%s)",
            video_reference,
        )
        return None

    temporary_path: Optional[str] = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as temporary_file:
            temporary_file.write(video_bytes)
            temporary_path = temporary_file.name

        # Import différé : MoviePy/FFmpeg est optionnel au démarrage et n'est
        # requis ici que lorsqu'une vidéo doit réellement être publiée.
        from moviepy.editor import VideoFileClip

        clip = VideoFileClip(temporary_path)
        try:
            fps = float(clip.fps or 0)
            # La résolution est lue sur le même clip que le FPS : inutile de
            # rouvrir le média pour un second contrôle.
            size = getattr(clip, "size", None)
        finally:
            clip.close()

        if not TIKTOK_MIN_FPS <= fps <= TIKTOK_MAX_FPS:
            raise TikTokVideoValidationError(
                "Publication TikTok bloquée avant envoi : la vidéo est encodée à "
                f"{fps:g} FPS. TikTok exige une cadence comprise entre "
                f"{TIKTOK_MIN_FPS:g} et {TIKTOK_MAX_FPS:g} FPS."
            )

        if size and len(size) == 2:
            width, height = int(size[0]), int(size[1])
            short_side = min(width, height)
            if short_side < TIKTOK_MIN_SHORT_SIDE:
                raise TikTokVideoValidationError(
                    "Publication TikTok bloquée avant envoi : la vidéo est rendue "
                    f"en {width}×{height} px, soit {short_side} px de côté le plus "
                    f"court. TikTok exige au minimum {TIKTOK_MIN_SHORT_SIDE} px "
                    "sur la plus petite dimension (720p). Refaites la vidéo : "
                    "toutes les qualités respectent désormais ce minimum."
                )
            logger.info(
                "Validation résolution TikTok réussie : %d×%d px", width, height
            )

        logger.info("Validation FPS TikTok réussie : %.3f FPS", fps)
        return fps
    except TikTokVideoValidationError:
        raise
    except Exception as exc:
        raise TikTokVideoValidationError(
            "Publication TikTok bloquée avant envoi : impossible de vérifier la "
            f"cadence réelle de la vidéo ({exc})."
        ) from exc
    finally:
        if temporary_path:
            try:
                os.remove(temporary_path)
            except OSError:
                logger.debug("Impossible de supprimer le fichier temporaire FPS", exc_info=True)
