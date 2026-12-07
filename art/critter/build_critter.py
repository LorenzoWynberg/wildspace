"""Builds the rigged critter: mesh, skeleton, weights and clips, then the .blend, the .glb and a contact sheet.

    TMPDIR=<scratch> blender -b --factory-startup --python art/critter/build_critter.py

The skeleton is Quaternius' Universal Animation Library rig (CC0) with its bones shortened to the critter's
proportions, so the library's rotation-driven clips play on it unchanged. Clips the library has no take of
are keyed here, in critter space, on the same bones. See README.md beside this file.
"""

import json
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from bpy_extras import anim_utils
from mathutils import Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, '..', '..'))
ASSETS = os.environ.get('QUATERNIUS', '/Volumes/Lore - M5/Work/Assets/quaternius')
UAL1 = os.path.join(ASSETS, 'ual/Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb')
UAL2 = os.path.join(
    ASSETS, 'universal-animation-library-2/Universal Animation Library 2[Standard]/Unreal-Godot/UAL2_Standard.glb'
)
GLB = os.path.join(REPO, 'resources', 'models', 'critter.glb')
BLEND = os.path.join(HERE, 'critter.blend')
SHEET = os.path.join(HERE, 'previews', 'contact-sheet.png')
SCRATCH = os.path.join(os.environ.get('TMPDIR', '/tmp'), 'critter-frames')

FPS = 24

# ---------------------------------------------------------------- look

# A chibi: a big round head carrying the hat, over a small rounded body. Each is an ellipsoid, (centre z,
# half-widths x and y, half-height, taper toward its top), and the body's skin is one smooth surface over both,
# pinched in at the neck, so the join never shows a seam.
BODY = (0.22, 0.27, 0.25, 0.22, 0.15)
HEAD = (0.66, 0.35, 0.33, 0.31, 0.0)
NECK = 0.04
TOP = HEAD[0] + HEAD[3]
EYES, CHEEKS = 0.63, 0.555


def lobe(z, x_or_y, blob):
    centre, rx, ry, rz, taper = blob
    h = (z - centre) / rz
    if abs(h) >= 1:
        return 0.0
    return (rx, ry)[x_or_y] * (1 - taper * (h + 1) / 2) * math.sqrt(1 - h * h)


def girth(z, x_or_y=0):
    """The skin's half-width at height z: the wider of body and head, blended smoothly through the neck."""
    a, b = lobe(z, x_or_y, BODY), lobe(z, x_or_y, HEAD)
    h = min(max(0.5 + 0.5 * (a - b) / NECK, 0), 1)
    return b + (a - b) * h + NECK * h * (1 - h) if a and b else max(a, b)


def inside(p):
    rx, ry = girth(p.z, 0), girth(p.z, 1)
    return rx > 0 and (p.x / rx) ** 2 + (p.y / ry) ** 2 <= 1


def surface(x, y_front, z):
    """The point on the skin at height z and offset x, straight in front (negative y) or behind."""
    rx, ry = girth(z, 0), girth(z, 1)
    y = ry * math.sqrt(max(1 - (x / rx) ** 2, 0))
    return Vector((x, -y if y_front else y, z))


def side_surface(z, y=0.0):
    """How far out the skin's side is at height z."""
    rx, ry = girth(z, 0), girth(z, 1)
    return rx * math.sqrt(max(1 - (y / ry) ** 2, 0))


def skin(bm, segments=28, rings=26):
    """The head and body as one surface of revolution, denser toward the poles where it curves fastest."""
    bottom = BODY[0] - BODY[3]
    loops = []
    for i in range(1, rings):
        z = bottom + (TOP - bottom) * (1 - math.cos(math.pi * i / rings)) / 2
        rx, ry = girth(z, 0), girth(z, 1)
        loops.append(
            [
                bm.verts.new((rx * math.cos(a), ry * math.sin(a), z))
                for a in (2 * math.pi * j / segments for j in range(segments))
            ]
        )
    south, north = bm.verts.new((0, 0, bottom)), bm.verts.new((0, 0, TOP))
    for lo, hi in zip(loops, loops[1:]):
        for j in range(segments):
            k = (j + 1) % segments
            bm.faces.new((lo[j], lo[k], hi[k], hi[j]))
    for j in range(segments):
        k = (j + 1) % segments
        bm.faces.new((south, loops[0][k], loops[0][j]))
        bm.faces.new((north, loops[-1][j], loops[-1][k]))
    return [v for loop in loops for v in loop] + [south, north]


def linear(hex_colour):
    """An sRGB hex colour as the linear RGBA Blender and glTF store."""
    out = []
    for shift in (16, 8, 0):
        c = ((hex_colour >> shift) & 0xFF) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1.0)


# Names the client looks materials up by; colours match resources/js/world/materials.ts.
MATERIALS = {
    'body': (0x8FD0A0, 0.55),
    'paw': (0xB9E4C2, 0.6),
    'eye': (0x1F2B1C, 0.3),
    'shine': (0xFFFFFF, 0.2),
    'cheek': (0xF3A3B3, 0.7),
    'hat': (0xE9C46A, 0.9),
    'band': (0xC8553D, 0.9),
    'leaf': (0x5F9A48, 0.9),
}

# ---------------------------------------------------------------- skeleton

# Head position and length of each kept bone, left side only; the right mirrors it. Directions and rolls stay
# the library's, which is what lets its rotations transfer.
_pelvis, _s1, _s2, _s3, _neck, _head = 0.12, 0.17, 0.22, 0.28, 0.36, 0.42
SHOULDER_Z = 0.32
ARM_Y = -0.07
# The shoulder sits just inside the body's side, tucked under the overhang of the head.
SHOULDER_X = side_surface(SHOULDER_Z, ARM_Y) - 0.02
UPPER, LOWER, HAND = 0.12, 0.11, 0.07
_hips = 0.11
LAYOUT = {
    'root': ((0, 0, 0), 0.1),
    'pelvis': ((0, 0, _pelvis), _s1 - _pelvis),
    'spine_01': ((0, 0, _s1), _s2 - _s1),
    'spine_02': ((0, 0, _s2), _s3 - _s2),
    'spine_03': ((0, 0, _s3), _neck - _s3),
    'neck_01': ((0, 0, _neck), _head - _neck),
    'Head': ((0, 0, _head), 0.2),
    'clavicle_l': ((0.04, ARM_Y, SHOULDER_Z), SHOULDER_X - 0.04),
    'upperarm_l': ((SHOULDER_X, ARM_Y, SHOULDER_Z), UPPER),
    'lowerarm_l': ((SHOULDER_X + UPPER, ARM_Y, SHOULDER_Z), LOWER),
    'hand_l': ((SHOULDER_X + UPPER + LOWER, ARM_Y, SHOULDER_Z), HAND),
    'thigh_l': ((0.13, 0, _hips), 0.07),
    'calf_l': ((0.13, 0, _hips - 0.07), 0.06),
    'foot_l': ((0.13, 0, 0.045), 0.08),
}


