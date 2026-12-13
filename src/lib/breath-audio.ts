/**
 * Rough breath check for the inhaler coach (metered-dose inhaler, with or without a spacer), from
 * the microphone's loudness only. No sound is kept: the screen reads expo-audio's `metering` level
 * (dBFS, about -160 silent to 0 loudest) a few times a second and passes the numbers here.
 *
 * What it can tell, roughly:
 * - a deep, slow breath in: a long, fairly quiet sound (about 3 to 7 seconds) → "good"
 * - a breath in that is too fast: short or very loud → "slower"
 * - the spacer whistle: a loud, short burst on top of the breath (spacers whistle when you breathe
 *   in too fast) → "slower"
 *
 * Levels are compared with the room's own quiet level (the baseline), so a noisy room or a phone
 * with a different microphone still works. It is a coaching hint, not a measurement.
 * Pure (no React Native), so scripts/voice-coach-selftest.ts checks it with bun on made-up level series.
 * NEEDS CLINICIAN REVIEW (thresholds were picked by reasoning, not tested with patients).
 */

/** One loudness reading: `t` in ms since the check started, `db` in dBFS. */
export type Level = { t: number; db: number };

export type BreathVerdict = 'none' | 'tooFast' | 'tooShort' | 'whistle' | 'good';

export type BreathResult = {
  verdict: BreathVerdict;
  /** How long the main breath sound lasted, in ms. */
  durationMs: number;
  /** The loudest point, in dB above the room's quiet level. */
  peakOver: number;
  /** The room's quiet level (dBFS). */
  baseDb: number;
  whistle: boolean;
};

export const BREATH = {
  /** A reading this many dB over the quiet level counts as breath sound. */
  activeOver: 8,
  /** Quiet gaps shorter than this inside a breath don't end it. */
  gapMs: 450,
  /** Under this, the breath was too fast. */
  fastMs: 1500,
  /** Under this (but not too fast), the breath was too short: keep breathing in. */
  minGoodMs: 2500,
  /** The breath sound peaking this far over the quiet level is a hard, fast pull. */
  loudOver: 32,
  /** A whistle is this far over the quiet level… */
  whistleOver: 22,
  /** …and this far over the breath's own usual level… */
  whistleOverBreath: 10,
  /** …and lasts between these (ms). */
  whistleMinMs: 60,
  whistleMaxMs: 700,
  /** Silence after a breath that ends the check (ms). */
  endQuietMs: 800,
} as const;

const clampDb = (db: number) => (Number.isFinite(db) ? Math.max(-160, Math.min(0, db)) : -160);

function percentile(xs: number[], p: number): number {
  if (!xs.length) return -160;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))];
}

/** The room's quiet level: the 20th percentile of all readings. */
export function baselineOf(levels: Level[]): number {
  return percentile(levels.map((l) => clampDb(l.db)), 0.2);
}

type Segment = { start: number; end: number; levels: Level[] };

/** Runs of breath sound (readings over the quiet level), with short gaps joined. */
export function segmentsOf(levels: Level[], base: number): Segment[] {
  const out: Segment[] = [];
  let cur: Segment | null = null;
  for (const l of levels) {
    const on = clampDb(l.db) >= base + BREATH.activeOver;
    if (on) {
      if (cur && l.t - cur.end <= BREATH.gapMs) {
        cur.end = l.t;
        cur.levels.push(l);
      } else {
        cur = { start: l.t, end: l.t, levels: [l] };
        out.push(cur);
      }
    }
  }
  return out;
}

/** The sample spacing, so a one-reading run still has a length. */
function stepOf(levels: Level[]): number {
  if (levels.length < 2) return 100;
  const gaps = levels.slice(1).map((l, i) => l.t - levels[i].t).filter((g) => g > 0);
  return gaps.length ? percentile(gaps, 0.5) : 100;
}

/** A loud, short burst on top of the breath: the spacer whistle. */
export function hasWhistle(seg: Segment, base: number, step: number): boolean {
  const usual = percentile(seg.levels.map((l) => clampDb(l.db)), 0.5);
  const bar = Math.max(base + BREATH.whistleOver, usual + BREATH.whistleOverBreath);
  let runStart: number | null = null;
  let runEnd = 0;
  const check = () => {
    if (runStart == null) return false;
    const len = runEnd - runStart + step;
    return len >= BREATH.whistleMinMs && len <= BREATH.whistleMaxMs;
  };
  for (const l of seg.levels) {
    if (clampDb(l.db) >= bar) {
      if (runStart == null) runStart = l.t;
      runEnd = l.t;
    } else if (runStart != null) {
      if (check()) return true;
      runStart = null;
    }
  }
  return check();
}

/** Classify one breath from a series of readings (oldest first). */
export function classifyBreath(levels: Level[], base = baselineOf(levels)): BreathResult {
  const step = stepOf(levels);
  const segs = segmentsOf(levels, base);
  if (!segs.length) return { verdict: 'none', durationMs: 0, peakOver: 0, baseDb: base, whistle: false };
  // The main breath is the longest run of sound.
  const main = segs.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
  const durationMs = main.end - main.start + step;
  const peakOver = Math.max(...main.levels.map((l) => clampDb(l.db))) - base;
  const whistle = hasWhistle(main, base, step);
  const verdict: BreathVerdict = whistle
    ? 'whistle'
    : peakOver >= BREATH.loudOver || durationMs < BREATH.fastMs
      ? 'tooFast'
      : durationMs < BREATH.minGoodMs
        ? 'tooShort'
        : 'good';
  return { verdict, durationMs, peakOver, baseDb: base, whistle };
}

/** What to tell the person about a breath: "slower", "longer" or "good" (null when nothing was heard). */
export function feedbackFor(v: BreathVerdict): 'slower' | 'longer' | 'good' | null {
  if (v === 'whistle' || v === 'tooFast') return 'slower';
  if (v === 'tooShort') return 'longer';
  if (v === 'good') return 'good';
  return null;
}

export type TrackerState =
  | { phase: 'calibrating' }
  | { phase: 'waiting' }
  | { phase: 'breathing'; live: 'slower' | 'ok'; ms: number }
  | { phase: 'done'; result: BreathResult };

/**
 * Live version for the coach screen: push readings as they arrive. The first `calibrateMs` are the
 * room's quiet level (the coach says "hold the phone near you and stay quiet for a second"). Then it
 * waits for a breath, gives live "slower" feedback when the sound gets too loud, and finishes once
 * the breath has ended.
 */
export class BreathTracker {
  private levels: Level[] = [];
  private base: number | null = null;
  private result: BreathResult | null = null;
  constructor(private calibrateMs = 1000) {}

  push(l: Level): TrackerState {
    if (this.result) return { phase: 'done', result: this.result };
    this.levels.push({ t: l.t, db: clampDb(l.db) });
    if (l.t < this.calibrateMs) return { phase: 'calibrating' };
    if (this.base == null) this.base = percentile(this.levels.map((x) => x.db), 0.5);
    const base = this.base;
    const after = this.levels.filter((x) => x.t >= this.calibrateMs);
    const segs = segmentsOf(after, base);
    if (!segs.length) return { phase: 'waiting' };
    const last = segs[segs.length - 1];
    const quietFor = l.t - last.end;
    if (quietFor >= BREATH.endQuietMs) {
      this.result = classifyBreath(after, base);
      return { phase: 'done', result: this.result };
    }
    const loud = l.db - base >= BREATH.loudOver || hasWhistle(last, base, stepOf(after));
    return { phase: 'breathing', live: loud ? 'slower' : 'ok', ms: last.end - last.start };
  }
}
