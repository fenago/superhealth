/**
 * Steadiness check math (tools/steady.tsx). Pure: no phone APIs, so scripts/sensor-motion-selftest.ts
 * can check it with bun.
 *
 * The phone's accelerometer (in g) and gyroscope (in rad/s) are sampled as fast as the phone allows
 * for 15 seconds. We resample each axis to an even grid, remove the slow drift (a straight-line fit),
 * apply a Hann window and take an FFT. The "shake level" is the root-mean-square of the motion in the
 * 3 to 12 Hz band (the band where hand shake sits; slower arm drift is left out), in milli-g. The
 * dominant frequency is the peak of the summed spectrum in that band.
 *
 * Education only. It measures how much the phone shook, not why. Never a diagnosis.
 */

import { partialRange } from '@/lib/partial-date';

export type Sample = { t: number; x: number; y: number; z: number };
export type Mode = 'rest' | 'arm';

export type TremorResult = {
  ok: boolean;
  /** Why it isn't usable: too few samples, or the phone rate is too slow to see shake. */
  problem?: 'short' | 'slow';
  /** Measured sample rate, in Hz. */
  rateHz: number;
  /** Shake level: RMS acceleration in the 3–12 Hz band, in milli-g. */
  rmsMg: number;
  /** Band power in mg² (rmsMg squared). */
  powerMg2: number;
  /** Strongest frequency in the band, in Hz (null when the signal is flat). */
  freqHz: number | null;
  /** Rotation shake in the same band, in degrees per second (null without a gyroscope). */
  gyroDps: number | null;
};

export const BAND: [number, number] = [3, 12];
/** Below this rate the 3–12 Hz band can't be seen (Nyquist). */
export const MIN_RATE_HZ = 20;
export const MIN_SECONDS = 8;

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Measured rate from the median gap between samples (timestamps in ms). */
export function sampleRate(s: Sample[]): number {
  const gaps: number[] = [];
  for (let i = 1; i < s.length; i++) {
    const d = s[i].t - s[i - 1].t;
    if (d > 0) gaps.push(d);
  }
  const g = median(gaps);
  return g > 0 ? 1000 / g : 0;
}

/** Linear interpolation of one axis onto an even grid at `fs` Hz. */
export function resample(s: Sample[], axis: 'x' | 'y' | 'z', fs: number): number[] {
  if (s.length < 2) return s.map((p) => p[axis]);
  const t0 = s[0].t;
  const t1 = s[s.length - 1].t;
  const n = Math.floor(((t1 - t0) / 1000) * fs) + 1;
  const out = new Array<number>(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + (i * 1000) / fs;
    while (j < s.length - 2 && s[j + 1].t < t) j++;
    const a = s[j];
    const b = s[j + 1];
    const span = b.t - a.t;
    const f = span > 0 ? Math.min(1, Math.max(0, (t - a.t) / span)) : 0;
    out[i] = a[axis] + (b[axis] - a[axis]) * f;
  }
  return out;
}

/** Remove the straight-line trend (gravity and slow drift). */
export function detrend(x: number[]): number[] {
  const n = x.length;
  if (n < 2) return x.map(() => 0);
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += i;
    sy += x[i];
    sxx += i * i;
    sxy += i * x[i];
  }
  const den = n * sxx - sx * sx;
  const slope = den ? (n * sxy - sx * sy) / den : 0;
  const icept = (sy - slope * sx) / n;
  return x.map((v, i) => v - (icept + slope * i));
}

export const nextPow2 = (n: number) => {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
};

/** In-place iterative radix-2 FFT. re and im must have the same power-of-two length. */
export function fft(re: number[], im: number[]): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k];
        const ai = im[i + k];
        const br = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const bi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ar + br;
        im[i + k] = ai + bi;
        re[i + k + len / 2] = ar - br;
        im[i + k + len / 2] = ai - bi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/**
 * One-sided mean-square spectrum of a detrended, Hann-windowed signal: bins[k] is the share of the
 * signal's mean square at frequency k·fs/N. A sine of amplitude A sums to about A²/2 around its peak.
 */
