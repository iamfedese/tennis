// Live clothing: hands the skeleton to the C++ cloth solver every frame and draws what comes back.
import * as THREE from 'three';

let C = null, mem = null, job = null;
export function loadCloth(url = 'assets/cloth.wasm') { return job ??= start(url); } // one solver for everybody, however many load at once
async function start(url) {
  const w = await WebAssembly.instantiate(await (await fetch(url)).arrayBuffer(), new Proxy({}, { get: () => new Proxy({}, { get: () => () => 0 }) }));
  C = w.instance.exports; C._initialize?.(); mem = C.memory;
}
const TYPE = { u1: Uint8Array, i4: Int32Array, f4: Float32Array, u2: Uint16Array };
export function read(buf, base, [t, off, n, lo, k]) { // see tools/squeeze.py
  if (k === undefined) return new TYPE[t](buf, base + off, n);
  const q = new Uint16Array(buf, base + off, n), a = new TYPE[t](n); for (let i = 0; i < n; i++) a[i] = lo + q[i] * k; return a;
}
export async function load(url) { // a file that may be gzipped
  const r = await fetch(url); if (!r.ok) throw new Error(`could not load ${url} (${r.status})`); const b = await r.arrayBuffer(), h = new Uint8Array(b, 0, 2);
  return h[0] === 0x1f && h[1] === 0x8b ? new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : b;
}
export async function unpack(url) {
  const b = await load(url), n = new DataView(b).getUint32(0, true); return { buf: b, base: 4 + n, head: JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))) };
}
function put(a) { const p = C.cl_alloc(a.byteLength); new Uint8Array(mem.buffer, p, a.byteLength).set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); return p; }
const m = new THREE.Matrix4();

export class Garments {
  constructor(buf, base, head, skeleton, mats) {
    this.skeleton = skeleton; this.list = []; this.meshes = [];
    for (const [name, h] of Object.entries(head)) {
      const a = (k) => read(buf, base, h[k]), n = h.roam[2], ne = h.edges[2] / 2, nt = h.tri[2] / 3, nr = h.stStart[2] - 1, nx = h.src[2];
      const id = C.cl_add(n, put(a('rest')), put(a('skinP')), put(a('skinN')), put(a('joint')), put(a('weight')), put(a('sjoint')), put(a('sweight')), put(a('roam')), put(a('gap')),
        ne, put(a('edges')), put(a('edgeData')), nt, put(a('tri')), nr, put(a('stStart')), put(a('stIndex')), put(a('stWeight')), nx, put(a('src')));
      if (h.bodyP) C.cl_body(id, h.bodyP[2] / 3, put(a('bodyP')), put(a('bodyN')), put(a('bodyJ')), put(a('bodyW')));
      const g = new THREE.BufferGeometry();
      for (const k of ['position', 'normal', 'old']) { if (k === 'old') continue; const b = new THREE.BufferAttribute(new Float32Array(nx * 3), 3); b.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, b); }
      g.setAttribute('uv', new THREE.BufferAttribute(a('uv').slice(), 2)); g.setAttribute('shade', new THREE.BufferAttribute(a('shade').slice(), 2)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(a('index')), 1));
      const mesh = new THREE.Mesh(g, mats[name]); mesh.name = name; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false; mesh.matrixWorld.identity(); // vertices are already in the world
      this.list.push({ id, g, nx }); this.meshes.push(mesh);
    }
  }
  reset() { for (const g of this.list) C.cl_reset(g.id); }
  step(dt, wind) {
    const B = new Float32Array(mem.buffer, C.cl_bones(), 64 * 12), { bones, boneInverses } = this.skeleton;
    bones.forEach((b, i) => { const e = m.multiplyMatrices(b.matrixWorld, boneInverses[i]).elements, o = i * 12; for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) B[o + r * 4 + c] = e[c * 4 + r]; });
    const sub = Math.min(10, Math.max(2, Math.ceil(dt * 235)));
    for (const g of this.list) {
      C.cl_step(g.id, dt, sub, wind.x, wind.y, wind.z, 9.8);
      g.g.attributes.position.array.set(new Float32Array(mem.buffer, C.cl_positions(g.id), g.nx * 3)); g.g.attributes.normal.array.set(new Float32Array(mem.buffer, C.cl_normals(g.id), g.nx * 3));
      g.g.attributes.position.needsUpdate = g.g.attributes.normal.needsUpdate = true;
    }
  }
}
