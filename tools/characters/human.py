"""Morphs the CC0 MakeHuman body into an athlete. Reads data files only (packed by the HumanForge project)."""
import gzip, json, struct
import numpy as np


class HumanData:
    def __init__(self, root):
        self.root = root
        self.man = json.load(open(f'{root}/manifest.json'))
        self.bin = np.frombuffer(gzip.open(f"{root}/{self.man['shapes']['file']}").read(), np.uint8)
        sh, n = self.man['shapes'], self.man['vertexCount']
        self.base = np.stack([sh['baseMin'][k] + self._u16(sh['baseOffset'] + k * n * 2, n) * sh['baseScale'][k]
                              for k in range(3)], 1)
        self.morphs = {m['name']: m for m in sh['morphs']}
        self.body = self.glb(self.man['body']['file'])

    # Files store wrapping deltas split into byte planes.
    def _u16(self, at, n):
        b = self.bin
        v = b[at:at + n].astype(np.uint32) | (b[at + n:at + 2 * n].astype(np.uint32) << 8)
        return (np.cumsum(v) & 0xffff).astype(np.int64)

    def _u8(self, at, n):
        v = np.cumsum(self.bin[at:at + n].astype(np.uint32)) & 0xff
        return np.where(v > 127, v.astype(np.int64) - 256, v.astype(np.int64))

    def morph(self, name):
        m = self.morphs[name]
        n, at = m['count'], m['offset']
        idx = self._u16(at, n)
        at += n * 2
        d = []
        for _ in range(3):
            if m['bits'] == 8:
                d.append(self._u8(at, n)); at += n
            else:
                v = self._u16(at, n); d.append(np.where(v > 32767, v - 65536, v)); at += n * 2
        return idx, np.stack(d, 1) * m['scale']

    def glb(self, file):
        raw = gzip.open(f'{self.root}/{file}').read()
        jl = struct.unpack('<I', raw[12:16])[0]
        j = json.loads(raw[20:20 + jl])
        start = 28 + jl
        T = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
        S = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}

        def read(i):
            a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]
            t, s = np.dtype(T[a['componentType']]), S[a['type']]
            stride = v.get('byteStride', t.itemsize * s)
            o = start + v.get('byteOffset', 0) + a.get('byteOffset', 0)
            out = np.stack([np.ndarray((a['count'],), t, raw, o + k * t.itemsize, (stride,)) for k in range(s)], 1)
            if a.get('normalized'):
                out = np.maximum(-1, out / float(np.iinfo(t).max))
            return out

        p = j['meshes'][0]['primitives'][0]
        r = {k: read(i) for k, i in p['attributes'].items()}
        r['index'] = read(p['indices']).reshape(-1, 3).astype(np.int64)
        return r

    def shape(self, macro, detail):
        """All MakeHuman vertices (including joint helpers) for a set of slider values, feet on the ground."""
        g = macro['gender']
        w = {}

        def add(name, v):
            for s, k in (('F', 1 - g), ('M', g)):
                w[f'macro/{name}{s}'] = w.get(f'macro/{name}{s}', 0) + v * k

        w['macro/sexF'], w['macro/sexM'] = max(0, 1 - 2 * g), max(0, 2 * g - 1)
        for key, stem in (('muscle', 'muscle'), ('weight', 'weight'), ('height', 'height'), ('proportions', 'proportions'),
                          ('cupSize', 'cup'), ('firmness', 'firm')):
            v = macro.get(key, .5)
            if key == 'height':
                v = .5 + (v - .5) * .36
            add(stem + ('Up' if v >= .5 else 'Down'), abs(2 * v - 1))
        years = 18 + 72 * macro['age']
        if years < 25: add('ageYoung', (25 - years) / 7)
        else: add('ageOld', (years - 25) / 65)
        total = macro['african'] + macro['asian'] + macro['caucasian']
        for r in ('african', 'asian', 'caucasian'):
            add(r, macro[r] / total)
        P = self.base.copy()
        for name, v in [*w.items(), *detail.items()]:
            if abs(v) > 1e-4 and name in self.morphs:
                i, d = self.morph(name)
                P[i] += d * v
        P[:, 1] -= P[self.man['groundVerts'], 1].mean()
        return P

    def proxy(self, pid, P):
        """Hair, shoes, eyes... follow the body through barycentric references."""
        meta = next(p for p in self.man['proxies'] if f"{p['kind']}-{p['id']}" == pid)
        g = self.glb(meta['file'])
        s = np.array([abs(P[a, k] - P[b, k]) / d for k, (a, b, d) in enumerate(meta['scale'])])
        r = g['_REFS'].astype(np.int64)
        pos = (P[r] * g['_REFW'][:, :, None]).sum(1) + g['_OFFS'] * s
        return dict(pos=pos, uv=g['TEXCOORD_0'], joints=g['_JOINTS'].astype(int), weights=g['_WEIGHTS'], index=g['index'], meta=meta)

    def bones(self, P):
        return [dict(name=b['name'].split(':')[1], parent=b['parent'], head=P[b['head']].mean(0), tail=P[b['tail']].mean(0))
                for b in self.man['bones']]
