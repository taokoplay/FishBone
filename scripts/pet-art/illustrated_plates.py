"""Build the standing plates from the registered illustrated ambient cutout.

All drawing coordinates below are on the approved 224 × 336 source. The renderer
uses these at 1.875×, bottom aligned in its 420 × 720 character coordinate space.
"""
from pathlib import Path
import cv2
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT / 'design/desktop-pet-2d/ambient/gentle-cutout.png'
OUT = ROOT / 'desktop-client/src/renderer/pet/art/production/illustrated'
W, H = 420, 720
S, Y0 = 1.875, 90
YY, XX = np.indices((H, W), 'float32')
X, Y = XX / S, (YY - Y0) / S


def xy(points):
    return [(round(x*S),round(Y0+y*S)) for x,y in points]


def poly(points):
    mask = np.zeros((H,W),np.uint8)
    cv2.fillPoly(mask,[np.int32(xy(points))],255,lineType=cv2.LINE_AA)
    return mask


def layer(image, alpha):
    result=image.copy();result.putalpha(Image.fromarray(alpha));return result


def mix(a,b,mask):
    return Image.composite(b,a,Image.fromarray(mask))


def eye_layers(source):
    rgb=np.asarray(source.convert('RGB'))
    # These patches stop short of bangs, cheek outline and face-contour line.
    patches=[[(73,103),(78,99.3),(86,98),(92,99.3),(95.8,102.8),(96,115.2),(92,118),(81,118),(75,114.5),(73,110)],
             [(113,101.5),(117.5,98.3),(126,97.6),(133,99.7),(137,103),(135.8,111.8),(130.5,117),(117,117.8),(113,114)]]
    apertures=[[(77.3,105.8),(80.8,103.1),(85.6,101.9),(90.5,102),(93.3,103.8),(94.2,107),(94.1,112.2),(92.5,115),(89,116.8),(84,116),(79.4,113.7),(77.5,111)],
               [(115.8,104.1),(118.8,102.4),(123,101.6),(127,101.4),(131,102.5),(133.4,104.8),(133.6,109.5),(131.5,113.4),(127,115.8),(120.8,116.2),(117.5,115),(115.8,112.8)]]
    patch=np.maximum(*map(poly,patches)); aperture=np.maximum(*map(poly,apertures))
    skin=Image.fromarray(cv2.inpaint(rgb,patch,6,cv2.INPAINT_NS)).convert('RGBA')
    socket=mix(source,Image.new('RGBA',source.size,(248,237,232,255)), aperture)
    # Give the irises just the area that was actually painted. The open lid
    # restores lashes and clips the displaced iris naturally at the socket rim.
    eyes=layer(source,aperture)
    open_layer=layer(source,np.minimum(patch,255-aperture))
    # Lid artwork uses retouched facial skin and the same lash color as the key.
    closed=layer(skin,patch); d=ImageDraw.Draw(closed)
    for line in [[(75.5,106),(78.5,108.2),(81.6,110.1),(86.4,111.3),(90.8,111),(94,109.5)],[(115.6,109.4),(119.6,110.8),(123.3,111),(127.4,110),(131.3,108.1),(134.6,105.7)]]:
        d.line(xy(line),fill=(67,47,49,255),width=3,joint='curve')
    top=(Y<108.3).astype('uint8')*255;half=layer(skin,np.minimum(patch,top));d=ImageDraw.Draw(half)
    for line in [[(75.4,105.4),(79,106.2),(86,107.3),(91,107.5),(94.2,107)],[(115.3,107.1),(120,107.4),(126,106.7),(131,105.9),(134.4,104.4)]]:
        d.line(xy(line),fill=(54,40,45,255),width=4,joint='curve')
    half=Image.alpha_composite(open_layer,half)
    return socket, {'eyes':eyes,'lid-open':open_layer,'lid-half':half,'lid-closed':closed}


def smooth(t):
    t=np.clip(t,0,1);return t*t*(3-2*t)


def pose(base,name):
    dx=np.zeros_like(X);dy=np.zeros_like(Y)
    if name.startswith('step-'):
        left=name=='step-l';w=smooth((Y-221)/93);leg=smooth(((108-X) if left else (X-106))/7)
        dx=(-1 if left else 1)*w*(8*leg-2*(1-leg));dy=-14*w*leg
        # A slight counter-swing through the forearms gives direction to the steps.
        wrist=smooth((Y-162)/44)*(1-smooth((Y-211)/10))*smooth((abs(X-107)-42)/22)
        dy+=np.sign(X-107)*(1 if left else -1)*3.2*wrist
    if name=='reach':
        wrist=smooth((Y-156)/51)*(1-smooth((Y-213)/17))*smooth((abs(X-107)-32)/24)
        dx+=np.sign(X-107)*11*wrist;dy-=17*wrist
    if name=='nod':
        dy+=(2/S)*(1-smooth((Y-133)/26))*smooth((Y+2)/26)
        dy-=2.0*smooth((92-Y)/65);dx+=np.sign(108-X)*.9*smooth((86-Y)/62)
    if name.startswith('dizzy'):
        side=1 if name=='dizzy-enter' else -1
        hair=smooth((abs(X-107)-30)/35)*smooth((Y-98)/47)*(1-smooth((Y-177)/37))
        dx+=side*hair*9;dy-=hair*8
        waist=smooth((Y-128)/53)*(1-smooth((Y-222)/75));dx+=side*6*waist
        sleeve=smooth((abs(X-107)-33)/27)*smooth((Y-148)/34)*(1-smooth((Y-210)/27));dy-=sleeve*(9 if side==1 else 16)
    raw=np.asarray(base.convert('RGBa'))
    remapped=cv2.remap(raw,XX-dx*S,YY-dy*S,cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT)
    return Image.fromarray(remapped,'RGBa').convert('RGBA')


def build():
    OUT.mkdir(parents=True,exist_ok=True)
    source=Image.new('RGBA',(W,H));source.paste(Image.open(SOURCE).convert('RGBA').resize((W,630),Image.Resampling.LANCZOS),(0,Y0))
    base,extras=eye_layers(source)
    for name,image in {'idle':base,**extras}.items(): image.save(OUT/(name+'.png'),optimize=True)
    for name in ('step-l','step-r','nod','reach','dizzy-enter','dizzy-hold'):pose(base,name).save(OUT/(name+'.png'),optimize=True)

if __name__=='__main__':build()
