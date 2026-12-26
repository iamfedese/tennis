// Film chain: ambient occlusion, bloom, then exposure + filmic curve + grade in one pass.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const GRADE = {
  uniforms: { tDiffuse: { value: null }, uExp: { value: 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uT: { value: 0 }, uVig: { value: 0.26 }, uFade: { value: 0 }, uSat: { value: 1.0 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uExp, uT, uVig, uFade, uSat; uniform vec3 uTint; varying vec2 vUv;
    vec3 aces(vec3 v) { v = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * v; vec3 a = v * (v + 0.0245786) - 0.000090537, b = v * (0.983729 * v + 0.4329510) + 0.238081; return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * (a / b), 0.0, 1.0); }
    void main() {
      vec2 d = vUv - 0.5; float r2 = dot(d, d);
      vec3 c; c.g = texture2D(tDiffuse, vUv).g; c.r = texture2D(tDiffuse, vUv - d * r2 * 0.0035).r; c.b = texture2D(tDiffuse, vUv + d * r2 * 0.0035).b;
      c *= uExp * 1.25 * uTint; c *= 1.0 - uVig * smoothstep(0.12, 0.62, r2);
      c = aces(c); float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = mix(vec3(l), c, uSat);
      c = mix(12.92 * c, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
      c += (fract(sin(dot(gl_FragCoord.xy + fract(uT) * 61.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.018;
      gl_FragColor = vec4(c * (1.0 - uFade), 1.0);
    }`,
};

export class Post {
  constructor(renderer, scene, camera, hi) {
    const s = renderer.getSize(new THREE.Vector2());
    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: hi ? 4 : 2 }));
    this.composer.addPass(new RenderPass(scene, camera));
    this.ao = new GTAOPass(scene, camera, 4, 4); this.ao.blendIntensity = 0.9;
    this.ao.updateGtaoMaterial({ radius: 0.42, distanceExponent: 1.3, thickness: 1.2, scale: 1.25, samples: 10, screenSpaceRadius: false });
    this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 10 });
    const ov = this.ao._overrideVisibility.bind(this.ao), cache = this.ao._visibilityCache; // cards, decals and particles have no real surface
    this.ao._overrideVisibility = () => { ov(); scene.traverse((o) => { if (o.isMesh && o.visible && (o.material.isShaderMaterial || o.material.transparent || o.material.colorWrite === false || o.userData.noAO)) { o.visible = false; cache.push(o); } }); };
    this.ao.enabled = hi; this.composer.addPass(this.ao);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(s.x, s.y), 0.16, 0.62, 1.05); this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GRADE); this.composer.addPass(this.grade); this.u = this.grade.uniforms;
  }
  look(v) { this.u.uExp.value = v.exposure; this.u.uTint.value.set(...v.tint); this.bloom.strength = v.bloom; this.bloom.threshold = v.night ? 0.95 : 1.5; }
  size(w, h, pr) { this.composer.setPixelRatio(pr); this.composer.setSize(w, h); }
  render(t) { this.u.uT.value = t; this.composer.render(); }
}
