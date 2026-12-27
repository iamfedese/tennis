"""Grows hair strand by strand from the scalp. Each strand is a line of points; the game draws it as a thin ribbon facing the camera."""
import numpy as np
from mathutils import Vector


def unit(v): return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


class Head:
    """Head coordinates: azimuth 0 = nose, 90 = ear; elevation from the middle of the skull."""
    def __init__(self, pos, nor, faces, bone, tree):
        self.pos, self.nor, self.f, self.tree = pos, nor, faces, tree
        h = pos[pos[:, 1] > bone[1] + .03]
        self.top, self.w = h[:, 1].max(), (h[:, 0].max() - h[:, 0].min()) / 2
        self.c = np.array([0, self.top - .098, (h[:, 2].min() + h[:, 2].max()) / 2 - .012])

    def angles(self, p):
        d = p - self.c
        return np.degrees(np.arctan2(np.abs(d[..., 0]), d[..., 2])), np.degrees(np.arctan2(d[..., 1], np.hypot(d[..., 0], d[..., 2])))

    def sample(self, n, density, rng):
        a, b, c = (self.pos[self.f[:, k]] for k in range(3)); area = np.linalg.norm(np.cross(b - a, c - a), axis=1)
        mid = (a + b + c) / 3; area = area * (mid[:, 1] > self.c[1] - .11)
        t = rng.choice(len(self.f), n * 6, p=area / area.sum()); u, v = rng.random((2, len(t))); s = u + v > 1; u[s], v[s] = 1 - u[s], 1 - v[s]
        mix = lambda q: q[self.f[t, 0]] * (1 - u - v)[:, None] + q[self.f[t, 1]] * u[:, None] + q[self.f[t, 2]] * v[:, None]
        p, m = mix(self.pos), unit(mix(self.nor)); keep = rng.random(len(p)) < density(p); return p[keep][:n], m[keep][:n]


def hairline(az, shape):
    """Elevation where hair starts, by azimuth."""
    return np.interp(az, *np.array(shape).T)

MALE = [(0, 39), (18, 40), (34, 38), (46, 33), (58, 26), (66, 6), (72, -14), (82, -16), (88, 2), (100, 14), (112, 4), (122, -14), (140, -28), (180, -36)]
FEMALE = [(0, 39), (18, 39), (34, 34), (48, 26), (60, 12), (70, -6), (78, -10), (86, 4), (100, 13), (112, 4), (124, -14), (142, -30), (180, -38)]


def grow(head, p, n, length, first, comb, seg, lift, gravity=0., curl=None, rng=None, stiff=.5, clump=None, flat=0.):
    """Integrates strands: start along `first`, bend toward `comb(p)`, never sink below `lift` metres over the skin."""
    P = np.zeros((len(p), seg + 1, 3)); P[:, 0] = p - n * .001; d = unit(first); step = length / seg
    for s in range(seg):
        x = P[:, s]; c = comb(x); r = unit(x - head.c); c = unit(c - r * np.maximum((c * r).sum(1), 0)[:, None] * flat) if flat else c; d = unit(d * stiff + c * (1 - stiff) + np.array([0, -gravity, 0])); y = x + d * step[:, None]
        for i in range(len(y)):
            q, m, _, _ = head.tree.find_nearest(Vector(y[i]))
            if q is None: continue
            h = (Vector(y[i]) - q).dot(m); want = lift[i] * min(1, (s + 1) / 2.)
            if h < want: y[i] += np.array(m) * (want - h)
        P[:, s + 1] = y; d = unit(d * .5 + unit(y - x) * .5)
    if clump is not None: # strands gather into locks
        k, pull = clump; from scipy.spatial import cKDTree
        g = rng.choice(len(P), k, replace=False); _, j = cKDTree(P[g, 0]).query(P[:, 0]); t = np.linspace(0, 1, seg + 1)[None, :, None] ** 1.4
        P = P * (1 - pull * t) + P[g][j] * pull * t
    if curl is not None: # corkscrews
        r, turns = curl; t = np.linspace(0, 1, seg + 1); T = unit(np.gradient(P, axis=1)); A = unit(np.cross(T, rng.normal(size=(len(P), 1, 3)))); B = np.cross(T, A)
        ph = rng.random((len(P), 1)) * 6.283 + t[None] * turns * 6.283 * (length / length.max())[:, None]; amp = r * np.minimum(1, t * 4)[None]
        P = P + A * (np.cos(ph) * amp)[..., None] + B * (np.sin(ph) * amp)[..., None]
    return P


