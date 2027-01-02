"""Cuts real tennis strokes out of the Tennis-MoCap recordings and packs them for the game.

  python build_strokes.py <tennis-mocap/data> ../../web/assets/strokes.json

Source: Tennis-MoCap, Pulgarin-Giraldo et al., CC BY-SA 3.0 (see THIRD_PARTY.md). The output is an
adaptation and carries the same licence. Recordings are named by their place in the sorted folder.

Everything is stored the way the game needs it, independent of the skeleton it is played on. Space: x to the
player's left, y up, z toward the net. Per frame (RATE per second, time 0 = the ball is struck):
  root  hips over the ground, x z, metres, relative to where they are at contact; hip height / leg length
  q     hips, chest, head, racket (y along the racket, z out of the hitting face)
  dir   upper arm and forearm of each side, knee of each side (where it points)
  foot  ankle relative to the hips' ground point, in leg lengths, height above standing; heading; pitch
  two   1 when the free hand holds the racket, and how far up the handle it sits
  down  bit 1 left foot on the ground, bit 2 right foot
"""
import base64, glob, json, os, sys
import numpy as np
from scipy.signal import butter, filtfilt
from scipy.ndimage import gaussian_filter1d
from scipy.interpolate import PchipInterpolator
from scipy.spatial.transform import Rotation as Ro
import bvh as B
from bvh import Bvh, rot
from build_motion import quat

B.SCALE = 0.01
RATE = 100

# racket at contact, [right, up, front]: along the racket, and out of its palm side (the back of the hand leads a backhand)
AIM = dict(forehand=((.93, -.20, .22), (-.10, -.04, 1)), backhand=((-.95, -.16, .22), (-.08, .04, -1)), one=((-.90, -.10, .34), (-.25, .02, -1)),
           slice=((-.90, .22, .25), (-.10, -.24, -1)), chop=((.90, .22, .25), (-.10, .24, 1)), fvolley=((.78, .55, .22), (-.10, .14, 1)), bvolley=((-.78, .52, .25), (-.10, -.14, -1)),
           ready=((-.42, .50, .75), (-.88, .05, -.45)), idle=((-.10, -.80, .55), (-.95, .05, -.1)),
           serve=((.10, .98, .12), (-.06, -.12, 1)), smash=((.10, .96, .16), (-.06, -.20, 1)))


# The markers show the hand, not how far the wrist lets the racket trail. These say where it points at the moments every
# player passes through: [seconds or 'drop', [right, up, front], how much to trust it].
LAG = dict(forehand=((-.085, (.45, -.42, -.80), .75),), chop=((-.16, (.25, .80, -.55), .6),), fvolley=((-.16, (.45, .80, -.35), .6),),
           backhand=((-.085, (-.50, -.38, -.78), .75),), one=((-.10, (-.40, -.20, -.88), .7),), slice=((-.20, (-.10, .72, -.68), .7),), bvolley=((-.18, (-.35, .80, -.45), .6),),
           serve=((-.42, (.30, .90, -.15), .8), ('drop', (.30, -.86, -.35), .85), (.09, (-.10, .05, .99), .5)), smash=((-.42, (.20, .92, -.2), .8), ('drop', (.28, -.86, -.38), .8), (.09, (-.10, .05, .99), .5)))
FRONT = dict(forehand=.30, backhand=.25, one=.36, slice=.40, chop=.42, fvolley=.46, bvolley=.42)  # wrist ahead of the hips at contact

# recording, which swing (strongest first), kind, style
TAKES = [(25, 0, 'forehand'), (13, 0, 'forehand'), (56, 0, 'forehand'), (38, 0, 'forehand'),
         (58, 0, 'backhand'), (27, 1, 'backhand'), (15, 0, 'backhand'), (9, 1, 'one'),
         (28, 0, 'serve'), (59, 0, 'serve'), (16, 0, 'serve'), (39, 0, 'smash'),
         (60, 1, 'fvolley'), (61, 0, 'bvolley'), (61, 0, 'slice'), (60, 1, 'chop')]
