/**
 * Microphone and speaker breathing checks. Pure (no React Native), so scripts/breath-checks-selftest.ts
 * checks it with bun on made-up signals. Everything runs on the phone; no sound is ever kept.
 *
 * 1. Lung function estimate (SpiroSmart-style). The person holds the phone at arm's length, breathes
 *    in fully and blows out as hard and fast as they can. The sound of air leaving the mouth gets
 *    louder with flow, so the loudness envelope (10 ms frames) is turned into a flow curve:
 *    flow ≈ K × √(sound amplitude above the room's noise) (sound pressure grows with about the square
 *    of air speed). From the flow curve: peak flow (PEF), the volume blown out in the first second
 *    (FEV1) and in total (FVC), with the quiet tail filled in by the curve's own decay.
 *    Effort checks follow the spirometry idea of an acceptable blow: a sharp start, no cough or
 *    stop, long enough, not too loud for the microphone. Best of 3.
 *    The scale K is not calibrated to this phone: these are ESTIMATES, best used against the
 *    person's own best. Predicted values use the NHANES III equations (Hankinson 1999).
 *
 * 2. Breathing during sleep with no wearable (active sonar). The speaker plays a steady 19 kHz tone
 *    most adults can't hear; the microphone hears it back, plus its echo off the sleeper's chest.
 *    Each breath moves the chest a few millimetres, which shifts the echo's phase (the tone's
 *    wavelength is about 1.8 cm). The microphone signal is mixed down to a slow I/Q (in-phase and
 *    quadrature) signal at 10 per second, band-passed to breathing speeds (6–42 a minute), then:
 *    - breathing rate: autocorrelation in 60-second windows
 *    - pauses: runs of 10–90 s where the breathing motion drops under 30% of the nearby usual level,
 *      with breathing before and after.
 *    Too much motion (turning over) or too little signal is left out of the hours counted.
 *
 * NEEDS CLINICIAN REVIEW (thresholds and the flow scale were picked by reasoning and synthetic tests,
 * not tested with patients). Never a diagnosis.
 */

/* ------------------------------- helpers ------------------------------- */

function percentile(xs: ArrayLike<number>, p: number): number {
  if (!xs.length) return 0;
  const s = Array.from(xs).sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))];
}
const median = (xs: ArrayLike<number>) => percentile(xs, 0.5);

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

function runBiquad(f: Biquad, x: Float64Array): Float64Array {
  const y = new Float64Array(x.length);
  let x1 = x[0] ?? 0;
  let x2 = x1;
  // Start in the steady state for the first value, so a constant offset doesn't ring.
  const dc = f.b0 + f.b1 + f.b2;
  let y1 = (x1 * dc) / (1 + f.a1 + f.a2);
  let y2 = y1;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const o = f.b0 * v + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = o;
    y[i] = o;
  }
  return y;
}

/** Zero-phase (forward then backward) band-pass. */
export function bandpass(x: ArrayLike<number>, lo: number, hi: number, fs: number): Float64Array {
  let y: Float64Array = Float64Array.from(x as ArrayLike<number>);
  const mean = y.reduce((a, b) => a + b, 0) / Math.max(1, y.length);
  for (let i = 0; i < y.length; i++) y[i] -= mean;
  const hp = biquad('high', lo, fs);
  const lp = biquad('low', hi, fs);
  for (const f of [hp, lp]) {
    y = runBiquad(f, y);
    y.reverse();
    y = runBiquad(f, y);
    y.reverse();
  }
  return y;
}

/* ===================== 1. Lung function estimate ===================== */

export const LUNG = {
  frameMs: 10,
  /** Flow (L/s) = K × √(amplitude over noise). Picked so a hard blow peaking near -12 dBFS at arm's length reads about 480 L/min. Not calibrated per phone. */
  K: 16,
  /** The blow must be this many times louder than the room. */
  minOverNoise: 4,
  /** From 25% of peak flow to the peak: longer than this is a slow start. (The sound of breathing in just before reaches 10–20%.) */
  startShare: 0.25,
  maxRiseS: 0.27,
  /** Shorter than this is too short (the sound fades before the lungs are empty at arm's length, so this is lenient). */
  minDurS: 1,
  /** Flow under this share of the peak ends the blow. */
  endShare: 0.05,
  /**
   * A cough or a stop: in the first second the sound all but goes away for this long, then comes back this strong.
   * Wind on a microphone flutters, and a single dip used to be called a cough on one smooth blow.
   */
  coughDip: 0.2,
  coughQuietS: 0.1,
  coughRise: 0.3,
  /** The flutter is smoothed over this long before judging how the blow went. */
  smoothS: 0.1,
  /** More than this share of samples at full scale: the phone is too close. A short burst at the start is normal for a hard blow. */
  clipShare: 0.08,
  /** Repeatable when the best two peak flows are within this share. */
  repeatShare: 0.1,
} as const;

