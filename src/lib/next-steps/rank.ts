import type { LogEntry, NextStep, StepFeatures } from './types';

/**
 * What to show first: how much it helps, how late it is and how easy it is, plus what this person has done with steps
 * like it. Simple sums on the phone, no model. Pure: scripts/next-steps-selftest.ts.
 */
const DAY = 86_400_000;
export const IGNORED_AT = 3;
const IGNORED_DAYS = 30;
/** A medicine running out, a follow-up or a result to talk over can't wait a month: these come back soon. */
const SOON_AGAIN = new Set(['refill', 'care', 'result']);
const restDays = (source?: string) => (source && SOON_AGAIN.has(source) ? 3 : IGNORED_DAYS);
const LEARN_DAYS = 90;

/** A day on this phone's clock, as one number. */
export const dayNo = (ms: number) => Math.floor((ms - new Date(ms).getTimezoneOffset() * 60_000) / DAY);
/** Monday 00:00 on this phone's clock. */
export function weekStart(now: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
}

const DECIDED = new Set(['done', 'auto_done', 'dismissed', 'not_for_me']);
/** Days it was on screen since the person last touched it; a rest starts the count again. */
function ignored(mine: LogEntry[]): { days: number; last: number } {
  let days = 0;
  let last = 0;
  for (const e of mine) {
    if (e.event !== 'shown') {
      days = 0;
      continue;
    }
    if (days && dayNo(e.at) === dayNo(last)) continue;
    if (last && e.at - last >= restDays(e.source) * DAY) days = 0;
    days++;
    last = e.at;
  }
  return { days, last };
}

export function isHidden(s: Pick<NextStep, 'id' | 'sig' | 'source' | 'cooldownDays' | 'urgent'>, log: LogEntry[], now: number): boolean {
  if (s.urgent) return false;
  const mine = log.filter((e) => e.stepId === s.id).sort((a, b) => a.at - b.at);
  const d = [...mine].reverse().find((e) => DECIDED.has(e.event));
  if (d) {
    const age = now - d.at;
    if (d.event === 'not_for_me' && d.sig === s.sig) return true;
    if (d.event === 'dismissed' && age < s.cooldownDays * DAY) return true;
    if ((d.event === 'done' || d.event === 'auto_done') && d.sig === s.sig && age < s.cooldownDays * 2 * DAY) return true;
  }
  const seen = ignored(mine);
  // Put away the day after the third time, never while they are looking at it.
  return seen.days >= IGNORED_AT && dayNo(now) > dayNo(seen.last) && now - seen.last < restDays(s.source) * DAY;
}

const LEARN: Partial<Record<LogEntry['event'], number>> = { opened: 3, done: 8, auto_done: 8, dismissed: -3, not_for_me: -8 };
/** -20 to +20 (one point of impact): what they did with steps of the same type lately. */
export function learned(s: Pick<NextStep, 'promise' | 'source'>, log: LogEntry[], now: number): number {
  let n = 0;
  for (const e of log) if (e.source === s.source && e.promise === s.promise && now - e.at < LEARN_DAYS * DAY) n += LEARN[e.event] ?? 0;
  return Math.max(-20, Math.min(20, n));
}

// ---------- the person's own weights (from the numbers saved in step_log) ----------

/**
 * On top of `learned` (which kind of step), what kind of step by its numbers: does this person act on big or small
 * ones, easy or hard, money savers, overdue ones? A small logistic fit over the saved features of the steps they
 * opened or did (Yes) and put away (No), pulled toward zero, used only after STEP_FIT.min answers with both kinds.
 * Its bonus is at most ±STEP_FIT.max points (half of `learned`'s range), so it reorders close calls and never
 * lifts anything past an urgent step.
 */
export const STEP_FIT = { min: 6, max: 10, scale: 12, lambda: 1, steps: 200 };
const STEP_Y: Partial<Record<LogEntry['event'], { y: 0 | 1; w: number }>> = { opened: { y: 1, w: 0.5 }, done: { y: 1, w: 1 }, auto_done: { y: 1, w: 1 }, dismissed: { y: 0, w: 0.5 }, not_for_me: { y: 0, w: 1 } };
export type StepWeights = { w: number[]; mean: number[]; n: number };

/** A step's numbers, each about 0..1: impact, effort, dollars a year, days overdue. */
export function stepVector(f: StepFeatures | null | undefined): number[] {
  const c = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
  return [c((f?.impact ?? 0) / 5), c(((f?.effort ?? 1) - 1) / 2), c((f?.dollarsPerYear ?? 0) / 500), c((f?.overdueDays ?? 0) / 30)];
}

