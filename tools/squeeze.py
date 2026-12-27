"""Makes the binary packs small for download: floats become 16-bit steps between their extremes, small integers 16-bit, then gzip.
web/src/cloth.js (`unpack`, `read`) turns them back.  python squeeze.py file.bin…"""
import gzip, json, os, sys
import numpy as np

def squeeze(path):
    b = open(path, 'rb').read()
    if b[:2] == b'\x1f\x8b': return
    if b[:4] == b'glTF': open(path, 'wb').write(gzip.compress(b, 9, mtime=0)); return
    n = int.from_bytes(b[:4], 'little'); head = json.loads(b[4:4 + n]); src = memoryview(b)[4 + n:]; out = bytearray()
    exact = ('edgeData', 'rest', 'roam', 'gap') # the cloth solver needs these to the last digit
    def one(d, key=''):
        t, o, c = d; a = np.frombuffer(src, '<' + t, c, o)
        while len(out) % 4: out.append(0)
        at = len(out)
        if t == 'f4' and c and key not in exact:
            lo, hi = float(a.min()), float(a.max()); k = max(hi - lo, 1e-12) / 65535; out.extend(np.round((a - lo) / k).astype('<u2').tobytes()); return [t, at, c, lo, k]
        if t == 'i4' and c and a.min() >= 0 and a.max() < 65536: out.extend(a.astype('<u2').tobytes()); return [t, at, c, 0, 1]
        out.extend(a.tobytes()); return [t, at, c]
    def walk(x, key=''):
        if isinstance(x, dict): return {k: walk(v, k) for k, v in x.items()}
        if isinstance(x, list): return one(x, key) if len(x) == 3 and isinstance(x[0], str) else [walk(v) for v in x]
        return x
    js = json.dumps(walk(head), separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4); z = gzip.compress(len(js).to_bytes(4, 'little') + js + bytes(out), 9, mtime=0); open(path, 'wb').write(z); print(os.path.basename(path), len(b) // 1024, '->', len(z) // 1024, 'KB')

if __name__ == '__main__':
    for p in sys.argv[1:]: squeeze(p)
