"""Render FishBone's desktop-pet plates with Blender 5.x (background Cycles CPU).

blender -b -t 6 --python-exit-code 1 --python render.py -- master.glb STAGING_DIRECTORY
Then run compose.py with standard Python, Pillow, scipy and numpy.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from registered_scene import armature, bones, bpy, render, reset, rotate, scene

# First render the full model with its original eye textures and lighting.
def new_gestures():
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from gesture_poses import apply_gesture
    for pose_name in ('wave-1', 'wave-2', 'dizzy-enter', 'dizzy-hold'):
        reset()
        apply_gesture(armature, pose_name, bpy.context.view_layer.update)
        render(pose_name)
    reset()

render("beauty")
eye_materials = [
    material
    for material in bpy.data.materials
    if material.name.startswith("EyeSurface.")
]
assert len(eye_materials) == 2, [mat.name for mat in bpy.data.materials]
for material in eye_materials:
    tree = material.node_tree
    shader = next(node for node in tree.nodes if node.type == "BSDF_PRINCIPLED")
    for link in list(shader.inputs["Base Color"].links):
        tree.links.remove(link)
    shader.inputs["Base Color"].default_value = (0.79, 0.82, 0.84, 1)
render("idle")
new_gestures()
# Keep eye placement stable across all body-only poses. Upward head action is composited
# with its iris/lids by the runtime. Sample single-support lateral footwork in both phases.
for suffix, sign in [("l", 1), ("r", -1)]:
    reset()
    rotate("Thigh.L", sign * 5.5, (0, 1, 0))
    rotate("Thigh.R", -sign * 5.5, (0, 1, 0))
    rotate("Shin." + ("L" if sign > 0 else "R"), -12, (1, 0, 0))
    rotate("Foot." + ("L" if sign > 0 else "R"), 8, (1, 0, 0))
    rotate("Tail1", sign * 4.5, (0, 1, 0))
    render("step-" + suffix)

# Bend the separated character-right arm towards the edge of the portrait. Axes
# here are in Blender world coordinates (Z up, camera facing +Y). A small
# forward flex brings the hand clear of the sleeve and the front skirt trim.
for name, upper, fore, wrist, forward, palm_turn in [
    ("reach", 8, 50, -6, -24, 45),
]:
    reset()
    rotate("UpperArm.R", forward, (1, 0, 0))
    rotate("UpperArm.R", upper, (0, 1, 0))
    rotate("Forearm.R", fore, (0, 1, 0))
    forearm = bones['Forearm.R']
    hand = bones['Hand.R']
    # The radius/ulna turn the palm about the elbow-to-wrist axis. This rig
    # carries one forearm segment, so reserve only a small residual for the hand.
    to_wrist = armature.matrix_world.to_3x3() @ (hand.head - forearm.head)
    rotate('Forearm.R', palm_turn * 0.8, to_wrist.normalized())
    rotate("Hand.R", wrist, (0, 1, 0))
    palm_axis = (armature.matrix_world.to_3x3() @ (hand.tail - hand.head)).normalized()
    rotate('Hand.R', palm_turn * 0.2, palm_axis)
    render(name)
reset()
rotate("Tail1", 10, (0, 1, 0))
rotate("Tail2", 5, (0, 1, 0))
render("nod")

# Eye aperture ID mask for occlusion-correct moving pupils and eyelids. Assign an
# emission material per isolated eye before replacing all other materials with black.
for mat in bpy.data.materials:
    if not mat.node_tree:
        continue
    tree = mat.node_tree
    out = next((node for node in tree.nodes if node.type == "OUTPUT_MATERIAL"), None)
    if not out:
        continue
    em = tree.nodes.new("ShaderNodeEmission")
    color = (1, 1, 1, 1) if mat.name.startswith("EyeSurface.") else (0, 0, 0, 1)
    em.inputs["Color"].default_value = color
    tree.links.new(em.outputs[0], out.inputs["Surface"])
reset()
scene.cycles.use_denoising = False
scene.cycles.samples = 16
scene.view_settings.view_transform = "Standard"
render("eye-mask")
