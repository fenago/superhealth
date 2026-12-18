/**
 * The math behind the front-camera face checks. Pure: no React Native, so scripts/face-checks-selftest.ts
 * runs it with bun on made-up signals.
 *
 * - Face symmetry (stroke check, tools/fast.tsx): mouth-corner height and eye opening, left against right,
 *   compared with the person's own saved "normal face" when there is one.
 * - Pulse from the face (tools/face-pulse.tsx): remote photoplethysmography. Each heartbeat makes the skin a
 *   tiny bit less green; the color of the forehead and cheeks over 30 seconds gives the beat rate (FFT).
 * - Pupil response (tools/pupil.tsx): how much and how fast the pupil narrows when the light comes on.
 * - Eye and skin color (tools/eye-color.tsx): yellow whites of the eyes, pale inner eyelid or nail beds,
 *   against a white paper reference. ESTIMATES ONLY (lib/camera-estimates.ts).
 *
 * None of these is a diagnosis. Every screen says so and points to 911, a doctor or a blood test.
 */

import { beatFacts } from '@/lib/beat';
export type Pt = { x: number; y: number };
export type RGB = [number, number, number];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : NaN);

/* ------------------------------------------------------------------ */
/* Face symmetry                                                       */
/* ------------------------------------------------------------------ */

/** One eye's corners and lids, in image pixels (y down). */
export type EyeMarks = { inner: Pt; outer: Pt; top: Pt; bottom: Pt };
/** A and B are the image's left and right sides (which side is the person's own left doesn't matter here). */
export type FaceMarks = { mouthA: Pt; mouthB: Pt; eyeA: EyeMarks; eyeB: EyeMarks; yawDeg?: number | null };

export type Symmetry = {
  /** Mouth corner A minus B, measured across the eye line, as a share of the distance between the eyes (+ = A lower). */
  mouth: number;
  /** Eye opening A minus B, as a share of their average (− = A more closed). */
  eye: number;
  /** 0 = even; 1 = the "clearly uneven" line. */
  index: number;
  /** 0–100, higher is more even (saved as the 'Face symmetry' reading). */
  score: number;
  /** Head turned too far to judge. */
  turned: boolean;
};

/** Mouth corners this far apart (share of eye distance) count as clearly uneven. */
export const MOUTH_T = 0.07;
/** Eye openings this different (share of their average) count as clearly uneven. */
export const EYE_T = 0.35;
/** Turned further than this (degrees), the photo can't be judged. */
export const YAW_MAX = 20;

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Symmetry of a smiling face. The level is the line through the eye corners (corners barely move when a lid
 * droops), so a tilted head doesn't count as a droop.
 */
export function faceSymmetry(m: FaceMarks): Symmetry | null {
  const cA = mid(m.eyeA.inner, m.eyeA.outer);
  const cB = mid(m.eyeB.inner, m.eyeB.outer);
  const d = sub(cB, cA);
  const D = Math.hypot(d.x, d.y);
  if (!(D > 1)) return null;
  const u = { x: d.x / D, y: d.y / D };
  const n = { x: -u.y, y: u.x }; // "down" across the eye line (image y grows downward)
  const mouth = dot(sub(m.mouthA, m.mouthB), n) / D;
  const open = (e: EyeMarks) => Math.abs(dot(sub(e.bottom, e.top), n)) / Math.max(1e-6, Math.abs(dot(sub(e.outer, e.inner), u)));
  const oA = open(m.eyeA);
  const oB = open(m.eyeB);
  const avg = (oA + oB) / 2;
  const eye = avg > 1e-6 ? (oA - oB) / avg : 0;
  const index = Math.max(Math.abs(mouth) / MOUTH_T, Math.abs(eye) / EYE_T);
  if (!Number.isFinite(index)) return null;
  return { mouth, eye, index, score: Math.round(100 * (1 - clamp(index / 2, 0, 1))), turned: Math.abs(m.yawDeg ?? 0) > YAW_MAX };
}

