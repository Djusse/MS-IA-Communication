"""Planche de contrôle : chaque plateforme dans chaque qualité, côte à côte.

Les vignettes d'une même ligne doivent être superposables : seule la netteté
change avec la qualité.

Usage :
    cd Backend && python scripts/validate_multi_format_layout.py [dossier_de_sortie]
"""

from __future__ import annotations

import sys
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_ROOT))

from PIL import Image  # noqa: E402

from app.core.branding_defaults import (  # noqa: E402
    BACKGROUND_ASSETS_DIR,
    BRANDING_ASSETS_DIR,
    DEFAULT_BRANDING,
)
from app.services import video_layout as layout  # noqa: E402
from app.services.video_composer import (  # noqa: E402
    VideoComposer,
    _resolve_export_dimensions,
    _wrap_balanced,
)

THUMBNAIL_HEIGHT = 480


def main() -> None:
    output = Path(sys.argv[1] if len(sys.argv) > 1 else BACKEND_ROOT / "media" / "layout")
    output.mkdir(parents=True, exist_ok=True)
    background = Image.open(Path(BACKGROUND_ASSETS_DIR) / "fond1.jpeg")
    logo = Image.open(Path(BRANDING_ASSETS_DIR) / "logo_pour_fond_noir.png")

    for platform, config in VideoComposer.PLATFORM_FORMATS.items():
        profile = layout.layout_profile(config["width"], config["height"])
        reference = layout.render_preview(
            profile,
            background=background,
            title="Formation en management commercial et stratégie",
            branding=DEFAULT_BRANDING,
            logo=logo,
            subtitle="Megasoft accompagne les entreprises",
            wrap=_wrap_balanced,
            veil=True,
        )
        thumbnails = []
        for name, quality in VideoComposer.QUALITY_MODES.items():
            size = _resolve_export_dimensions(platform, config, quality)
            print(f"{platform:9} {name:7} {size[0]}×{size[1]}")
            exported = reference.resize(size, Image.LANCZOS)
            width = round(size[0] * THUMBNAIL_HEIGHT / size[1])
            thumbnails.append(exported.resize((width, THUMBNAIL_HEIGHT), Image.LANCZOS))
        sheet = Image.new("RGB", (sum(t.width + 8 for t in thumbnails), THUMBNAIL_HEIGHT))
        x = 0
        for thumbnail in thumbnails:
            sheet.paste(thumbnail, (x, 0))
            x += thumbnail.width + 8
        sheet.save(output / f"{platform}.jpg", quality=90)
    print(f"Planches enregistrées dans {output}")


if __name__ == "__main__":
    main()
