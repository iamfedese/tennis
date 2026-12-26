"""Builds the game-ready athletes: body, eyes, hair, shoes plus kit draped with Blender's cloth solver.

  pip install bpy numpy pillow
  python build.py <humanforge>/assets/human ../../web/assets [id ...]
"""
import json, os, sys
import numpy as np
import bpy, bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from human import HumanData
from glb import Glb, normals, weld_ids
import kit


def to_bl(p): return np.c_[p[:, 0], -p[:, 2], p[:, 1]]      # y-up to z-up
def from_bl(p): return np.c_[p[:, 0], p[:, 2], -p[:, 1]]


def new_object(name, pos, faces):
    me = bpy.data.meshes.new(name)
    me.from_pydata(to_bl(pos).tolist(), [], faces.tolist())
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    return ob


def read_object(ob, evaluated=False):
    me = (ob.evaluated_get(bpy.context.evaluated_depsgraph_get()) if evaluated else ob).data
    v = np.empty(len(me.vertices) * 3); me.vertices.foreach_get('co', v)
    me.calc_loop_triangles()
    t = np.empty(len(me.loop_triangles) * 3, int); me.loop_triangles.foreach_get('vertices', t)
    return from_bl(v.reshape(-1, 3)), t.reshape(-1, 3)


def components(faces, n):
    p = np.arange(n)
    while True:
        m = p[faces].min(1)
        q = p.copy()
        for k in range(3): np.minimum.at(q, faces[:, k], m)
        q = q[q]
        if (q == p).all(): return p
        p = q


def compact(pos, faces):
    used, inv = np.unique(faces, return_inverse=True)
    return pos[used], inv.reshape(-1, 3), used


def drape(ob, colliders, pin, frames=36, bend=0.6, mass=0.18, tension=18, gravity=1.0, dist=0.004, shrink=0.0):
    g = ob.vertex_groups.new(name='pin')
    for i, w in enumerate(pin):
        if w > 0: g.add([i], float(w), 'REPLACE')
    for c in colliders:
        if not any(m.type == 'COLLISION' for m in c.modifiers):
            c.modifiers.new('c', 'COLLISION')
            c.collision.thickness_outer = 0.004
            c.collision.cloth_friction = 12
    m = ob.modifiers.new('cloth', 'CLOTH')
    s = m.settings
    s.quality, s.mass, s.air_damping = 7, mass, 2.0
    s.tension_stiffness = s.compression_stiffness = tension
    s.shear_stiffness, s.bending_stiffness = tension * .6, bend
    s.vertex_group_mass = 'pin'
    s.effector_weights.gravity = gravity
    s.shrink_min = shrink
    m.collision_settings.distance_min = dist
    m.collision_settings.collision_quality = 4
    m.point_cache.frame_end = frames
    sc = bpy.context.scene
    sc.frame_start, sc.frame_end = 1, frames
    for f in range(1, frames + 1): sc.frame_set(f)
    pos, tri = read_object(ob, True)
    return pos, tri


def smooth_weights(W, faces, it):
    n = len(W)
    e = np.unique(np.sort(np.r_[faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]], 1), axis=0)
    for _ in range(it):
        acc, cnt = W.copy(), np.ones((n, 1))
        for a, b in ((0, 1), (1, 0)):
            np.add.at(acc, e[:, a], W[e[:, b]]); np.add.at(cnt, e[:, a], 1)
        W = acc / cnt
    return W


def dense(j, w, nb):
    W = np.zeros((len(j), nb))
    for k in range(4): np.add.at(W, (np.arange(len(j)), j[:, k]), w[:, k])
    return W


def top4(W):
    j = np.argsort(-W, 1)[:, :4]
    w = np.take_along_axis(W, j, 1)
    return j, w / w.sum(1, keepdims=True)


def nearest(src, dst):
    kd = KDTree(len(src))
    for i, p in enumerate(src): kd.insert(p, i)
    kd.balance()
    return np.array([kd.find(p)[1] for p in dst])