def tangent_flow(target, bias=None):
    """Hair combed toward a point, sliding along the skull."""
    def f(x): return unit(target - x + (0 if bias is None else bias))
    return f


def style(kind, head, rng, n, held=False):
    """Returns a list of (points, width in metres, bone name or None) groups plus a per-strand shade."""
    c, top = head.c, head.top; J = lambda s, k: rng.normal(size=(k, 3)) * s
    line = MALE if kind in ('crop', 'swept') else FEMALE
    def density(p):
        az, el = head.angles(p); e = el - hairline(az, line); return np.clip(e / 5 + .22, 0, 1) * (~((az > 80) & (az < 112) & (el < 12) & (np.abs(p[:, 0]) > head.w * .93)))
    p, m = head.sample(n, density, rng); az, el = head.angles(p); e = el - hairline(az, line); k = len(p); out = []
    if kind == 'crop': # faded sides, textured top pushed forward and up
        t = np.clip((el - 22) / 30, 0, 1) ** 1.2; L = .0035 + .008 * np.clip((el + 10) / 45, 0, 1) + .025 * t; L *= rng.uniform(.75, 1.15, k)
        crown = c + [0, .10, -.055]; fwd = unit(p - crown + np.array([0, 0, .02])); front = np.clip((p[:, 2] - c[2] - .035) / .04, 0, 1) * t
        comb = unit(fwd * [1, .4, 1] + np.array([0, -.75, 0]) * (1 - t)[:, None] + np.array([.35, .95, .1]) * front[:, None] + J(.22, k))
        P = grow(head, p, m, L, m * (.35 + .35 * t)[:, None] + comb * .7, lambda x: comb, 6, .0012 + rng.random(k) * .011 * t, .06, rng=rng, stiff=.62, clump=(700, .6)); out.append((P, .00055, None))
    elif kind == 'swept': # straight, longer, falling across from a side parting
        t = np.clip((el - 8) / 30, 0, 1); L = .012 + .030 * np.clip((el + 20) / 40, 0, 1) + .052 * t; L *= rng.uniform(.8, 1.1, k)
        side = np.where(p[:, 0] > .028, 1., -1.); right = np.array([1., 0, 0])
        up = (el > 22)[:, None] & (np.abs(az) < 100)[:, None] & held
        def comb(x):
            r = unit(x - c); s = side[:, None] * right; back = unit(s * .18 + np.array([0, .05, -1.]) + np.array([0, -.5, 0]) * (r[:, 2:3] < -.1)); return np.where(up, back, comb0(x, r, s))
        def comb0(x, r, s): return unit(s * .55 + np.array([0, -.62, 0]) + np.array([0, 0, .55]) * (r[:, 2:3] > .1) - np.array([0, 0, .5]) * (r[:, 2:3] < -.2) - r * .25)
        band = np.exp(-((p[:, 1] - c[1] - .034 - .016 * (p[:, 2] - c[2]) / .09) / .030) ** 2) if held else 0
        P = grow(head, p, m, L, m * (.5 - .4 * np.ones(k) * held)[:, None] + comb(p) * .8 + J(.10, k), comb, 8, .002 + rng.random(k) * .013 * t * (1 - band), .10, rng=rng, stiff=.45, clump=(700, .45), flat=.95); out.append((P, .00055, None))
    else: # tied back
        tie = c + np.array([0, .052, -.088]) if kind == 'pony' else c + np.array([0, .060, -.082])
        d = np.linalg.norm(p - tie, axis=1); L = d * 1.10 + .004
        P = np.zeros((k, 12, 3)); lift = .0025 + rng.random(k) * .006; ts = np.linspace(0, 1, 12)
        for i in range(12): # pulled tight along the skull to the band
            x = p * (1 - ts[i]) + (tie + J(.0055, k)) * ts[i]
            for q in range(k):
                a, b, _, _ = head.tree.find_nearest(Vector(x[q])); h = (Vector(x[q]) - a).dot(b); w = lift[q] * min(1, i / 1.5) * (1 - .3 * ts[i])
                if h < w: x[q] += np.array(b) * (w - h)
            P[:, i] = x
        if kind == 'puff': P += J(.0009, k * 12).reshape(k, 12, 3) * np.minimum(1, ts * 6)[None, :, None] * 1.3
        out.append((P, .00055, None))
        fly = rng.choice(k, 260); q, r = p[fly], m[fly]; out.append((grow(head, q, r, rng.uniform(.015, .05, 260), r * .4 + J(.4, 260), lambda x: unit(tie - x + J(.05, 260)), 7, rng.uniform(.004, .012, 260), .05, rng=rng, stiff=.75), .00035, None))
        if kind == 'pony':
            k2 = int(n * .62); a = rng.random(k2) * 6.283; rr = np.sqrt(rng.random(k2)); seg = 16; ts = np.linspace(0, 1, seg + 1); LL = .31 * rng.uniform(.72, 1.03, k2)
            wave = rng.normal(size=(k2, 1)) * .004
            r0 = .011 + .020 * np.sin(np.clip(ts * 1.25, 0, 1) * np.pi) ** .8 * (1 - .55 * ts)
            base = tie + np.stack([0 * ts, .020 * np.sin(ts * 3.0) - .27 * ts ** 1.5, -.016 - .052 * np.sin(np.minimum(ts * 2.2, 1.57)) + .012 * ts], 1)
            f = (ts[None] * (LL / .31)[:, None]); idx = f * seg; i0 = np.minimum(idx.astype(int), seg - 1); w = (idx - i0)[..., None]; cen = base[i0] * (1 - w) + base[i0 + 1] * w; rad = r0[i0] * (1 - w[..., 0]) + r0[i0 + 1] * w[..., 0]
            P = cen + np.stack([np.cos(a)[:, None] * rr[:, None] * rad * 1.05, np.zeros((k2, seg + 1)), np.sin(a)[:, None] * rr[:, None] * rad], 2)
            P[..., 0] += wave * np.sin(ts * 9)[None]; P += J(.0006, k2 * (seg + 1)).reshape(P.shape) * ts[None, :, None] * 2
            out.append((P, .0006, 'Tail')); out.append(('tail', base))
        else: # a cloud of curls
            k2 = int(n * .8); d = unit(rng.normal(size=(k2, 3)) + [0, .1, -.55]); o = tie + np.array([0, .004, -.012]); L = rng.uniform(.045, .070, k2)
            seg = 14; ts = np.linspace(0, 1, seg + 1); P = o + d[:, None] * (ts[None] ** .85 * L[:, None])[..., None]; P[..., 1] -= (ts ** 2 * .012)[None]
            T = d[:, None]; A = unit(np.cross(T, rng.normal(size=(k2, 1, 3)))); B = np.cross(T, A); ph = rng.random((k2, 1)) * 6.283 + ts[None] * 6.283 * 3.2; amp = .0042 * np.minimum(1, ts * 3)[None]
            P = P + A * (np.cos(ph) * amp)[..., None] + B * (np.sin(ph) * amp)[..., None]; out.append((P, .0006, 'Tail')); out.append(('tail', np.array([o, o + [0, 0, -.03], o + [0, -.004, -.06]])))
    return out, dict(tie=None if kind in ('crop', 'swept') else tie, density=density)


def ribbons(P, width, rng, root=0.):
    """Strands -> ribbon vertices: position, tangent, (side, along, random, width in mm)."""
    k, s, _ = P.shape; T = unit(np.gradient(P, axis=1)); r = rng.random((k, 1)); a = np.linspace(0, 1, s)[None].repeat(k, 0)
    pos = np.repeat(P.reshape(-1, 3), 2, 0); tan = np.repeat(T.reshape(-1, 3), 2, 0); side = np.tile([-1., 1.], k * s)
    par = np.c_[side, np.repeat(np.maximum(a, root).ravel(), 2), np.repeat(r.repeat(s, 1).ravel(), 2), np.full(len(pos), width * 1000)]
    i = (np.arange(k)[:, None] * s + np.arange(s - 1)[None]).ravel() * 2
    return pos, tan, par, np.concatenate([np.c_[i, i + 1, i + 2], np.c_[i + 1, i + 3, i + 2]])
