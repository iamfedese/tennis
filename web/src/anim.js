// Player animation. Three layers, resolved every frame:
//   1. legs and hips from motion-captured locomotion, phase-matched to real ground speed
//   2. torso, racket and arms from authored strokes, timed backwards from the moment of contact
//   3. IK: feet stay planted, and the string bed meets the ball exactly where the simulation says
// Model space: +z faces the net, +x is the player's left. Every bone's rest rotation is identity.
import * as THREE from 'three';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
const UP = V(0, 1, 0);
const D2R = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const m4 = new THREE.Matrix4(), v1 = V(), v2 = V(), v3 = V(), v4 = V(), q1 = Q(), q2 = Q();

function basis(y, z, out = Q()) { // y kept, z orthogonalised
  const Y = v1.copy(y).normalize(), X = v2.crossVectors(Y, z).normalize(), Z = v3.crossVectors(X, Y);
  return out.setFromRotationMatrix(m4.makeBasis(X, Y, Z));
}
const yaw = (a) => Q().setFromAxisAngle(UP, a);

export const GRIP_TO_SWEET = 0.48;

// ---- Strokes ------------------------------------------------------------------------------
// Player space: [right, up, front] metres for a 1.83 m player; angles in degrees.
//  t: seconds from contact | hy/cy: hip and chest yaw (+ right) | ln: forward lean | sd: lean left
//  dr: hip drop | hop: feet off the ground | h: racket hand | y: racket direction | n: palm normal | l: free hand
// h/y at contact are solved from the ball. 'C' positions are relative to the ball.
//  x: extras. px/pz: hips right/front of the feet's centre | hp: extra pelvis pitch | e: where the racket elbow points
//     L, R: feet as [right, front, turned out to the right, up, heel lift in rad] | fw: 1 = feet follow exactly (in the air), 0 = they step there
const FEET = { L: [-0.2, 0.05, 0, 0, 0], R: [0.2, 0.05, 0, 0, 0] };
const K = (t, hy, cy, ln, sd, dr, hop, h, y, n, l, rel = 0, x = {}) => ({ t, hy, cy, ln, sd, dr, hop, h, y, n, l, rel, px: 0, pz: 0, hp: 0, fw: 0, ...FEET, ...x });
const STROKES = {
  forehand: { two: 0, prep: 0.62, end: 0.72, keys: [
    K(-0.62, 25, 52, 10, 0, 0.07, 0, [0.34, 1.22, 0.22], [-0.05, 0.92, 0.2], [0.35, 0.1, 0.9], [0.12, 1.26, 0.42]),
    K(-0.34, 48, 96, 8, -3, 0.12, 0, [0.60, 1.34, -0.34], [0.25, 0.86, -0.45], [0.75, 0.0, 0.6], [0.52, 1.22, 0.34]),
    K(-0.15, 34, 72, 10, -3, 0.13, 0, [0.72, -0.10, -0.62], [0.42, -0.28, -0.86], [0.55, -0.75, 0.35], [0.34, 1.22, 0.44], 1),
    K(-0.055, 8, 34, 10, 2, 0.09, 0, [-0.26, -0.03, -0.34], [0.74, -0.34, -0.58], [0.55, 0.0, 0.83], [0.06, 1.24, 0.40], 2),
    K(0, -6, 6, 9, 3, 0.05, 0, null, [0.93, -0.24, 0.12], [0.02, 0.05, 1], [-0.16, 1.22, 0.32]),
    K(0.07, -18, -22, 8, 4, 0.03, 0, [-0.46, 0.26, 0.24], [0.45, 0.42, 0.78], [-0.72, -0.15, 0.6], [-0.26, 1.20, 0.22], 2),
    K(0.19, -34, -58, 6, 2, 0.02, 0, [-0.14, 1.44, 0.42], [-0.82, 0.45, -0.1], [-0.2, -0.75, -0.55], [-0.36, 1.16, 0.12]),
    K(0.38, -36, -64, 6, 0, 0.04, 0, [-0.24, 1.38, 0.28], [-0.66, 0.1, -0.74], [-0.45, -0.85, 0.2], [-0.32, 1.10, 0.18]),
  ] },
  backhand: { two: 1, prep: 0.62, end: 0.72, keys: [
    K(-0.62, -25, -52, 10, 0, 0.07, 0, [-0.12, 1.12, 0.34], [-0.25, 0.9, 0.15], [0.2, 0.1, -0.95], null),
    K(-0.32, -52, -100, 9, 3, 0.12, 0, [-0.46, 1.12, -0.12], [-0.42, 0.55, -0.72], [0.75, 0.1, -0.6], null),
    K(-0.14, -36, -78, 11, 3, 0.13, 0, [-0.46, -0.10, -0.52], [-0.52, -0.38, -0.76], [0.7, 0.35, -0.6], null, 1),
    K(-0.05, -12, -44, 10, 0, 0.09, 0, [0.30, -0.02, -0.28], [-0.78, -0.30, -0.52], [0.5, 0.0, -0.85], null, 2),
    K(0, 2, -22, 9, -2, 0.05, 0, null, [-0.95, -0.20, 0.14], [0.0, -0.05, -1], null),
    K(0.08, 14, 8, 8, -3, 0.03, 0, [0.42, 0.24, 0.26], [-0.42, 0.45, 0.78], [0.75, 0.1, -0.6], null, 2),
    K(0.21, 28, 44, 6, -2, 0.02, 0, [0.20, 1.40, 0.40], [0.80, 0.50, -0.15], [0.1, 0.5, 0.8], null),
    K(0.40, 30, 50, 6, 0, 0.04, 0, [0.24, 1.36, 0.30], [0.66, 0.2, -0.7], [0.4, 0.7, 0.5], null),
  ] },
  slice: { two: 0, prep: 0.5, end: 0.66, keys: [ // one-handed backhand slice
    K(-0.5, -28, -58, 12, 0, 0.09, 0, [-0.18, 1.32, 0.26], [-0.15, 0.86, -0.3], [0.1, 0.3, -0.9], [-0.22, 1.42, 0.12]),
    K(-0.24, -46, -92, 12, 3, 0.14, 0, [-0.34, 1.48, -0.02], [-0.05, 0.62, -0.78], [0.35, -0.55, -0.7], [-0.42, 1.52, -0.26]),
    K(-0.07, -30, -66, 14, 3, 0.15, 0, [0.26, 0.24, -0.34], [-0.62, 0.35, -0.7], [0.35, -0.5, -0.8], [-0.5, 1.30, -0.36], 2),
    K(0, -22, -48, 15, 2, 0.14, 0, null, [-0.94, 0.20, 0.10], [0.0, -0.28, -0.96], [-0.55, 1.15, -0.36]),
    K(0.12, -14, -34, 14, 1, 0.12, 0, [0.44, -0.12, 0.34], [-0.62, 0.28, 0.7], [0.45, -0.6, -0.6], [-0.6, 1.10, -0.40], 2),
    K(0.30, -8, -22, 10, 0, 0.09, 0, [0.30, 1.12, 0.62], [-0.10, 0.62, 0.75], [0.3, -0.7, 0.5], [-0.45, 1.05, -0.1]),
  ] },
  sliceFh: { two: 0, prep: 0.45, end: 0.6, keys: [
    K(-0.45, 25, 55, 12, 0, 0.09, 0, [0.46, 1.36, 0.10], [0.15, 0.9, -0.3], [0.45, 0.1, 0.85], [0.18, 1.28, 0.42]),
    K(-0.22, 38, 74, 12, -2, 0.14, 0, [0.56, 1.50, -0.18], [0.35, 0.7, -0.62], [0.5, 0.45, 0.75], [0.36, 1.25, 0.42]),
    K(0, 6, 22, 14, 2, 0.14, 0, null, [0.90, 0.25, 0.12], [0.0, 0.28, 0.96], [-0.18, 1.16, 0.34]),
    K(0.12, -4, 2, 13, 2, 0.12, 0, [-0.50, -0.16, 0.36], [0.55, 0.28, 0.78], [-0.45, 0.5, 0.7], [-0.32, 1.12, 0.2], 2),
    K(0.30, -8, -14, 10, 0, 0.09, 0, [0.0, 1.05, 0.58], [-0.10, 0.6, 0.75], [-0.6, 0.4, 0.5], [-0.3, 1.1, 0.2]),
  ] },
  volleyFh: { two: 0, prep: 0.32, end: 0.45, keys: [
    K(-0.32, 14, 32, 14, 0, 0.12, 0, [0.42, 1.34, 0.22], [0.30, 0.9, -0.1], [0.2, 0.1, 0.95], [-0.02, 1.26, 0.42]),
    K(-0.10, 12, 28, 14, 0, 0.15, 0, [-0.38, -0.20, -0.20], [0.62, 0.66, -0.35], [0.1, 0.1, 1], [-0.1, 1.24, 0.42], 2),
    K(0, 4, 14, 15, 2, 0.15, 0, null, [0.80, 0.56, 0.12], [0.0, 0.12, 1], [-0.18, 1.2, 0.36]),
    K(0.12, 0, 6, 14, 2, 0.13, 0, [-0.44, -0.40, 0.22], [0.62, 0.62, 0.42], [-0.2, 0.2, 0.95], [-0.2, 1.18, 0.34], 2),
  ] },
  volleyBh: { two: 0, prep: 0.32, end: 0.45, keys: [
    K(-0.32, -14, -34, 14, 0, 0.12, 0, [-0.14, 1.34, 0.30], [-0.30, 0.9, -0.1], [0.0, -0.1, -1], [-0.2, 1.42, 0.24]),
    K(-0.10, -14, -36, 14, 0, 0.15, 0, [0.38, -0.20, -0.22], [-0.62, 0.66, -0.35], [0.0, -0.1, -1], [-0.36, 1.32, 0.02], 2),
    K(0, -8, -26, 15, -2, 0.15, 0, null, [-0.80, 0.56, 0.12], [0.0, -0.12, -1], [-0.46, 1.2, -0.1]),
    K(0.12, -4, -18, 14, -2, 0.13, 0, [0.44, -0.38, 0.24], [-0.62, 0.62, 0.42], [0.2, -0.2, -0.95], [-0.5, 1.15, -0.14], 2),
  ] },
};
// The serve, choreographed whole: weight back, forward under the toss, knees, racket drop, up through the ball, land inside the court.
const SL = [0.03, 0.24, 48, 0, 0], SR = [0.05, -0.23, 88, 0, 0];
const TROPHY = [64, 92, -7, -19, 0.21, 0, [0.52, 1.52, -0.24], [-0.10, 0.93, 0.32], [0.75, 0.1, 0.6], [-0.03, 2.03, 0.40], 0];
const TOSS = [ // time from the start of the toss
  K(0.0, 60, 74, 9, -2, 0.035, 0, [0.16, 1.05, 0.42], [-0.08, 0.40, 0.90], [0.9, 0.1, 0.0], [0.06, 1.10, 0.48], 0, { pz: 0.01, L: SL, R: SR }),
  K(0.16, 61, 78, 13, -3, 0.055, 0, [0.30, 0.86, 0.24], [0.20, -0.52, 0.82], [0.9, 0.2, 0.1], [0.10, 0.96, 0.52], 0, { pz: -0.07, L: [0.03, 0.24, 48, 0, -0.12], R: SR }),
  K(0.32, 64, 84, 3, -6, 0.06, 0, [0.52, 0.92, -0.12], [0.50, -0.60, -0.62], [0.8, 0.5, 0.2], [0.13, 1.88, 0.46], 0, { pz: -0.02, L: SL, R: SR }),
  K(0.58, 66, 92, -4, -13, 0.12, 0, [0.62, 1.30, -0.28], [0.42, 0.62, -0.66], [0.7, 0.3, 0.5], [0.02, 2.06, 0.42], 0, { pz: 0.08, L: SL, R: SR, e: [0.5, -0.3, -0.5] }),
  K(0.90, ...TROPHY, { pz: 0.17, L: SL, R: [0.05, -0.23, 88, 0, 0.22], e: [0.5, -0.1, -0.7] }),
];
STROKES.serve = { two: 0, prep: 0.24, end: 0.95, keys: [ // time from contact
  K(-0.26, ...TROPHY, { pz: 0.17, L: SL, R: [0.05, -0.23, 88, 0, 0.22], e: [0.5, -0.1, -0.7] }),
  K(-0.15, 42, 66, -9, -8, 0.08, 0, [0.40, 1.74, -0.16], [0.10, -0.88, -0.46], [0.85, 0.3, -0.2], [-0.08, 1.84, 0.46], 0, { pz: 0.25, fw: 0, L: [0.03, 0.24, 46, 0, 0.12], R: [0.05, -0.22, 80, 0, 0.55], e: [0.7, 0.6, -0.1] }),
  K(-0.075, 22, 34, -2, 12, -0.03, 0.05, [0.16, -0.66, -0.26], [0.26, -0.52, -0.82], [0.9, 0.1, 0.3], [-0.16, 1.44, 0.40], 2, { pz: 0.32, fw: 1, L: [0.03, 0.26, 40, 0.03, 0.75], R: [0.07, -0.14, 66, 0.04, 0.95], e: [0.9, 0.5, 0.3] }),
  K(0, 8, 6, 11, 25, -0.03, 0.15, null, [0.04, 0.98, 0.19], [0.05, -0.12, 1], [-0.10, 1.20, 0.26], 0, { pz: 0.38, fw: 1, L: [0.02, 0.32, 30, 0.13, 0.7], R: [0.12, -0.10, 50, 0.16, 1.0], e: [0.8, 0.3, 0.6] }),
  K(0.07, -4, -18, 25, 22, -0.01, 0.12, [0.0, -0.66, 0.36], [-0.04, 0.34, 0.94], [-0.85, -0.45, 0.1], [-0.08, 1.12, 0.20], 2, { pz: 0.44, fw: 1, L: [0.01, 0.44, 22, 0.09, 0.45], R: [0.15, -0.16, 42, 0.26, 1.1], e: [0.7, 0.5, 0.3] }),
  K(0.18, -18, -40, 40, 8, 0.10, 0, [-0.12, 1.00, 0.86], [-0.34, -0.62, 0.70], [-0.75, 0.2, -0.6], [-0.10, 1.08, 0.14], 0, { pz: 0.54, hp: 6, fw: 1, L: [0.0, 0.62, 14, 0, 0.0], R: [0.18, -0.22, 32, 0.40, 1.2] }),
  K(0.32, -24, -48, 38, 2, 0.13, 0, [-0.36, 0.80, 0.70], [-0.60, -0.70, -0.25], [-0.6, 0.5, -0.6], [-0.14, 1.08, 0.24], 0, { pz: 0.58, hp: 6, fw: 1, L: [0.0, 0.62, 12, 0, 0.0], R: [0.22, 0.06, 20, 0.28, 0.9] }),
  K(0.56, -10, -22, 24, 0, 0.09, 0, [-0.10, 0.92, 0.80], [-0.45, 0.20, 0.60], [-0.4, 0.4, -0.4], [-0.16, 1.04, 0.62], 0, { pz: 0.62, fw: 1, L: [-0.04, 0.60, 8, 0, 0.1], R: [0.24, 0.72, 4, 0, 0] }),
] };
STROKES.overhead = { two: 0, prep: 0.45, end: 0.75, keys: [
  K(-0.45, 45, 70, -2, -6, 0.10, 0, [0.46, 1.42, 0.04], [0.0, 0.98, 0.1], [0.6, 0.0, 0.8], [-0.02, 1.86, 0.44], 0, { pz: -0.04, e: [0.5, -0.1, -0.7] }),
  ...STROKES.serve.keys.map((k) => ({ ...k, fw: 0, pz: k.pz * 0.35, ...(k.t < -0.2 ? { dr: 0.13, sd: -12 } : {}) })),
] };
// Weight transfer for the strokes off the ground: [right, front] of the hips at every key.
for (const [n, w] of Object.entries({
  forehand: [[0.02, -0.02], [0.08, -0.07], [0.07, -0.03], [0.01, 0.05], [-0.02, 0.10], [-0.05, 0.13], [-0.07, 0.13], [-0.05, 0.09]],
  backhand: [[-0.02, -0.02], [-0.08, -0.07], [-0.07, -0.03], [-0.01, 0.05], [0.02, 0.10], [0.04, 0.13], [0.06, 0.13], [0.05, 0.09]],
  slice: [[-0.03, 0], [-0.08, -0.05], [-0.04, 0.05], [0.0, 0.12], [0.03, 0.17], [0.03, 0.14]],
  sliceFh: [[0.03, 0], [0.07, -0.05], [0.0, 0.10], [-0.02, 0.15], [-0.03, 0.12]],
  volleyFh: [[0.02, 0], [0.04, 0.03], [0.0, 0.12], [-0.02, 0.14]], volleyBh: [[-0.02, 0], [-0.04, 0.03], [0.0, 0.12], [0.02, 0.14]],
})) STROKES[n].keys.forEach((k, i) => { [k.px, k.pz] = w[i]; });
const READY = K(0, 0, 0, 20, 0, 0.095, 0, [0.10, 1.00, 0.40], [-0.34, 0.62, 0.68], [0.45, 0.1, 0.4], null);
const CARRY = K(0, 0, 0, 4, 0, 0.0, 0, [0.26, 0.84, 0.18], [0.05, -0.35, 0.92], [-0.9, 0.1, 0.0], [-0.26, 0.86, 0.10]);
const PREP_SERVE = TOSS[0];
const eul = (yw, pitch, roll) => Q().setFromEuler(new THREE.Euler(pitch * D2R, yw, -roll * D2R, 'YXZ'));
const JOY = [K(0, 0, 10, -2, 0, 0.02, 0, [0.34, 1.90, 0.16], [0.1, 0.98, 0.1], [0, 0, 1], [-0.24, 1.42, 0.34]),
  K(0.5, 0, -6, 12, 0, 0.10, 0, [0.30, 1.22, 0.36], [0.1, 0.8, 0.5], [0.3, 0, 0.9], [-0.18, 1.46, 0.36])];
