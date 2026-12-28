"""Mise en page des vidéos CamerFlow — indépendante de la résolution.

Principe
--------
Chaque format (portrait, carré, paysage) possède UN canevas de référence en
pleine définition (1080×1920, 1080×1080 ou 1920×1080). Tout est décidé sur ce
canevas : taille du logo, taille des polices, retours à la ligne, position des
blocs et de l'onde. Le calque terminé est ensuite réduit en une seule fois à la
résolution d'export.

Changer la qualité (test, low, medium, high) ne fait donc varier que la
netteté : aucun élément ne change de taille relative, de place ou de découpage.

Les polices sont livrées avec l'application (``app/assets/fonts``) afin que le
rendu soit identique sur toutes les machines, avec ou sans Docker, et sans
dépendre d'un téléchargement au démarrage.
"""

from __future__ import annotations

import logging
import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable, Mapping, Optional, Sequence

from PIL import Image, ImageDraw, ImageFilter, ImageFont

logger = logging.getLogger(__name__)

RGB = tuple[int, int, int]

# ---------------------------------------------------------------------------
# Canevas et zones
# ---------------------------------------------------------------------------

REFERENCE_SIZES: dict[str, tuple[int, int]] = {
    "portrait": (1080, 1920),
    "square": (1080, 1080),
    "landscape": (1920, 1080),
}

# Zones disjointes et ordonnées de haut en bas, en ratios de la hauteur.
LAYOUT_ZONES: dict[str, dict[str, float]] = {
    "portrait": {
        # Le bas de l'écran est laissé libre : l'interface TikTok (légende,
        # boutons) recouvre environ les 15 derniers pour cent de l'image.
        "logo_top": 0.055, "logo_bottom": 0.205,
        "title_top": 0.225, "title_bottom": 0.370,
        "info_top": 0.390, "info_bottom": 0.522,
        "subtitle_top": 0.535, "subtitle_bottom": 0.725,
        "wave_top": 0.738, "wave_bottom": 0.796,
        "footer_top": 0.805, "footer_bottom": 0.840,
    },
    "square": {
        "logo_top": 0.035, "logo_bottom": 0.243,
        "title_top": 0.262, "title_bottom": 0.412,
        "info_top": 0.436, "info_bottom": 0.582,
        "subtitle_top": 0.600, "subtitle_bottom": 0.835,
        "wave_top": 0.850, "wave_bottom": 0.955,
        "footer_top": 1.0, "footer_bottom": 1.0,
    },
    "landscape": {
        "logo_top": 0.040, "logo_bottom": 0.248,
        "title_top": 0.272, "title_bottom": 0.422,
        "info_top": 0.448, "info_bottom": 0.594,
        "subtitle_top": 0.615, "subtitle_bottom": 0.830,
        "wave_top": 0.848, "wave_bottom": 0.953,
        "footer_top": 1.0, "footer_bottom": 1.0,
    },
}

# Tailles en pixels du canevas de référence, dont le petit côté vaut toujours
# 1080. Le portrait dispose de plus de hauteur : ses blocs sont plus grands.
LOGO_HEIGHT = {"portrait": 288, "square": 224, "landscape": 224}
LOGO_MAX_WIDTH = {"portrait": 720, "square": 640, "landscape": 640}
TITLE_SIZE = {"portrait": 80, "square": 62, "landscape": 64}
TITLE_MIN_SIZE = 30
INFO_SIZE = {"portrait": 38, "square": 30, "landscape": 30}
INFO_MIN_SIZE = 18
FOOTER_SIZE = 40
SUBTITLE_SIZE = {"portrait": 100, "square": 88, "landscape": 92}
SUBTITLE_MIN_SIZE = 40
TITLE_MAX_LINES = {"portrait": 3, "square": 3, "landscape": 2}
SUBTITLE_MAX_LINES = {"portrait": 3, "square": 3, "landscape": 2}
TEXT_WIDTH_RATIO = {"portrait": 0.86, "square": 0.88, "landscape": 0.80}

WAVE_BARS = 48
WAVE_BAR_WIDTH = 7
WAVE_BAR_GAP = 7
WAVE_HEIGHT = 96
WAVE_COLOR: RGB = (77, 163, 255)