export type DroopVerdict = { verdict: 'droop' | 'even' | 'unsure'; index: number; vsBaseline: boolean };

/**
 * Droop or not. With a saved normal face, only the change from it counts (many faces are a little uneven
 * every day). Between the two lines the answer is "unsure": the person must look for themselves.
 */
export function droopVerdict(now: Symmetry, base?: Pick<Symmetry, 'mouth' | 'eye'> | null): DroopVerdict {
  if (now.turned) return { verdict: 'unsure', index: now.index, vsBaseline: !!base };
  const index = base ? Math.max(Math.abs(now.mouth - base.mouth) / MOUTH_T, Math.abs(now.eye - base.eye) / EYE_T) : now.index;
  const droopAt = base ? 1 : 1.2;
  const verdict = index >= droopAt ? 'droop' : index < 0.6 ? 'even' : 'unsure';
  return { verdict, index, vsBaseline: !!base };
}

/* ------------------------------------------------------------------ */
/* Pulse from the face (remote photoplethysmography)                   */
/* ------------------------------------------------------------------ */

export type RgbSample = { t: number; r: number; g: number; b: number };
export const RPPG_HZ = 30;
export const BPM_LO = 42;
export const BPM_HI = 180;

/** Even spacing in time (cameras drop frames), by straight-line filling. */
export function resample(samples: RgbSample[], hz = RPPG_HZ): { r: number[]; g: number[]; b: number[] } {
  const s = samples.filter((x) => [x.t, x.r, x.g, x.b].every(Number.isFinite)).sort((a, b) => a.t - b.t);
  const out = { r: [] as number[], g: [] as number[], b: [] as number[] };
  if (s.length < 2) return out;
  const n = Math.floor((s.at(-1)!.t - s[0].t) * hz) + 1;
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = s[0].t + i / hz;
    while (j < s.length - 2 && s[j + 1].t < t) j++;
    const a = s[j];
    const b = s[j + 1];
    const f = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
    out.r.push(a.r + (b.r - a.r) * f);
    out.g.push(a.g + (b.g - a.g) * f);
    out.b.push(a.b + (b.b - a.b) * f);
  }
  return out;
}

/** Remove slow drift (light changes, breathing) with a centered moving average. */
export function detrend(xs: number[], win: number): number[] {
  const h = Math.max(1, Math.floor(win / 2));
  const pre = [0];
  for (const v of xs) pre.push(pre.at(-1)! + v);
  return xs.map((v, i) => {
    const lo = Math.max(0, i - h);
    const hi = Math.min(xs.length, i + h + 1);
    return v - (pre[hi] - pre[lo]) / (hi - lo);
  });
}

/** In-place radix-2 FFT (length must be a power of 2). */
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
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar;
        im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar;
        im[i + k] += ai;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** The strongest beat rate in a signal, with its signal-to-noise ratio (dB) over the heart-rate band. */
export function spectralPeak(x: number[], hz = RPPG_HZ, lo = BPM_LO / 60, hi = BPM_HI / 60): { hz: number; snr: number } | null {
  if (x.length < hz * 5) return null;
  let n = 1;
  while (n < Math.max(4096, x.length)) n <<= 1;
  const re = new Array(n).fill(0);
  const im = new Array(n).fill(0);
  const m = mean(x);
  for (let i = 0; i < x.length; i++) re[i] = (x[i] - m) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (x.length - 1))); // Hann
  fft(re, im);
  const df = hz / n;
  const p = (k: number) => re[k] * re[k] + im[k] * im[k];
  const k0 = Math.ceil(lo / df);
  const k1 = Math.min(n / 2 - 1, Math.floor(hi / df));
  let best = k0;
  for (let k = k0; k <= k1; k++) if (p(k) > p(best)) best = k;
  // Finer than one bin: a parabola through the peak and its neighbors.
  const a = p(best - 1);
  const b = p(best);
  const c = p(best + 1);
  const shift = a - 2 * b + c !== 0 ? clamp((0.5 * (a - c)) / (a - 2 * b + c), -0.5, 0.5) : 0;
  const f = (best + shift) * df;
  const near = (k: number, g: number) => Math.abs(k * df - g) <= 0.1;
  let sig = 0;
  let all = 0;
  for (let k = k0; k <= Math.min(n / 2 - 1, Math.floor((hi * 1.5) / df)); k++) {
    all += p(k);
    if (near(k, f) || near(k, 2 * f)) sig += p(k);
  }
  const noise = Math.max(1e-12, all - sig);
  return { hz: f, snr: 10 * Math.log10(Math.max(1e-12, sig) / noise) };
}