const SAD = K(0, 0, 8, 20, 2, 0.02, 0, [0.24, 0.80, 0.16], [0.0, -0.75, 0.6], [-0.9, 0.1, 0.0], [-0.24, 0.84, 0.08]);

const NUM = ['hy', 'cy', 'ln', 'sd', 'dr', 'hop', 'px', 'pz', 'hp', 'fw'], VEC = ['h', 'l', 'e'], FT = ['L', 'R'];
class Pose {
  constructor() { for (const k of NUM) this[k] = 0; this.h = V(); this.y = V(0, 1, 0); this.n = V(0, 0, 1); this.l = V(); this.e = V(); this.L = [...FEET.L]; this.R = [...FEET.R]; this.two = 1; }
  copy(p) { for (const k of NUM) this[k] = p[k]; this.h.copy(p.h); this.y.copy(p.y); this.n.copy(p.n); this.l.copy(p.l); this.e.copy(p.e); for (const f of FT) for (let i = 0; i < 5; i++) this[f][i] = p[f][i]; this.two = p.two; return this; }
  mix(p, t) {
    for (const k of NUM) this[k] += (p[k] - this[k]) * t;
    for (const v of VEC) this[v].lerp(p[v], t); for (const f of FT) for (let i = 0; i < 5; i++) this[f][i] += (p[f][i] - this[f][i]) * t; this.two += (p.two - this.two) * t;
    basis(this.y, this.n, q1); basis(p.y, p.n, q2); q1.slerp(q2, t);
    this.y.set(0, 1, 0).applyQuaternion(q1); this.n.set(0, 0, 1).applyQuaternion(q1);
    return this;
  }
  key(k, C, s, two) { // resolve a key into model space
    for (const f of NUM) this[f] = k[f];
    const r = (a, o) => o.set(-a[0], a[1], a[2]);
    r(k.y, this.y).normalize(); r(k.n, this.n);
    if (!k.h) this.h.copy(C).addScaledVector(this.y, -GRIP_TO_SWEET);
    else if (k.rel === 1) { r(k.h, this.h); this.h.x *= s; this.h.z = this.h.z * s; this.h.y = C.y + k.h[1] - 0.05; }
    else if (k.rel === 2) { r(k.h, this.h).add(C); }
    else r(k.h, this.h).multiplyScalar(s);
    this.two = k.l ? 0 : two;
    if (k.l) r(k.l, this.l).multiplyScalar(s); else this.l.copy(this.h);
    if (k.e) r(k.e, this.e); else this.e.set(0, 0, 0);
    this.px *= s; this.pz *= s;
    for (const f of FT) for (let i = 0; i < 5; i++) this[f][i] = k[f][i];
    return this;
  }
}

