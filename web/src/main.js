// Game shell: runs the C++ simulation at 120 Hz and turns its state into a broadcast.
import * as THREE from 'three';
import { loadCharacter } from './character.js';
import { Animator } from './anim.js';
import { loadStrokes } from './strokes.js';
import { makeRacket } from './racket.js';
import { World, VENUES, loadArena, loadVenue } from './world.js';
import { Post } from './post.js';
import { startAudio, sfx, crowdAudio } from './audio.js';
import { hi, safe, starting, touch } from './device.js';

const $ = (s) => document.querySelector(s), Q = new URLSearchParams(location.search);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), clamp = (v, a, b) => Math.min(b, Math.max(a, v)), lerp = (a, b, t) => a + (b - a) * t;
const TICK = 1 / 120, PHASE = ['Free', 'Armed', 'Commit', 'Follow', 'Dive', 'GetUp', 'ServeReady', 'Toss'], STROKE = ['Forehand', 'Backhand', 'Overhead'];
const PRE = 0, OVER = 3, DONE = 4, NV = 100;
const EV = { Hit: 1, Bounce: 2, NetCord: 3, NetHit: 4, Fault: 5, Let: 6, PointEnd: 7, GameEnd: 8, SetEnd: 9, MatchEnd: 10, Toss: 11, Dive: 12, Whiff: 13 };
//             speed power control serve net stamina
const CAST = {
  velasco: { s: [0.62, 0.86, 0.60, 0.70, 0.45, 0.72], style: 'Heavy topspin from the back of the court. Wears you down, then steps in.' },
  osei: { s: [0.90, 0.66, 0.70, 0.62, 0.70, 0.86], style: 'Reaches everything. Turns defence into attack in one shot.' },
  arato: { s: [0.82, 0.55, 0.90, 0.55, 0.84, 0.74], style: 'Precise and quick to the net. Slices, drops, and takes time away.' },
  dahlgren: { s: [0.55, 0.90, 0.62, 0.95, 0.62, 0.62], style: 'The biggest serve on tour, and a flat backhand to follow it.' },
};
const ORDER = Object.keys(CAST), CRED = ['Speed', 'Power', 'Control', 'Serve', 'Net', 'Stamina'];

const renderer = new THREE.WebGLRenderer({ canvas: $('#c'), antialias: false, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.NoToneMapping;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(38, 1, 0.1, 900), post = new Post(renderer, scene, camera, hi);
let pr = Math.min(devicePixelRatio || 1, hi ? 2 : safe ? 1 : 1.5); if (Q.has('pr')) pr = +Q.get('pr');
function resize() { renderer.setPixelRatio(pr); renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); post.size(innerWidth, innerHeight, pr); if (world) world.dust.material.uniforms.uH.value = innerHeight * pr / 2; }
addEventListener('resize', resize);
$('#c').addEventListener('webglcontextlost', (e) => { e.preventDefault(); starting(!hi); stuck(hi ? 'The graphics card stopped responding.' : 'This device ran out of graphics memory. Try again to start in the lightest mode.'); });
function stuck(m) { mode = 'stuck'; $('#load').hidden = false; $('#load').style.opacity = 1; $('#loadmsg').textContent = m; $('#retry').hidden = false; }
$('#retry').onclick = () => location.reload();

if (Q.has('noao')) post.ao.enabled = false;
let world, sim, view, chars = {}, roster, motion, strokes, arena, mode = 'load', players = [], anims = [], rackets = [], cfg = null;
let cur = new Float32Array(NV), prev = new Float32Array(NV), evSeen = 0, acc = 0, time = 0, cheer = 0.1, cheerT = 0.1, human = [1, 0], lastReplay = -3, points = 0, paused = false, menuPick = 0, callT = 0, tipT = 0, speedT = 0, cutT = 0, tick = 0;
const REC = 1500, rec = new Float32Array(REC * NV), recEv = []; let recN = 0, replay = null, rallyStart = 0;
const progress = (p, m) => { $('#bar').style.width = p * 100 + '%'; if (m) $('#loadmsg').textContent = m; };

// ---- ball -----------------------------------------------------------------------------------
const ball = new THREE.Mesh(new THREE.SphereGeometry(0.0335 * 1.3, 24, 18), new THREE.MeshPhysicalMaterial({ color: '#cfe83a', roughness: 0.9, sheen: 1, sheenRoughness: 0.5, sheenColor: new THREE.Color('#f4ffb0'), emissive: '#8ea01c', emissiveIntensity: 0.28 }));
ball.material.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vO;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvO = normalize(position);'); sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vO;').replace('#include <map_fragment>', 'float sm = abs(vO.y - 0.62 * sin(2.0 * atan(vO.z, vO.x)) * (1.0 - vO.y * vO.y)); diffuseColor.rgb = mix(vec3(0.95), diffuseColor.rgb, smoothstep(0.03, 0.09, sm));'); };
ball.castShadow = true; scene.add(ball);
const TR = 13, trailPos = Array.from({ length: TR }, () => V()), trail = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uA: { value: 0 } }, vertexShader: 'attribute float a; varying float k; void main() { k = a; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }', fragmentShader: 'varying float k; uniform float uA; void main() { gl_FragColor = vec4(vec3(1.0, 1.0, 0.72) * 1.2, k * k * uA); }' }));
{ const g = trail.geometry; g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TR * 6), 3)); g.setAttribute('a', new THREE.Float32BufferAttribute(Array.from({ length: TR * 2 }, (_, i) => 1 - (i >> 1) / (TR - 1)), 1)); const I = []; for (let i = 0; i < TR - 1; i++) I.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); g.setIndex(I); trail.frustumCulled = false; trail.renderOrder = 5; scene.add(trail); }
const spot = new THREE.Mesh(new THREE.RingGeometry(0.20, 0.235, 40), new THREE.MeshBasicMaterial({ color: '#f2ffb0', transparent: true, opacity: 0, depthWrite: false })); spot.rotation.x = -Math.PI / 2; spot.position.y = 0.012; spot.renderOrder = 2; scene.add(spot);

