"""Render FishBone's desktop-pet plates with Blender 5.x (background Cycles CPU).

blender -b -t 6 --python-exit-code 1 --python render.py -- master.glb STAGING_DIRECTORY
Then run compose.py with standard Python, Pillow, scipy and numpy.
"""

import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

source, stage = map(
    lambda arg: Path(arg).resolve(), sys.argv[sys.argv.index("--") + 1 :]
)
stage.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(source))
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 24
scene.cycles.use_denoising = True
scene.cycles.seed = 63
scene.render.film_transparent = True
scene.render.resolution_x = 420
scene.render.resolution_y = 720
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.world = bpy.data.worlds.new("Studio fill")
scene.world.use_nodes = True
world = scene.world.node_tree.nodes["Background"]
world.inputs["Color"].default_value = (0.55, 0.55, 0.55, 1)
world.inputs["Strength"].default_value = 0.65

focus = Vector((-0.003, 0, 0.583))
camera_data = bpy.data.cameras.new("Registered portrait")
camera = bpy.data.objects.new("Camera", camera_data)
scene.collection.objects.link(camera)
camera.location = focus + Vector((0, -2.2, 0.04))
camera.rotation_euler = (focus - camera.location).to_track_quat("-Z", "Y").to_euler()
camera_data.type = "ORTHO"
camera_data.ortho_scale = 1.26
scene.camera = camera
for name, location, power, size in [
    ("Key", (-1, -1.6, 2.5), 76, 1),
    ("Fill", (1.7, -0.5, 1.55), 36, 1.3),
    ("Rim", (0.5, 1.5, 2), 52, 1),
]:
    light = bpy.data.lights.new(name, "AREA")
    light.energy, light.shape, light.size = power, "DISK", size
    obj = bpy.data.objects.new(name, light)
    scene.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = (focus - obj.location).to_track_quat("-Z", "Y").to_euler()

armature = next(obj for obj in scene.objects if obj.type == "ARMATURE")
# Bake the neutral standing pose from the animated reference master.
if armature.animation_data:
    armature.animation_data.action = None
    for track in armature.animation_data.nla_tracks:
        track.mute = True
bones = armature.pose.bones
bpy.context.view_layer.update()
original = {bone.name: bone.matrix_basis.copy() for bone in bones}
print("bones:", tuple(bones.keys()), flush=True)


def render(name):
    scene.render.filepath = str(stage / (name + ".png"))
    bpy.ops.render.render(write_still=True)


def reset():
    for name, basis in original.items():
        bones[name].matrix_basis = basis.copy()
    bpy.context.view_layer.update()


def rotate(bone_name, degrees, world_axis):
    bone = bones[bone_name]
    inv = armature.matrix_world.inverted()
    world_matrix = armature.matrix_world @ bone.matrix
    center = Matrix.Translation(world_matrix.translation)
    rotation = Matrix.Rotation(math.radians(degrees), 4, Vector(world_axis))
    bone.matrix = inv @ center @ rotation @ center.inverted() @ world_matrix
    bpy.context.view_layer.update()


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
