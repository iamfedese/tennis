"""Paints kit textures. Every pixel knows its place on the body in metres, so stripes follow the garment, not a UV island."""
import numpy as np
from PIL import Image, ImageDraw, ImageFont

SS = 2


def rgb(h): return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], float) / 255


def grid(box, w, h):
    x0, x1, y0, y1 = box
    u = (np.arange(w * SS) + .5) / (w * SS); v = (np.arange(h * SS) + .5) / (h * SS)
    U, V = np.meshgrid(u, v)
    back = U >= .5
    return x0 + (U % .5) * 2 * (x1 - x0), y1 - V * (y1 - y0), back


def mix(img, col, m): img[...] = img * (1 - m[..., None]) + col * m[..., None]


def finish(img, path):
    h, w, _ = img.shape
    im = Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8)).resize((w // SS, h // SS), Image.LANCZOS)
    im.save(path, quality=90)


def weave(img, seed=0):
    r = np.random.default_rng(seed)
    img *= 1 + (r.random(img.shape[:2])[..., None] - .5) * .035


def paint(base, cfg, info, bones, bi, collar, waist):
    k = cfg['kit']
    B, A, T = rgb(k['base']), rgb(k['accent']), rgb(k['trim'])
    X, Y, back = grid(info['shirt'], 1024, 512)
    img = np.ones(X.shape + (3,)) * B
    ax = np.abs(X)
    sh = bones[bi['LeftArm']]['head']; el = bones[bi['LeftForeArm']]['head']
    d = (el - sh)[:2]; d = d / np.linalg.norm(d)
    along = (ax - sh[0]) * d[0] + (Y - sh[1]) * d[1]
    sleeve_end = max(along[(Y > collar - .5)].min(), 0)
    # sleeve hem: where the shirt's outermost point sits along the arm
    x1 = info['shirt'][1] - .01
    reach = (x1 - sh[0]) / max(d[0], .2)
    onarm = (along > .015) & (ax > sh[0] - .01)
    chesty = collar - .19
    # sweep across the chest
    curve = chesty - .10 * (ax / .2) ** 1.6
    band = lambda c, w: np.clip((w / 2 - np.abs(Y - c)) / .0012 + .5, 0, 1)
    if cfg['sex'] == 'm':
        mix(img, A, band(curve, .046) * ~onarm)
        mix(img, T, band(curve - .036, .012) * ~onarm)
    else:
        side = np.clip((ax - (.105 - .10 * (Y - (collar - .42)) * (Y < collar - .22))) / .0015, 0, 1)
        mix(img, A, side * (Y < collar - .20) * ~onarm)
        mix(img, T, np.clip((.003 - np.abs(ax - .100)) / .001, 0, 1) * (Y < collar - .21) * ~onarm)
    mix(img, A, np.clip((along - (reach - .042)) / .0012, 0, 1) * onarm)
    mix(img, T, np.clip((.004 - np.abs(along - (reach - .046))) / .001, 0, 1) * onarm)
    mix(img, img * .94, (np.abs(along - .0) < .0012) * (ax > sh[0] - .06) * 1.)
    # collar rib
    cz = np.hypot(X, (Y - (collar + .01)) * 1.1)
    mix(img, T, np.clip((.092 - cz) / .0015, 0, 1) * ~onarm)
    # stitched hem
    mix(img, img * .86, np.clip((.0008 - np.abs(Y - (info['shirt'][2] + .034))) / .0005, 0, 1) * ~onarm)
    weave(img)
    im = Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8))
    dr = ImageDraw.Draw(im)
    x0, x1b, y0, y1 = info['shirt']
    W, Hh = im.size
    px = lambda x, y, b=0: ((x - x0) / (x1b - x0) * W / 2 + b * W / 2, (y1 - y) / (y1 - y0) * Hh)
    s = W / 2 / (x1b - x0)
    # crest: a small sun over a net line - the Golden Set mark
    cx, cy = px(.075, collar - .135)
    c = tuple((T * 255).astype(int)); r = .011 * s
    dr.pieslice([cx - r, cy - r, cx + r, cy + r], 180, 360, fill=c)
    for i in range(3): dr.line([cx - r * 1.25, cy + r * (.22 + .3 * i), cx + r * 1.25, cy + r * (.22 + .3 * i)], fill=c, width=max(2, int(s * .0016)))
    name = cfg['name'].split()[-1].upper()
    f = ImageFont.load_default(size=.036 * s)
    ink = tuple(((T if cfg['sex'] == 'm' or k['trim'] != '#ffffff' else A) * 255).astype(int))
    tx, ty = px(0, collar - .105, 1)
    t = Image.new('L', (W, Hh)); ImageDraw.Draw(t).text((tx, ty), name, fill=255, font=f, anchor='mm', stroke_width=1)
    cut = t.crop((W // 2, 0, W, Hh)).transpose(Image.FLIP_LEFT_RIGHT)      # seen from behind
    m = Image.new('L', (W, Hh)); m.paste(cut, (W // 2 + int(2 * (tx - W / 2) - W / 2), 0))
    im.paste(ink, (0, 0), m)
    finish(np.asarray(im, float) / 255, base + '_shirt.webp')

    X, Y, back = grid(info['bottom'], 1024, 512)
    img = np.ones(X.shape + (3,)) * rgb(k['bottom']); C = rgb(k['bottomTrim'])
    lo, hi = info['bottom'][2] + .01, info['bottom'][3] - .01
    if cfg['sex'] == 'm':
        w = np.interp(Y, [lo, hi], [info['bottom'][1] - .03, info['bottom'][1] - .075])
        mix(img, C, np.clip((np.abs(X) - w) / .0012, 0, 1))
        mix(img, img * .85, np.clip((.0008 - np.abs(Y - (lo + .022))) / .0005, 0, 1))
        mix(img, img * .88, (Y > hi - .035) * 1.)
    else:
        mix(img, C, np.clip((.007 - np.abs(Y - (lo + .020))) / .001, 0, 1))
        mix(img, C, (Y > hi - .032) * 1.)
    weave(img, 1)
    finish(img, base + '_bottom.webp')
