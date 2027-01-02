// The body in C++ (core/body, used by Unreal) must move exactly like the one in the browser (src/anim.js).
// node web/test/body.mjs [seconds] [seed] [surface] [p0,p1]
import { mkdtempSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const [secs = 60, seed = 5, surface = 0, who = 'velasco,arato'] = process.argv.slice(2); process.argv[1] = ''; process.argv[5] = who;
Math.random = () => 0.5;
const { go } = await import('./motion.mjs'), { V } = await import('./play.js');
const F = ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb'].flatMap((f) => [1, 2, 3].map((i) => `Hand${f}${i}`));
const names = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', ...['Left', 'Right'].flatMap((s) => ['Shoulder', 'Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot', 'ToeBase', ...F].map((b) => s + b))];
const mine = [], rest = [[], []], q = V(0, 0, 0);
go(+secs, +seed, +surface, ({ an, f }) => { for (const i of [0, 1]) {
  const a = an[i]; if (!f) for (const n of names) rest[i].push(a.rest[n].toArray().join(' '));
  const r = { pos: names.map((n) => a.B[n].getWorldPosition(V(0, 0, 0)).applyMatrix4(a.char.root.matrixWorld.clone().invert())), rp: a.racketPos.clone(), rq: a.racketQ.clone(), t: f / 60, i, what: a.act ? a.act.kind + ' ' + a.act.tau.toFixed(2) : 'no stroke' }; mine.push(r); } });
const dir = mkdtempSync(join(tmpdir(), 'body-')), at = (p) => new URL(p, import.meta.url).pathname; writeFileSync(join(dir, 'bones.txt'), rest.flat().join('\n'));
const run = spawnSync(at('../../build/bodyrun'), [at('../../unreal/Content/GoldenSet/Motion/motion.bin'), join(dir, 'bones.txt'), seed, surface, secs, ...who.split(','), process.env.STEER ? '1' : '0'], { maxBuffer: 2 ** 31 }); if (run.status) throw new Error(`bodyrun failed: ${run.status} ${run.stderr}`);
const d = new Float64Array(run.stdout.buffer.slice(run.stdout.byteOffset, run.stdout.byteOffset + run.stdout.byteLength)), N = names.length * 7 + 7;
if (d.length !== mine.length * N) throw new Error(`${d.length / N} poses against ${mine.length}`);
let worst = 0, sum = 0, off = 0, first = null; mine.forEach((m, k) => { const o = k * N, r = o + names.length * 7; let e = m.rp.distanceTo(q.fromArray(d, r)), part = 'racket';
  m.pos.forEach((p, b) => { const x = p.distanceTo(q.fromArray(d, o + b * 3)); if (!(x <= e)) { e = x; part = names[b]; } }); const t = Math.hypot(...['x', 'y', 'z', 'w'].map((a, j) => Math.abs(m.rq[a]) - Math.abs(d[r + 3 + j]))); if (!(t <= e)) { e = t; part = 'racket turn'; }
  sum += e; if (!(e < 1e-3)) { off++; first ??= `first at ${m.t.toFixed(2)} s, player ${m.i}, ${m.what}: ${part} by ${(e * 100).toFixed(2)} cm`; } if (!(e <= worst)) worst = e; });
console.log(`${who} seed ${seed}: ${mine.length} poses, typical difference ${(sum / mine.length * 1000).toExponential(1)} mm, worst ${(worst * 1000).toPrecision(2)} mm, ${off} more than 1 mm apart`, first ?? ''); process.exit(off > mine.length * 0.001 ? 1 : 0);
