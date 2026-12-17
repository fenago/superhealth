/**
 * Motion and vibration checks, pure math (no React Native, so bun can test it):
 * - 30-second chair stand: count full stands from the phone held to the chest; CDC STEADI norms
 * - Timed Up and Go: when the person sat back down, from the phone in a pocket or hand
 * - Heartbeat vibrations (seismocardiography): heart rate and beat regularity, phone flat on the chest
 * - Foot vibration feel: trial plan and a score per foot
 * Education only. Nothing here diagnoses; screens say what is worth mentioning to a doctor.
 * Test: bun scripts/motion2-checks-selftest.ts
 */

/** One accelerometer reading: time in ms, acceleration in g (expo-sensors units). */
export type Sample = { t: number; x: number; y: number; z: number };

const G = 9.81;

/** Readings per second, from the timestamps. */
export function sampleRate(xs: Sample[]): number {
  if (xs.length < 2) return 0;
  const span = (xs[xs.length - 1].t - xs[0].t) / 1000;
  return span > 0 ? (xs.length - 1) / span : 0;
}

/** Centered moving average with a window of `n` samples (prefix sums, O(n)). */
export function movingAvg(v: number[], n: number): number[] {
  const w = Math.max(1, Math.round(n));
  const half = Math.floor(w / 2);
  const pre = [0];
  for (const x of v) pre.push(pre[pre.length - 1] + x);
  return v.map((_, i) => {
    const a = Math.max(0, i - half);
    const b = Math.min(v.length, i + half + 1);
    return (pre[b] - pre[a]) / (b - a);
  });
}

/**
 * Up-down acceleration in m/s² (positive = speeding up upward), however the phone is held: each reading
 * is projected on the slow average of the readings (gravity's direction), minus gravity's size.
 */
export function verticalAccel(xs: Sample[], rate: number, gravityWindowS = 4): number[] {
  const n = gravityWindowS * rate;
  const gx = movingAvg(xs.map((s) => s.x), n);
  const gy = movingAvg(xs.map((s) => s.y), n);
  const gz = movingAvg(xs.map((s) => s.z), n);
  const proj = xs.map((s, i) => {
    const m = Math.hypot(gx[i], gy[i], gz[i]) || 1;
    return (s.x * gx[i] + s.y * gy[i] + s.z * gz[i]) / m;
  });
  // Gravity's size from the whole recording (about 1 g; each phone is a little off), so slow moves are not absorbed.
  const g = proj.reduce((a, b) => a + b, 0) / (proj.length || 1);
  return proj.map((p) => (p - g) * G);
}

// ---------------------------------------------------------------- 30-second chair stand

export type ChairStandResult = { ok: boolean; stands: number; rateHz: number; problem?: 'slow' | 'short' | 'still' };

/**
 * Counts full stands: up-down acceleration is smoothed and integrated into up-down speed (slow drift
 * removed); each rise is a clear upward speed bump, and the next one counts only after a sit-down
 * (a clear downward bump). Each stand counts once, at the moment of rising.
 */
export function countChairStands(xs: Sample[], seconds = 30): ChairStandResult {
  const rateHz = sampleRate(xs);
  if (xs.length < 20 || rateHz < 15) return { ok: false, stands: 0, rateHz, problem: rateHz && rateHz < 15 ? 'slow' : 'short' };
  if ((xs[xs.length - 1].t - xs[0].t) / 1000 < Math.min(10, seconds / 2)) return { ok: false, stands: 0, rateHz, problem: 'short' };
  // The size of the reading, not its direction: people lean forward to rise, and the phone on the chest leans with them.
  const size = xs.map((s) => Math.hypot(s.x, s.y, s.z));
  const g = size.reduce((a, b) => a + b, 0) / size.length;
  const acc = movingAvg(
    size.map((m) => (m - g) * G),
    0.2 * rateHz,
  );
  const v: number[] = [];
  let vel = 0;
  for (let i = 0; i < xs.length; i++) {
    const dt = i ? Math.min(0.1, (xs[i].t - xs[i - 1].t) / 1000) : 0;
    vel += acc[i] * dt;
    v.push(vel);
  }
  const drift = movingAvg(v, 8 * rateHz); // longer than a slow stand and sit, so it isn't taken for drift
  const hp = v.map((x, i) => x - drift[i]);
  const UP = 0.15; // m/s: rising from a chair is about 0.5 to 1 m/s
  const DOWN = -0.1;
  let armed = true;
  let stands = 0;
  let last = -Infinity;
  const end = xs[0].t + seconds * 1000;
  for (let i = 0; i < hp.length; i++) {
    if (armed && hp[i] > UP && xs[i].t - last > 700 && xs[i].t <= end) {
      stands++;
      armed = false;
      last = xs[i].t;
    } else if (!armed && hp[i] < DOWN) armed = true;
  }
  const peak = Math.max(...hp.map(Math.abs));
  if (stands === 0 && peak < UP) return { ok: true, stands: 0, rateHz, problem: 'still' };
  return { ok: true, stands, rateHz };
}