def mirrored(name):
    return name[:-2] + '_r' if name.endswith('_l') else name


def bones():
    for name, (head, length) in LAYOUT.items():
        yield name, Vector(head), length
        if name.endswith('_l'):
            yield mirrored(name), Vector((-head[0], head[1], head[2])), length


KEEP = {name for name, _, _ in bones()}
# The critter's hips over the library rig's: scales the library's pelvis travel (a crouch, a bounce) to fit.
PELVIS_SCALE = LAYOUT['pelvis'][0][2] / 0.917


def import_library(path, label):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    added = set(bpy.data.objects) - before
    rig = next(o for o in added if o.type == 'ARMATURE')
    rig.name = label
    for o in added:
        if o is not rig:
            bpy.data.objects.remove(o)
    actions = {}
    for track in rig.animation_data.nla_tracks:
        for strip in track.strips:
            actions[track.name] = strip.action
    return rig, actions


def build_rig(library):
    data = library.data.copy()
    data.name = 'Critter'
    rig = bpy.data.objects.new('Critter', data)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    edit = data.edit_bones
    for eb in edit:
        eb.use_connect = False
    for eb in list(edit):
        if eb.name not in KEEP:
            edit.remove(eb)
    for name, head, length in bones():
        eb = edit[name]
        m = eb.matrix.copy()
        m.translation = head
        eb.matrix = m
        eb.length = length
    bpy.ops.object.mode_set(mode='OBJECT')
    for pb in rig.pose.bones:
        pb.rotation_mode = 'QUATERNION'
    data.display_type = 'STICK'
    return rig


# ---------------------------------------------------------------- mesh

# Body weights by height: the ball bends like the torso it stands in for, its crown nodding with the head.
BODY_WEIGHTS = [
    (0.0, {'pelvis': 1}),
    (0.12, {'pelvis': 1}),
    (0.20, {'spine_01': 0.6, 'pelvis': 0.4}),
    (0.28, {'spine_02': 0.5, 'spine_03': 0.5}),
    (0.36, {'spine_03': 1}),
    (0.46, {'Head': 1}),
]


def body_weights(p):
    z = p.z
    pts = BODY_WEIGHTS
    if z <= pts[0][0]:
        return dict(pts[0][1])
    for (z0, w0), (z1, w1) in zip(pts, pts[1:]):
        if z <= z1:
            t = (z - z0) / (z1 - z0)
            out = {}
            for b in set(w0) | set(w1):
                out[b] = w0.get(b, 0) * (1 - t) + w1.get(b, 0) * t
            return out
    return dict(pts[-1][1])


class Part:
    """A piece of the critter: bmesh geometry with a material and per-vertex weights."""

    def __init__(self):
        self.bm = bmesh.new()
        self.weights = {}

    def add(self, geom_verts, material, weigh, smooth=True):
        for v in geom_verts:
            self.weights[v] = weigh(v.co)
        faces = {f for v in geom_verts for f in v.link_faces}
        for f in faces:
            f.material_index = material
            f.smooth = smooth


MATERIAL_ORDER = list(MATERIALS)


def mat(name):
    return MATERIAL_ORDER.index(name)


def sphere(bm, radius, centre, scale=(1, 1, 1), segments=24, rings=16, rotation=None):
    out = bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=radius)
    verts = out['verts']
    for v in verts:
        co = Vector((v.co.x * scale[0], v.co.y * scale[1], v.co.z * scale[2]))
        if rotation is not None:
            co = rotation @ co
        v.co = co + Vector(centre)
    return verts


def rigid(weights):
    return lambda _co: dict(weights)


def anchored(point):
    w = body_weights(Vector(point))
    return lambda _co: dict(w)


def build_mesh(rig):
    part = Part()
    bm = part.bm

    part.add(skin(bm), mat('body'), body_weights)

    # Eyes and cheeks ride the body's surface where they sit, so they never slide off it as it bends.
    for sx in (-1, 1):
        eye_at = surface(sx * 0.14, True, EYES)
        eye = sphere(bm, 0.058, eye_at + Vector((0, 0.012, 0)), (1, 0.7, 1.12), segments=14, rings=10)
        part.add(eye, mat('eye'), anchored(eye_at))
        shine = sphere(bm, 0.018, eye_at + Vector((sx * 0.012 - 0.008, -0.03, 0.025)), segments=8, rings=6)
        part.add(shine, mat('shine'), anchored(eye_at))
        cheek_at = surface(sx * 0.24, True, CHEEKS)
        cheek = sphere(bm, 0.062, cheek_at + Vector((0, 0.022, 0)), (1, 0.45, 0.62), segments=12, rings=8)
        part.add(cheek, mat('cheek'), anchored(cheek_at))

    # Stubby arms in the rest (T) pose, out along x: a short tube into a round mitten with a thumb nub.
    for sx in (-1, 1):
        side = 'l' if sx > 0 else 'r'
        y, z = ARM_Y, SHOULDER_Z
        x0 = SHOULDER_X
        ring = 10
        sections = [(x0 - 0.04, 0.07), (x0 + UPPER, 0.065), (x0 + UPPER + LOWER, 0.06)]
        verts = []
        prev = None
        for x, r in sections:
            loop = []
            for i in range(ring):
                a = 2 * math.pi * i / ring
                loop.append(bm.verts.new((sx * x, y + math.cos(a) * r, z + math.sin(a) * r)))
            if prev:
                for i in range(ring):
                    j = (i + 1) % ring
                    face = [prev[i], prev[j], loop[j], loop[i]] if sx > 0 else [prev[i], loop[i], loop[j], prev[j]]
                    bm.faces.new(face)
            prev = loop
            verts += loop
        bm.faces.new(verts[:ring][::-1] if sx > 0 else verts[:ring])

        def arm_weight(co, side=side, x0=x0):
            x = abs(co.x)
            if x < x0 + UPPER * 0.6:
                return {f'upperarm_{side}': 1}
            if x < x0 + UPPER * 1.2:
                return {f'upperarm_{side}': 0.5, f'lowerarm_{side}': 0.5}
            return {f'lowerarm_{side}': 1}

        part.add(verts, mat('body'), arm_weight)
        wrist = x0 + UPPER + LOWER
        mitten = sphere(bm, 0.095, (sx * (wrist + 0.055), y, z), (1.05, 0.85, 0.95), segments=14, rings=10)
        part.add(mitten, mat('paw'), rigid({f'hand_{side}': 1}))
        thumb = sphere(bm, 0.034, (sx * (wrist + 0.025), y - 0.06, z + 0.03), (1.2, 0.9, 0.9), segments=10, rings=6)
        part.add(thumb, mat('paw'), rigid({f'hand_{side}': 1}))

    # Nub feet, peeking out under the front of the body.
    for sx in (-1, 1):
        side = 'l' if sx > 0 else 'r'
        foot = sphere(bm, 0.085, (sx * 0.15, -0.08, 0.045), (0.95, 1.3, 0.62), segments=14, rings=10)
        part.add(foot, mat('paw'), rigid({f'foot_{side}': 1}))

    mesh = finish(part, 'Critter')
    obj = bpy.data.objects.new('Critter Body', mesh)
    bind(obj, rig, part, mesh)
    return obj