export function spectrum(x: number[], fs: number): { df: number; bins: number[] } {
  const d = detrend(x);
  const n = d.length;
  const N = nextPow2(Math.max(2, n));
  const re = new Array<number>(N).fill(0);
  const im = new Array<number>(N).fill(0);
  let w2 = 0;
  for (let i = 0; i < n; i++) {
    const w = n > 1 ? 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)) : 1;
    re[i] = d[i] * w;
    w2 += w * w;
  }
  fft(re, im);
  const bins = new Array<number>(N / 2 + 1);
  for (let k = 0; k <= N / 2; k++) {
    const p = (re[k] * re[k] + im[k] * im[k]) / (N * w2 || 1);
    bins[k] = k === 0 || k === N / 2 ? p : 2 * p;
  }
  return { df: fs / N, bins };
}

function bandStats(axes: number[][], fs: number, band: [number, number]) {
  let sum: number[] | null = null;
  let df = 0;
  for (const a of axes) {
    const s = spectrum(a, fs);
    df = s.df;
    sum = sum ? sum.map((v, i) => v + s.bins[i]) : s.bins;
  }
  if (!sum) return { ms: 0, freq: null as number | null };
  const hi = Math.min(band[1], fs / 2 - df);
  let ms = 0;
  let peak = -1;
  let peakK = -1;
  for (let k = 0; k < sum.length; k++) {
    const f = k * df;
    if (f < band[0] || f > hi) continue;
    ms += sum[k];
    if (sum[k] > peak) {
      peak = sum[k];
      peakK = k;
    }
  }
  let freq: number | null = null;
  if (peakK > 0 && peak > 1e-12) {
    // Parabolic interpolation around the peak for a finer frequency.
    const a = sum[peakK - 1] ?? peak;
    const b = peak;
    const c = sum[peakK + 1] ?? peak;
    const den = a - 2 * b + c;
    const off = den ? (0.5 * (a - c)) / den : 0;
    freq = (peakK + Math.max(-0.5, Math.min(0.5, off))) * df;
  }
  return { ms, freq };
}

/**
 * One bump (a phone caught as it slips, a knock on the arm) can outweigh 15 seconds of holding still. Half seconds far
 * rougher than this person's usual one (6 times, and over 50 mg) are bumps: returns the longest stretch without one,
 * or everything when there is no such stretch. Shaking that comes and goes is not a bump: it stays in.
 */
export function withoutBumps(s: Sample[]): Sample[] {
  const t0 = s[0].t;
  const parts: Sample[][] = [];
  for (const p of s) (parts[Math.max(0, Math.floor((p.t - t0) / 500))] ??= []).push(p);
  const rough = Array.from(parts, (q) => (q && q.length > 3 ? Math.sqrt((['x', 'y', 'z'] as const).reduce((a, k) => a + detrend(q.map((p) => p[k])).reduce((b, v) => b + v * v, 0) / q.length, 0)) : 0));
  const limit = Math.max(0.05, 6 * median(rough));
  // The first and last second hardly count in the spectrum anyway (Hann window).
  if (!rough.slice(2, -2).some((r) => r > limit)) return s;
  let best = [0, 0];
  let from = 0;
  for (let i = 0; i <= rough.length; i++) {
    if (i < rough.length && rough[i] <= limit) continue;
    if (i - from > best[1] - best[0]) best = [from, i];
    from = i + 1;
  }
  const out = s.filter((p) => p.t >= t0 + best[0] * 500 && p.t < t0 + best[1] * 500);
  return out.length >= 32 && out[out.length - 1].t - out[0].t >= 5000 ? out : s;
}

