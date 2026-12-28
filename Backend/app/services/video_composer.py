"""
VideoComposer — CamerFlow Pipeline V2
======================================

Compose une vidéo finale à partir des couches suivantes :
  1. Fond  : image téléchargée ou dégradé programmatique
  2. Branding : voile semi-transparent + logo positionné
  3. Texte : segments synchronisés sur les timings TTS
  4. Audio : MP3 Edge TTS intégré

Résolutions supportées :
  TikTok   → 1080×1920 (9:16)
  Facebook → 1080×1080 (1:1)
  LinkedIn → 1920×1080 (16:9)
  YouTube  → 1920×1080 (16:9)

Requirements : 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9
"""

from __future__ import annotations

import logging
import os
import re
import tempfile
import urllib.parse
from dataclasses import dataclass, field
from functools import lru_cache
from io import BytesIO
from typing import TYPE_CHECKING, Any, List, Optional

from PIL import Image

from app.services import video_layout as layout
from app.services.video_layout import LAYOUT_ZONES

if TYPE_CHECKING:
    from app.services.storage_service import StorageService

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Optional MoviePy import — guarded so the app can start even if the package
# is not yet installed.
# ---------------------------------------------------------------------------
try:
    from moviepy.editor import (
        AudioFileClip,
        ColorClip,
        CompositeVideoClip,
        ImageClip,
        TextClip,
    )
    from moviepy.video import fx as vfx

    _MOVIEPY_AVAILABLE = True
except ImportError as _mp_err:  # pragma: no cover
    _MOVIEPY_AVAILABLE = False
    _MP_IMPORT_ERROR = (
        f"MoviePy n'est pas installé ({_mp_err}). "
        "Installez-le avec : pip install moviepy==1.0.3"
    )

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
# Source unique de vérité des formats par plateforme (résolution, fps, ratio).
# Toute constante dérivée (RESOLUTIONS, dimensions, profils de layout…) doit
# être calculée à partir de ce dictionnaire afin d'éviter toute contradiction.
PLATFORM_FORMATS: dict[str, dict[str, Any]] = {
    "TikTok": {"width": 1080, "height": 1920, "fps": 30, "ratio": "9:16"},   # Portrait
    "Facebook": {"width": 1080, "height": 1080, "fps": 30, "ratio": "1:1"},  # Carré
    "LinkedIn": {"width": 1920, "height": 1080, "fps": 30, "ratio": "16:9"},  # Paysage
    "YouTube": {"width": 1920, "height": 1080, "fps": 30, "ratio": "16:9"},  # Paysage
}

# Plancher commun à tous les réseaux : TikTok refuse les petites images
# (``picture_size_check_failed``) et une même vidéo peut partir sur plusieurs
# comptes. Choisir une qualité rapide ne doit donc jamais produire un fichier
# impubliable. Le plancher porte sur la plus petite dimension, il vaut ainsi pour
# toute orientation (portrait, carré, paysage).
TIKTOK_MIN_SHORT_SIDE = int(os.getenv("TIKTOK_MIN_SHORT_SIDE", "720"))

# Dérivé de PLATFORM_FORMATS : supprime la duplication historiquement
# contradictoire (Facebook était 1080×1920 ici et 1080×1080 là).
RESOLUTIONS: dict[str, tuple[int, int]] = {
    platform: (config["width"], config["height"])
    for platform, config in PLATFORM_FORMATS.items()
}

_DEFAULT_RESOLUTION = (1080, 1920)

# Cadence de l'onde sonore et pause maximale comblée entre deux sous-titres.
WAVE_FPS = 12
SUBTITLE_BRIDGE_MS = 400


# ---------------------------------------------------------------------------
# Dataclass
# ---------------------------------------------------------------------------


@dataclass
class VideoCompositionParams:
    """Paramètres d'entrée pour la composition vidéo."""

    script: str
    timings: List[Any]  # List[WordTiming] from srt_generator / tts_service
    audio_url: str  # URL MinIO du MP3
    publication_type: str  # "video"
    plateforme_cible: str  # "TikTok" | "Facebook" | "LinkedIn" | "YouTube"
    audio_duration_ms: Optional[int] = None  # durée complète mesurée par le TTS

    # Compatibilité avec les anciens appelants. La légende est destinée au
    # caption de publication et n'est volontairement jamais rendue dans la
    # vidéo.
    legende: Optional[str] = None

    # Branding & Header
    title: Optional[str] = None
    primary_color: str = "#1a1a2e"
    secondary_color: str = "#16213e"
    background_image_url: Optional[str] = None
    logo_url: Optional[str] = None
    branding_data: Optional[dict] = field(default=None)

    # Qualité vidéo choisie par l'utilisateur ("test" | "low" | "medium" | "high").
    # Priorité : quality_mode > VIDEO_QUALITY_MODE (.env) > "low".
    quality_mode: Optional[str] = None


# ---------------------------------------------------------------------------
# Helper — hex color → RGB tuple
# ---------------------------------------------------------------------------


def _hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    """Convertit une couleur hexadécimale (#RRGGBB) en tuple RGB."""
    hex_color = hex_color.lstrip("#")
    if len(hex_color) != 6:
        return (26, 26, 46)  # fallback to primary_color default
    r = int(hex_color[0:2], 16)
    g = int(hex_color[2:4], 16)
    b = int(hex_color[4:6], 16)
    return (r, g, b)


def _resolve_export_fps(
    platform: str,
    format_config: dict[str, Any],
    quality_config: dict[str, Any],
) -> int:
    """Cadence de la plateforme, car TikTok refuse moins de 23 images/s. Le mode ``test`` garde la sienne."""
    if quality_config.get("draft"):
        return int(quality_config["fps"])
    return int(format_config["fps"])