def finish(p, t, weight, under, gap=.004):
    """Press the garment: iron out simulation crumple, true up the hems, then lift it clear of what is below."""
    p = p.copy(); n = len(p)
    he = np.sort(np.r_[t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]], 1)
    e, cnt = np.unique(he, axis=0, return_counts=True)
    b = e[cnt == 1]; rim = np.zeros(n, bool); rim[b] = True
    inner = e[~(rim[e[:, 0]] & rim[e[:, 1]])]

    def avg(x, ed, mask):
        acc, c = np.zeros_like(x), np.zeros((n, 1))
        for i, j in ((0, 1), (1, 0)): np.add.at(acc, ed[:, i], x[ed[:, j]]); np.add.at(c, ed[:, i], 1)
        return np.where((c > 0) & mask[:, None], acc / np.maximum(c, 1), x)
    kd = KDTree(int(rim.sum()))
    for i in np.flatnonzero(rim): kd.insert(p[i], int(i))
    kd.balance()
    weight = np.maximum(weight, np.clip(1.5 - np.array([kd.find(q)[2] for q in p]) / .035, 0, 1))
    for it in range(44):
        lam = .55 if it % 2 == 0 else -.57
        if it < 36: p += (avg(p, b, rim) - p) * (.5 if it % 2 == 0 else -.3)
        p += (avg(p, inner, ~rim) - p) * lam * weight[:, None]
    for tr in under:
        for i in range(n):
            q, nn, _, d = tr.find_nearest(Vector(p[i]), .05)
            if q is None: continue
            h = (Vector(p[i]) - q).dot(nn)
            if h < gap: p[i] += np.array(nn) * (gap - h)
    return p


def cut_from_body(pos, faces, lo, hi, keep):
    """Clean, level hems: slice the body between two heights."""
    ob = new_object('cut', pos, faces[keep[faces].all(1)])
    bm = bmesh.new(); bm.from_mesh(ob.data)
    for h, d in ((lo, -1), (hi, 1)):
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, h), plane_no=(0, 0, d), clear_outer=True)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(ob.data); bm.free()
    p, t = read_object(ob)
    bpy.data.objects.remove(ob)
    c = components(t, len(p))                       # keep the big piece only
    big = np.bincount(c[t[:, 0]]).argmax()
    p, t, _ = compact(p, t[c[t[:, 0]] == big])
    return p, t


def subdivide(pos, faces, levels=1):
    ob = new_object('s', pos, faces)
    m = ob.modifiers.new('s', 'SUBSURF'); m.levels = levels; m.subdivision_type = 'CATMULL_CLARK'
    p, t = read_object(ob, True)
    bpy.data.objects.remove(ob)
    return p, t


def planar_uv(pos, idx, nor, box):
    """Front half of the texture for +z faces, back half for the rest; splits vertices along the side seam."""
    x0, x1, y0, y1 = box
    front = nor[idx].sum(1)[:, 2] >= 0
    key = idx * 2 + (~front)[:, None]
    used, inv = np.unique(key, return_inverse=True)
    v, back = used // 2, used % 2
    u = (pos[v, 0] - x0) / (x1 - x0) * .5 + back * .5
    return v, np.c_[u, 1 - (pos[v, 1] - y0) / (y1 - y0)], inv.reshape(-1, 3)


def tube(axis_p, axis_d, radius_at, length, rows=6, seg=28, bulge=.003):
    d = axis_d / np.linalg.norm(axis_d)
    a = np.cross(d, [0, 0, 1.]); a /= np.linalg.norm(a); b = np.cross(d, a)
    P, F = [], []
    prof = [(-.0, -.004), (0.02, .003), *[(t, bulge + .003) for t in np.linspace(.12, .88, rows)], (.98, .003), (1, -.004)]
    for t, h in prof:
        for s in range(seg):
            th = 2 * np.pi * s / seg
            dirv = a * np.cos(th) + b * np.sin(th)
            P.append(axis_p + d * t * length + dirv * (radius_at(t, dirv) + h))
    for r in range(len(prof) - 1):
        for s in range(seg):
            q = [r * seg + s, r * seg + (s + 1) % seg, (r + 1) * seg + (s + 1) % seg, (r + 1) * seg + s]
            F += [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]
    return np.array(P), np.array(F)


