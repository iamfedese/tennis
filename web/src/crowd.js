// Spectators: photographed people, lit by the light that was baked into the seat they sit in.
import * as THREE from 'three';

const VERT = `
  attribute vec4 iA, iB; attribute vec3 iC, iD; // place + facing; who, seed, in the sun?, -; light around them; garment colour
  uniform float uTime, uCheer; varying vec2 vUv; varying vec3 vAmb, vTint, vX, vZ, vF; varying float vSun, vDye;
  float h1(float n) { return fract(sin(n * 91.345) * 47453.5453); }
  void main() {
    vec3 base = iA.xyz, to = cameraPosition - base; vec2 d = normalize(to.xz); vec3 right = vec3(d.y, 0.0, -d.x), fwd = vec3(sin(iA.w), 0.0, cos(iA.w));
    float seed = iB.y, turn = degrees(acos(clamp(dot(fwd.xz, d), -1.0, 1.0))), flip = dot(fwd, right) > 0.0 ? -1.0 : 1.0, view = turn < 16.0 ? 0.0 : turn < 47.0 ? 1.0 : turn < 76.0 ? 2.0 : 3.0;
    float calm = h1(floor(uTime / (9.0 + seed * 14.0) + seed * 40.0) + seed), pose = calm < 0.62 ? 0.0 : 1.0, wild = 0.0, hop = 0.0;
    if (h1(seed * 7.0 + 1.0) < uCheer * 1.25 - 0.12) {
      float f = uTime * (3.6 + seed * 1.5) + seed * 30.0; pose = fract(f) < 0.5 ? 2.0 : 3.0;
      if (h1(seed * 13.0 + 2.0) < (uCheer - 0.55) * 1.3) { pose = 4.0; hop = abs(sin(uTime * (3.2 + seed * 2.0) + seed * 20.0)) * 0.10; }
    }
    vUv = (vec2(iB.x * 4.0 + view - 32.0 * floor(iB.x / 8.0), floor(iB.x / 8.0) * 5.0 + pose) + clamp(vec2(position.x * flip + 0.5, 1.0 - position.y), vec2(0.012, pose > 3.5 ? 0.045 : 0.085), vec2(0.988))) / vec2(32.0, 20.0);
    float sway = sin(uTime * (0.35 + seed * 0.4) + seed * 60.0) * 0.012 * position.y;
    vec3 p = base + right * (position.x * 1.28 * iB.w + sway) + vec3(0.0, min(position.y, pose > 3.5 ? 0.955 : 0.915) * 1.76 * iB.w - 0.035 + hop, 0.0) + normalize(to) * 0.12;
    vX = right * flip; vZ = vec3(d.x, 0.0, d.y); vF = fwd; vAmb = iC; vTint = iD; vSun = iB.z; vDye = h1(seed * 17.0 + 3.0) < 0.72 ? 1.0 : 0.0;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`;
const FRAG = `
  uniform sampler2D tC, tN, tS; uniform vec3 uSunDir, uSunCol; uniform float uNight; varying vec2 vUv; varying vec3 vAmb, vTint, vX, vZ, vF; varying float vSun, vDye;
  void main() {
    vec4 c = texture2D(tC, vUv); if (c.a < 0.35) discard; vec3 q = texture2D(tN, vUv).xyz * 2.0 - 1.0, s = texture2D(tS, vUv).rgb;
    vec3 n = normalize(vX * q.x + vec3(0.0, 1.0, 0.0) * q.y + vZ * q.z), k = c.rgb;
    k = mix(k, vTint * s.g * 1.9, smoothstep(0.04, 0.11, s.g) * vDye);
    float nl = max(dot(n, uSunDir), 0.0), up = 0.62 + 0.38 * n.y, court = mix(0.8, 0.55 + 0.75 * max(dot(n, normalize(vF * 0.8 + vec3(0.0, 0.75, 0.0))), 0.0), uNight);
    vec3 l = vAmb * s.r * up * court * 1.25 + uSunCol * vSun * (nl + 0.12 * s.b * smoothstep(-0.4, 0.3, dot(n, uSunDir))) * smoothstep(0.15, 0.75, s.r);
    gl_FragColor = vec4(k * l, smoothstep(0.35, 0.65, c.a));
  }`;

export function makePeople(tex, list, U) {
  const g = new THREE.InstancedBufferGeometry(), n = list.length, A = new Float32Array(n * 4), B = new Float32Array(n * 4), C = new Float32Array(n * 3), D = new Float32Array(n * 3);
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  list.forEach((p, i) => { A.set([p.x, p.y, p.z, p.yaw], i * 4); B.set([p.who, p.seed, p.sun, p.h], i * 4); C.set(p.amb, i * 3); D.set([p.tint.r, p.tint.g, p.tint.b], i * 3); });
  for (const [k, a, s] of [['iA', A, 4], ['iB', B, 4], ['iC', C, 3], ['iD', D, 3]]) g.setAttribute(k, new THREE.InstancedBufferAttribute(a, s)); g.instanceCount = n;
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: { tC: { value: tex.c }, tN: { value: tex.n }, tS: { value: tex.s }, ...U }, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, alphaToCoverage: true })); m.frustumCulled = false; return m;
}