LOOPS = [(58, 1720, 100, 'ready'), (61, 1020, 100, 'ready'), (56, 1640, 140, 'ready'), (29, 2376, 200, 'idle'), (64, 2768, 200, 'idle')]  # recording, first frame, length: bouncing on the toes between shots, standing about
SPAN = dict(serve=(-1.45, 1.1), smash=(-1.2, .9))


def low(x, fs, hz):
    b, a = butter(2, hz / (fs / 2)); return filtfilt(b, a, x, axis=0)


def unit(v): return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def frame(y, z):  # columns x y z
    y = unit(np.array(y, float)); x = unit(np.cross(y, z)); return np.stack([x, y, np.cross(x, y)], -1)


def ortho(M):
    U, _, Vt = np.linalg.svd(M); return U @ Vt


class Take:
    def __init__(self, path):
        b = self.b = Bvh(path); fs = 1 / b.dt; self.fs = fs; I = b.ix
        P, R = b.P, b.R
        self.hips = low(.5 * (P[:, I['LeftHip']] + P[:, I['RightHip']]), fs, 8)  # midway between the hip joints
        g = lambda n, hz: low(P[:, I[n]], fs, hz)
        self.sh = {s: g(s + 'Shoulder', 10) for s in ('Left', 'Right')}; self.el = {s: g(s + 'Elbow', 14) for s in ('Left', 'Right')}; self.wr = {s: g(s + 'Wrist', 16) for s in ('Left', 'Right')}
        self.hp = {s: g(s + 'Hip', 8) for s in ('Left', 'Right')}; self.kn = {s: g(s + 'Knee', 10) for s in ('Left', 'Right')}; self.an = {s: g(s + 'Ankle', 10) for s in ('Left', 'Right')}
        sm = lambda n, hz: ortho(low(R[:, I[n]].reshape(b.n, 9), fs, hz).reshape(-1, 3, 3))
        self.R = {n: sm(n, hz) for n, hz in (('Hips', 7), ('Chest', 8), ('Head', 6), ('LeftAnkle', 9), ('RightAnkle', 9), ('RightWrist', 14))}
        self.leg = np.linalg.norm(b.off[I['LeftKnee']]) + np.linalg.norm(b.off[I['LeftAnkle']])
        self.arm = np.linalg.norm(b.off[I['RightElbow']]) + np.linalg.norm(b.off[I['RightWrist']])
        self.floor = {s: np.percentile(self.an[s][:, 1], 3) for s in ('Left', 'Right')}
        v = np.linalg.norm(np.gradient(self.wr['Right'], b.dt, axis=0), axis=1); self.v = v
        a = self.hp['Left'] - self.hp['Right'] + self.sh['Left'] - self.sh['Right']
        yaw = np.arctan2(-a[:, 2], a[:, 0]); calm = v < np.percentile(v, 35)
        self.yaw = np.arctan2(np.median(np.sin(yaw[calm])), np.median(np.cos(yaw[calm])))

    def peaks(self, lo=.55):
        v, top, out = self.v, np.percentile(self.v, 99.3), []
        for i in np.argsort(-v):
            if v[i] < lo * top: break
            if all(abs(i - j) > 1.1 * self.fs for j in out): out.append(int(i))
        return sorted(out)

    def cut(self, kind, near, t0, t1, turn=0.0, aim=None, loop=False):
        fs = self.fs; w = self.wr['Right']
        H = rot('Y', np.array([-np.degrees(self.yaw) + turn]))[0]
        if loop: k = near
        elif kind in ('serve', 'smash'): k = near - 12 + int(np.argmax(w[near - 12:near + 16, 1])); f = unit(self.wr['Right'] - self.el['Right'])[:, 1]; k = k - 2 + int(np.argmax(f[k - 2:k + 6]))
        else:
            k = near - 12 + int(np.argmax(self.v[near - 12:near + 16])); rel = (w - self.hips) @ H.T; back = kind in ('backhand', 'one', 'bvolley', 'slice')
            k += min(range(-22 if back else -6, 5), key=lambda j: abs(rel[k + j, 2] - FRONT[kind]) + .004 * abs(j) + (2 * max(0, .06 - rel[k + j, 0]) if back else 0))
        t = np.arange(round(t0 * RATE), round(t1 * RATE) + 1) / RATE; f = np.clip(k + t * fs, 0, len(w) - 1.001); i = f.astype(int); u = (f - i)[:, None]
        at = lambda X: (X[i] * (1 - u) + X[i + 1] * u) @ H.T
        rt = lambda M: H @ ortho(M[i] * (1 - u[..., None]) + M[i + 1] * u[..., None])
        c = int(np.argmin(np.abs(t))); hips = at(self.hips); Rw = rt(self.R['RightWrist'])
        y, n = aim or AIM[kind]; m = lambda a: np.array([-a[0], a[1], a[2]])
        rk = Rw @ Rw[c].T @ frame(m(y), m(n))
        keys = [(0, np.zeros(3)), (.30, np.zeros(3))]
        hold = frame(m(AIM['ready'][0]), m(AIM['ready'][1]))   # between shots the grip relaxes back to the ready hold
        to = lambda j: Ro.from_matrix(rk[j].T @ hold).as_rotvec()
        if kind != 'serve': keys += [(t[0], to(0)), (-.90, to(int(np.argmin(np.abs(t + .90)))))] + ([] if kind == 'smash' else [(-.62, .25 * to(int(np.argmin(np.abs(t + .62)))))])
        else: keys += [(t[0], np.zeros(3)), (-.85, np.zeros(3))]
        keys += [(.45, .15 * to(int(np.argmin(np.abs(t - .45))))), (t[-1] - .12, to(-12)), (t[-1], to(-1))]
        for when, d, trust in LAG.get(kind, ()):
            if when == 'drop': f0 = unit(at(self.wr['Right']) - at(self.el['Right'])); a = np.where((t > -.2) & (t < -.03))[0]; j = a[np.argmin(f0[a, 2])]; when = float(t[j])
            j = int(np.argmin(np.abs(t - when))); a, b = rk[j, :, 1], unit(m(d)); v = np.cross(a, b); g = np.linalg.norm(v); ang = np.arctan2(g, a @ b) * trust
            keys.append((when, rk[j].T @ (v / max(g, 1e-6)) * ang))
        keys.sort(key=lambda x: x[0])
        if kind in LAG: rk = rk @ Ro.from_rotvec(PchipInterpolator([a for a, _ in keys], np.array([b for _, b in keys]))(t)).as_matrix()
        rk = natural(rk, unit(at(self.wr['Right']) - at(self.el['Right'])), c, not loop)
        q = Ro.from_matrix(rk).as_quat(); q *= np.cumprod(np.r_[1, np.sign((q[1:] * q[:-1]).sum(1))])[:, None]; ease = np.clip((t - .30) / .15, 0, 1)[:, None] * (not loop)  # after the finish nothing in the hand is in a hurry
        q = q * (1 - ease) + gaussian_filter1d(q, 7, axis=0, mode="nearest") * ease; rk = Ro.from_quat(q).as_matrix()
        out = dict(kind=kind, t0=float(t[0]), n=len(t)); F = {}
        F['root'] = np.c_[hips[:, 0] - hips[c, 0], hips[:, 2] - hips[c, 2], (hips[:, 1] - .5 * (self.floor['Left'] + self.floor['Right'])) / self.leg]
        F['q'] = np.stack([quat(rt(self.R['Hips'])), quat(rt(self.R['Chest'])), quat(rt(self.R['Head'])), quat(rk)], 1)
        d = [unit(at(b) - at(a)) for s in ('Left', 'Right') for a, b in ((self.sh[s], self.el[s]), (self.el[s], self.wr[s]))]
        for s in ('Left', 'Right'):
            a, kn, e = at(self.hp[s]), at(self.kn[s]), at(self.an[s]); l = unit(e - a); p = kn - a; p = p - (p * l).sum(1, keepdims=True) * l
            toe = rt(self.R[s + 'Ankle'])[:, :, 2]; d.append(unit(p + .03 * toe))
        F['dir'] = np.stack(d, 1)
        ft, dn = [], np.zeros(len(t), int)
        for j, s in enumerate(('Left', 'Right')):
            e = at(self.an[s]); toe = rt(self.R[s + 'Ankle'])[:, :, 2]; h = e[:, 1] - self.floor[s]
            sp = np.linalg.norm(at(np.gradient(self.an[s], 1 / fs, axis=0))[:, [0, 2]], axis=1)
            dn |= ((sp < .45) & (h < .07)).astype(int) << j
            ft.append(np.c_[(e[:, 0] - hips[:, 0]) / self.leg, h / self.leg, (e[:, 2] - hips[:, 2]) / self.leg, *heading(toe)])
        pf = [np.median(x[:, 4][(dn >> j & 1) > 0]) if (dn >> j & 1).any() else .28 for j, x in enumerate(ft)]
        for j, x in enumerate(ft): x[:, 4] -= pf[j]
        F['foot'] = np.stack(ft, 1)
        gap = at(self.wr['Left']) - at(self.wr['Right']); dist = np.linalg.norm(gap, axis=1)
        F['two'] = np.c_[1 - np.clip((dist - .20) / .14, 0, 1), np.clip((gap * rk[:, :, 1]).sum(1), .09, .34)]
        out['gap'] = dist; out['F'] = F; out['down'] = dn; out['speed'] = float(self.v[k]); out['k'] = k
        out['wrist'] = at(w)[c] - hips[c]
        if kind == 'serve':  # the ball leaves the hand as it passes the shoulder
            up = at(self.wr['Left'])[:, 1] - at(self.sh['Left'])[:, 1]; out['release'] = float(t[np.where((up[:-1] < .05) & (up[1:] >= .05) & (t[:-1] < -.4))[0][-1]])
        return out


