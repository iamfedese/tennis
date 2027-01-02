// Recorded tennis: every stroke, serve and ready stance is a real player's whole body, 100 pictures a second.
// A pose is a flat array that does not depend on the skeleton it will be shown on. See tools/motion/build_strokes.py.
export const N = 51, HIPS = 3, CHEST = 7, HEAD = 11, RACKET = 15, ARM = { Left: 19, Right: 25 }, KNEE = { Left: 31, Right: 34 }, FOOT = { Left: 37, Right: 42 }, TWO = 47, GRIP = 48, DOWN = { Left: 49, Right: 50 };
const QU = [CHEST, HEAD, RACKET], DU = [19, 22, 25, 28], DL = [31, 34];

const lerpQ = (a, b, o, t) => { let d = a[o] * b[o] + a[o + 1] * b[o + 1] + a[o + 2] * b[o + 2] + a[o + 3] * b[o + 3]; const s = d < 0 ? -1 : 1; d = 0; for (let i = o; i < o + 4; i++) { a[i] += (b[i] * s - a[i]) * t; d += a[i] * a[i]; } d = 1 / Math.sqrt(d || 1); for (let i = o; i < o + 4; i++) a[i] *= d; };
const lerpD = (a, b, o, t) => { let d = 0; for (let i = o; i < o + 3; i++) { a[i] += (b[i] - a[i]) * t; d += a[i] * a[i]; } d = 1 / Math.sqrt(d || 1); for (let i = o; i < o + 3; i++) a[i] *= d; };
const lerpA = (a, b, o, t) => { let d = b[o] - a[o]; d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI; a[o] += d * t; };

export const pose = () => { const p = new Float64Array(N); for (const q of [HIPS, CHEST, HEAD, RACKET]) p[q + 3] = 1; for (const d of [19, 22, 25, 28]) p[d + 1] = -1; for (const d of DL) p[d + 2] = 1; p[2] = 1; return p; };

// Blend a toward b, upper and lower body separately.
export function mix(a, b, tu, tl = tu) {
  if (tu > 0) { for (const q of QU) lerpQ(a, b, q, tu); for (const d of DU) lerpD(a, b, d, tu); a[TWO] += (b[TWO] - a[TWO]) * tu; a[GRIP] += (b[GRIP] - a[GRIP]) * tu; }
  if (tl > 0) { a[0] += (b[0] - a[0]) * tl; a[1] += (b[1] - a[1]) * tl; a[2] += (b[2] - a[2]) * tl; lerpQ(a, b, HIPS, tl); for (const d of DL) lerpD(a, b, d, tl); for (const f of [37, 42]) { for (let i = 0; i < 3; i++) a[f + i] += (b[f + i] - a[f + i]) * tl; lerpA(a, b, f + 3, tl); a[f + 4] += (b[f + 4] - a[f + 4]) * tl; } a[49] += (b[49] - a[49]) * tl; a[50] += (b[50] - a[50]) * tl; }
  return a;
}

class Clip {
  constructor(c, rate, scale) {
    Object.assign(this, { kind: c.kind, take: c.take, t0: c.t0, n: c.n, loop: !!c.loop, release: c.release ?? 0, rate, t1: c.t0 + (c.n - 1) / rate, length: c.n / rate });
    const raw = atob(c.data), b = new Uint8Array(raw.length); for (let i = 0; i < b.length; i++) b[i] = raw.charCodeAt(i);
    const q = new Int16Array(b.buffer), d = this.d = new Float32Array(c.n * N);
    for (let f = 0; f < c.n; f++) { for (let i = 0; i < 49; i++) d[f * N + i] = q[f * 50 + i] / scale; const k = Math.round(q[f * 50 + 49] * 1000 / scale); d[f * N + 49] = k & 1; d[f * N + 50] = k >> 1; }
  }
  sample(t, out) {
    let f = (t - this.t0) * this.rate; const n = this.n;
    if (this.loop) f = ((f % n) + n) % n; else f = Math.min(n - 1, Math.max(0, f));
    const i = Math.floor(f), j = this.loop ? (i + 1) % n : Math.min(n - 1, i + 1), u = f - i, d = this.d, a = i * N, b = j * N;
    for (let k = 0; k < N; k++) out[k] = d[a + k] + (d[b + k] - d[a + k]) * u;
    for (const q of [HIPS, CHEST, HEAD, RACKET]) { let s = 0, w = 0; for (let k = 0; k < 4; k++) s += d[a + q + k] * d[b + q + k]; s = s < 0 ? -1 : 1; for (let k = 0; k < 4; k++) { const v = d[a + q + k] * (1 - u) + d[b + q + k] * u * s; out[q + k] = v; w += v * v; } w = 1 / Math.sqrt(w || 1); for (let k = 0; k < 4; k++) out[q + k] *= w; }
    return out;
  }
}

export function loadStrokes(json) {
  const by = {};
  for (const c of json.clips) (by[c.kind] ??= []).push(new Clip(c, json.rate, json.scale));
  return by;
}
