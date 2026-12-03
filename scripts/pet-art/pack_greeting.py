"""Pack registered body-only greeting frames into two 8-column WebP sheets.

python3 pack_greeting.py STAGING_DIRECTORY ASSET_DIRECTORY
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

stage, assets = map(Path,sys.argv[1:3])
metadata = json.loads((stage/'greeting.json').read_text())
width, height = metadata['cellWidth'], metadata['cellHeight']
columns, per_sheet = metadata['columns'], metadata['framesPerSheet']
rows = (per_sheet + columns - 1) // columns
assets.mkdir(exist_ok=True,parents=True)
sheets=[]
for frame in range(metadata['frames']):
    if frame % per_sheet == 0:
        sheets.append(Image.new('RGBA',(columns*width,rows*height)))
    body=Image.open(stage/f'greeting-{frame:02}.png').convert('RGBA')
    assert body.size==(420,720)
    cell=body.resize((width,height),Image.Resampling.LANCZOS)
    # Fold production-extant palms at rest toward the approved rig as the arm lifts.
    # The same camera and neutral eye surface align both sources. Alpha blending at
    # the port of entry and exit avoids a single-frame jump in the hanging hand.
    blend=min(1.,frame/3.,(metadata['frames']-1-frame)/3.)
    if blend<1:
        rest=Image.open(assets/'idle.png').convert('RGBA').resize((width,height),Image.Resampling.LANCZOS)
        cell=Image.blend(rest.convert('RGBa'),cell.convert('RGBa'),blend).convert('RGBA')
    pixels=np.array(cell)
    pixels[pixels[:,:,3]==0,:3]=0
    index=frame%per_sheet
    sheets[-1].paste(Image.fromarray(pixels),(index%columns*width,index//columns*height))

for index,sheet in enumerate(sheets):
    target = assets/f'greeting-{index}.webp'
    sheet.save(target,'WEBP',quality=92,method=6,alpha_quality=100,exact=True)
    with Image.open(target) as decoded:
        assert decoded.size==sheet.size and decoded.mode=='RGBA'
        assert np.array_equal(np.asarray(decoded.getchannel('A')),np.asarray(sheet.getchannel('A')))
        print(f'{target.name}: {target.stat().st_size:,} bytes, {decoded.width}x{decoded.height}, lossless alpha')
(assets/'greeting.json').write_text(json.dumps(metadata,separators=(',',':'))+'\n')