def _resolve_export_dimensions(
    platform: str,
    format_config: dict[str, Any],
    quality_config: dict[str, Any],
) -> tuple[int, int]:
    """Retourne les dimensions d'export sans produire un média refusé par la cible.

    La qualité pilote l'échelle du rendu, mais jamais sous 720 px sur la plus
    petite dimension : une vidéo 270×480 est rejetée par TikTok après l'appel
    Zernio. Seul le mode ``test`` y échappe, car il ne part jamais sur un réseau.
    Le ratio de la plateforme est conservé.
    """
    base_width = int(format_config["width"])
    base_height = int(format_config["height"])
    scale = float(quality_config["scale"])

    width = max(1, int(base_width * scale))
    height = max(1, int(base_height * scale))

    shortest = min(width, height)
    if shortest < TIKTOK_MIN_SHORT_SIDE and not quality_config.get("draft"):
        # Remonter proportionnellement : les deux dimensions sont arrondies au
        # pixel pair supérieur, requis par l'encodeur H.264 en 4:2:0.
        ratio = TIKTOK_MIN_SHORT_SIDE / shortest
        width = int(base_width * scale * ratio)
        height = int(base_height * scale * ratio)

    if width % 2:
        width += 1
    if height % 2:
        height += 1
    return width, height


def _resolve_quality_mode(
    requested: Optional[str],
    quality_modes: "dict[str, dict]",
    env_value: Optional[str] = None,
) -> tuple[str, str]:
    """
    Arbitre le mode de qualité à utiliser pour une composition.

    Priorité :
        1. `requested` (choix explicite de l'utilisateur, ex. VideoSettings) ;
        2. `env_value` (variable d'environnement VIDEO_QUALITY_MODE) ;
        3. "low" (défaut de l'application : 720p, publiable partout).

    Un mode utilisateur inconnu est journalisé puis ignoré au profit de la
    variable d'environnement, elle-même remplacée par "low" si invalide.

    Retourne un couple (mode_retenu, source) où `source` vaut
    "user", "user-env-fallback", "env" ou "default".
    """
    quality_mode: Optional[str] = None
    quality_source = "default"

    if requested:
        candidate = str(requested).lower()
        if candidate in quality_modes:
            quality_mode = candidate
            quality_source = "user"
        else:
            logger.warning(
                "Mode qualité utilisateur invalide '%s', repli sur .env", requested
            )

    if quality_mode is None:
        fallback = (env_value or "").strip().lower()
        if fallback in quality_modes:
            quality_mode = fallback
            quality_source = (
                "env" if requested is None or str(requested).strip() == ""
                else "user-env-fallback"
            )
        else:
            quality_mode = "low"
            quality_source = "default"

    logger.info("Mode qualité retenu : %s (source: %s)", quality_mode, quality_source)
    return quality_mode, quality_source


# ---------------------------------------------------------------------------
# Retour à la ligne équilibré (titre, coordonnées, sous-titres)
# ---------------------------------------------------------------------------
#
# Le retour à la ligne « glouton » historique remplit chaque ligne au maximum
# avant de passer à la suivante. Sur un texte comme :
#     « ... structurer vos équipes commerciales Chaque instant compte »
# cela laisse un mot unique (« Chaque ») orphelin sur sa propre ligne, en
# plein milieu d'une phrase — visuellement une accroche coupée en deux.
#
# ``_wrap_balanced`` conserve le même nombre de lignes que l'algorithme glouton
# (donc jamais plus grand, jamais rogné) mais répartit les mots plus
# uniformément entre elles, en cherchant la largeur de référence minimale qui
# ne fait pas apparaître de ligne supplémentaire — le même principe que
# `text-wrap: balance` en CSS.


def _greedy_wrap_words(words, measure_fn, max_width) -> "List[List[str]]":
    """Retour à la ligne glouton — brique de base de ``_wrap_balanced``.

    Jamais utilisé seul pour le rendu final : c'est cet algorithme qui produit
    le défaut du mot orphelin que ``_wrap_balanced`` corrige.
    """
    lines: List[List[str]] = []
    current: List[str] = []
    for word in words:
        candidate = current + [word]
        if not current or measure_fn(" ".join(candidate)) <= max_width:
            current = candidate
        else:
            lines.append(current)
            current = [word]
    if current:
        lines.append(current)
    return lines


