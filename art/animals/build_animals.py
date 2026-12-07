"""Exports the farm animals: one trimmed, game-sized .glb per species, then a line-up beside the critter.

    TMPDIR=<scratch> blender -b --factory-startup --python art/animals/build_animals.py

The models and their clips are Quaternius' Low Poly Animated Animals (CC0). See README.md beside this file.
"""

import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, os.path.dirname(HERE))
sys.dont_write_bytecode = True
from compact_glb import compact_glb  # noqa: E402

SOURCES = os.path.join(
    os.environ.get('QUATERNIUS', '/Volumes/Lore - M5/Work/Assets/quaternius'), 'lowpoly-animated-animals', 'Blends'
)
MODELS = os.path.join(REPO, 'resources', 'models', 'animals')
CRITTER = os.path.join(REPO, 'resources', 'models', 'critter.glb')
SHEET = os.path.join(HERE, 'previews', 'line-up.png')

# The clips the game plays, by the name it plays them under. The jump is the happy hop a pat earns; only
# Biscuit runs, when he hurries after whoever petted him. Death, and the second walk, are left behind.
CLIPS = {'idle': 'Idle', 'walk': 'Walk', 'jump': 'Jump'}

# Source file, nose-to-tail length in metres (the critter stands about 0.97 m), clips beyond the common ones,
# and colour corrections: the sources' flat whites and greys come out grey under the valley's warm sun.
SPECIES = {
    'cow': ('Cow', 1.6, {}, {'White': 0xF4EEE2, 'Black': 0x3A3230, 'Pink': 0xE89AA2}),
    'pig': ('Pig', 1.1, {}, {'Material.003': 0xF2A9B0, 'Material': 0xC97880}),
    'sheep': ('Sheep', 1.1, {}, {'White': 0xF6F1E6, 'Black': 0x3B3533}),
    'llama': ('Llama', 1.05, {}, {'Brown': 0xB98A5E, 'White': 0xF3EBDD, 'Grey': 0x4A403B}),
    'pug': ('Pug', 0.78, {'run': 'Run'}, {'Beige': 0xD9A86A, 'Brown': 0x3B2A22}),
}


def linear(hex_colour):
    return tuple(((hex_colour >> s & 255) / 255) ** 2.2 for s in (16, 8, 0)) + (1.0,)


def recolour(materials):
    """Rebuilds each material as one plain principled surface: the sources carry stray outputs the exporter skips."""
    for name, colour in materials.items():
        material = bpy.data.materials[name]
        material.diffuse_color = linear(colour)
        nodes = material.node_tree.nodes
        nodes.clear()
        bsdf = nodes.new('ShaderNodeBsdfPrincipled')
        bsdf.inputs['Base Color'].default_value = linear(colour)
        bsdf.inputs['Roughness'].default_value = 0.85
        material.node_tree.links.new(bsdf.outputs['BSDF'], nodes.new('ShaderNodeOutputMaterial').inputs['Surface'])
        material.use_backface_culling = True


def keep_clips(rig, clips):
    """Leaves only the clips the game plays, renamed to its names, each on an NLA track the exporter reads."""
    ad = rig.animation_data
    for track in list(ad.nla_tracks):
        ad.nla_tracks.remove(track)
    ad.action = None
    wanted = {source: name for name, source in clips.items()}
    for action in list(bpy.data.actions):
        if action.name not in wanted:
            bpy.data.actions.remove(action)
            continue
        action.name = wanted[action.name]
        track = ad.nla_tracks.new()
        track.name = action.name
        strip = track.strips.new(action.name, 0, action)
        strip.action_slot = action.slots[0]
        track.mute = True


def bounds(mesh):
    bpy.context.view_layer.update()
    ev = mesh.evaluated_get(bpy.context.evaluated_depsgraph_get())
    points = np.array([tuple(ev.matrix_world @ v.co) for v in ev.data.vertices])
    return points.min(axis=0), points.max(axis=0)


def normalise(rig, mesh, length):
    """Scales the animal to its game length, its feet on the ground and its middle on the origin, nose to -Y."""
    low, high = bounds(mesh)
    k = length / (high[1] - low[1])
    rig.scale = rig.scale * k
    rig.location = Vector((0, 0, 0))
    low, high = bounds(mesh)
    rig.location = Vector((-(low[0] + high[0]) / 2, -(low[1] + high[1]) / 2, -low[2]))
    low, high = bounds(mesh)
    return high - low


