/**
 * The signal math behind the fingertip pulse check (tools/pulse.tsx), on the same recording that gives
 * the heart rate: beat-to-beat timing for heart rate variability (RMSSD), and the two camera estimates
 * (blood oxygen from the red vs blue/green ratio-of-ratios, blood pressure from heart rate and pulse
 * rise time). The estimates are not reliable and never count as real readings (camera-estimates.ts).
 *
 * Pure: no React Native, so scripts/pulse-math-selftest.ts checks it with synthetic waveforms.
 * Samples are the per-frame mean red, green and blue of the camera picture (lib/pulse.ts), t in seconds.
 */
export type Sample = { t: number; r: number; g: number; b: number };
type Channel = 'r' | 'g' | 'b';

/** Why a number couldn't be worked out, in words the screen can say. */
export type Why = 'short' | 'few-beats' | 'irregular' | 'saturated' | 'weak' | 'out-of-range';
export type HrvResult = { ok: true; rmssd: number; beats: number; used: number } | { ok: false; why: Why };
export type Spo2Result = { ok: true; pct: number; ratio: number } | { ok: false; why: Why };
export type BpResult = { ok: true; sys: number; dia: number; rise: number } | { ok: false; why: Why };
/** A heartbeat: its time (s, middle of the upstroke), foot (s), height, rise time (s, 10–90% of the upstroke) and frames. */
export type Beat = { t: number; foot: number; amp: number; rise: number; lo: number; hi: number };

/** Clean beats needed before an HRV number is shown (a 30-second check at 60 bpm has about 29). */
export const MIN_HRV_PAIRS = 15;
/** Share of beat-to-beat intervals that must look clean. */
export const MIN_CLEAN_SHARE = 0.7;

function movingAvg(xs: number[], win: number) {
  const out: number[] = new Array(xs.length);
  let sum = 0;
  const q: number[] = [];
  for (let i = 0; i < xs.length; i++) {
    q.push(xs[i]);
    sum += xs[i];
    if (q.length > win) sum -= q.shift()!;
    out[i] = sum / q.length;
  }
  return out;
}
const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs: number[]) => xs.reduce((a, v) => a + v, 0) / Math.max(1, xs.length);
const sd = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, v) => a + (v - m) * (v - m), 0) / Math.max(1, xs.length));
};

/** Frames per second of a recording (10–60). */
export function fpsOf(samples: Sample[]): number {
  if (samples.length < 2) return 30;
  const span = samples[samples.length - 1].t - samples[0].t;
  return Math.max(10, Math.min(60, (samples.length - 1) / Math.max(span, 0.1)));
}

/** One channel with slow drift removed and jitter smoothed, inverted so each heartbeat is a peak (more blood, less light). */
export function cleanWave(values: number[], fps: number): number[] {
  if (values.length < 10) return [];
  const trend = movingAvg(values, Math.round(fps * 1.2));
  return movingAvg(values.map((v, i) => trend[i] - v), Math.max(2, Math.round(fps / 10)));
}

/** The last `seconds` of a recording. */
export function lastSeconds(samples: Sample[], seconds: number): Sample[] {
  if (!samples.length) return [];
  const end = samples[samples.length - 1].t;
  return samples.filter((s) => s.t >= end - seconds);
}

/**
 * Heartbeats in the red signal. Each beat is timed at the middle of its upstroke (interpolated between
 * frames), which is much sharper than the rounded top, so beat-to-beat timing is finer than one frame.
 * Rise time is 10% to 90% of the upstroke. `lo` and `hi` are the foot and peak frames.
 */
export function findBeats(samples: Sample[]): Beat[] {
  if (samples.length < 30) return [];
  const fps = fpsOf(samples);
  const w = cleanWave(samples.map((s) => s.r), fps);
  // The first 1.2 s is the drift filter settling.
  const start = Math.round(fps * 1.2);
  const level = sd(w.slice(start));
  if (!(level > 1e-6)) return [];
  const idx: number[] = [];
  for (let i = Math.max(2, start); i < w.length - 2; i++) {
    const v = w[i];
    if (v > 0.3 * level && v >= w[i - 1] && v >= w[i - 2] && v > w[i + 1] && v > w[i + 2]) {
      const last = idx[idx.length - 1];
      // Two peaks closer than 0.33 s (over 180 bpm) are one beat: keep the taller.
      if (last != null && samples[i].t - samples[last].t < 0.33) {
        if (v > w[last]) idx[idx.length - 1] = i;
      } else idx.push(i);
    }
  }
  const beats: Beat[] = [];
  for (let k = 0; k < idx.length; k++) {
    const hi = idx[k];
    // Foot: the lowest point since the previous peak (or the last 1 s).
    const from = k > 0 ? idx[k - 1] : Math.max(start, hi - Math.round(fps));
    let lo = hi;
    for (let j = from; j < hi; j++) if (w[j] < w[lo]) lo = j;
    const amp = w[hi] - w[lo];
    if (!(amp > 0) || hi - lo < 1) continue;
    // When the upstroke first crosses a share of the beat's height, between two frames.
    const cross = (share: number) => {
      const y = w[lo] + share * amp;
      for (let j = lo; j < hi; j++)
        if (w[j] <= y && w[j + 1] >= y) return samples[j].t + ((y - w[j]) / Math.max(1e-9, w[j + 1] - w[j])) * (samples[j + 1].t - samples[j].t);
      return samples[hi].t;
    };
    const t10 = cross(0.1);
    beats.push({ t: cross(0.5), foot: t10, amp, rise: cross(0.9) - t10, lo, hi });
  }
  return beats;
}