def _wrap_balanced(words: "List[str]", measure_fn, max_width: float) -> "List[str]":
    """Découpe une liste de mots en lignes équilibrées, sans orphelin évitable.

    Le nombre de lignes retenu est celui du retour à la ligne glouton avec
    ``max_width`` (donc jamais plus). Parmi toutes les façons de découper les
    mots en ce même nombre de lignes sans qu'aucune ne dépasse
    ``max_width``, une programmation dynamique choisit celle qui minimise la
    somme des largeurs au carré (donc la plus équilibrée) — avec une forte
    pénalité si la toute dernière ligne ne contient qu'un seul mot. Un
    réarrangement qui évite l'orphelin est donc **toujours préféré** dès
    qu'il existe, quelle que soit sa répartition par ailleurs.

    Un texte d'un seul mot reste sur une seule ligne (aucun réarrangement
    n'est possible). Un mot dont la largeur dépasse ``max_width`` conserve
    tout de même sa propre ligne (impossible à éviter).
    """
    if not words:
        return []
    if len(words) == 1:
        return [words[0]]

    reference_lines = _greedy_wrap_words(words, measure_fn, max_width)
    k = len(reference_lines)
    if k <= 1:
        return [" ".join(words)]

    n = len(words)
    width_cache: dict[tuple[int, int], float] = {}

    def group_width(start: int, end: int) -> float:
        key = (start, end)
        cached = width_cache.get(key)
        if cached is None:
            cached = measure_fn(" ".join(words[start:end]))
            width_cache[key] = cached
        return cached

    # Une pénalité largement supérieure à toute somme plausible de largeurs au
    # carré : elle ne s'applique qu'à la dernière ligne globale, et domine
    # toujours le critère d'équilibrage pur.
    orphan_penalty = 10.0 ** 12
    INF = float("inf")

    # cost[i][j] : coût minimal pour placer words[:i] en j lignes.
    cost: List[List[float]] = [[INF] * (k + 1) for _ in range(n + 1)]
    prev: List[List[int]] = [[-1] * (k + 1) for _ in range(n + 1)]
    cost[0][0] = 0.0

    for j in range(1, k + 1):
        for i in range(j, n + 1):
            best = INF
            best_m = -1
            for m in range(j - 1, i):
                previous_cost = cost[m][j - 1]
                if previous_cost == INF:
                    continue
                width = group_width(m, i)
                if width > max_width:
                    continue
                is_last_line_globally = j == k and i == n
                penalty = (
                    orphan_penalty
                    if is_last_line_globally and (i - m) == 1
                    else 0.0
                )
                candidate_cost = previous_cost + width * width + penalty
                if candidate_cost < best:
                    best = candidate_cost
                    best_m = m
            cost[i][j] = best
            prev[i][j] = best_m

    if cost[n][k] == INF or prev[n][k] == -1:
        # Ne devrait pas arriver : le glouton garantit la faisabilité à k
        # lignes. Filet de sécurité : conserver le découpage glouton.
        return [" ".join(line) for line in reference_lines]

    splits: List[tuple[int, int]] = []
    i, j = n, k
    while j > 0:
        m = prev[i][j]
        if m < 0:
            return [" ".join(line) for line in reference_lines]
        splits.append((m, i))
        i, j = m, j - 1
    splits.reverse()

    return [" ".join(words[a:b]) for a, b in splits]


def _resolve_bitrate(quality_config: dict[str, Any], width: int, height: int, fps: int) -> str:
    """Débit du mode de qualité, relevé si l'image exportée est plus grande.

    Hors mode ``test``, toute vidéo sort en 720 px et 30 images par seconde au
    moins : un débit prévu pour une image plus petite rendrait les textes illisibles.
    """
    configured = int(str(quality_config["bitrate"]).rstrip("k"))
    needed = round(width * height * fps * 0.07 / 1000)
    return f"{max(configured, needed)}k"


# ---------------------------------------------------------------------------
# VideoComposer
# ---------------------------------------------------------------------------