def layout_profile(width: int, height: int) -> str:
    """Classe un format ; 2 % de tolérance absorbent les arrondis d'échelle."""
    if abs(width - height) <= max(width, height) * 0.02:
        return "square"
    return "portrait" if height > width else "landscape"


def zone_pixels(profile: str, name: str, height: Optional[int] = None) -> tuple[int, int]:
    """Bornes verticales d'une zone, en pixels du canevas demandé."""
    zones = LAYOUT_ZONES[profile]
    canvas_height = height or REFERENCE_SIZES[profile][1]
    return int(canvas_height * zones[f"{name}_top"]), int(canvas_height * zones[f"{name}_bottom"])


# ---------------------------------------------------------------------------
# Polices
# ---------------------------------------------------------------------------

FONTS_DIR = Path(__file__).resolve().parent.parent / "assets" / "fonts"
DEFAULT_FONT_FAMILY = "Roboto"
# Une police variable couvre toutes les graisses ; les autres familles
# fournissent un fichier par graisse.
FONT_FILES: dict[str, dict[str, str]] = {
    "roboto": {"variable": "Roboto.ttf"},
    "montserrat": {"variable": "Montserrat.ttf"},
    "open sans": {"variable": "OpenSans.ttf"},
    "oswald": {"variable": "Oswald.ttf"},
    "lato": {"regular": "Lato-Regular.ttf", "medium": "Lato-Medium.ttf", "bold": "Lato-Bold.ttf"},
    "poppins": {
        "regular": "Poppins-Regular.ttf",
        "medium": "Poppins-Medium.ttf",
        "bold": "Poppins-Bold.ttf",
    },
}
FONT_WEIGHTS = {"regular": 400, "medium": 500, "bold": 700}


@lru_cache(maxsize=256)
def load_font(family: Optional[str], weight: str, size: int) -> ImageFont.FreeTypeFont:
    """Charge une police livrée avec l'application, dans la bonne graisse."""
    files = FONT_FILES.get(str(family or "").strip().lower()) or FONT_FILES["roboto"]
    if "variable" not in files:
        return ImageFont.truetype(str(FONTS_DIR / files[weight]), size)

    font = ImageFont.truetype(str(FONTS_DIR / files["variable"]), size)
    # Sans ce réglage, une police variable s'affiche toujours en graisse
    # normale, même pour un titre censé être en gras.
    font.set_variation_by_axes([
        FONT_WEIGHTS[weight] if _axis_name(axis) == "weight" else axis["default"]
        for axis in font.get_variation_axes()
    ])
    return font


def _axis_name(axis: Mapping[str, Any]) -> str:
    name = axis.get("name", "")
    return (name.decode() if isinstance(name, bytes) else str(name)).strip().lower()


# ---------------------------------------------------------------------------
# Texte
# ---------------------------------------------------------------------------

WrapFunction = Callable[[list[str], Callable[[str], float], float], list[str]]


def hex_to_rgb(value: Optional[str], default: RGB = (255, 255, 255)) -> RGB:
    text = str(value or "").strip().lstrip("#")
    try:
        if len(text) != 6:
            raise ValueError(text)
        return int(text[0:2], 16), int(text[2:4], 16), int(text[4:6], 16)
    except ValueError:
        return default


def is_light(color: RGB) -> bool:
    red, green, blue = color
    return 0.299 * red + 0.587 * green + 0.114 * blue >= 140


def line_height(font: ImageFont.FreeTypeFont, spacing: float) -> int:
    """Interligne constant, indépendant des lettres présentes sur la ligne."""
    return max(1, round(font.size * spacing))


# Une espace insécable ne coupe pas la ligne, contrairement à ce que ferait `str.split()`.
_BREAKABLE_WORD = re.compile(r"(?:\S|[\u00a0\u202f])+")


