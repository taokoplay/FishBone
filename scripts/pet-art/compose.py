"""Create the registered desktop-pet plates from render.py's stage directory.

Usage: python3 compose.py /path/to/stage src/renderer/pet/art/production
Requires Pillow, scipy, OpenCV and numpy.
"""

import sys
from pathlib import Path
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

stage, assets = map(Path, sys.argv[1:3])
assets.mkdir(parents=True, exist_ok=True)
width, height = 420, 720


def load(name):
    return Image.open(stage / (name + ".png")).convert("RGBA")


def save(image, name):
    pixels = np.array(image.convert("RGBA"))
    pixels[pixels[:, :, 3] == 0, :3] = 0
    Image.fromarray(pixels).save(
        assets / (name + ".png"), optimize=True, compress_level=9
    )


def layer(rgb, alpha):
    return Image.fromarray(np.dstack((rgb, np.uint8(np.clip(alpha, 0, 255)))))


idle = load("idle")
beauty = load("beauty")
body = np.asarray(idle)
mask = np.array(load("eye-mask"))[:, :, 0]
# PNG output dithering can turn black IDs into 1 even in transparent pixels.
mask[mask <= 2] = 0
# Identify real iris by contrast against the same-lit blank sclera, with anti-aliased boundary.
# Backing is opaque inside each new eye aperture and naturally contains the contact shadow.
raw = np.array(beauty)
blank = body[:, :, :3].astype(float)
contrast = (blank - raw[:, :, :3]).mean(2)
maskcore = (mask > 185).astype("uint8")
core = (contrast > 32) & (maskcore > 0)
alpha = np.zeros_like(mask)
for x0, x1 in [(130, 196), (210, 273)]:
    local = core[:, x0:x1].astype("uint8")
    contours, _ = cv2.findContours(local, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    contour = max(contours, key=cv2.contourArea)
    piece = np.zeros_like(local)
    cv2.drawContours(piece, [contour], 0, 255, -1, lineType=cv2.LINE_AA)
    alpha[:, x0:x1] = piece
# Isolate highlights enclosed by the contour and leave eyelashes anchored in the backing.
alpha = np.minimum(alpha, mask)
save(layer(raw[:, :, :3], alpha), "eyes")
# Movable iris is clipped by a 7-source-pixel ring outside the aperture. The ring also
# restores beauty pixels along the lash contact. All three eyelids are same-size layers.
outer = cv2.dilate(mask, np.ones((15, 15), "uint8"))
edge = np.maximum(0, outer.astype(float) - mask.astype(float))
open_lid = layer(body[:, :, :3], edge)
save(open_lid, "lid-open")
# Derive the upper arch from the actual open-eye contour. A closing lid travels down
# toward a quiet crescent and inherits skin samples next to its eye. Draw at 4× internally.
for label, progress in [("lid-half", 0.50), ("lid-closed", 1.0)]:
    overlays = []
    for x0, x1, flip in [(138, 194, -1), (214, 273, 1)]:
        cols = np.where(maskcore[:, x0:x1].any(0))[0] + x0
        x = np.arange(cols.min() - 3, cols.max() + 4)
        top = np.array([np.where(maskcore[:, k] > 0)[0].min() for k in cols])
        bottom = np.array([np.where(maskcore[:, k] > 0)[0].max() for k in cols])
        scale = 4
        c = (cols.min() + cols.max()) / 2
        half = (cols.max() - cols.min()) / 2
        radius = np.maximum(0, 1 - ((x - c) / (half + 3)) ** 2) ** 0.57
        outer_y = np.interp(
            x, [cols.min() - 3, cols.max() + 3], [219 + flip * 2, 219 - flip * 2]
        )
        closed = outer_y + radius * 4
        top_at = np.interp(x, cols, top, left=top[0] + 1, right=top[-1] + 1) - 2
        lash_y = top_at * (1 - progress) + closed * progress
        low = np.interp(x, cols, bottom, left=bottom[0], right=bottom[-1]) + 2
        # Start above the visible upper lash so the closed frame contains just one lash line.
        start_y = outer_y - radius * 23
        cover = lash_y + 0.5 if progress < 1 else np.maximum(low, lash_y + 1)
        shape = Image.new("L", (width * scale, height * scale))
        draw = ImageDraw.Draw(shape)
        pts = list(zip(x, start_y)) + list(zip(x[::-1], cover[::-1]))
        draw.polygon([(round(a * scale), round(b * scale)) for a, b in pts], fill=255)
        cover_a = np.asarray(
            shape.resize((width, height), Image.Resampling.LANCZOS).filter(
                ImageFilter.GaussianBlur(0.28)
            )
        )
        from scipy.spatial import cKDTree

        yy, xx = np.mgrid[:height, :width]
        neighborhood = (abs(xx - c) < 36) & (yy > 188) & (yy < 240)
        R, G, B = body[:, :, :3].astype(float).transpose(2, 0, 1)
        nearby = (
            neighborhood
            & (R > 153)
            & (R - G > 7)
            & (G - B > 1)
            & (cv2.dilate(mask, np.ones((9, 9), "uint8")) < 10)
        )
        coords = np.column_stack(np.where(nearby))
        target = np.column_stack(np.where(cover_a > 0))
        distances, indices = cKDTree(coords).query(target, k=24)
        weights = 1 / np.maximum(distances, 1) ** 2
        weights /= weights.sum(1, keepdims=True)
        tone = np.zeros((height, width, 3), "uint8")
        picks = body[coords[:, 0], coords[:, 1], :3]
        tone[target[:, 0], target[:, 1]] = np.round(
            np.einsum("nk,nkc->nc", weights, picks[indices])
        ).astype("uint8")
        patch = layer(tone, cover_a)
        line = Image.new("RGBA", shape.size)
        pen = ImageDraw.Draw(line)
        coords = list(zip(x, lash_y))
        for i, (a, b) in enumerate(coords[:-1]):
            thick = 0.6 + 1.25 * radius[i]
            pen.line(
                [
                    (round(a * scale), round(b * scale)),
                    (round(coords[i + 1][0] * scale), round(coords[i + 1][1] * scale)),
                ],
                fill=(57, 49, 54, 255),
                width=max(1, round(thick * scale)),
            )
        patch.alpha_composite(line.resize((width, height), Image.Resampling.LANCZOS))
        overlays.append(patch)
    out = open_lid.copy()
    [out.alpha_composite(p) for p in overlays]
    save(out, label)

# Bone-driven gestures are rendered directly from the isolated 3D limbs.
for name in ("idle", "wave-1", "wave-2", "dizzy-enter", "dizzy-hold", "reach", "step-l", "step-r"):
    save(load(name), name)
# Settle the chin and cheek fringe while holding the hair ornament anchored. At the
# iris center the backwards transform is exactly -2px. Relay +2 to the eye stack.
Y, X = np.mgrid[:height, :width].astype("float32")
fall = np.clip((Y - 33) / 170, 0, 1) ** 2 * np.clip((305 - Y) / 65, 0, 1)
nod_plate = cv2.remap(
    np.array(load("nod")),
    X,
    Y - 2 * fall,
    cv2.INTER_LINEAR,
    borderMode=cv2.BORDER_CONSTANT,
)
save(Image.fromarray(nod_plate), "nod")
print(
    "eyes:",
    [
        (
            x0 + int(np.where(mask[:, x0:x1] > 128)[1].min()),
            int(np.where(mask[:, x0:x1] > 128)[0].min()),
            x0 + int(np.where(mask[:, x0:x1] > 128)[1].max()),
            int(np.where(mask[:, x0:x1] > 128)[0].max()),
        )
        for x0, x1 in [(130, 196), (210, 273)]
    ],
)
proof = Image.new("RGB", (5 * 126, 420), "#c9c5c1")
for index, (a, b) in enumerate(
    [
        ("idle", "open"),
        ("wave-1", "open"),
        ("wave-2", "open"),
        ("dizzy-enter", "half"),
        ("dizzy-hold", "closed"),
        ("reach", "half"),
        ("nod", "closed"),
        ("step-l", "open"),
        ("step-r", "open"),
    ]
):
    sample = Image.open(assets / (a + ".png")).convert("RGBA")
    sample.alpha_composite(Image.open(assets / "eyes.png"))
    sample.alpha_composite(Image.open(assets / ("lid-" + b + ".png")))
    sample.thumbnail((114, 195), Image.Resampling.LANCZOS)
    proof.paste(sample, (index % 5 * 126 + 6, index // 5 * 208 + 5), sample)
proof.save(stage / "proof.png")