/**
 * CDC STEADI 30-Second Chair Stand: a score BELOW these is below average for age and sex, a sign of
 * fall risk. Ages 60 to 94; no norm under 60.
 */
const CHAIR_NORMS: { from: number; to: number; men: number; women: number }[] = [
  { from: 60, to: 64, men: 14, women: 12 },
  { from: 65, to: 69, men: 12, women: 11 },
  { from: 70, to: 74, men: 12, women: 10 },
  { from: 75, to: 79, men: 11, women: 10 },
  { from: 80, to: 84, men: 10, women: 9 },
  { from: 85, to: 89, men: 8, women: 8 },
  { from: 90, to: 120, men: 7, women: 4 },
];

/** The below-average cut-off for this age and sex, or null when there is no norm (under 60, or sex not set). */
export function chairStandNorm(age: number | null | undefined, sex: 'M' | 'F' | '' | null | undefined): number | null {
  if (!age || !Number.isFinite(age) || (sex !== 'M' && sex !== 'F')) return null;
  const row = CHAIR_NORMS.find((r) => age >= r.from && age <= r.to);
  return row ? (sex === 'M' ? row.men : row.women) : null;
}

export type ChairStandVerdict = 'below' | 'ok' | 'nonorm';
export function chairStandVerdict(stands: number, age: number | null | undefined, sex: 'M' | 'F' | '' | null | undefined): ChairStandVerdict {
  const n = chairStandNorm(age, sex);
  if (n == null) return 'nonorm';
  return stands < n ? 'below' : 'ok';
}

// ---------------------------------------------------------------- Timed Up and Go

/** 12 seconds or more is a sign of fall risk (CDC STEADI). */
export const TUG_RISK_S = 12;

export type TugResult = { ok: boolean; seconds?: number; movedAt?: number; problem?: 'nomove' | 'nostop' | 'short' };

/**
 * When the person sat back down: after "Go" (goT, ms), the phone moves, keeps moving for at least 3 seconds in all
 * (stand, walk, turn, walk back), then goes quiet for 1.5 seconds. The time is from "Go" to the start of that quiet.
 * Movement is the change in the reading's size around its own 2-second average, because many phones read a little
 * over or under 1 g at rest. A short twitch after sitting (half a second in all) doesn't undo the quiet.
 * Works in a pocket or in a hand.
 */
