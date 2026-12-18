/**
 * Voice check math. Pure (no React Native), so scripts/voice-math-selftest.ts checks it with bun on
 * made-up signals. Everything runs on the phone; the sound is never kept.
 *
 * Measures, in plain terms:
 * - Longest "aah" (maximum phonation time, s): the longest run of voice above the room's quiet level.
 * - Pitch (Hz): the average pitch of the "aah", by autocorrelation (how well the sound matches itself
 *   one cycle later).
 * - Pitch steadiness (local jitter, %): how much each vocal cycle's length differs from the next.
 * - Loudness steadiness (local shimmer, %): how much each cycle's loudness differs from the next.
 *   Both are measured on the steady middle of the "aah", cycle by cycle (waveform matching).
 * - Speaking rate (syllables/s): loudness peaks while reading a sentence, divided by the time spoken.
 * - Pause ratio: share of that time that was silent pauses (0.25 s or longer).
 *
 * These are trend numbers for one person over time, not a diagnosis. A phone microphone in a room is
 * not a voice lab, so absolute values differ from clinic equipment.
 * NEEDS CLINICIAN REVIEW (thresholds picked by reasoning and synthetic tests, not tested with patients).
 */

export type Pcm = { sampleRate: number; samples: Float32Array };

/* --------------------------------- WAV --------------------------------- */

/** Reads a WAV file (PCM 8/16/24/32-bit or float32, any channel count) into mono samples in -1..1. */
export function parseWav(input: ArrayBuffer | Uint8Array): Pcm {
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const tag = (o: number) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (u8.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file');
  let o = 12;
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  while (o + 8 <= u8.length) {
    const id = tag(o);
    const size = dv.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ') {
      let format = dv.getUint16(body, true);
      if (format === 0xfffe && size >= 26) format = dv.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE: the sub-format GUID starts with the code
      fmt = { format, channels: dv.getUint16(body + 2, true), rate: dv.getUint32(body + 4, true), bits: dv.getUint16(body + 14, true) };
    } else if (id === 'data') {
      if (!fmt) throw new Error('WAV data before format');
      const end = Math.min(u8.length, body + size);
      return { sampleRate: fmt.rate, samples: decode(dv, body, end, fmt) };
    }
    o = body + size + (size & 1);
  }
  throw new Error('WAV has no data');
}

function decode(dv: DataView, start: number, end: number, f: { format: number; channels: number; bits: number }): Float32Array {
  const bps = f.bits / 8;
  const ch = Math.max(1, f.channels);
  const n = Math.floor((end - start) / (bps * ch));
  const out = new Float32Array(n);
  const read = (p: number): number => {
    if (f.format === 3) return f.bits === 64 ? dv.getFloat64(p, true) : dv.getFloat32(p, true);
    if (f.bits === 8) return (dv.getUint8(p) - 128) / 128;
    if (f.bits === 16) return dv.getInt16(p, true) / 32768;
    if (f.bits === 24) {
      const v = dv.getUint8(p) | (dv.getUint8(p + 1) << 8) | (dv.getInt8(p + 2) << 16);
      return v / 8388608;
    }
    if (f.bits === 32) return dv.getInt32(p, true) / 2147483648;
    throw new Error(`WAV ${f.bits}-bit not supported`);
  };
  if (f.format !== 1 && f.format !== 3) throw new Error('WAV is compressed');
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < ch; c++) s += read(start + (i * ch + c) * bps);
    out[i] = s / ch;
  }
  return out;
}

/** Interleaved samples (from a live stream buffer) to mono. */
export function toMono(x: Float32Array, channels: number): Float32Array {
  if (channels <= 1) return x;
  const n = Math.floor(x.length / channels);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < channels; c++) s += x[i * channels + c];
    out[i] = s / channels;
  }
  return out;
}

/** Joins stream buffers into one array. */
export function concat(parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/* ------------------------------ Loudness ------------------------------ */

export const HOP_S = 0.01;
const FLOOR_DB = -100;
const toDb = (rms: number) => (rms > 1e-5 ? 20 * Math.log10(rms) : FLOOR_DB);

/** Loudness envelope in dB: RMS of 30 ms windows every 10 ms. */
export function envelopeDb(x: Float32Array, sr: number, winS = 0.03, hopS = HOP_S): number[] {
  const win = Math.max(1, Math.round(winS * sr));
  const hop = Math.max(1, Math.round(hopS * sr));
  const out: number[] = [];
  for (let s = 0; s + win <= x.length; s += hop) {
    let e = 0;
    for (let i = s; i < s + win; i++) e += x[i] * x[i];
    out.push(toDb(Math.sqrt(e / win)));
  }
  return out;
}

function percentile(xs: number[], p: number): number {
  if (!xs.length) return FLOOR_DB;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))];
}

