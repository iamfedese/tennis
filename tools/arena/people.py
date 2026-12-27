"""Spectators and court staff from the CC0 MakeHuman body, wardrobe and hair.
Spectators are photographed with Cycles from four sides in five poses: colour, surface direction, shading and a mask for
the garment that may change colour, so the game can light 8000 of them properly. Staff become real 3D figures.

  python people.py <humanforge>/assets/human ../../web/assets/arena crowd|staff [batch]"""
import json, os, sys
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '../characters'))
from human import HumanData
from glb import normals, weld_ids
from PIL import Image

DATA, OUT, WHAT, *REST = sys.argv[1:]; H = HumanData(DATA); os.makedirs(OUT, exist_ok=True)
def unit(v): return np.asarray(v, float) / max(np.linalg.norm(v), 1e-9)
def rot(a, b): # shortest turn from a to b
    a, b = unit(a), unit(b); v = np.cross(a, b); c = a @ b
    if c < -.9999: return np.diag([1., -1, -1])
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]]); return np.eye(3) + K + K @ K / (1 + c)
def eul(x=0, y=0, z=0):
    x, y, z = np.radians([x, y, z]); cx, sx, cy, sy, cz, sz = np.cos(x), np.sin(x), np.cos(y), np.sin(y), np.cos(z), np.sin(z)
    return np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]) @ np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]) @ np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])


def person(s):
    """Parts of one human: [positions, uv, triangles, joints, weights, texture, tint, kind]."""
    m = s['male']; macro = dict(gender=.95 if m else .05, muscle=s.get('muscle', .5), weight=s.get('weight', .5), height=s.get('height', .5), proportions=.6, age=s.get('age', .15), african=0, asian=0, caucasian=0, cupSize=.45, firmness=.5); macro[s['race']] = 1
    P = H.shape(macro, {}); bones = H.bones(P); body = H.body; mh = body['_MH'].ravel().astype(int); hide = np.zeros(len(P), bool); parts = []
    for c in s['wear']:
        g = H.proxy('clothes-' + c, P)
        for a, b in g['meta'].get('deleteVerts', []): hide[a:b + 1] = True
        parts.append([g['pos'], g['uv'], g['index'], g['joints'], g['weights'], g['meta']['texture'], (1, 1, 1), 'shoe' if 'shoes' in c else 'cloth'])
    f = body['index']; f = f[~hide[mh[f]].any(1)]; age = 'old' if s.get('age', 0) > .6 else 'middleage' if s.get('age', 0) > .3 else 'young'
    parts.append([P[mh], body['TEXCOORD_0'], f, body['_JOINTS'].astype(int) if '_JOINTS' in body else body['JOINTS_0'].astype(int), body['_WEIGHTS'] if '_WEIGHTS' in body else body['WEIGHTS_0'], f"skins/{age}_{s['race']}_{'male' if m else 'female'}_1k.webp", s.get('tan', (1, 1, 1)), 'skin'])
    for k, col in ((s.get('hair') and 'hair-' + s['hair'], s.get('hairCol', (.1, .07, .05))), ('eyebrows-eyebrow002' if m else 'eyebrows-eyebrow009', np.array(s.get('hairCol', (.1, .07, .05))) * .7), ('eyes-high-poly', (1, 1, 1))):
        if k: g = H.proxy(k, P); parts.append([g['pos'], g['uv'], g['index'], g['joints'], g['weights'], g['meta']['texture'] if 'eyes-' not in k else 'eyes/brown.webp', col, 'hair' if 'eyes-' not in k else 'eye'])
    return parts, bones


