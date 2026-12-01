#!/usr/bin/env python3
"""从品牌 PNG 生成保留像素硬边的桌面打包图标。"""
from pathlib import Path
import subprocess
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / 'build'
BRANDING = ROOT / 'src/renderer/public/branding'


def render(size, master, small):
    source = small if size <= 32 else master
    pad = round(size * 0.06) if size > 32 else 0
    inner = size - 2 * pad
    art = source.resize((inner, inner), Image.Resampling.NEAREST).convert('RGBA')
    mask = Image.new('L', (inner * 4, inner * 4))
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, mask.width - 1, mask.height - 1),
                                           radius=round(mask.width * 0.22), fill=255)
    art.putalpha(mask.resize(art.size, Image.Resampling.LANCZOS))
    canvas = Image.new('RGBA', (size, size))
    canvas.paste(art, (pad, pad))
    return canvas


def main():
    iconset = BUILD / 'icon.iconset'
    iconset.mkdir(parents=True, exist_ok=True)
    with Image.open(BRANDING / 'app-icon.png') as master, Image.open(BRANDING / 'app-icon-small.png') as small:
        render(1024, master, small).save(BUILD / 'icon.png')
        # 运行时 Dock/窗口图标：主稿是满幅方形，直接用会在 Dock 里显示成方角，
        # 这里导出裁好圆角与留白的那一版给 main.ts 用
        render(1024, master, small).save(BRANDING / 'app-icon-dock.png')
        for size in (16, 32, 64, 128, 256, 512):
            for scale in (1, 2):
                suffix = '@2x' if scale == 2 else ''
                render(size * scale, master, small).save(iconset / f'icon_{size}x{size}{suffix}.png')
        frames = [render(n, master, small) for n in (16, 24, 32, 48, 64, 128, 256)]
        frames[-1].save(BUILD / 'icon.ico', sizes=[im.size for im in frames], append_images=frames[:-1])
    subprocess.run(['iconutil', '-c', 'icns', str(iconset), '-o', str(BUILD / 'icon.icns')], check=True)


if __name__ == '__main__':
    main()