export type EffortQuality = 'none' | 'clipped' | 'slowStart' | 'cough' | 'short' | 'good';

export type Effort = {
  quality: EffortQuality;
  /** Peak expiratory flow, L/min. */
  pef: number;
  /** Litres in the first second. */
  fev1: number;
  /** Litres in total. */
  fvc: number;
  /** Seconds from 25% of the peak to the peak. */
  riseS: number;
  /** Seconds of blowing heard. */
  durS: number;
};

const NONE: Effort = { quality: 'none', pef: 0, fev1: 0, fvc: 0, riseS: 0, durS: 0 };

/** Loudness (RMS) of each 10 ms frame, and the share of samples at full scale. */
export function frameAmps(samples: Float32Array, fs: number): { amps: Float64Array; clips: Float64Array } {
  const n = Math.max(1, Math.round((fs * LUNG.frameMs) / 1000));
  const frames = Math.floor(samples.length / n);
  const amps = new Float64Array(frames);
  const clips = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0;
    let c = 0;
    for (let i = f * n; i < (f + 1) * n; i++) {
      const v = samples[i];
      s += v * v;
      if (v >= 0.98 || v <= -0.98) c++;
    }
    amps[f] = Math.sqrt(s / n);
    clips[f] = c / n;
  }
  return { amps, clips };
}

/** Room loudness: the quietest 0.3 s of the whole recording (digital silence left out), never over the lead-in's own level. */
function quietLevel(amps: Float64Array, lead: number): number {
  let q = percentile(amps.subarray(0, lead), 0.95);
  for (let i = 0; i + 30 <= amps.length; i += 10) {
    const w = percentile(amps.subarray(i, i + 30), 0.95);
    if (w > 2e-5 && w < q) q = w;
  }
  return q;
}

/**
 * One blow from raw microphone samples (mono, -1..1). `quietS` is how long the room was quiet at the
 * start (the noise level is measured in the quietest 0.3 s there or after the blow, because people
 * are breathing in during that second); if 0, the quietest 10% of the frames are used.
 */
