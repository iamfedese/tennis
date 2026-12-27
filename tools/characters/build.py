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
import kit, mesh as M, strands as ST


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
    names = [b['name'] for b in bones]
    for sd in ('Left', 'Right'): # the forearm rolls between elbow and wrist
        f, w = names.index(sd + 'ForeArm'), names.index(sd + 'Hand')
        bones.append(dict(name=sd + 'ForeArmRoll', parent=f, head=bones[f]['head'], tail=bones[w]['head']))
    tail0 = len(bones)
    if cfg['style'] in ('pony', 'puff'):
        for q in range(5): bones.append(dict(name=f'Tail{q}', parent=names.index('Head') if q == 0 else tail0 + q - 1, head=bones[names.index('Head')]['head'], tail=bones[names.index('Head')]['head']))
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
    for sd in ('Left', 'Right'):
        f, w = bones[bi[sd + 'ForeArm']], bones[bi[sd + 'Hand']]; ax = w['head'] - f['head']
        g = np.clip(((wpos - f['head']) @ ax) / (ax @ ax), 0, 1) * WB[:, bi[sd + 'ForeArm']]
        WB[:, bi[sd + 'ForeArmRoll']] += g; WB[:, bi[sd + 'ForeArm']] -= g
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
    sp2, sf2 = subdivide(sp2, sf, 0)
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
        W = np.zeros((len(p), nb)); W[:, bi[s + 'ForeArmRoll']] = .8; W[:, bi[s + 'ForeArm']] = .2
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
    # and the armpit: when the arm hangs it squeezes the sleeve and the skin would show through, so drop it well inside the sleeve
    for s_ in ('Left', 'Right'):
        a_, b_ = bones[bi[s_ + 'Arm']]['head'], bones[bi[s_ + 'ForeArm']]['head']; ad = (b_ - a_) / np.linalg.norm(b_ - a_); sp, st, sW = parts['shirt']; sg = np.sign(a_[0]); on = (sW[:, arm].sum(1) > .6) & (np.sign(sp[:, 0]) == sg)
        end = ((sp[on] - a_) @ ad).max(); r_ = wpos - a_; al = r_ @ ad; cov |= (np.sign(wpos[:, 0]) == sg) & (al > -.09) & (al < end - .045) & (r_[:, 1] - al * ad[1] < -.012) & (r_[:, 1] > -.20) & (np.linalg.norm(r_ - al[:, None] * ad, axis=1) < .16)
    shoe = H.proxy('clothes-shoes05', P)
    hidden_mh = np.zeros(len(P), bool); hidden_mh[wu[cov]] = True
    for a, b in shoe['meta'].get('deleteVerts', []): hidden_mh[a:b + 1] = True
    keep = ~hidden_mh[mh[bidx]].any(1)
    kd = f'{out}/players'; os.makedirs(kd, exist_ok=True)
    eyes = H.proxy('eyes-high-poly', P); eye = np.array([0, eyes['pos'][:, 1].mean(), eyes['pos'][:, 2].max()])
    F = np.searchsorted(wu, mh[bidx]); BUV = H.body['TEXCOORD_0'][bidx]                 # welded triangles, corner uvs
    wn = normals(wpos, wf); btree = M.tree(wpos, wf)

    # --- expressions, as offsets of every body vertex
    X = {'blink': {'eye-left-closure': 1, 'eye-right-closure': 1},
         'effort': {'mouth-open': .45, 'mouth-retraction': .7, 'mouth-upward-retraction': .5, 'eye-left-slit': .8, 'eye-right-slit': .8, 'eyebrows-left-down': .8, 'eyebrows-right-down': .8, 'nose-compression': .5, 'neck-platysma': .7},
         'shout': {'mouth-open': 1, 'mouth-elevation': .5, 'mouth-corner-puller': .35, 'eyebrows-left-up': .5, 'eyebrows-right-up': .5, 'eye-left-slit': .3, 'eye-right-slit': .3},
         'smile': {'mouth-corner-puller': .8, 'eye-left-slit': .45, 'eye-right-slit': .45}}
    faces_of = {}
    for n, w in X.items():
        Q = P.copy()
        for q, v in w.items(): i, d = H.morph('expr/' + q); Q[i] += d * v
        faces_of[n] = Q

    # --- skin: one round of smooth subdivision, then split into face and body
    S, F2 = M.loop(F, len(wpos)); U2 = M.loop_corners(BUV); keep2 = np.tile(keep, 4)
    fp = S @ wpos; fW = S @ WB; fn = normals(fp, F2)
    blockers = [btree] + [M.tree(p, t) for n, (p, t, _) in parts.items()] + [M.tree(shoe['pos'], shoe['index'])]
    vis = np.unique(F2[keep2]); ao = np.ones(len(fp)); ao[vis] = M.sky(fp[vis], fn[vis], blockers)
    face = (fW[:, bi['Head']] > .02)[F2].any(1)
    g = Glb(); g.skeleton(bones)
    for name, sel in (('skin', keep2 & ~face), ('face', keep2 & face)):
        src, uv, idx = M.split(F2[sel], U2[sel]); jj, ww = top4(fW[src])
        mo = {n: (S @ (Q[wu] - wpos))[src] for n, Q in faces_of.items()} if name == 'face' else None
        g.mesh(name, fp[src], fn[src], uv, idx, jj, ww, np.c_[ao, ao, ao, np.ones(len(ao))][src], mo)

    # --- eyes, lashes, teeth ride on the same vertices, expressions included
    for name, pr in (('eyes', 'eyes-high-poly'), ('lashes', f"eyelashes-{cfg['lashes']}"), ('teeth', 'teeth-teeth_base')):
        x = H.proxy(pr, P); mo = {n: H.proxy(pr, Q)['pos'] - x['pos'] for n, Q in faces_of.items()}
        g.mesh(name, x['pos'], normals(x['pos'], x['index'], weld_ids(x['pos'], 1e-4)), x['uv'], x['index'], x['joints'], x['weights'], None, None if name == 'eyes' else mo)

    # --- shoes and socks: the stock last, subdivided and sculpted by our own design
    sw = weld_ids(shoe['pos'], 1e-4); sfirst = np.unique(sw, return_index=True)[1]; sF = sw[shoe['index']]; sU = shoe['uv'][shoe['index']]
    ok = (sF[:, 0] != sF[:, 1]) & (sF[:, 1] != sF[:, 2]) & (sF[:, 2] != sF[:, 0]); sF, sU = sF[ok], sU[ok]
    SW = dense(shoe['joints'][sfirst], shoe['weights'][sfirst], nb); sp_ = shoe['pos'][sfirst]
    for _ in range(2): S2, sF = M.loop(sF, len(sp_)); sU = M.loop_corners(sU); sp_ = S2 @ sp_; SW = S2 @ SW
    sn = normals(sp_, sF); foot = kit.shoe_space(sp_, bones, bi); sp_ = sp_ + sn * kit.shoe_height(foot, cfg)[:, None]
    # rubber sole: flat underneath, flared at the welt
    low = foot[:, 1] < .012; sp_[low, 1] = np.minimum(sp_[low, 1], foot[low, 3] + .001)
    sn = normals(sp_, sF); src, uv, idx = M.split(sF, sU); jj, ww = top4(SW[src]); g.mesh('shoes', sp_[src], sn[src], uv, idx, jj, ww)
    left = (sp_[sF][:, :, 0] > 0).all(1)
    kit.paint_shoe(f'{kd}/{pid}_shoes', cfg, sU[left], foot[sF[left]], sp_[sF[left]])

    # --- wristbands, headband, fitted shorts under the skirt
    if cfg.get('headband'):
        hb = ST.Head(wpos, wn, wf, bones[bi['Head']]['head'], btree); seg = 72; prof = [(-.021, .0005), (-.019, .0042), (-.010, .0052), (0, .0055), (.010, .0052), (.019, .0042), (.021, .0005)]
        Pb = []
        for h, o in prof:
            for q in range(seg):
                th = 2 * np.pi * q / seg; c = hb.c + np.array([0, .034 + h, 0]); d = np.array([np.sin(th), 0, np.cos(th)]); c = c + np.array([0, .016 * np.cos(th), 0])
                hit = btree.ray_cast(Vector(c + d * .2), Vector(-d), .2); Pb.append(np.array(hit[0]) + d * (o + (.004 if np.cos(th) < .55 else .0012)))
        Pb = np.array(Pb); q = np.array([[r * seg + i, r * seg + (i + 1) % seg, (r + 1) * seg + (i + 1) % seg, (r + 1) * seg + i] for r in range(len(prof) - 1) for i in range(seg)])
        fb = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]]); W = np.zeros((len(Pb), nb)); W[:, bi['Head']] = 1; parts['headband'] = (Pb, fb, W)
    for name in ('bandL', 'bandR', 'headband', 'under'):
        if name not in parts: continue
        p, t, W = parts[name]; S1, t2 = M.loop(t, len(p)); p, W = S1 @ p, S1 @ W; n = normals(p, t2)
        jj, ww = top4(W); q = p - p.mean(0); g.mesh(name, p, n, np.c_[np.arctan2(q[:, 0], q[:, 2]) * .08, q[:, 1]], t2, jj, ww)

    # --- live cloth: particles, the skin each one covers, links, and the smooth mesh drawn from them
    pack = Pack(); anchorW = WB
    from scipy.spatial import cKDTree
    parts['shirt'] = darn(*parts['shirt']); shirt_p = parts['shirt'][0]; below = None
    for name in ('bottom', 'shirt'):
        p, t, W = parts[name]; n = len(p)
        sq, sN, sWt, dist = np.zeros((n, 3)), np.zeros((n, 3)), np.zeros((n, nb)), np.zeros(n)
        for i in range(n):
            q, _, f, _ = btree.find_nearest(Vector(p[i])); q = np.array(q); tri = wf[f]; A, B, C = wpos[tri]
            T = np.stack([A - C, B - C], 1); l = np.linalg.lstsq(T, q - C, rcond=None)[0]; b = np.clip([l[0], l[1], 1 - l.sum()], 0, 1); b /= b.sum()
            sq[i] = q; sN[i] = ST.unit(b @ wn[tri]); sWt[i] = b @ WB[tri]; dist[i] = (p[i] - q) @ sN[i]
        f = np.clip((waist - .02 - p[:, 1]) / (waist - .02 - p[:, 1].min()), 0, 1); arms = np.clip(W[:, arm].sum(1), 0, 1)
        if name == 'shirt': # hang close over shoulders and arms, and lie outside whatever is worn below
            lim = .010 - .004 * arms; near = dist > lim; k = np.where(near, lim + (dist - lim) * (.45 - .25 * arms + .4 * np.clip((collar - .22 - p[:, 1]) / .2, 0, 1) * (1 - arms)), dist); p = p + sN * (k - dist)[:, None]; dist = k
            under_ = np.array([max((below[1][j] for j in q), default=0) for q in below[0].query_ball_point(sq, .032)]) * (1 - arms)
            e_ = links(t)[0]
            for _ in range(6): a_, c_ = under_.copy(), np.ones(n); np.add.at(a_, e_[:, 0], under_[e_[:, 1]]); np.add.at(a_, e_[:, 1], under_[e_[:, 0]]); np.add.at(c_, e_[:, 0], 1); np.add.at(c_, e_[:, 1], 1); under_ = np.maximum(a_ / c_, under_ * .8)
            torso = np.clip((collar - .075 - p[:, 1]) / .36, 0, 1) ** 1.3 * .062; shx = bones[bi['LeftArm']]['head'][0]; sl = .010 + np.clip((np.abs(p[:, 0]) - shx) / .14, 0, 1) * .022
            roam = .0035 + torso * (1 - arms) + sl * arms; roam[p[:, 1] > collar - .06] = .0015
            gap = np.minimum(np.maximum(dist - .001, .002), .0035 + .007 * np.clip((waist + .01 - p[:, 1]) / .05, 0, 1)); gap = np.maximum(gap, np.minimum(under_ + (.010 if male else .015), .050) * (under_ > .001)); p = p + sN * np.maximum(gap - dist, 0)[:, None]; parts['shirt'] = (p, t, W)
            sweat = np.exp(-((p[:, 0] / .07) ** 2)) * np.clip((collar - .05 - p[:, 1]) / .1, 0, 1) * np.clip((p[:, 1] - waist + .02) / .2, 0, 1); sweat = np.maximum(sweat, np.clip(1 - np.linalg.norm((p - [0, bones[bi['LeftArm']]['head'][1] - .06, bones[bi['LeftArm']]['head'][2]]) * [0, 1, 1], axis=1) / .09, 0, 1) * (np.abs(p[:, 0]) > shx - .03))
        else:
            if not male: # a flat yoke under the shirt: the pleats only open below its hem
                hem_ = shirt_p[shirt_p[:, 1] < waist][:, 1].min(); most = .009 + np.maximum(hem_ - .030 - p[:, 1], 0) * .8; k = np.minimum(dist, most); p = p + sN * (k - dist)[:, None]; dist = k; parts['bottom'] = (p, t, W)
            roam = .001 + (.045 if male else .17) * f ** 1.25; q = cKDTree(shirt_p[:, [0, 2]]).query(p[:, [0, 2]], k=6)[1]; edge_ = shirt_p[(shirt_p[:, 1] < waist)][:, 1].min() + (.03 if male else -.022); roam = np.where(p[:, 1] > edge_, np.minimum(roam, .002), np.minimum(roam, .002 + .6 * (edge_ - p[:, 1]))); gap = np.minimum(np.maximum(dist - .001, .002), .004 if male else .008); sweat = f * 0 + .15 * (1 - f)
        E, BD = links(t); E = np.c_[E, np.full(len(E), 1)]; L = np.linalg.norm(p[E[:, 0]] - p[E[:, 1]], axis=1); Lb = np.linalg.norm(p[BD[:, 0]] - p[BD[:, 1]], axis=1)
        if name == 'bottom': below = (cKDTree(sq), dist.copy())
        order = np.random.default_rng(1).permutation(len(E)); E, L = E[order], L[order]
        edges = np.r_[E[:, :2], BD]; ed = np.c_[np.r_[L * 1.004, Lb * .985], np.r_[np.full(len(E), 2e-9), np.full(len(BD), -(2.2e-6 if male else 9e-7))]]
        S1, t2 = M.loop(t, n); uvs, size, tm = kit.unwrap(name, p, t, normals(p, t), W[:, arm].sum(1), bones, bi, male); U = M.loop_corners(uvs)
        if n < 2600: S2, t2 = M.loop(t2, S1.shape[0]); S1 = S2 @ S1; U = M.loop_corners(U)
        rp = S1 @ p
        src, uv, idx = M.split(t2, U); S1 = S1.tocsr(); S1.sort_indices(); jj, ww = top4(W); js, wsk = top4(sWt)
        ao = M.sky(rp, normals(rp, t2), [btree] + [M.tree(q[0], q[1]) for m, q in parts.items() if m in ('shirt', 'bottom', 'under')], rays=20) * .6 + .4
        pack.add(name, rest=p.astype('f4'), skinP=sq.astype('f4'), skinN=sN.astype('f4'), joint=jj.astype('u1'), weight=ww.astype('f4'), sjoint=js.astype('u1'), sweight=wsk.astype('f4'), roam=roam.astype('f4'), gap=gap.astype('f4'),
                 edges=edges.astype('i4'), edgeData=ed.astype('f4'), tri=t2.astype('i4'), stStart=S1.indptr.astype('i4'), stIndex=S1.indices.astype('i4'), stWeight=S1.data.astype('f4'), src=src.astype('i4'), uv=uv.astype('f4'), index=idx.astype('i4'), shade=np.c_[ao, S1 @ sweat][src].astype('f4'))
        if name == 'bottom' and not male: # what a loose skirt can land on: the shorts below it, then bare thigh
            up, ut, uW = parts['under']; un = normals(up, ut); b_ = (armw < .02) & (wpos[:, 1] < up[:, 1].min() + .01) & (wpos[:, 1] > p[:, 1].min() - .14); lowr = up[:, 1] < p[:, 1].max() - .05
            BP, BN, BW = np.r_[up[lowr], wpos[b_]], np.r_[un[lowr], wn[b_]], np.r_[uW[lowr], WB[b_]]; pick, left = [], np.ones(len(BP), bool); tr_ = cKDTree(BP)
            for i in np.random.default_rng(2).permutation(len(BP)):
                if left[i]: pick.append(i); left[tr_.query_ball_point(BP[i], .017)] = False
            pick = np.array(pick[:len(pick) // 4 * 4]); bj, bw_ = top4(BW[pick]); print('  leg points', len(pick)); pack.more(name, bodyP=BP[pick].astype('f4'), bodyN=BN[pick].astype('f4'), bodyJ=bj.astype('u1'), bodyW=bw_.astype('f4'))
        kit.paint(name, f'{kd}/{pid}', cfg, U, rp[t2], normals(rp, t2)[t2], size, dict(collar=collar, waist=waist, hem=hem, low=p[:, 1].min(), bones=bones, bi=bi), (S1 @ tm)[t2])
        print(' ', pid, name, 'particles', n, 'links', len(edges), 'drawn', len(idx), flush=True)

    # --- hair, brows
    rng = np.random.default_rng(abs(hash(pid)) % 1000 if False else sum(map(ord, pid)))
    hd = ST.Head(wpos, wn, wf[(wpos[wf][:, :, 1] > bones[bi['Head']]['head'][1] - .02).all(1)], bones[bi['Head']]['head'], btree)
    groups, info = ST.style(cfg['style'], hd, rng, cfg.get('strands', 21000), bool(cfg.get('headband'))); hb0 = bones[bi['Head']]['head']; tail = None
    for q in groups:
        if isinstance(q[0], str): tail = q[1]; continue
        pts, width, bone = q; pack.hair(pts - hb0, width, 'tail' if bone else 'head')
    if tail is not None:
        c = np.array([np.interp(np.linspace(0, len(tail) - 1, 6), np.arange(len(tail)), tail[:, k]) for k in range(3)]).T; pack.head['tail'] = (c - hb0).round(5).tolist()
    br = H.proxy(f"eyebrows-{cfg['brows']}", P); from PIL import Image
    al = np.asarray(Image.open(f"{H.root}/textures/eyebrows-{cfg['brows']}.webp").convert('RGBA'), float)[..., 3] / 255
    a, b, c = (br['pos'][br['index'][:, k]] for k in range(3)); ar = np.linalg.norm(np.cross(b - a, c - a), axis=1); tt = rng.choice(len(ar), 9000, p=ar / ar.sum()); u, v = rng.random((2, 9000)); fl = u + v > 1; u[fl], v[fl] = 1 - u[fl], 1 - v[fl]
    w3 = np.c_[1 - u - v, u, v]; q = (br['pos'][br['index'][tt]] * w3[..., None]).sum(1); uv = (br['uv'][br['index'][tt]] * w3[..., None]).sum(1); hh = al[np.clip((uv[:, 1] * al.shape[0]).astype(int), 0, al.shape[0] - 1), np.clip((uv[:, 0] * al.shape[1]).astype(int), 0, al.shape[1] - 1)]
    q = q[(hh > .35)][:900 if male else 640]; near_n = np.array([btree.find_nearest(Vector(x)) for x in q], object); base = np.array([np.array(x[0]) for x in near_n]); nn = np.array([np.array(x[1]) for x in near_n])
    out_ = np.sign(base[:, :1]) * [[1, 0, 0]]; mid = np.clip((np.abs(base[:, 0]) - .012) / .03, 0, 1)[:, None]; d = ST.unit(out_ * (.35 + .8 * mid) + np.array([0, .75, 0]) * (1 - mid) + np.array([0, -.12, 0]) * mid + nn * .3 + rng.normal(size=base.shape) * .16)
    pack.hair(ST.grow(hd, base, nn, rng.uniform(.0045, .0085, len(base)) * (1 if male else .85), d, lambda x: d, 4, np.full(len(base), .0006), .05, rng=rng, stiff=.8) - hb0, .00032, 'brow')
    # the scalp under the hair, tinted like its roots
    top_ = F2[keep2 & face]; el = hd.angles(fp)[1]; den = info['density'](fp) * (fp[:, 1] > hd.c[1] - .1) * (fW[:, bi['Head']] > .3); sel = (den[top_] > .02).any(1); src, idx = np.unique(top_[sel], return_inverse=True)
    off = {'crop': .0012 + .008 * np.clip((el - 22) / 30, 0, 1), 'swept': .0015 + .010 * np.clip((el - 5) / 35, 0, 1), 'pony': .0028 + 0 * el, 'puff': .0026 + 0 * el}[cfg['style']] * np.clip(den, .15, 1)
    cp = (fp + fn * off[:, None])[src]; idx = idx.reshape(-1, 3); W = np.zeros((len(src), nb)); W[:, bi['Head']] = 1; jj, ww = top4(W); g.mesh('cap', cp, normals(cp, idx), np.zeros((len(src), 2)), idx, jj, ww, np.c_[den, den, den, np.ones(len(den))][src])

    g.save(f'{kd}/{pid}.glb'); pack.head['headBone'] = hb0.round(5).tolist(); pack.save(f'{kd}/{pid}.bin')
    kit.paint_skin(f'{kd}/{pid}', cfg, H.root, BUV, wpos[F], wn[F], hd, eye, male)
    print(pid, 'done', [os.path.getsize(f'{kd}/{pid}{e}') // 1024 for e in ('.glb', '.bin', '_skin.webp', '_skin_d.webp')], 'KB', flush=True)


def darn(p, t, W):
    """Closes small holes in a garment (everything but neck, sleeves and hem)."""
    d = {(a, b) for f in t.tolist() for a, b in ((f[0], f[1]), (f[1], f[2]), (f[2], f[0]))}; nxt = {b: a for a, b in d if (b, a) not in d}; new, done = [], set()
    for s in list(nxt):
        if s in done: continue
        ring = [s]; done.add(s)
        while nxt.get(ring[-1]) is not None and nxt[ring[-1]] not in done: ring.append(nxt[ring[-1]]); done.add(ring[-1])
        q = p[ring]; size = np.linalg.norm(q - np.roll(q, 1, 0), axis=1).sum(); print('   rim', len(ring), round(size, 3), 'closed' if size < .2 else '')
        if size < .2 and len(ring) > 2: c = len(p); p = np.r_[p, [q.mean(0)]]; W = np.r_[W, [W[ring].mean(0)]]; new += [[ring[i], ring[(i + 1) % len(ring)], c] for i in range(len(ring))]
    return p, np.r_[t, np.array(new, t.dtype).reshape(-1, 3)], W


def links(t):
    """Unique edges, and for every inner edge the two corners across it (bending)."""
    he = np.r_[t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]; opp = np.r_[t[:, 2], t[:, 0], t[:, 1]]
    e, inv, c = np.unique(np.sort(he, 1), axis=0, return_inverse=True, return_counts=True); inv = inv.ravel(); o = np.argsort(inv, kind='stable'); st = np.r_[0, np.cumsum(c)[:-1]]
    two = c == 2; return e, np.c_[opp[o[st[two]]], opp[o[st[two] + 1]]]


class Pack:
    """One binary file with a JSON header: cloth arrays and hair strands."""
    def __init__(self): self.head = dict(cloth={}, hair=[]); self.blob = bytearray()

    def put(self, a):
        while len(self.blob) % 4: self.blob.append(0)
        o = len(self.blob); self.blob += np.ascontiguousarray(a).tobytes(); return [a.dtype.str[1:], o, int(a.size)]

    def add(self, name, **arrays): self.head['cloth'][name] = {k: self.put(v) for k, v in arrays.items()}

    def more(self, name, **arrays): self.head['cloth'][name].update({k: self.put(v) for k, v in arrays.items()})

    def hair(self, P, width, on):
        lo, hi = P.min((0, 1)), P.max((0, 1)); q = np.round((P - lo) / np.maximum(hi - lo, 1e-9) * 65535).astype(np.uint16)
        self.head['hair'].append(dict(count=len(P), points=P.shape[1], width=width, on=on, lo=lo.round(6).tolist(), size=(hi - lo).round(6).tolist(), data=self.put(q)))

    def save(self, path):
        js = json.dumps(self.head, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4)
        with open(path, 'wb') as f: f.write(len(js).to_bytes(4, 'little') + js + self.blob)
        sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')); from squeeze import squeeze; squeeze(path); squeeze(path[:-4] + '.glb')


if __name__ == '__main__':
    data, out, *ids = sys.argv[1:]
    roster = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'roster.json')))
    H = HumanData(data)
    json.dump(roster, open(f'{out}/roster.json', 'w'), separators=(',', ':'))
    for pid in ids or roster: build(H, pid, roster[pid], out)
