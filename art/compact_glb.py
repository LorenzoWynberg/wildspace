"""Compaction for the glTF files the art build scripts export.

A copy of art/critter/build_critter.py's, which can import it from here the next time it is touched.
"""

import json

import numpy as np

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


