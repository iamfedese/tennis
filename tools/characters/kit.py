"""Designs and paints the kit, shoes and skin. Every texel knows its place on the body in metres, so stripes, seams and
stitches follow the garment and never a texture island. Colour goes to *.webp; *_d.webp holds relief (xy) and roughness (b)."""
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import mesh as M


def rgb(h): return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255
def mix(img, col, m): img[...] = img * (1 - m[..., None]) + col * m[..., None]
def edge(d, w=.0009): return np.clip(d / w + .5, 0, 1)          # 1 where d > 0, with a soft edge of w metres
def line(d, w): return edge(w / 2 - np.abs(d))
def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def save(path, img, q=92): Image.fromarray((np.clip(img, 0, 1) * 255 + .5).astype(np.uint8)).save(path, quality=q, method=6)


def grown(c, ok, n=20):
    """Spreads the painted colour past the edge of every island, so no background peeks through at a seam."""
    good = ok.copy(); c = c.copy()
    for _ in range(n):
        acc = np.zeros_like(c); cnt = np.zeros(good.shape, np.float32)
        for d in ((0, 1), (0, -1), (1, 0), (-1, 0)): acc += np.roll(c * good[..., None], d, (0, 1)); cnt += np.roll(good, d, (0, 1))
        new = (cnt > 0) & ~good; c[new] = acc[new] / cnt[new][:, None]; good |= new
    from scipy.ndimage import distance_transform_edt
    i = distance_transform_edt(~good, return_distances=False, return_indices=True); return c[i[0], i[1]]


def unwrap(name, p, t, n, armw, bones, bi, male):
    """Front in the left half, back in the right half; distances follow the cloth around the body, so nothing stretches at the sides."""
    y = p[:, 1]; body = armw < .35; bins = np.linspace(y.min(), y.max(), 24); a = np.zeros(24); b = np.zeros(24); zc = np.zeros(24)
    for i, h in enumerate(bins):
        q = p[body & (np.abs(y - h) < (y.max() - y.min()) / 16)]
        if len(q) < 6: a[i], b[i], zc[i] = (a[i - 1], b[i - 1], zc[i - 1]) if i else (.15, .1, 0); continue
        a[i], b[i] = np.abs(q[:, 0]).max(), max((q[:, 2].max() - q[:, 2].min()) / 2, .02); zc[i] = (q[:, 2].max() + q[:, 2].min()) / 2
    A, B, Z = (np.interp(y, bins, v) for v in (a, b, zc)); quarter = np.pi / 4 * (A + B)
    # one continuous angle around the body, seen from the front and from the back: each triangle takes a side as a whole and runs past the seam if it must, so nothing folds over
    wide = M_smooth(armw, t, len(p)) if name == 'shirt' else 0; mid = Z
    if name != 'shirt' and male:
        hip, knee = bones[bi['LeftUpLeg']]['head'], bones[bi['LeftLeg']]['head']; k = np.clip((hip[1] - y) / (hip[1] - knee[1]), 0, 1); cx = hip[0] + (knee[0] - hip[0]) * k; cz = hip[2] + (knee[2] - hip[2]) * k
        x = np.abs(p[:, 0]) - cx; r = np.hypot(x, p[:, 2] - cz); w = ss(hip[1] - .02, hip[1] - .11, y); rb = np.array([np.median(q) if len(q := r[(np.abs(y - h) < .02)]) else .1 for h in bins]); R = np.interp(y, bins, rb); off = np.pi / 2 * R[y < hip[1] - .08].max() + .035; mid = Z * (1 - w) + cz * w
    def around(sg):
        s = np.arctan2(np.abs(p[:, 0]) / A, sg * (p[:, 2] - Z) / B) / (np.pi / 2) * quarter
        if name == 'shirt': return s * (1 - wide) + (np.abs(p[:, 0]) + quarter - A + .02) * wide
        return s * (1 - w) + (off + np.arctan2(x, sg * (p[:, 2] - cz)) * R) * w if male else s
    sF, sB = around(1), around(-1); flip = np.sign(p[:, 0]); s = np.where(p[:, 2] < mid, sB, sF) * flip
    back = (p[:, 2] - mid)[t].mean(1) < 0
    if name == 'shirt': back = np.where(wide[t].mean(1) > .4, n[t].sum(1)[:, 2] < 0, back)
    side = np.where(p[t][..., 0].mean(1) < 0, -1., 1.)[:, None]; same = np.where(flip[t] == 0, 1, flip[t]) == side   # corners just over the middle keep their own sign
    c = np.where(back[:, None], sB[t], sF[t]) * np.where(same, side, -side)
    lim = np.abs(c).max() + .008; h0, h1 = y.min() - .012, y.max() + .012
    u = (c + lim) / (2 * lim) * .5 + back[:, None] * .5; v = 1 - (y[t] - h0) / (h1 - h0)
    # tailor's measures for every point: along the cloth from the middle, share of the way to the side seam, distance to neck/waist, hem and sleeve edge, sleeve or not
    from scipy.spatial import cKDTree
    e = np.sort(np.r_[t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]], 1); e, c = np.unique(e, axis=0, return_counts=True); rim = np.unique(e[c == 1]); D = np.full((len(p), 3), 9.); q = p[rim]; aw = armw[rim]
    top = q[:, 1] > y.max() - (.14 if name == 'shirt' else .06); xx = np.abs(q[:, 0]); groups = [rim[(aw < .5) & top & (xx < .125)], rim[(aw < .5) & (q[:, 1] < y.min() + .13)], rim[(aw >= .5) & (xx > np.abs(p[:, 0]).max() - .09)]] if name == 'shirt' else [rim[top], rim[~top], []]
    for i, k in enumerate(groups):
        if len(k): D[:, i] = cKDTree(p[k]).query(p)[0]
    frac = np.arctan2(np.abs(p[:, 0]) / A, np.abs(p[:, 2] - Z) / B) / (np.pi / 2); sl = M_smooth(armw, t, len(p)) if name == 'shirt' else np.zeros(len(p))
    return np.stack([u, v], 2), (2048, 1024), np.c_[s, frac, D, sl]