def build(H, pid, cfg, out):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    P = H.shape(cfg['macro'], cfg['detail'])
    bones = H.bones(P)
    nb = len(bones); bi = {b['name']: i for i, b in enumerate(bones)}
    mh = H.body['_MH'][:, 0].astype(int)
    bpos, bidx = P[mh], H.body['index']
    bj, bw = H.body['JOINTS_0'].astype(int), H.body['WEIGHTS_0']
    bnor = normals(bpos, bidx, mh)
    # welded body for cutting and collisions
    wpos, wf, wu = compact(P, mh[bidx])
    first = {}
    for i, m in enumerate(mh): first.setdefault(m, i)
    wsrc = np.array([first[m] for m in wu])
    WB = dense(bj[wsrc], bw[wsrc], nb)
    body = new_object('body', wpos, wf)
    male = cfg['sex'] == 'm'
    arm = [i for n, i in bi.items() if 'Arm' in n or 'Hand' in n or 'Shoulder' in n]
    armw = WB[:, arm].sum(1)
    knee, hip = bones[bi['LeftLeg']]['head'][1], bones[bi['LeftUpLeg']]['head'][1]
    waist = bones[bi['Spine']]['head'][1] - .025
    k = cfg['kit']
    parts = {}

    # --- shorts, or a pleated skirt over fitted shorts
    lower = armw < .02
    if male:
        lo = knee + .125
        p, t = cut_from_body(wpos, wf, lo, waist + .03, lower)
        p, t = subdivide(p, t)
        n = normals(p, t)
        drop = np.clip((hip + .02 - p[:, 1]) / (hip - lo), 0, 1)
        sidex = np.sign(p[:, 0])
        cx = np.interp(p[:, 1], [knee, hip], [bones[bi['LeftLeg']]['head'][0], bones[bi['LeftUpLeg']]['head'][0]]) * sidex
        cz = np.interp(p[:, 1], [knee, hip], [bones[bi['LeftLeg']]['head'][2], bones[bi['LeftUpLeg']]['head'][2]])
        rad = np.c_[p[:, 0] - cx, np.zeros(len(p)), p[:, 2] - cz]
        rad /= np.maximum(np.linalg.norm(rad, axis=1, keepdims=True), 1e-6)
        inner = np.clip((-rad[:, 0] * sidex) - .2, 0, 1)
        p = p + n * .012 + rad * (.066 * drop * (1 - .6 * inner))[:, None]
        near = nearest(wpos, p)
        pin = np.clip((p[:, 1] - (waist - .05)) / .05, 0, 1)
        dp, df = drape(new_object('shorts', p, t), [body], pin, frames=40, bend=.35, mass=.24, shrink=-.03)
        parts['bottom'] = (dp, df, smooth_weights(WB[near], df, 8))
    else:
        p, t = cut_from_body(wpos, wf, hip - .13, waist + .02, lower)
        p = p + normals(p, t) * .004
        near = nearest(wpos, p)
        parts['under'] = (p, t, smooth_weights(WB[near], t, 2))
        seg, rows, length, pleats = 160, 20, .335, 20
        top = waist + .03
        lv = wpos[lower & (wpos[:, 1] < top + .02) & (wpos[:, 1] > top - .36)]
        G = []
        cz = wpos[lower & (abs(wpos[:, 1] - top) < .03), 2].mean()
        ang = np.arctan2(lv[:, 2] - cz, lv[:, 0]); r = np.hypot(lv[:, 0], lv[:, 2] - cz)
        prev = np.zeros(seg)
        for i in range(rows):
            y = top - length * i / (rows - 1)
            th = 2 * np.pi * np.arange(seg) / seg
            R = np.zeros(seg)
            for s in range(seg):
                da = abs((ang - th[s] + np.pi) % (2 * np.pi) - np.pi)
                q = r[(da < .22) & (abs(lv[:, 1] - y) < .035)]
                R[s] = q.max() if len(q) else prev[s]
            R = np.maximum(R, prev)
            for _ in range(6): R = np.maximum(R, (np.roll(R, 1) + np.roll(R, -1)) / 2 * .5 + R * .5)
            prev = R
            f = i / (rows - 1)
            saw = (th * pleats / (2 * np.pi)) % 1
            pl = np.where(saw < .8, saw / .8, (1 - saw) / .2) - .5
            rr = R + .006 + .030 * f + pl * .024 * min(1, f * 1.6)
            G.append(np.c_[rr * np.cos(th), np.full(seg, y), cz + rr * np.sin(th)])
        p = np.concatenate(G)
        q = [[i * seg + s, i * seg + (s + 1) % seg, (i + 1) * seg + (s + 1) % seg, (i + 1) * seg + s] for i in range(rows - 1) for s in range(seg)]
        t = np.array([[a, b, c] for a, b, c, d in q] + [[a, c, d] for a, b, c, d in q])
        pin = np.clip((p[:, 1] - (top - .05)) / .05, 0, 1)
        dp, df = drape(new_object('skirt', p, t), [body], pin, frames=22, bend=2.0, mass=.14, tension=25)
        f = np.clip((top - .05 - dp[:, 1]) / (length - .05), 0, 1)
        side = np.clip(dp[:, 0] / .12, -1, 1)
        W = np.zeros((len(dp), nb))
        leg = .84 * f ** .7
        W[:, bi['LeftUpLeg']] = leg * (.5 + .5 * side); W[:, bi['RightUpLeg']] = leg * (.5 - .5 * side)
        W[:, bi['Hips']] = 1 - leg
        parts['bottom'] = (dp, df, W)

    # --- shirt: stock tee pattern, loosened and dropped onto the body
    tee = H.proxy('clothes-male_casualsuit06' if male else 'clothes-female_casualsuit01', P)
    tw = weld_ids(tee['pos'], 1e-4)
    keep_first = np.unique(tw, return_index=True)[1]
    tp, tf = tee['pos'][keep_first], tw[tee['index']]
    tf = tf[(tf[:, 0] != tf[:, 1]) & (tf[:, 1] != tf[:, 2]) & (tf[:, 2] != tf[:, 0])]
    comp = components(tf, len(tp))
    tops = max(np.unique(comp[tf[:, 0]]), key=lambda c: tp[comp == c][:, 1].max() + .0001 * (comp == c).sum())
    sel = comp[tf[:, 0]] == tops
    sp, sf, used = compact(tp, tf[sel])
    TW = dense(tee['joints'][keep_first][used], tee['weights'][keep_first][used], nb)
    collar = sp[:, 1].max()
    ease = .010 if male else .005
    chest = np.clip((collar - .06 - sp[:, 1]) / .25, 0, 1)
    hemz = np.clip((sp[:, 1].min() + .16 - sp[:, 1]) / .12, 0, 1) * (np.abs(sp[:, 0]) < .3)
    sp2 = sp + normals(sp, sf) * (ease * (.7 + .3 * chest) + hemz * (.022 if male else .020))[:, None]
    src = sp2.copy()
    sp2, sf2 = subdivide(sp2, sf)
    near = nearest(src, sp2)
    pin = np.clip((sp2[:, 1] - (collar - .085)) / .06, 0, 1)
    dp, df = drape(new_object('shirt', sp2, sf2), [body, new_object('bottomc', *parts['bottom'][:2])], pin, frames=34, bend=.35, mass=.16, shrink=-.02)
    tree = lambda P, T: BVHTree.FromPolygons(P.tolist(), T.tolist())
    low = np.clip((dp[:, 1].min() + .26 - dp[:, 1]) / .16, 0, 1)
    dp = finish(dp, df, (.25 if male else .8) + (.75 if male else .2) * low, [tree(wpos, wf), tree(*parts['bottom'][:2])])
    parts['shirt'] = (dp, df, smooth_weights(TW[near], df, 3))
    hem = np.percentile(dp[:, 1], 1)
    # trousers end just under the shirt: two loose layers in the same place would only fight
    for n in ('bottom', 'under'):
        if n in parts:
            p, t, W = parts[n]
            keep_t = (p[t][:, :, 1] < hem + .045).any(1)
            p, t, u = compact(p, t[keep_t]); parts[n] = (p, t, W[u])

    # --- wristbands
    for s in ('Left', 'Right'):
        a, b = bones[bi[s + 'ForeArm']]['head'], bones[bi[s + 'Hand']]['head']
        d = (b - a) / np.linalg.norm(b - a); L = .062
        o = b - d * (L + .012)
        near_v = wpos[(armw > .5) & (np.linalg.norm(wpos - (o + d * L / 2), axis=1) < .075)]
        rel = near_v - o; tt = rel @ d; perp = rel - tt[:, None] * d; rr = np.linalg.norm(perp, axis=1); un = perp / rr[:, None]

        def radius(t, dirv):
            m = (un @ dirv > .9) & (abs(tt - t * L) < .02)
            return rr[m].mean() if m.any() else .03
        p, t = tube(o, d, radius, L)
        W = np.zeros((len(p), nb)); W[:, bi[s + 'ForeArm']] = 1
        parts['band' + s[0]] = (p, t, W)

    # --- drop skin hidden by cloth, keeping a safety margin at every hem
    covers = [(p, t) for n, (p, t, _) in parts.items() if n in ('shirt', 'bottom', 'under') and not (n == 'bottom' and not male)]
    trees = [BVHTree.FromPolygons(p.tolist(), t.tolist()) for p, t in covers]
    wn = normals(wpos, wf)
    cov = np.array([any(tr.ray_cast(Vector(p + n * .001), Vector(n), .11)[0] is not None for tr in trees) for p, n in zip(wpos, wn)])
    # whatever the rays miss (crotch, armpits) but is plainly deep inside a garment goes too
    skirtless = parts['bottom' if male else 'under'][0][:, 1].min()
    cov |= (armw < .02) & (wpos[:, 1] > skirtless + (.13 if male else .06)) & (wpos[:, 1] < waist + .02)
    cov |= (armw < .30) & (wpos[:, 1] > waist - .02) & (wpos[:, 1] < collar - .15)
    for _ in range(3):
        bad = ~cov[wf].all(1)
        cov = cov.copy(); cov[np.unique(wf[bad])] = False
    shoe = H.proxy('clothes-shoes05', P)
    hidden_mh = np.zeros(len(P), bool); hidden_mh[wu[cov]] = True
    for a, b in shoe['meta'].get('deleteVerts', []): hidden_mh[a:b + 1] = True
    keep = ~hidden_mh[mh[bidx]].any(1)

    g = Glb(); g.skeleton(bones)
    used, inv = np.unique(bidx[keep], return_inverse=True)
    g.mesh('skin', bpos[used], bnor[used], H.body['TEXCOORD_0'][used], inv.reshape(-1, 3), bj[used], bw[used])
    for name, pr in (('eyes', 'eyes-high-poly'), ('brows', f"eyebrows-{cfg['brows']}"), ('lashes', f"eyelashes-{cfg['lashes']}"),
                     ('hair', f"hair-{cfg['hair']}"), ('shoes', 'clothes-shoes05')):
        x = shoe if name == 'shoes' else H.proxy(pr, P)
        g.mesh(name, x['pos'], normals(x['pos'], x['index'], weld_ids(x['pos'], 1e-4)), x['uv'], x['index'], x['joints'], x['weights'])
    info = {}
    for name, (p, t, W) in parts.items():
        n = normals(p, t)
        box = (p[:, 0].min() - .01, p[:, 0].max() + .01, p[:, 1].min() - .01, p[:, 1].max() + .01)
        v, uv, idx = planar_uv(p, t, n, box)
        j, w = top4(W)
        # colour.r = how freely this bit of cloth may lag behind the body at run time
        loose = np.zeros(len(p))
        if name == 'shirt': loose = np.clip((collar - .22 - p[:, 1]) / (collar - .22 - hem), 0, 1) ** 1.5
        if name == 'bottom': loose = np.clip((waist - .04 - p[:, 1]) / (waist - .04 - p[:, 1].min()), 0, 1) ** 1.3
        g.mesh(name, p[v], n[v], uv, idx, j[v], w[v], np.c_[loose, loose, loose, np.ones(len(p))][v])
        info[name] = box
    os.makedirs(f'{out}/players', exist_ok=True)
    g.save(f'{out}/players/{pid}.glb')
    kit.paint(f'{out}/players/{pid}', cfg, info, bones, bi, collar, waist)
    print(pid, 'skin tris', keep.sum(), {n: len(t) for n, (_, t, _) in parts.items()}, os.path.getsize(f'{out}/players/{pid}.glb') // 1024, 'KB', flush=True)


if __name__ == '__main__':
    data, out, *ids = sys.argv[1:]
    roster = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'roster.json')))
    H = HumanData(data)
    for pid in ids or roster: build(H, pid, roster[pid], out)