const pa = new Pose(), pb = new Pose(), pc = new Pose(), pd = new Pose();
// Non-uniform Catmull-Rom through the keys: no velocity kinks through the hitting zone.
function sampleKeys(keys, t, C, s, two, out) {
  const n = keys.length;
  if (t <= keys[0].t) return out.key(keys[0], C, s, two);
  if (t >= keys[n - 1].t) return out.key(keys[n - 1], C, s, two);
  let i = 0; while (keys[i + 1].t < t) i++;
  const k1 = keys[i], k2 = keys[i + 1], k0 = keys[Math.max(0, i - 1)], k3 = keys[Math.min(n - 1, i + 2)];
  const h = k2.t - k1.t, u = (t - k1.t) / h, u2 = u * u, u3 = u2 * u;
  const w1 = 2 * u3 - 3 * u2 + 1, w2 = 1 - w1, g1 = (u3 - 2 * u2 + u) * h, g2 = (u3 - u2) * h;
  pa.key(k0, C, s, two); pb.key(k1, C, s, two); pc.key(k2, C, s, two); pd.key(k3, C, s, two);
  const t0 = Math.max(k2.t - k0.t, 1e-3), t3 = Math.max(k3.t - k1.t, 1e-3);
  const f = (a, b, c, d) => b * w1 + c * w2 + (c - a) / t0 * g1 + (d - b) / t3 * g2;
  for (const k of NUM) out[k] = f(pa[k], pb[k], pc[k], pd[k]);
  for (const q of FT) for (let i = 0; i < 5; i++) out[q][i] = f(pa[q][i], pb[q][i], pc[q][i], pd[q][i]);
  out.fw = clamp(out.fw, 0, 1);
  for (const k of VEC) out[k].set(f(pa[k].x, pb[k].x, pc[k].x, pd[k].x), f(pa[k].y, pb[k].y, pc[k].y, pd[k].y), f(pa[k].z, pb[k].z, pc[k].z, pd[k].z));
  out.two = pb.two + (pc.two - pb.two) * u;
  basis(pb.y, pb.n, q1); basis(pc.y, pc.n, q2); q1.slerp(q2, u < 0.5 && k2.t <= 0 ? u * u * (3 - 2 * u) * 0.5 + u * 0.5 : u);
  out.y.set(0, 1, 0).applyQuaternion(q1); out.n.set(0, 0, 1).applyQuaternion(q1);
  return out;
}