/** Which envelope frames are voice: well over the room's quiet level and not far below the loudest. */
export function activeFrames(env: number[], minOverQuiet = 10, maxUnderPeak = 30): boolean[] {
  // The quietest 10%, or about 20 frames of a long recording: a 20-second "aah" leaves under 10% quiet.
  const quiet = percentile(env, Math.min(0.1, 20 / Math.max(1, env.length)));
  const peak = percentile(env, 0.98);
  const th = Math.max(quiet + minOverQuiet, peak - maxUnderPeak);
  if (peak - quiet < minOverQuiet) return env.map(() => false);
  return env.map((d) => d >= th);
}

type Run = { start: number; end: number }; // frame indexes, end exclusive

/** Runs of active frames, joining gaps shorter than `gapFrames`. */
export function runsOf(active: boolean[], gapFrames: number): Run[] {
  const out: Run[] = [];
  let cur: Run | null = null;
  for (let i = 0; i < active.length; i++) {
    if (!active[i]) continue;
    if (cur && i - cur.end <= gapFrames) cur.end = i + 1;
    else {
      if (cur) out.push(cur);
      cur = { start: i, end: i + 1 };
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Maximum phonation time (s): the longest run of voice, with breaks under 0.25 s joined.
 * Works on a sample envelope (10 ms hop) or on metering levels (any hop).
 */
export function phonationTime(env: number[], hopS = HOP_S): { seconds: number; startS: number; endS: number } {
  const runs = runsOf(activeFrames(env), Math.round(0.25 / hopS));
  let best: Run | null = null;
  for (const r of runs) if (!best || r.end - r.start > best.end - best.start) best = r;
  if (!best) return { seconds: 0, startS: 0, endS: 0 };
  return { seconds: (best.end - best.start) * hopS, startS: best.start * hopS, endS: best.end * hopS };
}

/* -------------------------------- Pitch -------------------------------- */

export const F0_MIN = 60;
export const F0_MAX = 500;

/** Box-filter and keep every `k`-th sample (rough low-pass, for pitch tracking only). */
export function decimate(x: Float32Array, k: number): Float32Array {
  if (k <= 1) return x;
  const n = Math.floor(x.length / k);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < k; j++) s += x[i * k + j];
    out[i] = s / k;
  }
  return out;
}

/**
 * Pitch of one frame by normalized autocorrelation, with sub-sample (parabolic) refinement.
 * Takes the shortest lag that is nearly as good as the best one, to avoid octave-too-low errors.
 * Returns { f0: 0 } when the frame isn't voiced (no clear repeat).
 */
export function pitchOf(frame: Float32Array, sr: number, fmin = F0_MIN, fmax = F0_MAX): { f0: number; strength: number } {
  const minLag = Math.max(2, Math.floor(sr / fmax));
  const maxLag = Math.min(Math.floor(sr / fmin), frame.length - 2);
  if (maxLag <= minLag + 2) return { f0: 0, strength: 0 };
  let mean = 0;
  for (let i = 0; i < frame.length; i++) mean += frame[i];
  mean /= frame.length;
  const x = new Float32Array(frame.length);
  for (let i = 0; i < frame.length; i++) x[i] = frame[i] - mean;
  const r = new Float32Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let xy = 0;
    let xx = 0;
    let yy = 0;
    const n = x.length - lag;
    for (let i = 0; i < n; i++) {
      xy += x[i] * x[i + lag];
      xx += x[i] * x[i];
      yy += x[i + lag] * x[i + lag];
    }
    r[lag] = xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : 0;
  }
  let best = 0;
  for (let lag = minLag; lag <= maxLag; lag++) if (r[lag] > best) best = r[lag];
  if (best < 0.5) return { f0: 0, strength: best };
  // Shortest local peak within 10% of the best.
  let pick = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (r[lag] >= 0.9 * best && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) {
      pick = lag;
      break;
    }
  }
  if (pick < 0) return { f0: 0, strength: best };
  const a = r[pick - 1];
  const b = r[pick];
  const c = r[pick + 1];
  const den = a - 2 * b + c;
  const shift = den !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
  return { f0: sr / (pick + shift), strength: r[pick] };
}