export function analyzeEffort(samples: Float32Array, fs: number, opts: { quietS?: number; K?: number } = {}): Effort {
  const { amps, clips } = frameAmps(samples, fs);
  if (amps.length < 20) return NONE;
  const dt = LUNG.frameMs / 1000;
  const qf = Math.round((opts.quietS ?? 0) / dt);
  // The room's level, with a margin so ordinary room noise doesn't read as a little flow.
  const noise = Math.max(1e-5, qf >= 10 ? 1.3 * quietLevel(amps, qf) : 1.8 * percentile(amps, 0.1));
  const K = opts.K ?? LUNG.K;
  const flow = new Float64Array(amps.length);
  let pk = 0;
  for (let i = 0; i < amps.length; i++) {
    const over = Math.sqrt(Math.max(0, amps[i] * amps[i] - noise * noise));
    flow[i] = K * Math.sqrt(over);
    if (flow[i] > flow[pk]) pk = i;
  }
  if (amps[pk] < noise * LUNG.minOverNoise || amps[pk] < 0.003) return NONE;
  const peak = flow[pk];
  // Start: walk back from the peak to the last frame under a quarter of it.
  let rise = pk;
  while (rise > 0 && flow[rise - 1] >= LUNG.startShare * peak) rise--;
  // How it went is judged on the sound without its flutter: one late gust is not a slow start.
  const half0 = Math.round(LUNG.smoothS / dt / 2);
  const soft = new Float64Array(flow.length);
  let top = 0;
  for (let i = 0; i < flow.length; i++) {
    let sum = 0;
    let n = 0;
    for (let j = Math.max(0, i - half0); j <= Math.min(flow.length - 1, i + half0); j++, n++) sum += flow[j];
    soft[i] = sum / n;
    if (soft[i] > top) top = soft[i];
  }
  let start = rise;
  while (start > 0 && flow[start - 1] > 0 && flow[start - 1] < flow[start]) start--;
  // End: the first 0.3 s run under 5% of the peak after it.
  const quietRun = Math.round(0.3 / dt);
  let end = amps.length - 1;
  for (let i = pk, run = 0; i < amps.length; i++) {
    run = flow[i] < LUNG.endShare * peak ? run + 1 : 0;
    if (run >= quietRun) {
      end = i - run;
      break;
    }
  }
  let full = rise;
  while (full < pk && soft[full] < 0.8 * top) full++;
  const riseS = (full - rise) * dt;
  const durS = (end - start + 1) * dt;
  // Volumes: sum of flow × time, plus the quiet tail from the decay rate near the end.
  let vol = 0;
  let fev1 = 0;
  const oneS = start + Math.round(1 / dt);
  for (let i = start; i <= end; i++) {
    vol += flow[i] * dt;
    if (i < oneS) fev1 += flow[i] * dt;
  }
  // Decay: time from half the peak to the end, as an exponential time constant.
  let half = pk;
  while (half < end && flow[half] > 0.5 * peak) half++;
  const qEnd = Math.max(0, (flow[end] + flow[Math.max(start, end - 1)] + flow[Math.max(start, end - 2)]) / 3);
  let tail = 0;
  if (end > half && qEnd > 0 && flow[half] > qEnd) {
    const tau = ((end - half) * dt) / Math.log(flow[half] / qEnd);
    tail = Math.min(qEnd * tau, vol * 0.5);
  }
  const fvc = vol + tail;
  if (end < oneS && tail > 0) {
    // The blow faded before one second: part of the tail falls inside the first second.
    const tau = tail / Math.max(1e-6, qEnd);
    const left = (oneS - end - 1) * dt;
    fev1 += tail * (1 - Math.exp(-left / Math.max(1e-6, tau)));
  }
  let clip = 0;
  for (let i = start; i <= end; i++) clip += clips[i];
  clip /= Math.max(1, end - start + 1);
  let cough = false;
  let gone = 0;
  for (let i = full; i < Math.min(end, full + Math.round(1.2 / dt)); i++) {
    if (soft[i] < LUNG.coughDip * top) gone++;
    else if (gone * dt >= LUNG.coughQuietS && soft[i] > LUNG.coughRise * top) cough = true;
    else if (soft[i] > LUNG.coughRise * top) gone = 0;
  }
  const quality: EffortQuality =
    clip > LUNG.clipShare ? 'clipped' : riseS > LUNG.maxRiseS ? 'slowStart' : cough ? 'cough' : durS < LUNG.minDurS ? 'short' : 'good';
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return { quality, pef: Math.round(peak * 60), fev1: r2(Math.min(fev1, fvc)), fvc: r2(fvc), riseS: r2(riseS), durS: r2(durS) };
}

/** Is the blow still going? `recent`: loudness of the newest 10 ms pieces, `room`: the quiet before it. For the live screen. */
export function blowState(amps: ArrayLike<number>, room: number): { heard: boolean; over: boolean; level: number } {
  let top = 0;
  let last = -1;
  for (let i = 0; i < amps.length; i++) if (amps[i] > top) top = amps[i];
  const floor = Math.max(0.003, room * LUNG.minOverNoise);
  const heard = top >= floor;
  const still = Math.max(room * 1.6, top * 0.01);
  for (let i = 0; i < amps.length; i++) if (amps[i] > still) last = i;
  let now = 0;
  const n = Math.min(10, amps.length);
  for (let i = amps.length - n; i < amps.length; i++) now += amps[i] / Math.max(1, n);
  return { heard, over: heard && amps.length - 1 - last >= 60, level: heard ? Math.min(1, Math.sqrt(now / top)) : 0 };
}

export type LungResult = {
  pef: number;
  fev1: number;
  fvc: number;
  /** FEV1 / FVC, 0..1. */
  ratio: number;
  /** How many efforts passed the checks. */
  good: number;
  /** The best two good peak flows agree within 10%. */
  repeatable: boolean;
};