def export(kind):
    source, length, extra, colours = SPECIES[kind]
    bpy.ops.wm.open_mainfile(filepath=os.path.join(SOURCES, f'{source}.blend'))
    bpy.context.scene.render.fps = 24
    rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    mesh = next(o for o in bpy.data.objects if o.type == 'MESH')
    rig.name = kind
    mesh.name = f'{kind}-body'
    keep_clips(rig, {**CLIPS, **extra})
    recolour(colours)
    bpy.context.scene.frame_set(0)
    size = normalise(rig, mesh, length)
    for o in bpy.data.objects:
        o.select_set(o in (rig, mesh))
    bpy.context.view_layer.objects.active = rig
    path = os.path.join(MODELS, f'{kind}.glb')
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_animations=True,
        export_animation_mode='NLA_TRACKS',
        export_force_sampling=True,
        export_optimize_animation_size=True,
        export_def_bones=False,
        export_image_format='NONE',
        export_vertex_color='NONE',
    )
    compact_glb(path)
    w, l, h = (round(float(v), 2) for v in size)
    print(f'{kind}: {os.path.getsize(path) // 1024} KB, {w} x {l} x {h} m, clips {sorted({**CLIPS, **extra})}')


def line_up():
    """Renders every animal in its idle pose beside the critter, at game scale, for the README."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    os.makedirs(os.path.dirname(SHEET), exist_ok=True)
    order = ['critter', 'pug', 'pig', 'sheep', 'llama', 'cow']
    x = 0.0
    for kind in order:
        path = CRITTER if kind == 'critter' else os.path.join(MODELS, f'{kind}.glb')
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        added = [o for o in bpy.data.objects if o not in before]
        roots = [o for o in added if o.parent is None]
        for o in [o for o in added if o.name.startswith('Hat')]:
            added.remove(o)
            bpy.data.objects.remove(o)
        for o in added:
            ad = o.animation_data
            if o.type != 'ARMATURE' or not ad:
                continue
            # Each import names its clips anew (idle, idle.001, ...), so the idle is found on this rig's own tracks.
            idle = next(s.action for t in ad.nla_tracks for s in t.strips if s.action.name.startswith('idle'))
            for track in list(ad.nla_tracks):
                ad.nla_tracks.remove(track)
            ad.action = idle
            ad.action_slot = idle.slots[0]
        width = 0.9 if kind == 'critter' else SPECIES[kind][1] * 0.8
        for root in roots:
            root.location.x += x + width / 2
            # Three-quarter view: the animals face the camera's left, the critter faces it.
            root.rotation_mode = 'XYZ'
            root.rotation_euler.z = 0 if kind == 'critter' else math.radians(-70)
        x += width + 0.25
    scene.frame_set(1)

    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x, scene.render.resolution_y = 1600, 520
    scene.eevee.taa_render_samples = 48
    scene.view_settings.view_transform = 'Standard'
    world = bpy.data.worlds.new('Sheet')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = linear(0xDCEBD8)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    scene.world = world

    middle = x / 2
    cam = bpy.data.objects.new('Camera', bpy.data.cameras.new('Camera'))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = x + 0.4
    scene.collection.objects.link(cam)
    cam.location = (middle, -9.5, 3.4)
    cam.rotation_euler = (Vector((middle, 0, 0.75)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
    sun.data.energy = 3.2
    sun.data.angle = math.radians(3)
    sun.rotation_euler = (math.radians(36), 0, math.radians(-15))
    scene.collection.objects.link(sun)
    fill = bpy.data.objects.new('Fill', bpy.data.lights.new('Fill', 'SUN'))
    fill.data.energy = 0.8
    fill.rotation_euler = (math.radians(70), 0, math.radians(-140))
    scene.collection.objects.link(fill)

    ground = bpy.data.meshes.new('Ground')
    gbm = bmesh.new()
    bmesh.ops.create_grid(gbm, x_segments=1, y_segments=1, size=30)
    gbm.to_mesh(ground)
    gbm.free()
    gmat = bpy.data.materials.new('ground')
    gmat.diffuse_color = linear(0x9BC27A)
    if gmat.node_tree:
        gmat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = linear(0x9BC27A)
    ground.materials.append(gmat)
    scene.collection.objects.link(bpy.data.objects.new('Ground', ground))

    settings = scene.render.image_settings
    settings.file_format = 'PNG'
    settings.color_mode = 'RGB'
    settings.compression = 100
    scene.render.filepath = SHEET
    bpy.ops.render.render(write_still=True)


def main():
    os.makedirs(MODELS, exist_ok=True)
    for kind in SPECIES:
        export(kind)
    total = sum(os.path.getsize(os.path.join(MODELS, f'{k}.glb')) for k in SPECIES)
    print(f'animals: {total // 1024} KB in all')
    if '--no-sheet' not in sys.argv:
        line_up()


main()