// A swung racket is a blur on film: sweep the head from where it was when the shutter opened to where it is now.
const SM = 14, sweep = [0, 1].map(() => { const g = new THREE.BufferGeometry(), I = []; g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SM * 9), 3)); const uv = []; for (let i = 0; i < SM; i++) for (let k = 0; k < 3; k++) uv.push(i / (SM - 1), k / 2); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); for (let i = 0; i < SM - 1; i++) for (let k = 0; k < 2; k++) { const a = i * 3 + k; I.push(a, a + 1, a + 3, a + 1, a + 4, a + 3); } g.setIndex(I);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uA: { value: 0 }, uC: { value: new THREE.Color('#ffffff') } }, vertexShader: 'varying vec2 k; void main() { k = uv; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }', fragmentShader: 'varying vec2 k; uniform float uA; uniform vec3 uC; void main() { float e = abs(k.y * 2.0 - 1.0); gl_FragColor = vec4(uC, uA * k.x * k.x * (0.55 * smoothstep(0.0, 0.5, 1.0 - e) + 0.45 * smoothstep(0.5, 0.92, e) * smoothstep(1.0, 0.95, e))); }' })); m.frustumCulled = false; m.renderOrder = 4; m.userData.noAO = true; scene.add(m); return { m, p: V(), q: new THREE.Quaternion(), ok: false }; });
const sq = new THREE.Quaternion(), sp0 = V(), sp1 = V(), sq1 = new THREE.Quaternion();
function smear(i, dt) {
  const S = sweep[i], r = rackets[i], c = snap[i].side > 0 ? -1 : 1, yq = sq.setFromAxisAngle(sp0.set(0, 1, 0), c < 0 ? Math.PI : 0); sp1.copy(r.position).applyQuaternion(yq); sp1.x += snap[i].x; sp1.z += snap[i].z; sq1.copy(yq).multiply(r.quaternion);
  const tip = S.ok ? S.p.distanceTo(sp1) + S.q.angleTo(sq1) * 0.6 : 0, v = tip / Math.max(dt, 1e-3), u = S.m.material.uniforms; u.uA.value = S.ok && tip < 2.2 && dt > 0 ? 0.30 * clamp((v - 9) / 16, 0, 1) : 0; S.m.visible = u.uA.value > 0.01;
  if (S.m.visible) { u.uC.value.setScalar(world.v.night ? 0.5 : 0.62); const a = S.m.geometry.attributes.position, p = V(), q = new THREE.Quaternion(), w = V(); for (let n = 0; n < SM; n++) { const t = n / (SM - 1); p.copy(S.p).lerp(sp1, t); q.copy(S.q).slerp(sq1, t); [0.30, 0.47, 0.65].forEach((y, k) => { w.set(0, y, 0).applyQuaternion(q).add(p); a.setXYZ(n * 3 + k, w.x, w.y, w.z); }); } a.needsUpdate = true; }
  S.p.copy(sp1); S.q.copy(sq1); S.ok = true;
}

// ---- input ----------------------------------------------------------------------------------
const keys = new Set(), tp = { x: 0, y: 0, b: 0 };
const PAD = [{ l: ['KeyA', 'ArrowLeft'], r: ['KeyD', 'ArrowRight'], u: ['KeyW', 'ArrowUp'], d: ['KeyS', 'ArrowDown'], b: [['KeyJ', 'Space', 'KeyZ'], ['KeyK', 'KeyX'], ['KeyL', 'KeyC']] },
  { l: ['ArrowLeft'], r: ['ArrowRight'], u: ['ArrowUp'], d: ['ArrowDown'], b: [['Numpad1', 'Comma'], ['Numpad2', 'Period'], ['Numpad3', 'Slash']] }];
const TWO = { l: ['KeyA'], r: ['KeyD'], u: ['KeyW'], d: ['KeyS'], b: [['KeyF', 'Space'], ['KeyG'], ['KeyH']] };
addEventListener('keydown', (e) => { if (mode !== 'play') return; keys.add(e.code); if (e.code === 'Escape' || e.code === 'KeyP') setPause(!paused); if (/Arrow|Space/.test(e.code)) e.preventDefault(); if (!e.repeat) skip(e.code); });
addEventListener('keyup', (e) => keys.delete(e.code)); addEventListener('blur', () => { keys.clear(); if (mode === 'play' && !Q.has('t')) setPause(true); });
let padWas = [0, 0];
function readInput(i, solo) {
  const m = solo ? PAD[0] : i ? PAD[1] : TWO, h = (a) => a.some((k) => keys.has(k)); let x = h(m.r) - h(m.l), y = h(m.u) - h(m.d), b = 0; m.b.forEach((k, n) => { if (h(k)) b |= 1 << n; });
  const pads = (navigator.getGamepads?.() ?? []).filter(Boolean), g = pads[solo ? 0 : pads.length > 1 ? i : i ? -1 : 0] ?? (solo ? null : i === 1 && pads.length === 1 ? null : pads[i]);
  if (g) { const [a, c] = g.axes, P = (n) => g.buttons[n]?.pressed; if (Math.hypot(a, c) > 0.22) { x = a; y = -c; } x += P(15) - P(14) || 0; y += P(12) - P(13) || 0; if (P(0) || P(7)) b |= 1; if (P(1) || P(2)) b |= 2; if (P(3)) b |= 4; if (b && !padWas[i]) skip('pad'); padWas[i] = b; if (P(9) && !g.was9) setPause(!paused); g.was9 = P(9); }
  if (solo && touch) { if (tp.x || tp.y) { x = tp.x; y = tp.y; } b |= tp.b; }
  const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } return i ? [-x, -y, b] : [x, y, b];
}
function skip(code) { if (replay && !/Escape|KeyP|Arrow|KeyW|KeyA|KeyS|KeyD/.test(code)) endReplay(); }
if (touch) {
  document.body.classList.add('touching'); const st = $('#stick'), kn = st.firstElementChild; let id = null;
  const mv = (e) => { const r = st.getBoundingClientRect(); let x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } tp.x = Math.abs(x) + Math.abs(y) < 0.16 ? 0 : x; tp.y = -y; kn.style.transform = `translate(${x * 42}px,${y * 42}px)`; };
  st.onpointerdown = (e) => { id = e.pointerId; st.setPointerCapture(id); mv(e); }; st.onpointermove = (e) => e.pointerId === id && mv(e); st.onpointerup = st.onpointercancel = () => { id = null; tp.x = tp.y = 0; kn.style.transform = ''; };
  for (const b of document.querySelectorAll('#touch button')) { const v = +b.dataset.b; b.onpointerdown = (e) => { b.setPointerCapture(e.pointerId); tp.b |= v; skip('touch'); }; b.onpointerup = b.onpointercancel = () => { tp.b &= ~v; }; }
}

