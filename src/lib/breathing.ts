/**
 * Breathing rate from the phone's accelerometer, with the phone resting flat on the chest or belly
 * for about 30 seconds while the person lies back and breathes normally. Each breath tilts and lifts
 * the phone a tiny bit, so the pull of gravity on its three axes rises and falls with every breath.
 *
 * Steps: find the axis that moves the most (principal component of the three axes), band-pass it
 * to 0.1–0.7 Hz (6 to 42 breaths a minute, forward and back so peaks don't shift), then count peaks
 * at least 1.3 seconds apart. Pure: no phone needed, so scripts/sensor-camera-selftest.ts tests it.
 * A wellness check, not a medical device.
 */
export type Accel = { t: number; x: number; y: number; z: number };
export type BreathResult = { rate: number; breaths: number; quality: number };

/** The slowest and fastest breathing we try to count, in breaths a minute. */
export const BREATH_MIN = 6;
export const BREATH_MAX = 42;

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

/** Second-order Butterworth low- or high-pass (RBJ audio cookbook), Q = 1/√2. */
function biquad(kind: 'low' | 'high', fc: number, fs: number): Biquad {
  const w = (2 * Math.PI * fc) / fs;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b1 = kind === 'low' ? 1 - cos : -(1 + cos);
  const b0 = kind === 'low' ? (1 - cos) / 2 : (1 + cos) / 2;
  return { b0: b0 / a0, b1: b1 / a0, b2: b0 / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
}

function run(f: Biquad, xs: number[]): number[] {
  const out = new Array<number>(xs.length);
  let x1 = xs[0] ?? 0;
  let x2 = x1;
  // Start in a steady state at the first value, so the edges don't ring.
  const steady = (f.b0 + f.b1 + f.b2) / (1 + f.a1 + f.a2);
  let y1 = x1 * steady;
  let y2 = y1;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    const y = f.b0 * x + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
    out[i] = y;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
  return out;
}

/** Zero-phase filter: forward, then backward. */
const filtfilt = (f: Biquad, xs: number[]) => run(f, run(f, xs).reverse()).reverse();

/** Band-pass 0.1–0.7 Hz by default. Exported for the self-test. */
export function bandPass(xs: number[], fs: number, low = BREATH_MIN / 60, high = BREATH_MAX / 60): number[] {
  if (xs.length < 4) return xs.slice();
  const mean = xs.reduce((a, v) => a + v, 0) / xs.length;
  const centered = xs.map((v) => v - mean);
  return filtfilt(biquad('low', Math.min(high, fs / 2.5), fs), filtfilt(biquad('high', low, fs), centered));
}

/** The one direction the phone moves the most: the main axis of the three (power iteration on the 3×3 covariance). */
export function mainAxis(s: Accel[]): number[] {
  const n = s.length;
  const m = [0, 0, 0];
  for (const p of s) {
    m[0] += p.x / n;
    m[1] += p.y / n;
    m[2] += p.z / n;
  }
  const C = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (const p of s) {
    const d = [p.x - m[0], p.y - m[1], p.z - m[2]];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += (d[i] * d[j]) / n;
  }
  let v = [1, 1, 1];
  for (let k = 0; k < 30; k++) {
    const w = [0, 1, 2].map((i) => C[i][0] * v[0] + C[i][1] * v[1] + C[i][2] * v[2]);
    const len = Math.hypot(w[0], w[1], w[2]);
    if (!len) break;
    v = w.map((x) => x / len);
  }
  return s.map((p) => (p.x - m[0]) * v[0] + (p.y - m[1]) * v[1] + (p.z - m[2]) * v[2]);
}

/** Peaks in `w` at least `minGap` seconds apart and higher than `thresh`. Returns sample indexes. */
function peaks(w: number[], t: number[], thresh: number, minGap: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < w.length - 1; i++) {
    if (w[i] > thresh && w[i] >= w[i - 1] && w[i] > w[i + 1]) {
      const last = out.at(-1);
      if (last == null || t[i] - t[last] >= minGap) out.push(i);
      else if (w[i] > w[last]) out[out.length - 1] = i; // keep the taller of two close peaks
    }
  }
  return out;
}

/** Normalized autocorrelation of `w` at `lag` samples (1 = repeats exactly). Exported for the self-test. */
export function autocorr(w: number[], lag: number): number {
  if (lag <= 0 || lag >= w.length) return 0;
  let num = 0;
  let a = 0;
  let b = 0;
  for (let i = 0; i + lag < w.length; i++) {
    num += w[i] * w[i + lag];
    a += w[i] * w[i];
    b += w[i + lag] * w[i + lag];
  }
  return a && b ? num / Math.sqrt(a * b) : 0;
}