/** The person's weights from their answers in the last 90 days (pure), or null while there are too few. */
export function stepWeights(log: readonly LogEntry[], now: number): StepWeights | null {
  const ex: { x: number[]; y: 0 | 1; w: number }[] = [];
  for (const e of log) {
    const l = STEP_Y[e.event];
    if (l && e.features && now - e.at < LEARN_DAYS * DAY) ex.push({ x: stepVector(e.features), ...l });
  }
  if (ex.length < STEP_FIT.min || !ex.some((e) => e.y) || !ex.some((e) => !e.y)) return null;
  const d = ex[0].x.length;
  const W = ex.reduce((a, e) => a + e.w, 0);
  const mean = Array.from({ length: d }, (_, k) => ex.reduce((a, e) => a + e.w * e.x[k], 0) / W);
  const w = new Array<number>(d).fill(0);
  let b = 0;
  const step = 1 / (STEP_FIT.lambda * 2 + 0.25 * W * (d + 1));
  for (let it = 0; it < STEP_FIT.steps; it++) {
    const g = w.map((v) => 2 * STEP_FIT.lambda * v);
    let gb = 0;
    for (const e of ex) {
      let z = b;
      for (let k = 0; k < d; k++) z += w[k] * (e.x[k] - mean[k]);
      const r = e.w * (1 / (1 + Math.exp(-z)) - e.y);
      gb += r;
      for (let k = 0; k < d; k++) g[k] += r * (e.x[k] - mean[k]);
    }
    b -= step * gb;
    for (let k = 0; k < d; k++) w[k] -= step * g[k];
  }
  return { w, mean, n: ex.length };
}

/** -STEP_FIT.max to +STEP_FIT.max: how much this person's own pattern lifts or lowers a step (0 without weights). */
export function personalBonus(s: Pick<NextStep, 'impact' | 'effort' | 'dollarsPerYear' | 'overdueDays'>, sw: StepWeights | null | undefined): number {
  if (!sw) return 0;
  const x = stepVector(s);
  let z = 0;
  for (let k = 0; k < x.length; k++) z += sw.w[k] * (x[k] - sw.mean[k]);
  return Math.max(-STEP_FIT.max, Math.min(STEP_FIT.max, STEP_FIT.scale * z));
}

export function priority(s: NextStep, log: LogEntry[], now: number, sw: StepWeights | null = stepWeights(log, now)): number {
  const seen = ignored(log.filter((e) => e.stepId === s.id).sort((a, b) => a.at - b.at)).days;
  return 20 * s.impact + Math.min(30, s.overdueDays ?? 0) + Math.min(20, (s.dollarsPerYear ?? 0) / 25) - 4 * s.effort - 5 * Math.min(IGNORED_AT, seen) + learned(s, log, now) + personalBonus(s, sw) + (s.urgent ? 1000 : 0);
}

/** Best first, hidden ones out, and one "see a doctor" at a time. */
export function rankSteps(steps: NextStep[], log: LogEntry[], now: number): NextStep[] {
  const sw = stepWeights(log, now);
  const xs = steps
    .filter((s) => !isHidden(s, log, now))
    .map((s) => ({ s, p: priority(s, log, now, sw) }))
    .sort((a, b) => b.p - a.p || a.s.id.localeCompare(b.s.id))
    .map((x) => x.s);
  // One visit can cover several results: the next one comes up when this one is done or put away.
  const visit = xs.find((s) => s.visit);
  return xs.filter((s) => !s.visit || s === visit);
}

/** "2 of 3 steps done this week". Never more than three to aim for, and never more than there is to do. */
export function weekProgress(log: LogEntry[], open: number, now: number): { done: number; total: number } {
  const from = weekStart(now);
  const done = new Set(log.filter((e) => (e.event === 'done' || e.event === 'auto_done') && e.at >= from).map((e) => `${e.stepId}|${e.sig}`)).size;
  return { done, total: Math.max(done, Math.min(3, done + open)) };
}

/** Types whose step goes away because the person did it: the number is there, the refill was filled, the visit logged. */
const SELF_CLOSING = new Set(['number', 'start', 'refill', 'care', 'result']);
/** Opened in the last two weeks and the record no longer asks for it: that counts, without another tap. */
export function finishedSince(built: NextStep[], log: LogEntry[], now: number): LogEntry[] {
  const last = new Map<string, LogEntry>();
  for (const e of [...log].sort((a, b) => a.at - b.at)) if (e.event !== 'shown') last.set(e.stepId, e);
  return [...last.values()].filter((e) => e.event === 'opened' && SELF_CLOSING.has(e.source) && now - e.at < 14 * DAY && !built.some((s) => s.id === e.stepId && s.sig === e.sig));
}