export function tugEnd(xs: Sample[], goT: number): TugResult {
  const rate = sampleRate(xs);
  if (xs.length < 20 || rate < 10) return { ok: false, problem: 'short' };
  const size = xs.map((s) => Math.hypot(s.x, s.y, s.z));
  const rest = movingAvg(size, 2 * rate);
  const dyn = movingAvg(
    size.map((m, i) => Math.abs(m - rest[i])),
    0.3 * rate,
  );
  // How strong this person's walk is: someone who shuffles moves the phone far less than someone who strides.
  const busy = dyn.filter((d, i) => xs[i].t >= goT && d > 0.04).sort((a, b) => a - b);
  const walk = busy.length ? busy[Math.floor(busy.length / 2)] : 0;
  const STILL = Math.min(0.06, Math.max(0.025, 0.4 * walk));
  const MOVE = Math.max(0.04, STILL);
  let movedAt = -1;
  let moving = 0;
  let quietFrom = -1;
  let twitch = 0;
  for (let i = 1; i < xs.length; i++) {
    if (xs[i].t < goT) continue;
    const dt = Math.min(200, xs[i].t - xs[i - 1].t);
    if (dyn[i] > MOVE) {
      if (movedAt < 0) movedAt = xs[i].t;
      moving += dt;
    }
    if (movedAt < 0) continue;
    if (dyn[i] < STILL) {
      if (quietFrom < 0) {
        quietFrom = i;
        twitch = 0;
      }
      if (xs[i].t - xs[quietFrom].t - twitch >= 1500 && moving >= 3000) return { ok: true, seconds: Math.round((xs[quietFrom].t - goT) / 100) / 10, movedAt };
    } else if (quietFrom >= 0) {
      twitch += dt;
      if (twitch > 500) quietFrom = -1;
    }
  }
  return movedAt < 0 ? { ok: false, problem: 'nomove' } : { ok: false, movedAt, problem: 'nostop' };
}

export const tugRisk = (seconds: number) => seconds >= TUG_RISK_S;

// ---------------------------------------------------------------- Heartbeat vibrations (SCG)

export type ScgResult = {
  ok: boolean;
  bpm?: number;
  /** Beat-to-beat spread: standard deviation of the gaps over their mean. */
  cv?: number;
  /** Share of beats whose gap changed by more than 20% from the one before. */
  jumpy?: number;
  irregular?: boolean;
  beats?: number;
  /** How clearly the beat repeats, 0 to 1. */
  clarity?: number;
  rateHz: number;
  problem?: 'slow' | 'short' | 'unclear';
};

/**
 * Heart rate from chest vibrations: the up-down axis is high-passed (breathing and drift removed), squared
 * and smoothed into an energy curve with one bump per heartbeat. Its repeat time (autocorrelation, 40 to
 * 180 a minute) gives the rate; `spoke` are the times (from, to, in the samples' own ms) when the phone talked: its
 * speaker shakes the sensor, so those moments count as neither beat nor quiet. Beats picked at least 60% of a beat apart give the gaps for regularity.
 */