/** CHROM (de Haan & Jeanne, 2013): a color mix that cancels most of the light changes from moving. */
export function chrom(r: number[], g: number[], b: number[]): number[] {
  const norm = (xs: number[]) => {
    const m = mean(xs) || 1;
    return xs.map((v) => v / m);
  };
  const R = norm(r);
  const G = norm(g);
  const B = norm(b);
  const X = R.map((v, i) => 3 * v - 2 * G[i]);
  const Y = R.map((v, i) => 1.5 * v + G[i] - 1.5 * B[i]);
  const sd = (xs: number[]) => {
    const m = mean(xs); // once: working it out for every value made the phone do a million steps
    return Math.sqrt(mean(xs.map((v) => (v - m) ** 2)));
  };
  const alpha = sd(Y) > 0 ? sd(X) / sd(Y) : 0;
  return X.map((v, i) => v - alpha * Y[i]);
}

export type RppgResult = { bpm: number; snr: number; quality: number; method: 'green' | 'chrom' };
/** Lowest signal-to-noise (dB) we show a number for. */
export const RPPG_MIN_SNR = -2;

/** Beats per minute from the face color (green channel, with CHROM as a second opinion; the clearer wins). */
export function rppgBpm(samples: RgbSample[], hz = RPPG_HZ): RppgResult | null {
  const { r, g, b } = resample(samples, hz);
  if (g.length < hz * 8) return null;
  const gm = mean(g) || 1;
  const win = Math.round(hz * 1.5);
  const green = detrend(g.map((v) => -(v / gm - 1)), win);
  const ch = detrend(chrom(r, g, b), win);
  const cands = [
    { method: 'green' as const, pk: spectralPeak(green, hz) },
    { method: 'chrom' as const, pk: spectralPeak(ch, hz) },
  ].filter((c) => c.pk);
  if (!cands.length) return null;
  const best = cands.sort((x, y) => y.pk!.snr - x.pk!.snr)[0];
  const snr = best.pk!.snr;
  if (snr < RPPG_MIN_SNR) return null;
  return { bpm: Math.round(best.pk!.hz * 60), snr, quality: clamp((snr - RPPG_MIN_SNR) / 8, 0, 1), method: best.method };
}

/** The face reading's rules (measured in scripts/face-checks-selftest.ts on moving faces with and without a pulse). */
const READ_WIN = 12; // seconds
const READ_STEP = 2;
const READ_SNR = -1; // dB over the whole recording
const READ_SHARE = 0.6; // of the windows that must agree within 5 beats
const READ_LOW = 52; // below this, movement and light drift look most like a pulse: ask for a clearer signal
/** Under this, one way of reading it is not enough unless it is very clear. */
const READ_SLOW = 58;
export type FaceWhy = 'short' | 'dark' | 'moving' | 'weak';
export type FaceRead = { ok: true; bpm: number; quality: number } | { ok: false; why: FaceWhy };

/**
 * One beat rate for a whole recording, or null. `part(i, n)` gives n values of the signal from i. The rate must hold
 * over the whole recording, agree across its windows, and stay the strongest when slower changes (movement, pressure,
 * light) are let in too. Shared by the face check and the fingertip check (lib/pulse.ts).
 */
export function steadyRate(part: (i: number, n: number) => number[], len: number, hz = RPPG_HZ): { bpm: number; quality: number } | null {
  const s = steadyFacts(part, len, hz);
  return s?.ok ? { bpm: s.bpm, quality: s.quality } : null;
}