def build_hat(rig):
    part = Part()
    bm = part.bm
    top = Vector((0, 0, TOP))
    weigh = anchored(top)
    brim = bmesh.ops.create_cone(bm, cap_ends=True, segments=22, radius1=0.46, radius2=0.46, depth=0.04)['verts']
    for v in brim:
        v.co.z += 0.74
    part.add(brim, mat('hat'), weigh, smooth=False)
    crown = bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=0.28, radius2=0.24, depth=0.22)['verts']
    for v in crown:
        v.co.z += 0.86
    part.add(crown, mat('hat'), weigh, smooth=False)
    band = bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=0.285, radius2=0.285, depth=0.06)['verts']
    for v in band:
        v.co.z += 0.79
    part.add(band, mat('band'), weigh, smooth=False)
    # Pushed back a touch, so the brim shades the eyes without hiding them; sized and seated to the crown.
    pivot = Vector((0, 0, 0.74))
    tilt = Matrix.Rotation(-0.1, 3, 'X')
    seat = Vector((0, 0, TOP - 0.046))
    for v in bm.verts:
        v.co = (tilt @ (v.co - pivot)) * 0.9 + seat
    mesh = finish(part, 'Hat')
    obj = bpy.data.objects.new('Hat', mesh)
    bind(obj, rig, part, mesh)
    return obj


def build_sprout(rig):
    part = Part()
    bm = part.bm
    top = Vector((0, 0, TOP))
    weigh = anchored(top)
    stem = bmesh.ops.create_cone(bm, cap_ends=True, segments=6, radius1=0.025, radius2=0.02, depth=0.22)['verts']
    for v in stem:
        v.co.z += 0.88
    part.add(stem, mat('leaf'), weigh, smooth=False)
    tilt = Matrix.Rotation(-0.5, 3, 'Y')
    leaf = sphere(bm, 1, (0.1, 0, 0.99), (0.15, 0.08, 0.04), segments=8, rings=6, rotation=tilt)
    part.add(leaf, mat('leaf'), weigh, smooth=False)
    for v in bm.verts:
        v.co.z += TOP - 0.786
    mesh = finish(part, 'Sprout')
    obj = bpy.data.objects.new('Sprout', mesh)
    bind(obj, rig, part, mesh)
    return obj


def finish(part, name):
    mesh = bpy.data.meshes.new(name)
    index = {v: i for i, v in enumerate(part.bm.verts)}
    part.index = index
    part.bm.to_mesh(mesh)
    for m in MATERIAL_ORDER:
        mesh.materials.append(bpy.data.materials[m])
    return mesh


def bind(obj, rig, part, mesh):
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = rig
    mod = obj.modifiers.new('Armature', 'ARMATURE')
    mod.object = rig
    groups = {}
    for v, weights in part.weights.items():
        i = part.index[v]
        total = sum(weights.values()) or 1
        for bone, w in weights.items():
            if w <= 0:
                continue
            if bone not in groups:
                groups[bone] = obj.vertex_groups.new(name=bone)
            groups[bone].add([i], w / total, 'REPLACE')
    part.bm.free()
    # Only the materials a part uses travel with it.
    used = {p.material_index for p in mesh.polygons}
    for i in reversed(range(len(mesh.materials))):
        if i not in used:
            for p in mesh.polygons:
                if p.material_index > i:
                    p.material_index -= 1
            mesh.materials.pop(index=i)


def make_materials():
    for name, (colour, roughness) in MATERIALS.items():
        m = bpy.data.materials.new(name)
        bsdf = m.node_tree.nodes.get('Principled BSDF') if m.node_tree else None
        if bsdf is None:
            m.use_nodes = True
            bsdf = m.node_tree.nodes['Principled BSDF']
        bsdf.inputs['Base Color'].default_value = linear(colour)
        bsdf.inputs['Roughness'].default_value = roughness
        m.diffuse_color = linear(colour)


# ---------------------------------------------------------------- clips

# Our clip: (library action, torso). Torso scales how far the pelvis and spine turn: a ball bent as far as a person bends to the ground rolls
# over, so reaching clips bend it only part of the way.
LIBRARY_CLIPS = {
    'idle': ('Idle_Loop', 1.0),
    'walk': ('Walk_Loop', 1.0),
    'run': ('Jog_Fwd_Loop', 0.7),
    'jump': ('Jump_Loop', 0.7),
    'dance': ('Dance_Loop', 1.0),
    'plant': ('Farm_PlantSeed', 0.35),
    'water': ('Farm_Watering', 0.5),
    'pet': ('Interact', 0.5),
    'catch': ('PickUp_Table', 0.5),
}
TORSO = {'pelvis', 'spine_01', 'spine_02', 'spine_03'}


def bone_of(path):
    return path.split('"')[1] if path.startswith('pose.bones["') else None


