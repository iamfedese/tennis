"""Models the two arenas and bakes their light with Blender's Cycles: sun or floodlights, sky, and every bounce between
clay, walls, stands and roof. Writes geometry + one light map + the light each spectator sits in.

  python build.py clay|hard <folder with skies> ../../web/assets/arena [samples]

Skies: abandoned_tank_farm_02 and the_sky_is_on_fire from HDRI Haven (CC0). Y is up, metres, z runs along the court."""
import json, os, sys
import numpy as np
import bpy
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
KEY, SRC, OUT, *REST = sys.argv[1:]; SPP = int(REST[0]) if REST else 160; NIGHT = KEY == 'hard'; os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(5); LW, LH = 4096, 3072; PI = np.pi
AX, AZ, R0 = 9.7, 18.7, 2.6; CX, CZ = AX - R0, AZ - R0

ALBEDO = dict(ground=(.36, .13, .07) if not NIGHT else (.02, .075, .20), wall=(.015, .055, .035) if not NIGHT else (.012, .02, .055), stone=(.50, .43, .34) if not NIGHT else (.20, .21, .235), step=(.56, .49, .40) if not NIGHT else (.27, .28, .30), nose=(.72, .68, .58) if not NIGHT else (.62, .52, .12),
              dark=(.03, .03, .035), metal=(.55, .55, .56) if not NIGHT else (.12, .13, .16), canvas=(.80, .77, .70), roof=(.10, .105, .12), soffit=(.42, .43, .46), board=(.03, .08, .06) if not NIGHT else (.02, .03, .09), ribbon=(.05, .08, .07), seat=(.05, .16, .11) if not NIGHT else (.025, .04, .14))
EMIT = dict(board=(.10, .16, .34) if NIGHT else None, ribbon=(.35, .55, 1.3) if NIGHT else None, lamp=(90, 95, 105), strip=(2.6, 3.4, 5.2)); ALBEDO.update(lamp=(.5, .5, .5), strip=(.5, .5, .5))


class Patches:
    """Everything is a grid of points with its own rectangle in the light map."""
    def __init__(self): self.g = []
    def grid(self, mat, P, uv=None, texel=.045, flip=False):
        P = np.asarray(P, float); m, n = P.shape[:2]
        du, dv = np.linalg.norm(np.diff(P, axis=1), axis=2), np.linalg.norm(np.diff(P, axis=0), axis=2)
        s = np.c_[np.zeros(m), np.cumsum(du, 1)].mean(0); t = np.r_[np.zeros((1, n)), np.cumsum(dv, 0)].mean(1)
        if uv is None: uv = np.stack(np.meshgrid(s, t), 2)
        self.g.append(dict(mat=mat, P=P, uv=np.asarray(uv, float), s=s, t=t, texel=texel, flip=flip))
    def quad(self, mat, a, b, c, d, **k): self.grid(mat, [[a, b], [d, c]], **k)
    def box(self, mat, lo, hi, texel=.05, skip=(), yaw=0, at=(0, 0, 0)):
        (x0, y0, z0), (x1, y1, z1) = lo, hi; c, s = np.cos(yaw), np.sin(yaw)
        def p(x, y, z): return (at[0] + x * c + z * s, at[1] + y, at[2] - x * s + z * c)
        F = dict(px=(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1)), nx=(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0)), py=(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0)),
                 ny=(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1)), pz=(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)), nz=(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0)))
        for k, f in F.items():
            if k not in skip: self.quad(mat, *f, texel=texel)
    def pack(self):
        """Shelf packing, tallest first; long strips are split over two rows if they do not fit."""
        for q in self.g: q['w'] = int(np.clip(np.ceil(q['s'][-1] / q['texel']), 2, LW - 6)); q['h'] = int(np.clip(np.ceil(q['t'][-1] / q['texel']), 2, 900))
        x = y = shelf = 0
        for q in sorted(self.g, key=lambda q: (-q['h'], -q['w'])):
            w, h = q['w'] + 4, q['h'] + 4
            if x + w > LW: x, y, shelf = 0, y + shelf, 0
            q['x'], q['y'] = x + 2, y + 2; x += w; shelf = max(shelf, h)
        assert y + shelf <= LH, y + shelf; return y + shelf
    def merge(self, mats):
        P, U, L, F, n = [], [], [], [], 0
        for q in self.g:
            if q['mat'] not in mats: continue
            a, b = q['P'].shape[:2]; P.append(q['P'].reshape(-1, 3)); U.append(q['uv'].reshape(-1, 2)); s, t = q['s'] / max(q['s'][-1], 1e-9), q['t'] / max(q['t'][-1], 1e-9)
            lu, lv = np.meshgrid(q['x'] + .5 + s * (q['w'] - 1), q['y'] + .5 + t * (q['h'] - 1)); L.append(np.stack([lu / LW, lv / LH], 2).reshape(-1, 2))
            i = np.arange(a * b).reshape(a, b); A, B, C, D = i[:-1, :-1].ravel(), i[:-1, 1:].ravel(), i[1:, 1:].ravel(), i[1:, :-1].ravel(); f = np.r_[np.c_[A, B, C], np.c_[A, C, D]]; F.append((f[:, ::-1] if q['flip'] else f) + n); n += a * b
        return np.concatenate(P), np.concatenate(U), np.concatenate(L), np.concatenate(F)