// ---- match ----------------------------------------------------------------------------------
function setVenue(key) { if (world?.key === key) return; world?.dispose(); world = new World(renderer, scene, key, arena); if (lite) world.lite(); post.look(VENUES[key]); resize(); }
// Athletes and courts are fetched when first needed, so the game starts sooner and a phone never holds what it does not show.
const jobs = {}; let turn = 0;
const once = (k, f) => jobs[k] ??= f().catch((e) => { delete jobs[k]; throw e; });
const getChar = (id) => once(id, async () => { chars[id] = await loadCharacter(id, roster); }), getVenue = (k) => once(k, () => loadVenue(arena, k));
function need(ids, venue, go) { // runs `go` now if everything is here, otherwise once it has arrived
  const me = ++turn; if (ids.every((i) => chars[i]) && arena.venue[venue]) { $('#play').disabled = false; $('#play').textContent = 'Play'; return go(); }
  $('#play').disabled = true; $('#play').textContent = 'Loading'; return Promise.all([...ids.map(getChar), getVenue(venue)]).then(() => { if (me === turn && mode !== 'stuck') { $('#play').disabled = false; $('#play').textContent = 'Play'; go(); } }).catch(failed);
}
let watchT = 0; function watch() { if (hi) return; starting(true); clearTimeout(watchT); watchT = setTimeout(() => { if (mode !== 'stuck') starting(false); }, 12000); } // a phone that kills the page in this window gets the lightest mode next time
addEventListener('pagehide', () => { if (mode !== 'stuck' && mode !== 'load') starting(false); });
function failed(e) { console.error(e); stuck(`Could not start: ${e.message}`); }
function place(ids) { players.forEach((c) => scene.remove(c.root)); rackets.forEach((r) => r.removeFromParent()); players = ids.map((i) => chars[i]); anims = players.map((c) => new Animator(c, motion, strokes)); rackets = players.map((c) => { const r = makeRacket(c.cfg.kit.racket); c.root.add(r); scene.add(c.root); return r; }); }
function startMatch(o) {
  if (!Q.has('t')) watch(); cfg = o; setVenue(o.venue); place([o.p0, o.p1]); human = o.mode === 'cpu' ? [1, 0] : o.mode === 'two' ? [1, 1] : [0, 0];
  [o.p0, o.p1].forEach((p, i) => sim.tn_stats(i, ...CAST[p].s, 0));
  sim.tn_init(o.seed ?? (Math.random() * 1e9) | 0, VENUES[o.venue].surface, o.games, 1, human[0] ? 0 : 1, human[1] ? 0 : 1, o.skill, o.mode === 'demo' ? o.skill : 0.7);
  cur.set(view.subarray(0, NV)); prev.set(cur); evSeen = cur[7]; recN = tick = points = 0; recEv.length = 0; lastReplay = -3; replay = react = null; rallyStart = 0; acc = 0; paused = false; mode = 'play'; cutT = 0.5; camInit = false;
  $('#menu').hidden = $('#over').hidden = true; $('#hud').hidden = false; $('#touch').hidden = !touch || !human[0]; score(true); say(`${roster[o.p0].name.split(' ')[1]} v ${roster[o.p1].name.split(' ')[1]}`, `${VENUES[o.venue].title.replace(/\w+/g, (w) => w[0] + w.slice(1).toLowerCase())}`, 2.2);
}
const P = (a, i, k) => a[40 + i * 30 + k];
function step() {
  for (const i of [0, 1]) { const [x, y, b] = human[i] ? readInput(i, !(human[0] && human[1])) : [0, 0, 0]; sim.tn_input(i, x, y, b); }
  sim.tn_step(1); prev.set(cur); cur.set(view.subarray(0, NV)); tick++;
  rec.set(cur, (recN % REC) * NV); recN++;
  if (cur[1] === PRE && prev[1] !== PRE) rallyStart = recN;
  for (; evSeen < cur[7]; evSeen++) { const type = sim.tn_event_type(evSeen), e = { n: recN - 1, type, player: sim.tn_event_f(0), detail: sim.tn_event_f(1), power: sim.tn_event_f(2), x: sim.tn_event_f(3), y: sim.tn_event_f(4), z: sim.tn_event_f(5) }; recEv.push(e); if (recEv.length > 400) recEv.shift(); onEvent(e, cur, false); }
  for (const i of [0, 1]) if (Math.hypot(P(cur, i, 0) - P(prev, i, 0), P(cur, i, 1) - P(prev, i, 1)) > 0.6) { anims[i].resetFeet?.(); prev.set(cur); cutT = 0.45; camInit = false; }
}
const PTS = ['0', '15', '30', '40'];
function score(names) {
  const rows = $('#score').rows, tb = cur[32];
  [0, 1].forEach((i) => { const r = rows[1 - i], me = cur[24 + i], op = cur[25 - i]; if (names) r.cells[1].textContent = roster[players[i].id].name.split(' ')[1]; r.cells[0].textContent = cur[30] === i ? '●' : ''; r.cells[2].textContent = cur[26 + i]; r.cells[3].textContent = tb ? me : me >= 3 && op >= 3 ? (me > op ? 'AD' : '40') : PTS[Math.min(3, me)]; });
}
const ln = (i) => roster[players[i].id].name.split(' ')[1];
function say(t, s = '', d = 1.4) { const c = $('#call'); c.textContent = t; if (s) { const m = document.createElement('small'); m.textContent = s; c.append(m); } c.style.opacity = 1; callT = d; }
function tip(t) { const c = $('#tip'); c.textContent = t; c.style.opacity = 1; tipT = 0.9; }
const kmh = (v) => `${Math.round(90 + v * 2.4)} km/h`;
function onEvent(e, s, re) {
  const night = world.v.night, i = e.player;
  if (e.type === EV.Hit) {
    anims[i].onHit(e); const sp = P(s, i, 17), kind = P(s, i, 6), q = P(s, i, 16);
    sfx.hit(sp, e.x, e.z, kind === 1 || kind === 3, q > 0.85); if (sp > 27 || kind >= 5) sfx.effort(e.x, roster[players[i].id].sex === 'f', clamp((sp - 20) / 25, 0.3, 1) * (i ? 0.6 : 1)); anims[1 - i].onOpponentHit();
    if (!re) { shake = Math.max(shake, clamp((sp - 28) / 30, 0, 0.6)); if (kind === 6 || kind === 5) { $('#speed').textContent = kmh(sp); $('#speed').style.opacity = 1; speedT = 2.2; if (kind === 6) { boardT = 4; boardV = kmh(sp).split(' ')[0]; } } if (human[i] && q > 0.88 && kind !== 6) tip('Perfect'); else if (human[i] && q < 0.3 && kind !== 6 && kind !== 7) tip('Stretched'); }
  } else if (e.type === EV.Bounce) {
    const v = Math.hypot(s[11], s[13]), a = Math.atan2(s[11], s[13]); sfx.bounce(Math.hypot(v, s[12] * 2), e.x, e.z, night); const k = clamp(v / 26, 0.4, 1.2);
    if (!re) world.mark(e.x, e.z, 0.036, 0.05 + 0.05 * k, a, night ? 0.22 : 0.95, 0); world.puff(e.x, 0.01, e.z, s[11] * 0.05, s[13] * 0.05, 8, 0.75 * k);
  } else if (e.type === EV.NetHit || e.type === EV.NetCord) { world.netHit(e.x, clamp(e.y, 0.2, 1), Math.sign(s[13] || 1) * -1, e.type === EV.NetHit ? 0.17 : 0.06); sfx.net(e.type === EV.NetHit ? 1 : 0.4); if (!re) sfx.gasp(); }
  else if (e.type === EV.Dive) { world.puff(e.x, 0.05, e.z, 0, 0, 26, 1.5); sfx.step(e.x, e.z, false, true); if (!re) cheerT = Math.max(cheerT, 0.4); }
  else if (re) return;
  else if (e.type === EV.Fault) { say('Fault', cur[31] ? 'Second serve' : ''); }
  else if (e.type === EV.Let) say('Let', 'First serve');
  else if (e.type === EV.PointEnd) {
    points++; const end = cur[3], w = cur[4], r = cur[6]; score(); const big = (end === 1 && r > 5) || end === 5 || r > 12; cheerT = big ? 1 : end === 1 ? 0.7 : 0.45; joy = cheerT; sfx.roar(cheerT); if (end !== 1) sfx.gasp();
    say(['', r > 8 ? 'What a point' : 'Winner', 'Out', 'Net', 'Double fault', 'Ace'][end] || '', ln(w), 1.5); wantReplay = (big && points - lastReplay > 2 && !Q.has('noreplay')) || Q.has('replay');
  } else if (e.type === EV.GameEnd) { score(); say(`Game, ${ln(i)}`, `${cur[26]} – ${cur[27]}`, 2); cheerT = 1; }
  else if (e.type === EV.MatchEnd) { cheerT = 1; sfx.roar(1); setTimeout(() => finish(cur[33]), 3200); }
}
let wantReplay = false, shake = 0, joy = 0;
function finish(w) { if (mode !== 'play') return; $('#ot').textContent = `${roster[players[w].id].name} wins`; const g = [cur[34] || cur[26], cur[35] || cur[27]]; $('#os').textContent = `${g[w]} – ${g[1 - w]}`; $('#again').textContent = 'Play again'; $('#over').hidden = false; $('#again').focus(); mode = 'over'; }
function setPause(p) { if (mode !== 'play') return; paused = p; $('#over').hidden = !p; if (p) { $('#ot').textContent = 'Paused'; $('#os').textContent = ''; $('#again').textContent = 'Resume'; $('#again').focus(); } }

