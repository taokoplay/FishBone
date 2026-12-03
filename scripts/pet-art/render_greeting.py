"""Bake the original GreetingWave clip in the desktop plate registration."""
import hashlib
import json
import sys
from pathlib import Path

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view

sys.path.insert(0, str(Path(__file__).resolve().parent))
from registered_scene import armature, camera, scene, source, stage, render

fps, count = 20, 52
clip = bpy.data.actions.get('GreetingWave')
assert clip, 'GreetingWave action missing'
armature.animation_data.action = clip
first, last = clip.frame_range
assert abs((last-first)/scene.render.fps-2.6)<.001
scene.cycles.samples = 16
scene.render.use_persistent_data = True
# Locate real aperture vertices by material. Use their evaluated placement to align
# the original eye/lid overlays to the moving head in the same 420x720 space.
eyes = {mat for mat in bpy.data.materials if mat.name.startswith('EyeSurface.')}
assert len(eyes) == 2
landmarks=[]
for obj in scene.objects:
    if obj.type != 'MESH':
        continue
    for slot in obj.material_slots:
        if slot.material not in eyes:
            continue
        verts=sorted({v for face in obj.data.polygons if face.material_index == slot.slot_index for v in face.vertices})
        landmarks.append((obj, verts[::max(1,len(verts)//120)]))
assert len(landmarks) == 2
for material in eyes:
    shader = next(node for node in material.node_tree.nodes if node.type == 'BSDF_PRINCIPLED')
    base = shader.inputs['Base Color']
    for link in list(base.links):
        material.node_tree.links.remove(link)
    base.default_value = (.79, .82, .84, 1)


def eye_pixels():
    pixels=[]
    deps=bpy.context.evaluated_depsgraph_get()
    for obj, indices in landmarks:
        evaluated = obj.evaluated_get(deps)
        for i in indices:
            point = evaluated.matrix_world @ evaluated.data.vertices[i].co
            x,y,_ = world_to_camera_view(scene,camera,point)
            pixels.append((420*x,720*(1-y)))
    return np.array(pixels)


matrices=[]
errors=[]
for index in range(count):
    time=first+(last-first)*index/count
    scene.frame_set(int(time),subframe=time-int(time))
    points=eye_pixels()
    if index==0:
        reference=np.column_stack((points,np.ones(len(points))))
    affine=np.linalg.lstsq(reference,points,rcond=None)[0]
    errors.append(float(np.max(np.linalg.norm(reference@affine-points,axis=1))))
    matrices.append(affine.reshape(-1).round(8).tolist())
    render(f'greeting-{index:02}')
metadata={'fps':fps,'frames':count,'durationMs':2600,'columns':8,'framesPerSheet':26,
          'cellWidth':210,'cellHeight':360,'eyeMatrices':matrices}
(stage/'greeting.json').write_text(json.dumps(metadata,separators=(',',':'))+'\n')
print('Maximum projected eye approximation error in source pixels:',max(errors),flush=True)
assert max(errors)<1.2
