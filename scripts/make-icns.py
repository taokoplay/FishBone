#!/usr/bin/env python3
"""把 build/icon.png（1024 透明底）转成 macOS icns 与 Windows ico。"""
from pathlib import Path
import subprocess
import shutil
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / 'build'


def rounded(src: Image.Image, radius_ratio: float = 0.22, pad_ratio: float = 0.06) -> Image.Image:
    size = 1024
    inner = int(size * (1 - pad_ratio * 2))
    art = src.resize((inner, inner), Image.LANCZOS)
    mask = Image.new('L', (inner, inner), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, inner, inner), radius=int(inner * radius_ratio), fill=255)
    art.putalpha(mask)
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    canvas.paste(art, ((size - inner) // 2, (size - inner) // 2), art)
    return canvas


def main() -> None:
    png = BUILD / 'icon.png'
    base = rounded(Image.open(png).convert('RGBA'))
    base.save(png)

    iconset = BUILD / 'icon.iconset'
    if iconset.exists():
        shutil.rmtree(iconset)
    iconset.mkdir()
    for size in (16, 32, 64, 128, 256, 512):
        for scale in (1, 2):
            name = f'icon_{size}x{size}{"@2x" if scale == 2 else ""}.png'
            base.resize((size * scale, size * scale), Image.LANCZOS).save(iconset / name)
    subprocess.run(['iconutil', '-c', 'icns', str(iconset), '-o', str(BUILD / 'icon.icns')], check=True)

    base.resize((256, 256), Image.LANCZOS).save(
        BUILD / 'icon.ico',
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print('已生成 build/icon.icns 与 build/icon.ico')


if __name__ == '__main__':
    main()
