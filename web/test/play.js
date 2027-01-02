// Plays a match with computer players and animates both bodies, without the rest of the game. Used by motion.mjs and dev-anim.html.
import * as THREE from 'three';
import { Animator, GRIP_TO_SWEET } from '../src/anim.js';
export const V = (x, y, z) => new THREE.Vector3(x, y, z);
const PH = ['Free', 'Armed', 'Commit', 'Follow', 'Dive', 'GetUp', 'ServeReady', 'Toss'], ST = ['Forehand', 'Backhand', 'Overhead'];
export const KIND = 'topspin slice lob drop volley smash serve dive'.split(' ');
export function play({ wasm, chars, motion, strokes, seconds, seed, surface, onFrame, steer = false, stopped = () => false }) {
  wasm.tn_init(seed, surface, 6, 3, steer ? 0 : 1, 1, 0.7, 0.7); let tick = 0;
  // the players were on screen before the match, as in the menu: their bodies are not at rest
  for (const c of chars) { const a = new Animator(c, motion, strokes), s = { x: 0, z: 9, vx: 0, vz: 0, side: 1, phase: 'Free', phaseT: 0, ttc: 0, contact: V(0, 0, 0), stroke: 'Forehand', button: 1, mood: 0, idle: true }; for (let i = 0; i < 9; i++) a.update(1 / 60, s, V(0, 1, 0)); }
  const view = new Float32Array(wasm.memory.buffer, wasm.tn_view(), 100), an = chars.map((c) => new Animator(c, motion, strokes)), snap = [{}, {}]; let seen = view[7]; const prev = new Float32Array(100), ball = V();
  for (let f = 0; f < seconds * 60 && !stopped(); f++) {
    const hits = [], cut = [0, 0];
    for (let k = 0; k < 2; k++) {
      prev.set(view); if (steer) wasm.tn_input(0, [1, 0, -1, 1, -1, 0, 1][Math.floor(tick / 50) % 7], [0, 1, 0, 0, -1, 0, 1][Math.floor(tick / 65) % 7], tick % 170 < 8 ? 1 : 0); tick++; wasm.tn_step(1); // steer: player 0 fidgets like a person
      for (const i of [0, 1]) if (Math.hypot(view[40 + i * 30] - prev[40 + i * 30], view[41 + i * 30] - prev[41 + i * 30]) > 0.6) { an[i].resetFeet(); cut[i] = 1; }
      for (; seen < view[7]; seen++) if (wasm.tn_event_type(seen) === 1) { const i = wasm.tn_event_f(0); an[i].onHit(); an[1 - i].onOpponentHit(); hits.push({ i, kind: wasm.tn_event_f(1), p: V(wasm.tn_event_f(3), wasm.tn_event_f(4), wasm.tn_event_f(5)), k }); }
    }
    const b = view; ball.set(b[8], b[9], b[10]);
    for (const i of [0, 1]) {
      const o = 40 + i * 30, s = snap[i], side = i ? -1 : 1;
      Object.assign(s, { x: b[o], z: b[o + 1], vx: b[o + 2], vz: b[o + 3], side, phase: PH[b[o + 4]], phaseT: b[o + 5], stroke: ST[b[o + 7]], charge: b[o + 8], ttc: b[o + 13], button: b[o + 20], stanceX: b[o + 18], stanceZ: b[o + 19] });
      s.toServe = b[1] === 0 && b[30] === i; s.contact = (s.contact ?? V()).set(b[o + 10], b[o + 11], b[o + 12]);
      s.volley = b[20] === 0 && !b[21] && b[17] && side * s.contact.z < side * b[23] - 0.25 && s.stroke !== 'Overhead'; if (s.phase === 'Commit' && s.was === 'Commit') s.volley = s.v0; s.v0 = s.volley; s.was = s.phase;
      s.soon = b[o + 21] ? { ttc: b[o + 22], stroke: ST[b[o + 23]], volley: !!b[o + 27], contact: V(b[o + 24], b[o + 25], b[o + 26]) } : null;
      if (s.phase === 'Toss') { const t = s.ttc; s.serveContact = (s.serveContact ?? V()).set(ball.x + b[11] * t, ball.y + b[12] * t - 4.9 * t * t, ball.z + b[13] * t); }
      const over = (b[1] === 3 && b[4] >= 0) || b[1] === 4; s.mood = over && b[2] > 0.45 ? (b[4] === i ? 1 : -1) : 0; s.idle = false;
      an[i].update(1 / 60, s, ball);
    }
    { const sv = b[30], c = sv ? 1 : -1; if (b[18] && !(snap[sv].phase === 'Toss' && b[17])) { an[sv].ballHeld(ball); ball.x = snap[sv].x + ball.x * c; ball.z = snap[sv].z + ball.z * c; } }
    onFrame({ f, an, chars, snap, ball, hits, cut, view });
  }
}
export { THREE, GRIP_TO_SWEET };
