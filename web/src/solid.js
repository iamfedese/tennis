// The player's body as a handful of rounded shapes, clothes included, so the racket can be kept outside it.
import * as THREE from 'three';
const V = () => new THREE.Vector3(), lerp = (a, b, t) => a + (b - a) * t, a1 = V(), a2 = V(), a3 = V(), q1 = new THREE.Quaternion();

// The racket as points: round the frame, across the strings, down the throat and shaft. [x, y, half thickness]
export const RACKET_POINTS = [];
for (let i = 0; i < 20; i++) { const t = i / 20 * Math.PI * 2; RACKET_POINTS.push([Math.cos(t) * 0.125, 0.48 + Math.sin(t) * 0.16, 0.011]); }
for (const [x, y] of [[0, 0.48], [0.062, 0.48], [-0.062, 0.48], [0, 0.56], [0, 0.40], [0.055, 0.55], [-0.055, 0.55], [0.055, 0.41], [-0.055, 0.41]]) RACKET_POINTS.push([x, y, 0.004]);
for (const [x, y] of [[0.045, 0.285], [-0.045, 0.285], [0.022, 0.23], [-0.022, 0.23], [0, 0.17], [0, 0.11]]) RACKET_POINTS.push([x, y, 0.013]);
for (const [y, r] of [[0.05, 0.02], [0, 0.036], [-0.065, 0.02]]) RACKET_POINTS.push([0, y, r]); // the handle and the hand on it

export class Solid {
  constructor(legLen) { this.k = legLen / 0.92; this.s = []; this.n = 0; }
  add(a, b, ra, rb, part) { const o = this.s[this.n++] ??= { a: V(), b: V(), d: V() }; o.a.copy(a); o.b.copy(b); o.d.subVectors(o.b, o.a); o.l = Math.max(1e-6, o.d.lengthSq()); o.ra = ra; o.rb = rb; o.part = part; o.arm = /Arm|Fore/.test(part); }
  // P, W: joint positions and bone rotations in model space.
  build(P, W, free) {
    const k = this.k; this.n = 0;
    const side = (this.side ??= V()).set(1, 0, 0).applyQuaternion(W.Spine1), up = a2.set(0, 1, 0).applyQuaternion(W.Head), low = V().addVectors(P.LeftUpLeg, P.RightUpLeg).multiplyScalar(0.5);
    for (const s of [0.062 * k, -0.062 * k]) this.add(V().copy(low).addScaledVector(side, s), V().copy(P.Spine2).addScaledVector(side, s * 1.1), 0.122 * k, 0.118 * k, 'body');
    this.add(V().lerpVectors(P.LeftArm, P.RightArm, 0.18), V().lerpVectors(P.LeftArm, P.RightArm, 0.82), 0.095 * k, 0.095 * k, 'body');
    this.add(V().copy(P.Head).addScaledVector(up, 0.05 * k), V().copy(P.Head).addScaledVector(up, 0.13 * k), 0.10, 0.10, 'head');
    for (const sd of ['Left', 'Right']) {
      this.add(P[sd + 'UpLeg'], P[sd + 'Leg'], 0.118 * k, 0.088 * k, sd + 'Thigh'); this.add(P[sd + 'Leg'], P[sd + 'Foot'], 0.064 * k, 0.046 * k, sd + 'Shin');
      const toe = a3.set(0, -0.045, 0.15 * k).applyQuaternion(W[sd + 'Foot']).add(P[sd + 'Foot']); this.add(P[sd + 'Foot'], toe, 0.05, 0.045, sd + 'Foot');
    }
    for (const [t, r] of [[0.45, 0.085], [1, 0.07]]) this.add(V().lerpVectors(P.LeftUpLeg, P.LeftLeg, t), V().lerpVectors(P.RightUpLeg, P.RightLeg, t), r * k, r * k, 'between'); // never between the legs
    this.add(V().lerpVectors(P.LeftLeg, P.LeftFoot, 0.5), V().lerpVectors(P.RightLeg, P.RightFoot, 0.5), 0.04 * k, 0.04 * k, 'between');
    this.add(P.RightArm, P.RightForeArm, 0.055 * k, 0.046 * k, 'RightArm');
    if (free > 0.02) { const f = k * free; this.add(P.LeftArm, P.LeftForeArm, 0.055 * f, 0.046 * f, 'LeftArm'); this.add(P.LeftForeArm, P.LeftHand, 0.044 * f, 0.036 * f, 'LeftFore'); } // not the hand that holds the racket
    return this;
  }
  // How deep a point lies inside the body (negative: how far outside); dir: the way out.
  depth(p, dir, skip) {
    let best = -9; for (let i = 0; i < this.n; i++) { const o = this.s[i]; if (skip && o.arm) continue; const x = p.x - o.a.x, y = p.y - o.a.y, z = p.z - o.a.z, t = Math.min(1, Math.max(0, (x * o.d.x + y * o.d.y + z * o.d.z) / o.l)), ex = x - o.d.x * t, ey = y - o.d.y * t, ez = z - o.d.z * t, l = Math.sqrt(ex * ex + ey * ey + ez * ez), d = lerp(o.ra, o.rb, t) - l; if (d > best) { best = d; this.hit = o.part; if (dir && l > 1e-6) dir.set(ex / l, ey / l, ez / l); } }
    return best;
  }
  // Deepest point of a forearm and its hand; out: how to push it clear.
  forearm(E, H, fin, out) {
    let worst = -9; for (const [t, r] of [[0.15, 0.046], [0.5, 0.042], [0.95, 0.034], [1.5, 0.026]]) { const p = a1.copy(E).lerp(H, Math.min(t, 1)); if (t > 1) p.addScaledVector(fin, 0.07); const d = this.depth(p, a3, true) + r * this.k; if (d > worst) { worst = d; if (out) { out.copy(a3); this.along = Math.min(t, 1); } } }
    return worst;
  }
  // Deepest point of a racket held like this.
  racket(pos, q, out) {
    let worst = -9, part = ''; for (const [x, y, r] of RACKET_POINTS) { const p = a1.set(x, y, 0).applyQuaternion(q).add(pos), d = this.depth(p) + r; if (d > worst) { worst = d; part = this.hit; if (out) out.copy(p); } }
    this.hit = part; return worst;
  }
}

