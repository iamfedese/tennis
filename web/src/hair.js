// Strand hair. Every hair is one instance of a thin ribbon that turns to face the camera; its points live in a texture.
import * as THREE from 'three';
import { read } from './cloth.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), NODES = 6;
const VERT = `
uniform highp sampler2D tPts; uniform vec3 uLo, uSize; uniform mat4 uHead; uniform mat4 uTail[${NODES}]; uniform vec4 uDim; uniform vec2 uPx; // uDim: texture width, points, width, tail?
attribute vec2 strand; // along (point index), side
varying vec3 vTan, vBulk; varying vec4 vInfo;
vec4 pt(int i) { int k = gl_InstanceID * int(uDim.y) + i, w = int(uDim.x); return texelFetch(tPts, ivec2(k % w, k / w), 0); }
vec3 place(vec4 t) {
  vec4 p = vec4(uLo + t.xyz * uSize, 1.0);
  if (uDim.w < 0.5) return (uHead * p).xyz;
  float k = t.w * ${NODES - 1}.0; int i = int(min(floor(k), ${NODES - 2}.0));
  return mix((uTail[i] * p).xyz, (uTail[i + 1] * p).xyz, smoothstep(0.0, 1.0, k - float(i)));
}
float rnd(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
`;
const MAIN = `
  int hi_ = int(strand.x), n_ = int(uDim.y); float r_ = rnd(float(gl_InstanceID) + 1.0), along = strand.x / float(n_ - 1);
  vec4 raw = pt(hi_); vec3 wp = place(raw), wa = place(pt(max(hi_ - 1, 0))), wb = place(pt(min(hi_ + 1, n_ - 1)));
  vec3 wt = normalize(wb - wa + vec3(1e-6)); vec4 vp = viewMatrix * vec4(wp, 1.0);
  vec3 tv = mat3(viewMatrix) * wt, toCam = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(-vp.xyz); vec3 sd = cross(tv, toCam); sd /= max(length(sd), 1e-4);
  float w_ = uDim.z * mix(1.0, 0.35, along * along) * (0.75 + 0.5 * r_), px = isOrthographic ? 0.0 : -vp.z * uPx.x, dw = max(w_, px * uPx.y);
  vp.xyz += sd * strand.y * dw * 0.5;
  vTan = wt; vBulk = normalize(mat3(uHead) * (uLo + raw.xyz * uSize - vec3(0.0, 0.075, 0.0))); vInfo = vec4(along, r_, clamp(w_ / dw, 0.0, 1.0), strand.y);
`;

function material(cfg, u, brow) {
  const m = new THREE.MeshPhysicalMaterial({ color: cfg.hairColor, roughness: 0.4, side: THREE.DoubleSide, alphaToCoverage: true });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = VERT + sh.vertexShader
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(mat3(uHead) * vec3(0.0, 0.0, 1.0));')
      .replace('#include <defaultnormal_vertex>', 'vec3 transformedNormal = mat3(viewMatrix) * objectNormal;')
      .replace('#include <begin_vertex>', MAIN + '\nvec3 transformed = wp; transformedNormal = mat3(viewMatrix) * vBulk; vNormal = transformedNormal;')
      .replace('#include <project_vertex>', 'vec4 mvPosition = vp; gl_Position = projectionMatrix * mvPosition;')
      .replace('#include <worldpos_vertex>', 'vec4 worldPosition = vec4(wp + vBulk * 0.012, 1.0);');
    sh.fragmentShader = 'varying vec3 vTan, vBulk; varying vec4 vInfo;\nfloat gRoot; vec3 gT;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `
        float edge = 1.0 - smoothstep(0.55, 1.0, abs(vInfo.w)); diffuseColor.a = vInfo.z * mix(1.0, edge, step(0.99, vInfo.z)); diffuseColor.a = clamp(diffuseColor.a + (fract(sin(dot(gl_FragCoord.xy + vInfo.y * 97.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.98 * step(vInfo.z, 0.985), 0.0, 1.0); if (diffuseColor.a < 0.1) discard;
        diffuseColor.rgb *= ${brow ? '0.5' : 'mix(0.62, 1.12, smoothstep(0.0, 0.9, vInfo.x)) * mix(0.72, 1.30, vInfo.y)'}; diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.16, 0.96, 0.78), fract(vInfo.y * 7.0) * 0.5);
        gRoot = ${brow ? '1.0' : 'mix(0.30, 1.0, smoothstep(0.0, 0.7, vInfo.x))'}; gT = normalize((viewMatrix * vec4(vTan, 0.0)).xyz);`)
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
      void RE_Hair( const in IncidentLight L, const in vec3 P, const in vec3 N, const in vec3 Vw, const in vec3 Nc, const in PhysicalMaterial M, inout ReflectedLight R ) {
        float tl = dot(gT, L.direction), tv = dot(gT, Vw), sl = sqrt(max(0.0, 1.0 - tl * tl)), sv = sqrt(max(0.0, 1.0 - tv * tv)), nl = dot(N, L.direction);
        float body = clamp(nl * 0.6 + 0.4, 0.0, 1.0); float dif = sl * body * gRoot;
        float th = tl + tv, sh = (fract(vInfo.y * 13.0) - 0.5) * 0.05;       // cone around the strand: white glint, then the tinted one from inside
        float a1 = (th - 0.07 + sh) / 0.13, a2 = (th + 0.11 + sh) / 0.24, g1 = exp(-a1 * a1), g2 = exp(-a2 * a2), back = pow(clamp(dot(-L.direction, Vw), 0.0, 1.0), 6.0);
        vec3 c = max(M.diffuseColor, 0.0);
        R.directDiffuse += L.color * c * dif * 0.30;
        R.directSpecular += L.color * (vec3(0.011) * g1 + pow(c, vec3(0.8)) * 0.30 * g2) * sv * body * gRoot + L.color * pow(c, vec3(0.75)) * 0.34 * back * sl * (0.2 + 0.8 * vInfo.x) * clamp(nl + 0.75, 0.0, 1.0);
      }
      #undef RE_Direct
      #define RE_Direct RE_Hair`)
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= gRoot; reflectedLight.indirectSpecular *= gRoot * 0.10;');
  };
  m.customProgramCacheKey = () => 'hair' + !!brow;
  return m;
}