/**
 * Signal to noise of one channel: a beat's typical height over the frame-to-frame noise (from second
 * differences, which a smooth pulse barely has). Under MIN_SNR the timing and shape can't be trusted.
 */
export const MIN_SNR = 5;
export function snr(samples: Sample[], ch: Channel, beats: Beat[]): number {
  if (beats.length < 5 || samples.length < 10) return 0;
  const raw = samples.map((s) => s[ch]);
  const w = cleanWave(raw, fpsOf(samples));
  const d2 = raw.slice(2).map((v, i) => Math.abs(v - 2 * raw[i + 1] + raw[i]));
  const noise = median(d2) / 0.6745 / Math.sqrt(6);
  const amp = median(beats.map((b) => w[b.hi] - w[b.lo]));
  return noise > 1e-9 ? amp / noise : amp > 0 ? Infinity : 0;
}

/**
 * Beat-to-beat intervals (ms) and which are clean: 333–1500 ms (40–180 bpm) and within 20% of the
 * intervals around them (a missed or extra beat, or a jolt, fails that).
 */
export function cleanIntervals(peakTimes: number[]): { ibi: number[]; good: boolean[] } {
  const ibi = peakTimes.slice(1).map((t, i) => (t - peakTimes[i]) * 1000);
  const good = ibi.map((x, i) => {
    if (x < 333 || x > 1500) return false;
    const near = ibi.slice(Math.max(0, i - 5), i + 6).filter((y) => y >= 333 && y <= 1500);
    const m = median(near);
    return Math.abs(x - m) / m <= 0.2;
  });
  return { ibi, good };
}

/** Root mean square of successive differences (ms), over pairs of clean intervals side by side. */
export function rmssd(ibi: number[], good: boolean[] = ibi.map(() => true)): { value: number; pairs: number } {
  let sum = 0;
  let pairs = 0;
  for (let i = 1; i < ibi.length; i++) {
    if (!good[i] || !good[i - 1]) continue;
    const d = ibi[i] - ibi[i - 1];
    sum += d * d;
    pairs++;
  }
  return { value: pairs ? Math.sqrt(sum / pairs) : NaN, pairs };
}

/** Heart rate variability (RMSSD, ms) from a recording, or why it couldn't be measured. */
export function hrv(samples: Sample[]): HrvResult {
  if (samples.length < 30 || samples[samples.length - 1].t - samples[0].t < 20) return { ok: false, why: 'short' };
  const beats = findBeats(samples);
  if (beats.length < MIN_HRV_PAIRS + 2) return { ok: false, why: 'few-beats' };
  if (snr(samples, 'r', beats) < MIN_SNR) return { ok: false, why: 'weak' };
  const { ibi, good } = cleanIntervals(beats.map((b) => b.t));
  const share = good.filter(Boolean).length / Math.max(1, good.length);
  if (share < MIN_CLEAN_SHARE) return { ok: false, why: 'irregular' };
  const r = rmssd(ibi, good);
  if (r.pairs < MIN_HRV_PAIRS || !Number.isFinite(r.value)) return { ok: false, why: 'few-beats' };
  return { ok: true, rmssd: Math.round(r.value), beats: beats.length, used: r.pairs };
}

// ---------------------------------------------------------------- blood oxygen (estimate)

/**
 * The average beat of one color channel: every beat lined up on its upstroke (found in red) and averaged,
 * so frame noise mostly cancels. `flip`: every other beat upside down, which cancels the beat and leaves only what isn't one. `dt` is the spacing in seconds; null with fewer than 5 usable beats.
 */
export function averageBeat(samples: Sample[], ch: Channel, beats: Beat[], flip = false): { wave: number[]; dt: number } | null {
  if (beats.length < 5) return null;
  const fps = fpsOf(samples);
  const w = cleanWave(samples.map((s) => s[ch]), fps);
  const n = Math.round(0.35 * fps);
  const sum = new Array(2 * n + 1).fill(0);
  let used = 0;
  for (const b of beats) {
    let k = b.lo;
    while (k < b.hi && samples[k].t < b.t) k++;
    if (k - n < 0 || k + n >= w.length) continue;
    for (let o = -n; o <= n; o++) sum[o + n] += (flip && used % 2 ? -1 : 1) * w[k + o];
    used++;
  }
  return used < 5 ? null : { wave: sum.map((v) => v / used), dt: 1 / fps };
}