// ---- Skeleton helper ----------------------------------------------------------------------
const SPINE = ['Spine', 'Spine1', 'Spine2'];
const LIMBS = { LeftArm: ['LeftArm', 'LeftForeArm', 'LeftHand'], RightArm: ['RightArm', 'RightForeArm', 'RightHand'],
  LeftLeg: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'], RightLeg: ['RightUpLeg', 'RightLeg', 'RightFoot'] };

const SHy = (a) => a.shift.y * a.reachW;

export class Animator {
  constructor(char, motion) {
    this.char = char;
    this.motion = motion;
    const B = this.B = char.bones;
    this.names = motion.bones;
    this.rest = {}; this.off = {}; this.W = {}; this.P = {}; this.parent = {};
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
      const y = across.clone().addScaledVector(fin, 0.35).normalize();
      this.hand[s] = { frame: basis(y, palm).invert(), grip: mid.clone().sub(w).multiplyScalar(0.86).addScaledVector(palm, 0.028), axis: across, sign: 1, palm, fin };
      // curl direction: fingers must rotate toward the palm
      const test = fin.clone().applyAxisAngle(across, 0.5).dot(palm);
      this.hand[s].sign = test > 0 ? 1 : -1;
    }
    this.foot = {};
    for (const s of ['Left', 'Right']) this.foot[s] = { pos: V(), yaw: 0, from: V(), fromYaw: 0, t: 1, dur: 0.2, lock: V(), w: 0, locked: false, lift: 0, init: false };
    this.phase = 0; this.turn = 0; this.loco = 0; this.time = Math.random() * 10; this.strokeT = 9; this.stroke = null; this.C = V();
    this.pose = new Pose().key(READY, this.C, this.scale, 1); this.target = new Pose(); this.from = new Pose(); this.blend = 1;
    this.mode = ''; this.vel = V(); this.lastV = V(); this.lag = V(); this.lagV = V(); this.split = 9; this.armW = 1; this.on = 0; this.reachW = 0; this.dt = 0; this.look = V(0, 1.2, 8); this.dive = 0;
    this.racketPos = V(); this.racketQ = Q(); this.leftHand = V(); this.root = V(); this.moodT = 0; this.hopY = 0; this.hipOff = V();
  }

  resetFeet() { for (const f of Object.values(this.foot)) { f.init = false; f.locked = false; f.w = 0; } this.lastV.set(0, 0, 0); this.char.reset(); }
  onHit() { this.strokeT = 0; }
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

  // Where must the hips be for the arm to meet the ball comfortably? Solved once for the moment of contact, then eased in and out.
  reach(mode) {
    const t = this.strokeT;
    this.shift ??= V(); this.reachC ??= V(9, 9, 9);
    if (!this.stroke || (mode !== 'stroke' && mode !== 'swing')) { this.reachW = 0; this.reachC.set(9, 9, 9); return; }
    const serve = this.stroke === 'serve';
    const w = smooth(serve ? -0.2 : -0.36, -0.015, t) * (1 - smooth(0.05, serve ? 0.3 : 0.5, t)); this.reachW = Math.min(w, this.reachW + this.dt * 9); // a late lunge still starts from where the body is
    if (this.reachC.distanceTo(this.C) < 0.004 && this.reachS === this.stroke) return;
    this.reachC.copy(this.C); this.reachS = this.stroke;
    const { W, P } = this, S = STROKES[this.stroke], p = sampleKeys(S.keys, 0, this.C, this.scale, S.two, this.probe ??= new Pose());
    const arm = this.limb.RightArm.a + this.limb.RightArm.b, RH = this.hand.Right;
    const wrist = p.h.clone().sub(RH.grip.clone().applyQuaternion(basis(p.y, p.n).multiply(RH.frame)));
    const base = V(p.px, this.rest.Hips.y - 0.015 - p.dr * this.scale + p.hop * this.scale, p.pz), sh = this.shift.set(0, 0, 0);
    W.Hips.copy(eul(-p.hy * D2R, p.ln * 0.42 + p.hp, p.sd * 0.3)); const chest = eul(-p.cy * D2R, p.ln, p.sd);
    SPINE.forEach((n, i) => W[n].copy(W.Hips).slerp(chest, [0.3, 0.68, 1][i]));
    for (let i = 0; i < 5; i++) {
      P.Hips.copy(base).add(sh); this.spineFk(); this.clavicle('Right', wrist, 1);
      const d = v1.copy(wrist).sub(P.RightArm), len = d.length(), far = len - arm * (serve ? 0.985 : 0.955), near = arm * (serve ? 0.93 : 0.8) - len;
      if (far > 0) sh.addScaledVector(d, far / len); else if (near > 0) sh.addScaledVector(d, -near / len); else break;
      sh.y = clamp(sh.y, -0.34, 0.26); const h = Math.hypot(sh.x, sh.z); if (h > 0.5) { sh.x *= 0.5 / h; sh.z *= 0.5 / h; }
    }
  }

  fk(name) {
    const p = this.parent[name];
    if (p) this.P[name].copy(this.off[name]).applyQuaternion(this.W[p]).add(this.P[p]);
  }

  // s: player snapshot (see main.js), ball: world position
  update(dt, s, ball) {
    const { W, P, scale } = this;
    dt = this.dt = Math.min(dt, 0.05);
    this.time += dt; this.strokeT += dt; this.split += dt;
    const base = s.side > 0 ? Math.PI : 0;
    this.root.set(s.x, 0, s.z);
    this.baseYaw = base;
    const c = Math.cos(base);                 // world <-> model is a half turn
    const toModel = (v, o = V()) => o.set((v.x - s.x) * c, v.y, (v.z - s.z) * c);
    const vx = s.vx * c, vz = s.vz * c, spd = Math.hypot(vx, vz);
    this.vel.set(vx, 0, vz);

    // ---- which pose do we want? -------------------------------------------------------
    const tgt = this.target;
    let mode = 'ready', snap = 9;
    const committed = s.phase === 'Commit' || s.phase === 'Dive';
    if (committed) {
      mode = 'stroke';
      toModel(s.contact, this.C);
      const low = s.button === 2 && s.shotGuess !== 'smash';
      const volley = s.volley;
      this.stroke = s.stroke === 'Overhead' ? 'overhead' : volley ? (s.stroke === 'Forehand' ? 'volleyFh' : 'volleyBh')
        : low ? (s.stroke === 'Forehand' ? 'sliceFh' : 'slice') : (s.stroke === 'Forehand' ? 'forehand' : (s.phase === 'Dive' ? 'slice' : 'backhand'));
      const S = STROKES[this.stroke];
      sampleKeys(S.keys, Math.max(-s.ttc, -S.prep), this.C, scale, S.two, tgt);
      this.strokeT = -s.ttc;
    } else if (s.phase === 'Toss') {
      if (s.ttc > 0) { mode = 'swing'; this.stroke = 'serve'; toModel(s.serveContact ?? ball, this.C); this.strokeT = -s.ttc; sampleKeys(STROKES.serve.keys, -s.ttc, this.C, scale, 0, tgt); }
      else { mode = 'toss'; this.stroke = null; sampleKeys(TOSS, s.phaseT, this.C, scale, 0, tgt); const gone = smooth(1.17, 1.46, s.phaseT); if (gone > 0) tgt.mix(pa.key(PREP_SERVE, this.C, scale, 0), gone); }
    } else if (this.stroke && this.strokeT < STROKES[this.stroke].end) {
      mode = 'stroke';
      const S = STROKES[this.stroke], last = S.keys[S.keys.length - 1].t;
      sampleKeys(S.keys, Math.min(this.strokeT, last), this.C, scale, S.two, tgt);
      const out = smooth(last, S.end, this.strokeT);
      if (out > 0) tgt.mix(pa.key(READY, this.C, scale, 1), out);
    } else if (s.phase === 'ServeReady') { mode = 'serveReady'; tgt.key(PREP_SERVE, this.C, scale, 0); const b = Math.sin(this.time * 2.2) * 0.01; tgt.h.y += b; tgt.l.y += b; }
    else if (s.mood > 0) { mode = 'joy'; const u = 0.5 + 0.5 * Math.sin(this.time * 7); tgt.key(JOY[0], this.C, scale, 0); tgt.mix(pa.key(JOY[1], this.C, scale, 0), smooth(0.2, 0.8, u)); }
    else if (s.mood < 0) { mode = 'sad'; tgt.key(SAD, this.C, scale, 0); }
    else if (s.idle) { mode = 'carry'; tgt.key(CARRY, this.C, scale, 0); }
    else {
      tgt.key(READY, this.C, scale, 1);
      const bob = Math.sin(this.time * 5.2);
      tgt.dr += 0.012 * bob; tgt.h.y += 0.012 * bob; tgt.cy += 3 * Math.sin(this.time * 1.7);
      if (s.phase === 'Armed') { tgt.cy += s.ballSide * 38; tgt.hy += s.ballSide * 12; }
      // split step: a small hop as the opponent hits
      if (this.split < 0.34) { const u = this.split / 0.34; tgt.hop = 0.09 * Math.sin(u * Math.PI); tgt.dr += 0.07 * smooth(0.6, 1, u); }
      else if (this.split < 0.6) tgt.dr += 0.07 * (1 - smooth(0.34, 0.6, this.split));
    }
    if (mode !== this.mode) {
      this.from.copy(this.pose); this.blend = 0;
      const quick = mode === 'stroke' && this.mode === 'swing';
      this.blendDur = quick ? 0.001 : mode === 'stroke' ? clamp(s.ttc * 0.45, 0.05, 0.2) : mode === 'swing' ? clamp(s.ttc * 0.6, 0.06, 0.16) : mode === 'toss' ? 0.12 : 0.28;
      this.mode = mode; this.moodT = 0;
    }
    this.blend = Math.min(1, this.blend + dt / this.blendDur);
    if (this.blend < 1) { const e = this.blend * this.blend * (3 - 2 * this.blend); pd.copy(tgt); tgt.copy(this.from).mix(pd, e); }
    this.pose.copy(tgt);
    const p = this.pose;
    const strokeOn = mode === 'stroke' || mode === 'toss' || mode === 'swing' || mode === 'serveReady';
    this.reach(mode);
    this.on = strokeOn ? Math.min(1, this.on + dt / clamp(-this.strokeT * 0.7, 0.07, 0.16)) : Math.max(0, this.on - dt / 0.18); const inSwing = smooth(0, 1, this.on);
    const rw = strokeOn ? this.reachW : 0, SH = this.shift;

    // ---- locomotion -------------------------------------------------------------------
    const diving = s.phase === 'Dive' || s.phase === 'GetUp';
    this.dive = damp(this.dive, diving && !(s.phase === 'GetUp' && s.phaseT > 0.32) ? 1 : 0, s.phase === 'Dive' ? 11 : 7, dt);
    const moveA = Math.atan2(vx, vz);
    let wantTurn = 0;
    if (spd > 1.2) {
      const run = smooth(2.5, 3.6, spd);
      const lim = Math.abs(moveA) > 2.3 && spd < 3.6 ? 0 : 1;      // backpedal unless really chasing
      wantTurn = moveA * lim * (0.18 + 0.72 * run);
      if (committed) wantTurn *= smooth(0.05, 0.5, s.ttc);
    }
    if (strokeOn && spd < 1.8) wantTurn = 0;
    this.turn = damp(this.turn, wantTurn, 11, dt);
    const legYaw = this.turn - p.hy * D2R * (1 - smooth(1.6, 3.2, spd)); // + right = clockwise = -yaw
    this.loco = damp(this.loco, smooth(0.55, 1.5, spd) * (1 - this.dive), 14, dt);
    const a = moveA - this.turn;
    let fw = Math.max(0, Math.cos(a)), bk = Math.max(0, -Math.cos(a)), lt = Math.max(0, Math.sin(a)), rt = Math.max(0, -Math.sin(a));
    fw *= fw; bk *= bk; lt *= lt; rt *= rt;
    const M = this.motion.clips;
    const r1 = smooth(1.3, 2.5, spd), r2 = smooth(2.7, 3.7, spd);
    const mix = [[M.walk, fw * (1 - r1)], [M.jog, fw * r1 * (1 - r2)], [M.run, fw * r1 * r2], [M.back, bk], [M.shuffleL, lt], [M.shuffleR, rt]].filter((m) => m[1] > 0.02);
    const tot = mix.reduce((t, m) => t + m[1], 0) || 1;
    let hip = this.rest.LeftUpLeg.y, rate = 0;
    if (mix.length) {
      hip = 0;
      mix.forEach(([cl, w], k) => {
        w /= tot;
        hip += this.sampleClip(cl, this.phase, w, k === 0) * this.legLen + this.seat.get(cl) * w;
        rate += w * clamp(spd / Math.hypot(...cl.speed), 0.55, 1.75) / cl.time;
      });
      this.phase = (this.phase + rate * dt) % 1;
    }
    const contact = { Left: 0, Right: 0 };
    for (const [cl, w] of mix) for (const [k, sd] of ['Left', 'Right'].entries()) contact[sd] += (cl.contact[k][Math.floor(this.phase * this.motion.frames) % this.motion.frames] === '1' ? w : 0) / tot;
    const L = this.loco, turnQ = yaw(this.turn);
    const lean = V(vx, 0, vz).sub(this.lastV).divideScalar(Math.max(dt, 1e-3)); this.lastV.set(vx, 0, vz);
    this.accel ??= V(); this.accel.lerp(lean.clampLength(0, 22), 1 - Math.exp(-9 * dt));

    // ---- hips and spine ---------------------------------------------------------------
    const leanAxis = V(this.accel.z, 0, -this.accel.x);           // tip into the acceleration
    const leanQ = Q().setFromAxisAngle(leanAxis.length() > 0.1 ? leanAxis.clone().normalize() : UP, leanAxis.length() * 0.011);
    const hipsA = eul(-p.hy * D2R, p.ln * 0.42 + p.hp, p.sd * 0.3);
    for (const [k, n] of this.names.entries()) { const A = this.acc[k]; W[n].set(A[0], A[1], A[2], A[3]).normalize(); if (this.align[n]) W[n].multiply(this.align[n]); W[n].premultiply(turnQ); }
    if (!mix.length) for (const n of this.names) W[n].identity();
    const hipsM = W.Hips.clone();
    W.Hips.copy(hipsA).slerp(hipsM, L * (0.9 - 0.35 * inSwing)).premultiply(leanQ);
    const chestA = eul(-p.cy * D2R + this.turn * 0.45 * (1 - inSwing), p.ln, p.sd);
    const chestM = W.Spine2.clone();
    const chest = chestA.slerp(chestM, L * (0.55 - 0.47 * inSwing)).premultiply(leanQ);
    SPINE.forEach((n, i) => W[n].copy(W.Hips).slerp(chest, [0.3, 0.68, 1][i]));

    // hip position
    const drop = p.dr * (1 - 0.55 * L) + Math.max(0, -SH.y) * rw;
    const hipA = this.rest.LeftUpLeg.y - 0.015 - drop * scale;
    const hipM = hip;
    const airborne = p.hop * scale + Math.max(0, SH.y) * rw;
    let hipY = hipA + (hipM - hipA) * L + (this.rest.Hips.y - this.rest.LeftUpLeg.y) + airborne;
    P.Hips.set(p.px * (1 - 0.6 * L) + SH.x * rw, hipY, p.pz * (1 - 0.6 * L) + SH.z * rw);
    if (this.dive > 0.01) {
      const dv = v1.set(this.C.x, 0, this.C.z); const dl = dv.length() || 1; dv.divideScalar(dl);
      const da = Q().setFromAxisAngle(V(dv.z, 0, -dv.x), 1.18).multiply(yaw(Math.atan2(dv.x, dv.z) * 0.6));
      W.Hips.slerp(da, this.dive); SPINE.forEach((n) => W[n].slerp(da, this.dive * 0.9));
      const fall = s.phase === 'Dive' ? smooth(0.3, 0, s.ttc) : 1;
      P.Hips.y += ((0.34 + 0.35 * (1 - fall)) - P.Hips.y) * this.dive;
    }
    const spineFk = () => this.spineFk();
    const mArm = {}; for (const n of ['LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand']) mArm[n] = W[n].clone();
    spineFk();

    // ---- racket and arms --------------------------------------------------------------
    const armWant = strokeOn || mode === 'joy' ? 1 : 1 - 0.75 * smooth(2.2, 3.8, spd);
    this.armW = damp(this.armW, armWant, strokeOn ? 22 : 8, dt);
    const rq = basis(p.y, p.n);
    if (this.mode === 'ready' || this.mode === 'carry' || this.mode === 'sad') { // carried with the body
      const by = yaw(this.turn * 0.55);
      p.h.applyQuaternion(by); p.l.applyQuaternion(by); rq.premultiply(by);
    }
    const RH = this.hand.Right, LH = this.hand.Left;
    const handQ = rq.clone().multiply(RH.frame);
    const wrist = p.h.clone().sub(RH.grip.clone().applyQuaternion(handQ));
    this.clavicle('Right', wrist, this.armW);
    // last resort: the shoulder stretches, the hips give a little, before the arm ever over-extends
    const max = (this.limb.RightArm.a + this.limb.RightArm.b) * 0.985;
    for (let it = 0; it < 3; it++) {
      const d = v1.copy(wrist).sub(P.RightArm); const over = d.length() - max;
      if (over <= 0) break;
      d.normalize();
      if (it === 0) { const r = Math.min(0.5, over * 2.2); W.RightShoulder.premultiply(Q().setFromUnitVectors(v2.copy(P.RightArm).sub(P.RightShoulder).normalize(), v3.copy(P.RightArm).sub(P.RightShoulder).normalize().lerp(d, r).normalize())); this.fk('RightArm'); continue; }
      const k = Math.min(over * 1.05, 0.08) * this.armW;
      P.Hips.x += d.x * k; P.Hips.z += d.z * k; P.Hips.y += Math.min(0.03, d.y * k * 0.8);
      const sh = W.RightShoulder.clone(); spineFk(); W.RightShoulder.copy(sh); this.fk('RightArm');
    }
    const chestYaw = v1.set(0, 0, 1).applyQuaternion(W.Spine2), rightDir = v2.set(-1, 0, 0).applyQuaternion(W.Spine2);
    const poleR = V(0, -0.75, 0).addScaledVector(rightDir, p.h.y > P.RightArm.y ? 0.95 : 0.55).addScaledVector(chestYaw, -0.45);
    poleR.addScaledVector(p.e, 1.6);
    const poleL = V(0, -0.8, 0).addScaledVector(rightDir, -0.6).addScaledVector(chestYaw, -0.35);
    for (const n of ['RightArm', 'RightForeArm', 'RightHand']) W[n].copy(mArm[n]);
    this.ik('RightArm', P.RightArm, wrist, poleR, this.armW);
    W.RightHand.slerp(handQ, this.armW);
    this.fk('RightForeArm'); this.fk('RightHand');
    this.racketQ.copy(W.RightHand).multiply(Q().copy(RH.frame).invert());
    this.racketPos.copy(RH.grip).applyQuaternion(W.RightHand).add(P.RightHand);
    // left hand: on the racket when it should be, otherwise free
    const ry = v1.set(0, 1, 0).applyQuaternion(this.racketQ).clone(), rn = V(0, 0, 1).applyQuaternion(this.racketQ);
    const on = p.two * smooth(0.5, 0.85, this.armW);
    const twoGrip = this.mode === 'stroke' && this.stroke === 'backhand';
    const gripPt = this.racketPos.clone().addScaledVector(ry, twoGrip ? 0.105 : 0.29);
    const lq = basis(ry, rn.clone().multiplyScalar(-1)).multiply(LH.frame);
    const lw = gripPt.sub(LH.grip.clone().applyQuaternion(lq));
    const freeQ = basis(V(0.2, 0.9, 0.3), V(-0.5, 0.2, 0.8)).multiply(LH.frame);
    if (mode === 'toss' || mode === 'swing' || mode === 'serveReady') basis(V(0, 0.15, 1), V(0, 1, -0.1), freeQ).multiply(LH.frame); // palm up, holding the ball
    const free = p.l.clone().sub(LH.grip.clone().applyQuaternion(freeQ));
    const T = free.lerp(lw, on);
    const lmax = (this.limb.LeftArm.a + this.limb.LeftArm.b) * 0.99;
    this.clavicle('Left', T, this.armW);
    v1.copy(T).sub(P.LeftArm); if (v1.length() > lmax) T.copy(P.LeftArm).addScaledVector(v1.normalize(), lmax);
    for (const n of ['LeftArm', 'LeftForeArm', 'LeftHand']) W[n].copy(mArm[n]);
    this.ik('LeftArm', P.LeftArm, T, poleL, this.armW);
    W.LeftHand.slerp(freeQ.slerp(lq, on), this.armW);
    this.fk('LeftForeArm'); this.fk('LeftHand');
    this.twist('Left'); this.twist('Right');
    this.leftHand.copy(LH.grip).applyQuaternion(W.LeftHand).add(P.LeftHand);

    // ---- head follows the ball --------------------------------------------------------
    const eye = toModel(ball, v4.clone());
    if (s.mood || s.idle) eye.set(0, s.mood < 0 ? 0.6 : 1.5, 5);
    this.look.lerp(eye, 1 - Math.exp(-13 * dt));
    this.fk('Head');
    const dir = v1.copy(this.look).sub(P.Head).normalize();
    const cyaw = Math.atan2(chestYaw.x, chestYaw.z);
    let hy = Math.atan2(dir.x, dir.z) - cyaw; hy = Math.atan2(Math.sin(hy), Math.cos(hy));
    const pitch = -Math.asin(clamp(dir.y, -0.75, 0.8));
    const headQ = Q().setFromEuler(new THREE.Euler(clamp(pitch, -0.8, 0.6), cyaw + clamp(hy, -1.25, 1.25), 0, 'YXZ'));
    W.Neck.copy(W.Spine2).slerp(headQ, 0.45); W.Head.copy(headQ);

    // ---- feet -------------------------------------------------------------------------
    this.feet(dt, s, p, L, contact, legYaw, strokeOn, airborne, c);

    // ---- fingers ----------------------------------------------------------------------
    for (const [side, curl] of [['Right', 1], ['Left', mode === 'toss' || mode === 'swing' || mode === 'serveReady' ? (mode === 'swing' || (s.phaseT > 0.3 && mode === 'toss') ? 0.12 : 0.5) : 0.28 + 0.62 * on]]) {
      const H = this.hand[side];
      for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) for (let i = 1; i <= 3; i++) {
        const n = `${side}Hand${f}${i}`; this.B[n]?.quaternion.setFromAxisAngle(H.axis, H.sign * curl * [0.95, 1.15, 0.7][i - 1]);
      }
      for (let i = 1; i <= 3; i++) this.B[`${side}HandThumb${i}`]?.quaternion.setFromAxisAngle(H.fin, (side === 'Right' ? 1 : -1) * curl * [0.35, 0.3, 0.3][i - 1]);
    }

    // ---- write to bones ---------------------------------------------------------------
    this.char.root.position.copy(this.root); this.char.root.rotation.y = base;
    this.B.Hips.position.copy(P.Hips); this.B.Hips.quaternion.copy(W.Hips);
    for (const n of this.names) { const pn = this.parent[n]; if (pn && this.B[n]) this.B[n].quaternion.copy(q1.copy(W[pn]).invert().multiply(W[n])); }

    // ---- face: breathing, blinking, effort -------------------------------------------
    const F = this.face ??= { blink: 0, next: 1 + Math.random() * 3, effort: 0, shout: 0, smile: 0 }, ease = (k, v, r) => { F[k] += (v - F[k]) * (1 - Math.exp(-r * dt)); };
    if ((F.next -= dt) < 0) { F.next = 1.6 + Math.random() * 4; F.bt = 0; } F.bt = (F.bt ?? 9) + dt; F.blink = F.bt < 0.2 ? Math.sin(F.bt / 0.2 * Math.PI) : 0;
    const strain = strokeOn && this.stroke && Math.abs(this.strokeT) < 0.22 ? 0.9 : clamp((spd - 3) / 5, 0, 0.35);
    ease('effort', s.mood ? 0 : strain, 14); ease('shout', s.mood > 0 ? 0.75 + 0.25 * Math.sin(this.time * 5) : 0, 6); ease('smile', s.idle ? 0.16 : 0, 4);
    this.char.express({ blink: F.blink, effort: F.effort, shout: F.shout, smile: F.smile });
    const e = v1.copy(this.look).sub(P.Head).applyQuaternion(q1.copy(W.Head).invert()).normalize(); this.char.U.gaze.value.set(clamp(Math.atan2(e.x, e.z), -0.5, 0.5), clamp(-Math.asin(e.y), -0.3, 0.3));

    // ---- clothes and hair -------------------------------------------------------------
    if (!this.lastHip || this.lastHip.distanceTo(this.root) > 0.9) this.char.reset(); (this.lastHip ??= V()).copy(this.root);
    this.char.physics(dt);
  }

  feet(dt, s, p, L, contact, legYaw, strokeOn, airborne, c) {
    const { W, P, foot, scale } = this;
    const stance = this.stance(strokeOn, s);
    const wx = (v) => s.x + v.x * c, wz = (v) => s.z + v.z * c;
    const other = { Left: 'Right', Right: 'Left' };
    // where locomotion puts the ankles
    const loc = {};
    for (const sd of ['Left', 'Right']) { this.fk(sd + 'UpLeg'); this.fk(sd + 'Leg'); this.fk(sd + 'Foot'); loc[sd] = P[sd + 'Foot'].clone(); loc[sd].y = Math.max(loc[sd].y, this.ankle * 0.8); }
    for (const sd of ['Left', 'Right']) {
      const f = foot[sd];
      const st = stance[sd];
      const want = V(st[0] * scale, this.ankle, st[1] * scale);
      if (strokeOn) { want.x += this.shift.x * this.reachW * 0.85; want.z += this.shift.z * this.reachW * 0.85; }
      const wyaw = st[2] * D2R, key = p[sd[0]];
      if (!f.init) { f.init = true; f.pos.set(wx(want), this.ankle, wz(want)); f.yaw = wyaw; f.lock.copy(f.pos); }
      // stepper: plant, and take a real step only when the body has moved off the foot
      const dx = wx(want) - f.pos.x, dz = wz(want) - f.pos.z, d = Math.hypot(dx, dz);
      if (p.fw > 0.01) { const e = p.fw >= 0.98 ? 1 : p.fw * 0.5; f.pos.lerp(v1.set(wx(want), this.ankle + key[3] * scale, wz(want)), e); f.yaw += (wyaw - f.yaw) * e; f.t = 1; f.air = key[3]; }
      else if (L > 0.6) { f.pos.set(wx(loc[sd]), loc[sd].y, wz(loc[sd])); f.t = 1; f.yaw = this.turn; }
      else if (f.t >= 1) {
        const urgent = strokeOn ? 0.07 : 0.13;
        if ((d > urgent || Math.abs(f.yaw - wyaw) > 0.5) && foot[other[sd]].t >= 0.7 && airborne < 0.02) { f.t = 0; f.from.copy(f.pos); f.fromYaw = f.yaw; f.dur = clamp(0.13 + d * 0.22, 0.13, 0.26); }
      }
      if (f.t < 1) {
        f.t = Math.min(1, f.t + dt / f.dur);
        const e = f.t * f.t * (3 - 2 * f.t);
        f.pos.lerpVectors(f.from, v1.set(wx(want), this.ankle, wz(want)), e);
        f.pos.y = this.ankle + Math.sin(f.t * Math.PI) * clamp(0.03 + f.from.distanceTo(f.pos) * 0.14, 0.03, 0.10);
        f.yaw = f.fromYaw + (wyaw - f.fromYaw) * e;
      }
      // running feet: hold the planted foot still in the world
      const down = L > 0.6 && contact[sd] > 0.5 && this.dive < 0.2;
      const lw = V(wx(loc[sd]), loc[sd].y, wz(loc[sd]));
      if (down && !f.locked) { f.locked = true; f.lock.copy(lw); }
      if (!down) f.locked = false;
      if (f.locked && f.lock.distanceTo(lw) > 0.34) f.lock.lerp(lw, 0.35);
      f.w = damp(f.w, f.locked ? 1 : 0, f.locked ? 40 : 16, dt);
      const run = lw.clone().lerp(v1.set(f.lock.x, lw.y, f.lock.z), f.w * 0.85);
      const world = f.pos.clone().lerp(run, L);
      const heel = strokeOn ? key[4] * (1 - L) : 0;
      const T = V((world.x - s.x) * c, world.y + airborne * (1 - p.fw) + Math.sin(Math.max(0, heel)) * 0.12 * scale + Math.max(0, SHy(this)) * p.fw, (world.z - s.z) * c);
      const hipJ = P[sd + 'UpLeg'];
      if (this.dive > 0.01) {
        const back = V(0, -0.94, 0.0).applyQuaternion(W.Hips).multiplyScalar(this.legLen * (sd === 'Left' ? 0.98 : 0.86)).add(hipJ); back.y = Math.max(back.y, 0.12);
        T.lerp(back, this.dive);
      }
      const yw = f.yaw * (1 - L) + legYaw * L;
      const pole = V(Math.sin(yw) + (sd === 'Left' ? 0.16 : -0.16), 0.1, Math.cos(yw));
      if (this.dive > 0.3) pole.set(0, -1, 0.3);
      // keep the hips low enough that both feet can reach
      this.ik(sd + 'Leg', hipJ, T, pole, this.dive > 0.01 || L < 0.98 || f.w > 0.02 ? 1 : 0.6);
      const footQ = W[sd + 'Foot'], flat = yaw(yw + (sd === 'Left' ? 0.12 : -0.12));
      const lift = clamp((T.y - this.ankle) / 0.12, 0, 1);
      const plant = (1 - L) * (1 - this.dive);
      footQ.slerp(flat, plant); if (this.dive > 0.01) footQ.slerp(W[sd + 'Leg'], this.dive * 0.8);
      if (Math.abs(heel) > 0.01) footQ.multiply(Q().setFromAxisAngle(V(1, 0, 0), heel));
      else if (plant > 0.5 && lift > 0.02) footQ.multiply(Q().setFromAxisAngle(V(1, 0, 0), lift * 0.5));
      if (strokeOn && plant > 0.5 && this.strokeT > -0.06 && this.strokeT < 0.6 && sd === 'Right' && !/slice|serve|overhead/.test(this.stroke)) footQ.multiply(Q().setFromAxisAngle(V(1, 0, 0), 0.75 * smooth(-0.06, 0.1, this.strokeT) * (1 - smooth(0.35, 0.6, this.strokeT)))); // back heel lifts
      W[sd + 'ToeBase'].copy(footQ); if (heel > 0.01 && T.y < this.ankle + 0.16) W[sd + 'ToeBase'].multiply(Q().setFromAxisAngle(V(1, 0, 0), -heel * 0.75 * (1 - clamp(key[3] / 0.08, 0, 1))));
      if (f.t >= 1) f.lift = lift;
    }
    const lo = this.limb.LeftLeg.a + this.limb.LeftLeg.b;
    void lo;
  }

  stance(strokeOn, s) { // [left+, front, yaw] for each foot
    if (this.dive > 0.2) return { Left: [0.2, -0.2, 0], Right: [-0.2, -0.2, 0] };
    if (strokeOn && (this.mode !== 'stroke' || this.stroke === 'serve')) { const k = (f) => [-this.pose[f][0], this.pose[f][1], -this.pose[f][2]]; return { Left: k('L'), Right: k('R') }; }
    if (this.stroke === 'overhead' && strokeOn) return this.strokeT > 0.05 ? { Left: [0.05, 0.30, -10], Right: [-0.22, 0.02, -35] } : { Left: [0.10, 0.20, -40], Right: [-0.24, -0.24, -85] };
    if (strokeOn && this.stroke) {
      const fin = this.strokeT > 0.12;
      if (/forehand|Fh/.test(this.stroke)) return fin ? { Left: [0.20, 0.22, -12], Right: [-0.28, 0.02, -5] } : { Left: [0.14, 0.26, -28], Right: [-0.34, -0.16, -70] };
      return fin ? { Left: [0.28, 0.0, 12], Right: [-0.16, 0.26, 20] } : { Left: [0.32, -0.16, 70], Right: [-0.10, 0.30, 40] };
    }
    if (this.mode === 'ready') return { Left: [0.26, 0.02, 14], Right: [-0.26, 0.02, -14] };
    return { Left: [0.13, 0.02, 10], Right: [-0.13, -0.02, -10] };
  }
}
