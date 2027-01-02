// Player animation, built on recordings of real tennis players (see strokes.js). Every frame:
//   1. the recorded running, shuffling or ready bounce that matches how the player really moves
//   2. the recorded stroke, whole body, run so that its own moment of contact is the match's moment of contact
//   3. small corrections, solved ahead of time for the moment of contact: step, bend, and swing the arm higher or lower
//      until the strings meet the ball exactly where the match says; feet on the ground stay where they are
// Model space: +z faces the net, +x is the player's left. Every bone's rest rotation is identity.
import * as THREE from 'three';
import { pose, mix, HIPS, CHEST, HEAD, RACKET, ARM, KNEE, FOOT, TWO, GRIP, DOWN } from './strokes.js';
import { makeGrip } from './grip.js';
import { Carry, Solid } from './solid.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
const UP = V(0, 1, 0), X1 = V(1, 0, 0);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const wrap = (a) => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;
const m4 = new THREE.Matrix4(), v1 = V(), v2 = V(), v3 = V(), v4 = V(), q1 = Q(), q2 = Q();
const SIDES = ['Left', 'Right'];

function basis(y, z, out = Q()) { // y kept, z orthogonalised
  const Y = v1.copy(y).normalize(), X = v2.crossVectors(Y, z).normalize(), Z = v3.crossVectors(X, Y);
  return out.setFromRotationMatrix(m4.makeBasis(X, Y, Z));
}
const yaw = (a) => Q().setFromAxisAngle(UP, a);
const getQ = (p, o, q = Q()) => q.set(p[o], p[o + 1], p[o + 2], p[o + 3]);
const setQ = (p, o, q) => { p[o] = q.x; p[o + 1] = q.y; p[o + 2] = q.z; p[o + 3] = q.w; };
const getV = (p, o, v = V()) => v.set(p[o], p[o + 1], p[o + 2]);
const setV = (p, o, v) => { p[o] = v.x; p[o + 1] = v.y; p[o + 2] = v.z; };
const turnPart = (p, o, q) => setQ(p, o, getQ(p, o, q1).premultiply(q));

export const GRIP_TO_SWEET = 0.48;
const HEEL = 0.027; // the end of the handle sits in the heel of the hand

// Which recordings each player moves like: forehand, backhand, serve, ready stance.
const STYLE = { velasco: [0, 0, 0, 0], osei: [2, 1, 1, 1], arato: [1, 1, 2, 2], dahlgren: [3, 0, 1, 0], lindqvist: [0, 1, 0, 1], moreau: [1, 0, 2, 2], okafor: [2, 0, 1, 1], tanaka: [3, 1, 0, 0] };
// Where the strings usually are when the ball is struck [left, up, front]; how far the feet may go to get there.
const BOUNCE = 0.66;
const SERVE_AT = V(-0.14, 2.62, 0.55);
const SIDE_ON = -0.95, STROLL = -1.25; // a server stands side-on, belly toward the net post

