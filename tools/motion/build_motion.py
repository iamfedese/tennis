"""Cuts seamless locomotion loops out of CMU mocap and packs them for the game.

  python build_motion.py <folder with bvh files> ../../web/assets/motion.json
"""
import json, sys
import numpy as np
from bvh import Bvh, rot

MAP = dict(Hips='Hips', Spine='LowerBack', Spine1='Spine', Spine2='Spine1', Neck='Neck', Head='Head')
for s in ('Left', 'Right'):
    for b in ('Shoulder', 'Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot', 'ToeBase'): MAP[s + b] = s + b
BONES = list(MAP)
N = 40
#       name     clip      frames          direction   cycle s
CLIPS = [('walk', '02_01', None, (0, 1), (.8, 1.3)), ('jog', '02_03', None, (0, 1), (.5, .9)), ('run', '09_01', None, (0, 1), (.5, .85)),
         ('shuffleR', '102_27', None, (-1, 0), (.3, .8)), ('back', '113_01', None, (0, -1), (.8, 1.5))]


def quat(R):
    """Matrices to xyzw quaternions (robust branch-free form)."""
    m = R
    q = np.stack([1 + m[..., 0, 0] - m[..., 1, 1] - m[..., 2, 2], 1 - m[..., 0, 0] + m[..., 1, 1] - m[..., 2, 2],
                  1 - m[..., 0, 0] - m[..., 1, 1] + m[..., 2, 2], 1 + m[..., 0, 0] + m[..., 1, 1] + m[..., 2, 2]], -1)
    q = np.sqrt(np.maximum(q, 0)) / 2
    k = q.argmax(-1)
    a = np.stack([np.stack([m[..., 0, 0] * 0 + q[..., 0] ** 2 * 4, m[..., 1, 0] + m[..., 0, 1], m[..., 0, 2] + m[..., 2, 0], m[..., 2, 1] - m[..., 1, 2]], -1),
                  np.stack([m[..., 1, 0] + m[..., 0, 1], q[..., 1] ** 2 * 4, m[..., 2, 1] + m[..., 1, 2], m[..., 0, 2] - m[..., 2, 0]], -1),
                  np.stack([m[..., 0, 2] + m[..., 2, 0], m[..., 2, 1] + m[..., 1, 2], q[..., 2] ** 2 * 4, m[..., 1, 0] - m[..., 0, 1]], -1),
                  np.stack([m[..., 2, 1] - m[..., 1, 2], m[..., 0, 2] - m[..., 2, 0], m[..., 1, 0] - m[..., 0, 1], q[..., 3] ** 2 * 4], -1)], -2)
    r = np.take_along_axis(a, k[..., None, None].repeat(4, -1), -2)[..., 0, :]
    return r / np.linalg.norm(r, axis=-1, keepdims=True)


