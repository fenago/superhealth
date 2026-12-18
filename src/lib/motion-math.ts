/**
 * Phone checks math: walking speed and balance (tools/gait.tsx), reaction time (tools/reaction.tsx) and
 * heart rate recovery after the 6-minute walk (tools/walk-test.tsx). Pure: no phone APIs, so
 * scripts/motion-checks-selftest.ts can check it with bun on made-up signals.
 *
 * Walking: the accelerometer (in g) while the phone rides in a pocket or hand. We resample to an even
 * 50 Hz grid, take the size of the acceleration (so it doesn't matter which way the phone points), remove
 * gravity (the mean) and smooth it. Each step is a bump. The autocorrelation of that signal has a peak at
 * one step (Ad1) and another at one stride, two steps (Ad2) (Moe-Nilssen and Helbostad, 2004): the step
 * lag gives cadence, Ad1 is step regularity, Ad1/Ad2 is step symmetry. Speed is cadence times step length,
 * and step length is about 41.4% of height, or the walked distance over the time when the person gives one.
 *
 * Balance: the phone held flat to the chest. Gravity is the mean direction; the sway is the acceleration
 * left in the two directions across it, smoothed to the slow band where body sway sits. The score is its
 * root-mean-square in milli-g (lower is steadier); the area is the 95% ellipse of those points.
 *
 * Education only. These measure movement, not why. Never a diagnosis.
 */

export type Sample = { t: number; x: number; y: number; z: number };

/** The even rate every signal is resampled to, in Hz. */
export const RATE_HZ = 50;
/** Below this measured rate a step or a sway can't be followed. */
export const MIN_RATE_HZ = 15;
/** Step length as a share of height, for walking (a common rule of thumb). */
export const STEP_OF_HEIGHT = 0.414;
/** When no height is saved: a middle adult height. */
export const DEFAULT_HEIGHT_CM = 170;
/** Walking slower than this is a known fall-risk sign (worth mentioning to a doctor, never a diagnosis). */
export const SLOW_GAIT_MS = 0.8;
/** A drop smaller than this in the first minute after exercise is worth mentioning to a doctor. */
export const LOW_HRR_BPM = 12;

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
export const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

/** Measured sample rate, in Hz (from the median gap, so a hiccup doesn't skew it). */
export function measuredRate(samples: Sample[]): number {
  const s = [...samples].sort((a, b) => a.t - b.t);
  const gaps: number[] = [];
  for (let i = 1; i < s.length; i++) if (s[i].t > s[i - 1].t) gaps.push(s[i].t - s[i - 1].t);
  const g = median(gaps);
  return g > 0 ? 1000 / g : 0;
}

/** Each axis on an even grid at `rate` Hz (linear in between). Samples are in ms. */
export function resample(samples: Sample[], rate = RATE_HZ): { x: number[]; y: number[]; z: number[]; seconds: number } {
  const s = [...samples].filter((p) => Number.isFinite(p.t) && Number.isFinite(p.x + p.y + p.z)).sort((a, b) => a.t - b.t);
  if (s.length < 2) return { x: [], y: [], z: [], seconds: 0 };
  const t0 = s[0].t;
  const seconds = (s[s.length - 1].t - t0) / 1000;
  const n = Math.floor(seconds * rate) + 1;
  const x: number[] = [];
  const y: number[] = [];
  const z: number[] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + (i * 1000) / rate;
    while (j < s.length - 2 && s[j + 1].t < t) j++;
    const a = s[j];
    const b = s[j + 1];
    const f = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
    x.push(a.x + (b.x - a.x) * f);
    y.push(a.y + (b.y - a.y) * f);
    z.push(a.z + (b.z - a.z) * f);
  }
  return { x, y, z, seconds };
}

/** Centered moving average over `w` samples (edges use what's there). */
export function smooth(xs: number[], w: number): number[] {
  if (w <= 1) return [...xs];
  const h = Math.floor(w / 2);
  const out: number[] = [];
  for (let i = 0; i < xs.length; i++) {
    let sum = 0;
    let k = 0;
    for (let j = Math.max(0, i - h); j <= Math.min(xs.length - 1, i + h); j++) {
      sum += xs[j];
      k++;
    }
    out.push(sum / k);
  }
  return out;
}

