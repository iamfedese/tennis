// Plays a match without graphics and measures how the bodies move. node web/test/motion.mjs [seconds] [seed] [surface] [p0,p1]
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { register } from 'node:module';
const W = new URL('../', import.meta.url);
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'three' ? { url: ${JSON.stringify(new URL('vendor/three/three.module.min.js', W).href)}, shortCircuit: true, format: 'module' } : n(s, c); } export async function load(u, c, n) { return u.startsWith(${JSON.stringify(W.href)}) ? n(u, { ...c, format: 'module' }) : n(u, c); }`));
const { THREE, V, KIND, GRIP_TO_SWEET, play } = await import('./play.js'), { loadStrokes } = await import('../src/strokes.js');
const json = (n) => JSON.parse(readFileSync(new URL(`assets/${n}.json`, W)));
const [secs = 120, seed = 3, surface = 0, who = 'velasco,osei'] = process.argv.slice(2), ids = who.split(',');
const motion = json('motion'), strokes = loadStrokes(json('strokes'));
function body(id) {
  const g = gunzipSync(readFileSync(new URL(`assets/players/${id}.glb`, W))), n = JSON.parse(g.subarray(20, 20 + g.readUInt32LE(12))).nodes, kids = new Set(n.flatMap((x) => x.children ?? []));
  const bones = {}, make = (i) => { const x = n[i], o = x.mesh !== undefined ? new THREE.Object3D() : new THREE.Bone(); o.name = x.name; if (x.translation) o.position.fromArray(x.translation); if (x.rotation) o.quaternion.fromArray(x.rotation); if (o.isBone && /^(Hips|Spine|Neck|Head|Left|Right)/.test(x.name)) bones[x.name] = o; for (const k of x.children ?? []) o.add(make(k)); return o; };
  const root = new THREE.Object3D(); n.forEach((_, i) => { if (!kids.has(i)) root.add(make(i)); });
  return { id, bones, root, U: { gaze: { value: new THREE.Vector2() } }, reset() {}, express() {}, physics() { root.updateMatrixWorld(true); } };
}
const wasm = (await WebAssembly.instantiate(readFileSync(new URL('assets/tennis.wasm', W)), { env: { emscripten_notify_memory_growth() {} }, wasi_snapshot_preview1: new Proxy({}, { get: () => () => 0 }) })).instance.exports; wasm._initialize?.();
export const go = (seconds, seed, surface, onFrame, steer = !!process.env.STEER) => play({ steer, wasm, chars: ids.map(body), motion, strokes, seconds, seed, surface, onFrame });
if (process.argv[1]?.endsWith('motion.mjs')) {
  const names = ['Hips', 'Spine2', 'Head', 'RightArm', 'RightForeArm', 'RightHand', 'LeftForeArm', 'LeftHand', 'LeftUpLeg', 'LeftLeg', 'RightLeg', 'RightFoot'], sp = Object.fromEntries(names.map((n) => [n, []])), last = [{}, {}], feet = [{}, {}], miss = {}, slide = [], tele = []; let worst = [], nan = 0, sunk = 0, n = 0;
  const q = new THREE.Quaternion(), pend = [];
  go(+secs, +seed, +surface, ({ f, an, chars, snap, hits, cut }) => {
    for (const h of hits) { const a = an[h.i], c = h.i ? 1 : -1, s = snap[h.i]; const p = V(0, GRIP_TO_SWEET, 0).applyQuaternion(a.racketQ).add(a.racketPos); const w = V(s.x + p.x * c, p.y, s.z + p.z * c); (miss[KIND[h.kind]] ??= []).push(Math.min(w.distanceTo(h.p), ...(a.sw1 ? [a.sw1.distanceTo(h.p)] : []))); }
    for (const i of [0, 1]) {
      const a = an[i], c = i ? 1 : -1, s = snap[i], sw = V(0, GRIP_TO_SWEET, 0).applyQuaternion(a.racketQ).add(a.racketPos); a.sw1 = V(s.x + sw.x * c, sw.y, s.z + sw.z * c);
      if (cut[i]) { last[i] = {}; feet[i] = {}; }
      for (const k of names) { chars[i].bones[k].getWorldQuaternion(q); if (!isFinite(q.x)) nan++; const o = last[i][k]; if (o) { const w = 2 * Math.acos(Math.min(1, Math.abs(o.dot(q)))) * 57.3 * 60; sp[k].push(w); if (w > (/Hand|ForeArm|RightArm/.test(k) ? 4200 : 1500)) worst.push([Math.round(w), k, i, (f / 60).toFixed(2), s.phase, a.act?.kind, a.act?.tau.toFixed(2)].join(' ')); } last[i][k] = q.clone(); }
      for (const k of ['LeftFoot', 'RightFoot']) { const p = chars[i].bones[k].getWorldPosition(V()), o = feet[i][k]; n++; if (p.y < 0.05) sunk++; if (o && p.y < a.ankle + 0.02 && o.y < a.ankle + 0.02) slide.push(Math.hypot(p.x - o.x, p.z - o.z) * 60); if (o && p.distanceTo(o) > 0.25) tele.push([(f / 60).toFixed(2), i, k, s.phase, p.distanceTo(o).toFixed(2)].join(' ')); feet[i][k] = p; }
    }
  });
  const pc = (a, x) => { a = [...a].sort((m, k) => m - k); return a.length ? +a[Math.min(a.length - 1, Math.floor(a.length * x))].toFixed(3) : null; };
  console.log('turning speed deg/s, typical / 95% / 99.9%'); for (const k of names) console.log(' ', k.padEnd(13), pc(sp[k], 0.5), pc(sp[k], 0.95), pc(sp[k], 0.999));
  console.log('strings to ball at contact, m: typical / 90% / worst'); for (const k in miss) console.log(' ', k.padEnd(9), miss[k].length, pc(miss[k], 0.5), pc(miss[k], 0.9), pc(miss[k], 1));
  console.log('planted foot slide m/s', pc(slide, 0.5), pc(slide, 0.8), pc(slide, 0.95), '| foot jumps', tele.length, tele.slice(0, 6), '| sunk', (sunk / n).toFixed(4), 'nan', nan);
  const by = {}; worst.forEach((w) => { const k = w.split(' ').slice(1, 2) + ' ' + w.split(' ').slice(4).join(' ').replace(/[\d.-]+$/, ''); (by[k] ??= []).push(w); }); console.log('too fast', worst.length); Object.entries(by).sort((a, b) => b[1].length - a[1].length).slice(0, 12).forEach(([k, v]) => console.log('  ', k, v.length, '|', v.sort((a, b) => parseInt(b) - parseInt(a))[0]));
}