// ---- replay ---------------------------------------------------------------------------------
function beginReplay() { const hits = recEv.filter((e) => e.type === EV.Hit && e.n >= rallyStart), last = hits.at(-1); if (!last || recN - last.n > REC - 300) return; wantReplay = false; react = null; lastReplay = points; const back = hits.at(-2) ?? hits[0]; replay = { t: Math.max(back.n - 34, recN - REC + 5), end: Math.min(recN - 1, last.n + 190), last: last.n, w: last.player, ev: 0, cam: (points % 2) }; replay.ev = recEv.findIndex((e) => e.n > replay.t); cutT = 0.4; camInit = false; $('#replay').style.opacity = 1; $('#call').style.opacity = 0; anims.forEach((a) => a.resetFeet()); }
function endReplay() { replay = null; cutT = 0.4; camInit = false; $('#replay').style.opacity = 0; anims.forEach((a) => a.resetFeet()); }
const A = new Float32Array(NV), B = new Float32Array(NV);

// ---- pose the world from a (interpolated) simulation view --------------------------------------
const off = V(); let held = false;
const bp = V(), snap = [{}, {}], stepWas = [[0, 0], [0, 0]];
function present(dt, a, b, u) {
  const L = (k) => a[k] + (b[k] - a[k]) * u; bp.set(L(8), L(9), L(10)); const live = b[17] || b[18];
  for (const i of [0, 1]) {
    const o = 40 + i * 30, s = snap[i], side = i ? -1 : 1, ph = b[1];
    s.x = L(o); s.z = L(o + 1); s.vx = L(o + 2); s.vz = L(o + 3); s.side = side; s.phase = PHASE[b[o + 4]]; s.phaseT = b[o + 5] - (1 - u) * TICK; s.stroke = STROKE[b[o + 7]]; s.charge = b[o + 8];
    s.contact = (s.contact ?? V()).set(b[o + 10], b[o + 11], b[o + 12]); s.ttc = b[o + 13] > 0 ? b[o + 13] + (1 - u) * TICK : b[o + 13]; s.button = b[o + 20]; s.stanceX = b[o + 18]; s.stanceZ = b[o + 19];
    s.soon = b[o + 21] ? Object.assign(s.soon0 ??= { contact: V() }, { ttc: b[o + 22] + (1 - u) * TICK, stroke: STROKE[b[o + 23]], volley: !!b[o + 27] }) : null; if (s.soon) s.soon.contact.set(b[o + 24], b[o + 25], b[o + 26]);
    s.volley = b[20] === 0 && !b[21] && b[17] && side * s.contact.z < side * b[23] - 0.25 && s.stroke !== 'Overhead';
    if (s.phase === 'Commit' && s.wasPhase === 'Commit') s.volley = s.volley0; s.volley0 = s.volley; s.wasPhase = s.phase;
    s.ballSide = b[17] && b[19] !== i ? clamp((bp.x + b[11] * 0.4 - s.x) * side * 1.5, -1, 1) : 0;
    if (s.phase === 'Toss') { const t = s.ttc; s.serveContact = (s.serveContact ?? V()).set(bp.x + b[11] * t, bp.y + b[12] * t - 4.9 * t * t, bp.z + b[13] * t); }
    const over = (ph === OVER && b[4] >= 0) || ph === DONE; s.mood = over && b[2] > 0.45 ? (b[4] === i ? (joy > 0.5 || ph === DONE ? 1 : 0) : joy > 0.5 ? -1 : 0) : 0; s.big = joy >= 1 || ph === DONE; s.idle = over && b[2] > 0.45 && !s.mood;
    players[i].wind.set(Math.sin(time * 0.31) * 0.5 + (world.v.night ? 0.7 : 1.1), 0, Math.cos(time * 0.23) * 0.5).multiplyScalar(0.7 + 0.5 * Math.sin(time * 1.1) * Math.sin(time * 0.37));
    players[i].U.sweat.value = clamp(0.18 + points * 0.022 + (1 - b[o + 9]) * 0.35, 0, 0.95);
    anims[i].update(dt, s, bp);
    rackets[i].position.copy(anims[i].racketPos); rackets[i].quaternion.copy(anims[i].racketQ); smear(i, dt);
    world.mark(s.x, s.z, 0.42, 0.34, 0, 0.34 * (1 - clamp(anims[i].root.y, 0, 1)), 2, world.pBlob[i]);
    ['Left', 'Right'].forEach((f, k) => { const F = anims[i].foot[f], down = F.locked || F.t >= 1 ? 1 : 0, sp = Math.hypot(s.vx, s.vz); if (down && !stepWas[i][k] && sp > 1) { sfx.step(s.x, s.z, world.v.night, false); world.puff(F.pos.x, 0.01, F.pos.z, s.vx * 0.12, s.vz * 0.12, sp > 2.5 ? 3 : 1, 0.55); } stepWas[i][k] = down; });
    const ac = anims[i].accel; if (ac && !world.v.night) { const br = -(ac.x * s.vx + ac.z * s.vz) * (1), sp = Math.hypot(s.vx, s.vz); if (br > 22 && sp > 1.4 && time - (s.sl ?? -9) > 0.6) { s.sl = time; const c = side > 0 ? -1 : 1, an = Math.atan2(s.vx, s.vz); if (!replay) world.mark(s.x + s.vx * 0.08, s.z + s.vz * 0.08, 0.075, 0.30 + sp * 0.07, an, 0.9, 1); world.puff(s.x, 0.01, s.z, s.vx * 0.5, s.vz * 0.5, 14, 0.95); sfx.step(s.x, s.z, false, true); void c; } }
  }
  if (b[18] || off.lengthSq() > 1e-7) { const sv = b[30], an = anims[sv], c = sv ? 1 : -1, ps = snap[sv].phase, mine = b[18] && (ps === 'ServeReady' || (ps === 'Toss' && b[17] === 0));
    const hx = snap[sv].x + an.leftHand.x * c, hy = an.leftHand.y + 0.045, hz = snap[sv].z + an.leftHand.z * c;
    if (mine) { const u = an.dribble ?? -1; if (u >= 0) { const h0 = an.leftHand.y - 0.05; if (u < 0.28) bp.set(hx, lerp(h0, 0.035, (u / 0.28) ** 1.5), hz); else if (u < 0.62) { const k = (u - 0.28) / 0.34; bp.set(hx, lerp(0.035, h0, 1 - (1 - k) ** 2), hz); } else bp.set(hx, h0, hz); if (u >= 0.28 && (an.wasU ?? 1) < 0.28) { sfx.bounce(5, hx, hz, world.v.night); world.puff(hx, 0.01, hz, 0, 0, 3, 0.3); } an.wasU = u; } else bp.set(hx, hy, hz); off.set(hx, hy, hz); held = true; }
    else if (held) { off.sub(bp); if (off.length() > 0.7) off.set(0, 0, 0); held = false; bp.add(off); } else { off.multiplyScalar(Math.exp(-16 * dt)); bp.add(off); } }
  ball.scale.setScalar(replay ? 0.8 : 1);
  ball.visible = !!live || b[1] === OVER; ball.position.copy(bp); ball.rotation.x += b[14] * dt * 0.25; ball.rotation.y += b[15] * dt * 0.25;
  world.mark(bp.x, bp.z, 0.05 + bp.y * 0.03, 0.05 + bp.y * 0.03, 0, ball.visible ? 0.75 / (1 + bp.y * 0.9) : 0, 2, world.ballBlob);
}
function drawTrail(fast) {
  if (fast) { for (let i = TR - 1; i > 0; i--) trailPos[i].lerp(trailPos[i - 1], 0.62); trailPos[0].copy(ball.position); if (trailPos[1].distanceTo(ball.position) > 3) trailPos.forEach((p) => p.copy(ball.position)); } else trailPos.forEach((p) => p.copy(ball.position));
  const a = trail.geometry.attributes.position, d = V(), s = V(), c = V(); for (let i = 0; i < TR; i++) { d.copy(trailPos[Math.max(0, i - 1)]).sub(trailPos[Math.min(TR - 1, i + 1)]); c.copy(camera.position).sub(trailPos[i]); s.crossVectors(d, c).normalize().multiplyScalar(0.036 * (1 - i / TR)); if (!isFinite(s.x)) s.set(0, 0, 0); a.setXYZ(i * 2, trailPos[i].x + s.x, trailPos[i].y + s.y, trailPos[i].z + s.z); a.setXYZ(i * 2 + 1, trailPos[i].x - s.x, trailPos[i].y - s.y, trailPos[i].z - s.z); } a.needsUpdate = true;
  trail.material.uniforms.uA.value = fast ? 0.42 : 0;
}