/** Pulsing part (AC: height of the average beat) and steady part (DC: the mean) of one color channel. */
export function acdc(samples: Sample[], ch: Channel, beats: Beat[] = findBeats(samples)): { ac: number; dc: number } {
  const dc = mean(samples.map((s) => s[ch]));
  const avg = averageBeat(samples, ch, beats);
  return { ac: avg ? Math.max(...avg.wave) - Math.min(...avg.wave) : NaN, dc };
}

/** Rise time (s) of an average beat: 10% to 90% of the way from its foot to its peak. */
export function riseTime(avg: { wave: number[]; dt: number }): number {
  const w = avg.wave;
  let hi = 0;
  for (let i = 1; i < w.length; i++) if (w[i] > w[hi]) hi = i;
  let lo = 0;
  for (let i = 1; i < hi; i++) if (w[i] < w[lo]) lo = i;
  const amp = w[hi] - w[lo];
  if (!(amp > 0) || hi <= lo) return NaN;
  const cross = (share: number) => {
    const y = w[lo] + share * amp;
    for (let j = lo; j < hi; j++) if (w[j] <= y && w[j + 1] >= y) return (j + (y - w[j]) / Math.max(1e-9, w[j + 1] - w[j])) * avg.dt;
    return hi * avg.dt;
  };
  return cross(0.9) - cross(0.1);
}

/** Classic pulse-oximeter ratio of ratios: (AC/DC of red) / (AC/DC of the other color). */
export const ratioOfRatios = (red: { ac: number; dc: number }, other: { ac: number; dc: number }) => red.ac / red.dc / (other.ac / other.dc);

/**
 * Empirical line SpO2 = a − b·R, the textbook pulse-oximeter shape. Not calibrated for any phone camera:
 * a real oximeter is calibrated against blood samples, which is why this is only an estimate.
 */
export const SPO2_CAL = { a: 110, b: 25 };
export const spo2FromRatio = (r: number) => SPO2_CAL.a - SPO2_CAL.b * r;

/**
 * How high red's beat is against the second color's, from the whole average beat (a line fitted through every point).
 * Highest minus lowest counts grain as heartbeat, and the hand's drift moves both colors alike: either one makes a weak
 * signal look like low oxygen. So what isn't heartbeat is measured (averageBeat's `flip`) and taken out, and when there
 * is much of it there is no estimate.
 */
const STRAY = 0.2;
function ratioFitted(samples: Sample[], other: Channel, beats: Beat[]): number {
  const parts = (flip: boolean) => {
    const r = averageBeat(samples, 'r', beats, flip)?.wave;
    const o = averageBeat(samples, other, beats, flip)?.wave;
    if (!r || !o) return null;
    const [mr, mo] = [mean(r), mean(o)];
    const dot = (x: number[], mx: number, y: number[], my: number) => x.reduce((a, v, i) => a + (v - mx) * (y[i] - my), 0);
    return { rr: dot(r, mr, r, mr), ro: dot(r, mr, o, mo), oo: dot(o, mo, o, mo) };
  };
  const all = parts(false);
  const stray = parts(true);
  if (!all || !stray || !(all.ro > 0) || stray.rr > STRAY * all.rr || stray.oo > STRAY * all.oo) return NaN;
  // The two colors must show the same beat.
  if (all.ro / Math.sqrt(all.rr * all.oo) < 0.9) return NaN;
  const k = (all.ro - stray.ro) / (all.rr - stray.rr);
  return ratioOfRatios({ ac: 1, dc: mean(samples.map((s) => s.r)) }, { ac: k, dc: mean(samples.map((s) => s[other])) });
}
/** The first and second half of the beats must give nearly the same answer, or it isn't one worth showing. */
const halves = (beats: Beat[]): [Beat[], Beat[]] => [beats.slice(0, beats.length >> 1), beats.slice(beats.length >> 1)];
/** 0.16 is 4 points of oxygen. */
const RATIO_STEADY = 0.16;
/** Seconds of rise time: about 10 points of blood pressure. */
const RISE_STEADY = 0.04;