class VideoComposer:
    """
    Assemble les quatre couches vidéo et exporte un fichier MP4 vers MinIO.

    Usage :
        composer = VideoComposer()
        url = composer.compose(params, batch_id, row_id, storage_service)
    """

    # CORRECTION : Formats vidéo par plateforme (respecter les standards)
    # OPTIMISATION : Modes de qualité configurables via variable d'environnement
    # VIDEO_QUALITY_MODE = "test" | "low" | "medium" | "high"
    
    QUALITY_MODES = {
        "test": {
            # Brouillon ultra-rapide : trop petit pour les réseaux, sa publication
            # est toujours simulée (voir ``is_test_video``).
            "draft": True,
            "scale": 0.25,  # 25% de la résolution
            "fps": 10,
            "preset": "ultrafast",
            "bitrate": "250k",
        },
        "low": {
            # Mode rapide pour dev/test (3-5x plus rapide)
            "scale": 0.5,  # 50% de la résolution
            "fps": 15,     # 15 FPS
            "preset": "ultrafast",
            "bitrate": "500k",
        },
        "medium": {
            # Mode équilibré (2x plus rapide que high)
            "scale": 0.75,  # 75% de la résolution
            "fps": 24,      # 24 FPS
            "preset": "fast",
            "bitrate": "1500k",
        },
        "high": {
            # Mode qualité maximale (le plus lent)
            "scale": 1.0,   # 100% de la résolution
            "fps": 30,      # 30 FPS
            "preset": "medium",
            "bitrate": "3000k",
        }
    }
    
    # Alias de la source unique module-level (compatibilité des appelants qui
    # utilisent VideoComposer.PLATFORM_FORMATS).
    PLATFORM_FORMATS = PLATFORM_FORMATS
    DEFAULT_FORMAT = {"width": 1080, "height": 1920, "fps": 30, "ratio": "9:16"}  # TikTok par défaut

    RESOLUTIONS: dict[str, tuple[int, int]] = RESOLUTIONS

    # Zones, tailles et rendu des calques : voir ``video_layout``, qui décide de
    # tout sur un canevas de référence avant la réduction à la taille d'export.
    LAYOUT_ZONES: dict[str, dict[str, float]] = LAYOUT_ZONES

    @classmethod
    def _zones_profile(
        cls, width: int, height: int, platform: Optional[str] = None
    ) -> str:
        """Retourne le profil carré, portrait ou paysage.

        YouTube et LinkedIn utilisent volontairement le même layout 16:9.
        """
        return layout.layout_profile(width, height)

    @classmethod
    def _wave_geometry(
        cls, width: int, height: int, platform: Optional[str] = None
    ) -> dict[str, int]:
        """Rectangle de l'onde à la résolution d'export demandée."""
        profile = cls._zones_profile(width, height, platform)
        ref_width, ref_height = layout.REFERENCE_SIZES[profile]
        x, y, wave_width, wave_height = layout.wave_box(profile)
        # Largeur de même parité que l'image : le centrage est exact.
        scaled_width = max(1, round(wave_width * width / ref_width))
        scaled_width += (width - scaled_width) % 2
        return {
            "x": (width - scaled_width) // 2,
            "y": round(y * height / ref_height),
            "width": scaled_width,
            "height": max(1, round(wave_height * height / ref_height)),
        }

    @staticmethod
    def _load_image(
        url: str, storage_service: Optional["StorageService"] = None
    ) -> "Image.Image":
        """Lit une image par son URL, ou directement dans le stockage en secours.

        Un logo privé ou une adresse MinIO interne ne répond pas toujours en
        HTTP ; sans ce second essai, la vidéo sortait sans logo.
        """
        import httpx

        try:
            with httpx.Client(follow_redirects=True, timeout=30.0) as client:
                response = client.get(url)
                response.raise_for_status()
            image = Image.open(BytesIO(response.content))
            image.load()
            return image
        except Exception:
            if storage_service is None:
                raise
            key = VideoComposer._storage_key_from_url(url, storage_service)
            data = storage_service.get_object_bytes(key)
            if not data:
                raise
            image = Image.open(BytesIO(data))
            image.load()
            return image

    # ------------------------------------------------------------------
    # Layer 1 — Background
    # ------------------------------------------------------------------

    def _build_background(
        self,
        width: int,
        height: int,
        background_image_url: Optional[str],
        primary_color: str,
        secondary_color: str,
        background_color: Optional[str] = None,
        storage_service: Optional["StorageService"] = None,
    ) -> "ImageClip":
        """
        Construit le clip de fond.

        - Si `background_image_url` est fourni : télécharge l'image et la
          redimensionne en mode « cover » pour couvrir exactement (width × height).
        - Sinon : génère un dégradé vertical entre `primary_color` et
          `secondary_color` sous forme de tableau numpy (height, width, 3).

        Returns:
            ImageClip (sans durée — sera fixée dans compose()).
        """
        import numpy as np

        if not _MOVIEPY_AVAILABLE:
            raise ImportError(_MP_IMPORT_ERROR)

        if background_image_url:
            try:
                logger.info("VideoComposer: téléchargement du fond depuis %s", background_image_url)
                image = self._load_image(background_image_url, storage_service)
                return ImageClip(np.array(layout.cover(image, width, height)))

            except Exception as exc:
                logger.warning(
                    "VideoComposer: impossible de télécharger l'image de fond (%s). "
                    "Basculement vers le dégradé programmatique.",
                    exc,
                )

        # --- Fond uni de la charte, ou dégradé historique ---
        if background_color:
            rgb = np.array(_hex_to_rgb(background_color), dtype=np.uint8)
            solid = np.empty((height, width, 3), dtype=np.uint8)
            solid[:, :] = rgb
            return ImageClip(solid)

        rgb_top = np.array(_hex_to_rgb(primary_color), dtype=np.uint8)
        rgb_bottom = np.array(_hex_to_rgb(secondary_color), dtype=np.uint8)

        # Interpolation verticale
        t = np.linspace(0.0, 1.0, height).reshape(height, 1, 1)
        gradient = ((1 - t) * rgb_top + t * rgb_bottom).astype(np.uint8)
        gradient = np.broadcast_to(gradient, (height, width, 3)).copy()

        return ImageClip(gradient)

    # ------------------------------------------------------------------
    # Layer 2 — Branding overlay (veil + logo)
    # ------------------------------------------------------------------

    def _build_branding_overlay_ex(
        self,
        width: int,
        height: int,
        logo_url: Optional[str],
        title: Optional[str] = None,
        branding_data: Optional[dict] = None,
        platform: Optional[str] = None,
        veil: bool = True,
        storage_service: Optional["StorageService"] = None,
    ) -> tuple["ImageClip", int]:
        """Calque fixe : voile, logo, titre, coordonnées et pied de page."""
        if not _MOVIEPY_AVAILABLE:
            raise ImportError(_MP_IMPORT_ERROR)

        import numpy as np

        logo = None
        if logo_url:
            try:
                logo = self._load_image(logo_url, storage_service)
            except Exception as exc:
                logger.warning("VideoComposer: impossible de charger le logo (%s).", exc)

        profile = self._zones_profile(width, height, platform)
        overlay = layout.render_branding(
            profile,
            title=title,
            branding=branding_data or {},
            logo=logo,
            wrap=_wrap_balanced,
            veil=veil,
        ).resize((width, height), Image.LANCZOS)
        header_bottom = layout.zone_pixels(profile, "info", height)[1]
        return ImageClip(np.array(overlay), ismask=False), header_bottom

    def _build_branding_overlay(
        self,
        width: int,
        height: int,
        logo_url: Optional[str],
        title: Optional[str] = None,
        branding_data: Optional[dict] = None,
        platform: Optional[str] = None,
    ) -> "ImageClip":
        """Rétro-compatibilité : retourne uniquement le clip d'overlay.

        Conserve la signature historique attendue par les tests. Les appelants
        ayant besoin du bas réel de l'en-tête utilisent
        :meth:`_build_branding_overlay_ex`.
        """
        clip, _ = self._build_branding_overlay_ex(
            width, height, logo_url, title, branding_data, platform
        )
        return clip

    # ------------------------------------------------------------------
    # Layer 3 — Animated text layer
    # ------------------------------------------------------------------

    @staticmethod
    def _analyze_audio_fft(
        audio_clip: Any,
        duration: float,
        n_bars: int,
        fps: int,
        sample_rate: int = 8000,
    ) -> Optional[list[list[float]]]:
        """Retourne une matrice temps × bandes issue du signal audio réel.

        MoviePy fournit déjà la lecture décodée de l'audio. On l'utilise donc
        pour éviter d'ajouter SciPy comme dépendance : chaque fenêtre temporelle
        est transformée en spectre par ``numpy.fft.rfft``, puis regroupée en
        bandes logarithmiques adaptées à la voix humaine. La normalisation par
        percentile rend le résultat lisible sans amplifier excessivement les
        silences ou les quelques pics d'un fichier.
        """
        try:
            import numpy as np

            if duration <= 0 or n_bars <= 0 or fps <= 0:
                return None

            # ``to_soundarray`` appelle ``numpy.vstack`` dans certaines
            # versions de MoviePy et échoue avec les clips MP3 longs. Le
            # décodage par morceaux évite cet empilement interne.
            chunks = []
            for chunk in audio_clip.iter_chunks(
                chunk_duration=0.5,
                fps=sample_rate,
                quantize=False,
                nbytes=2,
                logger=None,
            ):
                chunk_array = np.asarray(chunk, dtype=np.float32)
                if chunk_array.size:
                    chunks.append(chunk_array)
            if not chunks:
                return None
            samples = np.concatenate(chunks, axis=0)
            if samples.ndim == 2:
                samples = samples.mean(axis=1)
            samples = samples.reshape(-1)
            samples = samples - float(np.mean(samples))

            frame_count = max(1, int(np.ceil(duration * fps)))
            window_size = max(256, int(sample_rate * 0.08))
            # Une fenêtre fixe avec recouvrement donne une animation stable,
            # même lorsque la durée audio n'est pas un multiple de la fenêtre.
            window = np.hanning(window_size).astype(np.float32)
            spectrum_size = window_size // 2 + 1
            frequencies = np.fft.rfftfreq(window_size, 1.0 / sample_rate)
            low_hz = 70.0
            high_hz = min(sample_rate / 2.0, 4000.0)
            edges = np.geomspace(low_hz, high_hz, n_bars + 1)
            band_indices = [
                np.where((frequencies >= edges[i]) & (frequencies < edges[i + 1]))[0]
                for i in range(n_bars)
            ]

            raw_frames: list[np.ndarray] = []
            energy_frames: list[float] = []
            for frame_index in range(frame_count):
                center = int((frame_index + 0.5) * sample_rate / fps)
                start = center - window_size // 2
                end = start + window_size
                chunk = np.zeros(window_size, dtype=np.float32)
                source_start = max(0, start)
                source_end = min(len(samples), end)
                if source_end > source_start:
                    chunk[source_start - start:source_end - start] = samples[source_start:source_end]
                windowed_chunk = chunk * window
                energy_frames.append(float(np.sqrt(np.mean(windowed_chunk ** 2))))
                magnitudes = np.abs(np.fft.rfft(windowed_chunk)) / max(1, window_size)
                bands = np.array(
                    [float(np.sqrt(np.mean(magnitudes[idx] ** 2))) if idx.size else 0.0
                     for idx in band_indices],
                    dtype=np.float32,
                )
                raw_frames.append(bands)

            if not raw_frames:
                return None
            # Tableau préalloué : évite les différences de comportement entre
            # versions NumPy lors de l'empilement de séquences de tableaux.
            matrix = np.zeros((len(raw_frames), n_bars), dtype=np.float32)
            for row_index, frame_bands in enumerate(raw_frames):
                matrix[row_index, :min(n_bars, len(frame_bands))] = frame_bands[:n_bars]
            reference = float(np.percentile(matrix, 95)) if matrix.size else 0.0
            energy = np.asarray(energy_frames, dtype=np.float32)
            energy_reference = float(np.percentile(energy, 95)) if energy.size else 0.0
            if reference <= 1e-8 or energy_reference <= 1e-8:
                return None
            # L'enveloppe RMS globale rend les attaques vocales visibles dans
            # toute la largeur, tandis que les bandes FFT conservent le détail
            # fréquentiel de chaque instant.
            energy = np.clip(energy / energy_reference, 0.0, 1.0)
            matrix = matrix * (0.25 + 0.75 * energy[:, None])
            # Compression logarithmique : les amplitudes vocales ont une très
            # grande dynamique. Sans cette étape, quelques pics dominent tout
            # le spectre et les frames paraissent presque immobiles.
            matrix = np.log1p(matrix / reference * 40.0) / np.log1p(40.0)
            matrix = np.clip(matrix, 0.0, 1.0)
            # Conserver un filet central visible, tout en gardant les écarts
            # temporels réels entre les passages parlés et les silences.
            matrix = np.maximum(matrix, 0.015)
            return matrix.tolist()
        except Exception as exc:
            logger.warning("VideoComposer: analyse FFT indisponible: %s", exc)
            return None

    def _build_text_layer(
        self,
        width: int,
        height: int,
        script_segments: List[str],
        timings: List[Any],
        font_family: Optional[str] = None,
        text_color: str = "#ffffff",
        audio_duration_ms: Optional[int] = None,
        platform: Optional[str] = None,
        waveform_data: Optional[list[list[float]]] = None,
    ) -> "CompositeVideoClip":
        """Sous-titres calés sur les timings TTS et onde sonore animée."""
        if not _MOVIEPY_AVAILABLE:
            raise ImportError(_MP_IMPORT_ERROR)

        import numpy as np

        segments = [segment for segment in script_segments if segment.strip()]
        if not segments:
            logger.warning("VideoComposer: pas de segments de script, sous-titres vides")
            empty = ImageClip(np.zeros((height, width, 4), dtype=np.uint8), ismask=False)
            return CompositeVideoClip([empty], size=(width, height))
        if not timings:
            raise ValueError(
                "Les timings TTS sont requis pour générer des sous-titres synchronisés."
            )

        profile = self._zones_profile(width, height, platform)
        zone_top, zone_bottom = layout.zone_pixels(profile, "subtitle", height)
        font, wrapped = layout.fit_subtitles(
            profile, segments, family=font_family, wrap=_wrap_balanced
        )
        color = _hex_to_rgb(text_color)

        def timing_ms(index: int, name: str, default: int = 0) -> int:
            timing = timings[index]
            value = timing.get(name) if isinstance(timing, dict) else getattr(timing, name, None)
            try:
                return int(value if value is not None else default)
            except (TypeError, ValueError):
                return default

        # Chaque segment est calé sur les mots correspondants du TTS.
        spans: list[tuple[int, int, list[str]]] = []
        cursor = 0
        for segment, lines in zip(segments, wrapped):
            if cursor >= len(timings):
                logger.warning("VideoComposer: segment sans timing TTS : %r", segment)
                break
            # La voix peut renvoyer « 20 000 » en un seul mot : on compte ce qui est prononcé.
            expected = _spoken_tokens(segment)
            last = cursor
            spoken = _spoken_tokens(_timing_word(timings[last]))
            while spoken < expected and last + 1 < len(timings):
                last += 1
                spoken += _spoken_tokens(_timing_word(timings[last]))
            start = timing_ms(cursor, "offset_ms")
            end = timing_ms(last, "offset_ms") + timing_ms(last, "duration_ms", 1000)
            spans.append((start, end, lines))
            cursor = last + 1

        clips: List[Any] = []
        for index, (start, end, lines) in enumerate(spans):
            if index + 1 < len(spans):
                next_start = spans[index + 1][0]
                # Une micro-pause entre deux segments ne doit pas faire
                # clignoter le texte ; un vrai silence, si.
                if end > next_start or next_start - end < SUBTITLE_BRIDGE_MS:
                    end = next_start
            strip = layout.render_subtitle(profile, lines, font, color)
            strip = strip.resize((width, zone_bottom - zone_top), Image.LANCZOS)
            clip = (
                ImageClip(np.array(strip))
                .set_start(start / 1000.0)
                .set_duration(max(0.05, (end - start) / 1000.0))
                .set_position((0, zone_top))
                .crossfadein(0.12)
            )
            clips.append(clip)

        try:
            total_ms = audio_duration_ms or (
                timing_ms(-1, "offset_ms") + timing_ms(-1, "duration_ms", 1000)
            )
            clips.append(
                self._build_wave_clip(width, height, platform, waveform_data, total_ms / 1000.0)
            )
        except Exception as exc:
            logger.warning("VideoComposer: impossible de créer l'onde sonore animée: %s", exc)

        return CompositeVideoClip(clips, size=(width, height))

    def _build_wave_clip(
        self,
        width: int,
        height: int,
        platform: Optional[str],
        waveform_data: Optional[list[list[float]]],
        duration: float,
    ) -> Any:
        """Onde animée, dessinée image par image à la demande.

        Précalculer toutes les images occupait plusieurs centaines de mégaoctets
        pour une vidéo d'une minute en pleine définition.
        """
        import numpy as np
        from moviepy.editor import VideoClip

        box = self._wave_geometry(width, height, platform)
        frames = waveform_data or [[0.32] * layout.WAVE_BARS]

        @lru_cache(maxsize=4)
        def frame(index: int) -> Any:
            wave = layout.render_wave(frames[index])
            return np.array(wave.resize((box["width"], box["height"]), Image.LANCZOS))

        def at(t: float) -> Any:
            return frame(min(len(frames) - 1, max(0, int(t * WAVE_FPS))))

        mask = VideoClip(lambda t: at(t)[:, :, 3] / 255.0, ismask=True, duration=duration)
        return (
            VideoClip(lambda t: at(t)[:, :, :3], duration=duration)
            .set_mask(mask)
            .set_position((box["x"], box["y"]))
        )

    # ------------------------------------------------------------------
    # compose — méthode principale
    # ------------------------------------------------------------------

    @staticmethod
    def _storage_key_from_url(audio_url: str, storage_service: "StorageService") -> str:
        """Convertit une URL de stockage en clé d'objet.

        ``StorageService.get_object_url`` peut retourner soit une URL API
        (`/files/download?object_name=...`), soit une URL présignée MinIO.
        Dans le second cas, l'URL contient généralement le bucket dans son
        chemin (`/videos/pipeline/...`) et ses paramètres X-Amz ne font pas
        partie de la clé objet.
        """
        parsed_url = urllib.parse.urlparse(audio_url)
        query = urllib.parse.parse_qs(parsed_url.query)

        object_name = query.get("object_name", [None])[0]
        if object_name:
            return urllib.parse.unquote(object_name)

        # Une URL présignée S3/MinIO est identifiée par ses paramètres de
        # signature. On accepte aussi une URL HTTP de stockage sans signature
        # afin de rester compatible avec les URLs retournées en développement.
        if parsed_url.scheme in {"http", "https"} and parsed_url.netloc:
            path = urllib.parse.unquote(parsed_url.path).lstrip("/")
            bucket_name = getattr(storage_service, "bucket_name", None)
            if bucket_name and path == bucket_name:
                return ""
            if bucket_name and path.startswith(f"{bucket_name}/"):
                return path[len(bucket_name) + 1 :]
            return path

        return audio_url

    def compose(
        self,
        params: "VideoCompositionParams",
        batch_id: str,
        row_id: str,
        storage_service: "StorageService",
    ) -> str:
        """
        Orchestre la composition complète :

        1. Résolution selon la plateforme cible
        2. Couche 1 — fond (image ou dégradé)
        3. Couche 2 — branding (voile + logo)
        4. Couche 3 — texte animé synchronisé
        5. Assemblage CompositeVideoClip
        6. Téléchargement de l'audio et attachement
        7. Fixation de la durée sur la durée audio
        8. Export MP4 vers fichier temporaire
        9. Upload MinIO à pipeline/batches/{batch_id}/{row_id}/video.mp4
        10. Nettoyage des fichiers temporaires
        11. Retour de l'URL MinIO

        Raises:
            RuntimeError: en cas d'erreur à n'importe quelle étape.
        """
        if not _MOVIEPY_AVAILABLE:
            raise ImportError(_MP_IMPORT_ERROR)

        tmp_audio_path: Optional[str] = None
        tmp_video_path: Optional[str] = None

        try:
            import httpx
            import numpy as np
            import os

            # 1 — Résolution selon la plateforme cible + mode de qualité
            # CORRECTION : Utiliser le format approprié selon la plateforme
            format_config = self.PLATFORM_FORMATS.get(
                params.plateforme_cible,
                self.DEFAULT_FORMAT
            )
            
            # Déterminer le mode de qualité.
            # Priorité : choix utilisateur (params.quality_mode) > .env > "low".
            quality_mode, quality_source = _resolve_quality_mode(
                params.quality_mode,
                self.QUALITY_MODES,
                os.getenv("VIDEO_QUALITY_MODE"),
            )

            quality_config = self.QUALITY_MODES[quality_mode]
            
            # Dimensions finales selon le mode qualité, jamais sous 720 px de
            # petit côté : le fichier doit rester publiable sur chaque réseau.
            scale = quality_config["scale"]
            width, height = _resolve_export_dimensions(
                params.plateforme_cible,
                format_config,
                quality_config,
            )
            fps = _resolve_export_fps(
                params.plateforme_cible,
                format_config,
                quality_config,
            )
            
            logger.info(
                "VideoComposer: composition %s×%s (%s) @ %dfps [mode=%s, scale=%.0f%%] pour %s — batch=%s row=%s",
                width, height, format_config["ratio"], fps, quality_mode, scale * 100,
                params.plateforme_cible, batch_id, row_id,
            )

            # 2 — Fond
            background = self._build_background(
                width=width,
                height=height,
                background_image_url=params.background_image_url,
                primary_color=params.primary_color,
                secondary_color=params.secondary_color,
                background_color=(params.branding_data or {}).get("background_color", "#000000"),
                storage_service=storage_service,
            )

            # 3 — Branding. Le voile n'améliore la lisibilité que sur une photo :
            # sur un fond uni, il dénaturerait la couleur choisie.
            branding, _ = self._build_branding_overlay_ex(
                width=width,
                height=height,
                logo_url=params.logo_url,
                title=params.title,
                branding_data=params.branding_data,
                platform=params.plateforme_cible,
                veil=bool(params.background_image_url),
                storage_service=storage_service,
            )

            # 4 — Audio : lecture directe depuis le stockage avant le rendu
            # texte, afin d'alimenter la visualisation avec le signal réel.
            audio_url = params.audio_url
            logger.info("VideoComposer: lecture audio depuis %s", audio_url)
            fd_audio, tmp_audio_path = tempfile.mkstemp(suffix=".mp3")
            try:
                audio_key = self._storage_key_from_url(audio_url, storage_service)
                audio_bytes = storage_service.get_object_bytes(audio_key)
                if not audio_bytes and "/storage/" in audio_key:
                    audio_bytes = storage_service.get_object_bytes(
                        audio_key.split("/storage/", 1)[1]
                    )
                if not audio_bytes and "/pipeline/" in audio_key:
                    audio_bytes = storage_service.get_object_bytes(
                        "pipeline/" + audio_key.split("/pipeline/", 1)[1]
                    )
                if not audio_bytes:
                    raise RuntimeError(f"Impossible de lire l'audio depuis le stockage : {audio_key}")
                with os.fdopen(fd_audio, "wb") as f:
                    f.write(audio_bytes)
            except Exception:
                try:
                    os.close(fd_audio)
                except Exception:
                    pass
                raise

            audio_clip = AudioFileClip(tmp_audio_path)
            audio_duration = audio_clip.duration

            # 5 — Analyse FFT puis construction de la couche texte.
            waveform_data = self._analyze_audio_fft(
                audio_clip, audio_duration, layout.WAVE_BARS, fps=WAVE_FPS
            )

            script_segments = _build_script_segments(params.script, params.timings)
            text_layer = self._build_text_layer(
                width=width,
                height=height,
                script_segments=script_segments,
                timings=params.timings,
                font_family=(params.branding_data or {}).get("font_family"),
                text_color=(params.branding_data or {}).get("text_color", "#ffffff"),
                audio_duration_ms=params.audio_duration_ms,
                platform=params.plateforme_cible,
                waveform_data=waveform_data,
            )

            # 6 — Le fond et le branding ne bougent jamais : les aplatir une
            # seule fois évite de les recomposer à chaque image de la vidéo.
            base = ImageClip(
                CompositeVideoClip([background, branding], size=(width, height)).get_frame(0)
            ).set_duration(audio_duration)
            text_layer = text_layer.set_duration(audio_duration)

            # 7 — Assemblage
            video = CompositeVideoClip([base, text_layer], size=(width, height))
            video = video.set_audio(audio_clip)
            video = video.set_duration(audio_duration)

            # 9 — Export MP4 vers fichier temporaire
            _, tmp_video_path = tempfile.mkstemp(suffix=".mp4")
            logger.info("VideoComposer: export MP4 → %s", tmp_video_path)
            
            # La cadence a déjà été normalisée par plateforme ci-dessus : les
            # paramètres de qualité restent réservés à la vitesse/au bitrate.
            video.write_videofile(
                tmp_video_path,
                codec="libx264",
                audio_codec="aac",
                fps=fps,  # Utiliser FPS du mode qualité
                preset=quality_config["preset"],
                bitrate=_resolve_bitrate(quality_config, width, height, fps),
                threads=4,
                logger=None,
            )

            # 10 — Upload MinIO
            object_key = f"pipeline/batches/{batch_id}/{row_id}/video.mp4"
            with open(tmp_video_path, "rb") as f:
                video_bytes = f.read()

            logger.info(
                "VideoComposer: upload MinIO → %s (%d bytes)", object_key, len(video_bytes)
            )
            storage_service.put_object(
                object_name=object_key,
                data=video_bytes,
                content_type="video/mp4",
            )

            video_url = storage_service.get_object_url(object_key) or object_key
            logger.info("VideoComposer: vidéo disponible à %s", video_url)
            return video_url

        except Exception as exc:
            logger.exception(
                "VideoComposer: erreur lors de la composition — batch=%s row=%s : %s",
                batch_id, row_id, exc,
            )
            raise RuntimeError(
                f"VideoComposer.compose a échoué pour batch={batch_id} row={row_id}: {exc}"
            ) from exc

        finally:
            # 11 — Nettoyage des fichiers temporaires
            for path in (tmp_audio_path, tmp_video_path):
                if path and os.path.exists(path):
                    try:
                        os.remove(path)
                    except OSError as cleanup_err:
                        logger.warning(
                            "VideoComposer: impossible de supprimer le fichier temp %s — %s",
                            path, cleanup_err,
                        )