// ---- cameras --------------------------------------------------------------------------------
let camInit = false; const cp = V(), ct = V(), want = V(), wt = V(); let cf = 38;
function cameraPlay(dt) {
  const p = snap[0], wide = clamp(1.5 / camera.aspect, 1, 2.3), near = clamp(p.z - 12, -9, 2.5);
  want.set(p.x * 0.38 + bp.x * 0.05, 6.0 + near * 0.12 + (wide > 1 ? 0.9 : 0), 22.8 + near * 0.6); wt.set(p.x * 0.26 + bp.x * 0.09, 0.6, 4.4 + near * 0.35); const f = 34 * (wide > 1 ? Math.min(1.75, wide) : 1);
  follow(dt, 3.6, f);
}
function follow(dt, k, f) { const e = camInit ? 1 - Math.exp(-k * dt) : 1; cp.lerp(want, e); ct.lerp(wt, e); cf = lerp(cf, f, e); camInit = true; camera.position.copy(cp); if (shake > 0.002) { camera.position.x += Math.sin(time * 71) * shake * 0.035; camera.position.y += Math.sin(time * 93) * shake * 0.03; shake *= Math.exp(-9 * dt); } camera.lookAt(ct); if (Math.abs(camera.fov - cf) > 0.01) { camera.fov = cf; camera.updateProjectionMatrix(); } }
function cameraReplay(dt) {
  const w = snap[replay.w], s = w.side, sx = replay.sx ??= P(rec.subarray((replay.last % REC) * NV, (replay.last % REC) * NV + NV), replay.w, 0) > 0 ? -1 : 1; // the whole replay from one side
  const bx = bp.x - w.x, bz = bp.z - w.z, l = Math.hypot(bx, bz) || 1, lead = Math.min(0.55, l * 0.1); // keep the player in the picture, leave room toward the ball
  if (replay.cam === 0) { want.set(w.x + sx * 2.7, 1.05, w.z - s * 3.3); wt.set(w.x + bx / l * lead, 1.02, w.z + bz / l * lead); follow(dt, 11, 36); }
  else { want.set(w.x - sx * 2.9, 1.25, w.z + s * 2.5); wt.set(w.x + bx / l * lead, 1.06, w.z + bz / l * lead); follow(dt, 11, 37); }
  post.focus(Math.hypot(camera.position.x - w.x, camera.position.z - w.z), 0.9);
}