def new_action(rig, name):
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    slot = action.slots.new(id_type='OBJECT', name=rig.name)
    bag = anim_utils.action_ensure_channelbag_for_slot(action, slot)
    return action, slot, bag


def write_curve(bag, path, index, group, keys):
    out = bag.fcurves.new(path, index=index, group_name=group)
    out.keyframe_points.add(len(keys))
    out.keyframe_points.foreach_set('co', [c for key in keys for c in key])
    for k in out.keyframe_points:
        k.interpolation = 'LINEAR'
    out.update()


# How much of the library's arm swing a critter's stubby arms keep, measured from the idle stance.
ARM_SWING = 0.7
ARMS = {f'{b}_{s}' for b in ('clavicle', 'upperarm', 'lowerarm') for s in 'lr'}


def scaled(q, gain):
    """A rotation turned gain times as far about the same axis."""
    if q.w < 0:
        q = -q
    axis, angle = q.to_axis_angle()
    return Quaternion(axis, angle * gain)


def copy_clip(rig, name, source, torso, stance, library_idle):
    src = anim_utils.action_get_channelbag_for_slot(source, source.slots[0])
    action, slot, bag = new_action(rig, name)
    rotations = {}
    for fc in src.fcurves:
        bone = bone_of(fc.data_path)
        if bone not in KEEP or bone == 'root':
            continue
        keys = [tuple(k.co) for k in fc.keyframe_points]
        if fc.data_path.endswith('rotation_quaternion'):
            rotations.setdefault(bone, {})[fc.array_index] = keys
        elif bone == 'pelvis' and fc.data_path.endswith('location'):
            write_curve(bag, fc.data_path, fc.array_index, bone, [(t, v * PELVIS_SCALE) for t, v in keys])
    for bone, channels in rotations.items():
        times = [t for t, _ in channels[0]]
        quats = [Quaternion([channels[i][k][1] for i in range(4)]) for k in range(len(times))]
        if bone in TORSO and torso != 1:
            quats = [Quaternion().slerp(q, torso) for q in quats]
        if bone in ARMS:
            # The library's swing, measured from its own idle and scaled down, on top of the critter's stance.
            idle = library_idle[bone]
            quats = [stance[bone] @ scaled(idle.inverted() @ q, ARM_SWING) for q in quats]
        path = f'pose.bones["{bone}"].rotation_quaternion'
        for i in range(4):
            write_curve(bag, path, i, bone, [(t, q[i]) for t, q in zip(times, quats)])
    return action, slot


def sample(source, frame):
    """The library pose at a frame, as {bone: quaternion} plus the pelvis travel."""
    bag = anim_utils.action_get_channelbag_for_slot(source, source.slots[0])
    rot = {}
    loc = Vector()
    for fc in bag.fcurves:
        bone = bone_of(fc.data_path)
        if bone not in KEEP:
            continue
        if fc.data_path.endswith('rotation_quaternion'):
            rot.setdefault(bone, [1, 0, 0, 0])[fc.array_index] = fc.evaluate(frame)
        elif bone == 'pelvis' and fc.data_path.endswith('location'):
            loc[fc.array_index] = fc.evaluate(frame) * PELVIS_SCALE
    return {b: Quaternion(q) for b, q in rot.items()}, loc


# --- hand keying, in critter space: x is the critter's left, -y its front, z up.


class Poser:
    """Poses the rig from a base library pose, then aims and turns bones on top of it.

    Directions are in the critter's own frame (x its left, -y its front, z up), carried along by however far
    the torso has been turned, so an arm aimed forward still reaches forward from a bowing body.
    """

    def __init__(self, rig, base):
        self.rig = rig
        self.base = base
        self.frame = Matrix.Identity(3)

    def reset(self):
        rot, loc = self.base
        for pb in self.rig.pose.bones:
            pb.rotation_quaternion = rot.get(pb.name, Quaternion())
            pb.location = Vector()
        self.rig.pose.bones['pelvis'].location = loc
        self.frame = Matrix.Identity(3)
        self.squash = (1, 1, 1)
        self.update()

    def update(self):
        bpy.context.view_layer.update()

    def aim(self, bone, direction, k=1.0, twist=0.0):
        """Swings a bone k of the way from its current pose to point along a direction, turned twist radians."""
        self.point(bone, self.frame @ Vector(direction), k, twist)

    def point(self, bone, d, k=1.0, twist=0.0):
        """As aim, with the direction already in armature space."""
        if k <= 0:
            return
        pb = self.rig.pose.bones[bone]
        d = d.normalized()
        rest = pb.bone.matrix_local.to_3x3()
        turn = rest.col[1].normalized().rotation_difference(d).to_matrix()
        target = (Matrix.Rotation(twist, 3, d) @ turn @ rest).to_quaternion()
        current = pb.matrix.to_quaternion()
        m = current.slerp(target, min(k, 1)).to_matrix().to_4x4()
        m.translation = pb.matrix.translation
        pb.matrix = m
        self.update()

    def place(self, point):
        """A point given on the critter at rest, where it is now that the torso has moved."""
        pivot = self.rig.data.bones['spine_01'].head_local
        return self.rig.pose.bones['spine_01'].matrix.translation + self.frame @ (Vector(point) - pivot)

    def reach(self, s, target, k=1.0, pole=(0.6, -0.2, -1), hand=None, twist=0.0):
        """Puts one mitten's wrist at a point on the critter (as at rest), the elbow bent toward pole."""
        n = 'l' if s == L else 'r'
        upper = self.rig.pose.bones[f'upperarm_{n}']
        a = upper.bone.length
        b = self.rig.pose.bones[f'lowerarm_{n}'].bone.length
        shoulder = upper.matrix.translation.copy()
        wrist = self.place(target)
        to = wrist - shoulder
        dist = min(max(to.length, abs(a - b) + 1e-3), (a + b) * 0.999)
        along = to.normalized()
        bend = self.frame @ side(s, *pole)
        bend = (bend - along * bend.dot(along)).normalized()
        x = (a * a - b * b + dist * dist) / (2 * dist)
        elbow = shoulder + along * x + bend * math.sqrt(max(a * a - x * x, 0))
        self.point(f'upperarm_{n}', elbow - shoulder, k)
        self.point(f'lowerarm_{n}', wrist - elbow, k)
        d = self.frame @ side(s, *hand) if hand else wrist - elbow
        self.point(f'hand_{n}', d, k, twist * s)

    def turn(self, bone, axis, angle):
        """Turns a bone about a critter-frame axis through its head, on top of its current pose."""
        if abs(angle) < 1e-6:
            return
        pb = self.rig.pose.bones[bone]
        head = pb.matrix.translation.copy()
        m = Matrix.Rotation(angle, 4, (self.frame @ Vector(axis)).normalized()) @ pb.matrix
        m.translation = head
        pb.matrix = m
        self.update()

    def bend(self, pitch=0.0, roll=0.0):
        """Bends the torso through its three spine bones: pitch forward, roll to its right."""
        for bone in ('spine_01', 'spine_02', 'spine_03'):
            self.turn(bone, (1, 0, 0), pitch / 3)
            self.turn(bone, (0, -1, 0), roll / 3)
        self.frame = (
            self.rig.pose.bones['spine_03'].matrix.to_3x3()
            @ self.rig.data.bones['spine_03'].matrix_local.to_3x3().inverted()
        )

    def nod(self, pitch=0.0, roll=0.0, yaw=0.0):
        self.turn('Head', (1, 0, 0), pitch)
        self.turn('Head', (0, -1, 0), roll)
        self.turn('Head', (0, 0, 1), yaw)

    def hop(self, height):
        """Lifts the whole critter, legs and all, as if it left the ground."""
        if height:
            pb = self.rig.pose.bones['pelvis']
            m = pb.matrix.copy()
            m.translation.z += height
            pb.matrix = m
            self.update()

    def key(self, bag, frame):
        for pb in self.rig.pose.bones:
            if pb.name == 'root':
                continue
            path = f'pose.bones["{pb.name}"].rotation_quaternion'
            for i in range(4):
                fc = bag.fcurves.find(path, index=i) or bag.fcurves.new(path, index=i, group_name=pb.name)
                fc.keyframe_points.insert(frame, pb.rotation_quaternion[i], options={'FAST'})
        path = 'pose.bones["spine_01"].scale'
        for i in range(3):
            fc = bag.fcurves.find(path, index=i) or bag.fcurves.new(path, index=i, group_name='spine_01')
            fc.keyframe_points.insert(frame, self.squash[i], options={'FAST'})
        pelvis = self.rig.pose.bones['pelvis']
        path = 'pose.bones["pelvis"].location'
        for i in range(3):
            fc = bag.fcurves.find(path, index=i) or bag.fcurves.new(path, index=i, group_name='pelvis')
            fc.keyframe_points.insert(frame, pelvis.location[i], options={'FAST'})