# ---- the hand on the racket ----
# The handle lies diagonally across the palm. A wrist bends about 70 degrees back, 55 forward, 35 to either side and no
# further, while the forearm rolls freely. So: limit how far the racket may point from the forearm, then pick the roll
# that keeps the wrist natural in every frame, square to the ball at contact.
DIAG = .85
_t = np.arctan2(DIAG, 1); ACROSS, FINGERS = np.array([np.sin(_t), np.cos(_t), 0]), np.array([-np.cos(_t), np.sin(_t), 0])


def wrist(rk, fore):  # back+/forward- bend, and toward the little finger+/thumb-, radians
    f = np.einsum('...ji,...j->...i', rk, fore); return np.arcsin(np.clip(f[..., 2], -1, 1)), np.arctan2(f @ ACROSS, f @ FINGERS)


def natural(rk, fore, c, fixed=True):
    n = len(rk); y = rk[:, :, 1]; th = np.arccos(np.clip((y * fore).sum(1), -1, 1)); lim = np.clip(th, np.radians(14), np.radians(112))
    ax = np.cross(fore, y); ax /= np.maximum(np.linalg.norm(ax, axis=1, keepdims=True), 1e-6); rk = Ro.from_rotvec(ax * (lim - th)[:, None]).as_matrix() @ rk
    K = 72; ang = np.arange(K) * 2 * np.pi / K; spin = Ro.from_rotvec(ang[:, None] * [0, 1, 0]).as_matrix(); cand = np.einsum('nij,kjl->nkil', rk, spin)
    fl, dv = wrist(cand, np.repeat(fore[:, None], K, 1)); over = lambda x, a, b: np.maximum(0, x - np.radians(b)) + np.maximum(0, np.radians(a) - x)
    dev = (ang + np.pi) % (2 * np.pi) - np.pi; cost = 60 * (over(fl, -45, 60) ** 2 + over(dv, -28, 32) ** 2) + .25 * dev ** 2 + .4 * (fl ** 2 + dv ** 2)
    if fixed: cost[c] += 4000 * dev ** 2; cost[max(0, c - 3):c + 4] += 30 * dev ** 2
    S = 8; best = cost[0].copy(); back = np.zeros((n, K), int)
    for i in range(1, n):
        opt = np.stack([np.roll(best, d) + 22 * (d * 2 * np.pi / K) ** 2 for d in range(-S, S + 1)]); j = opt.argmin(0); back[i] = (np.arange(K) - (j - S)) % K; best = opt.min(0) + cost[i]
    k = np.zeros(n, int); k[-1] = best.argmin()
    for i in range(n - 1, 0, -1): k[i - 1] = back[i, k[i]]
    phi = np.unwrap(ang[k]); phi = low(phi, RATE, 9)
    if fixed: phi += (round(phi[c] / (2 * np.pi)) * 2 * np.pi - phi[c]) * np.exp(-((np.arange(n) - c) / 5.) ** 2)
    return rk @ Ro.from_rotvec(phi[:, None] * [0, 1, 0]).as_matrix()


