"""Split the approved H3 idle frame into registered standing and gaze plates."""
from argparse import ArgumentParser
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT / 'design/desktop-pet-2d/motion-remake/npc-idle-03/idle-h3.webp'
OUTPUT = ROOT / 'desktop-client/src/renderer/pet/art/production/illustrated'
WIDTH, HEIGHT = 420, 720

# Coordinates are on the approved frame itself. The socket is inside the lash line.
SOCKETS = [
    [(153, 284), (157, 279), (163, 276), (172, 275), (178, 278), (182, 284),
     (183, 291), (180, 297), (173, 300), (165, 299), (156, 294), (153, 289)],
    [(221, 281), (226, 276), (234, 273), (242, 275), (248, 278), (251, 283),
     (248, 290), (242, 296), (234, 299), (227, 297), (222, 291)],
]
EYE_PATCHES = [
    [(146, 282), (150, 276), (156, 271), (164, 268), (174, 268), (181, 271),
     (188, 278), (188, 290), (184, 300), (174, 304), (163, 303), (153, 298), (148, 291)],
    [(218, 278), (222, 272), (229, 267), (241, 265), (250, 270), (256, 276),
     (257, 284), (252, 292), (245, 300), (233, 303), (225, 300), (219, 293)],
]
HALF_LASHES = [
    [(149, 285), (155, 287), (163, 288), (173, 287), (184, 284)],
    [(219, 282), (228, 285), (237, 286), (247, 284), (255, 280)],
]
CLOSED_LASHES = [
    [(149, 284), (155, 288), (163, 291), (174, 291), (184, 287)],
    [(219, 283), (226, 287), (235, 290), (245, 288), (255, 282)],
]


def mask(polygons, *, antialias=False):
    result = np.zeros((HEIGHT, WIDTH), dtype=np.uint8)
    cv2.fillPoly(result, [np.array(points, dtype=np.int32) for points in polygons],
                 255, lineType=cv2.LINE_AA if antialias else cv2.LINE_8)
    return result


def overlay(rgb, alpha):
    return Image.fromarray(np.dstack((np.where(alpha[..., None] != 0, rgb, 0), alpha)))


def lashes(rgb, paths):
    result = rgb.copy()
    for points in paths:
        cv2.polylines(result, [np.array(points, dtype=np.int32)], False, (62, 44, 48),
                      thickness=3, lineType=cv2.LINE_AA)
    return result


def build(output):
    with Image.open(SOURCE) as animation:
        original = np.asarray(animation.convert('RGBA'))
    assert original.shape == (HEIGHT, WIDTH, 4)
    rgb = original[..., :3].copy()
    aperture = mask(SOCKETS)
    patch = mask(EYE_PATCHES, antialias=True)
    assert np.all(original[patch != 0, 3] == 255), 'Lids must be inside the opaque face'
    eye_ring = cv2.dilate(aperture, np.ones((7, 11), np.uint8)) - aperture
    cleaned_skin = cv2.inpaint(rgb, patch, 5, cv2.INPAINT_TELEA)

    standing = original.copy()
    standing[aperture != 0, :3] = (248, 237, 232)
    open_lid = overlay(rgb, eye_ring)
    half_cover = mask([[(140,260), (192,260), (192,284), (164,288), (140,284)],
                       [(213,260), (263,260), (263,279), (238,286), (213,282)]], antialias=True)
    half_lid = Image.alpha_composite(open_lid, overlay(lashes(cleaned_skin, HALF_LASHES), np.minimum(patch, half_cover)))
    plates = {
        'h3-standing': Image.fromarray(standing),
        'h3-standing-eyes': overlay(rgb, aperture),
        'h3-standing-open': open_lid,
        'h3-standing-half': half_lid,
        'h3-standing-closed': overlay(lashes(cleaned_skin, CLOSED_LASHES), patch),
    }
    reconstructed = Image.alpha_composite(Image.alpha_composite(plates['h3-standing'], plates['h3-standing-eyes']), open_lid)
    assert np.array_equal(np.asarray(reconstructed), original), 'Neutral composite must exactly recover the H3 frame'
    output.mkdir(parents=True, exist_ok=True)
    for name, image in plates.items():
        image.save(output / f'{name}.png', optimize=True)


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    build(parser.parse_args().output)