/** Remove the straight-line drift. */
export function detrend(xs: number[]): number[] {
  const n = xs.length;
  if (n < 2) return xs.map(() => 0);
  const mx = (n - 1) / 2;
  const my = mean(xs);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - mx) * (xs[i] - my);
    den += (i - mx) * (i - mx);
  }
  const b = den ? num / den : 0;
  return xs.map((v, i) => v - (my + b * (i - mx)));
}

/** Unbiased, normalized autocorrelation for lags 0..maxLag (r[0] = 1). */
export function autocorr(xs: number[], maxLag: number): number[] {
  const m = mean(xs);
  const d = xs.map((v) => v - m);
  const n = d.length;
  const v0 = d.reduce((a, b) => a + b * b, 0) / n;
  const out: number[] = [];
  for (let k = 0; k <= Math.min(maxLag, n - 2); k++) {
    let s = 0;
    for (let i = 0; i + k < n; i++) s += d[i] * d[i + k];
    out.push(v0 > 0 ? s / (n - k) / v0 : 0);
  }
  return out;
}

/** The highest local peak of r between lags lo and hi (inclusive), with a sub-sample lag (parabola). */
function peakIn(r: number[], lo: number, hi: number): { lag: number; value: number } | null {
  let best: { i: number; v: number } | null = null;
  for (let i = Math.max(1, lo); i <= Math.min(hi, r.length - 2); i++) {
    if (r[i] >= r[i - 1] && r[i] >= r[i + 1] && (!best || r[i] > best.v)) best = { i, v: r[i] };
  }
  if (!best) return null;
  const a = r[best.i - 1];
  const b = r[best.i];
  const c = r[best.i + 1];
  const den = a - 2 * b + c;
  const off = den ? clamp((0.5 * (a - c)) / den, -0.5, 0.5) : 0;
  return { lag: best.i + off, value: b };
}

/* ---------------- walking ---------------- */

export type GaitResult = {
  ok: boolean;
  /** short: under the time needed; slow: phone rate too low; still: no walking seen; irregular: no clear step rhythm. */
  problem?: 'short' | 'slow' | 'still' | 'irregular';
  rateHz: number;
  /** Seconds of walking used. */
  seconds: number;
  /** Steps counted (bumps). */
  steps: number;
  /** Steps a minute, from the step rhythm. */
  cadence: number;
  /** Step regularity, 0–100 (Ad1, how alike one step is to the next). */
  regularity: number;
  /** Step symmetry, 0–100 (Ad1 / Ad2, left steps against right), or null when no stride peak. */
  symmetry: number | null;
  /** Step length used, in meters. */
  stepM: number;
  /** Walking speed, in meters a second. */
  speedMs: number;
  /** Whether speed came from a walked distance (true) or height (false). */
  fromDistance: boolean;
};

const NO_GAIT = (rateHz: number, seconds: number, problem: GaitResult['problem']): GaitResult => ({ ok: false, problem, rateHz, seconds, steps: 0, cadence: 0, regularity: 0, symmetry: null, stepM: 0, speedMs: 0, fromDistance: false });

/**
 * Walking from accelerometer samples (ms, g). `heightCm` sets step length when there is no distance;
 * `distanceM` (walked from start to stop) gives speed directly. `trimSec` drops the first seconds (getting
 * going) from the rhythm; speed over a distance uses the whole time.
 */
