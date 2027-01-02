"""Reads CMU BVH files (cgspeed conversion) and gives global joint rotations and positions, in metres."""
import numpy as np

SCALE = 0.45 / 0.0254 * 0.0254 / 0.45 * 0.0564444  # CMU units are inches / 0.45


def rot(axis, deg):
    a = np.radians(deg); c, s = np.cos(a), np.sin(a); o, l = np.zeros_like(a), np.ones_like(a)
    m = {'X': [[l, o, o], [o, c, -s], [o, s, c]], 'Y': [[c, o, s], [o, l, o], [-s, o, c]], 'Z': [[c, -s, o], [s, c, o], [o, o, l]]}[axis]
    return np.moveaxis(np.array(m), -1, 0)


class Bvh:
    def __init__(self, path):
        tok = open(path).read().split()
        self.names, self.parent, self.off, self.chan, self.end = [], [], [], [], {}
        stack, i = [], 1
        while tok[i] != 'MOTION':
            t = tok[i]
            if t in ('ROOT', 'JOINT'):
                self.names.append(tok[i + 1]); self.parent.append(stack[-1] if stack else -1); self.off.append(None); self.chan.append(None)
                cur = len(self.names) - 1; i += 2
            elif t == 'End': cur = -1 - stack[-1]; i += 2
            elif t == '{': stack.append(cur); i += 1
            elif t == '}': stack.pop(); i += 1
            elif t == 'OFFSET':
                v = np.array(tok[i + 1:i + 4], float) * SCALE
                if stack[-1] >= 0: self.off[stack[-1]] = v
                else: self.end[-1 - stack[-1]] = v
                i += 4
            elif t == 'CHANNELS':
                n = int(tok[i + 1]); self.chan[stack[-1]] = tok[i + 2:i + 2 + n]; i += 2 + n
        n = int(tok[i + 2]); self.dt = float(tok[i + 5])
        w = sum(len(c) for c in self.chan)
        d = np.array(tok[i + 6:], float); d = d[:len(d) // w * w].reshape(-1, w)[1:]  # frame 0 is the T-pose; some files stop early
        self.n = len(d)
        J = len(self.names)
        self.R = np.zeros((self.n, J, 3, 3)); self.P = np.zeros((self.n, J, 3))
        c = 0
        for j in range(J):
            L = np.tile(np.eye(3), (self.n, 1, 1)); T = np.tile(self.off[j], (self.n, 1))
            for ch in self.chan[j]:
                if ch.endswith('position'):
                    T[:, 'XYZ'.index(ch[0])] += d[:, c] * SCALE
                else: L = L @ rot(ch[0], d[:, c])
                c += 1
            p = self.parent[j]
            if p < 0: self.R[:, j], self.P[:, j] = L, T
            else:
                self.R[:, j] = self.R[:, p] @ L
                self.P[:, j] = self.P[:, p] + np.einsum('nij,nj->ni', self.R[:, p], T)
        self.ix = {k: v for v, k in enumerate(self.names)}

    def heading(self):
        """Yaw of the pelvis+shoulders line, radians; 0 = facing +z."""
        a = self.P[:, self.ix['LeftUpLeg']] - self.P[:, self.ix['RightUpLeg']] + self.P[:, self.ix['LeftArm']] - self.P[:, self.ix['RightArm']]
        return np.unwrap(np.arctan2(-a[:, 2], a[:, 0]))