/** The same, with every number behind the decision: the check log (lib/check-log.ts) needs to say why one failed. */
export function steadyFacts(part: (i: number, n: number) => number[], len: number, hz = RPPG_HZ): { ok: boolean; bpm: number; quality: number; snr: number; agree: number; wide: number } | null {
  const w = READ_WIN * hz;
  const all = spectralPeak(detrend(part(0, len), hz * 1.5), hz);
  const wide = spectralPeak(detrend(part(0, len), hz * 2), hz, 0.4);
  if (!all || !wide) return null;
  const bpm = all.hz * 60;
  let n = 0;
  let agree = 0;
  for (let i = 0; i + w <= len; i += READ_STEP * hz) {
    n++;
    const pk = spectralPeak(detrend(part(i, w), hz * 1.5), hz);
    if (pk && pk.snr > -4 && Math.abs(pk.hz * 60 - bpm) <= 5) agree++;
  }
  const low = bpm < READ_LOW;
  const steady = n >= 4 && agree / n >= (low ? 0.8 : READ_SHARE);
  const ok = steady && all.snr >= (low ? 2 : READ_SNR) && Math.abs(wide.hz * 60 - bpm) <= 5;
  const d2 = (v: number) => Math.round(v * 100) / 100;
  return { ok, bpm: Math.round(bpm), quality: clamp((all.snr + 2) / 8, 0, 1), snr: d2(all.snr), agree: n ? d2(agree / n) : 0, wide: Math.round(wide.hz * 60) };
}

/**
 * The number to show and save, or why there isn't one. Only the color mix that cancels brightness changes (CHROM)
 * counts: the green channel alone reads small head movements as a slow pulse.
 */
export function rppgRead(samples: RgbSample[], boxes: { x: number; y: number; w: number }[] = [], hz = RPPG_HZ): FaceRead {
  const { r, g, b } = resample(samples, hz);
  if (g.length < hz * 20) return { ok: false, why: 'short' };
  const held = rppgFacts(samples, hz);
  // Second way: red against green, by its rhythm (lib/beat.ts).
  const beat = beatFacts(samples).find((f) => f.color === 'rg');
  // A slow number is what swaying and breathing imitate best: it must be very clear, or both ways must find it.
  const slow = (bpm: number) => bpm < READ_SLOW;
  const both = !!held && !!beat && beat.bpm > 0 && Math.abs(held.bpm - beat.bpm) <= 5;
  const clear = !!held && held.snr >= 4.5 && held.agree >= 0.9;
  if (held?.ok && (!slow(held.bpm) || clear || both)) return { ok: true, bpm: held.bpm, quality: held.quality };
  if (beat?.ok && (!slow(beat.bpm) || (both && held.agree >= READ_SHARE))) return { ok: true, bpm: beat.bpm, quality: beat.quality };
  const light = mean(r.map((v, i) => 0.299 * v + 0.587 * g[i] + 0.114 * b[i]));
  if (light < 40) return { ok: false, why: 'dark' };
  return { ok: false, why: faceMoved(boxes) ? 'moving' : 'weak' };
}

/** The numbers behind that decision (for the check log). */
export function rppgFacts(samples: RgbSample[], hz = RPPG_HZ) {
  const { r, g, b } = resample(samples, hz);
  return steadyFacts((i, n) => chrom(r.slice(i, i + n), g.slice(i, i + n), b.slice(i, i + n)), g.length, hz);
}

/** Where the face sits in the camera picture (0–1): too small to read, half out of the picture, or good. */
export type FacePlace = 'ok' | 'far' | 'center';
/** A face this much of the picture's width gives enough skin to read. */
export const FACE_MIN_W = 0.2;
export function facePlace(box: [number, number, number, number]): FacePlace {
  const [x, y, w, h] = box;
  const cx = x + w / 2;
  if (x < -0.05 || x + w > 1.05 || y < -0.05 || y + h > 1.1 || cx < 0.2 || cx > 0.8) return 'center';
  return w < FACE_MIN_W ? 'far' : 'ok';
}