// After the point: a long lens on the player who won it, or the one who did not.
let react = null;
function cameraReact(dt) {
  const s = snap[react.w], d = s.side, z = react.t += dt; want.set(s.x + react.x * (1.15 - z * 0.10), 1.46, s.z - d * (3.5 - z * 0.22)); wt.set(s.x - react.x * 0.18, 1.28, s.z); follow(dt, 7, 27);
  camera.position.x += Math.sin(time * 1.3) * 0.02; camera.position.y += Math.sin(time * 1.7) * 0.014; post.focus(Math.hypot(camera.position.x - s.x, camera.position.z - s.z), 1.2);
}

// ---- menu -----------------------------------------------------------------------------------
const heroBall = V(-3, 1.4, -6);
function menu() { mode = 'menu'; $('#menu').hidden = false; $('#over').hidden = $('#hud').hidden = $('#touch').hidden = true; showPick(0); }
function showPick(d) { menuPick = (menuPick + d + 4) % 4; const id = ORDER[menuPick], c = CAST[id]; $('#pname').textContent = roster[id].name; $('#pstyle').textContent = c.style; $('#pstats').innerHTML = CRED.map((n, i) => `<dt>${n}</dt><dd><i style="width:${c.s[i] * 100}%"></i></dd>`).join(''); const o = $('#opp'), was = o.value; o.replaceChildren(...ORDER.filter((p) => p !== id).map((p) => new Option(roster[p].name, p))); if (was && was !== id) o.value = was; return need([id], $('#venue').value, () => { if (mode !== 'menu') return; setVenue($('#venue').value); place([id]); ball.visible = false; trail.material.uniforms.uA.value = 0; spot.material.opacity = 0; camInit = false; cutT = 0.3; }); }
function menuFrame(dt) { const s = { x: 0, z: -9.2, vx: 0, vz: 0, side: -1, phase: 'Free', phaseT: 0, ttc: 0, contact: V(), stroke: 'Forehand', button: 1, ballSide: 0, mood: 0, idle: true }; anims[0].update(dt, s, heroBall); rackets[0].position.copy(anims[0].racketPos); rackets[0].quaternion.copy(anims[0].racketQ); world.mark(0, -9.2, 0.45, 0.38, 0, 0.4, 2, world.pBlob[0]); const wide = camera.aspect > 1, low = innerHeight < 620 && wide ? -1 : 1; want.set(Math.sin(time * 0.12) * 0.35 + (wide ? -0.9 * low : 0.2), wide ? 1.25 : 1.3, -9.2 + (wide ? 4.1 : 5.2)); wt.set(wide ? -0.95 * low * (low < 0 ? 0.55 : 1) : 0, wide ? 1.0 : 0.45, -9.2); follow(dt, 3, wide ? 32 : 36); post.focus(camera.position.distanceTo(anims[0].root), 1.15); }
$('#prev').onclick = () => { startAudio(); sfx.ui(); showPick(-1); }; $('#next').onclick = () => { startAudio(); sfx.ui(); showPick(1); }; $('#venue').onchange = () => showPick(0);
$('#play').onclick = () => { startAudio(); const o = { mode: $('#mode').value, p0: ORDER[menuPick], p1: $('#opp').value, venue: $('#venue').value, skill: +$('#skill').value, games: +$('#len').value }; $('#play').blur(); need([o.p0, o.p1], o.venue, () => startMatch(o)); };
$('#again').onclick = () => { if (mode === 'over') startMatch({ ...cfg, seed: undefined }); else setPause(false); $('#again').blur(); }; $('#quit').onclick = () => { paused = false; menu(); }; $('#pause').onclick = () => setPause(true);
$('#mode').onchange = keysHelp; function keysHelp() { $('#keys').innerHTML = touch ? 'Left stick moves and aims. Hold a shot button early to charge; let the stick choose the corner. Tap to toss, tap again to serve.' : $('#mode').value === 'two' ? 'Near player: <b>WASD</b>, <b>F</b> topspin, <b>G</b> slice, <b>H</b> lob. Far player: <b>arrows</b>, <b>,</b> <b>.</b> <b>/</b>. Two gamepads also work.' : '<b>WASD</b> or arrows move and aim. <b>J</b> topspin, <b>K</b> slice, <b>L</b> lob. Hold early to charge. Press once to toss, again to serve. Gamepads work too.'; }