L, R = 1, -1


def side(s, out, fwd, up):
    """A direction on one side of the critter: out from that side, forward, and up."""
    return Vector((s * out, -fwd, up))


def ease(t, t0, t1):
    """0 before t0, 1 after t1, smoothly in between."""
    if t1 <= t0:
        return float(t >= t1)
    x = min(max((t - t0) / (t1 - t0), 0), 1)
    return x * x * (3 - 2 * x)


def envelope(t, rise, fall, length):
    """Eases in over rise seconds and back out over the last fall seconds."""
    return min(ease(t, 0, rise), 1 - ease(t, length - fall, length))


def mix(a, b, k):
    return tuple(x + (y - x) * k for x, y in zip(a, b))


# Where the arms can get to: the shoulder, and points around it within a short arm's reach.
SX, SZ = SHOULDER_X, SHOULDER_Z


def wave(p, t, length):
    k = envelope(t, 0.3, 0.35, length)
    swing = math.sin((t - 0.3) * 2 * math.pi * 2.2) * ease(t, 0.25, 0.45)
    p.bend(roll=0.1 * k)
    p.nod(roll=-0.12 * k)
    p.reach(R, (-SX - 0.2 + 0.04 * swing, -0.12, SZ + 0.12), k, pole=(1, 0.3, -0.6), hand=(0.5 + 0.3 * swing, 0.3, 0.9))


def salute(p, t, length):
    k = envelope(t, 0.25, 0.3, length)
    # The head dips toward the paw, so the brim meets it at the brow.
    p.bend(pitch=-0.05 * k)
    p.nod(roll=-0.16 * k)
    p.nod(pitch=0.14 * k)
    p.reach(R, (-SX - 0.17, -0.15, SZ + 0.13), k, pole=(1, 0.3, -0.3), hand=(-0.2, 0.5, 0.9))
    p.hop(0.03 * math.sin(math.pi * min(t / 0.3, 1)))


def kiss(p, t, length):
    k = envelope(t, 0.3, 0.35, length)
    throw = ease(t, 0.8, 1.05)
    p.bend(pitch=(0.06 - 0.16 * throw) * k)
    p.nod(pitch=(0.12 - 0.22 * throw) * k)
    p.nod(roll=0.15 * k * (1 - throw))
    mouth, away = (-SX + 0.1, -0.24, SZ + 0.12), (-SX - 0.12, -0.18, SZ + 0.16)
    p.reach(R, mix(mouth, away, throw), k, pole=(1, 0, -0.6), hand=mix((-0.3, 0.3, 1), (0.3, 1, 0.6), throw))
    p.reach(L, mix((SX + 0.08, -0.08, SZ - 0.12), (SX + 0.14, 0, SZ - 0.04), throw), k)


def bow(p, t, length):
    k = envelope(t, 0.45, 0.5, length)
    p.bend(pitch=0.26 * k)
    p.nod(pitch=0.1 * k)
    p.reach(R, (-0.05, -0.22, SZ - 0.08), k, pole=(1, 0, -0.5))
    p.reach(L, (0.08, 0.2, SZ - 0.06), k, pole=(1, 0, -0.5))


def laugh(p, t, length):
    k = envelope(t, 0.3, 0.4, length)
    shake = math.sin(t * 2 * math.pi * 6.5)
    p.bend(pitch=(-0.2 + 0.05 * shake) * k, roll=0.06 * math.sin(t * 5) * k)
    p.nod(pitch=-0.22 * k)
    for s in (L, R):
        p.reach(s, (s * 0.1, -0.24, SZ - 0.08 + 0.02 * shake), k, pole=(1, 0, -0.5))
    p.hop(abs(shake) * 0.02 * k)


