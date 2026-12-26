// Spectators and court staff. The athletes are posed in seats and photographed into an atlas from
// five angles; thousands of instanced cards then pick the right angle, pose and shirt colour on the GPU.
import * as THREE from 'three';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const YAWS = [-80, -40, 0, 40, 80];

function poser(ch) { // aim limbs by world direction; every bone rests at identity rotation
  const { bones } = ch, W = {}, at = {};
  for (const b of Object.values(bones)) b.quaternion.identity();
  ch.root.updateMatrixWorld(true);
  for (const [n, b] of Object.entries(bones)) { at[n] = b.getWorldPosition(V()); W[n] = new THREE.Quaternion(); b.quaternion.identity(); }
  const aim = (n, child, d) => W[n].setFromUnitVectors(at[child].clone().sub(at[n]).normalize(), V(...d).normalize());
  const write = () => { for (const [n, b] of Object.entries(bones)) { const p = b.parent.isBone ? W[b.parent.name] : null; if (!/Hand.*\d/.test(n)) b.quaternion.copy(p ? p.clone().invert().multiply(W[n]) : W[n]); } };
  return { W, aim, write };
}

function pose(ch, kind) {
  const p = poser(ch), { W, aim } = p, sit = kind !== 'stand' && kind !== 'crouch';
  const lean = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), kind === 'sit' ? 0.16 : kind === 'crouch' ? 0.5 : 0.04);
  for (const n of ['Spine', 'Spine1', 'Spine2', 'LeftShoulder', 'RightShoulder', 'Neck']) W[n].copy(lean);
  for (const [s, x] of [['Left', 1], ['Right', -1]]) {
    const th = sit ? [0.16 * x, -0.08, 1] : kind === 'crouch' ? [0.3 * x, -0.25, 1] : [0.12 * x, -1, 0];
    aim(s + 'UpLeg', s + 'Leg', th); aim(s + 'Leg', s + 'Foot', sit ? [0, -1, 0.05] : kind === 'crouch' ? [0, -0.8, -0.65] : [0.02 * x, -1, -0.02]);
    const A = { sit: [[0.22 * x, -1, 0.28], [-0.3 * x, -0.25, 1]], clapA: [[0.35 * x, -0.9, 0.5], [-0.55 * x, 0.45, 0.8]], clapB: [[0.55 * x, -0.8, 0.5], [-0.05 * x, 0.55, 0.8]],
      cheer: [[0.55 * x, 0.75, 0.25], [0.05 * x, 1, 0.15]], stand: [[0.16 * x, -1, -0.12], [-0.02 * x, -1, 0.1]], crouch: [[0.2 * x, -1, 0.55], [-0.25 * x, -0.5, 0.8]] }[kind];
    aim(s + 'Arm', s + 'ForeArm', A[0]); aim(s + 'ForeArm', s + 'Hand', A[1]); W[s + 'Hand'].copy(W[s + 'ForeArm']);
    W[s + 'Foot'].identity();
  }
  p.write();
}