if (Q.has('t')) window.dbg = { aim: () => aimCam(), advance: (d) => advance(d), get replay() { return replay; }, get mode() { return mode; }, get players() { return players; }, get anims() { return anims; }, get cur() { return cur; }, get world() { return world; }, scene, camera, renderer, post, get snap() { return snap; } };
function aimCam() { if (!Q.has('cam')) return; const [i, ...c] = Q.get('cam').split(',').map(Number), s = i < 0 ? V() : V(snap[i].x, 0, snap[i].z); camera.position.set(s.x + c[0], c[1], s.z + c[2]); camera.lookAt(s.x + (c[5] ?? 0), c[3], s.z + (c[6] ?? 0)); camera.fov = c[4]; camera.updateProjectionMatrix(); }

// ---- frame ----------------------------------------------------------------------------------
let lastT = 0, slow = 0, good = 0, lite = false;
function advance(dt) {
  time += dt;
  if (mode === 'menu') { menuFrame(dt); cheerT = 0.12; }
  else if (replay) {
    const near = Math.abs(replay.t - replay.last) < 45, sp = near ? 0.22 : 0.55, n0 = replay.t; replay.t += dt * 120 * sp; const k = Math.floor(replay.t), g = (n, o) => o.set(rec.subarray((n % REC) * NV, (n % REC) * NV + NV));
    if (k + 1 >= replay.end) endReplay(); else { g(k, A); g(k + 1, B); for (; replay.ev >= 0 && recEv[replay.ev] && recEv[replay.ev].n <= replay.t; replay.ev++) if (recEv[replay.ev].n > n0 - 1) onEvent(recEv[replay.ev], B, true); present(dt * sp, A, B, replay.t - k); drawTrail(!!B[17]); cameraReplay(dt * 0.6); }
  } else if (mode === 'play' || mode === 'over') {
    if (!paused) { acc = Math.min(acc + dt, 0.1); while (acc >= TICK) { step(); acc -= TICK; } if (wantReplay && cur[1] === OVER && cur[2] > 2.3) beginReplay(); }
    if (!paused && !replay) { present(dt, prev, cur, acc / TICK); drawTrail(!!cur[17] && Math.hypot(cur[11], cur[13]) > 6);
      const on = cur[1] === OVER && cur[4] >= 0 && cur[2] > 0.95 && cur[2] < 2.45 && !Q.has('noreplay'); if (on !== !!react) { react = on ? { w: points % 3 === 2 && joy < 1 ? 1 - cur[4] : cur[4], x: points % 2 ? 1 : -1, t: 0 } : null; cutT = 0.26; camInit = false; }
      if (react) cameraReact(dt); else { cameraPlay(dt); post.focus(0, 0); } hudFrame(dt); }
  }
  cheerT = Math.max(replay ? 0.5 : cur[1] === 2 ? 0 : 0.10, cheerT - dt * 0.16); cheer += (cheerT - cheer) * Math.min(1, dt * 5); world.U.uCheer.value = cheer; world.update(paused ? 0 : dt, time); crowdAudio(dt, mode === 'play' && (cur[1] === 1 || cur[1] === 2) ? 1 : 0.2);
  cutT = Math.max(0, cutT - dt); $('#cut').style.opacity = cutT > 0 ? Math.min(1, cutT * 3.2) : 0;
}
let boardT = 0, boardV = '';
function hudFrame(dt) {
  boardT -= dt; const sec = Math.floor(tick * TICK); if (boardT > 0) world.showClock(boardV, 'KM/H'); else world.showClock(`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`);
  if (callT > 0 && (callT -= dt) <= 0) $('#call').style.opacity = 0; if (tipT > 0) { tipT -= dt; $('#tip').style.opacity = clamp(tipT * 3, 0, 1); } if (speedT > 0 && (speedT -= dt) <= 0) $('#speed').style.opacity = 0;
  const sv = cur[30], s = snap[sv], on = human[sv] && s.phase === 'Toss' && s.ttc <= 0; $('#meter').style.opacity = on ? 1 : 0; if (on) { const X = (t) => clamp((t - 0.3) / 1.1, 0, 1) * 100; $('#meter i').style.left = X(0.82) + '%'; $('#meter i').style.width = X(0.98) - X(0.82) + '%'; $('#meter b').style.left = X(s.phaseT) + '%'; }
  if (human[sv] && s.phase === 'ServeReady' && cur[2] > 1.5 && points < 2 && tipT <= 0) { tip(touch ? 'Tap a shot button to toss' : 'Press a shot button to toss'); }
  const inc = human[0] && cur[17] && cur[19] === 1 && cur[20] === 0 && cur[23] > 0; spot.material.opacity += ((inc ? 0.5 : 0) - spot.material.opacity) * Math.min(1, dt * 12); if (inc) spot.position.set(cur[22], 0.012, cur[23]);
}
function frame(ms) {
  requestAnimationFrame(frame); if (mode === 'stuck') return; const dt = Math.min(0.05, (ms - lastT) / 1000 || 0.016); lastT = ms; advance(dt); post.render(time);
  if (document.hidden || Q.has('q')) return; if (dt > 0.024) { slow++; good = 0; } else if (++good > 60) slow = Math.max(0, slow - 1), good = 0; // step quality down until it runs smoothly
  if (slow > 45) { slow = 0; if (pr > 1) { pr = Math.max(1, pr * 0.75); resize(); } else if (!lite) { lite = true; world.lite(); } else if (post.ao.enabled) post.ao.enabled = false; else if (pr > 0.65) { pr *= 0.85; resize(); } }
}

