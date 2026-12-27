// The arena: modelled bowl with baked light, photographed sky, court surface, people, net and weather, for each venue.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makePeople } from './crowd.js';
import { read, unpack } from './cloth.js';
import { file, hi, safe } from './device.js';

export const VENUES = {
  clay: { surface: 1, title: 'COSTA AUREA', sub: 'OPEN', env: 1.45, exposure: 0.94, wall: '#173f31', ink: '#efe6cf', night: 0, tint: [0.965, 1.0, 1.05], sat: 0.93, bloom: 0.14, haze: [0.62, 0.66, 0.72], lm: 1.22 },
  hard: { surface: 0, title: 'HARBOUR CITY', sub: 'NIGHT SESSIONS', env: 1.25, exposure: 1.0, wall: '#0b1430', ink: '#dfe9ff', night: 1, tint: [0.985, 1.0, 1.03], bloom: 0.20, haze: [0.10, 0.12, 0.18], lm: 1 },
};
const SPONSORS = ['ORIZON', 'VETTA TIMEPIECES', 'Kestrel Air', 'NOVAMARE', 'terrafina', 'HALDEN BANK', 'Luma', 'CORSO CAFFÈ'];
const rnd = (() => { let s = 7; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 | 0) >>> 0) / 4294967296; })();
const pick = (a) => a[(rnd() * a.length) | 0], C3 = (a) => new THREE.Color(...a);

// ---- files --------------------------------------------------------------------------------------
const loader = new THREE.TextureLoader(), bin = async (u) => { const { buf, base, head } = await unpack(u); return { h: head, a: (d) => read(buf, base, d) }; };
const image = (u, srgb, wrap) => loader.loadAsync(file(u)).catch(() => { throw new Error(`could not load ${file(u)}`); }).then((t) => { t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 16; if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; });
export async function loadArena(base = 'assets/arena') { // what both courts share
  const A = { people: {}, staff: null, venue: {} }, jobs = [];
  for (const [k, f, s] of [['c', 'people', true], ['n', 'people_n', false], ['s', 'people_s', false]]) jobs.push(image(`${base}/${f}.webp`, s).then((t) => { t.flipY = false; t.needsUpdate = true; A.people[k] = t; }));
  for (const [k, f] of [['stoneD', 'stone_d'], ['stoneN', 'stone_n']]) jobs.push(image(`${base}/${f}.webp`, false, true).then((t) => { A[k] = t; }));
  jobs.push(bin(`${base}/staff.bin`).then((b) => { A.staff = b; })); await Promise.all(jobs); return A;
}
export async function loadVenue(A, k, base = 'assets/arena') {
  const v = {}, jobs = [bin(`${base}/${k}.bin`).then((b) => { v.b = b; }), image(`${base}/${k}_light.webp`, false).then((t) => { t.flipY = false; t.anisotropy = 8; v.light = t; }), image(`${base}/${k}_sky.webp`, true).then((t) => { t.wrapS = THREE.RepeatWrapping; v.sky = t; })];
  if (k === 'clay') for (const [n, f] of [['clayD', 'clay_d'], ['clayN', 'clay_n']]) jobs.push(image(`${base}/${f}.webp`, false, true).then((t) => { A[n] = t; }));
  v.staff = {}; for (const f of new Set(A.staff.h.parts.map((p) => p.tex[k]))) jobs.push(image(`${base}/${f}`, true).then((t) => { t.flipY = false; v.staff[f] = t; }));
  await Promise.all(jobs); A.venue[k] = v;
}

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
function tube(a, b, r, sides = 8) { const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), l = A.distanceTo(B); const g = new THREE.CylinderGeometry(r, r, l, sides); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize())); g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2); return g; }
function drape(w, d) { const g = new THREE.PlaneGeometry(d, w, 10, 14); g.rotateX(-Math.PI / 2); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); p.setY(i, 0.012 + 0.008 * Math.sin(z * 31 + x * 9) * Math.sin(x * 23) - Math.max(0, x - d * 0.36) * 2.2); } g.computeVertexNormals(); return g; }
function drapeV(w, h) { const g = new THREE.PlaneGeometry(w, h, 14, 10); g.rotateY(Math.PI / 2); g.translate(0.035, -h / 2, 0); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i), z = p.getZ(i); p.setX(i, p.getX(i) + 0.014 * Math.sin(z * 34 + 1) * Math.min(1, -y * 4) - Math.max(0, y + 0.03) * 1.2); } g.computeVertexNormals(); return g; }

