"""La mise en page doit être la même à toutes les résolutions d'export."""

import os
import sys
from unittest.mock import MagicMock, patch

import pytest
from PIL import Image, ImageChops, ImageStat

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services import video_layout as layout  # noqa: E402
from app.services.video_composer import (  # noqa: E402
    VideoComposer,
    _resolve_export_dimensions,
    _wrap_balanced,
)

PROFILES = tuple(layout.REFERENCE_SIZES)
BRANDING = {
    "company_name": "Megasoft",
    "tagline": "amour, justice et intégrité",
    "website": "www.megasoftcm.com",
    "email": "megasoft@megasoftcm.com",
    "phone": "(+237) 222 318 123",
    "secondary_phone": "657 355 858",
    "address": "YAOUNDE - PO BOX: 7136",
    "text_color": "#ffffff",
}
SEGMENTS = [
    "Vos équipes perdent des heures",
    "anticonstitutionnellement professionnalisation internationalisation des processus",
    "Oui",
]


def overlay(profile, **overrides):
    options = dict(
        title="Gérez vos stocks sans effort",
        branding=BRANDING,
        logo=Image.new("RGBA", (400, 400), (255, 0, 0, 255)),
        wrap=_wrap_balanced,
        veil=False,
    )
    options.update(overrides)
    return layout.render_branding(profile, **options)


@pytest.mark.parametrize("platform", VideoComposer.PLATFORM_FORMATS)
def test_every_quality_shows_the_same_frame(platform):
    """Agrandie, une image « low » se superpose à l'image « high »."""
    config = VideoComposer.PLATFORM_FORMATS[platform]
    frames = []
    for quality in ("low", "high"):
        width, height = _resolve_export_dimensions(
            platform, config, VideoComposer.QUALITY_MODES[quality]
        )
        composer = VideoComposer()
        captured = []
        with patch(
            "app.services.video_composer.ImageClip",
            side_effect=lambda array, **_: captured.append(array) or MagicMock(),
        ):
            composer._build_branding_overlay_ex(
                width, height, None, "Gérez vos stocks sans effort", BRANDING, platform
            )
        alpha = Image.fromarray(captured[0]).convert("RGB")
        frames.append(alpha.resize((config["width"] // 4, config["height"] // 4), Image.LANCZOS))
    difference = ImageStat.Stat(ImageChops.difference(*frames)).mean
    assert max(difference) < 1.0


@pytest.mark.parametrize("profile", PROFILES)
@pytest.mark.parametrize("size", [(60, 60), (500, 500), (4000, 4000), (1600, 200), (200, 1600)])
def test_logo_size_does_not_depend_on_the_uploaded_file(profile, size):
    logo = layout.fit_logo(Image.new("RGBA", size, (255, 0, 0, 255)), profile)
    top, bottom = layout.zone_pixels(profile, "logo")
    assert logo.height <= bottom - top
    assert (
        logo.height == layout.LOGO_HEIGHT[profile]
        or logo.width == layout.LOGO_MAX_WIDTH[profile]
    )


def test_transparent_margins_do_not_shrink_the_logo():
    padded = Image.new("RGBA", (1000, 1000), (0, 0, 0, 0))
    padded.paste((255, 0, 0, 255), (400, 400, 600, 600))
    assert layout.fit_logo(padded, "square").size == (224, 224)


@pytest.mark.parametrize("profile", PROFILES)
def test_blocks_stay_inside_their_zones(profile):
    """Seules les zones prévues contiennent des pixels, même avec un long titre."""
    image = overlay(profile, title="Formation en management commercial et stratégie " * 4)
    alpha = image.getchannel("A")
    for upper, lower in (("logo", "title"), ("info", "subtitle"), ("subtitle", "wave")):
        gap_top = layout.zone_pixels(profile, upper)[1]
        gap_bottom = layout.zone_pixels(profile, lower)[0]
        assert alpha.crop((0, gap_top, image.width, gap_bottom)).getbbox() is None
    top, bottom = layout.zone_pixels(profile, "subtitle")
    assert alpha.crop((0, top, image.width, bottom)).getbbox() is None


@pytest.mark.parametrize("profile", PROFILES)
def test_one_subtitle_size_for_the_whole_video(profile):
    font, lines = layout.fit_subtitles(profile, SEGMENTS, family="Roboto", wrap=_wrap_balanced)
    top, bottom = layout.zone_pixels(profile, "subtitle")
    limit = layout.REFERENCE_SIZES[profile][0] * layout.TEXT_WIDTH_RATIO[profile]
    for block in lines:
        assert len(block) * layout.line_height(font, 1.18) <= bottom - top
        assert all(font.getlength(line) <= limit for line in block)


@pytest.mark.parametrize("family", ["Roboto", "Open Sans", "Montserrat", "Oswald", "Lato", "Poppins"])
def test_every_offered_font_is_bundled_with_a_real_bold(family):
    regular = layout.load_font(family, "regular", 60)
    bold = layout.load_font(family, "bold", 60)
    assert regular.getlength("Megasoft") != bold.getlength("Megasoft")


def test_solid_background_colour_is_not_altered():
    assert overlay("square", veil=False).getpixel((2, 2))[3] == 0
    assert overlay("square", veil=True).getpixel((2, 2))[3] == 120


@pytest.mark.parametrize("platform", VideoComposer.PLATFORM_FORMATS)
@pytest.mark.parametrize("quality", VideoComposer.QUALITY_MODES)
def test_wave_is_centred_at_every_resolution(platform, quality):
    width, height = _resolve_export_dimensions(
        platform, VideoComposer.PLATFORM_FORMATS[platform], VideoComposer.QUALITY_MODES[quality]
    )
    box = VideoComposer._wave_geometry(width, height, platform)
    assert 2 * box["x"] + box["width"] == width
