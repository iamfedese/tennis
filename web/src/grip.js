// A hand closed round a racket handle, worked out from the player's own hand. Every finger finds the bend at which its
// flesh rests on the handle; then the thumb looks for the best way round the other side without running into the fingers.
// Hand space: the wrist is the origin and every bone's rest rotation is identity.
import * as THREE from 'three';
const V = (x, y, z) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion(), HANDLE = 0.0172, D = Math.PI / 180;
const FINGERS = { Index: [13.1, 12.4, 10.2], Middle: [14.0, 12.2, 10.2], Ring: [12.7, 10.9, 9.4], Pinky: [10.3, 8.6, 7.6] }; // half thickness of each bone's flesh, mm, for a hand of this length:
const SIZE = 0.12;

const segDist = (a, b, c, d) => { // closest distance between two segments
  const u = b.clone().sub(a), v = d.clone().sub(c), w = a.clone().sub(c), A = u.dot(u), B = u.dot(v), C = v.dot(v), E = u.dot(w), F = v.dot(w), den = A * C - B * B;
  let s = den > 1e-12 ? Math.min(1, Math.max(0, (B * F - C * E) / den)) : 0; const t = Math.min(1, Math.max(0, (B * s + F) / C)); s = Math.min(1, Math.max(0, (B * t - E) / A));
  return w.addScaledVector(u, s).addScaledVector(v, -t).length();
};

function descend(x, cost) { let c = cost(x), h = 0.3; while (h > 0.002) { let moved = false; for (let i = 0; i < x.length; i++) for (const d of [h, -h]) { x[i] += d; const n = cost(x); if (n < c) { c = n; moved = true; } else x[i] -= d; } if (!moved) h *= 0.5; } return c; }