def heading(toe):  # foot yaw and pitch. With the heel kicked up the toes point straight down and say nothing about yaw: carry it over
    flat = np.hypot(toe[:, 0], toe[:, 2]); y = np.unwrap(np.arctan2(toe[:, 0], toe[:, 2])); i = np.arange(len(y)); ok = (flat > .55) & (toe[:, 1] < .9)
    first = np.arctan2(toe[ok][0, 0], toe[ok][0, 2]); a = np.unwrap(np.arctan2(toe[ok][:, 0], toe[ok][:, 2])); a = first + ((a - first + np.pi / 2) % np.pi - np.pi / 2); a = np.unwrap(a, period=np.pi) # a foot never turns past a quarter between steps
    y = np.interp(i, i[ok], a); return y, np.arctan2(-toe[:, 1], toe[:, 0] * np.sin(y) + toe[:, 2] * np.cos(y))


def files(src): return sorted(glob.glob(src + '/*.bvh'))


COLS = ('root', 'q', 'dir', 'foot', 'two')  # 3 16 18 10 2, then down


def pack(c):
    a = np.concatenate([c['F'][k].reshape(c['n'], -1) for k in COLS] + [c['down'][:, None] / 1000.], 1)
    q = a[:, 3:19].reshape(c['n'], 4, 4)
    for i in range(1, c['n']): q[i][(q[i] * q[i - 1]).sum(1) < 0] *= -1
    a[:, 3:19] = q.reshape(c['n'], 16)
    for j in (3, 8): a[:, 37 + j] = np.unwrap(a[:, 37 + j])
    return np.clip(np.round(a * 8000), -32767, 32767).astype('<i2')