export function analyzeScg(xs: Sample[], spoke: [number, number][] = []): ScgResult {
  const rateHz = sampleRate(xs);
  if (rateHz && rateHz < 50) return { ok: false, rateHz, problem: 'slow' };
  if (xs.length < 2 || (xs[xs.length - 1].t - xs[0].t) / 1000 < 12) return { ok: false, rateHz, problem: 'short' };
  const vert = verticalAccel(xs, rateHz, 1);
  const base = movingAvg(vert, 0.1 * rateHz); // drop breathing, body sway and drift (below about 5 Hz)
  const hp = vert.map((x, i) => x - base[i]);
  const env = movingAvg(
    hp.map((x) => x * x),
    0.15 * rateHz,
  );
  // A moment longer on both sides, since the energy curve is smoothed.
  const talk = xs.map((s) => spoke.some(([a, b]) => s.t >= a - 150 && s.t <= b + 150));
  const heard = env.filter((_, i) => !talk[i]);
  if (heard.length && heard.length < env.length) {
    const usual = heard.reduce((a, b) => a + b, 0) / heard.length;
    for (let i = 0; i < env.length; i++) if (talk[i]) env[i] = usual;
  }
  // One cough, or the hand letting go of the phone, is many times stronger than a heartbeat and would hide all of
  // them. The usual strongest bump in 1.5 seconds holds a beat; anything 5 times stronger is a slip: read the
  // longest stretch without one, if that is still long enough.
  const block = Math.max(1, Math.round(1.5 * rateHz));
  const tops: number[] = [];
  for (let i = 0; i + block <= env.length; i += block) tops.push(Math.max(...env.slice(i, i + block)));
  const slip = 5 * [...tops].sort((a, b) => a - b)[Math.floor(tops.length / 2)];
  if (slip > 0 && env.some((x) => x > slip)) {
    const pad = Math.round(0.5 * rateHz);
    let best = [0, 0];
    let from = 0;
    for (let i = 0; i <= env.length; i++) {
      if (i < env.length && env[i] <= slip) continue;
      if (i - pad - from > best[1] - best[0]) best = [from, i - pad];
      from = i + 1 + pad;
    }
    const clean = xs.slice(best[0], best[1]);
    if (clean.length < 2 || (clean[clean.length - 1].t - clean[0].t) / 1000 < 12) return { ok: false, rateHz, problem: 'unclear' };
    return analyzeScg(clean, spoke);
  }
  const mean = env.reduce((a, b) => a + b, 0) / env.length;
  const e = env.map((x) => x - mean);
  const minLag = Math.round((60 / 180) * rateHz);
  const maxLag = Math.round((60 / 40) * rateHz);
  const ac = (lag: number) => {
    let s = 0;
    let n0 = 0;
    for (let i = 0; i + lag < e.length; i++) {
      s += e[i] * e[i + lag];
      n0 += e[i] * e[i];
    }
    return n0 ? s / n0 : 0;
  };
  let bestLag = 0;
  let best = -Infinity;
  const acs: number[] = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    const r = ac(lag);
    acs[lag] = r;
    if (r > best) {
      best = r;
      bestLag = lag;
    }
  }
  // Prefer the shortest lag that is nearly as strong (a lag of two beats can tie with one beat).
  for (let lag = minLag; lag < bestLag; lag++) {
    const r = acs[lag];
    if (r >= 0.85 * best && r >= acs[lag - 1] && r >= (acs[lag + 1] ?? -Infinity) && Math.abs(bestLag / lag - Math.round(bestLag / lag)) < 0.15 && Math.round(bestLag / lag) >= 2) {
      bestLag = lag;
      best = r;
      break;
    }
  }
  // Parabolic fit around the best lag, for a rate finer than one reading.
  const y0 = acs[bestLag - 1] ?? best;
  const y2 = acs[bestLag + 1] ?? best;
  const den = y0 - 2 * best + y2;
  const fineLag = den < 0 ? bestLag + (0.5 * (y0 - y2)) / den : bestLag;
  const clarity = Math.max(0, Math.min(1, best));
  const steady = clarity >= 0.3;
  // Beats: local peaks of the energy curve, at least 60% of a beat apart (or 0.33 s when the beat is not
  // steady), above a fraction of the typical peak.
  const minGap = steady ? Math.round(0.6 * bestLag) : Math.round(0.33 * rateHz);
  const peaks: number[] = [];
  const sorted = [...env].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.5)];
  const top = sorted[Math.floor(sorted.length * 0.98)];
  const thr = floor + 0.25 * (top - floor);
  for (let i = 1; i < env.length - 1; i++) {
    if (talk[i] || env[i] < thr || env[i] < env[i - 1] || env[i] < env[i + 1]) continue;
    const last = peaks[peaks.length - 1];
    if (last != null && i - last < minGap) {
      if (env[i] > env[last]) peaks[peaks.length - 1] = i;
      continue;
    }
    peaks.push(i);
  }
  const med = (v: number[]) => {
    const o = [...v].sort((a, b) => a - b);
    return o.length ? o[Math.floor(o.length / 2)] : 0;
  };
  // How far the beats stand out from the quiet between them.
  const snr = floor > 0 ? med(peaks.map((i) => env[i])) / floor : 0;
  // Heartbeats are about the same size, even when their timing is uneven; fidgeting and footsteps are not.
  const tall = peaks.map((i) => env[i]).sort((a, b) => a - b);
  const alike = tall.length > 0 && tall[Math.floor(tall.length * 0.8)] <= (clarity < 0.3 ? 2.5 : 4) * tall[Math.floor(tall.length * 0.2)];
  const gaps: number[] = [];
  for (let i = 1; i < peaks.length; i++) if (!spoke.length || !talk.slice(peaks[i - 1], peaks[i]).includes(true)) gaps.push((xs[peaks[i]].t - xs[peaks[i - 1]].t) / 1000);
  const mid = med(gaps);
  // A missed or doubled beat makes one gap about twice or half the rest: leave those out.
  const good = gaps.filter((g) => g >= 0.33 && g <= 2 && g >= 0.55 * mid && g <= 1.7 * mid);
  if ((clarity < 0.2 && snr < 3) || (clarity < 0.5 && !alike) || good.length < 8) return { ok: false, rateHz, clarity: Math.round(clarity * 100) / 100, problem: 'unclear' };
  const gMean = good.reduce((a, b) => a + b, 0) / good.length;
  const sd = Math.sqrt(good.reduce((a, b) => a + (b - gMean) ** 2, 0) / good.length);
  const cv = sd / gMean;
  let jumps = 0;
  for (let i = 1; i < good.length; i++) if (Math.abs(good[i] - good[i - 1]) > 0.2 * good[i - 1]) jumps++;
  const jumpy = jumps / Math.max(1, good.length - 1);
  // Rate from the beats found when they agree with the repeat time (or the beat is uneven); else the repeat time.
  const fromAc = (60 * rateHz) / fineLag;
  const fromBeats = 60 / gMean;
  const bpm = Math.round(!steady || Math.abs(fromBeats - fromAc) / fromAc < 0.08 ? fromBeats : fromAc);
  // Conservative: very uneven gaps AND many big beat-to-beat jumps.
  const irregular = cv > 0.15 && jumpy > 0.35;
  return { ok: true, bpm, cv: Math.round(cv * 1000) / 1000, jumpy: Math.round(jumpy * 100) / 100, irregular, beats: good.length + 1, clarity: Math.round(clarity * 100) / 100, rateHz };
}