/**
 * One cough, or the hand letting go of the phone, is far bigger than any breath and used to spoil the whole check.
 * Moments more than 4 usual spreads (median-based) from the middle, with a little around them, are bridged with a
 * straight line. Breathing never reaches that limit; steady big movement (walking) raises the spread, so it stays and
 * is refused. More than a quarter of the recording like that: nothing is hidden, and the check fails.
 */
function calm(s: Accel[], fs: number): Accel[] {
  const mid = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
  const bad = new Array<boolean>(s.length).fill(false);
  const pad = Math.round(0.3 * fs);
  for (const k of ['x', 'y', 'z'] as const) {
    const m = mid(s.map((p) => p[k]));
    const limit = 4 * 1.4826 * mid(s.map((p) => Math.abs(p[k] - m)));
    if (!(limit > 0)) continue;
    s.forEach((p, i) => {
      if (Math.abs(p[k] - m) > limit) for (let j = Math.max(0, i - pad); j <= Math.min(s.length - 1, i + pad); j++) bad[j] = true;
    });
  }
  const n = bad.filter(Boolean).length;
  if (!n || n > s.length / 4) return s;
  return s.map((p, i) => {
    if (!bad[i]) return p;
    let a = i;
    let b = i;
    while (a >= 0 && bad[a]) a--;
    while (b < s.length && bad[b]) b++;
    const l = s[a] ?? s[b];
    const r = s[b] ?? s[a];
    const f = r.t > l.t ? (p.t - l.t) / (r.t - l.t) : 0;
    return { t: p.t, x: l.x + (r.x - l.x) * f, y: l.y + (r.y - l.y) * f, z: l.z + (r.z - l.z) * f };
  });
}

/**
 * Breaths a minute from accelerometer samples (t in seconds, x/y/z in g). Needs at least 20 seconds.
 * null when there is no clear, steady rhythm (moving around, phone not on the body).
 * quality (0–1): how even the gaps between breaths are.
 */
export function breathingRate(samples: Accel[]): BreathResult | null {
  if (samples.length < 40) return null;
  const all = [...samples].sort((a, b) => a.t - b.t);
  const span = all.at(-1)!.t - all[0].t;
  if (span < 20) return null;
  const fs = (all.length - 1) / span;
  if (fs < 4) return null;
  const s = calm(all, fs);
  // Big movement (walking, picking the phone up) swamps breathing: refuse instead of guessing.
  const mags = s.map((p) => Math.hypot(p.x, p.y, p.z));
  const mMean = mags.reduce((a, v) => a + v, 0) / mags.length;
  const mSd = Math.sqrt(mags.reduce((a, v) => a + (v - mMean) ** 2, 0) / mags.length);
  if (mSd > 0.15) return null;
  const w = bandPass(mainAxis(s), fs);
  const t = s.map((p) => p.t);
  // Skip the first and last 1.5 seconds, where the filter is least sure.
  const edge = Math.round(1.5 * fs);
  const inner = w.slice(edge, w.length - edge);
  const tIn = t.slice(edge, t.length - edge);
  const sd = Math.sqrt(inner.reduce((a, v) => a + v * v, 0) / Math.max(1, inner.length));
  if (sd < 1e-4) return null; // flat: the phone is on a table, not a chest
  const idx = peaks(inner, tIn, 0.3 * sd, 60 / BREATH_MAX);
  if (idx.length < 3) return null;
  const gaps = idx.slice(1).map((k, i) => tIn[k] - tIn[idx[i]]);
  const sorted = [...gaps].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)];
  const steady = gaps.filter((g) => Math.abs(g - med) / med < 0.35).length / gaps.length;
  // Average over the whole run of breaths, which is steadier than the median for short records.
  const mean = (tIn[idx.at(-1)!] - tIn[idx[0]]) / (idx.length - 1);
  const rate = Math.round(60 / mean);
  if (rate < BREATH_MIN || rate > BREATH_MAX) return null;
  // Real breathing repeats itself: the wave one breath later looks like the wave now. Random jiggle doesn't.
  const rhythm = autocorr(inner, Math.round(mean * fs));
  if (rhythm < 0.4) return null;
  return { rate, breaths: idx.length, quality: Math.round(Math.min(steady, rhythm) * 100) / 100 };
}