# ---------------------------------------------------------------------------
# Helper — construction des segments de script à partir des timings
# ---------------------------------------------------------------------------


# Ponctuation collée au mot, ou séparée par l'espace qui précède « ? » et « ! » en français.
_PUNCTUATION_AFTER = re.compile(r"(?:[^\S\n]?[?!;:»]|[.,…)])+(?=\s|$)")
_PUNCTUATION_BEFORE = re.compile(r"(?:«\s?|\()$")
_SENTENCE_END = re.compile(r"[.!?…][\s»)]*$")
_NBSP = "\u00a0"


def _timing_word(timing: Any) -> str:
    word = timing.get("word") if isinstance(timing, dict) else getattr(timing, "word", None)
    return str(word or "").strip()


def _spoken_tokens(text: str) -> int:
    """Nombre de mots prononcés : un signe isolé (« ? ») ne compte pas."""
    return sum(any(char.isalnum() for char in token) for token in text.split())


def _restore_punctuation(script: str, words: List[str]) -> List[str]:
    """Rend aux mots renvoyés par la voix, qui en sont dépourvus, la ponctuation du script.

    Les espaces internes deviennent insécables : un signe ne passe jamais seul à la ligne.
    """
    restored = []
    position = 0
    for word in words:
        found = script.find(word, position, position + len(word) + 40)
        if found >= 0:
            before = _PUNCTUATION_BEFORE.search(script[position:found])
            position = found + len(word)
            after = _PUNCTUATION_AFTER.match(script, position)
            word = f"{before.group() if before else ''}{word}{after.group() if after else ''}"
            if after:
                position = after.end()
        restored.append(_NBSP.join(word.split()))
    return restored