def make(src):
    fs = files(src); T = {}; out = []
    for n, which, kind in TAKES:
        t = T.setdefault(n, Take(fs[n])); pk = sorted(t.peaks(), key=lambda i: -t.v[i]); c = t.cut(kind, pk[which], *SPAN.get(kind, (-1.15, 1.05))); c['take'] = n; out.append(c)
    for n, i, L, kind in LOOPS:
        t = T.setdefault(n, Take(fs[n])); c = t.cut(kind, i, -.2, L / 100 - .01, loop=True); c['take'] = n; c['loop'] = 1; a = pack(c).astype(float); B = 20
        for j in range(B):
            w = (j + 1) / (B + 1); x, y = a[j - B].copy(), a[j].copy()
            for g in range(3, 19, 4): y[g:g + 4] *= np.sign(x[g:g + 4] @ y[g:g + 4]) or 1
            a[j - B, :49] = (x * (1 - w) + y * w)[:49]
        c['packed'] = np.round(a[B:]).astype('<i2'); c['n'] = len(c['packed']); c['t0'] = 0.; out.append(c)
    return out


if __name__ == '__main__':
    clips = make(sys.argv[1])
    out = dict(note='Adapted from Tennis-MoCap (Pulgarin-Giraldo et al., doi 10.1007/978-3-319-52277-7_38). Licence: CC BY-SA 3.0', rate=RATE, scale=8000, cols=dict(root=3, q=16, dir=18, foot=10, two=2, down=1),
               clips=[{**dict(kind=c['kind'], take=c['take'], t0=round(c['t0'], 3), n=c['n'], data=base64.b64encode((c['packed'] if 'packed' in c else pack(c)).tobytes()).decode()), **{k: c[k] for k in ('release', 'loop') if k in c}} for c in clips])
    json.dump(out, open(sys.argv[2], 'w'), separators=(',', ':')); print(os.path.getsize(sys.argv[2]) // 1024, 'KB', [(c['kind'], c['take'], c['k']) for c in clips])