/** Pitch track: one value per hop (0 when unvoiced). Downsamples to about 16 kHz first. */
export function pitchTrack(x: Float32Array, sr: number, hopS = 0.02, winS = 0.04): { f0: number[]; strength: number[]; hopS: number } {
  const k = Math.max(1, Math.floor(sr / 16000));
  const y = decimate(x, k);
  const ysr = sr / k;
  const win = Math.round(winS * ysr);
  const hop = Math.round(hopS * ysr);
  const f0: number[] = [];
  const strength: number[] = [];
  for (let s = 0; s + win <= y.length; s += hop) {
    const p = pitchOf(y.subarray(s, s + win), ysr);
    f0.push(p.f0);
    strength.push(p.strength);
  }
  return { f0, strength, hopS };
}

const median = (xs: number[]) => percentile(xs, 0.5);

/** Mean pitch of voiced frames, after dropping frames more than 30% off the median (octave slips). */
export function meanPitch(f0s: number[]): number {
  const v = f0s.filter((f) => f > 0);
  if (v.length < 5) return 0;
  const m = median(v);
  const kept = v.filter((f) => Math.abs(f - m) <= 0.3 * m);
  return kept.reduce((a, b) => a + b, 0) / kept.length;
}

/* --------------------------- Jitter and shimmer --------------------------- */

export type Cycles = { periods: number[]; amps: number[]; breaks: number };

/**
 * Splits a steady vowel into vocal cycles by waveform matching: starting from one cycle, find the
 * lag (near the expected period) where the next stretch best matches it. Gives each cycle's length (s)
 * and peak size. A poor match ends a run (counted in `breaks`), so noise doesn't count as jitter.
 */
export function cyclesOf(x: Float32Array, sr: number, f0: number): Cycles {
  const periods: number[] = [];
  const amps: number[] = [];
  let breaks = 0;
  if (!(f0 > 0)) return { periods, amps, breaks };
  const T0 = sr / f0;
  let T = T0;
  const r = Math.max(1, Math.round(T0 * 0.08));
  // Each cycle is anchored on its peak, so its length is peak-to-peak and its size is that peak.
  let pk = peakNear(x, Math.ceil(T0 * 1.5), Math.ceil(T0 / 2));
  let runStart = true;
  const lastP: number[] = [];
  while (pk.t + 3 * T0 < x.length) {
    const w = Math.round(T);
    const lo = Math.max(2, Math.floor(T * 0.8));
    const hi = Math.min(Math.ceil(T * 1.25), Math.floor(T0 * 1.4));
    const start = Math.max(0, Math.round(pk.t - T / 2));
    if (start + hi + w + r + 1 >= x.length) break;
    const corr = (lag: number) => {
      let xy = 0;
      let xx = 0;
      let yy = 0;
      for (let i = 0; i < w; i++) {
        const a = x[start + i];
        const b = x[start + lag + i];
        xy += a * b;
        xx += a * a;
        yy += b * b;
      }
      return xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : 0;
    };
    let bestLag = lo;
    let best = -1;
    for (let lag = lo; lag <= hi; lag++) {
      const v = corr(lag);
      if (v > best) {
        best = v;
        bestLag = lag;
      }
    }
    if (best < 0.8) {
      // Not a clean cycle: skip ahead one expected period and start a new run.
      breaks++;
      pk = peakNear(x, Math.round(pk.t + T0), Math.ceil(T0 / 2));
      T = T0;
      runStart = true;
      continue;
    }
    // Fine step: match just the half-cycle around this peak with the one around the next, which is
    // steady against noise (picking the top sample alone is not), then refine between samples.
    const q = Math.max(2, Math.round(T / 4));
    const s0 = Math.round(pk.t) - q;
    const fine = (lag: number) => {
      let xy = 0;
      let xx = 0;
      let yy = 0;
      for (let i = 0; i < 2 * q; i++) {
        const a = x[s0 + i];
        const b = x[s0 + lag + i];
        xy += a * b;
        xx += a * a;
        yy += b * b;
      }
      return xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : 0;
    };
    let fl = bestLag;
    let fb = -1;
    const fs: Record<number, number> = {};
    for (let lag = bestLag - r - 1; lag <= bestLag + r + 1; lag++) fs[lag] = s0 >= 0 && s0 + lag + 2 * q < x.length ? fine(lag) : -1;
    for (let lag = bestLag - r; lag <= bestLag + r; lag++)
      if (fs[lag] > fb) {
        fb = fs[lag];
        fl = lag;
      }
    const fa = fs[fl - 1];
    const fc = fs[fl + 1];
    const fden = fa - 2 * fb + fc;
    const P = fl + (fden !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (fa - fc)) / fden)) : 0);
    const next = { t: pk.t + P, v: peakNear(x, Math.round(pk.t + P), r).v };
    if (!(P > T0 * 0.7 && P < T0 * 1.4) || fb < 0.8) {
      breaks++;
      pk = peakNear(x, Math.round(pk.t + T0), Math.ceil(T0 / 2));
      runStart = true;
      continue;
    }
    if (runStart && periods.length) {
      // Mark the break so differences aren't taken across it.
      periods.push(NaN);
      amps.push(NaN);
    }
    runStart = false;
    periods.push(P / sr);
    amps.push(pk.v);
    lastP.push(P);
    if (lastP.length > 3) lastP.shift();
    T = Math.min(T0 * 1.25, Math.max(T0 * 0.8, lastP.reduce((s, v) => s + v, 0) / lastP.length));
    pk = next;
  }
  return { periods, amps, breaks };
}