// cells: rows = character x pose, columns = view angle. Two images: colour, and a mask (R shirt, G hair, B shorts).
function photograph(renderer, chars, poses, cw, chh, top, bottom, width) {
  const rows = chars.length * poses.length, cols = YAWS.length;
  const opt = { type: THREE.UnsignedByteType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 4 };
  const col = new THREE.WebGLRenderTarget(cols * cw, rows * chh, opt), mask = new THREE.WebGLRenderTarget(cols * cw, rows * chh, opt);
  const sc = new THREE.Scene(), cam = new THREE.OrthographicCamera(-width / 2, width / 2, top, bottom, 0.1, 20);
  cam.position.set(0, 0, 6);
  sc.add(new THREE.HemisphereLight('#ffffff', '#9a8f88', 2.1)); const d = new THREE.DirectionalLight('#ffffff', 1.4); d.position.set(0.4, 2, 2); sc.add(d);
  const flat = (c, src) => new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(...c), side: THREE.DoubleSide, map: src ?? null, alphaTest: src ? 0.42 : 0 });
  const old = { t: renderer.getRenderTarget(), c: renderer.getClearColor(new THREE.Color()).clone(), a: renderer.getClearAlpha(), ac: renderer.autoClear };
  renderer.setClearColor(0, 0); renderer.autoClear = false;
  for (const rt of [col, mask]) { renderer.setRenderTarget(rt); renderer.clear(); }
  chars.forEach((ch, i) => {
    const holder = new THREE.Group(); const parent = ch.root.parent; const op = ch.root.position.clone(), or = ch.root.rotation.y;
    ch.root.position.set(0, 0, 0); ch.root.rotation.y = 0; holder.add(ch.root); sc.add(holder);
    const hip = ch.bones.Hips.position.clone();
    const mats = new Map(); ch.root.traverse((o) => o.isMesh && mats.set(o, o.material));
    const maps = new Map(); for (const n of ['shirt', 'bottom']) { maps.set(n, ch.mats[n].map); }
    poses.forEach((ps, j) => {
      holder.rotation.y = 0;
      pose(ch, ps);
      ch.bones.Hips.position.copy(hip); if (ps === 'crouch') ch.bones.Hips.position.y = 0.52; else if (ps !== 'stand') ch.bones.Hips.position.y = 0.56;
      YAWS.forEach((y, k) => {
        holder.rotation.y = -y * Math.PI / 180;
        for (const [rt, m] of [[col, 0], [mask, 1]]) {
          for (const [o, mm] of mats) {
            if (m) o.material = o.name === 'shirt' ? flat([1, 0, 0]) : /hair|wisps/.test(o.name) ? flat([0, 1, 0], ch.mats.hair.map) : /bottom|under/.test(o.name) ? flat([0, 0, 1]) : flat([0, 0, 0]);
            else o.material = mm;
          }
          if (!m) for (const n of ['shirt', 'bottom']) { ch.mats[n].map = null; ch.mats[n].needsUpdate = true; }
          rt.viewport.set(k * cw, (i * poses.length + j) * chh, cw, chh); rt.scissor.copy(rt.viewport); rt.scissorTest = true;
          renderer.setRenderTarget(rt); renderer.render(sc, cam);
        }
      });
    });
    for (const [o, m] of mats) o.material = m;
    for (const n of ['shirt', 'bottom']) { ch.mats[n].map = maps.get(n); ch.mats[n].needsUpdate = true; }
    for (const b of Object.values(ch.bones)) b.quaternion.identity();
    ch.bones.Hips.position.copy(hip); ch.root.position.copy(op); ch.root.rotation.y = or;
    sc.remove(holder); parent?.add(ch.root); if (!parent) holder.remove(ch.root);
  });
  for (const rt of [col, mask]) { rt.scissorTest = false; rt.viewport.set(0, 0, rt.width, rt.height); }
  renderer.setRenderTarget(old.t); renderer.setClearColor(old.c, old.a); renderer.autoClear = old.ac;
  return { col, mask, rows, cols, poses: poses.length, width, top, bottom };
}

export function makeAtlases(renderer, chars, hi) {
  const k = hi ? 1 : 0.6;
  return {
    crowd: photograph(renderer, chars, ['sit', 'clapA', 'clapB', 'cheer'], Math.round(128 * k), Math.round(192 * k), 1.95, -0.05, 1.333),
    staff: photograph(renderer, chars, ['sit', 'stand', 'crouch', 'clapA'], Math.round(224 * k), Math.round(336 * k), 1.95, -0.05, 1.333),
  };
}