def pose(parts, bones, D, torso=(0, 0, 0), head=(0, 0, 0), hips=None, lean=(0, 0, 0)):
    """D: world direction for each limb bone; spine and head by angles (degrees)."""
    n = [b['name'] for b in bones]; ch = {'Arm': 'ForeArm', 'ForeArm': 'Hand', 'Hand': 'HandMiddle1', 'UpLeg': 'Leg', 'Leg': 'Foot', 'Foot': 'ToeBase'}; R, O = {}, {}
    for i, b in enumerate(bones):
        name = b['name']; p = bones[b['parent']]['name'] if b['parent'] is not None and b['parent'] >= 0 else None; r = R[p] if p else eul(*lean)
        if name in ('Spine', 'Spine1', 'Spine2'): r = r @ eul(*(np.array(torso) / 3))
        if name in ('Neck', 'Head'): r = r @ eul(*(np.array(head) / 2))
        for sd in ('Left', 'Right'):
            k = name[len(sd):] if name.startswith(sd) else None
            if k in ch and k in D or (k in ch and name in D): t = bones[n.index(sd + ch[k])]['head'] - b['head']; w = np.array(D.get(name, D.get(k)), float); w = w * [1 if sd == 'Left' or name in D else -1, 1, 1]; r = rot(t, w) if k != 'Hand' else rot(R[p] @ t, w) @ R[p]
            if k and k.startswith('Hand') and k != 'Hand' and 'Thumb' not in k: r = R[p] @ eul(0, 0, (-1 if sd == 'Left' else 1) * D.get('curl', 12))
        R[name] = r; O[name] = (O[p] + R[p] @ (b['head'] - bones[b['parent']]['head'])) if p else np.array(hips if hips is not None else b['head'], float)
    RM = np.stack([R[k] for k in n]); T = np.stack([O[k] - R[k] @ bones[i]['head'] for i, k in enumerate(n)]); out = []
    for q in parts:
        j, w = q[3], q[4] / np.maximum(q[4].sum(1, keepdims=True), 1e-9); out.append((np.einsum('vkab,vb->vka', RM[j], q[0]) + T[j] * 1).transpose(0, 2, 1) @ w[:, :, None])
    return [o[:, :, 0] for o in out], O


SEAT = dict(UpLeg=(.16, -.04, 1), Leg=(.02, -1, .10), Foot=(.15, -.35, 1))
def seated(k, r):
    v = r.uniform
    if k == 0: return dict(D=dict(SEAT, Arm=(.30, -.93, .22), ForeArm=(-.18, -.30, .92), Hand=(-.25, -.25, .9)), torso=(v(2, 10), v(-6, 6), 0), head=(v(-4, 6), v(-22, 22), v(-5, 5)))
    if k == 1:
        q = r.integers(4)
        if q == 0: return dict(D=dict(SEAT, Arm=(.22, -.92, .34), LeftForeArm=(-.86, .10, .42), RightForeArm=(.86, -.02, .46), Hand=(-.9, .1, .2)), torso=(4, v(-8, 8), 0), head=(0, v(-25, 25), 0)) # arms folded
        if q == 1: return dict(D=dict(SEAT, UpLeg=(.28, -.04, 1), Arm=(.10, -.70, .75), ForeArm=(-.35, -.35, .85), Hand=(-.5, -.5, .7), curl=35), torso=(34, 0, 0), head=(-28, v(-20, 20), 0)) # leaning in
        if q == 2: return dict(D=dict(SEAT, Arm=(.18, -.88, .42), LeftForeArm=(-.42, .78, .45), RightForeArm=(.7, .05, .62), LeftHand=(-.5, .8, .1), RightHand=(.8, .1, .4), curl=40), torso=(12, 0, 0), head=(4, v(-10, 10), 6)) # chin on hand
        return dict(D=dict(SEAT, UpLeg=(.05, .05, 1), Arm=(.34, -.90, .28), LeftForeArm=(-.2, .55, .8), RightForeArm=(.15, -.3, .9), Hand=(-.2, .5, .8), curl=30), torso=(3, v(-10, 10), 0), head=(6, v(-20, 20), 0)) # a drink in hand
    if k in (2, 3): return dict(D=dict(SEAT, Arm=(.36, -.72, .56), ForeArm=(-.30, .42, .86) if k == 2 else (-.66, .40, .64), Hand=(-.15, .75, .6) if k == 2 else (-.45, .75, .5), curl=4), torso=(5, 0, 0), head=(-3, v(-8, 8), 0))
    return dict(D=dict(SEAT, LeftArm=(.62, .72, .18), RightArm=(-.50, .78, .25), LeftForeArm=(.10, .97, .12), RightForeArm=(-.02, .98, .10), Hand=(.05, 1, .1), curl=v(0, 60)), torso=(-3, v(-8, 8), v(-5, 5)), head=(-10, v(-12, 12), 0))


