// A 27-inch graphite racket. Origin: middle of the palm. +y toward the tip, +z out of the hitting face.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const HEAD = 0.48, RX = 0.122, RY = 0.158;

function sweep(path, w, d, closed) { // rounded-box section along a curve in the xy plane
  const pts = path.getSpacedPoints(closed ? 72 : 20), n = closed ? pts.length - 1 : pts.length;
  const sec = 12, P = [], N = [], I = [], U = [];
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const t = (closed ? b.clone().sub(a) : pts[Math.min(i + 1, n - 1)].clone().sub(pts[Math.max(i - 1, 0)])).normalize();
    const o = new THREE.Vector3(t.y, -t.x, 0);
    for (let k = 0; k < sec; k++) {
      const th = k / sec * Math.PI * 2, c = Math.cos(th), s = Math.sin(th);
      const x = Math.sign(c) * Math.abs(c) ** 0.7 * w, z = Math.sign(s) * Math.abs(s) ** 0.7 * d;
      P.push(pts[i].x + o.x * x, pts[i].y + o.y * x, z); const nn = o.clone().multiplyScalar(c / w).add(new THREE.Vector3(0, 0, s / d)).normalize(); N.push(nn.x, nn.y, nn.z); U.push(i / n * 6, k / sec);
    }
  }
  const m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) for (let k = 0; k < sec; k++) { const a = i * sec + k, b = i * sec + (k + 1) % sec, c = ((i + 1) % n) * sec + k, d2 = ((i + 1) % n) * sec + (k + 1) % sec; I.push(a, b, c, b, d2, c); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I);
  return g;
}

export function makeRacket(color) {
  const g = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color, roughness: 0.28, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide });
  const dark = new THREE.MeshPhysicalMaterial({ color: '#16181c', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1, side: THREE.DoubleSide });
  const ring = new THREE.CatmullRomCurve3(Array.from({ length: 40 }, (_, i) => { const t = i / 40 * Math.PI * 2; const y = Math.sin(t); return new THREE.Vector3(Math.cos(t) * RX * (1 + 0.05 * y), HEAD + y * RY, 0); }), true);
  const frame = new THREE.Mesh(sweep(ring, 0.0055, 0.0115, true), paint);
  const throat = [1, -1].map((s) => sweep(new THREE.CatmullRomCurve3([[0.080, 0.362], [0.060, 0.318], [0.034, 0.262], [0.0145, 0.205], [0.0105, 0.150]].map(([x, y]) => new THREE.Vector3(x * s, y, 0))), 0.0075, 0.0115, false));
  const thr = new THREE.Mesh(mergeGeometries(throat), dark);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0145, 0.0155, 0.075, 8), dark); shaft.position.y = 0.128; shaft.scale.z = 1.1;
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.0165, 0.0175, 0.165, 8, 1), new THREE.MeshStandardMaterial({ color: '#f2f0ea', roughness: 0.95 })); grip.position.y = 0.012;
  const butt = new THREE.Mesh(new THREE.CylinderGeometry(0.0195, 0.021, 0.014, 8), dark); butt.position.y = -0.077;
  // strings: 16 x 19, thin boxes
  const S = [];
  const str = (x0, y0, x1, y1, z) => { const l = Math.hypot(x1 - x0, y1 - y0); const b = new THREE.BoxGeometry(0.0014, l, 0.0014); b.rotateZ(-Math.atan2(x1 - x0, y1 - y0)); b.translate((x0 + x1) / 2, (y0 + y1) / 2, z); S.push(b); };
  for (let i = 0; i < 16; i++) { const x = (i - 7.5) * 0.0142, h = RY * Math.sqrt(Math.max(0, 1 - (x / RX) ** 2)); str(x, HEAD - h, x, HEAD + h, 0.0006); }
  for (let i = 0; i < 19; i++) { const y = (i - 9) * 0.0162, w = RX * Math.sqrt(Math.max(0, 1 - (y / RY) ** 2)); if (w > 0.02) str(-w, HEAD + y, w, HEAD + y, -0.0006); }
  const strings = new THREE.Mesh(mergeGeometries(S), new THREE.MeshStandardMaterial({ color: '#f5f2d8', roughness: 0.5 }));
  const bumper = new THREE.Mesh(sweep(new THREE.CatmullRomCurve3(Array.from({ length: 16 }, (_, i) => { const t = (0.22 + 0.56 * i / 15) * Math.PI; return new THREE.Vector3(Math.cos(t) * RX * 1.09, HEAD + Math.sin(t) * RY * 1.035, 0); })), 0.0025, 0.009, false), dark);
  g.add(frame, thr, shaft, grip, butt, strings, bumper);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  strings.castShadow = false;
  return g;
}