def M_smooth(v, t, n):
    e = np.r_[t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]; v = v.copy()
    for _ in range(10): acc, c = v.copy(), np.ones(n); np.add.at(acc, e[:, 0], v[e[:, 1]]); np.add.at(acc, e[:, 1], v[e[:, 0]]); np.add.at(c, e[:, 0], 1); np.add.at(c, e[:, 1], 1); v = acc / c
    return np.clip(v, 0, 1)


def folds(P, seed, stretch=(1, .45, 1)):
    """Fine creases that are always there, whatever the cloth is doing: ridged noise, longer than it is wide."""
    Q = P * np.array(stretch); w = np.stack([M.noise3(P, 9, seed + k, 2) for k in range(3)], 2) * .05
    a = 1 - np.abs(M.noise3(Q + w, 15, seed + 5, 2)) * 2; b = 1 - np.abs(M.noise3(Q[..., [2, 0, 1]] + w, 27, seed + 9, 2)) * 2
    return np.clip(a, 0, 1) ** 3 * .0011 + np.clip(b, 0, 1) ** 3 * .0004


def text(P, sel, s, x, y, h, back, font=None):
    """Mask of a word printed flat on the front or back of a garment, h metres tall."""
    f = ImageFont.load_default(size=160); im = Image.new('L', (int(f.getlength(s)) + 40, 240)); ImageDraw.Draw(im).text((20, 120), s, fill=255, font=f, anchor='lm', stroke_width=5); a = np.asarray(im, np.float32) / 255
    k = 115 / h; u = (P[..., 0] - x) * k * (-1 if back else 1) + a.shape[1] / 2; v = 120 - (P[..., 1] - y) * k
    # +x is the wearer's left, which is the viewer's right seen from the front
    ok = sel & (u >= 0) & (v >= 0) & (u < a.shape[1] - 1) & (v < 239); out = np.zeros(P.shape[:2], np.float32); out[ok] = a[v[ok].astype(int), u[ok].astype(int)]; return out


def sun(P, x, y, r, sel):
    """The Golden Set mark: half a sun over a net line."""
    dx, dy = P[..., 0] - x, P[..., 1] - y; d = np.hypot(dx, dy); m = edge(r - d) * edge(dy - r * .06)
    for i in range(3): m = np.maximum(m, line(dy + r * (.22 + .3 * i), r * .13) * edge(r * (1.25 - .15 * i) - np.abs(dx)))
    return m * sel