/** The highest sample within ±r of `center`, refined between samples (parabola through 3 points). */
function peakNear(x: Float32Array, center: number, r: number): { t: number; v: number } {
  let i0 = Math.max(1, Math.min(x.length - 2, center));
  for (let i = Math.max(1, center - r); i <= Math.min(x.length - 2, center + r); i++) if (x[i] > x[i0]) i0 = i;
  const a = x[i0 - 1];
  const b = x[i0];
  const c = x[i0 + 1];
  const den = a - 2 * b + c;
  const d = den !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
  return { t: i0 + d, v: b - 0.25 * (a - c) * d };
}

/** Mean absolute difference of consecutive values over their mean, in %. NaN marks a break. */
export function localPerturbation(xs: number[]): number {
  let diff = 0;
  let nd = 0;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < xs.length; i++) {
    if (!Number.isFinite(xs[i])) continue;
    sum += xs[i];
    n++;
    if (i > 0 && Number.isFinite(xs[i - 1])) {
      diff += Math.abs(xs[i] - xs[i - 1]);
      nd++;
    }
  }
  if (!nd || !n) return NaN;
  return (diff / nd / (sum / n)) * 100;
}

/* ------------------------------- Syllables ------------------------------- */

/** Moving average of an envelope in dB (done on power, then back to dB). */
export function smoothDb(env: number[], frames: number): number[] {
  const p = env.map((d) => Math.pow(10, d / 10));
  const h = Math.max(0, Math.floor(frames / 2));
  return p.map((_, i) => {
    let s = 0;
    let n = 0;
    for (let j = Math.max(0, i - h); j <= Math.min(p.length - 1, i + h); j++) {
      s += p[j];
      n++;
    }
    return 10 * Math.log10(s / n);
  });
}

export type SpeechResult = { syllables: number; speakingS: number; pauseS: number; rate: number; pauseRatio: number };

/**
 * Speaking rate from a read sentence: syllables are loudness peaks that rise at least `dipDb` over the
 * dip before them, are at least 0.1 s apart and are in voice (and voiced, when `voiced` is given).
 * Speaking time runs from the first to the last voice; pauses are silent stretches of 0.25 s or more.
 */
export function speechRate(env: number[], hopS = HOP_S, voiced?: (frame: number) => boolean, dipDb = 3): SpeechResult {
  const sm = smoothDb(env, Math.max(1, Math.round(0.04 / hopS)));
  const active = activeFrames(sm, 10, 25);
  const first = active.indexOf(true);
  const last = active.lastIndexOf(true);
  if (first < 0 || last <= first) return { syllables: 0, speakingS: 0, pauseS: 0, rate: 0, pauseRatio: 0 };
  const minGap = Math.max(1, Math.round(0.1 / hopS));
  const peaks: number[] = [];
  let valley = Infinity; // lowest point since the last counted peak
  for (let i = first; i <= last; i++) {
    valley = Math.min(valley, sm[i]);
    const isMax = (i === 0 || sm[i] >= sm[i - 1]) && (i === sm.length - 1 || sm[i] > sm[i + 1]);
    if (!isMax || !active[i]) continue;
    if (voiced && !voiced(i)) continue;
    const prev = peaks[peaks.length - 1];
    const roseEnough = prev === undefined || sm[i] - valley >= dipDb;
    if (!roseEnough) {
      // Same syllable: keep the higher of the two.
      if (prev !== undefined && sm[i] > sm[prev]) peaks[peaks.length - 1] = i;
      continue;
    }
    if (prev !== undefined && i - prev < minGap) {
      if (sm[i] > sm[prev]) peaks[peaks.length - 1] = i;
      continue;
    }
    peaks.push(i);
    valley = Infinity;
  }
  const speakingS = (last - first + 1) * hopS;
  let pauseFrames = 0;
  let run = 0;
  const minPause = Math.round(0.25 / hopS);
  for (let i = first; i <= last + 1; i++) {
    if (i <= last && !active[i]) run++;
    else {
      if (run >= minPause) pauseFrames += run;
      run = 0;
    }
  }
  const pauseS = pauseFrames * hopS;
  return { syllables: peaks.length, speakingS, pauseS, rate: peaks.length / speakingS, pauseRatio: pauseS / speakingS };
}