/** Shake level and dominant frequency from accelerometer samples (g), plus gyroscope (rad/s) if given. */
export function analyzeTremor(acc: Sample[], gyro: Sample[] = []): TremorResult {
  const rateHz = sampleRate(acc);
  const secs = acc.length > 1 ? (acc[acc.length - 1].t - acc[0].t) / 1000 : 0;
  const empty: TremorResult = { ok: false, rateHz, rmsMg: 0, powerMg2: 0, freqHz: null, gyroDps: null };
  if (secs < MIN_SECONDS || acc.length < 32) return { ...empty, problem: 'short' };
  if (rateHz < MIN_RATE_HZ) return { ...empty, problem: 'slow' };
  const fs = Math.min(200, Math.round(rateHz));
  const held = withoutBumps(acc);
  const a = bandStats(
    (['x', 'y', 'z'] as const).map((k) => resample(held, k, fs)),
    fs,
    BAND,
  );
  const rmsMg = Math.sqrt(a.ms) * 1000;
  let gyroDps: number | null = null;
  const gr = sampleRate(gyro);
  if (gyro.length >= 32 && gr >= MIN_RATE_HZ) {
    const gfs = Math.min(200, Math.round(gr));
    const g = bandStats(
      (['x', 'y', 'z'] as const).map((k) => resample(gyro, k, gfs)),
      gfs,
      BAND,
    );
    gyroDps = (Math.sqrt(g.ms) * 180) / Math.PI;
  }
  return { ok: true, rateHz, rmsMg, powerMg2: rmsMg * rmsMg, freqHz: a.freq, gyroDps };
}

/* ---------------- history: weekly trend and changes after a new medicine ---------------- */

export type SteadyCheck = { at: number; mode: Mode; rmsMg: number; freqHz: number | null };

/** Monday (local) of the week containing `t`, as YYYY-MM-DD. */
export function weekOf(t: number): string {
  const d = new Date(t);
  d.setHours(12, 0, 0, 0);
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export type WeekPoint = { week: string; rest: number | null; arm: number | null; n: number };

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Average shake level per week, for each position. Oldest first, at most `weeks` weeks. */
export function weeklyTrend(checks: SteadyCheck[], weeks = 8): WeekPoint[] {
  const by = new Map<string, SteadyCheck[]>();
  for (const c of checks) {
    const w = weekOf(c.at);
    by.set(w, [...(by.get(w) ?? []), c]);
  }
  return [...by.keys()]
    .sort()
    .slice(-weeks)
    .map((week) => {
      const xs = by.get(week)!;
      return {
        week,
        rest: avg(xs.filter((c) => c.mode === 'rest').map((c) => c.rmsMg)),
        arm: avg(xs.filter((c) => c.mode === 'arm').map((c) => c.rmsMg)),
        n: xs.length,
      };
    });
}

export type MedStart = { name: string; startedOn: string };
export type MedChange = { med: string; before: number; after: number; ratio: number };

/** Need this many checks on each side of a start date before saying anything. */
export const MIN_EACH_SIDE = 2;
/** A "clear rise": at least 50% higher and at least 3 mg higher on average. */
export const RISE_RATIO = 1.5;
export const RISE_MIN_MG = 3;

/**
 * Did the shake level clearly rise after a medicine was started? Looks at checks in the 60 days
 * before and after each start date; the newest start with a clear rise wins. Never says why.
 */
export function changeAfterMed(checks: SteadyCheck[], meds: MedStart[], windowDays = 60): MedChange | null {
  const win = windowDays * 86_400_000;
  const starts = meds
    // A start known only to the month: before is before that month, after is after it. Only a year says too little.
    .map((m) => {
      const r = m.startedOn.length >= 7 ? partialRange(m.startedOn.slice(0, 10)) : null;
      return { name: m.name, at: r ? Date.parse(`${r.from}T00:00:00`) : NaN, done: r ? Date.parse(`${r.to}T00:00:00`) + (r.from === r.to ? 0 : 86_400_000) : NaN };
    })
    .filter((m) => m.name && Number.isFinite(m.at))
    .sort((a, b) => b.at - a.at);
  for (const m of starts) {
    const before = checks.filter((c) => c.at < m.at && c.at >= m.at - win).map((c) => c.rmsMg);
    const after = checks.filter((c) => c.at >= m.done && c.at <= m.done + win).map((c) => c.rmsMg);
    if (before.length < MIN_EACH_SIDE || after.length < MIN_EACH_SIDE) continue;
    const b = avg(before)!;
    const a = avg(after)!;
    if (a >= b * RISE_RATIO && a - b >= RISE_MIN_MG) return { med: m.name, before: b, after: a, ratio: b > 0 ? a / b : Infinity };
  }
  return null;
}