/** Best of the efforts (the spirometry rule: the largest values from acceptable blows). Null if none was heard. */
export function bestOf(efforts: Effort[]): LungResult | null {
  const heard = efforts.filter((e) => e.quality !== 'none' && e.pef > 0);
  if (!heard.length) return null;
  const good = heard.filter((e) => e.quality === 'good');
  const use = good.length ? good : heard;
  const pef = Math.max(...use.map((e) => e.pef));
  const fev1 = Math.max(...use.map((e) => e.fev1));
  const fvc = Math.max(...use.map((e) => e.fvc));
  const top = good.map((e) => e.pef).sort((a, b) => b - a);
  const repeatable = top.length >= 2 && top[0] - top[1] <= LUNG.repeatShare * top[0];
  return { pef, fev1, fvc, ratio: fvc > 0 ? Math.round((Math.min(fev1, fvc) / fvc) * 100) / 100 : 0, good: good.length, repeatable };
}

export type Predicted = { pef: number; fev1: number; fvc: number };

/**
 * Typical values for age, sex and height: NHANES III (Hankinson, Odencrantz & Fedan 1999). Ages 8–80;
 * null outside that, or with no height or sex. Returns L/min for PEF, litres for FEV1 and FVC.
 * NEEDS CLINICIAN REVIEW: the current standard is GLI Global (2022), which doesn't depend on race;
 * NHANES III's simple formulas are used as a stand-in, so "typical" is rough.
 */
export function predictedLung(p: { age?: number; sex?: string | null; heightCm?: number }): Predicted | null {
  const { age, heightCm: h } = p;
  if (!age || !h || age < 8 || age > 80 || h < 100 || h > 230) return null;
  const h2 = h * h;
  const a = age;
  let fev1: number;
  let fvc: number;
  let pefLs: number;
  if (p.sex === 'M') {
    if (a < 20) {
      fev1 = -0.7453 - 0.04106 * a + 0.004477 * a * a + 0.00014098 * h2;
      fvc = -0.2584 - 0.20415 * a + 0.010133 * a * a + 0.00018642 * h2;
      pefLs = -0.5962 - 0.12357 * a + 0.013135 * a * a + 0.00024962 * h2;
    } else {
      fev1 = 0.5536 - 0.01303 * a - 0.000172 * a * a + 0.00014098 * h2;
      fvc = -0.1933 + 0.00064 * a - 0.000269 * a * a + 0.00018642 * h2;
      pefLs = 1.0523 + 0.08272 * a - 0.001301 * a * a + 0.00024962 * h2;
    }
  } else if (p.sex === 'F') {
    if (a < 18) {
      fev1 = -0.871 + 0.06537 * a + 0.00011496 * h2;
      fvc = -1.2082 + 0.05916 * a + 0.00014815 * h2;
      pefLs = -3.6181 + 0.60644 * a - 0.016846 * a * a + 0.00018623 * h2;
    } else {
      fev1 = 0.4333 - 0.00361 * a - 0.000194 * a * a + 0.00011496 * h2;
      fvc = -0.356 + 0.0187 * a - 0.000382 * a * a + 0.00014815 * h2;
      pefLs = 0.9267 + 0.06929 * a - 0.001031 * a * a + 0.00018623 * h2;
    }
  } else return null;
  if (fev1 <= 0 || fvc <= 0 || pefLs <= 0) return null;
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return { pef: Math.round(pefLs * 60), fev1: r2(fev1), fvc: r2(fvc) };
}

export type Zone = 'green' | 'yellow' | 'red';

/** Asthma-plan zones, only against the person's own best peak flow: 80% and up green, 50–79% yellow, under 50% red. */
export function peakZone(pef: number, best: number): Zone | null {
  if (!(best > 0) || !(pef > 0)) return null;
  const share = pef / best;
  return share >= 0.8 ? 'green' : share >= 0.5 ? 'yellow' : 'red';
}

/* ================== 2. Breathing during sleep (sonar) ================== */

export const SONAR = {
  /** The tone (Hz). 48 kHz playback holds exactly 19,000 cycles a second, so a 1-second file loops without a click. */
  tone: 19000,
  /** A nearby frequency with no tone, to tell the tone from background noise. */
  ref: 17500,
  /** The slow I/Q signal, samples a second. */
  baseRate: 10,
  /** Breathing speeds kept, Hz (6 to 42 breaths a minute). */
  lo: 0.1,
  hi: 0.7,
  /** Seconds in a rate window, and the step between windows. */
  epochS: 60,
  stepS: 30,
  /** A window's rate counts when its autocorrelation peak is at least this. */
  minQuality: 0.35,
  /** Breathing motion under this share of the usual level is "still". */
  pauseShare: 0.3,
  /** A pause lasts this long (s), at least and at most. */
  pauseMinS: 10,
  pauseMaxS: 90,
  /** Motion over this many times the usual level: moving around, not breathing. Left out. */
  motionTimes: 5,
  /** The tone must be this many times stronger than the reference frequency. */
  minToneSnr: 8,
} as const;