/* ------------------------------ Whole checks ------------------------------ */

export type AahResult = {
  /** Maximum phonation time, s. */
  mpt: number;
  /** Mean pitch, Hz (null when there were no samples or no clear pitch). */
  pitch: number | null;
  /** Local jitter, % (null when skipped). */
  jitter: number | null;
  /** Local shimmer, % (null when skipped). */
  shimmer: number | null;
  /** Cycles used for jitter and shimmer. */
  cycles: number;
};

/** A recording with no quiet part counts as voice only above this loudness. */
const ALL_VOICE_DB = -40;

/** The "aah" check on raw samples: phonation time, then pitch, jitter and shimmer on its steady middle. */
export function analyzeAah(x: Float32Array, sr: number): AahResult {
  const env = envelopeDb(x, sr);
  let ph = phonationTime(env);
  // No quiet part at all (started at once, tapped Stop still going): count it only if it is loud and
  // has a clear pitch nearly all the way, so a fan or a noisy room still gives nothing.
  if (ph.seconds === 0 && percentile(env, 0.1) > ALL_VOICE_DB) {
    const f = pitchTrack(x, sr, 0.1).f0;
    if (f.length && f.filter((v) => v > 0).length >= 0.8 * f.length) ph = { seconds: env.length * HOP_S, startS: 0, endS: env.length * HOP_S };
  }
  const none: AahResult = { mpt: Math.round(ph.seconds * 10) / 10, pitch: null, jitter: null, shimmer: null, cycles: 0 };
  if (ph.seconds < 1) return none;
  // The steady middle: skip the first and last 0.5 s (onset and fade), at most 3 s.
  const a = ph.startS + 0.5;
  const b = Math.min(ph.endS - 0.5, a + 3);
  if (b - a < 0.5) return none;
  const mid = x.subarray(Math.floor(a * sr), Math.floor(b * sr));
  const tr = pitchTrack(mid, sr);
  const f0 = meanPitch(tr.f0);
  if (!f0) return none;
  const cy = cyclesOf(mid, sr, f0);
  const n = cy.periods.filter(Number.isFinite).length;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  if (n < 20) return { ...none, pitch: Math.round(f0) };
  const jitter = localPerturbation(cy.periods);
  const shimmer = localPerturbation(cy.amps);
  return {
    ...none,
    pitch: Math.round(f0),
    jitter: Number.isFinite(jitter) ? r2(jitter) : null,
    shimmer: Number.isFinite(shimmer) ? r2(shimmer) : null,
    cycles: n,
  };
}

/** The sentence check on raw samples: syllable peaks counted only where the sound is voiced. */
export function analyzeSentence(x: Float32Array, sr: number): SpeechResult {
  const env = envelopeDb(x, sr);
  const tr = pitchTrack(x, sr, HOP_S * 2, 0.04);
  // Voiced if any pitch frame within ±30 ms is clearly periodic.
  const voiced = (frame: number) => {
    const j = Math.round((frame * HOP_S) / tr.hopS);
    for (let k = j - 2; k <= j + 2; k++) if ((tr.strength[k] ?? 0) >= 0.45) return true;
    return false;
  };
  return speechRate(env, HOP_S, voiced);
}

/** Metering levels (dBFS readings at `hopS` apart) to an envelope the same functions take. */
export const meteringEnv = (levels: number[]) => levels.map((d) => (Number.isFinite(d) ? Math.max(FLOOR_DB, Math.min(0, d)) : FLOOR_DB));

/* -------------------------------- Trend -------------------------------- */

export type Trend = { kind: 'first' | 'same' | 'up' | 'down'; pct: number; typical: number };

/**
 * This result next to the person's own past ones: the change from the median of up to the last 5,
 * called "about the same" within `samePct` %.
 */
export function trendOf(now: number, past: number[], samePct = 10): Trend {
  const p = past.filter((v) => Number.isFinite(v) && v > 0).slice(-5);
  if (!p.length) return { kind: 'first', pct: 0, typical: now };
  const typical = median(p);
  const pct = typical ? ((now - typical) / typical) * 100 : 0;
  return { kind: Math.abs(pct) < samePct ? 'same' : pct > 0 ? 'up' : 'down', pct: Math.round(pct), typical };
}