def hug(p, t, length):
    k = envelope(t, 0.35, 0.45, length)
    close = ease(t, 0.55, 0.95) * (1 - ease(t, length - 0.65, length - 0.3))
    sway = math.sin((t - 0.8) * math.pi * 2 * 0.8) * close
    p.bend(pitch=0.08 * close * k, roll=0.14 * sway * k)
    p.nod(roll=0.2 * sway * k)
    for s in (L, R):
        open_, closed = (s * (SX + 0.17), -0.1, SZ + 0.06), (s * 0.05, -0.26, SZ + 0.02)
        p.reach(s, mix(open_, closed, close), k, pole=(1, -0.1, -0.2))


def cheer(p, t, length):
    k = envelope(t, 0.2, 0.35, length)
    pump = math.sin(t * 2 * math.pi * 2.5)
    p.bend(pitch=-0.12 * k)
    p.nod(pitch=-0.18 * k)
    for s in (L, R):
        p.reach(s, (s * (SX + 0.16), -0.08, SZ + 0.15 + 0.03 * pump * s), k, pole=(1, 0.3, -0.6), hand=(0.2, 0.2, 1))
    p.hop(max(0, math.sin(t * 2 * math.pi * 1.25)) * 0.09 * k)


def release(p, t, length):
    k = envelope(t, 0.2, 0.35, length)
    lift = ease(t, 0.4, 0.85)
    p.bend(pitch=(0.1 - 0.22 * lift) * k)
    p.nod(pitch=(0.14 - 0.34 * lift) * k)
    for s in (L, R):
        cupped, open_ = (s * 0.06, -0.26, SZ - 0.04), (s * (SX + 0.16), -0.12, SZ + 0.15)
        p.reach(s, mix(cupped, open_, lift), k, pole=(1, 0, -0.5), hand=mix((-0.4, 1, 0.3), (0.4, 0.3, 1), lift))
    p.hop(0.04 * math.sin(math.pi * ease(t, 0.4, 0.85)) * k)


def yes(p, t, length):
    k = envelope(t, 0.15, 0.3, length)
    nod = max(0.0, math.sin(t * 2 * math.pi * 1.8))
    p.bend(pitch=0.06 * nod * k)
    p.nod(pitch=(0.42 * nod - 0.08) * k)
    p.hop(0.02 * nod * k)


def no(p, t, length):
    k = envelope(t, 0.15, 0.3, length)
    shake = math.sin(t * 2 * math.pi * 1.8)
    p.bend(roll=-0.05 * shake * k)
    p.nod(roll=0.12 * shake * k, yaw=0.5 * shake * k)


def sit(p, t, length):
    sway = math.sin(t / length * 2 * math.pi)
    # Plopped down on its bottom, feet out in front, squashed a little by the landing.
    p.hop(-0.07)
    p.squash = (1.1, 1.1, 0.84)
    p.turn('pelvis', (1, 0, 0), -0.3)
    p.bend(pitch=0.12, roll=0.05 * sway)
    p.nod(pitch=0.08)
    p.nod(roll=-0.08 * sway)
    for s in (L, R):
        n = 'l' if s == L else 'r'
        p.aim(f'thigh_{n}', side(s, 0.35, 1, -0.25))
        p.aim(f'calf_{n}', side(s, 0.3, 1, -0.15))
        p.aim(f'foot_{n}', side(s, 0.3, 1, 0.45))
        p.reach(s, (s * (SX + 0.08), -0.08, SZ - 0.16), pole=(0.4, -0.6, 0.2))


def stand(rig, library_idle):
    """The library idle with the critter's own arm stance: mittens resting at its sides, a little forward."""
    p = Poser(rig, library_idle)
    p.reset()
    for s in (L, R):
        p.reach(s, (s * (SX + 0.1), -0.13, SZ - 0.15), pole=(0.5, -0.6, -0.4))
    pose = dict(library_idle[0])
    pose.update(
        {pb.name: pb.rotation_quaternion.copy() for pb in rig.pose.bones if pb.name in ARMS or 'hand' in pb.name}
    )
    p.reset()
    return pose


# Our clip: (pose function, seconds).
KEYED_CLIPS = {
    'release': (release, 1.5),
    'wave': (wave, 2.0),
    'salute': (salute, 1.8),
    'kiss': (kiss, 1.8),
    'cheer': (cheer, 1.6),
    'bow': (bow, 2.0),
    'laugh': (laugh, 2.0),
    'hug': (hug, 2.4),
    'sit': (sit, 2.4),
    'yes': (yes, 1.6),
    'no': (no, 1.6),
}
# The order clips are exported and shown in: locomotion, actions, then emotes.
ORDER = 'idle walk run jump plant water pet catch release wave salute kiss dance cheer sit bow laugh hug yes no'.split()


def key_clip(rig, name, base, poses, length):
    """Keys a clip from a pose function sampled every other frame over length seconds."""
    action, slot, bag = new_action(rig, name)
    p = Poser(rig, base)
    frames = int(round(length * FPS))
    for f in list(range(0, frames, 2)) + [frames]:
        p.reset()
        poses(p, f / FPS, length)
        p.key(bag, f)
    p.reset()
    for fc in bag.fcurves:
        for kp in fc.keyframe_points:
            kp.interpolation = 'LINEAR'
        fc.update()
    return action, slot


# ---------------------------------------------------------------- output


def push_tracks(rig, clips):
    ad = rig.animation_data or rig.animation_data_create()
    for name, (action, slot) in clips.items():
        track = ad.nla_tracks.new()
        track.name = name
        strip = track.strips.new(name, 0, action)
        strip.action_slot = slot
        track.mute = True