/** Mixes microphone samples down to the slow I/Q signal at the tone (and at the reference frequency). */
export class SonarMixer {
  readonly i: number[] = [];
  readonly q: number[] = [];
  /** Tone strength over the reference, the last few seconds (to check the speaker reaches the microphone). */
  snr = 0;
  /** How many 3-second blocks there were, and how many had the tone clearly in them. */
  blocks = 0;
  goodBlocks = 0;
  private fs = 0;
  private block = 0;
  private n = 0;
  private ai = 0;
  private aq = 0;
  private ri = 0;
  private rq = 0;
  // Rotating phasors for the tone and the reference.
  private c = 1;
  private s = 0;
  private dc = 1;
  private ds = 0;
  private rc = 1;
  private rs = 0;
  private drc = 1;
  private drs = 0;
  private toneSum = 0;
  private refSum = 0;
  private sumN = 0;
  constructor(
    private readonly tone: number = SONAR.tone,
    private readonly ref: number = SONAR.ref,
  ) {}

  /** The tone was heard most of the time: one covered moment doesn't spoil a night. */
  get toneOk(): boolean {
    return this.blocks > 0 && this.goodBlocks >= 0.5 * this.blocks;
  }

  private setRate(fs: number) {
    this.fs = fs;
    this.block = Math.max(1, Math.round(fs / SONAR.baseRate));
    this.dc = Math.cos((2 * Math.PI * this.tone) / fs);
    this.ds = Math.sin((2 * Math.PI * this.tone) / fs);
    this.drc = Math.cos((2 * Math.PI * this.ref) / fs);
    this.drs = Math.sin((2 * Math.PI * this.ref) / fs);
  }

  push(x: Float32Array, fs: number) {
    if (fs !== this.fs) this.setRate(fs);
    let { c, s, rc, rs, ai, aq, ri, rq, n } = this;
    const { dc, ds, drc, drs, block } = this;
    for (let k = 0; k < x.length; k++) {
      const v = x[k];
      ai += v * c;
      aq -= v * s;
      ri += v * rc;
      rq -= v * rs;
      const c2 = c * dc - s * ds;
      s = s * dc + c * ds;
      c = c2;
      const r2 = rc * drc - rs * drs;
      rs = rs * drc + rc * drs;
      rc = r2;
      if (++n >= block) {
        this.i.push(ai / block);
        this.q.push(aq / block);
        this.toneSum += Math.hypot(ai, aq) / block;
        this.refSum += Math.hypot(ri, rq) / block;
        if (++this.sumN >= SONAR.baseRate * 3) {
          this.snr = this.toneSum / Math.max(1e-9, this.refSum);
          this.blocks++;
          if (this.snr >= SONAR.minToneSnr) this.goodBlocks++;
          this.toneSum = this.refSum = this.sumN = 0;
        }
        ai = aq = ri = rq = 0;
        n = 0;
        // Keep the phasors on the unit circle.
        const g = 1 / Math.hypot(c, s);
        c *= g;
        s *= g;
        const h = 1 / Math.hypot(rc, rs);
        rc *= h;
        rs *= h;
      }
    }
    Object.assign(this, { c, s, rc, rs, ai, aq, ri, rq, n });
  }
}

export type SonarResult = {
  /** Minutes of signal. */
  minutes: number;
  /** Hours that could be read (not moving, signal strong enough). */
  validHours: number;
  /** Median breathing rate, breaths a minute, or null if no window was clear. */
  rate: number | null;
  /** Each clear window: start minute and rate. */
  rates: { min: number; rate: number }[];
  /** Pauses of 10 s or more. */
  pauses: number;
  /** Start of each pause, seconds from the beginning, and its length. */
  pauseAt: { s: number; len: number }[];
  /** Pauses per hour of readable time, or null under half an hour. */
  perHour: number | null;
};

