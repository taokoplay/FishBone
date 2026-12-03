"""Shared 420 × 720 Cycles camera, studio lights and rest-pose setup for offline plates."""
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


