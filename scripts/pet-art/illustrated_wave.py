"""Bake a hinged, open-palmed 2D wave from the registered illustrated idle plate.
Run illustrated_plates.py first. Pass --preview /tmp/wave.gif for a composited proof.
"""
import argparse
import json
import math
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parents[2] / 'src/renderer/pet/art/production/illustrated'
W, H = 210, 360
COLS, PER = 6, 26
# Artwork coordinates on the 224 x 336 gentle cutout, before rig registration.
S = np.array([75.6, 171.0]); E = np.array([63., 186.5]); F = np.array([50., 201.]); T = np.array([35., 211.])

def rotate(v, a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, -s], [s, c]]) @ v

def ease(t):
    t = np.clip(t, 0., 1.)
    return t*t*(3-2*t)

def logical(points):
    return np.asarray(points, dtype='f') * 1.875 + [0., 90.]

def limb_mask(plate):
    # Remove the visible skin just below the short black sleeve. Define the mask
    # on source scanlines to retain the skirt behind the illustrated fingertips.
    x, y = np.meshgrid(np.arange(420), np.arange(720))
    u, v = x / 1.875, (y - 90.) / 1.875
    right = np.interp(v,[165,168,171,174,177,185,192,199,201,204,207,210,214,216],
                       [72,73,80,83,81,74,69,62,61,57,55,54,49,46])
    left = np.interp(v,[165,169,176,185,195,202,208,211,216],[71,69,64,56,48,38,30,29,34])
    return ((v >= (168.2 + (u-71)*.50)) & (v <= 215) & (u>=left) & (u<right))

def center(s, lift, beat):
    upper = np.deg2rad(66 * lift)
    lower = np.deg2rad((142 + 24*beat) * lift)
    palm = np.deg2rad((152 + 40*beat) * lift)
    if s < 1: return S + rotate((E-S)*s, upper)
    elbow = S + rotate(E-S, upper)
    if s < 2: return elbow + rotate((F-E)*(s-1), lower)
    return elbow + rotate(F-E, lower) + rotate((T-F)*(s-2), palm)

def strip(s, lift, beat):
    mid = center(s,lift,beat)
    tangent = center(s+.12,lift,beat) - center(s-.12,lift,beat)
    normal = np.array([-tangent[1],tangent[0]])/np.linalg.norm(tangent)
    # Keep the first section exactly registered to the sleeve even when raised.
    rest = E-S; rest = np.array([-rest[1],rest[0]])/np.linalg.norm(rest)
    normal = (1-ease(s/.60))*rest + ease(s/.60)*normal
    return logical([mid-12*normal,mid+12*normal]).astype('f')

def warp_tri(layer, out, a, b):
    x,y,w,h = cv2.boundingRect(b)
    if min(x,y)<0 or x+w>420 or y+h>720: raise ValueError('arm left artboard')
    affine = cv2.getAffineTransform(a, b - np.float32([x,y]))
    block = cv2.warpAffine(layer, affine, (w,h), flags=cv2.INTER_LINEAR)
    m=np.zeros((h,w),'uint8');cv2.fillConvexPoly(m,np.int32(np.rint((b-[x,y])*16)),255,shift=4)
    part=out[y:y+h,x:x+w];live=(m>0)&(block[:,:,3]>0);part[live]=block[live]

def run(preview):
    im=Image.open(OUT/'idle.png').convert('RGBA');assert im.size==(420,720)
    full=np.array(im); mask=limb_mask(full); body=full.copy();body[mask]=0
    arm=full.copy();arm[~mask]=0;arm=np.array(Image.fromarray(arm).convert('RGBa'))
    spans=np.r_[-.55,0,.32,.65,.85,1,1.15,1.5,1.82,2,2.18,2.6,3,3.55]
    src=np.stack([strip(s,0,0) for s in spans]);frames=[]
    for i in range(52):
        lift=ease(i/11)*ease((51-i)/12);beat=math.sin((i-11)*2*math.pi/14)
        if i in (0,51): pose=im
        else:
            dst=np.stack([strip(s,lift,beat) for s in spans]);overlay=np.zeros_like(arm)
            for n in range(len(spans)-1):
                for indices in ([0,1,2],[1,2,3]):
                    warp_tri(arm,overlay,src[n:n+2].reshape(4,2)[indices],dst[n:n+2].reshape(4,2)[indices])
            pose=Image.alpha_composite(Image.fromarray(body),Image.fromarray(overlay,'RGBa').convert('RGBA'))
        frames.append(pose.resize((W,H),Image.Resampling.LANCZOS))
    for sheet in range(2):
        atlas=Image.new('RGBA',(COLS*W,math.ceil(PER/COLS)*H))
        for j,f in enumerate(frames[sheet*PER:(sheet+1)*PER]):atlas.paste(f,((j%COLS)*W,(j//COLS)*H))
        atlas.save(OUT/f'greeting-{sheet}.webp',lossless=True,method=5)
    (OUT/'greeting.json').write_text(json.dumps(dict(fps=20,frames=52,durationMs=2600,columns=COLS,framesPerSheet=PER,cellWidth=W,cellHeight=H,eyeMatrices=[[1,0,0,1,0,0] for _ in frames]),separators=(',',':'))+'\n')
    decoded=[]
    for n in range(52):
        j=n%PER;x=j%COLS*W;y=j//COLS*H
        with Image.open(OUT/f'greeting-{n//PER}.webp') as atlas:decoded.append(np.array(atlas.crop((x,y,x+W,y+H)).convert('RGBa')))
    delta=np.any(np.stack(decoded)!=decoded[0],axis=(0,3));yy,xx=np.nonzero(delta);print('changed bounds:',(xx.min(), yy.min(), xx.max(), yy.max()),'pixels:',delta.sum())
    assert np.array_equal(decoded[0],decoded[-1]);assert xx.max()<95 and yy.min()>144 and yy.max()<255
    if preview:
        iris=Image.open(OUT/'eyes.png').convert('RGBA');proof=[]
        for f in frames:
            bg=Image.new('RGB',(W,H),'#555662');f=Image.alpha_composite(f,iris.resize((W,H),Image.Resampling.LANCZOS));bg.paste(f,mask=f.getchannel('A'));proof.append(bg)
        proof[0].save(preview,save_all=True,append_images=proof[1:],duration=50,loop=0,disposal=2)
        board=Image.new('RGB',(W*5,H));
        for j,idx in enumerate([0,8,14,22,32]):board.paste(proof[idx],(j*W,0))
        board.save(Path(preview).with_suffix('.png'))

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--preview');run(parser.parse_args().preview)