// ---- court --------------------------------------------------------------------------------------
function groundMaterial(v, A, noise, light, head) {
  const m = new THREE.MeshPhysicalMaterial({ roughness: 1, metalness: 0, specularIntensity: v.night ? 0.55 : 0.35 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { tN: { value: noise }, tD: { value: v.night ? A.stoneD : A.clayD }, tR: { value: v.night ? A.stoneN : A.clayN }, tL: { value: light }, uRange: { value: head.range * v.lm } });
    sh.vertexShader = 'attribute vec2 luv; varying vec2 vL; varying vec3 vW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvL = luv; vW = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW; varying vec2 vL; uniform sampler2D tN, tD, tR, tL; uniform float uRange; float gRough; vec2 gSlope; ${COURT}
        mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }`)
      .replace('#include <map_fragment>', v.night ? `
        vec2 p = vW.xz; float ins, L = lines(p, ins);
        float cl = texture2D(tN, p * 0.06).g, md = texture2D(tN, p * 0.31 + 0.3).g; vec2 u1 = p * 1.35, u2 = rot(1.1) * p * 5.2; vec3 d1 = texture2D(tD, u1).rgb, d2 = texture2D(tD, u2).rgb; vec4 sp = texture2D(tN, p * 9.0);
        vec3 play = vec3(0.010, 0.072, 0.300), out_ = vec3(0.012, 0.100, 0.098), c = mix(out_, play, ins) * (0.80 + 0.22 * cl + 0.16 * md) * (0.55 + 0.9 * mix(d1.r, d2.r, 0.6)) * (0.90 + 0.20 * sp.r);
        float base = smoothstep(1.7, 0.0, abs(abs(p.y) - 12.35)) * smoothstep(4.2, 0.5, abs(p.x)), mid = smoothstep(2.4, 0.0, abs(abs(p.y) - 7.4)) * smoothstep(3.0, 0.4, abs(p.x)) * 0.35, wear = clamp(base + mid, 0.0, 1.0) * smoothstep(0.32, 0.72, md);
        float scuff = smoothstep(0.72, 0.90, texture2D(tN, rot(0.5) * p * vec2(0.9, 0.10)).a) * smoothstep(0.5, 0.75, texture2D(tN, p * 0.7).g) * (0.25 + base); c = mix(c, c * 1.3 + 0.012, wear * 0.55); c = mix(c, vec3(0.012), scuff * 0.35);
        c = mix(c, vec3(0.70, 0.72, 0.74) * (0.88 + 0.2 * d2.r), L * (0.95 - 0.25 * wear)); diffuseColor.rgb = c;
        gSlope = (texture2D(tR, u2).xy - 0.5) * 0.22 + (texture2D(tR, u1 * 3.7).xy - 0.5) * 0.18; gRough = 0.56 + (d2.r - 0.5) * 0.35 - L * 0.10 + wear * 0.08 + scuff * 0.1;` : `
        vec2 p = vW.xz; float ins, L = lines(p, ins);
        float cl = texture2D(tN, p * 0.045).g, md = texture2D(tN, p * 0.23 + 0.4).g, dm = texture2D(tN, rot(0.7) * p * 0.105).g; vec2 u1 = p * 0.62, u2 = rot(0.83) * p * 1.9, u3 = rot(2.1) * p * 5.3; vec3 d1 = texture2D(tD, u1).rgb, d2 = texture2D(tD, u2).rgb, d3 = texture2D(tD, u3).rgb;
        float sweep = texture2D(tN, vec2(p.x * 1.15 + sin(p.y * 0.16) * 0.35 + 0.05 * md, p.y * 0.010)).a, grain = (d1.r - 0.5) * 0.55 + (d2.r - 0.5) * 0.75 + (d3.r - 0.5) * 0.45;
        float base = smoothstep(2.5, 0.0, abs(abs(p.y) - 12.7)) * smoothstep(5.0, 0.5, abs(p.x)), scr = base * smoothstep(0.34, 0.66, md + (d1.r - 0.5) * 0.5);
        vec3 damp = vec3(0.300, 0.092, 0.044), dry = vec3(0.545, 0.215, 0.112), dusty = vec3(0.670, 0.360, 0.225);
        vec3 c = mix(damp, dry, clamp(0.15 + cl * 0.95 + (dm - 0.5) * 0.7 + grain * 0.55, 0.0, 1.0)); c = mix(c, dusty, clamp((d2.r - 0.56) * 2.4, 0.0, 1.0) * 0.55 + clamp((d3.r - 0.60) * 2.5, 0.0, 1.0) * 0.35);
        c *= (1.0 + grain * 0.75) * (0.92 + 0.15 * sweep) * mix(0.75, 1.0, d2.g); c = mix(c, damp * (0.85 + grain), scr * 0.55);
        float zone = 0.10 + base + 0.45 * smoothstep(3.0, 0.0, abs(abs(p.y) - 9.5)) * smoothstep(5.5, 1.0, abs(p.x)); vec2 wv = (vec2(texture2D(tN, p * 0.071).g, texture2D(tN, p * 0.083 + 0.5).g) - 0.5) * 1.6, k1 = rot(0.35) * p + wv, k2 = rot(-0.55) * p + wv.yx * 1.3, k3 = rot(1.45) * p - wv; // where soles have dragged the top dressing away
        float drag = smoothstep(0.66, 0.84, texture2D(tN, k1 * vec2(1.7, 0.24)).g) + smoothstep(0.67, 0.85, texture2D(tN, k2 * vec2(1.9, 0.27) + 0.4).g) + 0.7 * smoothstep(0.68, 0.86, texture2D(tN, k3 * vec2(1.6, 0.30) + 0.7).g); drag = clamp(drag * zone, 0.0, 1.0); c = mix(c, damp * (1.0 + grain), drag * 0.42); 
        c *= 0.90 + 0.22 * smoothstep(0.3, 0.7, texture2D(tN, p * vec2(0.021, 0.034) + 0.2).g);
        float cover = clamp(0.93 + grain * 0.35 - 0.60 * smoothstep(0.50, 0.74, md) - 0.35 * scr, 0.12, 0.96); c = mix(c, vec3(0.80, 0.765, 0.70) * (0.93 + grain * 0.35), L * cover); diffuseColor.rgb = c;
        gSlope = ((texture2D(tR, u1).xy - 0.5) * 0.75 + (texture2D(tR, u2).xy - 0.5) * 0.85 + (texture2D(tR, u3).xy - 0.5) * 0.60) * mix(1.0, 0.45, L * cover) + vec2((sweep - 0.5) * 0.10, 0.0); gRough = 0.93 - 0.08 * scr;`)
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(normalize(vec3(-gSlope.x * -1.0, 1.0, gSlope.y)), 0.0)).xyz);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <lights_fragment_maps>', `
        { vec3 e = texture2D(tL, vL).rgb; irradiance += e * e * uRange * PI; }
#ifdef USE_ENVMAP
        radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);