// Carries the racket from where it was to where the stroke wants it, sliding round the body instead of through it.
// The racket can turn about the hand (easily) and push the hand away (reluctantly).
const EASY = 7, SHY = 0.30, GAP = 0.012, r1 = V(), n1 = V(), w1 = V(), at = V(), p1 = V(), q2 = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);
export class Carry {
  constructor() { this.q = new THREE.Quaternion(); this.h = V(); this.hand = V(); this.hips = new THREE.Quaternion(); this.on = false; }
  // hand: where the racket's origin belongs; want: its rotation; most: how fast it may turn, rad/s
  step(body, hand, want, hips, most, dt) {
    if (!this.on) { this.on = true; this.q.copy(want); this.h.set(0, 0, 0); this.hand.copy(hand); this.hips.copy(hips); this.push(body, hand, 40); return; }
    this.q.premultiply(q1.copy(this.hips).invert().premultiply(hips)); this.hips.copy(hips); // it turns with the body
    want = this.route(body, hand, want);
    const gap = this.q.angleTo(want), turn = Math.min(gap, most * dt), n = Math.min(14, 1 + Math.ceil(Math.max(turn / 0.09, hand.distanceTo(this.hand) / 0.05))), from = w1.copy(this.hand).clone();
    for (let i = 1; i <= n; i++) {
      const a = this.q.angleTo(want); if (a > 1e-5) this.q.slerp(want, Math.min(1, turn / n / a));
      this.h.multiplyScalar(Math.exp(-9 * dt / n)); at.lerpVectors(from, hand, i / n); this.push(body, at, 7);
    }
    this.hand.copy(hand);
  }
  // How much of the body lies on the way from one grip angle to another.
  blocked(body, hand, from, to) {
    let sum = 0; const a = from.angleTo(to), n = Math.min(7, Math.ceil(a / 0.3)); p1.copy(hand).add(this.h);
    for (let i = 1; i <= n; i++) { const t = i / (n + 1); sum += Math.max(0, body.racket(p1, q2.slerpQuaternions(from, to, t)) - 0.02); } return sum;
  }
  // Straight there if nothing is in the way; otherwise first swing the head out, away from the body, then in again on the other side.
  route(body, hand, want) {
    const straight = this.blocked(body, hand, this.q, want); if (straight < 0.01) { this.via = -1; return want; }
    const o = V().subVectors(hand, body.s[0].a).add(this.h).addScaledVector(body.side, 0.062 * body.k).setY(0).normalize(), y = V().set(0, 1, 0).applyQuaternion(this.q); let best = null, low = this.q.angleTo(want) + straight * 30;
    for (let i = 0; i < 9; i++) {
      const d = o.clone().applyAxisAngle(UP, (i % 3 - 1) * 0.9).addScaledVector(UP, [-0.9, 0, 0.8][Math.floor(i / 3)]).normalize(), m = new THREE.Quaternion().setFromUnitVectors(y, d).multiply(this.q);
      const c = this.q.angleTo(m) + m.angleTo(want) + 30 * (this.blocked(body, hand, this.q, m) + this.blocked(body, hand, m, want)) - (i === this.via ? 0.5 : 0); if (c < low) { low = c; best = m; this.next = i; }
    }
    this.via = best ? this.next : -1; return best ?? want;
  }
  push(body, hand, rounds) {
    for (let k = 0; k < rounds; k++) {
      let worst = 0;
      for (let j = body.two ? -1 : 0; j < RACKET_POINTS.length; j++) {
        const [x, y, r] = j < 0 ? [0, body.two, 0.04] : RACKET_POINTS[j]; // the second hand is as solid as the first
        r1.set(x, y, 0).applyQuaternion(this.q); const p = a3.copy(r1).add(hand).add(this.h), d = body.depth(p, n1) + r + GAP; if (d <= 0) continue;
        worst = Math.max(worst, d); const c = w1.crossVectors(r1, n1), w = SHY + EASY * c.lengthSq(), l = d / w * 0.9; this.h.addScaledVector(n1, SHY * l);
        const ang = EASY * l * c.length(); if (ang > 1e-6) this.q.premultiply(q1.setFromAxisAngle(c.normalize(), Math.min(ang, 0.25)));
      }
      if (worst < 0.002) return;
    }
  }
}
