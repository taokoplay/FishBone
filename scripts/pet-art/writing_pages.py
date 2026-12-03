"""Build the registered 24-exposure knowledge-writing sprite from its FishBone drawing.

Run from the workspace root: python3 desktop-client/scripts/pet-art/writing_pages.py
The control points and matte samples are in the authored 1664 x 2496 source space.
"""
from pathlib import Path
import json
import math
import cv2
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT / 'design/desktop-pet-2d/jimeng-reference/FishBone-writing-key.png'
DEST = ROOT / 'desktop-client/src/renderer/pet/art/production/knowledge-writing'
PROOF = ROOT / '01-research/pet-activity-qa'
SIZE = (196, 294)
RESAMPLE = Image.Resampling.LANCZOS
# Disconnected paper spaces, selected on the actual illustration. Opaque pale paint is never keyed globally.
PAPER = [(2,2),(531,257),(572,988),(1259,883),(1367,1097),
         (314,898),(173,1107),(775,2110),(1270,728)]


def matte(rgb):
    assert rgb.shape == (2496,1664,3)
    neutral = (rgb.min(2) > 222) & (np.ptp(rgb,axis=2) < 16)
    _, comp, stats, _ = cv2.connectedComponentsWithStats(neutral.astype('uint8'))
    labels = {int(comp[y,x]) for x,y in PAPER if neutral[y,x] and stats[comp[y,x],4] > 30}
    bg = np.isin(comp,list(labels)).astype('uint8')
    # Pull back the pale paper rim by one source pixel then supersample the boundary.
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(3,3))
    bg = cv2.dilate(bg,kernel)
    opaque = (1-bg).astype('float32');alpha = cv2.GaussianBlur(opaque,(3,3),.55)
    straight = rgb.astype('float32');edge = (alpha>0)&(alpha<1)
    straight[edge]=np.clip((straight[edge]-(1-alpha[edge,None])*242)/alpha[edge,None],0,255)
    pixels = np.dstack([straight.clip(0,255).astype('uint8'),(alpha*255).round().astype('uint8')]);pixels[alpha==0,:3]=0
    return Image.fromarray(pixels,'RGBA')


def smooth(t):
    t = np.clip(t,0,1); return t*t*(3-2*t)


def sheet_layer(t):
    """One opaque leaf. Its bound edge stays on the gutter and its free edge travels right to left."""
    theta = math.pi * t
    page = Image.new('RGBA', (832, 1248))
    draw = ImageDraw.Draw(page)
    def point(u, depth, angle=theta):
        # Same two hinge points for every angle. The back of the open spread
        # projects higher than the near cover; the tips turn away from the viewer.
        samples = (np.arange(16) + .5) * (u / 16)
        curl = math.sin(angle) * (.65 - 1.05 * samples + .08 * depth * samples)
        span = u * np.cos(angle + curl).mean()
        rise = u * np.sin(angle + curl).mean()
        x = 165 + 7 * depth + (63 if span >= 0 else 56) * span
        y = 270 + 21 * depth - 21 * abs(span)**.75 - 19 * rise
        return (round(x * 2), round(y * 2))
    us = np.linspace(0, 1, 48)
    for angle in (math.pi,0):
        face = [point(u,0,angle) for u in us] + [point(u,1,angle) for u in us[::-1]]
        draw.polygon(face, fill=(246,237,216,255))
        draw.line(face+[face[0]],fill=(145,122,99,255),width=2)
        for d in (.35,.67):
            draw.line([point(u,d,angle) for u in np.linspace(.15,.82,28)],fill=(219,205,180,255),width=1)
    far = [point(u, 0) for u in us]
    near = [point(u, 1) for u in us]
    outline = far + near[::-1]
    # Fill the entire boundary once; adjacent strips previously left slivers as they rounded.
    draw.polygon(outline, fill=(249, 239, 216, 255))
    draw.line(outline + [outline[0]], fill=(123, 102, 85, 255), width=2)
    # A faint printed mark makes the moving face visible against the ivory page block.
    if abs(math.cos(theta)) > .15:
        for depth, end in ((.42, .78), (.57, .65)):
            draw.line([point(u, depth) for u in np.linspace(.22,end,20)], fill=(207,191,165,255),width=1)
    # Occlude the moving sheet below the curved upper rim of the painted stack.
    # Both endpoints are sampled from the key drawing in quarter-size coordinates.
    rim = [(u, np.interp(u, [110,118,132,148,162,172,182,198,214,230,238,246],
                           [266,265,268,273,280,291,283,276,272,269,269,274])) for u in range(106,250)]
    draw.polygon([(2*u, round(2*y)) for u,y in rim] + [(498,700),(212,700)], fill=(0,0,0,0))
    return page