// ---- Skeleton helper ----------------------------------------------------------------------
const SPINE = ['Spine', 'Spine1', 'Spine2'];
const LIMBS = { LeftArm: ['LeftArm', 'LeftForeArm', 'LeftHand'], RightArm: ['RightArm', 'RightForeArm', 'RightHand'],
  LeftLeg: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'], RightLeg: ['RightUpLeg', 'RightLeg', 'RightFoot'] };

export class Animator {
  constructor(char, motion, strokes) {
    this.char = char; this.clips = strokes;
    this.motion = motion;
    const B = this.B = char.bones;
    this.names = motion.bones;
    this.rest = {}; this.off = {}; this.W = {}; this.P = {}; this.parent = {};
    // Measure the body at rest. It may have played before and still hold its last pose.
    char.bind ??= Object.values(B).map((b) => [b, b.position.clone(), b.quaternion.clone()]);
    for (const [b, p, q] of char.bind) { b.position.copy(p); b.quaternion.copy(q); }
    const root = B.Hips.parent; root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert();
    for (const [n, b] of Object.entries(B)) {
      this.rest[n] = b.getWorldPosition(V()).applyMatrix4(inv);
      this.off[n] = b.position.clone();
      this.W[n] = Q(); this.P[n] = this.rest[n].clone();
      this.parent[n] = b.parent.isBone ? b.parent.name : null;
    }
    this.order = [];
    const walk = (b) => { this.order.push(b.name); b.children.forEach((c) => c.isBone && walk(c)); };
    walk(B.Hips);
    this.scale = this.rest.Head.y / 1.621;
    this.legLen = this.rest.LeftUpLeg.y - this.rest.LeftFoot.y;
    this.ankle = this.rest.LeftFoot.y;
    // limb geometry
    this.limb = {};
    for (const [k, [a, b, c]] of Object.entries(LIMBS)) {
      const A = this.rest[a], E = this.rest[b], H = this.rest[c];
      const d = H.clone().sub(A).normalize();
      const pole = /Leg/.test(k) ? V(0, 0, 1) : E.clone().sub(A).addScaledVector(d, -E.clone().sub(A).dot(d)).normalize();
      const n = V().crossVectors(d, pole).normalize();
      const up = E.clone().sub(A), lo = H.clone().sub(E);
      this.limb[k] = { a: up.length(), b: lo.length(), names: [a, b, c], iu: basis(up, n).invert(), il: basis(lo, n).invert() };
    }
    // align mocap T-pose limbs to this body's rest pose
    this.align = {};
    for (const [n, d] of Object.entries(motion.rest)) {
      const child = { Arm: 'ForeArm', ForeArm: 'Hand', Hand: 'HandMiddle1', UpLeg: 'Leg', Leg: 'Foot' }[n.replace(/Left|Right/, '')];
      const s = n.match(/Left|Right/)[0];
      const dir = this.rest[s + child].clone().sub(this.rest[n]).normalize();
      this.align[n] = Q().setFromUnitVectors(dir, V(...d));
    }
    // seat every clip on the ground: the lowest ankle in the cycle must sit at this body's ankle height
    this.acc = this.names.map(() => new Float64Array(4));
    this.seat = new Map();
    const hipDrop = this.rest.Hips.y - this.rest.LeftUpLeg.y;
    for (const cl of Object.values(motion.clips)) {
      let low = 1e9;
      for (let i = 0; i < motion.frames; i++) {
        const h = this.sampleClip(cl, i / motion.frames, 1, true) * this.legLen;
        const R = (n) => { const A = this.acc[this.names.indexOf(n)]; const o = Q().set(A[0], A[1], A[2], A[3]).normalize(); return this.align[n] ? o.multiply(this.align[n]) : o; };
        for (const sd of ['Left', 'Right']) {
          const y = h + hipDrop + V().copy(this.off[sd + 'UpLeg']).applyQuaternion(R('Hips')).y + V().copy(this.off[sd + 'Leg']).applyQuaternion(R(sd + 'UpLeg')).y + V().copy(this.off[sd + 'Foot']).applyQuaternion(R(sd + 'Leg')).y;
          low = Math.min(low, y);
        }
      }
      this.seat.set(cl, this.ankle - low);
    }
    // hands: racket frame <-> hand frame, finger curl
    this.hand = {};
    for (const s of ['Left', 'Right']) {
      const w = this.rest[s + 'Hand'], idx = this.rest[s + 'HandIndex1'], pk = this.rest[s + 'HandPinky1'], mid = this.rest[s + 'HandMiddle1'];
      const fin = mid.clone().sub(w).normalize(), across = idx.clone().sub(pk).normalize();
      const palm = V().crossVectors(fin, across).multiplyScalar(s === 'Right' ? -1 : 1).normalize();
      const hold = makeGrip(this.rest, s), y = hold.y;
      this.hand[s] = { frame: basis(y, palm).invert(), hold, grip: hold.at, axis: across, sign: 1, palm, fin };
      // curl direction: fingers must rotate toward the palm
      const test = fin.clone().applyAxisAngle(across, 0.5).dot(palm);
      this.hand[s].sign = test > 0 ? 1 : -1;
      const t1 = this.rest[s + 'HandThumb1'], t3 = this.rest[s + 'HandThumb3']; // the thumb folds in over the fingers
      this.hand[s].thumb = t1 && t3 ? t3.clone().sub(t1).normalize().cross(palm.clone().multiplyScalar(0.8).addScaledVector(across, -0.55).addScaledVector(fin, 0.35)).normalize() : fin;
    }
    this.foot = {};
    for (const s of SIDES) this.foot[s] = { pos: V(), lp: V(), err: V(), yaw: 0, ly: 0, ey: 0, locked: false, t: 1, init: false };
    this.midHip = this.rest.Hips.y - this.rest.LeftUpLeg.y;
    this.keep = { Left: V(0.5, -0.8, -0.35).normalize(), Right: V(-0.5, -0.8, -0.35).normalize() }; this.pole = {};
    this.P0 = pose(); this.L0 = pose(); this.S0 = pose(); this.S1 = pose(); this.T0 = pose(); this.out = pose(); this.hold = pose();
    this.phase = Math.random(); this.turn = 0; this.loco = 0; this.time = Math.random() * 10; this.act = null; this.old = null; this.oldW = 0; this.lunge = 0; this.lungeX = 1;
    this.lastV = V(); this.accel = V(); this.look = V(0, 1.2, 8); this.fix = V(); this.dt = 0; this.split = 9; this.mood = 0; this.air = 0; this.sink = 0; this.plant = 1;
    this.swing = Object.fromEntries(SIDES.map((s) => [s, Object.assign(V(), { base: V(), used: 0 })])); this.leftOff = V(); this.racket = new Carry(); this.solid = new Solid(this.legLen); this.racketPos = V(); this.racketQ = Q(); this.leftHand = V(); this.root = V(); this.sweet = V(); this.miss = 0;
    const st = STYLE[char.id] ?? [0, 0, 0, 0], C = strokes, at = (k, i) => C[k][i % C[k].length];
    this.mine = { forehand: at('forehand', st[0]), backhand: at('backhand', st[1]), serve: at('serve', st[2]), ready: at('ready', st[3]), idle: at('idle', st[3]), smash: at('smash', 0), fvolley: at('fvolley', 0), bvolley: at('bvolley', 0), slice: at('slice', 0), chop: at('chop', 0) };
    const c = this.mine.serve, p = c.sample(c.release - 0.1, pose()), z = V(0, 0, 1).applyQuaternion(getQ(p, HIPS)); this.coil = Math.min(0, SIDE_ON - Math.atan2(z.x, z.z));
    this.stance = this.coiled(p, 1); // where the server stands until the ball goes up
  }

  resetFeet() { for (const f of Object.values(this.foot)) { f.init = false; f.locked = false; f.x = undefined; } this.lastV.set(0, 0, 0); this.accel.set(0, 0, 0); this.act = this.old = this.carried = null; this.racket.on = false; for (const s of SIDES) this.swing[s].set(0, 0, 0); this.leftOff.set(0, 0, 0); this.wound = 0; this.lunge = 0; this.char.reset(); }
  onHit() { const a = this.act; if (a && a.tau < 0) a.tau = 0; if (a) a.hit = true; }
  onOpponentHit() { this.split = 0; }

  sampleClip(clip, ph, w, first) {
    const F = this.motion.frames, n = this.names.length, q = clip.q;
    const f = ph * F, i = Math.floor(f) % F, j = (i + 1) % F, u = f - Math.floor(f);
    for (let b = 0; b < n; b++) {
      const a = (i * n + b) * 4, c = (j * n + b) * 4, W = this.acc[b];
      let s = q[a] * q[c] + q[a + 1] * q[c + 1] + q[a + 2] * q[c + 2] + q[a + 3] * q[c + 3] < 0 ? -1 : 1;
      const x = q[a] * (1 - u) + q[c] * u * s, y = q[a + 1] * (1 - u) + q[c + 1] * u * s, z = q[a + 2] * (1 - u) + q[c + 2] * u * s, ww = q[a + 3] * (1 - u) + q[c + 3] * u * s;
      const k = (first ? 1 : (W[0] * x + W[1] * y + W[2] * z + W[3] * ww < 0 ? -1 : 1)) * w / 32767;
      if (first) W.fill(0);
      W[0] += x * k; W[1] += y * k; W[2] += z * k; W[3] += ww * k;
    }
    return (clip.hip[i] * (1 - u) + clip.hip[j] * u) * w;
  }

  ik(limb, S, T, pole, blend = 1) {
    const L = this.limb[limb], [a, b] = L.names;
    const d = v4.copy(T).sub(S);
    const dist = clamp(d.length(), Math.abs(L.a - L.b) + 0.01, (L.a + L.b) * 0.999);
    d.normalize();
    const n = V().crossVectors(d, pole).normalize();
    const p = V().crossVectors(n, d);
    const ca = clamp((L.a * L.a + dist * dist - L.b * L.b) / (2 * L.a * dist), -1, 1), sa = Math.sqrt(1 - ca * ca);
    const up = d.clone().multiplyScalar(ca).addScaledVector(p, sa);
    const elbow = S.clone().addScaledVector(up, L.a);
    const lo = S.clone().addScaledVector(d, dist).sub(elbow).normalize();
    const Wa = basis(up, n).multiply(L.iu), Wb = basis(lo, n).multiply(L.il);
    if (blend >= 1) { this.W[a].copy(Wa); this.W[b].copy(Wb); } else { this.W[a].slerp(Wa, blend); this.W[b].slerp(Wb, blend); }
  }

  spineFk() {
    const { W } = this;
    for (const n of ['Spine', 'Spine1', 'Spine2', 'LeftShoulder', 'RightShoulder', 'Neck']) this.fk(n);
    W.LeftShoulder.copy(W.Spine2); W.RightShoulder.copy(W.Spine2); this.fk('LeftArm'); this.fk('RightArm');
  }

  // collarbone and shoulder blade follow the arm: about a third of the way up, much less down
  clavicle(sd, T, w) {
    const { W, P } = this, S = P[sd + 'Shoulder'], A = P[sd + 'Arm'];
    const from = A.clone().sub(S).normalize(), to = T.clone().sub(A).normalize();
    const up = to.dot(v1.set(0, 1, 0).applyQuaternion(W.Spine2));
    to.lerp(from, up > 0 ? 0.62 : 0.86).normalize();
    W[sd + 'Shoulder'].premultiply(Q().slerp(Q().setFromUnitVectors(from, to), w)); this.fk(sd + 'Arm');
  }

  // The forearm rolls with the hand: half of the wrist's twist belongs to the bones below the elbow.
  twist(sd) {
    const { W } = this, fore = W[sd + 'ForeArm'], ax = this.rest[sd + 'Hand'].clone().sub(this.rest[sd + 'ForeArm']).normalize();
    const d = fore.clone().invert().multiply(W[sd + 'Hand']); if (d.w < 0) d.set(-d.x, -d.y, -d.z, -d.w);
    const a = 2 * Math.atan2(d.x * ax.x + d.y * ax.y + d.z * ax.z, d.w);
    const roll = this.B[sd + 'ForeArmRoll'];
    if (roll) { fore.multiply(Q().setFromAxisAngle(ax, a * 0.12)); roll.quaternion.setFromAxisAngle(ax, clamp(a * 0.82, -2.2, 2.2)); } else fore.multiply(Q().setFromAxisAngle(ax, a * 0.4));
  }

  fk(name) {
    const p = this.parent[name];
    if (p) this.P[name].copy(this.off[name]).applyQuaternion(this.W[p]).add(this.P[p]);
  }

  // ---- choosing and timing the stroke -------------------------------------------------------
  // What is coming, as soon as a real player could read it.
  plan(s, toModel) {
    const swing = s.phase === 'Commit' || s.phase === 'Dive';
    if (swing || (s.soon && (s.phase === 'Free' || s.phase === 'Armed' || s.phase === 'Follow'))) {
      const e = swing ? s : s.soon, side = e.stroke, low = s.button === 2 && (swing || s.phase === 'Armed'), eta = e.ttc;
      const kind = side === 'Overhead' ? 'smash' : e.volley ? (side === 'Forehand' ? 'fvolley' : 'bvolley') : side === 'Forehand' ? (low || s.phase === 'Dive' ? 'chop' : 'forehand') : (low || s.phase === 'Dive' ? 'slice' : 'backhand');
      if (!swing && eta > 1.25) return null;
      // where will the feet be when it arrives?
      const sx = swing ? s.stanceX : s.x, sz = swing ? s.stanceZ : s.z;
      let dx = sx - s.x, dz = sz - s.z; const d = Math.hypot(dx, dz), far = 4.6 * eta; if (d > far) { dx *= far / d; dz *= far / d; }
      const at = swing ? toModel(v4.set(e.contact.x - dx, e.contact.y, e.contact.z - dz)).clone() : null;
      return { kind, eta, at, swing };
    }
    if (s.phase === 'Toss') return { kind: 'serve', eta: s.ttc > 0 ? s.ttc : Math.max(1.24 - s.phaseT, 0.2), at: s.ttc > 0 ? toModel(s.serveContact).clone() : SERVE_AT, swing: s.ttc > 0, toss: s.ttc <= 0, phaseT: s.phaseT };
    return null;
  }

  begin(kind, eta) {
    const clip = this.mine[kind], was = this.act;
    if (was) { this.old = was; this.oldW = was.w; }
    const a = this.act = { kind, clip, tau: 0, w: 0, age: 0, rate: 1, O: V(), drop: 0, lift: 0, axis: V(1, 0, 0), err: V(), at: V(), has: false, hit: false, gone: false, blend: clamp(eta * 0.45, 0.07, 0.24) };
    if (was && !was.hit && was.kind !== 'serve' && kind !== 'serve') { a.tau = was.tau; a.blend = clamp(eta * 0.6, 0.07, 0.2); } // changed our mind: same moment, different stroke
    else a.tau = Math.max(clip.t0, -(eta > 0.8 ? eta : Math.min(0.8, eta * 1.8)));
    return a;
  }

  stroke(dt, s, plan) {
    let a = this.act;
    if (plan?.kind === 'serve') { if (!a || a.kind !== 'serve' || a.hit) { a = this.begin('serve', 1.2); a.tau = a.clip.release - 0.42; a.blend = 0.3; } }
    else if (plan && (!a || (a.hit && (a.tau > 0.42 || (plan.swing && plan.eta < 0.5))) || (!a.hit && a.kind !== plan.kind && a.tau < -0.10))) a = this.begin(plan.kind, plan.eta);
    a = this.act;
    if (a) {
      a.age += dt;
      if (!a.hit && plan) {
        a.gone = false;
        if (plan.toss && plan.phaseT < 0.3) a.rate = clamp((a.clip.release - a.tau) / Math.max(0.3 - plan.phaseT, 0.01), 0.3, 2);
        else {
          let to = 0; if (plan.toss) to = -0.28;      // wait in the trophy position for the decision
          const left = Math.max(plan.eta - (plan.toss ? 0.28 : 0), 0.004), want = (to - a.tau) / left;
          a.rate = plan.toss ? damp(a.rate, clamp(want, 0.12, 1.6), 14, dt) : clamp(want, 0.15, 2.6);
        }
        a.tau = Math.min(a.tau + dt * a.rate, plan.toss ? -0.16 : -0.0005);
        if (plan.at) { a.at.copy(plan.at); a.has = true; }
      } else if (a.hit) { a.rate = damp(a.rate, 1, 6, dt); a.tau += dt * a.rate; }
      else { a.gone = true; a.rate = damp(a.rate, 0.25, 8, dt); a.tau = Math.min(a.tau + dt * a.rate, -0.15); }
      const spd = this.spd, end = a.clip.t1, out = a.hit ? 1 - smooth(...(a.kind === 'serve' ? [0.55, 1.0] : spd > 2 ? [0.34, 0.72] : [end - 0.42, end - 0.04]), a.tau) : 1;
      if (a.gone) { a.w = Math.max(0, a.w - dt / 0.35); if (!a.w) this.act = null; } else if (out < 1) { a.w = Math.min(a.w, out); if (a.w < 0.004) this.act = null; } else a.w = Math.min(1, Math.max(a.w, smooth(0, a.blend, a.age)));
    }
    if (this.old) { const o = this.old; o.tau += dt * o.rate; this.oldW = this.act ? o.w * (1 - this.act.w) : Math.max(0, this.oldW - dt / 0.2); if (this.oldW < 0.01 || (this.act && this.act.w > 0.99)) this.old = null; }
  }

  // The recorded pose at a moment of the stroke, already stepping, bending and reaching for this ball.
  corrected(a, tau, out) {
    a.clip.sample(tau, out);
    const big = a.kind === 'serve' || a.kind === 'smash'; if (a.kind === 'serve') this.coiled(out, 1 - smooth(-0.52, -0.10, tau));
    const e = smooth(big ? -0.22 : -0.5, -0.03, tau) * (1 - smooth(0.06, big ? 0.3 : 0.5, tau)), b = smooth(-0.62, -0.06, tau) * (1 - smooth(0.12, 0.8, tau));
    out[0] += a.O.x * b; out[1] += a.O.z * b;
    const d = a.drop * b / this.legLen;
    if (d > 0) out[2] -= d; else { out[2] -= d; if (big) for (const s of SIDES) out[FOOT[s] + 1] -= d; }
    if (Math.abs(a.lift) > 1e-3) {
      const q = Q().setFromAxisAngle(a.axis, a.lift * e), part = Q().setFromAxisAngle(a.axis, a.lift * e * 0.28);
      turnPart(out, CHEST, part); turnPart(out, RACKET, q);
      for (const o of [ARM.Right, ARM.Right + 3]) setV(out, o, getV(out, o, v1).applyQuaternion(q));
      for (const o of [ARM.Left, ARM.Left + 3]) setV(out, o, getV(out, o, v1).applyQuaternion(part));
    }
    return out;
  }

  // The whole body turned away from the net around the front foot; it unwinds into the ball.
  coiled(p, k) {
    const a = this.coil * k; if (a > -1e-3) return p; const q = yaw(a), L = FOOT.Left, x = p[L], z = p[L + 2];
    for (const o of [HIPS, CHEST, HEAD, RACKET]) turnPart(p, o, q);
    for (const o of [ARM.Left, ARM.Left + 3, ARM.Right, ARM.Right + 3, KNEE.Left, KNEE.Right]) setV(p, o, getV(p, o, v1).applyQuaternion(q));
    for (const s of SIDES) { const o = FOOT[s]; v1.set(p[o], 0, p[o + 2]).applyQuaternion(q); p[o] = v1.x; p[o + 2] = v1.z; p[o + 3] += a; }
    p[0] += (x - p[L]) * this.legLen; p[1] += (z - p[L + 2]) * this.legLen; return p;
  }

  // Between points: the racket carried in one hand beside the leg, the other arm loose. low = 1: beaten, racket left to hang.
  standing(I, low) {
    const f = v1.set(0, 0, 1).applyQuaternion(getQ(I, CHEST, q1)), F = yaw(Math.atan2(f.x, f.z)), dir = (x, y, z) => v1.set(x, y, z).normalize().applyQuaternion(F), sway = Math.sin(this.time * 1.1) * 0.02, m = (a, b) => a + (b - a) * low;
    setV(I, ARM.Right, dir(-0.25, -0.96, m(-0.06, -0.02) + sway)); setV(I, ARM.Right + 3, dir(-0.16, -0.93, m(0.36, 0.20) + sway));
    setQ(I, RACKET, basis(dir(m(-0.10, -0.06), m(-0.62, -0.93), m(0.78, 0.36) + sway * 2).clone(), dir(0.98, -0.05, 0.10).clone()));
    setV(I, ARM.Left, dir(0.24, -0.96, 0.02 - sway)); setV(I, ARM.Left + 3, dir(0.10, -0.95, 0.28 - sway)); I[TWO] = 0;
  }

  // Before the serve. down = 1: bent over the bouncing ball, racket arm hanging loose behind, strings trailing. down = 0: up
  // again, ball against the strings, racket pointing where the serve will go. push: the hand sends the ball down.
  address(I, down, push) {
    I.set(this.stance); const th = SIDE_ON, F = yaw(th), br = Math.sin(this.time * 1.5) * 0.012, D = this.T1 ??= pose();
    const dir = (x, y, z) => v1.set(x, y, z).normalize().applyQuaternion(F), turn = (p, o, y, x) => setQ(p, o, yaw(th + y).multiply(q2.setFromAxisAngle(X1, x)));
    D.set(I);
    // up
    turn(I, HIPS, 0.06, 0.05); turn(I, CHEST, 0.20, 0.17 + br); turn(I, HEAD, 0.6, 0.1); I[2] = 0.975;
    setV(I, ARM.Right, dir(-0.16, -0.95, 0.20)); setV(I, ARM.Right + 3, dir(0.42, -0.14 + br, 0.88)); setQ(I, RACKET, basis(dir(0.76, 0.26, 0.60).clone(), dir(0.62, -0.25, -0.70).clone()));
    setV(I, ARM.Left, dir(0.22, -0.90, 0.36)); setV(I, ARM.Left + 3, dir(0.10, 0.05, 0.95)); I[TWO] = 1; I[GRIP] = 0.30;
    if (down < 0.01) return I;
    // over the ball
    turn(D, HIPS, 0, 0.30 + 0.02 * push); turn(D, CHEST, -0.16, 0.66 + 0.06 * push); turn(D, HEAD, 0, 0.85); D[2] = 0.955 - 0.012 * push; D[0] -= 0.05 * Math.sin(th); D[1] -= 0.05 * Math.cos(th);
    for (const s of SIDES) { const o = FOOT[s]; D[o] += 0.05 * Math.sin(th) / this.legLen; D[o + 2] += 0.05 * Math.cos(th) / this.legLen; } // hips go back, feet stay
    setV(D, ARM.Left, dir(0.06, -0.96, 0.22 + 0.05 * push)); setV(D, ARM.Left + 3, dir(0.02, -0.50 - 0.45 * push, 0.72 - 0.42 * push));
    const sway = Math.sin(this.time * 2.1) * 0.03 + 0.04 * push;
    setV(D, ARM.Right, dir(-0.40, -0.70, -0.60 - sway)); setV(D, ARM.Right + 3, dir(-0.24, -0.72, -0.62 - sway)); setQ(D, RACKET, basis(dir(-0.16, -0.97, -0.08 - sway * 1.5).clone(), dir(0.96, -0.12, -0.10).clone()));
    D[TWO] = 0; return mix(I, D, down);
  }

  // The ball while the server has it: in the fingers, against the strings, or on its way to the court and back. Model space.
  ballHeld(o) {
    const u = this.dribble, n = v1.copy(this.hand.Left.palm).applyQuaternion(this.W.LeftHand); o.copy(this.leftHand).addScaledVector(n, 0.026);
    if (this.onRacket > 0) o.lerp(v2.set(0, 0.31, 0.046).applyQuaternion(this.racketQ).add(this.racketPos), this.onRacket);
    this.bounced = false; if (u < 0) { this.wasU = 1; return o; }
    const h = o.y, r = 0.0335; if (u < 0.28) o.y = h + (r - h) * (u / 0.28) ** 1.35; else if (u < 0.62) { const k = (u - 0.28) / 0.34; o.y = r + (h - r) * (1 - (1 - k) ** 2); }
    this.bounced = u >= 0.28 && (this.wasU ?? 1) < 0.28; this.wasU = u; return o;
  }

  // Everything mixed for one moment of the current stroke.
  compose(tau, out) {
    out.set(this.P0);
    if (this.old && this.oldW > 0.01) { this.corrected(this.old, this.old.tau, this.S1); mix(out, this.S1, this.old.w, this.old.w * this.planted(this.old)); }
    if (this.act) { const a = this.act; this.corrected(a, tau, this.S0); mix(out, this.S0, tau === 0 ? 1 : a.w, (tau === 0 ? 1 : a.w) * this.planted(a)); }
    const lunge = tau === 0 && this.diving ? 1 : this.lunge; if (lunge > 0.003) this.reachOut(out, lunge);
    // tip into the acceleration, and breathe
    const la = v1.set(this.accel.z, 0, -this.accel.x), ll = la.length();
    if (ll > 0.1 && this.lunge < 0.5) { const q = Q().setFromAxisAngle(la.normalize(), ll * 0.010 * (1 - (this.act ? this.act.w * smooth(0.3, 0, Math.abs(tau)) : 0))); turnPart(out, HIPS, q); turnPart(out, CHEST, q); }
    turnPart(out, CHEST, Q().setFromAxisAngle(X1, Math.sin(this.time * 1.9) * 0.008));
    // shoulders can only turn so far past the hips; beyond that the hips come along
    const f = (o) => { const d = v1.set(0, 0, 1).applyQuaternion(getQ(out, o, q1)); return Math.atan2(d.x, d.z); }, e = wrap(f(CHEST) - f(HIPS)), d = Math.abs(e) > 2 && e * (this.wound ?? 0) < 0 ? e + Math.sign(this.wound) * 2 * Math.PI : e, over = Math.abs(d) - 1.05; // and keep coming the same way round
    if (tau !== 0) this.wound = d; if (over > 0) turnPart(out, HIPS, yaw(Math.sign(d) * over));
    return out;
  }
  planted(a) { return a.kind === 'serve' ? 1 : Math.max(this.plant, this.diving ? 1 : this.lunge); } // in a lunge the whole body goes with the stroke

  // Full stretch: a long low stride under the ball, trunk over the front knee, back leg trailing.
  reachOut(p, w) {
    const x = this.lungeX, T = this.T0; T.set(p);
    T[2] = 0.60; setQ(T, HIPS, Q().setFromEuler(new THREE.Euler(0.42, x * 0.75, -x * 0.20, 'YXZ')));
    const lead = x > 0 ? 'Left' : 'Right', trail = x > 0 ? 'Right' : 'Left', F = FOOT[lead], B = FOOT[trail];
    T[F] = x * 0.52; T[F + 1] = 0; T[F + 2] = 0.34; T[F + 3] = x * 0.85; T[F + 4] = 0; T[DOWN[lead]] = 1;
    T[B] = -x * 0.66; T[B + 1] = 0.10; T[B + 2] = -0.42; T[B + 3] = x * 0.55; T[B + 4] = 0.85; T[DOWN[trail]] = 1;
    setV(T, KNEE[lead], v1.set(x * 0.72, 0.1, 0.68)); setV(T, KNEE[trail], v1.set(x * 0.45, -0.5, 0.74));
    mix(p, T, 0, w); setQ(p, CHEST, getQ(p, CHEST, q1).premultiply(Q().setFromAxisAngle(v1.set(0.45, 0, -x).normalize(), 0.42 * w)));
  }

  // Spine, shoulders, arms and racket from a pose. Returns where the centre of the strings ends up.
  upper(p, hipY, nudge, live) {
    const { W, P } = this, RH = this.hand.Right;
    getQ(p, HIPS, W.Hips); P.Hips.set(p[0], hipY, p[1]); P.Hips.add(v1.set(0, this.midHip, 0).applyQuaternion(W.Hips));
    const chest = getQ(p, CHEST, Q());
    SPINE.forEach((n, i) => W[n].copy(W.Hips).slerp(chest, [0.34, 0.70, 1][i]));
    W.Neck.copy(W.Spine2); this.spineFk();
    const wr = {};
    for (const s of SIDES) {
      const o = ARM[s], L = this.limb[s + 'Arm'], A = P[s + 'Arm'], d0 = getV(p, o, V()), d1 = getV(p, o + 3, V());
      const T = A.clone().addScaledVector(d0, L.a).addScaledVector(d1, L.b); this.clavicle(s, T, 0.85);
      T.copy(P[s + 'Arm']).addScaledVector(d0, L.a).addScaledVector(d1, L.b); if (s === 'Right' && nudge) T.add(nudge);
      const bent = d0.clone().addScaledVector(d1, -d0.dot(d1)); // the elbow points away from the line shoulder to hand
      const pole = bent.addScaledVector(v1.set(s === 'Left' ? 0.5 : -0.5, -0.8, -0.35).applyQuaternion(chest), 0.10 + 0.30 * (1 - smooth(0.05, 0.40, bent.length()))).normalize();
      const keep = this.keep[s]; if (live) { const a = Math.acos(clamp(keep.dot(pole), -1, 1)), most = 16 * this.dt; if (a > most) { const ax = v1.crossVectors(keep, pole); if (ax.lengthSq() < 1e-6) ax.copy(d1); pole.copy(keep).applyAxisAngle(ax.normalize(), most); } keep.copy(pole); } // an elbow does not flip over
      wr[s] = T; this.pole[s] = pole;
    }
    this.stretch('Right', wr.Right);
    this.ik('RightArm', P.RightArm, wr.Right, this.pole.Right); this.fk('RightForeArm');
    getQ(p, RACKET, this.racketQ); W.RightHand.copy(this.racketQ).multiply(RH.frame); this.fk('RightHand');
    this.racketPos.copy(RH.grip).applyQuaternion(W.RightHand).add(P.RightHand).add(v1.set(0, HEEL, 0).applyQuaternion(this.racketQ));
    this.wristL = wr.Left;
    return this.sweet.set(0, GRIP_TO_SWEET, 0).applyQuaternion(this.racketQ).add(this.racketPos);
  }
  // The racket goes round the body, never through it; the hand gives way where it must.
  carry(p, most, dt) {
    this.elbow('Right'); this.elbow('Left');
    const { W, P } = this, C = this.racket, free = 1 - smooth(0.05, 0.6, this.onRacket ?? 0);
    if (free > 0) { this.ik('LeftArm', P.LeftArm, v1.copy(this.wristL).add(this.leftOff), this.pole.Left); this.fk('LeftForeArm'); this.fk('LeftHand'); }
    if (this.headQ) { P.Head.copy(this.off.Head).applyQuaternion(q1.copy(W.Spine2).slerp(this.headQ, 0.45)).add(P.Neck); W.Head.copy(this.headQ); } else this.fk('Head'); // the head as it is drawn, not as the last step of some other pose left it
    const hand = this.racketPos.clone(), want = this.racketQ.clone(); this.solid.two = (this.onRacket ?? 0) > 0.5 ? clamp(p[GRIP], 0.10, 0.30) : 0;
    if (this.onRacket > 0.3) C.h.addScaledVector(this.leftOff, 8 * dt * this.onRacket); C.step(this.solid.build(P, W, free), hand, want, W.Hips, most, dt); this.holdRacket(hand, C);
    for (let i = 0; i < 6; i++) { // the arm itself moves when the hand does, so look again
      const moved = this.armClear('Right', C.h); C.push(this.solid.build(P, W, free), hand, 5); this.holdRacket(hand, C);
      const short = v1.copy(this.racketPos).sub(hand).distanceTo(C.h); if (short > 0.004) C.h.copy(this.racketPos).sub(hand); else if (!moved) break; // out of reach: turn the racket instead
    }
  }
  // Keeps a forearm out of the trunk and the legs: the elbow swings out first, and the hand moves over by what is left.
  armClear(sd, shift) {
    const { W, P } = this, n = V(), d = this.solid.forearm(P[sd + 'ForeArm'], P[sd + 'Hand'], v1.copy(this.hand[sd].fin).applyQuaternion(W[sd + 'Hand']), n) + 0.015; if (d <= 0) return false;
    const w = this.swing[sd], room = this.dt * 15 - w.used; if (room > 0) { const k = Math.min(room, d * 7 * (1.1 - this.solid.along * 0.8)); w.used += k; w.addScaledVector(n, k); w.clampLength(0, 2.5); this.pole[sd].copy(w.base).add(w).normalize(); }
    shift.addScaledVector(n, Math.min(d, 0.03) * (0.35 + 0.6 * this.solid.along)); return true;
  }
  // The elbow remembers how far it had to swing out and comes back gently.
  elbow(sd) { const w = this.swing[sd]; w.base.copy(this.pole[sd]); w.used = 0; w.multiplyScalar(Math.exp(-5 * this.dt)); this.pole[sd].add(w).normalize(); }
  holdRacket(hand, C) {
    const { W, P } = this, RH = this.hand.Right, T = V().copy(hand).add(C.h); this.racketQ.copy(C.q); W.RightHand.copy(C.q).multiply(RH.frame);
    T.sub(v1.set(0, HEEL, 0).applyQuaternion(C.q)).sub(v1.copy(RH.grip).applyQuaternion(W.RightHand));
    this.stretch('Right', T); this.ik('RightArm', P.RightArm, T, this.pole.Right); this.fk('RightForeArm'); this.fk('RightHand');
    this.racketPos.copy(RH.grip).applyQuaternion(W.RightHand).add(P.RightHand).add(v1.set(0, HEEL, 0).applyQuaternion(this.racketQ));
  }
  stretch(s, T) { // the shoulder goes with the hand before the arm ever runs out
    const { W, P } = this, max = (this.limb[s + 'Arm'].a + this.limb[s + 'Arm'].b) * 0.985, d = v1.copy(T).sub(P[s + 'Arm']), over = d.length() - max;
    if (over <= 0) return; d.normalize();
    const S = P[s + 'Shoulder'], from = v2.copy(P[s + 'Arm']).sub(S).normalize(), to = v3.copy(from).lerp(d, Math.min(0.5, over * 2.2)).normalize();
    W[s + 'Shoulder'].premultiply(q1.setFromUnitVectors(from, to)); this.fk(s + 'Arm');
  }

  hipHeight(p) { return this.ankle + p[2] * this.legLen; }

  // Newton steps on the corrections until the strings meet the ball at the moment of contact.
  solve(a) {
    if (!a.has) return;
    const big = a.kind === 'serve' || a.kind === 'smash', R = this.diving ? 1.15 : big ? 0.55 : 0.50;
    for (let i = 0; i < 3; i++) {
      const p = this.compose(0, this.S1b ??= pose()), sw = this.upper(p, this.hipHeight(p) - this.sink), err = v4.copy(a.at).sub(sw).clone();
      a.err.copy(err); if (err.length() < 0.003) break;
      const S = this.P.RightArm, h = V(sw.x - S.x, 0, sw.z - S.z), len = Math.max(0.5, sw.distanceTo(S)), flat = h.length() / len;
      a.O.x += err.x * 0.85 / Math.max(0.45, this.planted(a)); a.O.z += err.z * 0.85 / Math.max(0.45, this.planted(a)); const r = Math.hypot(a.O.x, a.O.z); if (r > R) { a.O.x *= R / r; a.O.z *= R / r; }
      const knees = big ? 1 : 0.42, room = big ? -0.38 : -Math.max(0, (0.985 - p[2]) * this.legLen), was = a.drop;
      a.drop = clamp(a.drop - err.y * knees, room, big ? 0.24 : 0.26); const rest = err.y + (a.drop - was);
      if (flat > 0.25) { a.axis.set(h.z, 0, -h.x).normalize(); a.lift = clamp(a.lift - rest * 0.9 / (len * flat), -1.0, 1.0); }
    }
  }

  // ---- running -----------------------------------------------------------------------------
  run(dt, s, vx, vz, spd, out) {
    const { W, P } = this, M = this.motion.clips, a = Math.atan2(vx, vz) - this.turn;
    let fw = Math.max(0, Math.cos(a)), bk = Math.max(0, -Math.cos(a)), lt = Math.max(0, Math.sin(a)), rt = Math.max(0, -Math.sin(a));
    fw *= fw; bk *= bk; lt *= lt; rt *= rt;
    const r1 = smooth(1.3, 2.5, spd), r2 = smooth(2.7, 3.7, spd);
    if (this.stroll) { lt = rt = 0; fw = this.ahead; bk = 1 - fw; }
    const set = [[M.walk, fw * (1 - r1)], [M.jog, fw * r1 * (1 - r2)], [M.run, fw * r1 * r2], [M.back, bk], [M.shuffleL, lt], [M.shuffleR, rt]].filter((m) => m[1] > 0.02);
    const tot = set.reduce((t, m) => t + m[1], 0);
    if (!set.length || !tot) return false;
    let hip = 0, rate = 0; const down = [0, 0];
    set.forEach(([cl, w], k) => {
      w /= tot; hip += this.sampleClip(cl, this.phase, w, k === 0) * this.legLen + this.seat.get(cl) * w; rate += w * clamp(spd / Math.hypot(...cl.speed), 0.55, 1.75) / cl.time;
      for (const j of [0, 1]) down[j] += (cl.contact[j][Math.floor(this.phase * this.motion.frames) % this.motion.frames] === '1' ? w : 0);
    });
    this.phase = (this.phase + rate * dt) % 1;
    const turnQ = yaw(this.turn);
    for (const [k, n] of this.names.entries()) { const A = this.acc[k]; W[n].set(A[0], A[1], A[2], A[3]).normalize(); if (this.align[n]) W[n].multiply(this.align[n]); W[n].premultiply(turnQ); }
    P.Hips.set(0, hip + this.midHip, 0);
    for (const s of SIDES) for (const n of ['UpLeg', 'Leg', 'Foot', 'Shoulder']) { if (n !== 'Shoulder') this.fk(s + n); }
    for (const n of SPINE) this.fk(n); for (const s of SIDES) for (const n of ['Shoulder', 'Arm', 'ForeArm', 'Hand']) this.fk(s + n);
    const mid = v4.addVectors(P.LeftUpLeg, P.RightUpLeg).multiplyScalar(0.5).clone();
    const lean = Q().setFromAxisAngle(v1.set(Math.cos(this.turn), 0, -Math.sin(this.turn)), 0.05 + 0.10 * smooth(1.5, 4, spd) * fw); // tennis is run lower and further forward than jogging
    out[0] = mid.x; out[1] = mid.z; out[2] = (mid.y - this.ankle) / this.legLen - 0.035 * smooth(1, 3, spd);
    setQ(out, HIPS, W.Hips); setQ(out, CHEST, Q().copy(W.Spine2).premultiply(lean)); setQ(out, HEAD, W.Head);
    for (const s of SIDES) {
      const o = ARM[s], k = KNEE[s], f = FOOT[s];
      setV(out, o, v1.copy(P[s + 'ForeArm']).sub(P[s + 'Arm']).normalize().applyQuaternion(lean)); setV(out, o + 3, v1.copy(P[s + 'Hand']).sub(P[s + 'ForeArm']).normalize().applyQuaternion(lean));
      const l = v2.copy(P[s + 'Foot']).sub(P[s + 'UpLeg']).normalize(), kn = v1.copy(P[s + 'Leg']).sub(P[s + 'UpLeg']); kn.addScaledVector(l, -kn.dot(l)).addScaledVector(v3.set(Math.sin(this.turn), 0, Math.cos(this.turn)), 0.03); setV(out, k, kn.normalize());
      const toe = v3.set(0, 0, 1).applyQuaternion(W[s + 'Foot']);
      out[f] = (P[s + 'Foot'].x - mid.x) / this.legLen; out[f + 1] = Math.max(0, (P[s + 'Foot'].y - this.ankle) / this.legLen); out[f + 2] = (P[s + 'Foot'].z - mid.z) / this.legLen;
      out[f + 3] = this.turn + clamp(wrap(Math.atan2(toe.x, toe.z) - this.turn), -0.5, 0.5) * 0.5; out[f + 4] = Math.atan2(-toe.y, Math.max(0.1, toe.x * Math.sin(out[f + 3]) + toe.z * Math.cos(out[f + 3])));
    }
    out[DOWN.Left] = down[0]; out[DOWN.Right] = down[1]; out[TWO] = 0; out[GRIP] = 0.29;
    if (this.stroll) { this.standing(out, 0); return true; }
    // the racket rides in the hand, head up, and swings with the forearm
    const fd = v2.set(Math.sin(this.turn), 0, Math.cos(this.turn)), ld = v3.set(fd.z, 0, -fd.x);
    const y = V(0, 0.55, 0).addScaledVector(fd, 0.60).addScaledVector(ld, 0.25).add(getV(out, ARM.Right + 3, v1).multiplyScalar(0.55));
    setQ(out, RACKET, basis(y, V(0, 0.05, 0).addScaledVector(ld, 0.88).addScaledVector(fd, -0.45)));
    return true;
  }

  // s: player snapshot (see main.js), ball: world position
  update(dt, s, ball) {
    const { W, P } = this;
    dt = this.dt = Math.min(dt, 0.05);
    this.time += dt; this.split += dt;
    const base = s.side > 0 ? Math.PI : 0, c = Math.cos(base);   // world <-> model is a half turn
    this.root.set(s.x, 0, s.z); this.c = c;
    const toModel = (v, o = V()) => o.set((v.x - s.x) * c, v.y, (v.z - s.z) * c);
    const vx = s.vx * c, vz = s.vz * c, spd = this.spd = Math.hypot(vx, vz);

    // ---- the ground state: bouncing ready, standing about, cheering -------------------------
    const B = this.P0, serving = (s.toServe && spd < 1) || s.phase === 'ServeReady' || s.phase === 'Toss', rest = s.idle || s.mood || serving;
    this.mood = damp(this.mood, rest ? 1 : 0, 6, dt);
    this.mine.ready.sample(this.time * 0.92, B); B[2] -= 0.045; turnPart(B, CHEST, q2.setFromAxisAngle(X1, 0.16));
    if (this.split < 0.55) { const u = this.split, h = 0.11 * Math.sin(clamp((u - 0.05) / 0.28, 0, 1) * Math.PI), land = 0.10 * smooth(0.28, 0.38, u) * (1 - smooth(0.38, 0.55, u)); B[2] += (h - land) ; B[FOOT.Left + 1] += h; B[FOOT.Right + 1] += h; for (const f of SIDES) B[FOOT[f]] *= 1 + 0.25 * smooth(0.1, 0.33, u) * (1 - smooth(0.4, 0.55, u)); } // split step as the opponent hits
    // A server who picks another spot walks there along the line, sideways on, racket down; the ball waits in the hand.
    this.stroll = s.phase === 'ServeReady' && spd > 0.25; if (this.stroll) { const to = Math.cos(Math.atan2(vx, vz) - STROLL) > 0 ? 1 : 0; this.ahead = this.loco < 0.1 ? to : damp(this.ahead ?? to, to, 12, dt); }
    { // two bounces, a look up; anyone who waits longer bounces it again. Never in the way of an early toss
      let t = this.ready = s.phase === 'ServeReady' && !this.stroll ? (this.ready ?? 0) + dt : 0; if (t > 3.4) t = (t - 3.4) % 3.85 - 0.45;
      const n = Math.floor((t - 0.05) / BOUNCE); this.dribble = s.phase === 'ServeReady' && t > 0.05 && n < 2 ? (t - 0.05) % BOUNCE : -1;
      this.dw = damp(this.dw ?? 0, s.toServe || (s.phase === 'ServeReady' && !this.stroll && t < 0.02 + 2 * BOUNCE) ? 1 : 0, s.toServe ? 9 : 11, dt);
    }
    if (this.mood > 0.01) {
      const I = this.T0; this.mine.idle.sample(this.time, I);
      if (serving || this.wasServe) { const u = this.dribble < 0 ? 0.62 : this.dribble; this.address(I, this.dw, smooth(0, 0.08, u) * (1 - smooth(0.16, 0.54, u))); this.wasServe = serving || this.mood > 0.5 && !s.idle && !s.mood; }
      else if (s.mood > 0) this.cheer(I, s.big); else this.standing(I, s.mood < 0 ? 1 : 0);
      if (s.mood < 0 && !serving && !this.wasServe) { const d = Q().setFromAxisAngle(X1, 0.20); turnPart(I, CHEST, d); turnPart(I, HEAD, Q().setFromAxisAngle(X1, 0.45)); }
      mix(B, I, this.mood);
    } else this.wasServe = false;

    // ---- locomotion --------------------------------------------------------------------------
    const swing = s.phase === 'Commit' || s.phase === 'Dive', moveA = Math.atan2(vx, vz);
    let want = 0;
    if (spd > 1.2) {
      const chase = Math.abs(moveA) > 2.3 && spd < 3.6 ? 0 : 1;       // backpedal unless really chasing
      want = moveA * chase * (0.18 + 0.72 * smooth(2.5, 3.6, spd));
      if (swing) want *= 0.35 + 0.65 * smooth(0.1, 0.5, s.ttc);
    }
    if (this.stroll) want = STROLL;
    this.turn = wrap(this.turn + clamp(wrap(want - this.turn) * (1 - Math.exp(-(swing ? 7 : 10) * dt)), -9 * dt, 9 * dt));
    this.loco = damp(this.loco, smooth(0.45, 1.5, spd) * (1 - this.lunge), 11, dt);
    const dv = v1.set(vx, 0, vz).sub(this.lastV).divideScalar(Math.max(dt, 1e-3)); this.lastV.set(vx, 0, vz); this.accel.lerp(dv.clampLength(0, 22), 1 - Math.exp(-8 * dt));
    if (this.run(dt, s, vx, vz, spd, this.L0)) mix(B, this.L0, this.loco * (this.stroll ? 1 : 0.85), this.loco);

    // ---- the stroke ----------------------------------------------------------------------------
    const plan = this.plan(s, toModel);
    if (!plan && s.phase === 'ServeReady' && this.act && !this.act.hit) this.act.gone = true;
    this.stroke(dt, s, plan);
    const act = this.act, tau = act ? act.tau : 9;
    const want1 = act ? 1 - smooth(0.7, 2.6, spd) * (1 - 0.35 * smooth(0.25, 0.02, Math.abs(tau))) : 1; this.plant = act && act.age > dt ? damp(this.plant, want1, 9, dt) : want1;
    const dive = s.phase === 'Dive' ? smooth(0.34, 0.06, s.ttc) : s.phase === 'GetUp' ? 1 - smooth(0.16, 0.62, s.phaseT) : 0;
    this.diving = s.phase === 'Dive';
    if (s.phase === 'Dive' && act) this.lungeX = act.at.x > 0 ? 1 : -1;
    this.lunge = s.phase === 'Dive' ? Math.max(this.lunge, damp(this.lunge, dive, 22, dt)) : damp(this.lunge, dive, 20, dt);
    if (act && !act.hit) this.solve(act);
    const p = this.compose(tau, this.out);
    { // nothing snaps round: hips and trunk turn no faster than a body can
      const hot = act && Math.abs(tau) < 0.34 && act.w > 0.9, far = this.carried; this.carried ??= {};
      for (const [o, calm, fast] of [[HIPS, 15, 24], [CHEST, 20, 40]]) { const q = getQ(p, o, q1), k = this.carried[o] ??= q.clone(), a = k.angleTo(q), most = (hot ? fast : calm) * dt; if (far && a > most) k.slerp(q, most / a); else k.copy(q); setQ(p, o, k); }
    }
    // ---- legs decide how high the hips can be, then the trunk and arms go on top -----------------
    this.feet(dt, s, p, c);
    let hipY = this.hipHeight(p);
    getQ(p, HIPS, W.Hips); const low = this.legRoom(p, hipY); this.sink = low > this.sink ? low : damp(this.sink, low, 14, dt); hipY -= this.sink;
    const close = act && act.has && !act.gone ? smooth(-0.10, -0.01, tau) * (1 - smooth(0.02, 0.16, tau)) : 0;
    let sw = this.upper(p, hipY, null, true);
    if (act && !act.hit) this.fix.copy(act.err).clampLength(0, 0.30);      // what steps and bends could not reach, the arm does
    if (close > 0) { this.miss = this.fix.length(); sw = this.upper(p, hipY, v4.copy(this.fix).multiplyScalar(close).clone()); }
    this.legs(p, c, s);
    this.carry(p, act && Math.abs(tau) < 0.34 && act.w > 0.9 ? 90 : 17, dt);
    this.leftArm(p, s);
    this.head(dt, s, ball, p, toModel, act, tau);
    this.twist('Left'); this.twist('Right');
    this.fingers(s);

    // ---- write to bones -----------------------------------------------------------------------
    this.char.root.position.copy(this.root); this.char.root.rotation.y = base;
    this.B.Hips.position.copy(P.Hips); this.B.Hips.quaternion.copy(W.Hips);
    for (const n of this.names) { const pn = this.parent[n]; if (pn && this.B[n]) this.B[n].quaternion.copy(q1.copy(W[pn]).invert().multiply(W[n])); }
    this.expression(dt, s, act, tau, spd);
    if (!this.lastHip || this.lastHip.distanceTo(this.root) > 0.9) this.char.reset(); (this.lastHip ??= V()).copy(this.root);
    this.char.physics(dt);
  }

  // Fist pump; after a big point the fist goes up instead. Everything is laid out from the chest, so it holds whichever way the player stands.
  cheer(I, big) {
    const u = (this.time * 1.45) % 1, k = smooth(0, 0.16, u) * (1 - smooth(0.22, 0.85, u)), F = yaw(0.22), dir = (x, y, z) => v1.set(x, y, z).normalize().applyQuaternion(F);
    setQ(I, HIPS, yaw(0.12)); F.multiply(Q().setFromAxisAngle(X1, 0.06 + 0.14 * k)); setQ(I, CHEST, F); I[2] -= 0.05 + 0.06 * k; I[TWO] = 0;
    if (big) { setV(I, ARM.Left, dir(0.45, 0.35 + 0.30 * k, 0.55)); setV(I, ARM.Left + 3, dir(-0.10, 0.98, 0.10 + 0.25 * k)); }
    else { setV(I, ARM.Left, dir(0.42, -0.88, 0.12 + 0.28 * k)); setV(I, ARM.Left + 3, dir(-0.22, 0.72 - 0.42 * k, 0.62 + 0.30 * k)); }
    setV(I, ARM.Right, dir(-0.40, -0.90, -0.05 - 0.12 * k)); setV(I, ARM.Right + 3, dir(-0.12, -0.42, 0.88)); setQ(I, RACKET, basis(dir(0.30, 0.42, 0.85).clone(), dir(0.9, 0, -0.25).clone()));
  }

  leftArm(p, s) {
    const { W, P } = this, LH = this.hand.Left, on = smooth(0.35, 0.9, p[TWO]) * (1 - this.lunge), ry = V(0, 1, 0).applyQuaternion(this.racketQ), rn = V(0, 0, 1).applyQuaternion(this.racketQ);
    const T = this.wristL, hold = s.phase === 'Toss' || s.phase === 'ServeReady', fore = getV(p, ARM.Left + 3, V());
    // free hand: in line with the forearm, palm toward the body's middle; palm up when it carries the ball
    this.holding = damp(this.holding ?? 0, hold ? (this.dw > 0.5 ? -0.9 : 1) : 0, this.dw > 0.5 ? 20 : 9, this.dt); const palm = V(-1, 0, 0).applyQuaternion(W.Spine2).addScaledVector(UP, -0.35).lerp(v1.set(-0.25, 1, -0.15), this.holding);
    if (s.mood > 0) palm.set(-0.35, 0.15, -1).applyQuaternion(W.Spine2); // knuckles out
    const free = this.handFrom(LH, fore, palm);
    if (on > 0.001) {
      const g = this.racketPos.clone().addScaledVector(ry, clamp(p[GRIP], 0.10, 0.30)).addScaledVector(rn, hold ? 0.055 : 0), lq = basis(ry, rn.clone().multiplyScalar(-1)).multiply(LH.frame); // palms face each other
      T.lerp(g.sub(v1.copy(LH.grip).applyQuaternion(lq)), on); free.slerp(lq, on);
    }
    const max = (this.limb.LeftArm.a + this.limb.LeftArm.b) * 0.99; this.stretch('Left', T); v1.copy(T).sub(P.LeftArm); if (v1.length() > max) T.copy(P.LeftArm).addScaledVector(v1.normalize(), max);
    const put = () => { this.ik('LeftArm', P.LeftArm, T, this.pole.Left); this.fk('LeftForeArm'); W.LeftHand.copy(free); this.fk('LeftHand'); }, off = this.leftOff.multiplyScalar(Math.exp(-8 * this.dt)), T0 = T.clone(), n = on < 1 ? 7 : 5;
    T.addScaledVector(off, 1 - on); put(); for (let i = 0; i < n && this.armClear('Left', off); i++) { T.copy(T0).addScaledVector(off, 1 - on); put(); }
    this.leftHand.copy(LH.grip).applyQuaternion(W.LeftHand).add(P.LeftHand); this.onRacket = on;
  }
  handFrom(H, fin, palm) { // hand rotation that sends the fingers and the palm where asked
    const a = basis(H.fin, H.palm), b = basis(fin, palm); return b.multiply(a.invert());
  }

  head(dt, s, ball, p, toModel, act, tau) {
    const { W, P } = this, eye = toModel(ball, V());
    if (s.mood || s.idle) eye.set(0, s.mood < 0 ? 0.6 : 1.5, 5);
    if (act && act.has && tau > -0.06 && tau < 0.16 && act.hit) eye.copy(act.at);          // eyes stay on the contact for a moment after the ball has gone
    this.look.lerp(eye, 1 - Math.exp(-(act && Math.abs(tau) < 0.25 ? 22 : 11) * dt));
    this.fk('Head');
    const dir = v1.copy(this.look).sub(P.Head).normalize(), f = v2.set(0, 0, 1).applyQuaternion(W.Spine2), cy = Math.atan2(f.x, f.z), up = v3.set(0, 1, 0).applyQuaternion(W.Spine2).clone();
    const hy = clamp(wrap(Math.atan2(dir.x, dir.z) - cy), -1.2, 1.2), pitch = clamp(-Math.asin(clamp(dir.y, -0.95, 0.9)), -0.95, 0.65 + 0.4 * (this.mood > 0.3 ? this.dw : 0));
    const q = Q().setFromEuler(new THREE.Euler(pitch, cy + hy, 0, 'YXZ')), tilt = Q().setFromUnitVectors(UP, up); q.premultiply(Q().slerp(tilt, 0.25));
    q.slerp(getQ(p, HEAD, q2), s.mood < 0 ? 0.9 : 0.25);
    this.headQ ??= q.clone(); this.headQ.slerp(q, 1 - Math.exp(-18 * dt));
    W.Neck.copy(W.Spine2).slerp(this.headQ, 0.45); W.Head.copy(this.headQ);
  }

  // ---- feet: stuck to the court while they carry weight --------------------------------------
  feet(dt, s, p, c) {
    const slide = this.lunge > 0.3 && this.spd > 0.6;
    for (const sd of SIDES) {
      const f = this.foot[sd], o = FOOT[sd], k = this.legLen, mx = p[0] + p[o] * k, mz = p[1] + p[o + 2] * k, wx = s.x + mx * c, wz = s.z + mz * c, yw = p[o + 3], other = this.foot[sd === 'Left' ? 'Right' : 'Left'];
      if (!f.init) { f.init = true; f.err.set(0, 0, 0); f.ey = 0; f.locked = false; }
      const down = p[DOWN[sd]] > 0.5 && p[o + 1] < 0.1 && !slide;
      if (f.locked) {
        const gap = Math.hypot(f.lp.x - wx, f.lp.z - wz), twist = Math.abs(wrap(f.ly - yw));
        if (!down || gap > 0.34 || ((gap > 0.10 || twist > 0.5) && other.locked && this.spd < 1)) { f.locked = false; f.t = 0; f.far = gap; }
        else { f.err.set(f.lp.x - wx, 0, f.lp.z - wz); f.ey = wrap(f.ly - yw); }
      }
      if (!f.locked) {
        f.t = Math.min(1, f.t + dt / 0.20); const e = Math.exp(-(slide ? 20 : 15) * dt); f.err.multiplyScalar(e); f.ey *= e;
        if (down && f.err.length() < 0.022) { f.locked = true; f.lp.set(wx + f.err.x, 0, wz + f.err.z); f.ly = yw + f.ey; }
      }
      const step = f.locked ? 0 : Math.min(0.055, f.err.length() * 0.45); f.stepUp = damp(f.stepUp ?? 0, step, 30, dt);
      if (f.x !== undefined) { const jx = wx + f.err.x - f.x, jz = wz + f.err.z - f.z, j = Math.hypot(jx, jz), most = (8 + this.spd * 1.6) * dt; if (j > most && j < 1.5) { const k = most / j - 1; f.err.x += jx * k; f.err.z += jz * k; } }
      f.x = wx + f.err.x; f.z = wz + f.err.z;
      f.pos.set(wx + f.err.x, this.ankle + p[o + 1] * k + f.stepUp, wz + f.err.z); f.yaw = yw + f.ey; f.pitch = p[o + 4];
      if (f.pitch > 0.02) f.pos.y = Math.max(f.pos.y, this.ankle + Math.sin(f.pitch) * 0.125);        // heel up, ball of the foot on the ground
    }
  }
  footModel(sd, s, c, o) { const f = this.foot[sd]; return o.set((f.pos.x - s.x) * c, f.pos.y, (f.pos.z - s.z) * c); }

  legRoom(p, hipY) { // how much must the hips come down for the planted feet to reach?
    let need = 0; const s = this.root, c = this.c, max = (this.limb.LeftLeg.a + this.limb.LeftLeg.b) * 0.992;
    for (const sd of SIDES) {
      const T = this.footModel(sd, s, c, v2), H = v3.copy(this.off[sd + 'UpLeg']).applyQuaternion(this.W.Hips).add(v1.set(0, this.midHip, 0).applyQuaternion(this.W.Hips)).add(v1.set(p[0], hipY, p[1]));
      const flat = Math.hypot(T.x - H.x, T.z - H.z), dy = H.y - T.y; if (flat >= max) { need = Math.max(need, 0.2); continue; }
      need = Math.max(need, dy - Math.sqrt(max * max - flat * flat));
    }
    return clamp(need, 0, 0.3);
  }

  legs(p, c, s) {
    const { W, P } = this;
    for (const sd of SIDES) {
      this.fk(sd + 'UpLeg'); const f = this.foot[sd], T = this.footModel(sd, s, c, V()), hip = P[sd + 'UpLeg'];
      const pole = getV(p, KNEE[sd], V()).addScaledVector(v1.set(Math.sin(f.yaw), 0, Math.cos(f.yaw)), 0.35);
      const d = v1.copy(T).sub(hip), max = (this.limb.LeftLeg.a + this.limb.LeftLeg.b) * 0.998; if (d.length() > max) T.copy(hip).addScaledVector(d.normalize(), max);
      this.ik(sd + 'Leg', hip, T, pole); this.fk(sd + 'Leg'); this.fk(sd + 'Foot');
      W[sd + 'Foot'].setFromEuler(new THREE.Euler(f.pitch, f.yaw + (sd === 'Left' ? 0.06 : -0.06), 0, 'YXZ'));
      const near = 1 - smooth(0.03, 0.09, T.y - this.ankle - Math.sin(Math.max(0, f.pitch)) * 0.125);
      W[sd + 'ToeBase'].copy(W[sd + 'Foot']).multiply(q1.setFromAxisAngle(X1, f.pitch > 0 ? -f.pitch * 0.85 * near : 0));
    }
  }

  fingers(s) {
    const open = s.phase === 'Toss' && s.phaseT > 0.28 ? 0.10 : s.phase === 'Toss' || s.phase === 'ServeReady' ? 0.5 : s.mood > 0 ? 1.5 : 0.24 + 0.72 * this.onRacket;
    this.curl = damp(this.curl ?? open, open, 20, this.dt);
    for (const [side, curl] of [['Right', 1.18], ['Left', this.curl]]) {
      const H = this.hand[side];
      for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) for (let i = 1; i <= 3; i++) { const n = `${side}Hand${f}${i}`; this.B[n]?.quaternion.setFromAxisAngle(H.axis, H.sign * curl * [0.95, 1.15, 0.7][i - 1]); }
      for (let i = 1; i <= 3; i++) this.B[`${side}HandThumb${i}`]?.quaternion.setFromAxisAngle(H.thumb, Math.min(curl, 1.25) * [0.42, 0.50, 0.55][i - 1]);
      const k = side === 'Right' ? 1 : this.onRacket * (1 - 0.6 * smooth(0.18, 0.28, this.out[GRIP])); // firm on the handle, light on the throat
      if (k > 0) for (const n in H.hold.pose) this.B[side + 'Hand' + n]?.quaternion.slerp(H.hold.pose[n], k);
    }
  }

  expression(dt, s, act, tau, spd) {
    const { W, P } = this, F = this.face ??= { blink: 0, next: 1 + Math.random() * 3, effort: 0, shout: 0, smile: 0 }, ease = (k, v, r) => { F[k] += (v - F[k]) * (1 - Math.exp(-r * dt)); };
    if ((F.next -= dt) < 0) { F.next = 1.6 + Math.random() * 4; F.bt = 0; } F.bt = (F.bt ?? 9) + dt; F.blink = F.bt < 0.2 ? Math.sin(F.bt / 0.2 * Math.PI) : 0;
    const strain = act && Math.abs(tau) < 0.22 ? 0.9 : clamp((spd - 3) / 5, 0, 0.35);
    ease('effort', s.mood ? 0 : strain, 14); ease('shout', s.mood > 0 ? 0.30 + 0.12 * Math.sin(this.time * 5) : 0, 6); ease('smile', s.mood > 0 ? 0.5 : s.idle ? 0.16 : 0, 4);
    this.char.express({ blink: F.blink, effort: F.effort, shout: F.shout, smile: F.smile });
    const e = v1.copy(this.look).sub(P.Head).applyQuaternion(q1.copy(W.Head).invert()).normalize(); this.char.U.gaze.value.set(clamp(Math.atan2(e.x, e.z), -0.5, 0.5), clamp(-Math.asin(e.y), -0.3, 0.3));
  }
}