def main(src, out):
    lib = dict(bones=BONES, frames=N, clips={})
    for name, clip, _, want, (lo, hi) in CLIPS:
        b = Bvh(f'{src}/{clip}.bvh')
        J = [b.ix[MAP[k]] for k in BONES]
        if 'rest' not in lib:   # direction each limb points in the source T-pose
            child = {'Arm': 'ForeArm', 'ForeArm': 'Hand', 'Hand': 'LeftHandIndex1', 'UpLeg': 'Leg', 'Leg': 'Foot'}
            lib['rest'] = {}
            for s in ('Left', 'Right'):
                for k, c in child.items():
                    v = b.off[b.ix[s + c]] if k != 'Hand' else b.off[b.ix[s + 'Hand']]
                    lib['rest'][s + k] = (v / np.linalg.norm(v)).round(4).tolist()
        fps = 1 / b.dt
        head = b.heading()
        k = int(fps * .25); ker = np.ones(k) / k                 # smooth heading so hips still sway naturally
        head = np.convolve(np.pad(head, (k // 2, k - k // 2 - 1), 'edge'), ker, 'valid')
        R = rot('Y', -np.degrees(head))[:, None] @ b.R[:, J]
        root = b.P[:, 0]
        vel = np.gradient(root, b.dt, axis=0)
        lv = np.c_[vel[:, 0] * np.cos(head) - vel[:, 2] * np.sin(head), vel[:, 0] * np.sin(head) + vel[:, 2] * np.cos(head)]
        lvs = np.stack([np.convolve(np.pad(lv[:, c], (k // 2, k - k // 2 - 1), 'edge'), ker, 'valid') for c in (0, 1)], 1)
        F = np.c_[R.reshape(b.n, -1), root[:, 1:2] * 6]
        dF = np.gradient(F, axis=0) * fps * .06
        best = (1e9,)
        speed = lvs @ np.array(want, float)
        top = np.percentile(speed, 92)
        for i in range(4, b.n - int(lo * fps) - 4, 2):
            for L in range(int(lo * fps), min(int(hi * fps), b.n - i - 5), 2):
                sp = speed[i:i + L].mean()
                if sp < .72 * top: continue
                c = ((F[i] - F[i + L]) ** 2).sum() + ((dF[i] - dF[i + L]) ** 2).sum() + .6 * (top - sp)
                if c < best[0]: best = (c, i, L)
        c, i, L = best
        # periodic resample; the residual seam error is spread across the loop
        ph = np.arange(N) / N * L
        def at(X, t): a = np.floor(t).astype(int); f = (t - a).reshape((-1,) + (1,) * (X.ndim - 1)); return X[i + a] * (1 - f) + X[i + a + 1] * f
        w = (np.arange(N) / N)
        M = at(R, ph) + (R[i] - R[i + L])[None] * (w - .0)[:, None, None, None]
        U, _, Vt = np.linalg.svd(M); M = U @ Vt
        q = quat(M)
        v = lv[i:i + L].mean(0)
        pos = root[i:i + L + 2] - root[i]
        hy = at(root[:, 1:2], ph)[:, 0] + (root[i, 1] - root[i + L, 1]) * w
        feet = {}
        for s in ('Left', 'Right'):
            f = b.P[:, b.ix[s + 'ToeBase']]; sp = np.linalg.norm(np.gradient(f, b.dt, axis=0), axis=1)
            feet[s] = (at(np.c_[sp, f[:, 1]], ph))
        floor = min(feet[s][:, 1].min() for s in feet)
        con = {s: (feet[s][:, 0] < 1.0) & (feet[s][:, 1] < floor + .06) for s in feet}
        st = np.flatnonzero(con['Left'] & ~np.roll(con['Left'], 1))
        sh = int(st[0]) if len(st) else 0                         # phase 0 = left foot lands
        q, hy = np.roll(q, -sh, 0), np.roll(hy, -sh)
        leg = np.linalg.norm(b.off[b.ix['LeftLeg']]) + np.linalg.norm(b.off[b.ix['LeftFoot']])
        cl = dict(speed=[round(float(-v[0]), 3), round(float(v[1]), 3)], time=round(L / fps, 4), hip=(hy / leg).round(4).tolist(),
                  contact=[''.join('1' if x else '0' for x in np.roll(con[s], -sh)) for s in ('Left', 'Right')],
                  q=(q * 32767).round().astype(int).reshape(-1).tolist())
        lib['clips'][name] = cl
        print(name, clip, 'frames', i, L, 'seam %.3f' % c, 'right/fwd', cl['speed'], 'cycle', cl['time'], cl['contact'])
    # mirrored shuffle
    a = lib['clips']['shuffleR']; Q = np.array(a['q']).reshape(N, len(BONES), 4)
    sw = [BONES.index(k.replace('Left', '#').replace('Right', 'Left').replace('#', 'Right')) for k in BONES]
    m = Q[:, sw] * np.array([1, -1, -1, 1])
    m, hip = np.roll(m, -0, 0), a['hip']
    c0, c1 = a['contact'][1], a['contact'][0]
    sh = next((i for i in range(N) if c0[i] == '1' and c0[i - 1] == '0'), 0)
    lib['clips']['shuffleL'] = dict(speed=[-a['speed'][0], a['speed'][1]], time=a['time'], hip=hip[sh:] + hip[:sh],
                                    contact=[c0[sh:] + c0[:sh], c1[sh:] + c1[:sh]], q=np.roll(m, -sh, 0).reshape(-1).tolist())
    json.dump(lib, open(out, 'w'), separators=(',', ':'))


if __name__ == "__main__": main(*sys.argv[1:])