export function makeGrip(rest, side) {
  const at = (n) => rest[side + 'Hand' + n].clone().sub(rest[side + 'Hand']), mid = at('Middle1'), k = mid.length() / SIZE;
  const fin = mid.clone().normalize(), across = at('Index1').sub(at('Pinky1')).normalize(), palm = V().crossVectors(fin, across).multiplyScalar(side === 'Right' ? -1 : 1).normalize();
  const y = across.clone().addScaledVector(fin, 0.5).normalize(), depth = (0.006 + 0.16 * mid.length()) + HANDLE - 0.009; // the handle lies diagonally across the palm, pressed into the flesh
  const o = mid.clone().multiplyScalar(0.79).addScaledVector(palm, depth), a = o.clone().addScaledVector(y, -0.2), b = o.clone().addScaledVector(y, 0.3);
  const pose = {}, flesh = [], angles = {};
  for (const [f, rad] of Object.entries(FINGERS)) {
    const J = [1, 2, 3].map((i) => at(f + i)), L = J[2].clone().sub(J[1]), s = [J[1].clone().sub(J[0]), L, L.clone().normalize().multiplyScalar(0.021 * k)];
    const axis = s[0].clone().normalize().cross(palm).normalize(), spread = Q(), r = rad.map((v) => v * k / 1000);
    if (f === 'Index') spread.setFromAxisAngle(palm, (side === 'Right' ? 1 : -1) * 8 * D); // the first finger sits a little further up the handle
    const fk = (x) => { const q = spread.clone(), P = [J[0].clone()], turn = Q(); for (let i = 0; i < 3; i++) { q.multiply(turn.setFromAxisAngle(axis, x[i])); P.push(P[i].clone().add(s[i].clone().applyQuaternion(q))); } return P; };
    const cost = (x) => {
      const P = fk(x); let c = 0; for (let i = 0; i < 3; i++) { const d = segDist(i ? P[i] : P[0].clone().lerp(P[1], 0.4), P[i + 1], a, b) - HANDLE - r[i] + 0.003; c += (d < 0 ? 2.5e5 : [4e3, 3e4, 5e4][i]) * d * d; }
      const tip = P[3].distanceTo(V().copy(y).multiplyScalar(P[3].clone().sub(o).dot(y)).add(o)) - HANDLE - r[2]; c += (tip > 0 ? 3e4 : 2e5) * tip * tip; // the pad itself, not only the bone behind it
      c += 0.5 * (x[2] - 0.6 * x[1]) ** 2 + 0.4 * (x[1] - x[0] - 0.15) ** 2; x.forEach((v, i) => { const l = Math.max(-5 * D - v, v - [88, 105, 72][i] * D, 0); c += 400 * l * l; }); return c;
    };
    let x = null, low = 1e9; for (let u = 0; u <= 85; u += 17) for (let v = 5; v <= 105; v += 20) { const t = [u * D, v * D, v * 0.55 * D], n = cost(t); if (n < low) { low = n; x = t; } }
    descend(x, cost); const P = fk(x); x.forEach((v, i) => { pose[f + (i + 1)] = (i ? Q() : spread.clone()).multiply(Q().setFromAxisAngle(axis, v)); flesh.push([P[i], P[i + 1], r[i]]); }); angles[f] = x.map((v) => Math.round(v / D));
  }
  // thumb
  const T = [1, 2, 3].map((i) => at('Thumb' + i)), s1 = T[1].clone().sub(T[0]), s2 = T[2].clone().sub(T[1]), s3 = s2.clone().normalize().multiplyScalar(0.026 * k), bend = s1.clone().cross(s2).normalize();
  const out = V().copy(s1).normalize(), side2 = V().crossVectors(bend, out).normalize(), rt = [0.0125 * k, 0.0108 * k];
  const far = palm.clone().addScaledVector(y, -palm.dot(y)).normalize(), ahead = fin.clone().addScaledVector(y, -fin.dot(y)).normalize();
  const fk = (x) => { const q = Q().setFromAxisAngle(bend, x[0]).multiply(Q().setFromAxisAngle(side2, x[1])).multiply(Q().setFromAxisAngle(out, x[2])), A = T[0].clone().add(s1.clone().applyQuaternion(q)), q2 = q.clone().multiply(Q().setFromAxisAngle(bend, x[3])), B = A.clone().add(s2.clone().applyQuaternion(q2)), q3 = q2.clone().multiply(Q().setFromAxisAngle(bend, x[4])); return { q, A, B, C: B.clone().add(s3.clone().applyQuaternion(q3)) }; };
  const index = flesh[1][0].clone().sub(o).dot(y), middle = flesh[4][0].clone().sub(o).dot(y), want = o.clone().addScaledVector(y, (index + middle) / 2).addScaledVector(far, HANDLE + rt[1]).addScaledVector(ahead, 0.006);
  const cost = (x) => {
    const { A, B, C } = fk(x); let c = 900 * C.distanceToSquared(want) * 10;
    for (const [p, r, q] of [[A, rt[0], B], [B, rt[1], C]]) { const d = segDist(p, q, a, b) - HANDLE - r + 0.001; c += (d < 0 ? 9e4 : 6e3) * d * d; for (const [e, g, h] of flesh) { const v = segDist(p, q, e, g) - r - h + 0.003; if (v < 0) c += 4e4 * v * v; } }
    const ease = [0.5, 0.5, 1.2, 0.35, 0.35], lim = [[-50, 50], [-50, 50], [-40, 40], [-10, 60], [-12, 78]]; x.forEach((v, i) => { c += 0.12 * ease[i] * v * v; const l = Math.max(lim[i][0] * D - v, v - lim[i][1] * D, 0); c += 400 * l * l; }); return c;
  };
  let best = null, low = 1e9; for (const s of [[0, 0, 0, 0.3, 0.3], [0.5, 0, 0, 0.5, 0.5], [-0.4, 0.4, 0, 0.5, 0.6], [-0.4, -0.4, 0, 0.5, 0.6], [0.3, 0.6, 0.3, 0.6, 0.8], [0.3, -0.6, -0.3, 0.6, 0.8]]) {
    const x = [...s], c = descend(x, cost); if (c < low) { low = c; best = x; }
  }
  pose.Thumb1 = fk(best).q; pose.Thumb2 = Q().setFromAxisAngle(bend, best[3]); pose.Thumb3 = Q().setFromAxisAngle(bend, best[4]);
  return { pose, at: o, fin, across, palm, y, cost: low, angles, thumb: best.map((v) => Math.round(v / D)) };
}