def contact_sheet(rig, clips, peaks):
    os.makedirs(SCRATCH, exist_ok=True)
    os.makedirs(os.path.dirname(SHEET), exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = scene.render.resolution_y = 200
    scene.render.film_transparent = False
    scene.eevee.taa_render_samples = 48
    scene.view_settings.view_transform = 'Standard'
    world = bpy.data.worlds.new('Sheet')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = linear(0xDCEBD8)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    scene.world = world

    cam_data = bpy.data.cameras.new('Camera')
    cam_data.lens = 60
    cam = bpy.data.objects.new('Camera', cam_data)
    scene.collection.objects.link(cam)
    cam.location = (-2.8, -0.4, 0.7) if os.environ.get('CRITTER_VIEW') == 'side' else (-0.9, -2.7, 1.05)
    direction = Vector((0, 0, 0.45)) - cam.location
    cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam

    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
    sun.data.energy = 3.2
    # High and soft, like the game's midday sun, so the head's shadow sits under the chin, not across the body.
    sun.data.angle = math.radians(3)
    sun.data.use_shadow_jitter = True
    sun.data.shadow_filter_radius = 2
    sun.data.shadow_maximum_resolution = 0.0005
    sun.rotation_euler = (math.radians(36), 0, math.radians(-15))
    scene.collection.objects.link(sun)
    fill = bpy.data.objects.new('Fill', bpy.data.lights.new('Fill', 'SUN'))
    fill.data.energy = 0.8
    fill.rotation_euler = (math.radians(70), 0, math.radians(-140))
    scene.collection.objects.link(fill)

    ground = bpy.data.meshes.new('Ground')
    gbm = bmesh.new()
    bmesh.ops.create_circle(gbm, cap_ends=True, segments=48, radius=1.2)
    gbm.to_mesh(ground)
    gbm.free()
    gmat = bpy.data.materials.new('ground')
    gmat.diffuse_color = linear(0x9BC27A)
    if gmat.node_tree:
        gmat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = linear(0x9BC27A)
    ground.materials.append(gmat)
    gobj = bpy.data.objects.new('Ground', ground)
    scene.collection.objects.link(gobj)

    label = bpy.data.curves.new('Label', 'FONT')
    label.size = 0.16
    label.align_x = 'CENTER'
    lobj = bpy.data.objects.new('Label', label)
    lobj.location = (0, 0, 1.12)
    lobj.rotation_euler = cam.rotation_euler
    lmat = bpy.data.materials.new('label')
    lmat.diffuse_color = (0.05, 0.08, 0.05, 1)
    if lmat.node_tree:
        lmat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.05, 0.08, 0.05, 1)
    label.materials.append(lmat)
    scene.collection.objects.link(lobj)

    ad = rig.animation_data
    strips = '--strips' in sys.argv
    tiles = []
    only = [c for c in os.environ.get('CRITTER_CLIPS', '').split(',') if c]
    for name, (action, slot) in clips.items():
        if only and name not in only:
            continue
        ad.action = action
        ad.action_slot = slot
        start, end = action.frame_range
        moments = [i / 5 for i in range(6)] if strips else [peaks.get(name, 0.5)]
        for i, at in enumerate(moments):
            scene.frame_set(int(round(start + (end - start) * at)))
            label.body = name if not strips else f'{name} {at:.1f}'
            path = os.path.join(SCRATCH, f'{name}-{i}.png')
            scene.render.filepath = path
            bpy.ops.render.render(write_still=True)
            tiles.append(path)
    ad.action = None

    for o in (cam, sun, fill, gobj, lobj):
        bpy.data.objects.remove(o)

    cols = 6 if strips else min(5, len(tiles))
    size = scene.render.resolution_x
    rows = math.ceil(len(tiles) / cols)
    sheet = np.ones((rows * size, cols * size, 4), dtype=np.float32)
    for i, path in enumerate(tiles):
        img = bpy.data.images.load(path)
        px = np.array(img.pixels[:], dtype=np.float32).reshape(size, size, 4)
        r, c = divmod(i, cols)
        y0 = (rows - 1 - r) * size
        sheet[y0 : y0 + size, c * size : (c + 1) * size] = px
        bpy.data.images.remove(img)
    out = bpy.data.images.new('Sheet', cols * size, rows * size, alpha=True)
    out.pixels.foreach_set(sheet.ravel())
    settings = scene.render.image_settings
    settings.file_format = 'PNG'
    settings.color_mode = 'RGB'
    settings.color_depth = '8'
    settings.compression = 100
    out.save_render(os.path.join(SCRATCH, 'strips.png') if strips else SHEET, scene=scene)
    bpy.data.images.remove(out)


# ---------------------------------------------------------------- compaction

COMPONENTS = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
# How far a dropped key may sit from the line between its neighbours, in quaternion or metre units.
KEY_TOLERANCE = 0.004