export function analyzeGait(samples: Sample[], opts: { heightCm?: number; distanceM?: number; trimSec?: number; minSeconds?: number } = {}): GaitResult {
  const rateHz = measuredRate(samples);
  const { x, y, z, seconds } = resample(samples);
  const minSeconds = opts.minSeconds ?? 6;
  if (seconds < minSeconds) return NO_GAIT(rateHz, seconds, 'short');
  if (rateHz < MIN_RATE_HZ) return NO_GAIT(rateHz, seconds, 'slow');
  const trim = Math.min(Math.round((opts.trimSec ?? 0) * RATE_HZ), Math.max(0, x.length - 4 * RATE_HZ));
  const mag = x.map((_, i) => Math.sqrt(x[i] ** 2 + y[i] ** 2 + z[i] ** 2)).slice(trim);
  const m = mean(mag);
  // ~0.1 s twice: keeps the 1–3 Hz step bumps, drops buzz.
  const sig = smooth(smooth(mag.map((v) => v - m), 5), 5);
  const sd = Math.sqrt(mean(sig.map((v) => v * v)));
  if (sd < 0.02) return NO_GAIT(rateHz, seconds, 'still');
  const r = autocorr(sig, Math.round(2.6 * RATE_HZ));
  // One step takes 0.33–1.2 s (180 to 50 steps a minute). The strongest rhythm may be a stride or two
  // (a limp makes left and right steps differ), so the step is the first clear peak, not the biggest.
  const top = peakIn(r, Math.round(0.33 * RATE_HZ), Math.round(2.4 * RATE_HZ));
  if (!top || top.value < 0.15) return NO_GAIT(rateHz, seconds, 'irregular');
  const lo = Math.round(0.33 * RATE_HZ);
  const hi = Math.round(1.2 * RATE_HZ);
  let step: { lag: number; value: number } | null = null;
  for (let i = lo; i <= hi && !step; i++) {
    const p = peakIn(r, i, i);
    if (p && p.value >= Math.max(0.15, 0.4 * top.value)) step = p;
  }
  if (!step) return NO_GAIT(rateHz, seconds, 'irregular');
  const stride = peakIn(r, Math.round(step.lag * 1.6), Math.round(step.lag * 2.4));
  const stepSec = step.lag / RATE_HZ;
  const cadence = 60 / stepSec;
  // Steps: bumps above half the spread, at least 60% of a step apart.
  const gap = Math.max(1, Math.floor(step.lag * 0.6));
  let steps = 0;
  let last = -gap;
  for (let i = 1; i < sig.length - 1; i++) {
    if (sig[i] > 0.5 * sd && sig[i] >= sig[i - 1] && sig[i] > sig[i + 1] && i - last >= gap) {
      steps++;
      last = i;
    }
  }
  const used = sig.length / RATE_HZ;
  const heightM = (opts.heightCm && opts.heightCm > 90 && opts.heightCm < 250 ? opts.heightCm : DEFAULT_HEIGHT_CM) / 100;
  const fromDistance = !!opts.distanceM && opts.distanceM > 0;
  const stepCount = (cadence * seconds) / 60;
  const speedMs = fromDistance ? (opts.distanceM as number) / seconds : (cadence / 60) * heightM * STEP_OF_HEIGHT;
  const stepM = fromDistance ? (opts.distanceM as number) / Math.max(1, stepCount) : heightM * STEP_OF_HEIGHT;
  return {
    ok: true,
    rateHz,
    seconds: round1(fromDistance ? seconds : used),
    steps,
    cadence: Math.round(cadence),
    regularity: Math.round(clamp(step.value, 0, 1) * 100),
    symmetry: stride && stride.value > 0.05 ? Math.round(clamp(step.value / stride.value, 0, 1) * 100) : null,
    stepM: Math.round(stepM * 100) / 100,
    speedMs: Math.round(speedMs * 100) / 100,
    fromDistance,
  };
}

/* ---------------- balance ---------------- */

export type SwayResult = {
  ok: boolean;
  /** short: under the time needed; slow: phone rate too low; moving: too much motion for standing still. */
  problem?: 'short' | 'slow' | 'moving';
  rateHz: number;
  seconds: number;
  /** Sway score: RMS sideways-and-front-back acceleration, in milli-g. Lower is steadier. */
  rmsMg: number;
  /** 95% ellipse area of the sway points, in mg². */
  areaMg2: number;
};

const NO_SWAY = (rateHz: number, seconds: number, problem: SwayResult['problem']): SwayResult => ({ ok: false, problem, rateHz, seconds, rmsMg: 0, areaMg2: 0 });