(async () => {
  starting(!hi); progress(0.05, 'Rolling the court'); const wasm = await WebAssembly.instantiate(await (await fetch('assets/tennis.wasm')).arrayBuffer(), { wasi_snapshot_preview1: new Proxy({}, { get: () => () => 0 }) }); sim = wasm.instance.exports; sim._initialize?.(); view = new Float32Array(sim.memory.buffer, sim.tn_view(), 160);
  [roster, motion, strokes] = await Promise.all(['roster', 'motion', 'strokes'].map(async (n) => (await fetch(`assets/${n}.json`)).json())); strokes = loadStrokes(strokes); progress(0.2, 'Players are warming up');
  keysHelp(); if (Q.has('venue')) $('#venue').value = Q.get('venue');
  const first = Q.has('t') ? (Q.get('p') ?? 'velasco,arato').split(',') : [ORDER[0]]; let n = 0; const up = (p) => p.then(() => progress(0.2 + ++n * 0.65 / (first.length + 2)));
  await Promise.all([up(loadArena().then((a) => { arena = a; })).then(() => up(getVenue($('#venue').value))), ...first.map((id) => up(getChar(id)))]);
  progress(0.9, 'Letting the crowd in'); await new Promise((r) => setTimeout(r, 30));
  if (Q.has('t')) { // reproducible stills for review: ?t=seconds&p=a,b&venue=clay&seed=3
    const [p0, p1] = (Q.get('p') ?? 'velasco,arato').split(','); if (Q.get('t') === 'menu') { menuPick = ORDER.indexOf(p0); menu(); for (let i = 0; i < 90; i++) advance(1 / 60); } else { startMatch({ mode: Q.get('mode') ?? 'demo', p0, p1, venue: Q.get('venue') ?? 'clay', skill: 0.7, games: 2, seed: +(Q.get('seed') ?? 3) }); const N = +Q.get('t') * 60; for (let i = 0; i < N; i++) advance(1 / 60); }
    if (Q.has('strip')) { // contact sheet: strip=count,seconds between frames; cam follows the chosen player
      const [n, gap] = Q.get('strip').split(',').map(Number), cols = +(Q.get('cols') ?? 6), sheet = document.createElement('canvas'), g = sheet.getContext('2d'); sheet.width = innerWidth * cols; sheet.height = innerHeight * Math.ceil(n / cols); sheet.id = 'sheet';
      for (let i = 0; i < n; i++) { for (let k = 0; k < Math.round(gap * 120); k++) advance(1 / 120); aimCam(); post.render(1); g.drawImage(renderer.domElement, (i % cols) * innerWidth, Math.floor(i / cols) * innerHeight, innerWidth, innerHeight); }
      document.body.replaceChildren(sheet); sheet.style.cssText = 'position:static;width:auto;height:auto'; document.body.style.cssText = document.documentElement.style.cssText = 'height:auto;overflow:visible'; document.title = 'ready'; return;
    }
    aimCam();
    $('#load').hidden = true; $('#cut').style.opacity = 0; post.render(1); document.title = 'ready'; return;
  }
  menu(); requestAnimationFrame(frame); progress(1); $('#load').style.opacity = 0; setTimeout(() => { if (mode !== 'stuck') $('#load').hidden = true; }, 650); watch();
  if (hi) for (const id of ORDER) { await getChar(id).catch(() => {}); await new Promise((r) => setTimeout(r, 300)); } // the rest quietly, while the menu is up
})().catch(failed);