R = np.random.default_rng(12); HAIR = [(.035, .025, .02), (.07, .045, .03), (.16, .09, .05), (.34, .2, .1), (.62, .44, .22), (.5, .48, .46), (.75, .73, .7)]
MEN = [['male_casualsuit01', 'shoes03'], ['male_casualsuit03', 'shoes03'], ['male_casualsuit06', 'shoes04'], ['male_casualsuit05', 'shoes03'], ['toigo_male_suit_3', 'shoes03'], ['male_casualsuit02', 'shoes04'], ['male_casualsuit04', 'shoes04'], ['toigo_male_double-breasted_suit', 'shoes03']]
WOMEN = [['dress_knee01', 'shoes01'], ['female_casualsuit01', 'shoes04'], ['toigo_shift_dress', 'shoes01'], ['female_elegantsuit01', 'shoes01'], ['toigo_camisole_dress_with_full_skirt', 'shoes01'], ['female_casualsuit02', 'shoes04'], ['toigo_halter_dress_knee_length', 'shoes01'], ['toigo_dress_with_tiered_skirt', 'shoes01']]
HM, HF = ['short01', 'short02', 'short03', 'short04', 'culturalibre_hair_02', None], ['long01', 'bob01', 'ponytail01', 'toigo_curled_under_bob', 'bob02', 'rehmanpolanski_hair_bun_brown', 'toigo_blunt_bob', 'sonntag78_junglebook_hair']
SPEC = []
for i in range(32):
    m = i % 2 == 0; a = [.1, .2, .42, .5, .75, .15, .38, .3][(i // 2) % 8]; race = ['caucasian', 'caucasian', 'asian', 'african', 'caucasian', 'caucasian', 'african', 'asian'][(i // 2 * 3 + i % 2) % 8]
    s = dict(male=m, age=a, race=race, weight=R.uniform(.35, .8), height=R.uniform(.35, .65), wear=list((MEN if m else WOMEN)[(i // 2) % 8]), hair=(HM if m else HF)[(i // 2 * 5 + 1) % (6 if m else 8)], hairCol=HAIR[R.integers(5, 7)] if a > .6 else HAIR[R.integers(0, 2 if race != 'caucasian' else 5)])
    if i in (4, 10, 17, 26): s['wear'].append('fedora01'); s['hair'] = s['hair'] if not m else 'short04'
    SPEC.append(s)


def texture(t):
    """Stock prints are removed from the T-shirts, so nobody wears a logo."""
    im = np.asarray(Image.open(f'{H.root}/{t}').convert('RGBA'), np.float32) / 255
    if any(k in t for k in ('casualsuit01', 'casualsuit02', 'casualsuit04')) and not ('male_casualsuit01' in t and 'female' not in t):
        hi, lo = im[..., :3].max(2), im[..., :3].min(2); m = ((hi - lo) / np.maximum(hi, .01) > .68) & (hi > .25); from scipy.ndimage import binary_closing, binary_opening; m = binary_closing(binary_opening(m, iterations=1), iterations=9); blue = m & (im[..., 2] > im[..., 0]); im[m, :3] = np.median(im[blue, :3], 0) if blue.any() else im[m, :3]
    return im


CW, CH, VIEWS, POSES = 128, 176, (0, 32, 62, 90), 5
if WHAT == 'crowd':
    import bpy
    batch = int(REST[0]); who = range(batch * 8, batch * 8 + 8); bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = 20; sc.render.film_transparent = True; sc.view_settings.view_transform = 'Raw'; sc.cycles.pixel_filter_type = 'BLACKMAN_HARRIS'; sc.cycles.filter_width = 1.1; sc.cycles.transparent_max_bounces = 24; sc.cycles.max_bounces = 2
    mats, sockets = {}, []
    def material(t, tint, kind):
        key = (t, tuple(tint), kind)
        if key in mats: return mats[key]
        m = bpy.data.materials.new('m'); m.use_nodes = True; n = m.node_tree; n.nodes.clear(); N = n.nodes.new; L = n.links.new; a = texture(t); im = bpy.data.images.new('t', a.shape[1], a.shape[0], alpha=True, float_buffer=True); im.colorspace_settings.name = 'Non-Color'
        c = a[..., :3]; c = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4) * (np.array(tint) * (2.2 if kind == 'hair' else 1)); al = a[..., 3] if kind in ('hair', 'eye') else np.ones(a.shape[:2]); im.pixels.foreach_set(np.dstack([c, al])[::-1].astype(np.float32).ravel())
        tx = N('ShaderNodeTexImage'); tx.image = im; e = N('ShaderNodeEmission'); tr = N('ShaderNodeBsdfTransparent'); mx = N('ShaderNodeMixShader'); o = N('ShaderNodeOutputMaterial'); L(tx.outputs[1], mx.inputs[0]); L(tr.outputs[0], mx.inputs[1]); L(e.outputs[0], mx.inputs[2]); L(mx.outputs[0], o.inputs[0])
        geo = N('ShaderNodeNewGeometry'); vt = N('ShaderNodeVectorTransform'); vt.vector_type = 'NORMAL'; vt.convert_from = 'WORLD'; vt.convert_to = 'CAMERA'; L(geo.outputs['Normal'], vt.inputs[0]); mad = N('ShaderNodeVectorMath'); mad.operation = 'MULTIPLY_ADD'; mad.inputs[1].default_value = (.5, .5, -.5); mad.inputs[2].default_value = (.5, .5, .5); L(vt.outputs[0], mad.inputs[0])
        ao = N('ShaderNodeAmbientOcclusion'); ao.samples = 4; ao.inputs['Distance'].default_value = .5; cm = N('ShaderNodeCombineColor'); L(ao.outputs[1], cm.inputs[0]); cm.inputs[1].default_value = 1 if kind == 'cloth' else 0; cm.inputs[2].default_value = 1 if kind == 'skin' else 0
        sockets.append((n, e, tx.outputs[0], mad.outputs[0], cm.outputs[0])); mats[key] = m; return m
    B = lambda p: np.c_[p[:, 0], -p[:, 2], p[:, 1]]; W, HH = 4096 // 4, 8 * POSES // 8 * CH * 4 // 4; cols = 32; PX = .0100; rows = POSES # 8 people x 4 views = 32 columns
    for a, i in enumerate(who):
        parts, bones = person(SPEC[i]); r = np.random.default_rng(100 + i); hip = bones[0]['head']; up = bones[[b['name'] for b in bones].index('LeftUpLeg')]['head']
        for k in range(POSES):
            q = seated(k, r); pos, _ = pose(parts, bones, q['D'], q['torso'], q['head'], hips=(0, .545 + hip[1] - up[1], -.10)); objs = []
            P_ = np.concatenate(pos); F_ = np.concatenate([q_[2] + o for q_, o in zip(parts, np.cumsum([0] + [len(x) for x in pos[:-1]]))]); me = bpy.data.meshes.new('p'); me.from_pydata(B(P_).tolist(), [], F_.tolist())
            ml = {}; mi = []
            for q_ in parts:
                m = material(q_[5], q_[6], q_[7]); ml.setdefault(m.name, len(ml)); (me.materials.append(m) if ml[m.name] == len(me.materials) else None); mi.append(np.full(len(q_[2]), ml[m.name]))
            me.polygons.foreach_set('material_index', np.concatenate(mi)); me.polygons.foreach_set('use_smooth', np.ones(len(F_), bool)); uv = np.concatenate([q_[1] for q_ in parts])[F_.ravel()] * [1, -1] + [0, 1]; me.uv_layers.new().data.foreach_set('uv', uv.ravel()); me.update()
            for vi, v in enumerate(VIEWS): # turn the person, keep the lens
                ob = bpy.data.objects.new('o', me); c = a * 4 + vi; ob.location = ((c + .5) * CW * PX, 0, -(k + 1) * CH * PX * 1.0055 + .035); ob.rotation_euler = (0, 0, np.radians(-v)); sc.collection.objects.link(ob)
    cam = bpy.data.cameras.new('c'); cam.type = 'ORTHO'; co = bpy.data.objects.new('c', cam); sc.collection.objects.link(co); sc.camera = co; Wm, Hm = 4096 * PX, rows * CH * PX; cam.ortho_scale = Wm; cam.clip_end = 100; el = np.radians(6); co.location = (Wm / 2, -20 * np.cos(el), -Hm / 2 + 20 * np.sin(el)); co.rotation_euler = (PI / 2 - el if (PI := np.pi) else 0, 0, 0); sc.render.resolution_x, sc.render.resolution_y = 4096, rows * CH; sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'OPEN_EXR'; sc.render.image_settings.color_mode = 'RGBA'; sc.render.image_settings.color_depth = '16'
    for p, name in enumerate('cna'):
        for n, e, *s in sockets: n.links.new(s[p], e.inputs[0])
        sc.render.filepath = f'/tmp/a/crowd_{batch}_{name}.exr'; bpy.ops.render.render(write_still=True); im = bpy.data.images.load(sc.render.filepath); a = np.empty(im.size[0] * im.size[1] * 4, np.float32); im.pixels.foreach_get(a); np.save(f'/tmp/a/crowd_{batch}_{name}.npy', a.reshape(im.size[1], im.size[0], 4)[::-1].astype(np.float16)); print('rendered', batch, name, flush=True)

if WHAT == 'join':
    for s, (n, out) in enumerate((('c', 'people'), ('n', 'people_n'), ('a', 'people_s'))):
        a = np.concatenate([np.load(f'/tmp/a/crowd_{b}_{n}.npy').astype(np.float32) for b in range(4)]); al = np.clip(a[..., 3:], 0, 1); c = a[..., :3] / np.maximum(al, 1e-3)
        if n == 'c': lum = c @ [.3, .59, .11]
        if n == 'a': # green becomes how bright the garment is against its own average, so any top can be dyed and keeps its folds
            m = (c[..., 1] > .5) & (al[..., 0] > .5); g = np.zeros(m.shape, np.float32); yy = np.arange(CH)[:, None] / CH
            for i, q in enumerate(SPEC):
                w = q['wear'][0]
                if 'male_suit' in w or 'breasted' in w: continue
                X, Y = slice((i % 8) * 4 * CW, (i % 8 + 1) * 4 * CW), slice(i // 8 * POSES * CH, (i // 8 + 1) * POSES * CH); z = m[Y, X].copy()
                if 'dress' not in w: z &= np.tile(yy < .60, (POSES, 1))
                if z.any(): g[Y, X] = np.where(z, np.clip(lum[Y, X] / max(np.median(lum[Y, X][z]), .004) * .5, .12, 1), 0)
            c[..., 1] = g
        good = al[..., 0] > .5; c = np.where(good[..., None], c, 0) # bleed colour outward so edges never go dark
        w = good.astype(np.float32)
        for _ in range(6):
            acc, cnt = np.zeros_like(c), np.zeros_like(w)
            for d in ((0, 1), (0, -1), (1, 0), (-1, 0)): acc += np.roll(c * w[..., None], d, (0, 1)); cnt += np.roll(w, d, (0, 1))
            new = (cnt > 0) & (w == 0); c[new] = acc[new] / cnt[new][:, None]; w[new] = 1
        if n == 'c': c = np.where(c <= .0031308, c * 12.92, 1.055 * np.maximum(c, 1e-6) ** (1 / 2.4) - .055); im = np.dstack([c, al])
        else: im = c
        im = Image.fromarray((np.clip(im, 0, 1) * 255 + .5).astype(np.uint8)); im.save(f'{OUT}/{out}.webp', quality=88, method=5, alpha_quality=90); print(out, im.size, os.path.getsize(f'{OUT}/{out}.webp') // 1024, 'KB')

if WHAT == 'staff':
    STAND = dict(UpLeg=(.10, -1, .02), Leg=(.03, -1, -.04), Foot=(.25, -.45, 1)); groups = {}; tex = {}
    def recolour(t, top, legs): # shirts and trousers in tournament colours
        im = texture(t)[..., :3]; hi, lo = im.max(2), im.min(2); l = im @ [.3, .59, .11]; blue = (im[..., 2] > im[..., 0] * 1.12) & (hi - lo > .06); from scipy.ndimage import gaussian_filter; jeans = gaussian_filter(blue.astype(np.float32), 6)[..., None] > .5
        if 'female_casualsuit02' in t: sat = (hi - lo) / np.maximum(hi, .01) > .55; tee = gaussian_filter(sat.astype(np.float32), 5)[..., None] > .5; return np.where(tee, (l / max(np.median(l[tee[..., 0]]), .05))[..., None] * np.array(top) * 1., np.clip(l * 1.2, 0, 1)[..., None] * np.array(legs))
        return np.where(jeans, np.clip(l * .75 + .35, 0, 1)[..., None] * np.array(legs), np.clip(l * 1.15, 0, 1.05)[..., None] * np.array(top))
    PEOPLE = dict(kidM=dict(male=True, age=-.02, race='caucasian', weight=.4, height=.12, wear=['male_casualsuit06', 'shoes04'], hair='short02', hairCol=HAIR[2]), kidF=dict(male=False, age=-.02, race='asian', weight=.4, height=.12, wear=['female_casualsuit02', 'shoes04'], hair='ponytail01', hairCol=HAIR[0]), judgeM=dict(male=True, age=.42, race='caucasian', weight=.6, wear=['male_casualsuit06', 'shoes03'], hair='short01', hairCol=HAIR[5]), judgeF=dict(male=False, age=.35, race='african', weight=.55, wear=['female_casualsuit01', 'shoes04'], hair='rehmanpolanski_hair_bun_brown', hairCol=HAIR[0]), umpire=dict(male=True, age=.5, race='caucasian', weight=.62, wear=['toigo_male_suit_3', 'shoes03'], hair='culturalibre_hair_02', hairCol=HAIR[5]))
    PEOPLE['judgeM']['wear'].append('fedora01'); X = -7.87; back = dict(Arm=(.26, -.94, -.22), ForeArm=(-.55, -.72, -.42), Hand=(-.8, -.5, -.2), curl=40); knees = dict(UpLeg=(.24, -.80, .55), Leg=(.02, -.90, -.44), Foot=(.2, -.35, 1), Arm=(.22, -.88, .42), ForeArm=(-.02, -.92, .38), Hand=(0, -.8, .5), curl=25)
    kneel = dict(LeftUpLeg=(.12, -.12, 1), LeftLeg=(.02, -1, -.05), LeftFoot=(.1, -.3, 1), RightUpLeg=(-.10, -1, .12), RightLeg=(-.05, -.16, -1), RightFoot=(0, -.95, -.35), Arm=(.2, -.85, .45), ForeArm=(-.25, -.35, .85), Hand=(-.3, -.3, .8), curl=30)
    PUT = [('umpire', seated(0, np.random.default_rng(4)), (X, 1.45, 0), 90), ('kidF', dict(D=kneel, torso=(16, 0, 0), head=(-14, 20, 0)), (6.95, 0, .35), -90), ('kidM', dict(D=kneel, torso=(16, 0, 0), head=(-14, -20, 0)), (-6.95, 0, -.55), 90)]
    for i, (x, z) in enumerate(((-8.2, -17.7), (8.2, -17.7), (-8.2, 17.7), (8.2, 17.7))): PUT.append((('kidM', 'kidF')[i % 2], dict(D=dict(STAND, **back), torso=(3, 0, 0), head=(2, (-1) ** i * 14, 0)), (x, 0, z), 0 if z < 0 else 180))
    for i, (x, z, p) in enumerate(((-4.12, -17.95, 0), (4.12, -17.95, 1), (-6.2, -17.95, 0), (4.12, 17.95, 1), (-4.12, 17.95, 1))): PUT.append((('judgeM', 'judgeF')[i % 2], dict(D=dict(knees) if p else dict(STAND, **back), torso=(30, 0, 0) if p else (2, 0, 0), head=(-26 if p else 0, (-1) ** i * 8, 0)), (x, 0, z), 0 if z < 0 else 180))
    built = {k: person(v) for k, v in PEOPLE.items()}; kinds = {}
    for name, q, at, yaw in PUT:
        parts, bones = built[name]; pos, _ = pose(parts, bones, q['D'], q.get('torso', (0, 0, 0)), q.get('head', (0, 0, 0)), hips=(0, .98, 0)); low = min(p[:, 1].min() for p, q_ in zip(pos, parts) if q_[7] in ('shoe',)); c, s = np.cos(np.radians(yaw)), np.sin(np.radians(yaw)); seat = name == 'umpire'
        for p, q_ in zip(pos, parts):
            n = normals(p, q_[2], weld_ids(p, 1e-4)); p = p - [0, low if not seat else 0, 0]
            if seat: p = p + [0, .54 - .98 + .0, 0]
            r = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]); p = p @ r.T + at; n = n @ r.T; key = (q_[5], tuple(np.round(q_[6], 3)), q_[7]); groups.setdefault(key, []).append((p, n, q_[1], q_[2], name))
    head, blob = [], bytearray()
    def put(a):
        o = len(blob); blob.extend(np.ascontiguousarray(a).tytes() if False else np.ascontiguousarray(a).tobytes()); return [a.dtype.str[1:], o, int(a.size)]
    for (t, tint, kind), g in groups.items():
        off = np.cumsum([0] + [len(x[0]) for x in g[:-1]]); base = t.split('/')[-1][:-5]; files = {}
        for venue, top, legs in (('clay', (.93, .88, .76), (.20, .27, .24)), ('hard', (.16, .34, .80), (.13, .15, .22))):
            if kind == 'cloth' and 'suit_3' not in t and 'fedora' not in t: im = recolour(t, top, legs)
            else: im = texture(t)
            if kind != 'cloth' and venue == 'hard': files[venue] = files['clay']; continue
            im = np.clip(im, 0, 1); f = f"staff_{base}{'_' + venue if kind == 'cloth' and 'suit_3' not in t and 'fedora' not in t else ''}.webp"; Image.fromarray((im * 255).astype(np.uint8)).resize((512, 512), Image.LANCZOS).save(f'{OUT}/{f}', quality=90); files[venue] = f
        head.append(dict(kind=kind, tint=[float(x) for x in tint], tex=files, p=put(np.concatenate([x[0] for x in g]).astype('f4')), n=put(np.concatenate([x[1] for x in g]).astype('f4')), u=put(np.concatenate([x[2] for x in g]).astype('f4')), i=put(np.concatenate([x[3] + o for x, o in zip(g, off)]).astype('i4'))))
    js = json.dumps(dict(parts=head, feet=[[a[0], a[2]] for _, _, a, _ in PUT[1:]]), separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4); open(f'{OUT}/staff.bin', 'wb').write(len(js).to_bytes(4, 'little') + js + blob); sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')); from squeeze import squeeze; squeeze(f'{OUT}/' + ('staff') + '.bin'); print('staff', len(head), 'groups', sum(h['i'][2] // 3 for h in head), 'triangles', len(blob) // 1024, 'KB')