export class Hair {
  constructor(buf, base, head, cfg) {
    this.meshes = []; this.u = []; this.tail = null; this.cfg = cfg;
    this.uHead = { value: new THREE.Matrix4() }; this.uTail = { value: Array.from({ length: NODES }, () => new THREE.Matrix4()) };
    if (head.tail) { // a chain that swings, starting where the hair is tied
      const rest = head.tail.map((p) => V(...p)); this.tail = { rest, p: rest.map(() => V()), v: rest.map(() => V()), fresh: true, stiff: cfg.style === 'puff' ? 260 : 26 };
    }
    for (const h of head.hair) {
      const q = read(buf, base, h.data), n = h.count * h.points, W = 2048, H = Math.ceil(n / W), px = new Float32Array(W * H * 4), onTail = h.on === 'tail', p = V();
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < 3; k++) px[i * 4 + k] = q[i * 3 + k] / 65535;
        if (onTail) { // how far along the tail this point sits
          p.set(...[0, 1, 2].map((k) => h.lo[k] + h.size[k] * px[i * 4 + k])); let best = 1e9, t = 0; const R = this.tail.rest;
          for (let s = 0; s < NODES - 1; s++) { const d = R[s + 1].clone().sub(R[s]), a = Math.min(1, Math.max(0, p.clone().sub(R[s]).dot(d) / d.lengthSq())), e = R[s].clone().addScaledVector(d, a).distanceToSquared(p); if (e < best) { best = e; t = (s + a) / (NODES - 1); } }
          px[i * 4 + 3] = t;
        }
      }
      const tex = new THREE.DataTexture(px, W, H, THREE.RGBAFormat, THREE.FloatType); tex.needsUpdate = true;
      const make = (count, wide, brow) => {
        const g = new THREE.InstancedBufferGeometry(), a = [], I = []; for (let i = 0; i < h.points; i++) { a.push(i, -1, i, 1); if (i) I.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2); }
        g.setAttribute('strand', new THREE.Float32BufferAttribute(a, 2)); g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(a.length / 2 * 3), 3)); g.setIndex(I); g.instanceCount = count;
        const u = { tPts: { value: tex }, uLo: { value: V(...h.lo) }, uSize: { value: V(...h.size) }, uHead: this.uHead, uTail: this.uTail, uDim: { value: new THREE.Vector4(W, h.points, h.width * wide, onTail ? 1 : 0) }, uPx: { value: new THREE.Vector2(0, 0.9) } };
        return { g, u };
      };
      const brow = h.on === 'brow', { g, u } = make(h.count, 1, brow), mesh = new THREE.Mesh(g, material(cfg, u, brow)), s = new THREE.Vector2();
      mesh.onBeforeRender = (r, sc, cam) => { // fewer, slightly wider strands when the athlete is small in the picture
        const rt = r.getRenderTarget(), hh = rt ? rt.height : r.getDrawingBufferSize(s).y, px1 = 2 / (cam.projectionMatrix.elements[5] * hh); u.uPx.value.x = px1;
        const e = this.uHead.value.elements, d = Math.hypot(e[12] - cam.position.x, e[13] - cam.position.y, e[14] - cam.position.z), f = brow ? 1 : Math.min(1, Math.max(0.16, h.width * 2.6 / (d * px1)));
        g.instanceCount = Math.floor(h.count * f); u.uDim.value.z = h.width / Math.sqrt(f); mesh.material.uniformsNeedUpdate = true;
      };
      mesh.name = brow ? 'browstrands' : 'strands'; mesh.receiveShadow = true; this.add(mesh);
      if (!brow) { // a thinned, wider copy only the lights see
        const s2 = make(Math.floor(h.count / 7), 5.5), dep = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
        dep.onBeforeCompile = (sh) => { Object.assign(sh.uniforms, s2.u); sh.vertexShader = VERT + sh.vertexShader.replace('#include <begin_vertex>', MAIN + '\nvec3 transformed = wp;').replace('#include <project_vertex>', 'vec4 mvPosition = vp; gl_Position = projectionMatrix * mvPosition;'); };
        dep.customProgramCacheKey = () => 'hairdepth';
        const c = new THREE.Mesh(s2.g, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })); c.customDepthMaterial = dep; c.castShadow = true; c.name = 'haircast'; c.onBeforeRender = () => {}; this.add(c, true);
      }
    }
  }
  add(m) { m.frustumCulled = false; m.userData.noAO = true; m.matrixAutoUpdate = m.matrixWorldAutoUpdate = false; m.matrixWorld.identity(); this.meshes.push(m); }
  reset() { if (this.tail) this.tail.fresh = true; }
  step(dt, headBone, wind) {
    const H = this.uHead.value.copy(headBone.matrixWorld), T = this.tail; if (!T) return;
    const goal = T.rest.map((r) => r.clone().applyMatrix4(H)), hold = T.fresh ? 0 : 1; if (T.fresh) { T.p.forEach((p, i) => p.copy(goal[i])); T.v.forEach((v) => v.set(0, 0, 0)); T.fresh = false; }
    const n = Math.max(1, Math.min(12, Math.ceil(dt * 240))), h = dt / n, was = T.was ?? goal.map((g) => g.clone()); void hold;
    const back = V(0, 0, 0).setFromMatrixPosition(H);
    for (let s = 0; s < n && dt > 0; s++) {
      const u = (s + 1) / n;
      for (let i = 2; i < NODES; i++) {
        const g = was[i].clone().lerp(goal[i], u), p = T.p[i], v = T.v[i], k = T.stiff * (1 + 2.5 * (NODES - 1 - i) / NODES);
        v.addScaledVector(g.sub(p), k * h).multiplyScalar(Math.exp(-(T.stiff > 100 ? 14 : 2.6) * h)); v.y -= (T.stiff > 100 ? 0 : 5.5) * h; v.x += (wind.x - v.x) * 0.5 * h; v.z += (wind.z - v.z) * 0.5 * h;
        const o = p.clone(); p.addScaledVector(v, h); T.o ??= []; T.o[i] = o;
      }
      for (const i of [0, 1]) T.p[i].copy(was[i]).lerp(goal[i], u);
      for (let it = 0; it < 3; it++) for (let i = 2; i < NODES; i++) { // keep its length, stay off the neck
        const a = T.p[i - 1], b = T.p[i], L = T.rest[i].distanceTo(T.rest[i - 1]), d = b.clone().sub(a); b.copy(a).addScaledVector(d, L / Math.max(d.length(), 1e-6));
        const c = V(back.x, b.y, back.z), r = b.clone().sub(c), min = b.y > back.y ? 0.095 : 0.10; if (r.length() < min) b.copy(c).addScaledVector(r.normalize(), min);
      }
      for (let i = 2; i < NODES; i++) T.v[i].copy(T.p[i]).sub(T.o[i]).multiplyScalar(1 / h).clampLength(0, 14);
    }
    T.was = goal; const M = this.uTail.value, q0 = new THREE.Quaternion().setFromRotationMatrix(H), a = V(), b = V();
    for (let i = 0; i < NODES; i++) {
      const j = Math.min(i, NODES - 2); a.copy(T.rest[j + 1]).sub(T.rest[j]).normalize().applyQuaternion(q0); b.copy(T.p[j + 1]).sub(T.p[j]).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(a, b).multiply(q0); M[i].makeRotationFromQuaternion(q); const o = T.rest[i].clone().applyQuaternion(q); M[i].setPosition(T.p[i].x - o.x, T.p[i].y - o.y, T.p[i].z - o.z);
    }
  }
}