#endif`);
  };
  return m;
}

// Everything with baked light: colour x light map, a little surface detail, a hint of sheen, and air between it and us.
function litMaterial(o) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { tL: { value: o.light }, uRange: { value: o.range }, uCol: { value: o.color }, tMap: { value: o.map ?? null }, tD: { value: o.detail ?? null }, uRep: { value: new THREE.Vector2(...(o.rep ?? [1, 1])) }, uGlow: { value: o.glow ?? 0 }, uHaze: { value: new THREE.Vector4(...o.haze, o.air) }, uThru: { value: o.thru ?? 0 }, uT: o.time ?? { value: 0 } },
    vertexShader: 'attribute vec2 luv; varying vec2 vU, vL; varying vec3 vW, vN; void main() { vU = uv; vL = luv; vW = position; vN = normal; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tL, tMap, tD; uniform float uRange, uGlow, uThru, uT; uniform vec3 uCol; uniform vec2 uRep; uniform vec4 uHaze; varying vec2 vU, vL; varying vec3 vW, vN;
      void main() { vec3 e = texture2D(tL, vL).rgb; e *= e * uRange; vec3 c = uCol;
        ${o.map ? 'vec4 t = texture2D(tMap, vU * uRep); c *= t.rgb;' : ''} ${o.detail ? `vec3 d = texture2D(tD, vU * ${(o.scale ?? 0.4).toFixed(3)}).rgb, d2 = texture2D(tD, vU * ${((o.scale ?? 0.4) * 0.13).toFixed(3)} + 0.37).rgb; c *= (1.0 + (d.r - 0.5) * ${(o.grit ?? 0.9).toFixed(2)}) * (1.0 + (d2.r - 0.5) * 0.9) * mix(0.8, 1.0, d.g);` : ''}
        vec3 V = normalize(cameraPosition - vW), N = gl_FrontFacing ? vN : -vN; vec3 col = c * e + c * uGlow; col += e * 0.05 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
        float dist = distance(cameraPosition, vW); col = mix(col, uHaze.rgb, 1.0 - exp(-dist * uHaze.w)); gl_FragColor = vec4(col, 1.0); }`,
  });
}

function text2(v) { return text(4096, 200, (c, w, h) => { c.fillStyle = v.wall; c.fillRect(0, 0, w, h); c.fillStyle = v.ink; c.textBaseline = 'middle'; c.textAlign = 'center'; SPONSORS.forEach((s, i) => { c.font = [`700 ${h * 0.50}px Georgia, serif`, `600 ${h * 0.36}px Helvetica, Arial, sans-serif`, `italic 700 ${h * 0.48}px Georgia, serif`, `900 ${h * 0.44}px Arial Black, Arial, sans-serif`][i % 4]; const k = Math.min(1, w / 8 * 0.80 / c.measureText(s).width); c.save(); c.translate((i + 0.5) * w / 8, h * 0.52); c.scale(k, k); c.fillText(s, 0, 0); c.restore(); }); c.globalAlpha = 0.18; for (let i = 0; i <= 8; i++) c.fillRect(i * w / 8 - 1, 0, 2, h); }); }

export class World {
  constructor(renderer, scene, key, A) {
    this.maps = hi ? [] : [A.venue[key].light, A.venue[key].sky, ...Object.values(A.venue[key].staff)]; // a phone keeps only one court on the graphics chip
    const v = this.v = VENUES[key]; this.key = key; this.scene = scene; this.hi = hi; const G = this.group = new THREE.Group(); scene.add(G); this.noise = noiseTex();
    const F = A.venue[key], H = this.head = F.b.h, a = (d) => F.b.a(d), light = F.light, range = H.range * v.lm, T = this.T = { value: 0 };
    const sunDir = this.sunDir = v.night ? new THREE.Vector3(-0.45, 0.80, 0.38).normalize() : new THREE.Vector3(...H.sun), sunCol = v.night ? new THREE.Vector3() : new THREE.Vector3(...H.sunCol).multiplyScalar(H.sunI / Math.PI);
    this.U = { uTime: T, uCheer: { value: 0.1 }, uSunDir: { value: sunDir }, uSunCol: { value: sunCol }, uNight: { value: v.night } };
    // photographed sky
    this.skyU = { tS: { value: F.sky }, uGain: { value: H.sky * (v.night ? 3.2 : 1) }, uSun: { value: sunDir }, uDisc: { value: v.night ? 0 : 1 }, uRows: { value: H.skyRows } };
    const dome = new THREE.Mesh(new THREE.SphereGeometry(400, 48, 32), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: this.skyU, vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); }', fragmentShader: `uniform sampler2D tS; uniform float uGain, uDisc, uRows; uniform vec3 uSun; varying vec3 vD;
      void main() { vec3 d = normalize(vD); float h = acos(clamp(d.y, -1.0, 1.0)) / 3.14159265; vec2 u = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, 1.0 - min(h, uRows - 0.003) / uRows); vec2 g = fwidth(u); if (g.x > 0.5) g.x = 0.0002; vec3 c = textureGrad(tS, u, vec2(g.x, 0.0), vec2(0.0, g.y)).rgb;
        c *= uGain; float s = max(dot(d, uSun), 0.0); c += uDisc * vec3(1.0, 0.86, 0.66) * (smoothstep(0.99985, 0.99995, s) * 220.0 + pow(s, 1600.0) * 5.0 + pow(s, 90.0) * 0.30); gl_FragColor = vec4(c, 1.0); }` })); dome.renderOrder = -1; dome.frustumCulled = false; G.add(dome);
    // the bowl
    const boards = text2(v), ribbon = v.night ? text2({ wall: '#06122e', ink: '#bfe0ff' }) : boards; boards.wrapS = ribbon.wrapS = THREE.RepeatWrapping; this.boards = [boards, ribbon];
    const base = { light, range, haze: v.haze, air: v.night ? 0.0009 : 0.0013, time: T }, col = (k) => C3(H.albedo[k]);
    const MAT = { stone: { color: col('stone'), detail: A.stoneD, scale: 0.35 }, step: { color: col('step'), detail: A.stoneD, scale: 0.35 }, wall: { color: col('wall'), detail: A.stoneD, scale: 1.1, grit: 0.25 }, nose: { color: col('nose') }, dark: { color: col('dark') }, metal: { color: col('metal') }, canvas: { color: col('canvas') }, roof: { color: col('roof') }, soffit: { color: col('soffit'), detail: A.stoneD, scale: 0.2, grit: 0.12 },
      board: { color: C3([1.25, 1.25, 1.25]), map: boards, rep: [-1 / 25.6, 1 / 1.12], glow: v.night ? 0.42 : 0 }, ribbon: { color: C3([1.2, 1.2, 1.2]), map: ribbon, rep: [-1 / 19.4, 1 / 0.95], glow: v.night ? 2.6 : 0 }, lamp: { color: C3([1, 1.03, 1.1]), glow: 42 }, strip: { color: C3([0.55, 0.75, 1.15]), glow: 5 } };
    for (const [k, d] of Object.entries(H.parts)) {
      const g = new THREE.BufferGeometry(); for (const [n, s, c] of [['position', 'p', 3], ['normal', 'n', 3], ['uv', 'u', 2], ['luv', 'l', 2]]) g.setAttribute(n, new THREE.BufferAttribute(a(d[s]), c)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(a(d.i)), 1));
      const m = new THREE.Mesh(g, k === 'ground' ? groundMaterial(v, A, this.noise, light, H) : litMaterial({ ...base, ...MAT[k] })); m.name = k; if (k === 'ground') m.receiveShadow = true; m.frustumCulled = false; G.add(m);
    }
    this.seats(v, G, H, a, A, base); this.rails(v, G, a(H.rails), base);
    // light: one sun, or four banks of floodlights
    const mk = (dir, c, i, size, box) => { const l = new THREE.DirectionalLight(c, i); l.position.copy(dir).multiplyScalar(45); l.castShadow = true; l.shadow.mapSize.setScalar(size); Object.assign(l.shadow.camera, { left: -box[0], right: box[0], top: box[1], bottom: -box[1], near: 10, far: 90 }); l.shadow.normalBias = 0.012; l.shadow.bias = -0.00015; G.add(l, l.target); return l; };
    this.lights = v.night ? [[-0.62, 0.62, 0.46, 1.95], [0.60, 0.66, 0.44, 1.35], [-0.52, 0.62, -0.60, 1.35], [0.58, 0.60, -0.55, 1.10]].map(([x, y, z, i]) => mk(new THREE.Vector3(x, y, z).normalize(), '#eef3ff', i, hi ? 3072 : safe ? 512 : 1024, [19, 15])) : [mk(sunDir, new THREE.Color(...H.sunCol), H.sunI, hi ? 6144 : safe ? 1024 : 2048, [19, 14])]; for (const l of this.lights) l.shadow.radius = v.night ? 2.4 : 1.6;
    this.net(v, G); this.props(v, G, A); this.staff(v, G, A); this.blobs = A.staff.h.feet; this.fx(v, G); this.air(v, G);
    // what the players see around them lights them
    dome.material.uniforms.uDisc.value = 0; const pm = new THREE.PMREMGenerator(renderer), off = []; G.traverse((o) => { if (o.userData.dyn) { off.push(o); o.visible = false; } }); this.env = pm.fromScene(scene, 0, 0.1, 900, { position: new THREE.Vector3(0, 1.3, 0) }); pm.dispose(); off.forEach((o) => { o.visible = true; }); dome.material.uniforms.uDisc.value = v.night ? 0 : 1; scene.environment = this.env.texture; scene.environmentIntensity = v.env;
  }

  seats(v, G, H, a, A, base) {
    const D = a(H.seats), n = D.length / 10, P = [], N = [], I = [], sec = [[-0.27, 0.86], [-0.262, 0.70], [-0.235, 0.52], [-0.205, 0.455], [-0.12, 0.425], [0.05, 0.43], [0.155, 0.445], [0.175, 0.425]]; // side view of a moulded seat
    for (let i = 0; i < sec.length; i++) for (let k = 0; k <= 4; k++) { const u = k / 4 * 2 - 1, w = 0.215 - (i < 1 ? 0.03 : 0) * Math.abs(u); P.push(u * w, sec[i][1] + (i > 2 ? 0.018 * u * u : 0), sec[i][0] + (i <= 2 ? 0.035 * u * u : 0)); }
    for (let i = 0; i + 1 < sec.length; i++) for (let k = 0; k < 4; k++) { const q = i * 5 + k; I.push(q, q + 5, q + 1, q + 1, q + 5, q + 6); } const g0 = new THREE.BufferGeometry(); g0.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g0.setIndex(I); g0.computeVertexNormals(); void N;
    const leg = new THREE.BoxGeometry(0.05, 0.44, 0.05); leg.translate(0, 0.21, -0.18); leg.deleteAttribute('uv'); const geo = mergeGeometries([g0, leg]), g = new THREE.InstancedBufferGeometry(); g.index = geo.index; g.attributes = { ...geo.attributes }; g.instanceCount = n;
    const order = Array.from({ length: n }, (_, i) => i).sort((p, q) => D[p * 10 + 4] - D[q * 10 + 4]), empty = order.findIndex((i) => D[i * 10 + 4]); // empty seats first: a slow machine draws only those
    const iA = new Float32Array(n * 4), iB = new Float32Array(n * 4), people = []; for (let i = 0; i < n; i++) { const o = order[i] * 10; iA.set(D.subarray(o, o + 4), i * 4); iB.set([D[o + 6] * v.lm, D[o + 7] * v.lm, D[o + 8] * v.lm, D[o + 5]], i * 4); }
    g.setAttribute('iA', new THREE.InstancedBufferAttribute(iA, 4)); g.setAttribute('iB', new THREE.InstancedBufferAttribute(iB, 4)); const c = C3(H.albedo.seat).multiplyScalar(1.15);
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { ...this.U, uCol: { value: c } }, vertexShader: 'attribute vec4 iA, iB; varying vec3 vN, vL, vW; varying float vS; void main() { float c = cos(iA.w), s = sin(iA.w); mat3 r = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); vN = r * normal; vec3 p = r * position + iA.xyz; vW = p; vL = iB.rgb * smoothstep(0.1, 0.9, position.y); vS = iB.w; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }',
      fragmentShader: 'uniform vec3 uCol, uSunDir, uSunCol; varying vec3 vN, vL, vW; varying float vS; void main() { vec3 n = normalize(gl_FrontFacing ? vN : -vN), V = normalize(cameraPosition - vW), h = normalize(V + uSunDir); vec3 l = vL * (0.65 + 0.35 * n.y) + uSunCol * vS * max(dot(n, uSunDir), 0.0); gl_FragColor = vec4(uCol * l + (vL * 0.06 + uSunCol * vS * pow(max(dot(n, h), 0.0), 40.0) * 0.25), 1.0); }' })); m.frustumCulled = false; G.add(m);
    this.seatGeo = g; this.emptySeats = empty; if (!this.hi) g.instanceCount = empty;
    const pal = (v.night ? ['#c9ced8', '#23283a', '#8a2432', '#27579a', '#e8e4da', '#3a3a3f', '#50809c', '#b8b2aa', '#d8b04a', '#2f6a55'] : ['#f6f3ea', '#efe6d0', '#ffffff', '#f1ece0', '#c8553f', '#e3bf74', '#8fb2cc', '#3c587a', '#dcb7a6', '#97a886', '#ffffff', '#efd9c4', '#5f7f9f']).map((c) => new THREE.Color(c));
    for (let i = 0; i < n; i++) { const o = i * 10; if (!D[o + 4]) continue; people.push({ x: D[o] + (rnd() - 0.5) * 0.07, y: D[o + 1], z: D[o + 2] + (rnd() - 0.5) * 0.05, yaw: D[o + 3] + (rnd() - 0.5) * 0.35, who: (rnd() * 32) | 0, seed: rnd(), sun: D[o + 5], h: 0.94 + rnd() * 0.10, amb: [D[o + 6] * v.lm, D[o + 7] * v.lm, D[o + 8] * v.lm], tint: pick(pal).clone().multiplyScalar(0.78 + rnd() * 0.25) }); }
    const m2 = makePeople(A.people, people, this.U); G.add(m2); this.count = people.length;
  }

  rails(v, G, R, base) {
    const n = R.length / 7, cyl = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true), g = new THREE.InstancedBufferGeometry(); g.index = cyl.index; g.attributes = { ...cyl.attributes }; g.instanceCount = n; const A = new Float32Array(n * 4), B = new Float32Array(n * 3); for (let i = 0; i < n; i++) { A.set([R[i * 7], R[i * 7 + 1], R[i * 7 + 2], R[i * 7 + 6]], i * 4); B.set(R.subarray(i * 7 + 3, i * 7 + 6), i * 3); }
    g.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4)); g.setAttribute('iB', new THREE.InstancedBufferAttribute(B, 3)); const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: { ...this.U, uHaze: { value: new THREE.Vector4(...v.haze, base.air) } }, vertexShader: 'attribute vec4 iA; attribute vec3 iB; varying vec3 vN, vW; void main() { vec3 d = iB - iA.xyz, y = normalize(d), x = normalize(cross(y, abs(y.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0))), z = cross(x, y); vN = x * normal.x + z * normal.z; vec3 p = iA.xyz + d * (position.y + 0.5) + (x * position.x + z * position.z) * iA.w; vW = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }',
      fragmentShader: `uniform vec3 uSunDir, uSunCol; uniform vec4 uHaze; varying vec3 vN, vW; void main() { vec3 n = normalize(vN), V = normalize(cameraPosition - vW), h = normalize(V + uSunDir); float up = n.y * 0.5 + 0.5; vec3 c = ${v.night ? 'vec3(0.10, 0.11, 0.13) * (0.4 + up) + vec3(0.5) * pow(up, 8.0) * 0.25' : 'mix(vec3(0.20, 0.14, 0.10), vec3(0.34, 0.40, 0.48), up) * 0.9 + uSunCol * (0.35 * max(dot(n, uSunDir), 0.0) + 0.6 * pow(max(dot(n, h), 0.0), 60.0))'}; c = mix(c, uHaze.rgb, 1.0 - exp(-distance(cameraPosition, vW) * uHaze.w)); gl_FragColor = vec4(c, 1.0); }` })); m.frustumCulled = false; G.add(m);
  }

  props(v, G, A) {
    const L = {}, put = (k, g, x = 0, y = 0, z = 0, ry = 0, rz = 0) => { g = g.index ? g.toNonIndexed() : g; if (rz) g.rotateZ(rz); if (ry) g.rotateY(ry); g.translate(x, y, z); (L[k] ??= []).push(g); }, box = (w, h, d, r = 0.012) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), X = -7.87;
    // umpire's chair
    for (const [x, z] of [[-0.42, -0.42], [-0.42, 0.42], [0.42, -0.42], [0.42, 0.42]]) put('frame', tube([X + x * 1.35, 0, z * 1.2], [X + x * 0.72, 1.78, z * 0.78], 0.026, 12)); for (let i = 1; i < 6; i++) put('frame', tube([X + 0.567 - i * 0.05, i * 0.29, -0.49 + i * 0.03], [X + 0.567 - i * 0.05, i * 0.29, 0.49 - i * 0.03], 0.017, 10));
    for (const s of [1, -1]) { put('frame', tube([X - 0.567, 0.5, s * 0.47], [X + 0.40, 1.5, s * 0.36], 0.014, 8)); put('frame', tube([X + 0.30, 1.8, s * 0.36], [X + 0.10, 2.65, s * 0.36], 0.018, 10)); put('wood', box(0.52, 0.035, 0.07), X + 0.06, 2.28, s * 0.36); }
    put('wood', box(0.74, 0.05, 0.80), X, 1.80, 0); put('pad', box(0.46, 0.09, 0.52, 0.04), X - 0.03, 1.88 + 0.02, 0); put('pad', box(0.08, 0.62, 0.52, 0.035), X - 0.29, 2.28, 0); put('board', box(0.03, 0.42, 0.66), X + 0.40, 1.60, 0); put('dark', box(0.16, 0.02, 0.22, 0.008), X + 0.26, 2.33, 0.34); put('frame', tube([X - 0.34, 1.8, 0], [X - 0.34, 3.35, 0], 0.018, 10));
    const sh = new THREE.ConeGeometry(1.05, 0.34, 8, 1, true); put('shade', sh, X - 0.10, 3.42, 0); // parasol
    // players' benches, bags, towels, bottles, coolers
    for (const s of [1, -1]) {
      const z = s * 3.3, bx = -8.75; for (let i = 0; i < 4; i++) put('wood', box(0.105, 0.03, 1.7), bx - 0.18 + i * 0.12, 0.45, z); for (let i = 0; i < 3; i++) put('wood', box(0.03, 0.10, 1.7), bx - 0.27 - i * 0.022, 0.60 + i * 0.13, z); for (const k of [-0.72, 0.72]) { put('frame', tube([bx + 0.18, 0, z + k], [bx + 0.15, 0.44, z + k], 0.018)); put('frame', tube([bx - 0.22, 0, z + k], [bx - 0.33, 0.95, z + k], 0.018)); put('frame', tube([bx + 0.20, 0.42, z + k], [bx - 0.26, 0.42, z + k], 0.016)); }
      const bag = box(0.36, 0.34, 0.86, 0.13); put(s > 0 ? 'bagA' : 'bagB', bag, bx + 0.34, 0.18, z - 0.55, 0.12); put('dark', box(0.05, 0.02, 0.6), bx + 0.34, 0.355, z - 0.55, 0.12); put('towel', drape(0.52, 0.40), bx + 0.0, 0.47, z + 0.40); put('towel', drapeV(0.50, 0.46), bx - 0.275, 0.93, z + 0.42);
      for (let i = 0; i < 3; i++) { const b = new THREE.CylinderGeometry(0.033, 0.035, 0.20, 16); put('bottle', b, bx + 0.36 + i * 0.01, 0.10, z + 0.12 + i * 0.09); put('cap', new THREE.CylinderGeometry(0.018, 0.018, 0.03, 12), bx + 0.36 + i * 0.01, 0.215, z + 0.12 + i * 0.09); }
      put('board', box(0.55, 0.42, 0.40, 0.03), bx + 0.02, 0.21, z + s * 1.28); put('towel', box(0.57, 0.05, 0.42, 0.02), bx + 0.02, 0.44, z + s * 1.28);
    }
    // cameras at court level, microphones, a clock behind each baseline
    for (const [x, z, ry] of [[8.85, -9.5, -1.9], [-8.9, 9.8, 1.2], [6.9, -18.05, 0.35]]) { for (const k of [0, 2.1, 4.2]) put('dark', tube([x + Math.sin(k) * 0.42, 0, z + Math.cos(k) * 0.42], [x, 1.02, z], 0.016)); put('dark', box(0.20, 0.24, 0.42, 0.03), x, 1.24, z, ry); const l = new THREE.CylinderGeometry(0.075, 0.062, 0.30, 20); l.rotateX(Math.PI / 2); put('dark', l, x + Math.sin(ry) * 0.34, 1.25, z + Math.cos(ry) * 0.34, 0); }
    for (const s of [1, -1]) put('dark', box(1.5, 0.62, 0.10, 0.02), s * 6.6, 0.98, s * -18.5);
    const std = (c, r = 0.5, x = {}) => new THREE.MeshPhysicalMaterial({ color: c, roughness: r, side: THREE.DoubleSide, ...x }), M = { frame: std(v.night ? '#c4c9d2' : '#e9e6dd', 0.32, { metalness: v.night ? 0.8 : 0.1, clearcoat: 0.6 }), wood: std('#8a5a34', 0.55, { map: A.wood ?? null }), pad: std(v.night ? '#16275c' : '#1d5a43', 0.75), board: std(v.wall, 0.5), dark: std('#121316', 0.42), shade: std(v.night ? '#16275c' : '#f1ead8', 0.85), bagA: std('#b3281f', 0.6), bagB: std('#1c2230', 0.55), towel: std('#f7f4ec', 1, { sheen: 1, sheenRoughness: 0.5 }), bottle: std('#bfe3f5', 0.08, { transparent: true, opacity: 0.55, clearcoat: 1 }), cap: std('#1f6fd0', 0.4) };
    for (const [k, l] of Object.entries(L)) { l.forEach((g) => { for (const n of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(n)) g.deleteAttribute(n); }); const m = new THREE.Mesh(mergeGeometries(l), M[k]); m.castShadow = k !== 'bottle'; m.receiveShadow = true; G.add(m); }
    // tournament title on the back walls, live clocks
    const title = text(1536, 220, (c, w, h) => { c.fillStyle = v.wall; c.fillRect(0, 0, w, h); c.strokeStyle = v.ink; c.lineWidth = 5; c.strokeRect(12, 12, w - 24, h - 24); c.fillStyle = v.ink; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `700 ${h * 0.5}px Georgia, serif`; c.letterSpacing = '14px'; c.fillText(v.title, w / 2, h * 0.42); c.font = `600 ${h * 0.16}px Helvetica, Arial, sans-serif`; c.letterSpacing = '22px'; c.fillText(v.sub, w / 2, h * 0.80); }); this.boards.push(title);
    for (const s of [1, -1]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(7.4, 1.06), new THREE.MeshStandardMaterial({ map: title, roughness: 0.7, emissive: '#fff', emissiveMap: title, emissiveIntensity: v.night ? 0.42 : 0.02 })); m.position.set(0, 0.72, s * 18.67); m.rotation.y = s > 0 ? Math.PI : 0; m.receiveShadow = true; G.add(m); }
    const cv = this.clock = document.createElement('canvas'); cv.width = 384; cv.height = 150; const ct = this.clockT = new THREE.CanvasTexture(cv); ct.colorSpace = THREE.SRGBColorSpace; this.showClock('0:00'); for (const s of [1, -1]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 0.555), new THREE.MeshBasicMaterial({ map: ct, color: new THREE.Color(1.4, 1.4, 1.4) })); m.position.set(s * 6.6, 0.98, s * -18.445); m.rotation.y = s > 0 ? 0 : Math.PI; G.add(m); }
  }
  showClock(a, b = '') { if (this.clockS === a + b) return; this.clockS = a + b; const c = this.clock.getContext('2d'); c.fillStyle = '#05070a'; c.fillRect(0, 0, 384, 150); c.fillStyle = '#ffd34a'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `700 ${b ? 84 : 112}px Helvetica, Arial, sans-serif`; c.fillText(a, 192, b ? 60 : 78); if (b) { c.font = '600 32px Helvetica, Arial, sans-serif'; c.fillStyle = '#fff'; c.fillText(b, 192, 122); } this.clockT.needsUpdate = true; }

  staff(v, G, A) {
    const b = A.staff; for (const p of b.h.parts) {
      const g = new THREE.BufferGeometry(); for (const [n, s, c] of [['position', 'p', 3], ['normal', 'n', 3], ['uv', 'u', 2]]) g.setAttribute(n, new THREE.BufferAttribute(b.a(p[s]), c)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(b.a(p.i)), 1)); const hair = p.kind === 'hair', map = A.venue[this.key].staff[p.tex[this.key]], c = new THREE.Color(...p.tint); if (hair) c.multiplyScalar(2.2);
      const m = new THREE.Mesh(g, new THREE.MeshPhysicalMaterial({ map, color: c, roughness: { skin: 0.5, eye: 0.1, hair: 0.55, shoe: 0.5, cloth: 0.85 }[p.kind], alphaTest: hair ? 0.4 : 0, transparent: p.kind === 'eye', side: hair || p.kind === 'cloth' ? THREE.DoubleSide : THREE.FrontSide, sheen: p.kind === 'cloth' ? 0.3 : 0 })); m.castShadow = p.kind !== 'eye' && !v.night && this.hi; m.receiveShadow = true; m.frustumCulled = false; G.add(m);
    }
  }

  lite() { this.seatGeo.instanceCount = this.emptySeats; for (const l of this.lights) if (l.shadow.mapSize.x > 1536) { l.shadow.mapSize.multiplyScalar(0.5); l.shadow.map?.dispose(); l.shadow.map = null; } } // for machines that cannot keep up

  air(v, G) { // dust and insects drifting through the light
    const n = 260, p = new Float32Array(n * 3), s = new Float32Array(n); for (let i = 0; i < n; i++) { p.set([(rnd() - 0.5) * 24, rnd() * 7, (rnd() - 0.5) * 40], i * 3); s[i] = rnd(); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('s', new THREE.BufferAttribute(s, 1));
    const m = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: this.T, uH: { value: 900 } }, vertexShader: 'attribute float s; uniform float uTime, uH; varying float a; void main() { vec3 p = position + vec3(sin(uTime * 0.13 + s * 60.0) * 0.8, sin(uTime * 0.21 + s * 40.0) * 0.5, cos(uTime * 0.11 + s * 90.0) * 0.8); vec4 m = viewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * m; gl_PointSize = clamp((0.010 + 0.012 * s) * uH * projectionMatrix[1][1] / -m.z, 0.0, 14.0); a = (0.5 + 0.5 * sin(uTime * (0.8 + s) + s * 50.0)) * smoothstep(0.6, 2.0, -m.z); }', fragmentShader: `varying float a; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(${v.night ? '0.7, 0.8, 1.0' : '1.0, 0.82, 0.55'}, a * smoothstep(1.0, 0.0, d) * ${v.night ? '0.10' : '0.13'}); }` })); m.frustumCulled = false; m.renderOrder = 4; m.userData.dyn = true; G.add(m);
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

  fx(v, G) {
    // marks on the surface: ball prints, slides, scuffs. 0.5 is neutral, so a mark can darken or lighten.
    const N = this.nMarks = 1100, g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3)); g.setIndex([0, 2, 1, 0, 3, 2]);
    this.mA = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4); this.mB = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4); g.setAttribute('iA', this.mA); g.setAttribute('iB', this.mB); this.mk = 0;
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor, uniforms: { tN: { value: this.noise } },
      vertexShader: 'attribute vec4 iA, iB; varying vec2 q; varying vec4 vB; varying vec2 w; void main() { q = position.xz; vB = iB; float c = cos(iA.z), s = sin(iA.z); vec2 p = vec2(position.x * iB.x, position.z * iA.w); p = vec2(p.x * c + p.y * s, -p.x * s + p.y * c) + iA.xy; w = p; gl_Position = projectionMatrix * viewMatrix * vec4(p.x, 0.004, p.y, 1.0); }',
      fragmentShader: `uniform sampler2D tN; varying vec2 q, w; varying vec4 vB; void main() { float n = texture2D(tN, w * 3.3).r, r = length(q), v = 0.5;
        if (vB.z < 0.5) { float e = r + (n - 0.5) * 0.35; v += vB.y * (-0.17 * smoothstep(0.80, 0.45, e) + 0.12 * smoothstep(0.30, 0.0, abs(e - 0.86))); }
        else if (vB.z < 1.5) { float st = texture2D(tN, vec2(w.x * 1.7 + w.y * 0.9, 0.2) + q.x * 0.11).a; float a = smoothstep(1.0, 0.2, abs(q.x) + (n - 0.5) * 0.4) * smoothstep(1.0, 0.45, abs(q.y) + (n - 0.5) * 0.4); v += vB.y * a * (mix(-0.16, 0.06, st) + 0.16 * smoothstep(0.55, 0.98, q.y)) * (0.6 + n * 0.8); }
        else { v -= vB.y * smoothstep(1.0, 0.1, r) * 0.5; }
        gl_FragColor = vec4(vec3(v), 1.0); }` })); m.frustumCulled = false; m.renderOrder = 1; m.userData.dyn = true; G.add(m); this.marks = m; g.instanceCount = N;
    for (const [x, z] of this.blobs) this.mark(x, z, 0.30, 0.30, 0, 0.45, 2);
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
    this.T.value = time; this.netU.uHit.value.w += dt;
    for (let i = 0; i < this.nD; i++) { const a = this.dL[i * 3] += dt, l = this.dL[i * 3 + 1]; if (a > l) { this.dS[i * 2 + 1] = 0; continue; } const u = a / l, dr = Math.exp(-3.5 * dt); for (let k = 0; k < 3; k++) { this.dV[i * 3 + k] *= dr; this.dP[i * 3 + k] += this.dV[i * 3 + k] * dt; } this.dV[i * 3 + 1] -= 0.5 * dt; if (this.dP[i * 3 + 1] < 0.01) this.dP[i * 3 + 1] = 0.01; this.dS[i * 2] = 0.07 + 0.42 * Math.sqrt(u); this.dS[i * 2 + 1] = this.dL[i * 3 + 2] * (1 - u) ** 1.6 * Math.min(1, u * 12); }
    for (const k of ['position', 'aS']) this.dust.geometry.attributes[k].needsUpdate = true;
  }
  dispose() { this.scene.remove(this.group); this.env.dispose(); this.lights.forEach((l) => l.dispose()); this.boards.forEach((t) => t.dispose()); this.clockT.dispose(); this.maps.forEach((t) => t.dispose()); this.group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); this.noise.dispose(); }
}