/** Autocorrelation rate for one window. */
function windowRate(x: Float64Array, fs: number): { rate: number; quality: number } | null {
  const n = x.length;
  let e = 0;
  for (let i = 0; i < n; i++) e += x[i] * x[i];
  if (e <= 0) return null;
  const minLag = Math.floor((60 / 42) * fs);
  const maxLag = Math.min(n - 1, Math.ceil((60 / 6) * fs));
  const acf = new Float64Array(maxLag + 2);
  for (let L = minLag - 1; L <= maxLag + 1 && L < n; L++) {
    let s = 0;
    for (let i = 0; i + L < n; i++) s += x[i] * x[i + L];
    acf[L] = s / e;
  }
  let best = -1;
  for (let L = minLag; L <= maxLag; L++) if (acf[L] > acf[L - 1] && acf[L] >= acf[L + 1] && (best < 0 || acf[L] > acf[best])) best = L;
  if (best < 0) return null;
  // Parabolic refinement of the peak.
  const a = acf[best - 1];
  const b = acf[best];
  const c = acf[best + 1];
  const den = a - 2 * b + c;
  const lag = best + (den !== 0 ? (0.5 * (a - c)) / den : 0);
  return { rate: (60 * fs) / lag, quality: b };
}

/** One clean breathing signal for a window: a straight-line projection for small chest motion, the unwrapped angle for big. */
function motionSignal(bi: Float64Array, bq: Float64Array): Float64Array {
  const n = bi.length;
  let sii = 0;
  let sqq = 0;
  let siq = 0;
  for (let k = 0; k < n; k++) {
    sii += bi[k] * bi[k];
    sqq += bq[k] * bq[k];
    siq += bi[k] * bq[k];
  }
  const tr = sii + sqq;
  const det = sii * sqq - siq * siq;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l1 = tr / 2 + disc;
  const l2 = tr / 2 - disc;
  const out = new Float64Array(n);
  if (l1 <= 0) return out;
  if (l2 / l1 < 0.1) {
    // Nearly a line: project onto the main axis.
    const ang = 0.5 * Math.atan2(2 * siq, sii - sqq);
    const ux = Math.cos(ang);
    const uy = Math.sin(ang);
    for (let k = 0; k < n; k++) out[k] = bi[k] * ux + bq[k] * uy;
    return out;
  }
  // An arc: the angle around its middle follows the chest.
  let prev = Math.atan2(bq[0], bi[0]);
  let acc = prev;
  out[0] = acc;
  for (let k = 1; k < n; k++) {
    const a = Math.atan2(bq[k], bi[k]);
    let d = a - prev;
    if (d > Math.PI) d -= 2 * Math.PI;
    else if (d < -Math.PI) d += 2 * Math.PI;
    acc += d;
    out[k] = acc;
    prev = a;
  }
  let m = 0;
  for (let k = 0; k < n; k++) m += out[k];
  m /= n;
  for (let k = 0; k < n; k++) out[k] -= m;
  return out;
}