// people: [{x,y,z,yaw,who,seed,shirt:Color,hair:Color,legs:Color,pose}]
export function makePeople(atlas, people, U) {
  const g = new THREE.InstancedBufferGeometry();
  const w = atlas.width / 2;
  g.setAttribute('position', new THREE.Float32BufferAttribute([-w, atlas.bottom, 0, w, atlas.bottom, 0, w, atlas.top, 0, -w, atlas.top, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const n = people.length, A = new Float32Array(n * 4), B = new Float32Array(n * 4), C = new Float32Array(n * 3), D = new Float32Array(n * 3), E = new Float32Array(n * 3);
  people.forEach((p, i) => { A.set([p.x, p.y, p.z, p.yaw], i * 4); B.set([p.who, p.seed, p.pose ?? -1, p.h ?? 1], i * 4); C.set(p.shirt.toArray(), i * 3); D.set(p.hair.toArray(), i * 3); E.set(p.legs.toArray(), i * 3); });
  g.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4)); g.setAttribute('iB', new THREE.InstancedBufferAttribute(B, 4));
  g.setAttribute('iC', new THREE.InstancedBufferAttribute(C, 3)); g.setAttribute('iD', new THREE.InstancedBufferAttribute(D, 3)); g.setAttribute('iE', new THREE.InstancedBufferAttribute(E, 3));
  g.instanceCount = n;
  const m = new THREE.ShaderMaterial({
    uniforms: { ...U, tC: { value: atlas.col.texture }, tM: { value: atlas.mask.texture }, uG: { value: new THREE.Vector3(atlas.cols, atlas.rows, atlas.poses) } },
    alphaToCoverage: true,
    vertexShader: `attribute vec4 iA, iB; attribute vec3 iC, iD, iE; uniform float uTime, uCheer; uniform vec3 uG, uSunDir, uSunCol, uAmb;
      varying vec2 vUv, vCell; varying vec3 vC, vD, vE, vL;
      void main() {
        vec3 base = iA.xyz; vec3 to = cameraPosition - base;
        float a = atan(to.x, to.z) - iA.w; a = atan(sin(a), cos(a));
        float col = clamp(floor(a / 0.698 + 2.5), 0.0, uG.x - 1.0);
        float seed = iB.y, ph = uTime * (2.6 + seed * 1.6) + seed * 40.0, pose = 0.0, hop = 0.0;
        if (iB.z >= 0.0) pose = iB.z;
        else {
          float act = uCheer * 1.25 - fract(seed * 7.13);
          if (act > 0.0) { pose = fract(ph) < 0.5 ? 1.0 : 2.0; if (uCheer > 0.72 && fract(seed * 3.7) < uCheer - 0.55) { pose = 3.0; hop = abs(sin(ph * 3.14)) * 0.10; } }
        }
        vCell = vec2(col, iB.x * uG.z + pose);
        vUv = uv;
        vec2 dir = normalize(to.xz); vec3 right = vec3(dir.y, 0.0, -dir.x);
        vec3 p = base + right * position.x * iB.w + vec3(0.0, position.y * iB.w + hop, 0.0);
        p += right * sin(uTime * (0.5 + seed) + seed * 50.0) * 0.018 * max(position.y, 0.0);
        vec3 f = vec3(sin(iA.w), 0.35, cos(iA.w));
        float sun = clamp(dot(normalize(f + right * position.x * 1.2), uSunDir) * 0.65 + 0.35, 0.0, 1.0);
        vL = uSunCol * sun + uAmb * mix(0.45, 1.0, smoothstep(0.2, 1.1, position.y));
        vC = iC; vD = iD; vE = iE;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `uniform sampler2D tC, tM; uniform vec3 uG; varying vec2 vUv, vCell; varying vec3 vC, vD, vE, vL;
      void main() {
        vec2 u = (vCell + clamp(vUv, 0.01, 0.99)) / uG.xy;
        vec4 c = texture2D(tC, u); float a = c.a; if (a < 0.3) discard;
        vec3 k = c.rgb / a, m = texture2D(tM, u).rgb / a; float l = dot(k, vec3(0.3, 0.6, 0.1));
        k = mix(k, l * vC * 1.15, clamp(m.r, 0.0, 1.0)); k = mix(k, l * vE * 1.15, clamp(m.b, 0.0, 1.0)); k = mix(k, (l * 1.6 + 0.1) * vD, clamp(m.g, 0.0, 1.0));
        gl_FragColor = vec4(k * vL, smoothstep(0.3, 0.7, a));
      }`,
  });
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false;
  return mesh;
}