# ---- the bowl: a rounded rectangle that grows with each row -------------------------------------------------------------
NX, NZ, NC = 24, 56, 14
def ring(d):
    r = R0 + d; p, n = [], []
    def side(a, b, k, nn): p.extend(np.array(a) + (np.array(b) - a) * i / k for i in range(k)); n.extend([nn] * k)
    def arc(sx, sz, a0):
        for i in range(NC): a = a0 + i / NC * PI / 2; p.append(np.array([sx * CX + np.sin(a) * r, sz * CZ + np.cos(a) * r])); n.append((np.sin(a), np.cos(a)))
    side((-CX, CZ + r), (CX, CZ + r), NX, (0, 1)); arc(1, 1, 0); side((CX + r, CZ), (CX + r, -CZ), NZ, (1, 0)); arc(1, -1, PI / 2)
    side((CX, -CZ - r), (-CX, -CZ - r), NX, (0, -1)); arc(-1, -1, PI); side((-CX - r, -CZ), (-CX - r, CZ), NZ, (-1, 0)); arc(-1, 1, PI * 1.5)
    p.append(p[0]); n.append(n[0]); return np.array(p), np.array(n)
NR = 2 * (NX + NZ) + 4 * NC


def strip(S, mat, d0, y0, d1, y1, rows=1, seg=None, **k):
    """A band that runs around the whole bowl, facing the court or up."""
    a, b = ring(d0)[0], ring(d1)[0]; P = np.stack([np.c_[a[:, 0] + (b[:, 0] - a[:, 0]) * t, np.full(NR + 1, y0 + (y1 - y0) * t), a[:, 1] + (b[:, 1] - a[:, 1]) * t] for t in np.linspace(0, 1, rows + 1)])
    parts = [(0, NR // 2), (NR // 2, NR)] if seg is None else seg
    for i, j in parts: S.grid(mat, P[:, i:j + 1], flip=True, **k)


S = Patches(); rows = []; d, y = .9, 1.5
S.grid('ground', [[(x, 0, z) for x in np.linspace(-11, 11, 12)] for z in np.linspace(20, -20, 21)], uv=[[(x, z) for x in np.linspace(-11, 11, 12)] for z in np.linspace(20, -20, 21)], texel=.06)
strip(S, 'wall', 0, 0, 0, .16); strip(S, 'board', 0, .16, 0, 1.28); strip(S, 'wall', 0, 1.28, 0, 1.36); strip(S, 'metal', -.05, 1.36, .14, 1.36); strip(S, 'step', .14, 1.35, .9, 1.35)
def tier(n, rise, run):
    global d, y
    for i in range(n): strip(S, 'stone', d, y - rise, d, y); strip(S, 'step', d, y, d + run, y); rows.append((d, y, run, rise)); d += run; y += rise
tier(15, .42, .82); mid = (d, y)
strip(S, 'stone', d, y - .42, d, y + .12); strip(S, 'metal', d, y + .12, d + .10, y + .12); strip(S, 'step', d + .10, y, d + 2.0, y); d += 2.0 # concourse
doors = [c + o for c, o in ((0, NX // 2), (NX + NC, NZ // 4), (NX + NC, NZ // 2), (NX + NC, 3 * NZ // 4), (NX + 2 * NC + NZ, NX // 2), (2 * NX + 3 * NC + NZ, NZ // 4), (2 * NX + 3 * NC + NZ, NZ // 2), (2 * NX + 3 * NC + NZ, 3 * NZ // 4), (NX, NC // 2), (NX + NC + NZ, NC // 2), (2 * NX + 2 * NC + NZ, NC // 2), (NR - NC, NC // 2))]
gaps = sorted((k - 1, k + 2) for k in doors); seg = []; a0 = 0
for a, b in gaps: seg.append((a0, a)); a0 = b
seg.append((a0, NR)); strip(S, 'stone', d, y, d, y + 2.35, seg=seg); strip(S, 'stone', d, y + 2.35, d, y + 2.75)
Q, _ = ring(d); Q2, _ = ring(d + 3.2)
for a, b in gaps: # tunnels to the concourse
    p, q, r, s = Q[a], Q[b], Q2[b], Q2[a]; h = y + 2.35; f = lambda v, yy: (v[0], yy, v[1])
    S.quad('dark', f(s, y), f(r, y), f(r, h), f(s, h), flip=True); S.quad('stone', f(p, y), f(s, y), f(s, h), f(p, h), flip=True); S.quad('stone', f(r, y), f(q, y), f(q, h), f(r, h), flip=True); S.quad('step', f(p, y), f(q, y), f(r, y), f(s, y), flip=True); S.quad('stone', f(p, h), f(s, h), f(r, h), f(q, h), flip=True)
ribbon = (d - .02, y + 2.42); strip(S, 'ribbon', d - .04, y + 2.40, d - .04, y + 3.35); y += 3.35; strip(S, 'metal', d - .04, y, d + .1, y); strip(S, 'step', d + .1, y - .1, d + .9, y - .1); d += .9; tier(13, .56, .84)
back = (d, y); strip(S, 'stone', d, y - .56, d, y + 2.4); strip(S, 'stone', d, y + 2.4, d + .5, y + 2.4)


# ---- seats, aisles, people ----------------------------------------------------------------------------------------------
def aisle(t): return abs(((t + 60) % 7) - 3.5) > 3.05
seats = []
for i, (rd, ry, run, rise) in enumerate(rows):
    r = R0 + rd + run * .62
    for t in np.arange(-CZ + .3, CZ, .54):
        if not aisle(t): seats += [(CX + r, ry, t, -PI / 2, i), (-CX - r, ry, t, PI / 2, i)]
    for t in np.arange(-CX + .3, CX, .54):
        if not aisle(t + 3.5): seats += [(t, ry, -CZ - r, 0, i), (t, ry, CZ + r, PI, i)]
    for sx, sz, a0 in ((1, 1, 0), (1, -1, PI / 2), (-1, -1, PI), (-1, 1, PI * 1.5)):
        n = int(r * PI / 2 / .55)
        for k in range(1, n):
            u = k / n
            if abs(u - .5) * r < .45: continue
            a = a0 + u * PI / 2; seats.append((sx * CX + np.sin(a) * r, ry, sz * CZ + np.cos(a) * r, a + PI, i))
    # half steps in every aisle, with a painted edge
    r2 = R0 + rd
    for t in np.arange(-63, 64, 7.):
        for sgn in (1, -1):
            if abs(t) < CZ - .3:
                S.box('step', (-.44, -rise, 0), (.44, -rise / 2, .36), at=(sgn * (CX + r2), ry, t), yaw=-sgn * PI / 2, skip=('nz', 'ny'), texel=.09); S.box('nose', (-.44, -rise / 2, .30), (.44, -rise / 2 + .004, .361), at=(sgn * (CX + r2), ry, t), yaw=-sgn * PI / 2, skip=('nz', 'ny', 'px', 'nx'), texel=.12)
            if abs(t - 3.5) < CX - .3: S.box('step', (-.44, -rise, 0), (.44, -rise / 2, .36), at=(t - 3.5, ry, sgn * (CZ + r2)), yaw=PI if sgn > 0 else 0, skip=('nz', 'ny'), texel=.09); S.box('nose', (-.44, -rise / 2, .30), (.44, -rise / 2 + .004, .361), at=(t - 3.5, ry, sgn * (CZ + r2)), yaw=PI if sgn > 0 else 0, skip=('nz', 'ny', 'px', 'nx'), texel=.12)
seats = np.array(seats); fill = np.where(seats[:, 4] < 15, .95, .86); taken = rng.random(len(seats)) < fill
rails = [] # thin steel tubes: (x,y,z)-(x,y,z), radius
def rail(d_, y_, h, posts=2, bars=(1.,)):
    q = ring(d_)[0]
    for f in bars: rails.extend([(*[q[i][0], y_ + h * f, q[i][1]], *[q[i + 1][0], y_ + h * f, q[i + 1][1]], .018) for i in range(NR)])
    rails.extend([(q[i][0], y_, q[i][1], q[i][0], y_ + h, q[i][1], .015) for i in range(0, NR, posts)])
rail(mid[0] + .05, mid[1] + .12, .85, 2, (1., .5)); rail(rows[15][0] - .82, rows[15][1] - .56, .8, 2, (1., .5)); rail(.06, 1.36, .42, 4)

# ---- roof ---------------------------------------------------------------------------------------------------------------
trusses = [i for i in range(0, NR, 6)]; bd, by = back; lamps = []
if not NIGHT: # tensioned canvas on steel masts
    IN, k_ = bd - 6.0, 7; g = []
    for j, t in enumerate(np.linspace(0, 1, k_)):
        q = ring(IN + (bd + 1.6 - IN) * t)[0]; w = np.abs(((np.arange(NR + 1) / 6) % 1) - .5) * 2; g.append(np.c_[q[:, 0], by + 5.0 - 1.6 * t - (1 - w ** 2) * .55 * np.sin(PI * min(1, t + .12)) - .35 * (1 - t) * (1 - w), q[:, 1]])
    g = np.stack(g)
    for i, j in ((0, NR // 2), (NR // 2, NR)): S.grid('canvas', g[:, i:j + 1], texel=.09, flip=False)
    a, b, c = ring(IN - .1)[0], ring(bd + .3)[0], ring(bd + 1.9)[0]
    for i in trusses:
        A, B, C = (a[i][0], by + 5.05, a[i][1]), (b[i][0], by + 4.3, b[i][1]), (c[i][0], by + 6.6, c[i][1]); rails += [(*A, *B, .06), (B[0], by - 2, B[2], *B, .11), (C[0], by - 2, C[2], *C, .13), (*C, *A, .022), (*B, *C, .05)]
        for f in (.33, .66): m = np.array(A) * f + np.array(B) * (1 - f); n = np.array(A) * f + np.array(C) * (1 - f); rails.append((*m, *n, .02))
else: # a dark aerofoil ring with floodlights on its lip
    IN = bd - 11.5; prof = [(IN, by + 6.4, 'roof'), (IN - .25, by + 6.0, 'soffit'), (IN + .2, by + 5.75, 'soffit'), (bd - 3, by + 4.7, 'soffit'), (bd + 1.2, by + 3.6, 'soffit')]
    strip(S, 'roof', IN - .25, by + 6.0, IN, by + 6.5, texel=.1); strip(S, 'strip', IN - .22, by + 5.95, IN + .02, by + 5.86, texel=.2)
    for (d0, y0, _), (d1, y1, m) in zip(prof[1:], prof[2:]):
        a, b = ring(d0)[0], ring(d1)[0]; P = np.stack([np.c_[a, np.full(NR + 1, y0)][:, [0, 2, 1]], np.c_[b, np.full(NR + 1, y1)][:, [0, 2, 1]]])
        for i, j in ((0, NR // 2), (NR // 2, NR)): S.grid(m, P[:, i:j + 1], texel=.09)
    strip(S, 'roof', IN, by + 6.5, bd + 1.4, by + 5.6, texel=.25); strip(S, 'stone', bd + 1.0, by - 2, bd + 1.0, by + 3.7, texel=.15)
    q, n = ring(IN + .9)
    for i in range(1, NR, 2):
        p = np.array([q[i][0], by + 5.42, q[i][1]]); lamps.append(p); aim = np.array([-q[i][0] * .9, -by - 3, -q[i][1] * .72]); aim /= np.linalg.norm(aim); s = np.cross(aim, (0, 1, 0)); s /= np.linalg.norm(s); u = np.cross(s, aim); f = lambda a, b, o=0: tuple(p + s * a + u * b + aim * o)
        S.quad('lamp', f(-.32, -.2, .06), f(.32, -.2, .06), f(.32, .2, .06), f(-.32, .2, .06), texel=.3)
        for a in (((-.36, -.24), (.36, -.24)), ((.36, -.24), (.36, .24)), ((.36, .24), (-.36, .24)), ((-.36, .24), (-.36, -.24))): S.quad('dark', f(*a[0], .07), f(*a[1], .07), f(*a[1], -.2), f(*a[0], -.2), texel=.3)
    a, b = ring(IN + .3)[0], ring(bd + .9)[0]
    for i in trusses: rails += [(a[i][0], by + 5.6, a[i][1], b[i][0], by + 3.6, b[i][1], .07), (b[i][0], by - 2, b[i][1], b[i][0], by + 3.7, b[i][1], .16)]

LH_used = S.pack(); print('light map rows used', LH_used, 'patches', len(S.g), 'seats', len(seats), 'people', taken.sum(), flush=True)

# ---- sky ----------------------------------------------------------------------------------------------------------------
name, SUN, S_I, col = ('the_sky_is_on_fire', None, 0, None) if NIGHT else ('abandoned_tank_farm_02', None, 5.2, np.array([1., .845, .665]))
im = bpy.data.images.load(f'{SRC}/hdris/{name}_2k.hdr'); W, H = im.size; hdr = np.empty(W * H * 4, np.float32); im.pixels.foreach_get(hdr); hdr = hdr.reshape(H, W, 4)[:, :, :3] # row 0 = bottom
v = (np.arange(H) + .5) / H * PI - PI / 2; lum = hdr @ [.21, .72, .07]; w = np.cos(v)[:, None] * (v[:, None] > 0); up = np.sin(np.maximum(v, 0))[:, None] * w * (2 * PI / W) * (PI / H)
pk = np.unravel_index(np.argmax(np.where(v[:, None] > .02, lum, 0)), lum.shape); az = (pk[1] + .5) / W * 2 * PI - PI; el = v[pk[0]]; print('brightest', np.degrees(el), 'lum', lum.max())
want = np.arctan2(.28, -.96) if not NIGHT else np.arctan2(-.95, -.35); roll = int(round((want - az) / (2 * PI) * W)); LIFT = 0 if NIGHT else np.radians(14) # nobody can see the horizon from inside the bowl, so the sky may be tipped to raise the sun
def turn(img, h, top_half=False): # equirect lookup: bottom row first in, any size
    w = img.shape[1]; hh_ = h // 2 + 64 if top_half else h; th = PI / 2 - (np.arange(hh_) + .5) / h * PI; out = np.empty((hh_, 2 * h, 3), np.float32); ph = (np.arange(2 * h) + .5) / (2 * h) * 2 * PI - PI
    ax_ = np.array([-np.sin(want), 0, np.cos(want)]); c_, s_ = np.cos(LIFT), np.sin(LIFT); f0 = np.array([np.cos(want), 0, np.sin(want)])
    for i, t_ in enumerate(th):
        D_ = np.stack([np.cos(t_) * np.cos(ph), np.full(2 * h, np.sin(t_)), np.cos(t_) * np.sin(ph)], 1); a_, b_, k_ = D_ @ f0, D_[:, 1], D_ @ ax_; a2, b2 = a_ * c_ + b_ * s_, b_ * c_ - a_ * s_; q_ = f0 * a2[:, None] + np.array([0, 1, 0]) * b2[:, None] + ax_ * k_[:, None]
        uu = (np.arctan2(q_[:, 2], q_[:, 0]) - (want - az)) / (2 * PI) + .5; vv = np.arccos(np.clip(q_[:, 1], -1, 1)) / PI; x_, y_ = (uu % 1) * w - .5, np.clip(vv * img.shape[0] - .5, 0, img.shape[0] - 1.001); x0, y0 = np.floor(x_).astype(int), np.floor(y_).astype(int); fx, fy = (x_ - x0)[:, None], (y_ - y0)[:, None]
        out[i] = (img[y0, x0 % w] * (1 - fx) + img[y0, (x0 + 1) % w] * fx) * (1 - fy) + (img[y0 + 1, x0 % w] * (1 - fx) + img[y0 + 1, (x0 + 1) % w] * fx) * fy
    return out
raw = hdr[::-1].copy(); hdr = turn(raw, H)[::-1].copy(); lum = hdr @ [.21, .72, .07]; el += LIFT; sun = np.array([np.cos(el) * np.cos(want), np.sin(el), np.cos(el) * np.sin(want)])
clip = 6 * np.median(lum[v > .3]) if not NIGHT else 1e9; sc = np.minimum(1, clip / np.maximum(hdr @ [.21, .72, .07], 1e-6)); hdr = hdr * sc[..., None]
E_sky = (hdr * up[..., None]).sum((0, 1)); gain = (.27 * S_I * sun[1]) / (E_sky @ [.21, .72, .07]) if not NIGHT else .115 / (E_sky @ [.21, .72, .07]); hdr *= gain; print('sky irradiance', E_sky * gain, 'gain', gain, 'sun', sun)
hdr[:H // 2 - 4] = hdr[H // 2 + 6:H // 2 + 20].mean((0, 1)) * .4 # no photographed ground
jpg = Image.open(f'{SRC}/backstops/{name}.jpg').convert('RGB'); J = turn(np.asarray(jpg, np.float32) / 255, 4096, True)
lin = np.where(J <= .04045, J / 12.92, ((J + .055) / 1.055) ** 2.4); sm = np.asarray(jpg.resize((256, 128)), np.float32) / 255; sm = np.where(sm <= .04045, sm / 12.92, ((sm + .055) / 1.055) ** 2.4)[:58] @ [.21, .72, .07]
hh = np.asarray(Image.fromarray(np.minimum(raw @ np.array([.21, .72, .07], np.float32), clip) * gain).resize((256, 128)))[:58]; jg = float(np.median(hh / np.maximum(sm, 1e-3))); print('backdrop gain', jg)
Image.fromarray((np.clip(J, 0, 1) * 255).astype(np.uint8)).save(f'{OUT}/{KEY}_sky.webp', quality=88, method=5)
if not NIGHT: import subprocess; subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'sky.py'), f'{OUT}/{KEY}_sky.webp'], check=True)

# ---- Blender scene ------------------------------------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; sc.render.engine = 'CYCLES'; cy = sc.cycles; cy.device = 'CPU'; cy.max_bounces = 6; cy.diffuse_bounces = 5; cy.sample_clamp_indirect = 8; sc.render.threads_mode = 'AUTO'; cy.use_adaptive_sampling = False
B = lambda p: np.c_[p[:, 0], -p[:, 2], p[:, 1]]
world = bpy.data.worlds.new('w'); sc.world = world; world.use_nodes = True; nt = world.node_tree; env = nt.nodes.new('ShaderNodeTexEnvironment'); ei = bpy.data.images.new('sky', W, H, float_buffer=True, alpha=False); ei.colorspace_settings.name = 'Non-Color'; ei.pixels.foreach_set(np.dstack([hdr, np.ones((H, W))]).astype(np.float32).ravel()); env.image = ei; bg = nt.nodes['Background']; nt.links.new(env.outputs[0], bg.inputs[0]); world.cycles.sampling_method = 'AUTOMATIC'
def material(m):
    k = bpy.data.materials.new(m); k.use_nodes = True; t = k.node_tree; t.nodes.clear(); o = t.nodes.new('ShaderNodeOutputMaterial'); b = t.nodes.new('ShaderNodeBsdfDiffuse'); b.inputs[0].default_value = (*ALBEDO.get(m, (.4, .36, .33)), 1); s = b.outputs[0]
    if m == 'canvas': tr = t.nodes.new('ShaderNodeBsdfTranslucent'); tr.inputs[0].default_value = (.62, .55, .42, 1); mx = t.nodes.new('ShaderNodeMixShader'); mx.inputs[0].default_value = .42; t.links.new(s, mx.inputs[1]); t.links.new(tr.outputs[0], mx.inputs[2]); s = mx.outputs[0]
    if EMIT.get(m): e = t.nodes.new('ShaderNodeEmission'); e.inputs[0].default_value = (*EMIT[m], 1); e.inputs[1].default_value = 1 if m != 'lamp' else 0; ad = t.nodes.new('ShaderNodeAddShader'); t.links.new(s, ad.inputs[0]); t.links.new(e.outputs[0], ad.inputs[1]); s = ad.outputs[0]
    t.links.new(s, o.inputs[0]); return k
def obj(n, P, F, mats, mi=None, uv=None):
    me = bpy.data.meshes.new(n); me.from_pydata(B(P).tolist(), [], F.tolist()); o = bpy.data.objects.new(n, me); sc.collection.objects.link(o)
    for m in mats: me.materials.append(M[m])
    if mi is not None: me.polygons.foreach_set('material_index', mi)
    if uv is not None: me.uv_layers.new(name='LM').data.foreach_set('uv', (uv[F.ravel()] * [1, -1] + [0, 1]).ravel())
    me.update(); return o
mats = list(ALBEDO); M = {m: material(m) for m in mats + ['people']}
LP, LL, LF, LM, n = [], [], [], [], 0
for i, m in enumerate(mats):
    if not any(q['mat'] == m for q in S.g): continue
    p, _, l, f = S.merge([m]); LP.append(p); LL.append(l); LF.append(f + n); LM.append(np.full(len(f), i)); n += len(p)
LP, LL, LF, LM = map(np.concatenate, (LP, LL, LF, LM)); arena = obj('arena', LP, LF, mats, LM, LL)
# stand-ins for seats and spectators, so rows shade each other
cube = np.array([(x, y_, z) for x in (-1, 1) for y_ in (0, 1) for z in (-1, 1)], float); cf = np.array([[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1], [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]])
def boxes(sel, sx, sy, sz, oy, oz):
    c, s = np.cos(sel[:, 3]), np.sin(sel[:, 3]); q = cube * [sx, sy, sz] + [0, oy, oz]; P = np.stack([sel[:, 0, None] + q[:, 0] * c[:, None] + q[:, 2] * s[:, None], sel[:, 1, None] + q[:, 1], sel[:, 2, None] - q[:, 0] * s[:, None] + q[:, 2] * c[:, None]], 2); return P.reshape(-1, 3), (cf[None] + np.arange(len(sel))[:, None, None] * 8).reshape(-1, 3)
obj('seatbacks', *boxes(seats, .22, .40, .02, .42, -.26), ['seat']); obj('torso', *boxes(seats[taken], .17, .46, .10, .44, -.12), ['people']); obj('head', *boxes(seats[taken], .075, .22, .09, .98, -.08), ['people'])
# one tiny card per seat catches the light a spectator gets: facing up-and-to-court, and one facing left/right split is not needed
c, s = np.cos(seats[:, 3]), np.sin(seats[:, 3]); C = np.stack([seats[:, 0] + s * .10, seats[:, 1] + 1.02, seats[:, 2] + c * .10], 1); fwd = np.stack([s, 0 * s, c], 1); side = np.stack([c, 0 * c, -s], 1); nrm = fwd * .75 + [0, .66, 0]; upv = np.cross(nrm, side); PW = 128; e = .012
pp = (C[:, None] + side[:, None] * np.array([-e, e, e, -e])[None, :, None] + upv[:, None] * np.array([-e, -e, e, e])[None, :, None]).reshape(-1, 3); k = np.arange(len(seats)); pf = (np.array([[0, 1, 2], [0, 2, 3]])[None] + k[:, None, None] * 4).reshape(-1, 3); px = np.stack([k % PW, k // PW], 1)[:, None] + np.array([[0, 0], [1, 0], [1, 1], [0, 1]])[None]; probe = obj('probe', pp, pf, ['people'], None, px.reshape(-1, 2) / PW)
if (np.cross(pp[1] - pp[0], pp[2] - pp[0]) @ nrm[0]) < 0: probe.data.flip_normals()
probe.visible_camera = probe.visible_diffuse = probe.visible_shadow = False
if not NIGHT:
    L = bpy.data.lights.new('sun', 'SUN'); L.energy = S_I; L.angle = .012; L.color = col; o = bpy.data.objects.new('sun', L); from mathutils import Vector; o.rotation_euler = Vector((sun[0], -sun[2], sun[1])).to_track_quat('Z', 'Y').to_euler(); sc.collection.objects.link(o)
else:
    from mathutils import Vector
    for p in lamps:
        L = bpy.data.lights.new('f', 'SPOT'); L.energy = 1500; L.spot_size = 1.1; L.spot_blend = 1; L.shadow_soft_size = .25; L.color = (.93, .97, 1); o = bpy.data.objects.new('f', L); aim = np.array([rng.uniform(-7, 7), 0, rng.uniform(-15, 15)]) - p; q = p + aim / np.linalg.norm(aim) * .4; o.location = (q[0], -q[2], q[1]); o.rotation_euler = Vector((aim[0], -aim[2], aim[1])).to_track_quat('-Z', 'Y').to_euler(); sc.collection.objects.link(o)

def bake(ob, w, h, spp, direct_only):
    img = bpy.data.images.new('b', w, h, float_buffer=True, alpha=False); img.colorspace_settings.name = 'Non-Color'
    for m in M.values(): t = m.node_tree; nd = t.nodes.get('BAKE') or t.nodes.new('ShaderNodeTexImage'); nd.name = 'BAKE'; nd.image = img; t.nodes.active = nd
    bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True); bpy.context.view_layer.objects.active = ob; cy.samples = spp; bg.inputs[1].default_value = 0 if direct_only else 1
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT'} if direct_only else {'DIRECT', 'INDIRECT'}, margin=2 if ob is arena else 0, use_clear=True)
    a = np.empty(w * h * 4, np.float32); img.pixels.foreach_get(a); return a.reshape(h, w, 4)[::-1, :, :3].copy()
import time; t0 = time.time()
A = bake(arena, LW, LH, SPP, False); print('all light', round(time.time() - t0), 's', flush=True); D = bake(arena, LW, LH, 12, True) if not NIGHT else bake(arena, LW, LH, 24, True); print('direct', round(time.time() - t0), 's', flush=True)
pa = bake(probe, PW, PW, 300, False); pd = bake(probe, PW, PW, 32, True); print('people', round(time.time() - t0), 's', flush=True)

# ---- write --------------------------------------------------------------------------------------------------------------
Cg = np.maximum(A - D, 0) # indirect is smooth: clean its grain, keep direct shadows sharp
from scipy.ndimage import gaussian_filter
mask = (A.sum(2) > 0).astype(np.float32); own = np.zeros((LH, LW), np.int32)
for i, q in enumerate(S.g): own[q['y']:q['y'] + q['h'], q['x']:q['x'] + q['w']] = i + 1
soft = np.zeros_like(Cg)
for i, q in enumerate(S.g):
    sl = np.s_[q['y']:q['y'] + q['h'], q['x']:q['x'] + q['w']]; b = Cg[sl]; sg = (min(1.2, q['h'] / 14), min(5., q['w'] / 14)); soft[sl] = np.stack([gaussian_filter(b[..., k], sg, mode='nearest') for k in range(3)], 2)
full = soft + D; g = next(q for q in S.g if q['mat'] == 'ground'); sl = np.s_[g['y']:g['y'] + g['h'], g['x']:g['x'] + g['w']]; print('court: ambient', soft[sl].mean((0, 1)), 'direct', D[sl].mean((0, 1)), 'min/max', D[sl][..., 1].min(), D[sl][..., 1].max()); full[sl] = soft[sl]
if NIGHT: np.save('/tmp/court_direct.npy', D[sl])
for i, q in enumerate(S.g): # two pixels of bleed
    x0, y0, x1, y1 = q['x'], q['y'], q['x'] + q['w'], q['y'] + q['h']; full[y0 - 2:y0, x0:x1] = full[y0, x0:x1]; full[y1:y1 + 2, x0:x1] = full[y1 - 1, x0:x1]; full[y0 - 2:y1 + 2, x0 - 2:x0] = full[y0 - 2:y1 + 2, x0:x0 + 1]; full[y0 - 2:y1 + 2, x1:x1 + 2] = full[y0 - 2:y1 + 2, x1 - 1:x1]
HU = (LH_used + 7) // 8 * 8; full = full[:HU]; top = float(np.percentile(full.max(2), 99.9)); Image.fromarray((np.sqrt(np.clip(full / top, 0, 1)) * 255 + .5).astype(np.uint8)).save(f'{OUT}/{KEY}_light.webp', quality=93, method=5)
head = dict(range=top, sky=jg, skyRows=J.shape[0] / (J.shape[1] / 2), sun=sun.round(4).tolist(), sunI=S_I, sunCol=col.tolist() if col is not None else None, albedo={k: v for k, v in ALBEDO.items()}, parts={}, back=[float(x) for x in back], mid=[float(x) for x in mid], ribbon=[float(x) for x in ribbon]); blob = bytearray()
def put(a):
    while len(blob) % 4: blob.append(0)
    o = len(blob); blob.extend(np.ascontiguousarray(a).tobytes()); return [a.dtype.str[1:], o, int(a.size)]
for m in mats:
    if not any(q['mat'] == m for q in S.g): continue
    p, u, l, f = S.merge([m]); l = l * [1, LH / HU]; fn = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]]); N = np.zeros_like(p); [np.add.at(N, f[:, k], fn) for k in range(3)]; N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    head['parts'][m] = dict(p=put(p.astype('f4')), n=put(N.astype('f4')), u=put(u.astype('f4')), l=put(l.astype('f4')), i=put(f.astype('i4'))); print('  ', m, len(f), 'tris')
P1 = pa.reshape(-1, 3)[:len(seats)]; P2 = pd.reshape(-1, 3)[:len(seats)]
if NIGHT: amb, sv = P1, P2.max(1) / max(np.percentile(P2.max(1), 95), 1e-6)
else: nd = np.maximum((nrm / np.linalg.norm(nrm, axis=1, keepdims=True)) @ sun, .05); amb = np.maximum(P1 - P2, 0); sv = np.clip(P2[:, 0] / (S_I * nd / PI), 0, 1)
head['seats'] = put(np.c_[seats[:, :4], taken, sv, amb, seats[:, 4]].astype('f4')); head['rails'] = put(np.array(rails, 'f4')); print('people ambient', amb.mean(0), 'in sun', (sv > .5).mean())
js = json.dumps(head, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4); open(f'{OUT}/{KEY}.bin', 'wb').write(len(js).to_bytes(4, 'little') + js + blob); sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')); from squeeze import squeeze; squeeze(f'{OUT}/' + (KEY) + '.bin'); print('done', [(x, os.path.getsize(f'{OUT}/{x}') // 1024) for x in sorted(os.listdir(OUT)) if x.startswith(KEY)], round(time.time() - t0), 's')
Image.fromarray((np.clip(full / top * 2.2, 0, 1) ** .45 * 255).astype(np.uint8)).resize((1366, HU // 3)).save(f'/tmp/a/lm_{KEY}.png')
