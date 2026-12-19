"""Regenerate responsive WebP derivatives with Pillow. Never alters source PNGs."""
from pathlib import Path
from PIL import Image, ImageChops

ASSETS = Path(__file__).resolve().parents[1] / 'assets'
PLANS = [
    ('image-fb4ce7b75f121a27', 'fffjc-hero', 1781, 89),
    ('image-fb4ce7b75f121a27', 'fffjc-hero', 1240, 89),
    ('fffjc-connect-approved', 'fffjc-connect', 128, None),
    ('fffjc-connect-approved', 'fffjc-connect', 256, None),
]
for source, stem, width, quality in PLANS:
    original = ASSETS / f'{source}.png'
    target = ASSETS / f'{stem}-{width}.webp'
    with Image.open(original) as image:
        size = width, round(image.height * width / image.width)
        rendered = image.copy() if image.size == size else image.resize(size, Image.Resampling.LANCZOS)
        options = {'lossless': True, 'exact': True} if quality is None else {'quality': quality}
        rendered.save(target, 'WEBP', method=6, **options)
        with Image.open(target) as result:
            assert result.format == 'WEBP' and result.size == size
            assert target.stat().st_size < original.stat().st_size
            if quality is None:
                channels = zip(rendered.convert('RGBA').split(), result.convert('RGBA').split())
                assert all(not ImageChops.difference(a, b).getbbox() for a, b in channels)
        print(f'{target.name}: {size[0]}x{size[1]}, {target.stat().st_size:,} bytes')
