// Film chain: ambient occlusion, bloom, then exposure + filmic curve + grade in one pass.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { safe } from './device.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// One invalid pixel would be smeared over the whole picture by the glow, so every filter reads through this.
const CLEAN = 'vec3 clean(vec3 c) { return mix(min(c, vec3(600.0)), vec3(0.0), equal(floatBitsToUint(c) & uvec3(0x7f800000u), uvec3(0x7f800000u))); }\n';

const GRADE = {
  uniforms: { tDiffuse: { value: null }, uExp: { value: 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uT: { value: 0 }, uVig: { value: 0.26 }, uFade: { value: 0 }, uSat: { value: 1.0 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: CLEAN + `uniform sampler2D tDiffuse; uniform float uExp, uT, uVig, uFade, uSat; uniform vec3 uTint; varying vec2 vUv;
    vec3 aces(vec3 v) { v = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * v; vec3 a = v * (v + 0.0245786) - 0.000090537, b = v * (0.983729 * v + 0.4329510) + 0.238081; return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * (a / b), 0.0, 1.0); }
    void main() {
      vec2 d = vUv - 0.5; float r2 = dot(d, d);
      vec3 c; c.g = texture2D(tDiffuse, vUv).g; c.r = texture2D(tDiffuse, vUv - d * r2 * 0.0035).r; c.b = texture2D(tDiffuse, vUv + d * r2 * 0.0035).b;
      c = clean(c) * uExp * 1.25 * uTint; c *= 1.0 - uVig * smoothstep(0.12, 0.62, r2);
      c = pow(aces(c), vec3(0.93)); float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = mix(vec3(l), c, uSat);
      c = mix(12.92 * c, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
      c += (fract(sin(dot(gl_FragCoord.xy + fract(uT) * 61.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.018;
      gl_FragColor = vec4(c * (1.0 - uFade), 1.0);
    }`,
};

// Lens blur for close shots: circle of confusion from depth, a round gather at half size, then a blend back over the sharp picture.
const VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
class Lens extends Pass {
  constructor(camera) {
    super(); this.camera = camera; this.enabled = false; const T = { type: THREE.HalfFloatType, depthBuffer: false }; this.coc = new THREE.WebGLRenderTarget(1, 1, { ...T, format: THREE.RedFormat }); this.a = new THREE.WebGLRenderTarget(1, 1, T); this.b = new THREE.WebGLRenderTarget(1, 1, T); this.depth = null; this.focus = 5; this.power = 1;
    const mk = (uniforms, fragmentShader) => new FullScreenQuad(new THREE.ShaderMaterial({ uniforms, vertexShader: VS, fragmentShader, depthTest: false, depthWrite: false }));
    this.q0 = mk({ tD: { value: null }, uN: { value: 0.1 }, uF: { value: 900 }, uFocus: { value: 5 }, uK: { value: 1 } }, 'uniform sampler2D tD; uniform float uN, uF, uFocus, uK; varying vec2 vUv; void main() { float d = texture2D(tD, vUv).x, z = uN * uF / (uF - d * (uF - uN)); gl_FragColor = vec4(clamp((z - uFocus) / z * uK, -1.0, 1.0) * smoothstep(0.35, 0.9, abs(z - uFocus)), 0.0, 0.0, 1.0); }');
    this.q1 = mk({ tC: { value: null }, tR: { value: this.coc.texture }, uPx: { value: new THREE.Vector2() }, uMax: { value: 10 } }, CLEAN + `uniform sampler2D tC, tR; uniform vec2 uPx; uniform float uMax; varying vec2 vUv;
      void main() { float c0 = texture2D(tR, vUv).x, w = 1.0, near = max(-c0, 0.0); vec3 s = min(clean(texture2D(tC, vUv).rgb), vec3(24.0));
        for (int i = 1; i < 56; i++) { float r = sqrt((float(i) + 0.5) / 56.0), a = float(i) * 2.39996; vec2 u = vUv + vec2(cos(a), sin(a)) * r * uMax * uPx; float c = texture2D(tR, u).x, k = c > 0.0 ? min(c, max(c0, 0.0) + 0.02) : -c; float m = smoothstep(r - 0.12, r + 0.02, k); s += min(clean(texture2D(tC, u).rgb), vec3(24.0)) * m; w += m; near = max(near, c < 0.0 ? -c * step(r, -c) : 0.0); }
        gl_FragColor = vec4(s / w, near); }`);
    this.q2 = mk({ tC: { value: null }, uPx: { value: new THREE.Vector2() } }, 'uniform sampler2D tC; uniform vec2 uPx; varying vec2 vUv; void main() { vec4 s = vec4(0.0); for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) s += texture2D(tC, vUv + vec2(x, y) * uPx) * (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0); gl_FragColor = s / 16.0; }');
    this.q3 = mk({ tC: { value: null }, tB: { value: this.b.texture }, tR: { value: this.coc.texture } }, 'uniform sampler2D tC, tB, tR; varying vec2 vUv; void main() { vec4 b = texture2D(tB, vUv); float c = texture2D(tR, vUv).x; gl_FragColor = vec4(mix(texture2D(tC, vUv).rgb, b.rgb, max(smoothstep(0.06, 0.22, abs(c)), smoothstep(0.1, 0.4, b.a))), 1.0); }');
  }
  setSize(w, h) { this.coc.setSize(w, h); this.a.setSize(w >> 1, h >> 1); this.b.setSize(w >> 1, h >> 1); this.q1.material.uniforms.uPx.value.set(1 / w, 1 / h); this.q1.material.uniforms.uMax.value = h * 0.013; this.q2.material.uniforms.uPx.value.set(2 / w, 2 / h); }
  render(r, write, read) {
    const go = (q, t) => { r.setRenderTarget(t); q.render(r); }, u = this.q0.material.uniforms; u.tD.value = this.depth; u.uN.value = this.camera.near; u.uF.value = this.camera.far; u.uFocus.value = this.focus; u.uK.value = this.power;
    go(this.q0, this.coc); this.q1.material.uniforms.tC.value = read.texture; go(this.q1, this.a); this.q2.material.uniforms.tC.value = this.a.texture; go(this.q2, this.b); this.q3.material.uniforms.tC.value = read.texture; go(this.q3, this.renderToScreen ? null : write);
  }
}

export class Post {
  constructor(renderer, scene, camera, hi) {
    const s = renderer.getSize(new THREE.Vector2());
    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: hi ? 4 : safe ? 0 : 2, depthTexture: hi ? new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) : null }));
    const base = new RenderPass(scene, camera), draw = base.render.bind(base); this.composer.addPass(base); this.lens = hi ? new Lens(camera) : null; if (hi) base.render = (r, w, read, ...x) => { this.lens.depth = read.depthTexture; draw(r, w, read, ...x); };
    this.ao = { enabled: false }; if (hi) {
    this.ao = new GTAOPass(scene, camera, 4, 4); this.ao.blendIntensity = 0.9;
    this.ao.updateGtaoMaterial({ radius: 0.42, distanceExponent: 1.3, thickness: 1.2, scale: 1.25, samples: 10, screenSpaceRadius: false });
    this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 10 });
    const ov = this.ao._overrideVisibility.bind(this.ao), cache = this.ao._visibilityCache; // cards, decals and particles have no real surface
    this.ao._overrideVisibility = () => { ov(); scene.traverse((o) => { if (o.isMesh && o.visible && (o.material.isShaderMaterial || o.material.transparent || o.material.colorWrite === false || o.userData.noAO)) { o.visible = false; cache.push(o); } }); };
    this.composer.addPass(this.ao); }
    if (this.lens) this.composer.addPass(this.lens);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(s.x, s.y), 0.16, 0.62, 1.05); this.composer.addPass(this.bloom);
    const hp = this.bloom.materialHighPassFilter; hp.fragmentShader = CLEAN + hp.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );', 'vec4 texel = texture2D( tDiffuse, vUv ); texel.rgb = clean( texel.rgb );');
    this.grade = new ShaderPass(GRADE); this.composer.addPass(this.grade); this.u = this.grade.uniforms;
  }
  focus(d, power) { if (this.lens) { this.lens.enabled = power > 0; this.lens.focus = d; this.lens.power = power; } }
  look(v) { this.u.uSat.value = v.sat ?? 1; this.u.uExp.value = v.exposure; this.u.uTint.value.set(...v.tint); this.bloom.strength = v.bloom; this.bloom.threshold = v.night ? 0.95 : 1.5; }
  size(w, h, pr) { this.composer.setPixelRatio(pr); this.composer.setSize(w, h); }
  render(t) { this.u.uT.value = t; this.composer.render(); }
}