def fit_text(
    paragraphs: Sequence[str],
    *,
    family: Optional[str],
    weight: str,
    size: int,
    min_size: int,
    max_width: int,
    max_height: int,
    max_lines: int,
    spacing: float,
    wrap: WrapFunction,
) -> tuple[ImageFont.FreeTypeFont, list[str]]:
    """Plus grande taille, au plus ``size``, qui fait tenir le texte.

    Sous ``min_size``, la limite de lignes est levée avant de réduire davantage.
    Un texte n'est abrégé que s'il reste trop long à la taille plancher.
    """
    lines: list[str] = []
    font = load_font(family, weight, size)
    floor = max(8, round(min_size * 0.6))
    for current in range(size, floor - 1, -1):
        font = load_font(family, weight, current)
        lines = [
            line
            for paragraph in paragraphs
            for line in wrap(_BREAKABLE_WORD.findall(paragraph), font.getlength, max_width)
        ]
        fits = (
            len(lines) * line_height(font, spacing) <= max_height
            and all(font.getlength(line) <= max_width for line in lines)
        )
        if fits and (len(lines) <= max_lines or current < min_size):
            return font, lines

    capacity = max(1, max_height // line_height(font, spacing))
    shortened = lines[:capacity]
    if len(lines) > capacity:
        shortened[-1] += "…"
    return font, [_ellipsize(line, font, max_width) for line in shortened]


def _ellipsize(line: str, font: ImageFont.FreeTypeFont, max_width: int) -> str:
    if font.getlength(line) <= max_width:
        return line
    text = line.rstrip("…")
    while text and font.getlength(text + "…") > max_width:
        text = text[:-1]
    return text.rstrip() + "…"


def draw_lines(
    canvas: Image.Image,
    lines: Sequence[str],
    font: ImageFont.FreeTypeFont,
    *,
    color: RGB,
    top: int,
    bottom: int,
    spacing: float,
    align_top: bool = False,
    opacity: int = 255,
) -> None:
    """Dessine un bloc centré, avec une ombre douce pour rester lisible."""
    if not lines:
        return
    step = line_height(font, spacing)
    block = step * len(lines)
    y = top if align_top else top + max(0, (bottom - top - block) // 2)
    center = canvas.width / 2

    shadow = Image.new("L", (canvas.width, bottom - top), 0)
    shadow_draw = ImageDraw.Draw(shadow)
    draw = ImageDraw.Draw(canvas)
    offset = max(1, round(font.size * 0.045))
    positions = [(center, y + step * index + step / 2) for index in range(len(lines))]
    for line, (x, middle) in zip(lines, positions):
        shadow_draw.text((x, middle - top + offset), line, font=font, fill=210, anchor="mm")
    shadow = shadow.filter(ImageFilter.GaussianBlur(max(1, font.size * 0.07)))
    tint = Image.new("RGBA", shadow.size, (0, 0, 0, 0) if is_light(color) else (255, 255, 255, 0))
    tint.putalpha(shadow)
    canvas.alpha_composite(tint, (0, top))
    for line, (x, middle) in zip(lines, positions):
        draw.text((x, middle), line, font=font, fill=(*color, opacity), anchor="mm")


# ---------------------------------------------------------------------------
# Logo et fond
# ---------------------------------------------------------------------------


def fit_logo(logo: Image.Image, profile: str) -> Image.Image:
    """Ramène un logo à la taille standard, quelle que soit sa définition.

    Les marges transparentes sont retirées avant la mise à l'échelle : deux
    logos n'ont ainsi pas l'air de tailles différentes parce que l'un des
    fichiers contient davantage de vide.
    """
    logo = logo.convert("RGBA")
    visible = logo.getchannel("A").point(lambda alpha: 255 if alpha > 8 else 0).getbbox()
    if visible:
        logo = logo.crop(visible)
    scale = min(LOGO_HEIGHT[profile] / logo.height, LOGO_MAX_WIDTH[profile] / logo.width)
    size = max(1, round(logo.width * scale)), max(1, round(logo.height * scale))
    return logo.resize(size, Image.LANCZOS)


def cover(image: Image.Image, width: int, height: int) -> Image.Image:
    """Recadre une image au centre pour couvrir exactement le canevas."""
    image = image.convert("RGB")
    scale = max(width / image.width, height / image.height)
    crop_width, crop_height = width / scale, height / scale
    left, top = (image.width - crop_width) / 2, (image.height - crop_height) / 2
    return image.resize(
        (width, height),
        Image.LANCZOS,
        box=(left, top, left + crop_width, top + crop_height),
    )


# ---------------------------------------------------------------------------
# Calques
# ---------------------------------------------------------------------------


def branding_lines(profile: str, branding: Mapping[str, Any]) -> list[str]:
    """Coordonnées de l'entreprise, regroupées selon la largeur du format."""

    def join(separator: str, *keys: str) -> str:
        values = (str(branding.get(key) or "").strip() for key in keys)
        return separator.join(value for value in values if value)

    if profile == "portrait":
        lines = [
            join(", ", "company_name", "tagline"),
            join(" | ", "website"),
            join(" | ", "email"),
            join(" | ", "phone", "secondary_phone"),
            join("", "address"),
        ]
    else:
        lines = [
            join(", ", "company_name", "tagline"),
            join(" | ", "website", "email"),
            join(" | ", "phone", "secondary_phone"),
            join("", "address"),
        ]
    return [line for line in lines if line]


def render_branding(
    profile: str,
    *,
    title: Optional[str],
    branding: Mapping[str, Any],
    logo: Optional[Image.Image],
    wrap: WrapFunction,
    veil: bool = True,
) -> Image.Image:
    """Calque fixe (voile, logo, titre, coordonnées, pied) à taille de référence."""
    width, height = REFERENCE_SIZES[profile]
    color = hex_to_rgb(branding.get("text_color"))
    family = branding.get("font_family")
    max_width = int(width * TEXT_WIDTH_RATIO[profile])
    veil_color = (0, 0, 0) if is_light(color) else (255, 255, 255)
    canvas = Image.new("RGBA", (width, height), (*veil_color, 120 if veil else 0))

    if logo is not None:
        fitted = fit_logo(logo, profile)
        top, bottom = zone_pixels(profile, "logo")
        canvas.alpha_composite(
            fitted, ((width - fitted.width) // 2, top + (bottom - top - fitted.height) // 2)
        )

    heading = str(title or branding.get("company_name") or "").strip()
    if heading:
        top, bottom = zone_pixels(profile, "title")
        font, lines = fit_text(
            [heading.upper()],
            family=family, weight="bold", size=TITLE_SIZE[profile], min_size=TITLE_MIN_SIZE,
            max_width=max_width, max_height=bottom - top,
            max_lines=TITLE_MAX_LINES[profile], spacing=1.16, wrap=wrap,
        )
        draw_lines(canvas, lines, font, color=color, top=top, bottom=bottom, spacing=1.16)

    contact = branding_lines(profile, branding)
    if contact:
        top, bottom = zone_pixels(profile, "info")
        if heading:
            rule = Image.new("RGBA", (300, 2), (*WAVE_COLOR, 200))
            _, title_bottom = zone_pixels(profile, "title")
            canvas.alpha_composite(rule, ((width - 300) // 2, (title_bottom + top) // 2))
        font, lines = fit_text(
            contact,
            family=family, weight="medium", size=INFO_SIZE[profile], min_size=INFO_MIN_SIZE,
            max_width=max_width, max_height=bottom - top,
            max_lines=len(contact) + 1, spacing=1.30, wrap=wrap,
        )
        draw_lines(
            canvas, lines, font, color=color, top=top, bottom=bottom, spacing=1.30, opacity=235
        )

    website = str(branding.get("website") or "").strip()
    top, bottom = zone_pixels(profile, "footer")
    if website and bottom > top:
        font, lines = fit_text(
            [website],
            family=family, weight="medium", size=FOOTER_SIZE, min_size=INFO_MIN_SIZE,
            max_width=max_width, max_height=bottom - top, max_lines=1, spacing=1.2, wrap=wrap,
        )
        draw_lines(canvas, lines, font, color=color, top=top, bottom=bottom, spacing=1.2)
    return canvas


def fit_subtitles(
    profile: str,
    segments: Sequence[str],
    *,
    family: Optional[str],
    wrap: WrapFunction,
) -> tuple[ImageFont.FreeTypeFont, list[list[str]]]:
    """Choisit UNE taille de sous-titre valable pour toute la vidéo.

    Ajuster chaque segment séparément ferait grossir et rétrécir le texte d'une
    phrase à l'autre.
    """
    width, _ = REFERENCE_SIZES[profile]
    top, bottom = zone_pixels(profile, "subtitle")
    options = dict(
        family=family, weight="bold", min_size=SUBTITLE_MIN_SIZE,
        max_width=int(width * TEXT_WIDTH_RATIO[profile]), max_height=bottom - top,
        max_lines=SUBTITLE_MAX_LINES[profile], spacing=1.18, wrap=wrap,
    )
    size = SUBTITLE_SIZE[profile]
    for segment in segments:
        font, _ = fit_text([segment], size=size, **options)
        size = min(size, int(font.size))
    fitted = [fit_text([segment], size=size, **options)[1] for segment in segments]
    return load_font(family, "bold", size), fitted


def render_subtitle(
    profile: str,
    lines: Sequence[str],
    font: ImageFont.FreeTypeFont,
    color: RGB,
) -> Image.Image:
    """Bandeau de sous-titre, de la hauteur exacte de sa zone."""
    width, _ = REFERENCE_SIZES[profile]
    top, bottom = zone_pixels(profile, "subtitle")
    canvas = Image.new("RGBA", (width, bottom - top), (0, 0, 0, 0))
    draw_lines(canvas, lines, font, color=color, top=0, bottom=canvas.height, spacing=1.18)
    return canvas


def wave_box(profile: str) -> tuple[int, int, int, int]:
    """Rectangle (x, y, largeur, hauteur) de l'onde sur le canevas de référence."""
    width, _ = REFERENCE_SIZES[profile]
    top, bottom = zone_pixels(profile, "wave")
    wave_width = WAVE_BARS * WAVE_BAR_WIDTH + (WAVE_BARS - 1) * WAVE_BAR_GAP
    return (width - wave_width) // 2, (top + bottom - WAVE_HEIGHT) // 2, wave_width, WAVE_HEIGHT


def render_wave(amplitudes: Sequence[float]) -> Image.Image:
    """Onde à barres arrondies ; un silence laisse une ligne de points."""
    scale = 2  # Les arrondis sont dessinés en double puis réduits.
    width = WAVE_BARS * WAVE_BAR_WIDTH + (WAVE_BARS - 1) * WAVE_BAR_GAP
    image = Image.new("RGBA", (width * scale, WAVE_HEIGHT * scale), (*WAVE_COLOR, 0))
    draw = ImageDraw.Draw(image)
    values = list(amplitudes) or [0.0]
    middle = WAVE_HEIGHT / 2
    for bar in range(WAVE_BARS):
        # Symétrie autour du centre, où se placent les fréquences de la voix.
        distance = abs(2 * bar - WAVE_BARS + 1) // 2
        amplitude = float(values[min(len(values) - 1, distance * 2 * len(values) // WAVE_BARS)])
        amplitude = max(0.0, min(1.0, amplitude))
        edge = min(1.0, (bar + 1) / 6, (WAVE_BARS - bar) / 6)
        bar_height = max(WAVE_BAR_WIDTH, amplitude * (0.45 + 0.55 * edge) * WAVE_HEIGHT)
        x = bar * (WAVE_BAR_WIDTH + WAVE_BAR_GAP)
        draw.rounded_rectangle(
            [
                x * scale,
                (middle - bar_height / 2) * scale,
                (x + WAVE_BAR_WIDTH) * scale - 1,
                (middle + bar_height / 2) * scale - 1,
            ],
            radius=WAVE_BAR_WIDTH * scale / 2,
            fill=(*WAVE_COLOR, 255),
        )
    return image


def render_preview(
    profile: str,
    *,
    background: Image.Image,
    title: str,
    branding: Mapping[str, Any],
    logo: Optional[Image.Image],
    subtitle: str,
    wrap: WrapFunction,
    veil: bool,
) -> Image.Image:
    """Image fixe composée avec exactement les mêmes calques que la vidéo."""
    width, height = REFERENCE_SIZES[profile]
    frame = cover(background, width, height).convert("RGBA")
    frame.alpha_composite(
        render_branding(profile, title=title, branding=branding, logo=logo, wrap=wrap, veil=veil)
    )
    font, lines = fit_subtitles(
        profile, [subtitle], family=branding.get("font_family"), wrap=wrap
    )
    color = hex_to_rgb(branding.get("text_color"))
    frame.alpha_composite(
        render_subtitle(profile, lines[0], font, color), (0, zone_pixels(profile, "subtitle")[0])
    )
    sample = [0.25 + 0.6 * abs(((bar * 7) % 13) / 12 - 0.5) for bar in range(WAVE_BARS)]
    x, y, wave_width, wave_height = wave_box(profile)
    frame.alpha_composite(
        render_wave(sample).resize((wave_width, wave_height), Image.LANCZOS), (x, y)
    )
    return frame.convert("RGB")