/** Breathing rate and pauses from the slow I/Q signal. */
export function analyzeSonar(I: ArrayLike<number>, Q: ArrayLike<number>, fs: number = SONAR.baseRate): SonarResult {
  const n = Math.min(I.length, Q.length);
  const minutes = n / fs / 60;
  const empty: SonarResult = { minutes, validHours: 0, rate: null, rates: [], pauses: 0, pauseAt: [], perHour: null };
  if (n < fs * 60) return empty;
  const bi = bandpass(Array.prototype.slice.call(I, 0, n) as number[], SONAR.lo, SONAR.hi, fs);
  const bq = bandpass(Array.prototype.slice.call(Q, 0, n) as number[], SONAR.lo, SONAR.hi, fs);

  // Breathing motion, once a second: RMS of the band-passed I/Q over 4 s around that second.
  const secs = Math.floor(n / fs);
  const amp = new Float64Array(secs);
  const half = 2 * fs;
  for (let s = 0; s < secs; s++) {
    const c = s * fs + Math.floor(fs / 2);
    const a = Math.max(0, c - half);
    const b = Math.min(n, c + half);
    let e = 0;
    for (let k = a; k < b; k++) e += bi[k] * bi[k] + bq[k] * bq[k];
    amp[s] = Math.sqrt(e / Math.max(1, b - a));
  }
  // The usual level near each second: the median of 30-second block medians within ±2 minutes.
  const blockS = 30;
  const blocks = Math.ceil(secs / blockS);
  const bmed = new Float64Array(blocks);
  for (let b = 0; b < blocks; b++) bmed[b] = median(amp.subarray(b * blockS, Math.min(secs, (b + 1) * blockS)));
  // The noise level in the breathing band, from the band just above it (1.5–4.5 Hz, where breathing has little power).
  const ni = bandpass(Array.prototype.slice.call(I, 0, n) as number[], 1.5, Math.min(4.5, fs * 0.45), fs);
  const nq = bandpass(Array.prototype.slice.call(Q, 0, n) as number[], 1.5, Math.min(4.5, fs * 0.45), fs);
  let ne = 0;
  for (let k = 0; k < n; k++) ne += ni[k] * ni[k] + nq[k] * nq[k];
  const floor = Math.max(1e-12, Math.sqrt(ne / n) * Math.sqrt((SONAR.hi - SONAR.lo) / 3));
  const usual = new Float64Array(blocks);
  for (let b = 0; b < blocks; b++) usual[b] = median(bmed.subarray(Math.max(0, b - 4), Math.min(blocks, b + 5)));

  // Each second: 'b' breathing, 'l' low (still), 'm' moving, 'x' unreadable.
  const state = new Array<string>(secs);
  let valid = 0;
  for (let s = 0; s < secs; s++) {
    const u = usual[Math.floor(s / blockS)];
    if (u < 3 * floor) state[s] = 'x';
    else if (amp[s] > SONAR.motionTimes * u) state[s] = 'm';
    else if (amp[s] < SONAR.pauseShare * u) state[s] = 'l';
    else state[s] = 'b';
    if (state[s] !== 'x' && state[s] !== 'm') valid++;
  }
  // Pauses: a run of 'l' of 10–90 s with breathing within 15 s before and after. The 4-second level
  // window shortens a still run by about 3 s at its edges, so that is added back.
  const smear = 3;
  const pauseAt: { s: number; len: number }[] = [];
  const near = (from: number, to: number) => {
    for (let s = Math.max(0, from); s < Math.min(secs, to); s++) if (state[s] === 'b') return true;
    return false;
  };
  for (let s = 0; s < secs; ) {
    if (state[s] !== 'l') {
      s++;
      continue;
    }
    let e = s;
    while (e < secs && state[e] === 'l') e++;
    const len = e - s + smear;
    if (len >= SONAR.pauseMinS && len <= SONAR.pauseMaxS && near(s - 15, s) && near(e, e + 15)) pauseAt.push({ s: Math.max(0, s - 1), len });
    s = e;
  }

  // Rate: 60-second windows every 30 s, where the chest was breathing (not moving, not still).
  const rates: { min: number; rate: number }[] = [];
  const W = SONAR.epochS * fs;
  for (let a = 0; a + W <= n; a += SONAR.stepS * fs) {
    const s0 = Math.floor(a / fs);
    let breathing = 0;
    for (let s = s0; s < s0 + SONAR.epochS && s < secs; s++) if (state[s] === 'b') breathing++;
    if (breathing < SONAR.epochS * 0.8) continue;
    const r = windowRate(motionSignal(bi.subarray(a, a + W), bq.subarray(a, a + W)), fs);
    if (r && r.quality >= SONAR.minQuality) rates.push({ min: Math.round((a / fs / 60) * 10) / 10, rate: Math.round(r.rate * 10) / 10 });
  }
  const validHours = valid / 3600;
  return {
    minutes: Math.round(minutes * 10) / 10,
    validHours: Math.round(validHours * 100) / 100,
    rate: rates.length ? Math.round(median(rates.map((r) => r.rate)) * 10) / 10 : null,
    rates,
    pauses: pauseAt.length,
    pauseAt,
    perHour: validHours >= 0.5 ? Math.round((pauseAt.length / validHours) * 10) / 10 : null,
  };
}

/** A 1-second, 48 kHz, 16-bit mono WAV of the tone (loops without a click: a whole number of cycles). */
export function toneWav(freq: number = SONAR.tone, rate = 48000, level = 0.5): Uint8Array {
  const n = rate;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const s = (o: number, t: string) => [...t].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  s(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  s(8, 'WAVE');
  s(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  s(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(level * 32767 * Math.sin((2 * Math.PI * freq * i) / rate)), true);
  return new Uint8Array(buf);
}
