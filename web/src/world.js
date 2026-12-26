// The arena: court surface, stands, people, net, sky and light, for each venue.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makePeople } from './crowd.js';

export const VENUES = {
  clay: { surface: 1, title: 'COSTA AUREA', sub: 'OPEN', sunDir: [-0.80, 0.60, 0.20], sun: '#ffd9ad', sunI: 4.0, amb: [0.42, 0.46, 0.56], crowdSun: [2.1, 1.75, 1.35], env: 0.74, exposure: 1.12, wall: '#14392c', ink: '#efe6cf', seat: '#2f5d49', stone: '#b9a48b', night: 0, tint: [1.0, 1.0, 0.985], bloom: 0.16 },
  hard: { surface: 0, title: 'HARBOUR CITY', sub: 'NIGHT SESSIONS', sunDir: [-0.45, 0.86, 0.32], sun: '#eaf1ff', sunI: 3.1, amb: [0.24, 0.27, 0.36], crowdSun: [0.75, 0.80, 0.95], env: 0.32, exposure: 1.05, wall: '#0b1430', ink: '#dfe9ff', seat: '#1b2550', stone: '#4a4f60', night: 1, tint: [0.97, 1.0, 1.05], bloom: 0.2 },
};
const SPONSORS = ['ORIZON', 'VETTA TIMEPIECES', 'Kestrel Air', 'NOVAMARE', 'terrafina', 'HALDEN BANK', 'Luma', 'CORSO CAFFÈ'];
const rnd = (() => { let s = 7; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 | 0) >>> 0) / 4294967296; })();

function noiseTex(n = 512) { // tileable: R fine grain, G soft clouds, B speckle, A brush streaks
  const px = new Uint8Array(n * n * 4);
  const layer = (f) => { const g = Array.from({ length: f * f }, rnd); return (u, v) => { const x = u * f, y = v * f, i = x | 0, j = y | 0, a = x - i, b = y - j, s = a * a * (3 - 2 * a), t = b * b * (3 - 2 * b); const G = (p, q) => g[(q % f) * f + (p % f)]; return (G(i, j) * (1 - s) + G(i + 1, j) * s) * (1 - t) + (G(i, j + 1) * (1 - s) + G(i + 1, j + 1) * s) * t; }; };
  const L = [4, 8, 16, 32, 64, 128, 256].map(layer), st = Array.from({ length: n }, rnd);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n, v = y / n, i = (y * n + x) * 4;
    px[i] = 255 * (0.35 * L[5](u, v) + 0.35 * L[6](u, v) + 0.3 * rnd());
    px[i + 1] = 255 * (0.4 * L[0](u, v) + 0.27 * L[1](u, v) + 0.17 * L[2](u, v) + 0.1 * L[3](u, v) + 0.06 * L[4](u, v));
    px[i + 2] = rnd() > 0.985 ? 255 : 0;
    px[i + 3] = 255 * (0.6 * st[x] + 0.4 * L[4](u, v));
  }
  const t = new THREE.DataTexture(px, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 16; t.needsUpdate = true;
  return t;
}

function text(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t;
}

const COURT = `
  float bar(float d, float w) { float f = fwidth(d) * 0.75 + 0.0006; return 1.0 - smoothstep(w - f, w + f, abs(d)); }
  float lines(vec2 p, out float inside) {
    vec2 a = abs(p); float L = 0.0;
    float inX = step(a.x, 5.485), inZ = step(a.y, 11.885), inS = step(a.x, 4.115);
    L = max(L, bar(a.y - 11.835, 0.05) * step(a.x, 5.487)); L = max(L, bar(a.x - 5.460, 0.025) * inZ); L = max(L, bar(a.x - 4.090, 0.025) * inZ);
    L = max(L, bar(a.y - 6.375, 0.025) * inS); L = max(L, bar(p.x, 0.025) * step(a.y, 6.4)); L = max(L, bar(p.x, 0.025) * step(11.68, a.y) * inZ);
    inside = inX * inZ; return L;
  }`;

