"""Tiny GLB writer: skinned meshes that share one skeleton whose bones all have identity rest rotation."""
import json, struct
import numpy as np


class Glb:
    def __init__(self):
        self.j = dict(asset=dict(version='2.0', generator='golden-set'), scene=0, scenes=[dict(nodes=[])], nodes=[], meshes=[],
                      materials=[], accessors=[], bufferViews=[], buffers=[])
        self.bin = bytearray()
        self.skin = None

    def acc(self, a, typ, ctype, target=None, norm=False, minmax=False):
        a = np.ascontiguousarray(a)
        while len(self.bin) % 4: self.bin.append(0)
        v = dict(buffer=0, byteOffset=len(self.bin), byteLength=a.nbytes)
        if target: v['target'] = target
        self.bin += a.tobytes()
        self.j['bufferViews'].append(v)
        d = dict(bufferView=len(self.j['bufferViews']) - 1, componentType=ctype, count=len(a), type=typ)
        if norm: d['normalized'] = True
        if minmax: d.update(min=np.atleast_1d(a.min(0)).tolist(), max=np.atleast_1d(a.max(0)).tolist())
        self.j['accessors'].append(d)
        return len(self.j['accessors']) - 1

    def skeleton(self, bones):
        first = len(self.j['nodes'])
        for b in bones:
            p = bones[b['parent']]['head'] if b['parent'] >= 0 else np.zeros(3)
            self.j['nodes'].append(dict(name=b['name'], translation=(b['head'] - p).tolist(), extras=dict(tail=(b['tail'] - b['head']).tolist())))
        for i, b in enumerate(bones):
            if b['parent'] >= 0: self.j['nodes'][first + b['parent']].setdefault('children', []).append(first + i)
            else: self.j['scenes'][0]['nodes'].append(first + i)
        ibm = np.tile(np.eye(4, dtype=np.float32), (len(bones), 1, 1))
        ibm[:, 3, :3] = [-b['head'] for b in bones]
        self.j['skins'] = [dict(joints=list(range(first, first + len(bones))), skeleton=first,
                                inverseBindMatrices=self.acc(ibm.reshape(-1, 16), 'MAT4', 5126))]
        self.skin = 0

    def mesh(self, name, pos, nor, uv, index, joints=None, weights=None, color=None, morphs=None):
        a = dict(POSITION=self.acc(pos.astype(np.float32), 'VEC3', 5126, 34962, minmax=True),
                 NORMAL=self.acc(np.c_[np.clip(np.round(nor * 127), -127, 127), np.zeros(len(nor))].astype(np.int8)[:, :4], 'VEC3', 5120, 34962, True),
                 TEXCOORD_0=self.acc(uv.astype(np.float32), 'VEC2', 5126, 34962))
        self.j['bufferViews'][self.j['accessors'][a['NORMAL']]['bufferView']]['byteStride'] = 4
        if joints is not None:
            w = weights / weights.sum(1, keepdims=True)
            wi = np.floor(w * 255 + .5).astype(int)
            wi[np.arange(len(wi)), wi.argmax(1)] += 255 - wi.sum(1)
            a['JOINTS_0'] = self.acc(joints.astype(np.uint8), 'VEC4', 5121, 34962)
            a['WEIGHTS_0'] = self.acc(wi.astype(np.uint8), 'VEC4', 5121, 34962, True)
        if color is not None:
            a['COLOR_0'] = self.acc(np.clip(np.round(color * 255), 0, 255).astype(np.uint8), 'VEC4', 5121, 34962, True)
        big = len(pos) > 65535
        idx = self.acc(index.reshape(-1).astype(np.uint32 if big else np.uint16), 'SCALAR', 5125 if big else 5123, 34963)
        self.j['materials'].append(dict(name=name))
        self.j['meshes'].append(dict(name=name, primitives=[dict(attributes=a, indices=idx, material=len(self.j['materials']) - 1)]))
        if morphs:
            m = self.j['meshes'][-1]; m['weights'] = [0] * len(morphs); m['extras'] = dict(targetNames=list(morphs))
            m['primitives'][0]['targets'] = [dict(POSITION=self.acc(d.astype(np.float32), 'VEC3', 5126, 34962, minmax=True)) for d in morphs.values()]
        n = dict(name=name, mesh=len(self.j['meshes']) - 1)
        if joints is not None: n['skin'] = self.skin
        self.j['nodes'].append(n)
        self.j['scenes'][0]['nodes'].append(len(self.j['nodes']) - 1)

    def save(self, path):
        while len(self.bin) % 4: self.bin.append(0)
        self.j['buffers'] = [dict(byteLength=len(self.bin))]
        js = json.dumps(self.j, separators=(',', ':')).encode()
        js += b' ' * (-len(js) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(self.bin)))
            f.write(struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(self.bin), 0x004E4942) + self.bin)


def normals(pos, idx, weld=None):
    """Smooth normals; vertices sharing a weld id share a normal so UV seams stay invisible."""
    ids = np.arange(len(pos)) if weld is None else weld
    a, b, c = pos[idx[:, 0]], pos[idx[:, 1]], pos[idx[:, 2]]
    fn = np.cross(b - a, c - a)
    acc = np.zeros((ids.max() + 1, 3))
    for k in range(3): np.add.at(acc, ids[idx[:, k]], fn)
    n = acc / np.maximum(np.linalg.norm(acc, axis=1, keepdims=True), 1e-12)
    return n[ids]


def weld_ids(pos, tol=1e-5):
    _, inv = np.unique(np.round(pos / tol).astype(np.int64), axis=0, return_inverse=True)
    return inv.reshape(-1)