// ---------------------------------------------------------------- Foot vibration feel

/** Buzz strengths, strongest first. The screen maps them to haptic styles (Heavy, Medium, Light, Soft). */
export const FOOT_LEVELS = 4;
export const FOOT_PER_LEVEL = 2;
export const FOOT_CATCH = 3;
export const FOOT_MAX = FOOT_LEVELS * FOOT_PER_LEVEL;
/** A tap within this time after a buzz counts as felt. */
export const FOOT_WINDOW_MS = 2500;

/** One trial: level 0 (strongest) to 3 (weakest), or -1 for a "no buzz" check; wait before it. */
export type FootTrial = { level: number; waitMs: number };
export type FootAnswer = FootTrial & { felt: boolean };

/**
 * The trial plan: two buzzes at each strength, strongest first, with three silent checks mixed in at
 * random places, and random waits so the person can't guess the timing.
 */
export function footPlan(rand: () => number = Math.random): FootTrial[] {
  const real: number[] = [];
  for (let l = 0; l < FOOT_LEVELS; l++) for (let k = 0; k < FOOT_PER_LEVEL; k++) real.push(l);
  const out: number[] = [...real];
  for (let k = 0; k < FOOT_CATCH; k++) {
    const at = 1 + Math.floor(rand() * out.length); // never first
    out.splice(at, 0, -1);
  }
  return out.map((level) => ({ level, waitMs: 1200 + Math.round(rand() * 1800) }));
}

export type FootScore = {
  /** Buzzes felt, out of FOOT_MAX. */
  score: number;
  max: number;
  /** Weakest strength felt both times (0 strongest … 3 weakest), or -1 if none. */
  weakestFelt: number;
  falseAlarms: number;
  /** More than one tap on a silent check: answers can't be trusted; try again. */
  reliable: boolean;
};

export function footScore(answers: FootAnswer[]): FootScore {
  const real = answers.filter((a) => a.level >= 0);
  const score = real.filter((a) => a.felt).length;
  const falseAlarms = answers.filter((a) => a.level < 0 && a.felt).length;
  let weakestFelt = -1;
  for (let l = 0; l < FOOT_LEVELS; l++) {
    const at = real.filter((a) => a.level === l);
    if (at.length && at.every((a) => a.felt)) weakestFelt = l;
  }
  return { score, max: real.length || FOOT_MAX, weakestFelt, falseAlarms, reliable: falseAlarms <= 1 };
}

/** Worth a closer look: half or fewer felt on a foot, or one foot feels clearly less than the other. */
export function footFlag(left: FootScore | null, right: FootScore | null): boolean {
  const low = (s: FootScore | null) => !!s && s.reliable && s.score <= s.max / 2;
  if (low(left) || low(right)) return true;
  return !!left && !!right && left.reliable && right.reliable && Math.abs(left.score - right.score) >= 3;
}
