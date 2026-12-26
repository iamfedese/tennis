// Everything you hear is synthesised: strings, felt on clay, shoes, and a crowd that breathes.
let ac, out, room, noise, murmur, claps, clapLevel = 0, on = true;
const rnd = Math.random;
export function startAudio() {
  if (ac) { ac.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  ac = new AC(); out = ac.createDynamicsCompressor(); out.threshold.value = -14; const g = ac.createGain(); g.gain.value = 0.85; out.connect(g).connect(ac.destination);
  noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate); noise.getChannelData(0).forEach((_, i, a) => { a[i] = rnd() * 2 - 1; });
  // stadium impulse: early slap from the stands, then a long soft tail
  const ir = ac.createBuffer(2, ac.sampleRate * 1.6, ac.sampleRate); for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); let lp = 0; for (let i = 0; i < d.length; i++) { const t = i / ac.sampleRate; lp += ((rnd() * 2 - 1) - lp) * (0.5 * Math.exp(-t * 2.5) + 0.05); d[i] = lp * Math.exp(-t * 4.2) * (t > 0.045 ? 1 : 0.05) * 0.7; } }
  room = ac.createConvolver(); room.buffer = ir; const rg = ac.createGain(); rg.gain.value = 0.5; room.connect(rg).connect(out);
  const src = ac.createBufferSource(); src.buffer = noise; src.loop = true; const b1 = ac.createBiquadFilter(); b1.type = 'bandpass'; b1.frequency.value = 480; b1.Q.value = 0.5; murmur = ac.createGain(); murmur.gain.value = 0.02; src.connect(b1).connect(murmur).connect(out); src.start(); murmur.f = b1;
  // applause: thousands of short claps rendered into a loop
  const cb = ac.createBuffer(2, ac.sampleRate * 3, ac.sampleRate); for (let c = 0; c < 2; c++) { const d = cb.getChannelData(c); for (let k = 0; k < 2600; k++) { const at = (rnd() * d.length) | 0, a = 0.03 + rnd() ** 3 * 0.22, f = 700 + rnd() * 1500, len = 0.006 + rnd() * 0.012; for (let i = 0; i < len * 5 * ac.sampleRate; i++) { const t = i / ac.sampleRate; d[(at + i) % d.length] += a * Math.exp(-t / len) * (Math.sin(t * f * 6.283) * 0.5 + (rnd() * 2 - 1) * 0.6); } } }
  const cs = ac.createBufferSource(); cs.buffer = cb; cs.loop = true; claps = ac.createGain(); claps.gain.value = 0; cs.connect(claps).connect(out); cs.start();
}
export const setSound = (v) => { on = v; if (ac) v ? ac.resume() : ac.suspend(); };
function burst(t, freq, q, dur, vol, type = 'bandpass', pan = 0, wet = 0.5) {
  const s = ac.createBufferSource(); s.buffer = noise; const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const g = ac.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  const p = ac.createStereoPanner(); p.pan.value = Math.max(-0.7, Math.min(0.7, pan)); s.connect(f).connect(g).connect(p); p.connect(out); const w = ac.createGain(); w.gain.value = wet; p.connect(w).connect(room); s.start(t, rnd() * 1.5, dur + 0.05);
}
function tone(t, f0, f1, dur, vol, type = 'sine', pan = 0) { const o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur); const g = ac.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); const p = ac.createStereoPanner(); p.pan.value = Math.max(-0.7, Math.min(0.7, pan)); o.connect(g).connect(p); p.connect(out); p.connect(room); o.start(t); o.stop(t + dur + 0.02); }
const go = () => ac && on && ac.state === 'running';
export const sfx = {
  hit(speed, x, z, slice, sweet) { if (!go()) return; const t = ac.currentTime, v = (0.35 + speed / 60) * (z > 0 ? 1 : 0.62), p = x / 9; burst(t, 1500 + speed * 22, 0.9, 0.05, v * 1.1, 'bandpass', p); tone(t, 420 + speed * 5, 180, 0.07, v * 0.8, 'triangle', p); tone(t, 150, 70, 0.09, v * 0.7, 'sine', p); if (sweet) tone(t, 1150, 1050, 0.12, v * 0.16, 'sine', p); if (slice) burst(t, 4200, 0.7, 0.13, v * 0.3, 'bandpass', p); },
  bounce(speed, x, z, hard) { if (!go()) return; const t = ac.currentTime, v = 0.16 + Math.min(speed, 30) / 90; burst(t, hard ? 900 : 480, 0.8, hard ? 0.05 : 0.09, v * (z > 0 ? 1 : 0.6), 'bandpass', x / 9, 0.3); tone(t, hard ? 210 : 140, 80, 0.06, v * 0.6, 'sine', x / 9); },
  net(v) { if (!go()) return; burst(ac.currentTime, 260, 1.2, 0.22, 0.35 * v + 0.1, 'bandpass'); tone(ac.currentTime, 95, 60, 0.2, 0.3 * v); },
  step(x, z, hard, slide) { if (!go()) return; const t = ac.currentTime, v = z > 0 ? 1 : 0.45; if (hard && slide) tone(t, 1700 + rnd() * 700, 1300 + rnd() * 900, 0.09, 0.05 * v, 'sawtooth', x / 9); burst(t, hard ? 700 : 1500, 0.6, slide ? 0.3 : 0.05, (slide ? 0.16 : 0.07) * v, 'bandpass', x / 9, 0.15); },
  effort(x, f, v) { if (!go()) return; const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain(); o.type = 'sawtooth'; const b = f ? 330 : 165; o.frequency.setValueAtTime(b * 1.1, t); o.frequency.exponentialRampToValueAtTime(b * 0.78, t + 0.2); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.10 * v, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22); for (const [q, a] of [[620, 1], [1150, 0.6]]) { const k = ac.createBiquadFilter(); k.type = 'bandpass'; k.frequency.value = q * (f ? 1.18 : 1); k.Q.value = 6; const h = ac.createGain(); h.gain.value = a * 3; o.connect(k).connect(h).connect(g); } g.connect(out); g.connect(room); o.start(t); o.stop(t + 0.25); burst(t, 1500, 0.6, 0.16, 0.04 * v); },
  gasp() { if (!go()) return; burst(ac.currentTime, 700, 0.8, 0.7, 0.16, 'bandpass', 0, 0.8); },
  roar(v) { if (!go()) return; clapLevel = Math.max(clapLevel, v); burst(ac.currentTime, 900, 0.5, 1.6, 0.22 * v, 'bandpass', 0, 0.9); },
  ui() { if (!go()) return; tone(ac.currentTime, 640, 820, 0.05, 0.08, 'triangle'); },
};
export function crowdAudio(dt, tension) { if (!go()) return; clapLevel = Math.max(0, clapLevel - dt * 0.24); claps.gain.value = clapLevel ** 1.5 * 0.55; murmur.gain.value += ((0.045 - 0.032 * tension) - murmur.gain.value) * Math.min(1, dt * 2); }
