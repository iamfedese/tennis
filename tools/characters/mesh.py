"""Mesh helpers: Loop subdivision as a reusable matrix, open-sky shading, and painting data into textures."""
import numpy as np
import scipy.sparse as sp
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def loop(F, n):
    """One round of Loop subdivision. Returns S (new = S @ old, for positions, weights, morphs alike) and the new triangles."""
    m = len(F)
    he = np.r_[F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]; opp = np.r_[F[:, 2], F[:, 0], F[:, 1]]
    e, inv, cnt = np.unique(np.sort(he, 1), axis=0, return_inverse=True, return_counts=True); inv = inv.ravel(); ne = len(e)
    inner = cnt == 2
    r, c, v = [], [], []
    def put(a, b, w): r.append(np.asarray(a)); c.append(np.asarray(b)); v.append(np.broadcast_to(np.asarray(w, float), np.shape(a)).copy())
    # edge points
    k = np.arange(ne)
    for q in (0, 1): put(n + k, e[:, q], np.where(inner, .375, .5))
    use = inner[inv]; put(n + inv[use], opp[use], .125)
    # old points
    rim = np.zeros(n, bool); rim[e[~inner]] = True
    val = np.zeros(n); np.add.at(val, e.ravel(), 1); bv = np.zeros(n); np.add.at(bv, e[~inner].ravel(), 1)
    beta = np.where(val == 3, 3 / 16, 3 / (8 * np.maximum(val, 1)))
    for a, b in ((0, 1), (1, 0)):
        A, B = e[:, a], e[:, b]; ok = ~rim[A]; put(A[ok], B[ok], beta[A[ok]])
        ok = ~inner; put(A[ok], B[ok], .25 / np.maximum(bv[A[ok]], 1))
    put(np.arange(n), np.arange(n), np.where(rim, .75, 1 - beta * val))
    lone = val == 0
    S = sp.csr_matrix((np.concatenate(v), (np.concatenate(r), np.concatenate(c))), (n + ne, n))
    if lone.any(): S = S.tolil(); S[lone.nonzero()[0], lone.nonzero()[0]] = 1; S = S.tocsr()
    ab, bc, ca = n + inv[:m], n + inv[m:2 * m], n + inv[2 * m:]
    F2 = np.concatenate([np.c_[F[:, 0], ab, ca], np.c_[ab, F[:, 1], bc], np.c_[ca, bc, F[:, 2]], np.c_[ab, bc, ca]])
    return S, F2


def loop_corners(U):
    """The same split for values stored per corner (texture coordinates)."""
    a, b, c = U[:, 0], U[:, 1], U[:, 2]; ab, bc, ca = (a + b) / 2, (b + c) / 2, (c + a) / 2
    s = lambda *x: np.stack(x, 1)
    return np.concatenate([s(a, ab, ca), s(ab, b, bc), s(ca, bc, c), s(ab, bc, ca)])


def split(F, U):
    """Corners that share a vertex and a texture spot become one. Returns (source vertex, uv, triangles)."""
    key = np.c_[F.reshape(-1), np.round(U.reshape(-1, 2) * 16384).astype(np.int64)]
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return F.reshape(-1)[first], U.reshape(-1, 2)[first], inv.reshape(-1, 3)


def tree(p, f): return BVHTree.FromPolygons(np.asarray(p).tolist(), np.asarray(f).tolist())


def sky(p, n, trees, rays=28, reach=.45, lift=.003):
    """How much open sky each point sees."""
    g = np.random.default_rng(3).normal(size=(rays, 3)); g /= np.linalg.norm(g, axis=1, keepdims=True)
    out = np.zeros(len(p))
    for i in range(len(p)):
        o = Vector(p[i] + n[i] * lift); hit = 0.
        for d in g + n[i] * 1.02:
            best = reach
            for t in trees:
                r = t.ray_cast(o, Vector(d), best)
                if r[0] is not None: best = min(best, r[3])
            hit += 1 - best / reach
        out[i] = 1 - hit / rays
    return out