def _build_script_segments(
    script: str,
    timings: List[Any],
    words_per_segment: int = 5,
) -> List[str]:
    """Construit les blocs de sous-titres à partir des mots réellement synthétisés.

    Edge TTS peut découper le texte autrement que ``str.split()`` : les mots viennent donc de
    ``WordTiming.word``, et le script ne sert qu'à retrouver la ponctuation. Un bloc ne mélange
    jamais deux phrases, et une phrase est répartie en blocs de longueur voisine.
    """
    if words_per_segment <= 0:
        raise ValueError("words_per_segment doit être strictement positif")

    if timings:
        words = _restore_punctuation(script or "", [w for w in map(_timing_word, timings) if w])
        if not words:
            logger.warning("VideoComposer: timings TTS présents mais aucun mot exploitable")
    else:
        words = (script or "").split()

    sentences: List[List[str]] = [[]]
    for word in words:
        sentences[-1].append(word)
        if _SENTENCE_END.search(word):
            sentences.append([])

    segments = []
    for sentence in filter(None, sentences):
        count = -(-len(sentence) // words_per_segment)
        bounds = [round(i * len(sentence) / count) for i in range(count + 1)]
        segments += [" ".join(sentence[a:b]) for a, b in zip(bounds, bounds[1:])]
    return segments


def compose_preview(
    profile: str,
    *,
    title: str,
    branding: dict[str, Any],
    logo_url: Optional[str],
    background_url: Optional[str],
) -> "Image.Image":
    """Aperçu d'une image de la vidéo, avec les mêmes calques que le rendu final."""
    from app.services.storage_service import storage_service

    def load(url: Optional[str]) -> Optional["Image.Image"]:
        if not url:
            return None
        try:
            return VideoComposer._load_image(url, storage_service)
        except Exception as exc:
            logger.warning("Aperçu : image illisible (%s).", exc)
            return None

    background = load(background_url)
    return layout.render_preview(
        profile,
        background=background or Image.new("RGB", (1, 1), _hex_to_rgb(branding["background_color"])),
        title=title,
        branding=branding,
        logo=load(logo_url),
        subtitle="Vos sous-titres s’affichent ici, au rythme de la voix.",
        wrap=_wrap_balanced,
        veil=background is not None,
    )