const norm = (v: number[]) => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l ? v.map((c) => c / l) : [0, 0, 1];
};
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Standing sway from accelerometer samples (ms, g). Drops the first `trimSec` (settling after the tap). */
export function analyzeSway(samples: Sample[], opts: { trimSec?: number; minSeconds?: number } = {}): SwayResult {
  const rateHz = measuredRate(samples);
  const all = resample(samples);
  if (all.seconds < (opts.minSeconds ?? 8)) return NO_SWAY(rateHz, all.seconds, 'short');
  if (rateHz < MIN_RATE_HZ) return NO_SWAY(rateHz, all.seconds, 'slow');
  const trim = Math.round((opts.trimSec ?? 1.5) * RATE_HZ);
  const x = all.x.slice(trim);
  const y = all.y.slice(trim);
  const z = all.z.slice(trim);
  const g = norm([mean(x), mean(y), mean(z)]);
  // Two directions across gravity: u from the axis least along it, then v = g × u.
  const ref = Math.abs(g[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = norm(cross(g, ref));
  const v = cross(g, u);
  // Sway sits under ~3 Hz: 0.2 s smoothing drops hand buzz and sensor noise.
  const h1 = smooth(detrend(x.map((_, i) => x[i] * u[0] + y[i] * u[1] + z[i] * u[2])), 10);
  const h2 = smooth(detrend(x.map((_, i) => x[i] * v[0] + y[i] * v[1] + z[i] * v[2])), 10);
  // Up-and-down motion means walking or the phone moving, not standing sway.
  const up = smooth(detrend(x.map((_, i) => x[i] * g[0] + y[i] * g[1] + z[i] * g[2])), 10);
  const upMg = Math.sqrt(mean(up.map((p) => p * p))) * 1000;
  const a = h1.map((p) => p * 1000);
  const b = h2.map((p) => p * 1000);
  const rmsMg = Math.sqrt(mean(a.map((p, i) => p * p + b[i] * b[i])));
  if (rmsMg > 150 || upMg > 60) return NO_SWAY(rateHz, x.length / RATE_HZ, 'moving');
  const saa = mean(a.map((p) => p * p));
  const sbb = mean(b.map((p) => p * p));
  const sab = mean(a.map((p, i) => p * b[i]));
  const det = Math.max(0, saa * sbb - sab * sab);
  // 95% ellipse: π · χ²(2, 0.95) · √(λ1·λ2), and λ1·λ2 is the determinant.
  const areaMg2 = Math.PI * 5.991 * Math.sqrt(det);
  return { ok: true, rateHz, seconds: round1(x.length / RATE_HZ), rmsMg: round1(rmsMg), areaMg2: Math.round(areaMg2) };
}

/** Eyes closed against eyes open (Romberg ratio). Above 1 means vision helps the person balance. */
export function rombergRatio(openMg: number, closedMg: number): number | null {
  return openMg > 0 && closedMg > 0 ? Math.round((closedMg / openMg) * 100) / 100 : null;
}

/* ---------------- reaction time ---------------- */

/** Wait before the color change: 1.5 to 4 seconds, so it can't be guessed. */
export const reactionDelay = (rand: () => number = Math.random) => Math.round(1500 + rand() * 2500);
/** Faster than this is a guess, not a reaction. */
export const MIN_REACTION_MS = 100;
/** Slower than this is a lapse (looked away). */
export const MAX_REACTION_MS = 1500;
export const REACTION_TRIALS = 8;
export const MIN_GOOD_TRIALS = 5;

export type ReactionSummary = { ok: boolean; medianMs: number; kept: number[]; dropped: number[] };

/**
 * The median of the taps that count: guesses (< 100 ms) and lapses (> 1500 ms) are dropped, then any tap
 * more than 3 robust spreads (MAD) from the median. Needs 5 good taps.
 */
export function summarizeReaction(times: number[]): ReactionSummary {
  const fine = times.filter((t) => Number.isFinite(t));
  const inRange = fine.filter((t) => t >= MIN_REACTION_MS && t <= MAX_REACTION_MS);
  const m = median(inRange);
  const mad = median(inRange.map((t) => Math.abs(t - m))) * 1.4826;
  const kept = inRange.length >= 4 && mad > 0 ? inRange.filter((t) => Math.abs(t - m) <= 3 * mad) : inRange;
  const dropped = fine.filter((t) => !kept.includes(t));
  return { ok: kept.length >= MIN_GOOD_TRIALS, medianMs: Math.round(median(kept)), kept, dropped };
}

/* ---------------- heart rate recovery ---------------- */

export type Recovery = { ok: boolean; problem?: 'range' | 'rose'; drop: number; low: boolean };

/** Heart rate recovery: the pulse right after exercise minus the pulse 1 minute later, in bpm. */
export function heartRateRecovery(first: number, oneMin: number): Recovery {
  const fine = (n: number) => Number.isFinite(n) && n >= 30 && n <= 230;
  if (!fine(first) || !fine(oneMin)) return { ok: false, problem: 'range', drop: 0, low: false };
  const drop = Math.round(first - oneMin);
  if (drop < 0) return { ok: false, problem: 'rose', drop, low: false };
  return { ok: true, drop, low: drop < LOW_HRR_BPM };
}
