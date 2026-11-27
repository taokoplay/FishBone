#!/usr/bin/env python3
"""把品牌像素 SVG 渲染成 PNG（保持像素硬边，与浏览器 crispEdges 一致）。

源：src/renderer/public/branding/fishbone.svg（20×20 网格）
    src/renderer/public/branding/fishbone-small.svg（16×16 网格）
出：src/renderer/public/branding/app-icon.png（1024）
    src/renderer/public/branding/app-icon-small.png（32）

SVG 结构固定为「一整块底色 rect + 一堆 1×1 像素方块 path」，
所以直接按网格解析再按 crispEdges 规则（边界取 round）放大，
得到的像素边界与 Chromium 渲染 SVG 的结果一致。
"""
from pathlib import Path
import re
import sys

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BRANDING = ROOT / 'src/renderer/public/branding'

RECT_RE = re.compile(r'<rect[^>]*fill="(#[0-9A-Fa-f]{3,8})"[^>]*/?>')
PATH_RE = re.compile(r'<path[^>]*fill="(#[0-9A-Fa-f]{3,8})"[^>]*d="([^"]*)"[^>]*/?>')
CELL_RE = re.compile(r'M\s*(-?\d+)\s+(-?\d+)\s*h1\s*v1\s*h-1\s*z')


def hex_rgb(value):
    value = value.lstrip('#')
    if len(value) == 3:
        value = ''.join(ch * 2 for ch in value)
    return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4))


def parse_grid(svg_text):
    """返回 (bg, mark, cells, grid_w, grid_h)。"""
    rect = RECT_RE.search(svg_text)
    if not rect:
        raise SystemExit('SVG 里找不到底色 rect')
    bg = hex_rgb(rect.group(1))
    path = PATH_RE.search(svg_text)
    if not path:
        raise SystemExit('SVG 里找不到像素 path')
    mark = hex_rgb(path.group(1))
    cells = [(int(x), int(y)) for x, y in CELL_RE.findall(path.group(2))]
    if not cells:
        raise SystemExit('SVG 里没有解析到像素方块')
    width = max(x for x, _ in cells) + 1
    height = max(y for _, y in cells) + 1
    view = re.search(r'viewBox="0 0 (\d+) (\d+)"', svg_text)
    if view:
        width, height = int(view.group(1)), int(view.group(2))
    return bg, mark, cells, width, height


def render(svg_text, size):
    bg, mark, cells, gw, gh = parse_grid(svg_text)
    grid = [[bg] * gw for _ in range(gh)]
    for x, y in cells:
        grid[y][x] = mark

    # crispEdges：每个格子边界落在 round(i * size / grid) 上
    def edges(n):
        return [round(i * size / n) for i in range(n + 1)]

    xs, ys = edges(gw), edges(gh)
    img = Image.new('RGB', (size, size))
    px = img.load()
    for row in range(gh):
        y0, y1 = ys[row], ys[row + 1]
        for col in range(gw):
            x0, x1 = xs[col], xs[col + 1]
            color = grid[row][col]
            for y in range(y0, y1):
                for x in range(x0, x1):
                    px[x, y] = color
    return img


def main():
    jobs = [
        ('fishbone.svg', 'app-icon.png', 1024),
        ('fishbone-small.svg', 'app-icon-small.png', 32),
    ]
    check = '--check' in sys.argv
    for src, out, size in jobs:
        svg_text = (BRANDING / src).read_text(encoding='utf-8')
        img = render(svg_text, size)
        target = BRANDING / out
        if check:
            current = Image.open(target).convert('RGB')
            same = list(current.getdata()) == list(img.getdata())
            print(f'[check] {out} {"一致" if same else "不一致"}')
            if not same:
                sys.exit(1)
            continue
        img.save(target)
        print(f'[render] {src} → {out} ({size}×{size})')


if __name__ == '__main__':
    main()
