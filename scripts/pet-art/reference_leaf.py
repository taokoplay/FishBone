from functools import lru_cache
from pathlib import Path
import math
import cv2
import numpy as np
from PIL import Image, ImageDraw

@lru_cache(maxsize=1)
def reference_leaf():
    source = Path(__file__).resolve().parents[3] / 'design/desktop-pet-2d/jimeng-reference/FishBone-reading-user-ref.jpg'
    # Trace both visible rims and the shaded verso in the supplied reading drawing.
    patch = Image.open(source).convert('RGB').crop((395,686,565,856)).resize((510,510),Image.Resampling.BICUBIC)
    outline = [(39,84),(56,87),(90,101),(133,135),(178,170),(216,207),(243,231),(235,196),(220,150),(200,105),(184,72),(166,50),(183,47),(214,58),(253,78),(291,102),(329,134),(364,169),(398,209),(430,252),(457,298),(420,328),(373,365),(332,408),(298,451),(276,456),(261,449),(244,405),(222,363),(195,320),(173,282),(162,254),(137,208),(106,162),(72,119)]
    alpha=Image.new('L',patch.size);ImageDraw.Draw(alpha).polygon(outline,fill=255);patch.putalpha(alpha)
    return np.asarray(patch.convert('RGBa'))

def sheet_layer(t):
    if not 0 < t < 1: return Image.new('RGBA',(832,1248))
    # Rotate about a fixed gutter using the reference as the half-turn exposure.
    # At either endpoint, project the broad page down into the existing page stack.
    angle=math.pi*t; rise=math.sin(angle); side=math.cos(angle)
    k=.248; anchor=np.array([345.5,583.0]);root=np.array([282.,452.]);
    lateral=side*(.31 if side>0 else .255)
    matrix=np.array([[k*rise,-lateral],[0,k*(.21+.79*rise)]])
    affine=np.column_stack((matrix,anchor-matrix@root))
    paper=cv2.warpAffine(reference_leaf(),affine,(832,1248),flags=cv2.INTER_LINEAR)
    # The visible stack in front of the hinge always occludes the foot of the leaf.
    rim=[(106,267),(118,265),(132,268),(148,273),(162,280),(172.75,291.5),(182,283),(198,276),(214,272),(230,269),(238,269),(246,274),(246,355),(106,355)]
    cv2.fillPoly(paper,[np.rint(np.asarray(rim)*2).astype('int32')],(0,0,0,0));return Image.fromarray(paper,'RGBa').convert('RGBA')