function groundMaterial(v, noise) {
  const m = new THREE.MeshPhysicalMaterial({ roughness: v.night ? 0.62 : 0.96, metalness: 0, specularIntensity: v.night ? 0.45 : 0.3 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tN = { value: noise };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW; uniform sampler2D tN; float gH; ${COURT}`)
      .replace('#include <map_fragment>', v.night ? `
        vec2 p = vW.xz; float ins, L = lines(p, ins);
        float cl = texture2D(tN, p * 0.06).g, md = texture2D(tN, p * 0.31 + 0.3).g, gr = texture2D(tN, p * 3.1).r;
        vec3 play = vec3(0.014, 0.070, 0.255), out_ = vec3(0.014, 0.080, 0.082);
        vec3 c = mix(out_, play, ins) * (0.72 + 0.34 * cl + 0.24 * md) * (0.82 + 0.36 * gr);
        float wear = smoothstep(1.6, 0.0, abs(abs(p.y) - 12.4)) * smoothstep(4.0, 0.5, abs(p.x)); c = mix(c, c * 1.35 + 0.012, wear * 0.45 * md * 1.6);
        c = mix(c, vec3(0.62, 0.64, 0.66) * (0.9 + 0.15 * gr), L * (0.94 - 0.18 * wear * md));
        diffuseColor.rgb = c; gH = gr * 0.0011;` : `
        vec2 p = vW.xz; float ins, L = lines(p, ins);
        float cl = texture2D(tN, p * 0.045).g, md = texture2D(tN, p * 0.23 + 0.4).g, gr = texture2D(tN, p * 2.3).r, g2 = texture2D(tN, p * 7.9).r, sp = texture2D(tN, p * 1.7).b;
        float br = texture2D(tN, vec2(p.x * 0.9 + 0.05 * md, p.y * 0.012)).a;
        vec3 c = mix(vec3(0.375, 0.128, 0.062), vec3(0.485, 0.198, 0.108), clamp(cl * 1.5 - 0.35 + (md - 0.5) * 0.5, 0.0, 1.0));
        c *= 0.86 + 0.20 * gr + 0.13 * g2; c *= 0.95 + 0.10 * br;
        float wear = smoothstep(2.4, 0.0, abs(abs(p.y) - 12.7)) * smoothstep(5.0, 0.5, abs(p.x)); c = mix(c, vec3(0.33, 0.108, 0.056) * (0.8 + 0.4 * gr), wear * 0.6 * smoothstep(0.35, 0.7, md));
        c = mix(c, vec3(0.70, 0.36, 0.20), sp * 0.35);
        float dust = clamp(0.80 + 0.35 * gr - 0.55 * smoothstep(0.52, 0.72, md) - 0.4 * wear * md, 0.25, 0.97);
        c = mix(c, vec3(0.86, 0.80, 0.72) * (0.92 + 0.12 * gr), L * dust);
        diffuseColor.rgb = c; gH = gr * 0.0028 + g2 * 0.0013 + md * 0.004 + L * 0.002;`)
      .replace('#include <normal_fragment_maps>', `
        { vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition); float hx = dFdx(gH), hy = dFdy(gH);
          vec3 r1 = cross(dy, normal), r2 = cross(normal, dx); float det = dot(dx, r1); vec3 g = sign(det) * (hx * r1 + hy * r2);
          float fade = clamp(1.0 - length(fwidth(vW.xz)) * 14.0, 0.0, 1.0); normal = normalize(abs(det) * normal - g * fade * 1.3); }`)
      .replace('#include <roughnessmap_fragment>', v.night ? 'float roughnessFactor = roughness - L * 0.12 + (gr - 0.5) * 0.18;' : 'float roughnessFactor = roughness;');
  };
  return m;
}

const SKY = {
  clay: `vec3 sky(vec3 d) { float h = max(d.y, 0.0); vec3 c = mix(vec3(0.98, 0.66, 0.42), vec3(0.42, 0.60, 0.86), smoothstep(0.0, 0.30, h)); c = mix(c, vec3(0.13, 0.30, 0.66), smoothstep(0.2, 0.95, h));
      float s = max(dot(d, uSun), 0.0); c += vec3(1.0, 0.62, 0.30) * (pow(s, 6.0) * 0.45 + pow(s, 90.0) * 1.6 + smoothstep(0.9994, 0.9998, s) * 60.0);
      if (d.y > 0.02) { vec2 u = d.xz / (d.y + 0.16) * 0.055 + uT * 0.00035; float n = texture2D(tN, u).g * 0.62 + texture2D(tN, u * 2.7).g * 0.26 + texture2D(tN, u * 8.0).g * 0.12; float k = smoothstep(0.50, 0.74, n) * smoothstep(0.02, 0.18, d.y); vec3 lit = mix(vec3(0.72, 0.62, 0.66), vec3(1.5, 1.08, 0.76), smoothstep(0.75, 0.5, n) * 0.6 + pow(s, 3.0) * 0.6); c = mix(c, lit, k * 0.85); }
      float hill = 0.055 + 0.05 * texture2D(tN, vec2(atan(d.x, d.z) * 0.32, 0.3)).g + 0.02 * texture2D(tN, vec2(atan(d.x, d.z) * 1.7, 0.7)).g; c = mix(c, vec3(0.26, 0.24, 0.32), smoothstep(hill + 0.003, hill, d.y)); return c * 1.15; }`,
  hard: `vec3 sky(vec3 d) { float h = max(d.y, 0.0); vec3 c = mix(vec3(0.075, 0.075, 0.13), vec3(0.008, 0.014, 0.040), smoothstep(0.0, 0.5, h)); vec2 q = vec2(atan(d.x, d.z) * 40.0, 1.0), id = floor(q); float b = fract(sin(id.x * 91.7) * 4373.5); float top = 0.03 + b * b * 0.17;
      if (d.y < top) { c = vec3(0.010, 0.012, 0.022); vec2 w = vec2(fract(q.x) * 7.0, d.y * 260.0); float on = step(0.62, fract(sin(dot(floor(w) + id.x * 13.0, vec2(12.98, 78.2))) * 43758.5)); vec2 f = fract(w); c += on * step(0.2, f.x) * step(f.x, 0.8) * step(0.25, f.y) * step(f.y, 0.8) * mix(vec3(1.0, 0.72, 0.40), vec3(0.6, 0.8, 1.0), step(0.7, b)) * 0.55; } return c; }`,
};

function stands(v, group, atlases, U, boards, density) {
  const AX = 9.7, AZ = 18.7, R0 = 2.6;
  // the bowl is a rounded rectangle that grows with each row
  const ring = (d) => { // list of [x,z,nx,nz,s]
    const r = R0 + d, cx = AX - R0, cz = AZ - R0, P = []; let s = 0, last;
    const add = (x, z, nx, nz) => { if (last) s += Math.hypot(x - last[0], z - last[1]); last = [x, z]; P.push([x, z, nx, nz, s]); };
    const arc = (sx, sz, a0) => { for (let i = 0; i <= 10; i++) { const a = a0 + i / 10 * Math.PI / 2; add(sx * cx + Math.sin(a) * r, sz * cz + Math.cos(a) * r, Math.sin(a), Math.cos(a)); } };
    arc(1, 1, 0); arc(1, -1, Math.PI / 2); arc(-1, -1, Math.PI); arc(-1, 1, Math.PI * 1.5); add(...P[0].slice(0, 4)); return P;
  };
  const strip = (d0, y0, d1, y1, out, uvs) => { const a = ring(d0), b = ring(d1), n = a.length; const P = [], N = [], Uv = [], I = [];
    const ny = d1 - d0, nn = y1 - y0, l = Math.hypot(ny, nn) || 1;
    for (let i = 0; i < n; i++) for (const [p, y, t] of [[a[i], y0, 0], [b[i], y1, 1]]) { P.push(p[0], y, p[1]); N.push(-p[2] * nn / l, ny / l, -p[3] * nn / l); Uv.push(-p[4] / (uvs ?? 4), t); }
    for (let i = 0; i < n - 1; i++) { const k = i * 2; I.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(Uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(P.map((_, i) => d1 - d0 > 0.05 ? 1 : 0.62), 3)); g.setIndex(I); out.push(g); };
  const steps = [], rows = [];
  let d = 0.9, y = 1.5;
  strip(0.0, 1.35, 0.9, 1.35, steps);
  const tier = (n, rise, run) => { for (let i = 0; i < n; i++) { strip(d, y - rise, d, y, steps); strip(d, y, d + run, y, steps); rows.push([d, y, run]); d += run; y += rise; } };
  tier(15, 0.42, 0.82); strip(d, y - 0.42, d, y, steps); const ribbon = [d + 0.3, y]; strip(d, y, d + 0.3, y, steps); d += 0.3; strip(d + 0.02, y, d + 0.02, y + 2.3, steps); y += 2.3; strip(d, y, d + 0.8, y, steps); d += 0.8; tier(13, 0.56, 0.84);
  strip(d, y - 0.6, d, y + 1.6, steps); strip(d, y + 1.6, d + 0.6, y + 1.6, steps);
  const conc = new THREE.MeshStandardMaterial({ color: v.stone, vertexColors: true, roughness: 0.95, side: THREE.DoubleSide, envMapIntensity: v.night ? 0.5 : 0.9 });
  const bowl = new THREE.Mesh(mergeGeometries(steps), conc); bowl.userData.noAO = true; group.add(bowl);
  // front wall with sponsor boards, and the LED ribbon between the tiers
  const w = []; strip(0, 0, 0, 1.35, w, 24); const wall = new THREE.Mesh(w[0], new THREE.MeshStandardMaterial({ map: boards, roughness: 0.75, side: THREE.DoubleSide, emissive: '#ffffff', emissiveMap: boards, emissiveIntensity: v.night ? 0.55 : 0.02 })); wall.receiveShadow = true; wall.userData.noAO = true; group.add(wall);
  const cap = []; strip(-0.05, 1.36, 0.16, 1.36, cap); group.add(new THREE.Mesh(cap[0], new THREE.MeshStandardMaterial({ color: v.night ? '#1c2a55' : '#0e2a20', roughness: 0.6, side: THREE.DoubleSide })));
  const rb = []; strip(ribbon[0], ribbon[1] + 0.2, ribbon[0], ribbon[1] + 1.7, rb, 30); group.add(new THREE.Mesh(rb[0], new THREE.MeshStandardMaterial({ map: boards, emissiveMap: boards, emissive: '#ffffff', emissiveIntensity: v.night ? 1.5 : 0.18, roughness: 0.5, side: THREE.DoubleSide })));
  // seats and people
  const people = [], seats = [], pal = (v.night ? ['#c9ced8', '#23283a', '#7b2230', '#27477a', '#d8d2c4', '#3a3a3f', '#50708c', '#a8a29a'] : ['#f2ede2', '#e8dcc3', '#ffffff', '#efe9dc', '#b8503a', '#d8b56a', '#8aa9c0', '#33485f', '#cfae9e', '#8b9c7c', '#c9c3b8', '#33383f', '#dcd3c2']).map((c) => new THREE.Color(c));
  const hair = ['#1b1411', '#2d1f16', '#4c3220', '#7a5532', '#b98d52', '#8a8680', '#d8d4cc', '#e9e2cf'].map((c) => new THREE.Color(c)), legs = ['#20242e', '#3a4660', '#c9b89a', '#e9e4da', '#5a4a3c'].map((c) => new THREE.Color(c));
  const pick = (a) => a[(rnd() * a.length) | 0], cx = AX - R0, cz = AZ - R0;
  const aisle = (t) => Math.abs(((t + 60) % 7) - 3.5) > 3.05;
  for (const [rd, ry, run] of rows) {
    const r = R0 + rd + run * 0.62, seat = (x, z, yaw) => {
      seats.push([x, ry, z, yaw]);
      if (rnd() < density) people.push({ x: x + (rnd() - 0.5) * 0.08, y: ry - 0.06, z: z + (rnd() - 0.5) * 0.06, yaw: yaw + (rnd() - 0.5) * 0.5, who: (rnd() * 4) | 0, seed: rnd(), h: 0.93 + rnd() * 0.12, shirt: pick(pal).clone().multiplyScalar(0.8 + rnd() * 0.3), hair: pick(hair), legs: pick(legs) });
    };
    for (let t = -cz + 0.3; t < cz; t += 0.56) if (!aisle(t)) { seat(cx + r, t, -Math.PI / 2); seat(-cx - r, t, Math.PI / 2); }
    for (let t = -cx + 0.3; t < cx; t += 0.56) if (!aisle(t + 3.5)) { seat(t, -cz - r, 0); seat(t, cz + r, Math.PI); }
    for (const [sx, sz, a0] of [[1, 1, 0], [1, -1, Math.PI / 2], [-1, -1, Math.PI], [-1, 1, Math.PI * 1.5]]) { const n = Math.floor(r * Math.PI / 2 / 0.57); for (let i = 1; i < n; i++) { const u = i / n; if (Math.abs(u - 0.5) * r < 0.4) continue; const a = a0 + u * Math.PI / 2; seat(sx * cx + Math.sin(a) * r, sz * cz + Math.cos(a) * r, a + Math.PI); } }
  }
  const back = new THREE.BoxGeometry(0.46, 0.42, 0.04); back.translate(0, 0.62, -0.26); const pan = new THREE.BoxGeometry(0.46, 0.05, 0.4); pan.translate(0, 0.42, -0.06);
  const im = new THREE.InstancedMesh(mergeGeometries([back, pan]), new THREE.MeshStandardMaterial({ color: v.seat, roughness: 0.6 }), seats.length), o = new THREE.Object3D();
  seats.forEach(([x, yy, z, a], i) => { o.position.set(x, yy, z); o.rotation.y = a; o.updateMatrix(); im.setMatrixAt(i, o.matrix); }); im.frustumCulled = false; im.userData.noAO = true; group.add(im);
  group.add(makePeople(atlases.crowd, people, U));
  return { top: y + 1.6, out: d, count: people.length };
}

function tube(a, b, r, sides = 8) { const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), l = A.distanceTo(B); const g = new THREE.CylinderGeometry(r, r, l, sides); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize())); g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2); return g; }

export class World {
  constructor(renderer, scene, key, atlases, hi) {
    const v = this.v = VENUES[key]; this.key = key; this.scene = scene; const G = this.group = new THREE.Group(); scene.add(G);
    this.noise = noiseTex();
    const sunDir = this.sunDir = new THREE.Vector3(...v.sunDir).normalize();
    this.U = { uTime: { value: 0 }, uCheer: { value: 0.1 }, uSunDir: { value: sunDir }, uSunCol: { value: new THREE.Vector3(...v.crowdSun).multiplyScalar(0.42) }, uAmb: { value: new THREE.Vector3(...v.amb).multiplyScalar(0.62) } };
    // sky, and image-based light rendered from it
    this.skyU = { uSun: { value: sunDir }, uT: { value: 0 }, tN: { value: this.noise } };
    const dome = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: this.skyU, vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: `uniform vec3 uSun; uniform float uT; uniform sampler2D tN; varying vec3 vD; ${SKY[key]} void main() { gl_FragColor = vec4(sky(normalize(vD)), 1.0); }` })); dome.renderOrder = -1; G.add(dome);
    const es = new THREE.Scene(); es.add(new THREE.Mesh(dome.geometry, new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: this.skyU, vertexShader: dome.material.vertexShader, fragmentShader: `uniform vec3 uSun; uniform float uT; uniform sampler2D tN; varying vec3 vD; ${SKY[key]} void main() { vec3 d = normalize(vD); vec3 c = min(sky(d), vec3(3.0));
      float bowl = smoothstep(0.46, 0.40, d.y); vec3 st = ${v.night ? 'vec3(0.05, 0.055, 0.08)' : 'vec3(0.36, 0.27, 0.20) * (0.55 + 0.6 * max(dot(normalize(-vec3(d.x, -0.3, d.z)), uSun), 0.0))'}; c = mix(c, st, bowl);
      ${v.night ? 'vec2 a = abs(d.xz); float lamp = smoothstep(0.985, 0.995, dot(normalize(vec3(0.62, 0.55, 0.56)), vec3(a.x, d.y, a.y))); c += lamp * vec3(26.0, 28.0, 32.0);' : ''}
      vec3 gr = ${v.night ? 'vec3(0.03, 0.07, 0.16)' : 'vec3(0.44, 0.235, 0.16)'}; c = mix(c, gr, smoothstep(0.02, -0.06, d.y)); gl_FragColor = vec4(c, 1.0); }` })));
    const pm = new THREE.PMREMGenerator(renderer); this.env = pm.fromScene(es, 0, 0.1, 500); pm.dispose(); scene.environment = this.env.texture; scene.environmentIntensity = v.env;
    // key light
    const sun = this.sun = new THREE.DirectionalLight(v.sun, v.sunI); sun.position.copy(sunDir).multiplyScalar(45); sun.castShadow = true; sun.shadow.mapSize.setScalar(hi ? 4096 : 2048); Object.assign(sun.shadow.camera, v.night ? { left: -18, right: 18, top: 18, bottom: -18, near: 10, far: 90 } : { left: -18, right: 18, top: 9.5, bottom: -9, near: 10, far: 90 }); sun.shadow.normalBias = 0.018; sun.shadow.bias = -0.0002; sun.shadow.radius = 2.2; G.add(sun, sun.target);
    if (v.night) for (const [x, z, i] of [[0.6, 0.5, 0.45], [0.5, -0.65, 0.6], [-0.55, -0.55, 0.4]]) { const l = new THREE.DirectionalLight('#dfe8ff', i); l.position.set(x * 40, 34, z * 40); G.add(l, l.target); }
    // ground
    const gr = new THREE.Mesh(new THREE.PlaneGeometry(22, 40, 1, 1), groundMaterial(v, this.noise)); gr.rotation.x = -Math.PI / 2; gr.receiveShadow = true; G.add(gr);
    // boards
    const boards = text(4096, 230, (c, w, h) => { c.fillStyle = v.wall; c.fillRect(0, 0, w, h); c.fillStyle = v.ink; c.textBaseline = 'middle'; c.textAlign = 'center'; SPONSORS.forEach((s, i) => { c.font = [`700 ${h * 0.46}px Georgia, serif`, `600 ${h * 0.34}px Helvetica, Arial, sans-serif`, `italic 700 ${h * 0.44}px Georgia, serif`, `900 ${h * 0.42}px Arial Black, Arial, sans-serif`][i % 4]; const k = Math.min(1, w / 8 * 0.80 / c.measureText(s).width); c.save(); c.translate((i + 0.5) * w / 8, h * 0.54); c.scale(k, k); c.fillText(s, 0, 0); c.restore(); }); c.globalAlpha = 0.25; c.fillRect(0, h - 10, w, 4); }); boards.wrapS = THREE.RepeatWrapping;
    this.stand = stands(v, G, atlases, this.U, boards, hi ? 0.9 : 0.8);
    const title = text(1536, 220, (c, w, h) => { c.fillStyle = v.wall; c.fillRect(0, 0, w, h); c.fillStyle = v.ink; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `700 ${h * 0.5}px Georgia, serif`; c.letterSpacing = '14px'; c.fillText(v.title, w / 2, h * 0.42); c.font = `600 ${h * 0.16}px Helvetica, Arial, sans-serif`; c.letterSpacing = '22px'; c.fillText(v.sub, w / 2, h * 0.80); });
    for (const s of [1, -1]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 1.23), new THREE.MeshStandardMaterial({ map: title, roughness: 0.7, emissive: '#fff', emissiveMap: title, emissiveIntensity: v.night ? 0.7 : 0.03 })); m.position.set(0, 0.69, s * 18.66); m.rotation.y = s > 0 ? Math.PI : 0; m.receiveShadow = true; G.add(m); }
    this.net(v, G); this.staff(v, G, atlases); this.fx(v, G);
    if (v.night) this.lamps(G);
  }

  net(v, G) {
    const W = 6.4, H = (x) => 0.914 + (1.07 - 0.914) * Math.min(1, Math.abs(x) / 6.4), NX = 80, NY = 8;
    const grid = (y0, y1, nx = NX, ny = NY) => { const P = [], UV = [], I = []; for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const x = -W + 2 * W * i / nx, h = H(x); P.push(x, h * (y0 + (y1 - y0) * j / ny), 0); UV.push((x + W) / 0.045, h * (y0 + (y1 - y0) * j / ny) / 0.045); } for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i; I.push(a, a + 1, a + nx + 1, a + 1, a + nx + 2, a + nx + 1); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); g.setIndex(I); g.computeVertexNormals(); return g; };
    const cord = text(64, 64, (c) => { c.clearRect(0, 0, 64, 64); c.strokeStyle = '#fff'; c.lineWidth = 7; c.strokeRect(0, 0, 64, 64); c.lineWidth = 5; c.strokeRect(0, 0, 64, 64); }); cord.wrapS = cord.wrapT = THREE.RepeatWrapping;
    this.netU = { uHit: { value: new THREE.Vector4(0, 0.5, 0, 9) } };
    const rip = (m) => { m.onBeforeCompile = (sh) => { sh.uniforms.uHit = this.netU.uHit; sh.vertexShader = 'uniform vec4 uHit;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      { float d = length(position.xy - uHit.xy); float t = uHit.w; transformed.z += uHit.z * exp(-t * 3.2) * exp(-d * d * 1.6) * cos(t * 17.0 - d * 5.0) * smoothstep(0.0, 0.05, t) * smoothstep(6.4, 5.4, abs(position.x)) * (0.35 + 0.65 * smoothstep(0.0, 0.5, position.y)); transformed.z += sin(position.x * 1.3 + position.y) * 0.008; }`); }; return m; };
    const mesh = new THREE.Mesh(grid(0.02, 0.96), rip(new THREE.MeshStandardMaterial({ map: cord, color: '#15181a', transparent: true, side: THREE.DoubleSide, depthWrite: false, roughness: 0.9 }))); mesh.renderOrder = 2; G.add(mesh);
    const sh = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide })); sh.castShadow = true; sh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, alphaMap: text(64, 64, (c) => { for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const s = rnd() < 0.42 ? 255 : 0; c.fillStyle = `rgb(${s},${s},${s})`; c.fillRect(x, y, 1, 1); } }, false), alphaTest: 0.5 }); sh.customDepthMaterial.alphaMap.wrapS = sh.customDepthMaterial.alphaMap.wrapT = THREE.RepeatWrapping; G.add(sh);
    const tape = new THREE.MeshStandardMaterial({ color: '#f6f4ee', roughness: 0.8, side: THREE.DoubleSide });
    for (const z of [0.012, -0.012]) { const t = new THREE.Mesh(grid(0.935, 1.0, NX, 1), rip(tape.clone())); t.position.z = z; t.castShadow = z > 0; t.receiveShadow = true; G.add(t); }
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.914, 0.034), tape); strap.position.y = 0.457; strap.castShadow = true; G.add(strap);
    const post = new THREE.MeshStandardMaterial({ color: v.night ? '#20242e' : '#0f3326', roughness: 0.35, metalness: 0.5 });
    const g = [tube([W, 0, 0], [W, 1.1, 0], 0.045, 16), tube([-W, 0, 0], [-W, 1.1, 0], 0.045, 16)]; const posts = new THREE.Mesh(mergeGeometries(g), post); posts.castShadow = true; G.add(posts);
  }

  staff(v, G, atlases) {
    const X = -7.75, wood = new THREE.MeshStandardMaterial({ color: v.night ? '#28324f' : '#17402f', roughness: 0.5 }), P = [];
    for (const [x, z] of [[-0.45, -0.42], [-0.45, 0.42], [0.45, -0.42], [0.45, 0.42]]) P.push(tube([X + x * 1.3, 0, z * 1.25], [X + x * 0.75, 1.85, z * 0.8], 0.028));
    for (let i = 1; i < 6; i++) P.push(tube([X + 0.585 - i * 0.045, i * 0.3, -0.5 + i * 0.03], [X + 0.585 - i * 0.045, i * 0.3, 0.5 - i * 0.03], 0.018));
    const box = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); P.push(g); };
    box(0.8, 0.06, 0.8, X, 1.88, 0); box(0.55, 0.06, 0.6, X - 0.12, 2.28, 0); box(0.06, 0.75, 0.6, X - 0.40, 2.62, 0); box(0.5, 0.05, 0.06, X - 0.1, 2.52, 0.34); box(0.5, 0.05, 0.06, X - 0.1, 2.52, -0.34); box(0.3, 0.42, 0.55, X - 0.12, 2.08, 0); box(0.04, 0.35, 0.5, X + 0.42, 2.05, 0);
    const ch = new THREE.Mesh(mergeGeometries(P.map((g) => g.index ? g.toNonIndexed() : g)), wood); ch.castShadow = true; G.add(ch);
    // player benches with bags and towels
    const B = [], T = []; const bx = (L, w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); L.push(g); };
    for (const s of [1, -1]) { const z = s * 3.4; bx(B, 0.5, 0.05, 1.7, -8.6, 0.45, z); bx(B, 0.05, 0.5, 1.7, -8.85, 0.75, z); for (const k of [-0.75, 0.75]) bx(B, 0.45, 0.45, 0.05, -8.6, 0.22, z + k); bx(T, 0.42, 0.02, 0.5, -8.58, 0.485, z + 0.45); bx(T, 0.02, 0.45, 0.5, -8.815, 0.8, z + 0.45); bx(B, 0.32, 0.34, 0.8, -8.15, 0.17, z - 0.7); }
    const b = new THREE.Mesh(mergeGeometries(B), wood); b.castShadow = true; const t = new THREE.Mesh(mergeGeometries(T), new THREE.MeshPhysicalMaterial({ color: '#f3efe6', roughness: 1, sheen: 1 })); t.castShadow = true; G.add(b, t);
    const C = (c) => new THREE.Color(c), shirt = C(v.night ? '#2f6fe0' : '#1f7a55'), S = [];
    const add = (x, y, z, yaw, who, pose, sh, h = 1) => { S.push({ x, y, z, yaw, who, seed: rnd(), pose, h, shirt: sh, hair: C(['#2a1c14', '#16110f', '#1a1412', '#a9824c'][who]), legs: C(v.night ? '#10172e' : '#efe6cf') }); if (y < 0.1) this.blobs.push([x, z]); };
    this.blobs = [];
    add(X - 0.12, 1.86, 0, Math.PI / 2, 0, 0, C(v.night ? '#0f1a3c' : '#e9e0c8'));
    add(6.95, 0, 0.35, -Math.PI / 2, 3, 2, shirt, 0.9); add(-6.9, 0, -0.5, Math.PI / 2, 2, 2, shirt, 0.9);
    for (const [x, z, w] of [[-8.2, -17.9, 1], [8.2, -17.9, 2], [-8.2, 17.9, 3], [8.2, 17.9, 0]]) add(x, 0, z, z > 0 ? Math.PI : 0, w, 1, shirt, 0.9);
    for (const [x, z, w] of [[-4.1, -18.1, 0], [4.1, -18.1, 3], [-5.3, -18.1, 2], [4.1, 18.1, 1]]) add(x, 0, z, z > 0 ? Math.PI : 0, w, 1, C(v.night ? '#0f1a3c' : '#e9e0c8'));
    const U = { ...this.U, uAmb: { value: this.U.uAmb.value.clone().multiplyScalar(1.5) }, uSunCol: { value: this.U.uSunCol.value.clone().multiplyScalar(1.4) } };
    G.add(makePeople(atlases.staff, S, U));
  }

  lamps(G) {
    const hw = this.stand.out + 8.5, hl = this.stand.out + 17, y = this.stand.top + 9, P = [], L = [];
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const x = sx * hw * 0.93, z = sz * hl * 0.8; P.push(tube([x, 0, z], [x, y, z], 0.35, 10));
      for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) { const g = new THREE.CircleGeometry(0.42, 14); g.lookAt(new THREE.Vector3(-x, -y * 1.1, -z)); const r = new THREE.Vector3(-z, 0, x).normalize(); g.translate(x + r.x * (i - 2.5) * 1.05, y + (j - 1.5) * 1.05, z + r.z * (i - 2.5) * 1.05); L.push(g); }
    }
    G.add(new THREE.Mesh(mergeGeometries(P), new THREE.MeshStandardMaterial({ color: '#1a1e2a', roughness: 0.6 })), new THREE.Mesh(mergeGeometries(L), new THREE.MeshBasicMaterial({ color: new THREE.Color(14, 15, 17) })));
  }

  fx(v, G) {
    // marks on the surface: ball prints, slides, scuffs. 0.5 is neutral, so a mark can darken or lighten.
    const N = this.nMarks = 420, g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3)); g.setIndex([0, 2, 1, 0, 3, 2]);
    this.mA = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4); this.mB = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4); g.setAttribute('iA', this.mA); g.setAttribute('iB', this.mB); this.mk = 0;
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor, uniforms: { tN: { value: this.noise } },
      vertexShader: 'attribute vec4 iA, iB; varying vec2 q; varying vec4 vB; varying vec2 w; void main() { q = position.xz; vB = iB; float c = cos(iA.z), s = sin(iA.z); vec2 p = vec2(position.x * iB.x, position.z * iA.w); p = vec2(p.x * c + p.y * s, -p.x * s + p.y * c) + iA.xy; w = p; gl_Position = projectionMatrix * viewMatrix * vec4(p.x, 0.004, p.y, 1.0); }',
      fragmentShader: `uniform sampler2D tN; varying vec2 q, w; varying vec4 vB; void main() { float n = texture2D(tN, w * 3.3).r, r = length(q), v = 0.5;
        if (vB.z < 0.5) { float e = r + (n - 0.5) * 0.35; v += vB.y * (-0.17 * smoothstep(0.80, 0.45, e) + 0.12 * smoothstep(0.30, 0.0, abs(e - 0.86))); }
        else if (vB.z < 1.5) { float st = texture2D(tN, vec2(w.x * 1.7 + w.y * 0.9, 0.2) + q.x * 0.11).a; float a = smoothstep(1.0, 0.2, abs(q.x) + (n - 0.5) * 0.4) * smoothstep(1.0, 0.45, abs(q.y) + (n - 0.5) * 0.4); v += vB.y * a * (mix(-0.16, 0.06, st) + 0.16 * smoothstep(0.55, 0.98, q.y)) * (0.6 + n * 0.8); }
        else { v -= vB.y * smoothstep(1.0, 0.1, r) * 0.5; }
        gl_FragColor = vec4(vec3(v), 1.0); }` })); m.frustumCulled = false; m.renderOrder = 1; G.add(m); this.marks = m; g.instanceCount = N;
    for (const [x, z] of this.blobs) this.mark(x, z, 0.32, 0.32, 0, 0.55, 2);
    this.keep = this.blobs.length;
    this.ballBlob = this.mk++; this.pBlob = [this.mk++, this.mk++]; this.keep += 3;
    if (!v.night) for (let i = 0; i < 90; i++) { const s = rnd() < 0.5 ? 1 : -1; if (i < 60) this.mark((rnd() - 0.5) * 7, s * (3 + rnd() * 8.4), 0.035, 0.06 + rnd() * 0.05, rnd() * 0.6 - 0.3, 0.5 + rnd() * 0.4, 0); else this.mark((rnd() - 0.5) * 8, s * (11.6 + rnd() * 2.4), 0.07, 0.25 + rnd() * 0.5, rnd() * 3.1, 0.5 + rnd() * 0.4, 1); }
    // dust
    const D = this.nD = 360, dg = new THREE.BufferGeometry(); this.dP = new Float32Array(D * 3); this.dS = new Float32Array(D * 2); this.dV = new Float32Array(D * 3); this.dL = new Float32Array(D * 3).fill(9); this.dk = 0;
    dg.setAttribute('position', new THREE.BufferAttribute(this.dP, 3)); dg.setAttribute('aS', new THREE.BufferAttribute(this.dS, 2));
    const lit = v.night ? [0.42, 0.46, 0.55] : [0.62, 0.34, 0.20];
    this.dust = new THREE.Points(dg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uH: { value: 700 }, tN: { value: this.noise } }, vertexShader: 'attribute vec2 aS; uniform float uH; varying float a; varying vec2 o; void main() { a = aS.y; o = position.xz; vec4 m = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * m; gl_PointSize = aS.x * uH * projectionMatrix[1][1] / -m.z; }', fragmentShader: `uniform sampler2D tN; varying float a; varying vec2 o; void main() { vec2 q = gl_PointCoord * 2.0 - 1.0; float n = texture2D(tN, gl_PointCoord * 0.11 + o).g; float k = smoothstep(1.0, 0.0, length(q) + (n - 0.5) * 1.1); if (k * a < 0.004) discard; gl_FragColor = vec4(${lit.join(',')}, k * a); }` })); this.dust.frustumCulled = false; this.dust.renderOrder = 4; G.add(this.dust);
  }
  mark(x, z, w, l, rot, s, type, slot) { let k = slot; if (k === undefined) { k = this.mk++; if (this.mk >= this.nMarks) this.mk = this.keep ?? 0; } this.mA.setXYZW(k, x, z, rot, l); this.mB.setXYZW(k, w, s, type, 0); this.mA.needsUpdate = this.mB.needsUpdate = true; }
  puff(x, y, z, vx, vz, n, power) { if (this.v.night) { n = Math.ceil(n * 0.25); power *= 0.5; } for (let i = 0; i < n; i++) { const k = this.dk++ % this.nD; this.dP.set([x + (rnd() - 0.5) * 0.08, y + 0.02, z + (rnd() - 0.5) * 0.08], k * 3); this.dV.set([vx * (0.3 + rnd() * 0.7) + (rnd() - 0.5) * 0.9 * power, (0.25 + rnd() * 1.0) * power, vz * (0.3 + rnd() * 0.7) + (rnd() - 0.5) * 0.9 * power], k * 3); this.dL.set([0, 0.45 + rnd() * 0.75, 0.13 * power], k * 3); } }
  netHit(x, y, dir, power) { this.netU.uHit.value.set(x, y, dir * power, 0); }
  update(dt, time) {
    this.U.uTime.value = time; this.skyU.uT.value = time; this.netU.uHit.value.w += dt;
    for (let i = 0; i < this.nD; i++) { const a = this.dL[i * 3] += dt, l = this.dL[i * 3 + 1]; if (a > l) { this.dS[i * 2 + 1] = 0; continue; } const u = a / l, dr = Math.exp(-3.5 * dt); for (let k = 0; k < 3; k++) { this.dV[i * 3 + k] *= dr; this.dP[i * 3 + k] += this.dV[i * 3 + k] * dt; } this.dV[i * 3 + 1] -= 0.5 * dt; if (this.dP[i * 3 + 1] < 0.01) this.dP[i * 3 + 1] = 0.01; this.dS[i * 2] = 0.07 + 0.42 * Math.sqrt(u); this.dS[i * 2 + 1] = this.dL[i * 3 + 2] * (1 - u) ** 1.6 * Math.min(1, u * 12); }
    for (const k of ['position', 'aS']) this.dust.geometry.attributes[k].needsUpdate = true;
  }
  dispose() { this.scene.remove(this.group); this.env.dispose(); this.sun.shadow.map?.dispose(); this.group.traverse((o) => { o.geometry?.dispose(); if (o.material) { for (const t of [o.material.map]) t?.dispose(); o.material.dispose(); } }); this.noise.dispose(); }
}