/** What to tell the person while they move: nearer, further, to the middle, or just right. */
export type FaceGuide = FacePlace | 'close';
/** Wider than this, the forehead or chin soon leaves the picture. */
export const FACE_MAX_W = 0.72;
/** Like facePlace, plus "too close". It takes a little extra to count as right again, so the words don't flicker at the edge. */
export function faceGuide(box: [number, number, number, number], before: FaceGuide | null = null): FaceGuide {
  const w = box[2];
  if (w > (before === 'close' ? FACE_MAX_W - 0.06 : FACE_MAX_W)) return 'close';
  const place = facePlace(box);
  return place === 'ok' && before === 'far' && w < FACE_MIN_W + 0.03 ? 'far' : place;
}
/** Where the face is on the "too far … too close" line, 0 to 1, and where the good part starts and ends. */
const LINE = [0.08, 0.88];
const onLine = (w: number) => Math.max(0, Math.min(1, (w - LINE[0]) / (LINE[1] - LINE[0])));
export const faceLine = (w: number) => ({ at: onLine(w), from: onLine(FACE_MIN_W), to: onLine(FACE_MAX_W) });

/** The face wandered by more than a tenth of its own width. */
export function faceMoved(boxes: { x: number; y: number; w: number }[]): boolean {
  if (boxes.length < 10) return false;
  const size = median(boxes.map((b) => b.w)) || 1;
  const sd = (xs: number[]) => {
    const m = mean(xs); // once: working it out for every value made the phone do a million steps
    return Math.sqrt(mean(xs.map((v) => (v - m) ** 2)));
  };
  return Math.max(sd(boxes.map((b) => b.x + b.w / 2)), sd(boxes.map((b) => b.y))) / size > 0.1;
}

/** The number shown while measuring (last seconds only): from the same color mix, and only when it's clear. */
export function rppgLive(samples: RgbSample[], hz = RPPG_HZ): number | null {
  const { r, g, b } = resample(samples, hz);
  if (g.length < hz * 10) return null;
  const pk = spectralPeak(detrend(chrom(r, g, b), hz * 1.5), hz);
  return pk && pk.snr >= 1 ? Math.round(pk.hz * 60) : null;
}

/** Readings over sliding windows (seconds), and their middle: steadier than one long window when someone moves. */
export function rppgSteady(samples: RgbSample[], win = 12, step = 2, hz = RPPG_HZ): { bpm: number; spread: number; readings: number[] } | null {
  const s = [...samples].sort((a, b) => a.t - b.t);
  if (s.length < 2) return null;
  const readings: number[] = [];
  for (let t = s[0].t; t + win <= s.at(-1)!.t + 1e-9; t += step) {
    const r = rppgBpm(
      s.filter((x) => x.t >= t && x.t <= t + win),
      hz,
    );
    if (r) readings.push(r.bpm);
  }
  if (readings.length < 3) return null;
  const m = median(readings);
  const spread = median(readings.map((v) => Math.abs(v - m)));
  return { bpm: Math.round(m), spread, readings };
}

/* ------------------------------------------------------------------ */
/* Pupil response to light                                             */
/* ------------------------------------------------------------------ */

/** d: pupil size as a share of eye width. open: lid opening (a blink is near 0). */
export type PupilSample = { t: number; d: number; open?: number };
export type PupilResult = {
  ok: boolean;
  baseline: number;
  smallest: number;
  /** How much it narrowed, % of its size before the light. */
  constrictionPct: number;
  /** From the light coming on to the pupil starting to narrow. */
  latencyMs: number | null;
  /** Fastest narrowing, % of the starting size per second. */
  maxSpeedPctPerS: number;
};
export const BLINK_OPEN = 0.12;
/** Less than this (%), the response is too small to tell from noise. */
export const PUPIL_MIN_PCT = 4;