/** Blood oxygen estimate (%), red against blue (green when blue is too dark to read). */
export function spo2(samples: Sample[]): Spo2Result {
  if (samples.length < 30 || samples[samples.length - 1].t - samples[0].t < 10) return { ok: false, why: 'short' };
  // Timed on green and blue against red: the hand's drift moves all three alike and drops out, so it can't pass for a beat.
  const beats = findBeats(samples.map((s) => ({ ...s, r: (100 * (s.g + s.b)) / Math.max(1, s.r) })));
  const red = acdc(samples, 'r', beats);
  if (red.dc >= 250) return { ok: false, why: 'saturated' };
  if (beats.length < 5) return { ok: false, why: 'few-beats' };
  const blue = acdc(samples, 'b', beats);
  const useBlue = blue.dc >= 5;
  const other = useBlue ? blue : acdc(samples, 'g', beats);
  // The average beat cancels most noise in the second color, so red needs the full margin and it needs less.
  if (snr(samples, 'r', beats) < MIN_SNR || snr(samples, useBlue ? 'b' : 'g', beats) < 2) return { ok: false, why: 'weak' };
  if (!(red.ac > 0.02) || !(other.ac > 0.02) || other.dc < 2) return { ok: false, why: 'weak' };
  const ch: Channel = useBlue ? 'b' : 'g';
  const ratio = ratioFitted(samples, ch, beats);
  const [a, b] = halves(beats).map((x) => ratioFitted(samples, ch, x));
  if (!Number.isFinite(ratio) || !(Math.abs(a - b) <= RATIO_STEADY)) return { ok: false, why: 'weak' };
  const raw = spo2FromRatio(ratio);
  if (!Number.isFinite(raw) || raw < 70 || raw > 104) return { ok: false, why: 'out-of-range' };
  return { ok: true, pct: Math.round(Math.min(100, raw)), ratio: Math.round(ratio * 1000) / 1000 };
}

// ---------------------------------------------------------------- blood pressure (estimate)

/**
 * A simple population formula from two pulse-wave features: heart rate, and rise time (10–90% of each
 * beat's upstroke; stiffer arteries and higher pressure give a faster rise). Average adult at 72 bpm with
 * a 0.11 s rise → 120/78. Not validated; no per-person calibration against a cuff.
 */
export const BP_MODEL = { sys0: 120, dia0: 78, hr0: 72, rise0: 0.11, sysHr: 0.5, diaHr: 0.3, sysRise: 250, diaRise: 135 };
export function bpFromFeatures(hr: number, rise: number): { sys: number; dia: number } {
  const m = BP_MODEL;
  const r = Math.max(0.05, Math.min(0.2, rise));
  const sys = Math.max(90, Math.min(180, m.sys0 + m.sysHr * (hr - m.hr0) - m.sysRise * (r - m.rise0)));
  const dia = Math.max(55, Math.min(110, Math.min(sys - 25, m.dia0 + m.diaHr * (hr - m.hr0) - m.diaRise * (r - m.rise0))));
  return { sys: Math.round(sys), dia: Math.round(dia) };
}

/** Blood pressure estimate from the recording and the measured heart rate. */
export function bpEstimate(samples: Sample[], hr: number): BpResult {
  if (samples.length < 30 || samples[samples.length - 1].t - samples[0].t < 10) return { ok: false, why: 'short' };
  if (!(hr >= 40 && hr <= 180)) return { ok: false, why: 'out-of-range' };
  const beats = findBeats(samples);
  if (beats.length < 10) return { ok: false, why: 'few-beats' };
  if (snr(samples, 'r', beats) < MIN_SNR) return { ok: false, why: 'weak' };
  // Beats of a usual height only (a jolt or a half-missed beat would bend the average shape).
  const amp = median(beats.map((b) => b.amp));
  const usual = beats.filter((b) => b.amp >= 0.5 * amp && b.amp <= 2 * amp);
  if (usual.length < 8) return { ok: false, why: 'irregular' };
  const avg = averageBeat(samples, 'r', usual);
  const rise = avg ? riseTime(avg) : NaN;
  if (!(rise >= 0.03 && rise <= 0.3)) return { ok: false, why: 'weak' };
  const [a, b] = halves(usual).map((x) => { const w = averageBeat(samples, 'r', x); return w ? riseTime(w) : NaN; });
  if (!(Math.abs(a - b) <= RISE_STEADY)) return { ok: false, why: 'weak' };
  return { ok: true, ...bpFromFeatures(hr, rise), rise: Math.round(rise * 1000) / 1000 };
}

/** Estimates worth a "check with a real cuff or oximeter" line (never an alarm on an estimate). */
export const spo2Worrying = (pct: number) => pct < 92;
export const bpWorrying = (sys: number, dia: number) => sys >= 160 || dia >= 100;

/** Everything from one recording (the last 30 s), given the heart rate the check settled on. */
export function analyzePulse(samples: Sample[], hr: number): { hrv: HrvResult; spo2: Spo2Result; bp: BpResult } {
  const win = lastSeconds(samples, 30);
  return { hrv: hrv(win), spo2: spo2(win), bp: bpEstimate(win, hr) };
}