def compact_glb(path):
    """Shrinks the export: drops channels that never leave the bind pose and keys the neighbours predict.

    Blender writes every bone's translation, rotation and scale for every clip, mostly constant, and an
    accessor for each; three restores an unanimated bone to its bind pose anyway.
    """
    raw = open(path, 'rb').read()
    json_len = int.from_bytes(raw[12:16], 'little')
    doc = json.loads(raw[20 : 20 + json_len])
    bin_start = 20 + json_len + 8
    blob = raw[bin_start:]

    def read(i):
        a = doc['accessors'][i]
        view = doc['bufferViews'][a['bufferView']]
        dtype = COMPONENTS[a['componentType']]
        width = WIDTH[a['type']]
        start = view.get('byteOffset', 0) + a.get('byteOffset', 0)
        data = np.frombuffer(blob, dtype=dtype, count=a['count'] * width, offset=start)
        return data.reshape(a['count'], width).copy()

    rest = {
        'translation': lambda n: n.get('translation', [0, 0, 0]),
        'rotation': lambda n: n.get('rotation', [0, 0, 0, 1]),
        'scale': lambda n: n.get('scale', [1, 1, 1]),
    }
    arrays = []  # (data, accessor template, target) for the rebuilt buffer
    accessors = []

    def add(data, template, target=None):
        key = (data.dtype.str, data.shape, data.tobytes())
        for i, (d, _, _) in enumerate(arrays):
            if (d.dtype.str, d.shape, d.tobytes()) == key and target is None:
                return i
        acc = {k: v for k, v in template.items() if k not in ('bufferView', 'byteOffset', 'min', 'max', 'name')}
        acc['count'] = len(data)
        if template.get('min') is not None:
            acc['min'] = data.min(axis=0).tolist()
            acc['max'] = data.max(axis=0).tolist()
        arrays.append((data, acc, target))
        accessors.append(acc)
        return len(accessors) - 1

    remap = {}

    def moved(i, target):
        if i not in remap:
            remap[i] = add(read(i), doc['accessors'][i], target)
        return remap[i]

    for m in doc['meshes']:
        for prim in m['primitives']:
            for name, i in prim['attributes'].items():
                prim['attributes'][name] = moved(i, 34962)
            prim['indices'] = moved(prim['indices'], 34963)
    for skin in doc.get('skins', []):
        i = skin['inverseBindMatrices']
        skin['inverseBindMatrices'] = add(read(i), doc['accessors'][i], -1)

    for anim in doc['animations']:
        channels, samplers = [], []
        for ch in anim['channels']:
            sampler = anim['samplers'][ch['sampler']]
            times, values = read(sampler['input'])[:, 0], read(sampler['output'])
            prop = ch['target']['path']
            base = np.array(rest[prop](doc['nodes'][ch['target']['node']]), dtype=np.float32)
            if prop == 'rotation':
                # q and -q are one rotation: keep neighbours in one hemisphere so the lines between them are short.
                for k in range(1, len(values)):
                    if values[k] @ values[k - 1] < 0:
                        values[k] = -values[k]
                unchanged = (1 - np.abs(values @ base)).max() < 1e-7
            else:
                unchanged = np.abs(values - base).max() < 1e-4
            if unchanged:
                continue
            keep = reduce_keys(times, values)
            ins = add(times[keep].reshape(-1, 1), doc['accessors'][sampler['input']])
            outs = add(values[keep], doc['accessors'][sampler['output']])
            samplers.append({'input': ins, 'output': outs})
            channels.append({'sampler': len(samplers) - 1, 'target': ch['target']})
        anim['channels'], anim['samplers'] = channels, samplers

    views, chunks, offset = [], [], 0
    shared = None
    for data, acc, target in arrays:
        payload = data.tobytes()
        pad = (-offset) % 4
        chunks.append(b'\0' * pad)
        offset += pad
        if target is None:
            # Animation data shares one view; vertex data keeps its own, which targets need.
            if shared is None:
                views.append({'buffer': 0, 'byteOffset': offset, 'byteLength': 0})
                shared = len(views) - 1
            acc['bufferView'] = shared
            acc['byteOffset'] = offset - views[shared]['byteOffset']
            views[shared]['byteLength'] = offset + len(payload) - views[shared]['byteOffset']
        else:
            view = {'buffer': 0, 'byteOffset': offset, 'byteLength': len(payload)}
            if target > 0:
                view['target'] = target
            views.append(view)
            acc['bufferView'] = len(views) - 1
        chunks.append(payload)
        offset += len(payload)
    body = b''.join(chunks)
    body += b'\0' * ((-len(body)) % 4)
    doc['accessors'], doc['bufferViews'] = accessors, views
    doc['buffers'] = [{'byteLength': len(body)}]
    text = json.dumps(doc, separators=(',', ':')).encode()
    text += b' ' * ((-len(text)) % 4)
    total = 12 + 8 + len(text) + 8 + len(body)
    with open(path, 'wb') as f:
        f.write(b'glTF' + (2).to_bytes(4, 'little') + total.to_bytes(4, 'little'))
        f.write(len(text).to_bytes(4, 'little') + b'JSON' + text)
        f.write(len(body).to_bytes(4, 'little') + b'BIN\0' + body)


def reduce_keys(times, values):
    """Indices of the keys to keep: each dropped key lies within tolerance of its kept neighbours' line."""
    keep = [0]
    anchor = 0
    for i in range(2, len(times)):
        t0, t1 = times[anchor], times[i]
        span = values[anchor + 1 : i]
        w = ((times[anchor + 1 : i] - t0) / (t1 - t0)).reshape(-1, 1)
        guess = values[anchor] * (1 - w) + values[i] * w
        if np.abs(guess - span).max() > KEY_TOLERANCE:
            keep.append(i - 1)
            anchor = i - 1
    keep.append(len(times) - 1)
    return np.array(sorted(set(keep)))


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = FPS
    make_materials()

    lib1, actions = import_library(UAL1, 'UAL1')
    lib2, actions2 = import_library(UAL2, 'UAL2')
    actions.update({k: v for k, v in actions2.items() if k not in actions})

    rig = build_rig(lib1)
    body = build_mesh(rig)
    hat = build_hat(rig)
    sprout = build_sprout(rig)

    library_idle = sample(actions['Idle_Loop'], 0)
    base = (stand(rig, library_idle), library_idle[1])
    clips = {}
    for name, (source, torso) in LIBRARY_CLIPS.items():
        clips[name] = copy_clip(rig, name, actions[source], torso, base[0], library_idle[0])

    for name, (poses, length) in KEYED_CLIPS.items():
        clips[name] = key_clip(rig, name, base, poses, length)
    clips = {name: clips[name] for name in ORDER}

    for lib in (lib1, lib2):
        data = lib.data
        bpy.data.objects.remove(lib)
        bpy.data.armatures.remove(data)
    for action in list(bpy.data.actions):
        if action.name not in clips:
            bpy.data.actions.remove(action)

    rig.animation_data_create()
    # The moment of each clip the contact sheet shows: where it reads best.
    peaks = {
        'walk': 0.2,
        'run': 0.2,
        'jump': 0.3,
        'plant': 0.45,
        'water': 0.6,
        'pet': 0.4,
        'catch': 0.6,
        'release': 0.7,
        'wave': 0.4,
        'kiss': 0.6,
        'dance': 0.4,
        'cheer': 0.6,
        'sit': 0.25,
        'laugh': 0.4,
        'hug': 0.5,
        'yes': 0.43,
        'no': 0.43,
    }
    if '--no-sheet' not in sys.argv:
        sprout.hide_render = True
        # The client keeps the critter from taking shadows, so the brim never bands its face; nor here.
        hat.visible_shadow = False
        contact_sheet(rig, clips, peaks)
    push_tracks(rig, clips)

    bpy.ops.object.select_all(action='DESELECT')
    for o in (rig, body, hat, sprout):
        o.select_set(True)
    bpy.context.view_layer.objects.active = rig
    os.makedirs(os.path.dirname(GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=GLB,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_animations=True,
        export_animation_mode='NLA_TRACKS',
        export_force_sampling=True,
        export_optimize_animation_size=True,
        export_def_bones=False,
        export_image_format='NONE',
    )
    compact_glb(GLB)
    bpy.ops.outliner.orphans_purge(do_recursive=True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=BLEND, compress=True)
    print(f'critter: {GLB} {os.path.getsize(GLB) // 1024} KB, {len(clips)} clips, {len(rig.data.bones)} bones')


main()