/** Wider than this share of the eye's width is the whole dark iris, not the pupil (a pupil is 2–8 mm of about 24). */
export const PUPIL_MAX_D = 0.4;
/** Nothing narrows sooner than this (s) after a light: anything earlier is a squint or noise. */
const PUPIL_MIN_LATENCY = 0.1;

const smooth = (xs: number[], half: number) => xs.map((_, i) => median(xs.slice(Math.max(0, i - half), i + half + 1)));

export function pupilResponse(samples: PupilSample[], flashAt: number): PupilResult | null {
  const s = samples.filter((x) => Number.isFinite(x.d) && x.d > 0 && (x.open == null || x.open >= BLINK_OPEN)).sort((a, b) => a.t - b.t);
  // Squinting at the flash: the lid covers part of the pupil, so those moments aren't narrowing.
  const lids = s.filter((x) => x.t < flashAt && x.open != null).map((x) => x.open as number);
  const openMin = lids.length ? 0.7 * median(lids) : 0;
  for (let i = s.length - 1; i >= 0; i--) if (s[i].t >= flashAt && s[i].open != null && s[i].open! < openMin) s.splice(i, 1);
  const sm = smooth(s.map((x) => x.d), 2);
  const pts = s.map((x, i) => ({ t: x.t, d: sm[i] }));
  const pre = pts.filter((p) => p.t >= flashAt - 1.2 && p.t < flashAt);
  const post = pts.filter((p) => p.t >= flashAt && p.t <= flashAt + 2.5);
  if (pre.length < 5 || post.length < 10) return null;
  const baseline = median(pre.map((p) => p.d));
  const noise = median(pre.map((p) => Math.abs(p.d - baseline))) || baseline * 0.01;
  // The smallest size it held for about a quarter second, not one noisy frame.
  const held = (ps: { d: number }[]) => Math.min(...smooth(ps.map((p) => p.d), 4));
  const smallest = held(post);
  const amp = baseline - smallest;
  const constrictionPct = Math.max(0, (amp / baseline) * 100);
  const onset = post.find((p) => p.t >= flashAt + PUPIL_MIN_LATENCY && p.d <= baseline - Math.max(0.1 * amp, 2 * noise));
  let maxSpeed = 0;
  for (let i = 1; i < post.length - 1; i++) {
    const dt = post[i + 1].t - post[i - 1].t;
    if (dt > 0) maxSpeed = Math.max(maxSpeed, -(post[i + 1].d - post[i - 1].d) / dt);
  }
  // A real response goes below anything seen before the light, and stays mostly down while the light is on.
  const after = post.filter((p) => p.t >= flashAt + 0.9).map((p) => p.d);
  const stays = after.length >= 5 && median(after) <= baseline - 0.5 * amp;
  const ok = baseline <= PUPIL_MAX_D && constrictionPct >= PUPIL_MIN_PCT && amp > 3 * noise && baseline - held(pre) < 0.6 * amp && stays && !!onset;
  return {
    ok,
    baseline,
    smallest,
    constrictionPct: Math.round(constrictionPct * 10) / 10,
    latencyMs: onset ? Math.round((onset.t - flashAt) * 1000) : null,
    maxSpeedPctPerS: Math.round((maxSpeed / baseline) * 1000) / 10,
  };
}

/** Compared with the person's earlier checks: "about the same", "smaller" or "bigger" (10 points or more). */
export function pupilTrend(now: number, past: number[]): 'same' | 'less' | 'more' | null {
  if (!past.length) return null;
  const m = median(past);
  return now <= m - 10 ? 'less' : now >= m + 10 ? 'more' : 'same';
}

/* ------------------------------------------------------------------ */
/* Eye and skin color (ESTIMATES ONLY)                                 */
/* ------------------------------------------------------------------ */