def bake(U, vals, size, pad=6):
    """Writes per-corner values (tris x 3 x k) into a texture laid out by U (tris x 3 x 2). Returns image, mask."""
    w, h = size if isinstance(size, tuple) else (size, size)
    k = vals.shape[2]; out = np.zeros((h, w, k), np.float32); ok = np.zeros((h, w), bool)
    Q = U * [w, h] - .5
    lo = np.maximum(np.floor(Q.min(1) - 1), 0).astype(int); hi = np.minimum(np.ceil(Q.max(1) + 1), [w - 1, h - 1]).astype(int)
    for t in range(len(Q)):
        a, b, c = Q[t]; den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(den) < 1e-9 or hi[t, 0] < lo[t, 0] or hi[t, 1] < lo[t, 1]: continue
        X = np.arange(lo[t, 0], hi[t, 0] + 1)[None]; Y = np.arange(lo[t, 1], hi[t, 1] + 1)[:, None]
        l1 = ((b[1] - c[1]) * (X - c[0]) + (c[0] - b[0]) * (Y - c[1])) / den; l2 = ((c[1] - a[1]) * (X - c[0]) + (a[0] - c[0]) * (Y - c[1])) / den; l3 = 1 - l1 - l2
        e = .75 / max(np.sqrt(abs(den)), 1); m = (l1 > -e) & (l2 > -e) & (l3 > -e)
        if not m.any(): continue
        s = np.s_[lo[t, 1]:hi[t, 1] + 1, lo[t, 0]:hi[t, 0] + 1]
        val = l1[..., None] * vals[t, 0] + l2[..., None] * vals[t, 1] + l3[..., None] * vals[t, 2]
        out[s][m] = val[m]; ok[s] |= m
    img, good = out.copy(), ok.copy()
    for _ in range(pad):
        acc = np.zeros_like(img); cnt = np.zeros(good.shape, np.float32)
        for d in ((0, 1), (0, -1), (1, 0), (-1, 0)): acc += np.roll(img * good[..., None], d, (0, 1)); cnt += np.roll(good, d, (0, 1))
        new = (cnt > 0) & ~good; img[new] = acc[new] / cnt[new][:, None]; good |= new
    return img, ok


def relief(h, P, ok, strength=1.):
    """Normal map (xy in 0..1) from a height image in metres; P is the 3D position of every texel, so slopes are true."""
    def slope(ax):
        a, b = np.roll(h, -1, ax), np.roll(h, 1, ax); pa, pb = np.roll(P, -1, ax), np.roll(P, 1, ax)
        sa, sb = np.roll(ok, -1, ax) & ok, np.roll(ok, 1, ax) & ok
        d = np.linalg.norm(np.where(sa[..., None], pa, P) - np.where(sb[..., None], pb, P), axis=2)
        return np.where((d > 1e-6) & (d < .02), (np.where(sa, a, h) - np.where(sb, b, h)) / np.maximum(d, 1e-6), 0)
    sx, sy = -slope(1) * strength, -slope(0) * strength
    l = np.sqrt(sx * sx + sy * sy + 1)
    return np.stack([sx / l * .5 + .5, sy / l * .5 + .5], 2)


def noise3(P, freq, seed=0, octaves=4):
    """Smooth value noise in 3D, so patterns run unbroken across seams."""
    out = np.zeros(P.shape[:-1], np.float32); amp, tot = 1., 0.
    r = np.random.default_rng(seed); T = r.random((64, 64, 64)).astype(np.float32)
    for o in range(octaves):
        q = P * freq * 2 ** o + o * 17.3; i = np.floor(q).astype(int); f = q - i; f = f * f * (3 - 2 * f); v = 0
        for dx in (0, 1):
            for dy in (0, 1):
                for dz in (0, 1):
                    w = (f[..., 0] if dx else 1 - f[..., 0]) * (f[..., 1] if dy else 1 - f[..., 1]) * (f[..., 2] if dz else 1 - f[..., 2])
                    v = v + w * T[(i[..., 0] + dx) & 63, (i[..., 1] + dy) & 63, (i[..., 2] + dz) & 63]
        out += (v - .5) * amp; tot += amp * .5; amp *= .5
    return out / tot