def build():
    rgb=np.asarray(Image.open(SOURCE).convert('RGB')); full=matte(rgb);art=full.resize((832,1248),RESAMPLE)
    yy,xx=np.indices((1248,832),dtype='float32')/2
    neck=smooth((266-yy)/46); crown=smooth((yy+3)/48)
    book=np.exp(-((xx-185)/93)**6-((yy-315)/46)**6)
    eyes=np.exp(-((yy-202)/9)**4)*(np.exp(-((xx-160)/13)**4)+np.exp(-((xx-225)/13)**4))
    tails=smooth((yy-183)/105)*smooth((367-yy)/28)*np.maximum(smooth((119-xx)/29),smooth((xx-260)/28))
    frames=[];N=24
    for i in range(N):
        u=i/(N-1);beat=math.sin(math.pi*u)**2
        nod=math.sin(math.pi*smooth(u/.95))**2
        progress=smooth((u-.08)/.77)
        shift=math.sin(2*math.pi*u)*beat
        # Combine the local displacements in a single source lookup, premultiplied, to prevent doubled contours.
        dx = neck*crown*(-2.0*nod+(yy-224)*.025*nod) + eyes*(3*shift) + tails*(7*shift) + book*(4.8*shift)
        dy = neck*crown*(6.2*nod-(xx-190)*.023*nod) + eyes*2.6*nod + tails*(2.6*beat) - book*(7*beat+(xx-184)*.045*shift)
        frame=art.copy()
        frame.alpha_composite(sheet_layer(progress if progress < 1 else 0))
        remapped=cv2.remap(np.asarray(frame.convert('RGBa')),((xx-dx)*2).astype('f4'),((yy-dy)*2).astype('f4'),cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT)
        frame=Image.fromarray(remapped,'RGBa').convert('RGBA').resize(SIZE,RESAMPLE)
        frames.append(frame)
    atlas=Image.new('RGBA',(SIZE[0]*6,SIZE[1]*4));times=[75]*N
    for i,im in enumerate(frames):atlas.paste(im,(i%6*SIZE[0],i//6*SIZE[1]))
    DEST.mkdir(parents=True,exist_ok=True);PROOF.mkdir(parents=True,exist_ok=True)
    atlas.save(DEST/'pages.webp',lossless=True,method=5);(DEST/'pages.json').write_text(json.dumps(times)+'\n')
    original=np.asarray(frames[0]);assert np.array_equal(original,np.asarray(frames[-1]));decoded=Image.open(DEST/'pages.webp').convert('RGBA')
    for i,im in enumerate(frames):
        roundtrip=decoded.crop((i%6*196,i//6*294,(i%6+1)*196,(i//6+1)*294));assert np.array_equal(np.asarray(roundtrip)[:,:,3],np.asarray(im)[:,:,3]);assert np.array_equal(np.asarray(im)[200:,:,:],original[200:,:,:])
    board=Image.new('RGB',(600,442));layer=ImageDraw.Draw(board)
    for row,bg in enumerate(('#33323e','#e7e4e0')):
        for j,idx in enumerate((0,5,9,13,18,23)):
            f=frames[idx];tile=Image.new('RGB',(100,221),bg);f=f.resize((100,150),RESAMPLE);tile.paste(f,(0,31),f);ImageDraw.Draw(tile).text((8,6),f'F{idx+1:02}',fill='#f1eee8' if row==0 else '#36333d');board.paste(tile,(100*j,221*row))
    board.save(PROOF/'knowledge-writing-matte-poses.jpg',quality=94)
    # Inspect individual high-resolution matte cutouts on dark and light fields.
    full.save(PROOF/'knowledge-writing-cutout.png',optimize=True)
    animated = [im.copy() for im in frames]
    animated[0].save(PROOF/'knowledge-writing-pages.webp', save_all=True, append_images=animated[1:], duration=times, loop=0, lossless=True)
    pixels=full.getchannel('A')
    for point in [(531,257),(572,988),(1259,883),(1367,1097),(314,898),(173,1107),(775,2110)]:assert pixels.getpixel(point)==0,point
    for point in [(640,2300),(924,2367),(850,225),(746,205),(530,321),(1172,259)]:assert pixels.getpixel(point)==255,point
    print('frames',N,'timing',sum(times),'alpha equality verified; exact first/last and stationary legs; atlas bytes',(DEST/'pages.webp').stat().st_size)

if __name__=='__main__':build()