def paint(name, base, cfg, U, Pc, Nc, size, g, Tc):
    k = cfg['kit']; img, ok = M.bake(U, np.concatenate([Pc, Nc, Tc], 2), size); P, N, frac, dneck, dhem, dslv, slv = img[..., :3], img[..., 3:6], img[..., 7], img[..., 8], img[..., 9], img[..., 10], img[..., 11]; back = np.zeros(ok.shape, bool); back[:, size[0] // 2:] = True
    P3 = P.copy(); P = P.copy(); P[..., 0] = img[..., 6] # flat pattern coordinates: x runs along the cloth
    x, y, z = P[..., 0], P[..., 1], P[..., 2]; ax = np.abs(x); B, A, T = rgb(k['base']), rgb(k['accent']), rgb(k['trim']); bi, bones = g['bi'], g['bones']
    seed = sum(map(ord, base[-6:])); h = folds(P3, seed) * (1 if name == 'shirt' else 1.2); rough = np.full(x.shape, .80, np.float32); male = cfg['sex'] == 'm'
    seam = lambda d, w=.0012: h.__isub__(line(d, w) * .0007) if False else None
    def stitch(d, along, dbl=True): # a pressed fold with one or two rows of thread
        nonlocal h
        h = h - line(d, .0016) * .0006
        for o in ((-.0022, .0022) if dbl else (.0022,)): h = h + line(d - o, .0009) * (np.sin(along * 2 * np.pi / .0030) > -.2) * .00045
    if name == 'shirt':
        collar, waist = g['collar'], g['waist']; c = np.ones(x.shape + (3,), np.float32) * B; sh, el = bones[bi['LeftArm']]['head'], bones[bi['LeftForeArm']]['head']; d = (el - sh) / np.linalg.norm(el - sh)
        arm = ss(.42, .52, slv); hem = y[ok].min() + .004; rel = collar - y; des = cfg['design']
        if des == 'sweep':
            q = collar - .215 - 1.9 * x * x; mix(c, A, line(y - q, .046) * (1 - arm)); mix(c, T, line(y - q - .036, .011) * (1 - arm)); mix(c, T, line(y - q + .036, .004) * (1 - arm))
            f = np.clip((q - .05 - y) / .20, 0, 1); mix(c, A * .5 + B * .5, (np.sin((y + ax * .35) * 2 * np.pi / .011) > .55 + f * .5) * (y < q - .05) * (1 - f) * .30 * (1 - arm))
            mix(c, T, edge(.030 - dslv) * arm)
        elif des == 'panel':
            w = .100 - .16 * np.clip(rel - .22, 0, .2) + .10 * np.clip(rel - .42, 0, 1); mix(c, A, edge(ax - w) * edge(rel - .17) * (1 - arm)); mix(c, T, line(ax - w, .005) * edge(rel - .17) * (1 - arm))
            q = (np.abs(((x * 26 + y * 26) % 1) - .5) + np.abs(((x * 26 - y * 26) % 1) - .5)); mix(c, A, edge((np.clip((hem + .20 - y) / .20, 0, 1) - q) * .02) * (1 - arm) * .9); mix(c, A, edge(.018 - dslv) * arm)
        elif des == 'slash':
            u = x * .62 + (y - collar + .24) * .78; mix(c, A, line(u, .020)); mix(c, A, line(u - .024, .006)); mix(c, A, line(u + .022, .003))
            t = M.noise3(P * [1, 1, .4], 7, 3, 3); mix(c, B * 1.9 + .03, line((t * 9 % 1 - .5) * .02, .0022) * .55 * (u < -.03)); mix(c, B * .55, (u > .03) * .8); mix(c, A, edge(.012 - dslv) * arm)
        else:
            f = np.clip((hem + .34 - y) / .32, 0, 1); dots = np.sin(x * 2 * np.pi / .0105) * np.sin(y * 2 * np.pi / .0105) * .5 + .5; sd = ss(.74, .86, frac); mix(c, A, (np.clip((f * 1.25 - dots) * 6, 0, 1) * (1 - sd) + np.clip(f * 1.25 - .1, 0, 1) * sd) * (f > 0) * (1 - arm)); mix(c, A, line(dneck - .026, .006) * (1 - arm)); mix(c, A, edge(.022 - dslv) * arm)
        # breathable panels: rows of tiny holes under the arms and down the spine
        px, py = x / .0042, y / .0042; hole = np.clip((.27 - np.hypot((px + .5 * (np.floor(py) % 2)) % 1 - .5, py % 1 - .5)) * 7, 0, 1); zone = np.maximum(ss(.72, .80, frac) * edge(rel - .16), ss(.055, .04, ax) * back * edge(rel - .10)) * (1 - arm)
        c = c * (1 - .55 * (hole * zone)[..., None]); h = h - hole * zone * .0005
        rib = edge(.017 - dneck) * (1 - arm); mix(c, T if des != 'fade' else A, rib); h = h + rib * (.0009 + .00035 * np.sin(np.arctan2(P3[..., 0], P3[..., 2]) * 170)); stitch(dneck - .019, x * 1.3 + z, False)
        stitch(dhem - .021, x); stitch(dslv - .020, y + P3[..., 2]); stitch(np.where(arm < .5, (1 - frac) * .16, 9.), y, False); stitch(np.where(rel > .02, (slv - .42) * .12, 9.), y + P3[..., 2])
        mark = sun(P, .072, collar - .150, .0135, ~back); mix(c, T if des != 'slash' else A, mark); h = h + mark * .0005
        m = text(P, back & (arm < .5) & (P3[..., 2] < np.median(P3[ok][:, 2]) - .02), cfg['name'].split()[-1].upper(), 0, collar - .120, .030, True); mix(c, A if des in ('slash', 'fade') else T, m); h = h + m * .0003; rough -= m * .15
        m = text(P, ~back & (arm < .5), 'LUMA', -.066, collar - .150, .0125, False); mix(c, T if des != 'slash' else A, m); h = h + m * .0003
    else:
        c = np.ones(x.shape + (3,), np.float32) * rgb(k['bottom']); C = rgb(k['bottomTrim']); lo, hi = y[ok].min() + .004, y[ok].max() - .004; rough[:] = .62
        if male:
            hip = bones[bi['LeftUpLeg']]['head']; out = np.where(y > hip[1] - .06, 1 - frac, 9.); smax = np.array([ax[i][ok[i]].max() if ok[i].any() else 0 for i in range(len(ax))])[:, None]
            rim = ok & (ax > smax - .003); zs = np.polyfit(y[rim], P3[..., 2][rim], 1); side_ = np.abs(P3[..., 2] - np.polyval(zs, y)); leg = np.abs(hip[0]); dside = np.where(np.abs(P3[..., 0]) > leg, side_, 9.) # a straight seam down the outside of the leg
            w = .013 + .015 * np.clip((hi - y) / (hi - lo), 0, 1); mix(c, C, edge(w - dside)); mix(c, C, line(dside - w - .007, .002)); stitch(dside - .0025, y, False); stitch(dhem - .024, x)
            q = dside - .028 - (hip[1] + .055 - y) * .30; pocket = (np.abs(y - hip[1] + .01) < .070) & ~back; h = h - line(np.where(pocket, q, 9.), .003) * .0014; mix(c, c * .55, line(np.where(pocket, q - .001, 9.), .0014) * .7); stitch(np.where(pocket, q - .006, 9.), y, False)
            stitch(np.where((y < hip[1] + .06) & (y > hip[1] - .06), x, 9.), y, False)
        else: mix(c, C, line(dhem - .020, .011)); stitch(dhem - .006, x, False)
        wb = edge(.032 - dneck); h = h + wb * (.0006 + .0005 * np.sin(y * 2 * np.pi / .0055)); mix(c, C if not male else c * .92, wb)
        mark = sun(P3 if male else P, hip[0] * 1.25 if male else .10, lo + .075 if male else lo + .06, .012, ~back); mix(c, C, mark); h = h + mark * .0005
    r = np.random.default_rng(seed); c *= (1 + (r.random(x.shape) - .5) * .05 + M.noise3(P, 60, 2, 2) * .02)[..., None]
    nm = M.relief(h.astype(np.float32), P, ok); c = grown(c, ok); save(f'{base}_{name}.webp', c); save(f'{base}_{name}_d.webp', np.dstack([nm, rough]), 94)


# ---- Shoes --------------------------------------------------------------------------------------------------------------
def shoe_space(p, bones, bi):
    """[0 heel..1 toe, height over the ground, outward from the middle of the foot, ground height] for every vertex."""
    o = np.zeros((len(p), 4))
    for sg in (1, -1):
        m = p[:, 0] * sg > 0; q = p[m]; low = q[:, 1].min(); s = q[q[:, 1] < low + .06]; z0, z1 = s[:, 2].min(), s[:, 2].max(); a, b = bones[bi['LeftFoot' if sg > 0 else 'RightFoot']]['head'], bones[bi['LeftToeBase' if sg > 0 else 'RightToeBase']]['tail']
        t = (q[:, 2] - z0) / (z1 - z0); c = a[0] + (b[0] - a[0]) * np.clip((q[:, 2] - a[2]) / (b[2] - a[2]), -.6, 1.2); o[m] = np.c_[t, q[:, 1] - low, (q[:, 0] - c) * sg, np.full(len(q), low)]
    return o


def welt(t): return .026 + .010 * ss(.45, 0, t) + .006 * ss(.85, 1, t)      # top of the midsole


def shoe_height(f, cfg):
    t, y, lat, _ = f.T; w = welt(t); return ss(w + .002, w - .003, y) * .0042 - np.exp(-((y - w) / .0022) ** 2) * .0016 + np.exp(-((y - .082 - .012 * ss(.3, 0, t)) / .010) ** 2) * (t < .62) * .0022


def paint_shoe(path, cfg, U, foot, Pc):
    k = cfg['kit']; img, ok = M.bake(U, np.concatenate([foot[..., :3], Pc], 2), 1024); t, y, lat = img[..., 0], img[..., 1], img[..., 2]; P = img[..., 3:]
    v, u = np.mgrid[0:1024, 0:1024] / 1024.; sock = ((u > .755) & (v > .84)) | (y > .118); white = np.array([.93, .93, .91], np.float32); A, T = rgb(k['accent']), rgb(k['trim'])
    c = np.ones((1024, 1024, 3), np.float32) * white; h = np.zeros((1024, 1024), np.float32); r = np.full((1024, 1024), .72, np.float32); w = welt(t); up = y - w
    q1, q2 = P[..., 2] / .0030, P[..., 1] / .0030 + lat / .0030; knit = np.sin(q1 * 6.283) * np.sin(q2 * 6.283); h += knit * .00025 * (up > 0); c *= (1 + knit * .05)[..., None]
    guard = edge(.020 + .012 * np.sin(t * 7) + .020 * ss(.72, .95, t) + .030 * ss(.26, .05, t) - up, .0012); mix(c, T if cfg['sex'] == 'm' else A, guard * (up > 0)); h += guard * .0006; r = np.where(guard > .5, .42, r)
    Q = np.stack([(t - .30) * .27, y - .050], 2); fin = sun(Q, 0, 0, .017, lat > .012); mix(c, A if cfg['sex'] == 'm' else T, fin); h += fin * .0005; r = np.where(fin > .5, .4, r)
    panel = edge((.036 + .010 * np.sin(t * 9 + 1)) - up, .0012) * (up > 0) * (t > .12) * (t < .66); h += panel * .0004; c *= (1 - panel * .07)[..., None]
    lace = (t > .40) & (t < .70) & (y > .045) & (np.abs(lat) < .021); lt = np.abs(((t - .40) / .30 * 7 + lat * 12) % 1 - .5) * .036; bar = edge(.0042 - np.abs(lt - .0), .001) * lace; tongue = lace * 1.; mix(c, c * .80, tongue); mix(c, np.array([.97, .97, .95]), bar); h += bar * .0022 + bar * np.sin(P[..., 0] * 2 * np.pi / .0016) * .00012
    eye_ = np.hypot((np.abs(lat) - .0235), ((t - .40) / .30 * 7 % 1 - .5) * .040) ; e_ = edge(.0026 - eye_) * (t > .40) * (t < .70) * (y > .04); mix(c, T, e_); h -= e_ * .0008
    mid = up < 0; mix(c, white * 1.02, mid * 1.); h += mid * np.sin(y * 2 * np.pi / .0065) * .00035 * (y > .008); mix(c, A, line(y - w + .006, .003) * mid); r = np.where(mid, .5, r)
    sole = y < .0075; hb = np.abs(((lat / .011 + np.abs((t * 24) % 1 - .5) * 1.4) % 1) - .5); mix(c, np.array([.42, .20, .12]) if True else T, sole * 1.); h += sole * edge((hb - .2) * .01, .002) * .0018; r = np.where(sole, .8, r)
    rib = np.sin(np.arctan2(lat, P[..., 2] - P[..., 2][sock & ok].mean() if (sock & ok).any() else 0) * 60); cs = np.ones_like(c) * white; mix(cs, A, line(y - .185, .010) * 1.); mix(cs, T, line(y - .172, .004) * 1.); hs = rib * .0005 + np.sin(y * 2 * np.pi / .0024) * .00012
    c = np.where(sock[..., None], cs, c); h = np.where(sock, hs, h); r = np.where(sock, .95, r); c *= (1 + M.noise3(P, 40, 5, 3) * .05)[..., None]
    save(path + '.webp', c); save(path + '_d.webp', np.dstack([M.relief(h, P, ok), r]), 94)


# ---- Skin ---------------------------------------------------------------------------------------------------------------
def paint_skin(base, cfg, root, U, Pc, Nc, hd, eye, male):
    n = 2048; src = Image.open(f"{root}/skins/{cfg['skin']}_2k.webp").convert('RGB'); a = np.asarray(src, np.float32) / 255; img, ok = M.bake(U, np.concatenate([Pc, Nc], 2), n, 8); P, N = img[..., :3], img[..., 3:]
    lum = a @ np.array([.3, .59, .11], np.float32); blur = lambda x, s: np.asarray(Image.fromarray((np.clip(x, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(s)), np.float32) / 255
    fine = lum - blur(lum, 5); y = P[..., 1]; az, el = hd.angles(P); isface = (P[..., 1] > hd.c[1] - .16) & (np.hypot(P[..., 0], P[..., 2] - hd.c[2]) < .135)
    a = a * (1 + fine[..., None] * .8); red = a[..., 0] - a[..., 1]; rb = blur(np.clip(red, 0, 1), 30); lips = np.clip((red - rb - .025) * 22, 0, 1) * isface * (az < 24) * (np.abs(y - (eye[1] - .070)) < .016) * (P[..., 2] > hd.c[2] + .06)
    lips = blur(lips, 2)
    # blood under the skin: uneven, warmer on cheeks, nose, ears, knees and elbows
    blot = M.noise3(P, 38, 11, 3); warm = isface * (np.exp(-(((az - 34) / 16) ** 2 + ((y - eye[1] + .036) / .016) ** 2)) * .8 + np.exp(-((az / 9) ** 2 + ((y - eye[1] + .036) / .011) ** 2)) * .7); v = blot * .035 + warm * .06
    a = a * (1 + np.stack([v * .35, -v * .75, -v * .6], 2))
    if cfg.get('freckles'):
        f = np.clip((M.noise3(P, 260, 7, 2) - .45) * 6, 0, 1) * np.clip(warm * 1.6 + (np.abs(P[..., 0]) > .1) * .25, 0, 1); a = a * (1 - f[..., None] * np.array([.12, .22, .28]) * cfg['freckles'] * 2)
    h = fine * .0013 + M.noise3(P, 520, 21, 2) * .00020 + M.noise3(P, 1300, 22, 1) * .00009
    rough = .50 + .05 * M.noise3(P, 90, 31, 2) - .07 * isface * np.exp(-(az / 26) ** 2) * (y > eye[1] - .06) - .20 * lips + .03 * (~isface)
    st = cfg.get('stubble', 0)
    if male and st:
        jaw = eye[1] - .050 + .042 * ss(35, 78, az) ; m = isface * ss(.012, -.022, y - jaw) * ss(86, 74, az) * ss(-.150, -.128, y - eye[1]) * (1 - np.clip(lips * 1.4, 0, 1)); m = np.maximum(m, isface * np.exp(-(((y - eye[1] + .0535) / .0065) ** 2)) * ss(20, 14, az) * (1 - np.clip(lips * 1.4, 0, 1)))
        d = np.clip(M.noise3(P, 1700, 41, 1) * 1.6 + .1, 0, 1); hair = rgb(cfg['hairColor']); a = a * (1 - (m * st * .20)[..., None]) + hair * (m * st * .12)[..., None]; a = a * (1 - (m * st * d * .30)[..., None]); h += m * d * .00012; rough += m * .06
    mix(a, a * np.array([.97, .80, .80]), lips * .5); a = a * rgb(cfg['skinTint']); a = np.clip(a, 0, 1); a = np.where(ok[..., None], a, a)
    save(base + '_skin.webp', a, 93); save(base + '_skin_d.webp', np.dstack([M.relief(h.astype(np.float32), P, ok), rough]), 94)