const toLinear = (c: number) => {
  const v = clamp(c / 255, 0, 1);
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

/** A white reference must be bright and close to gray, or it can't correct the light. */
export function whiteOk(w: RGB | null | undefined): w is RGB {
  if (!w || w.some((v) => !Number.isFinite(v))) return false;
  const hi = Math.max(...w);
  const lo = Math.min(...w);
  return lo >= 100 && hi / Math.max(1, lo) <= 1.6;
}

/**
 * CIELAB of a color seen next to a white reference: each channel is divided by the white's (so warm or
 * cool light cancels out), then converted with that white as the reference. Without a usable white,
 * the camera's own white balance is trusted (less reliable).
 */
export function labVsWhite(target: RGB, white?: RGB | null): { L: number; a: number; b: number; referenced: boolean } {
  const referenced = whiteOk(white);
  const t = target.map(toLinear);
  const w = referenced ? (white as RGB).map(toLinear) : [1, 1, 1];
  const [r, g, b] = t.map((v, i) => v / Math.max(1e-4, w[i]));
  // Linear sRGB → XYZ (D65), then relative to the reference white (1,1,1) → XYZ of D65.
  const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505;
  const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089;
  const f = (v: number) => (v > 216 / 24389 ? Math.cbrt(v) : (24389 / 27 * v + 16) / 116);
  const fx = f(X);
  const fy = f(Y);
  const fz = f(Z);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz), referenced };
}

/**
 * Is the tapped color the pink inside of the eyelid or a nail bed? Skin of every shade, and nail beds with
 * their own brown color (common in darker skin), are clearly more yellow-brown than pink. Their redness
 * says nothing about paleness, so no number is given.
 */
export function pinkTissue(tissue: RGB, white?: RGB | null): boolean {
  const { a, b } = labVsWhite(tissue, white);
  return a > 0 && b <= 1.2 * a;
}

/** 0–100, higher = more yellow whites of the eyes (3 × CIELAB b*). */
export const yellownessIndex = (sclera: RGB, white?: RGB | null) => clamp(Math.round(labVsWhite(sclera, white).b * 3), 0, 100);
/** At or above this, "looks more yellow than usual". */
export const YELLOW_FLAG = 45;

/** 0–100, higher = paler inner eyelid or nail bed (less red: CIELAB a*, where about 40 is well pink). */
export const pallorIndex = (tissue: RGB, white?: RGB | null) => clamp(Math.round(100 * (1 - labVsWhite(tissue, white).a / 40)), 0, 100);
/** At or above this, "looks pale". */
export const PALLOR_FLAG = 60;

/* ------------------------------------------------------------------ */
/* Saved readings                                                      */
/* ------------------------------------------------------------------ */

/** context of a 'Face symmetry' reading that is the person's own normal face (the raw numbers ride along). */
export const FACE_BASELINE = 'baseline: my normal face';
export const symmetryContext = (s: Pick<Symmetry, 'mouth' | 'eye'>, baseline: boolean) =>
  `${baseline ? FACE_BASELINE : 'stroke check'} (mouth ${s.mouth.toFixed(3)}, eye ${s.eye.toFixed(3)})`;
/** The saved normal face back from its reading's context, or null if this reading isn't one. */
export function parseBaseline(context: string | null | undefined): Pick<Symmetry, 'mouth' | 'eye'> | null {
  const c = String(context ?? '');
  if (!c.startsWith(FACE_BASELINE)) return null;
  const m = /mouth (-?\d+(?:\.\d+)?), eye (-?\d+(?:\.\d+)?)/.exec(c);
  return m ? { mouth: parseFloat(m[1]), eye: parseFloat(m[2]) } : null;
}

/**
 * When the light came on, from the camera's own frames: the first moment the face is clearly brighter than
 * the second before `after` (screen and camera clocks differ, so the picture itself is the timer).
 */
export function lightOnset(frames: { t: number; lum: number }[], after: number): number | null {
  const pre = frames.filter((f) => f.t >= after - 1 && f.t < after && f.lum > 0).map((f) => f.lum);
  if (pre.length < 3) return null;
  const base = median(pre);
  const hit = frames.find((f) => f.t >= after && f.lum >= base * 1.06 + 3);
  return hit ? hit.t : null;
}
