import type { LogEntry, NextStep } from './types';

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

export function priority(s: NextStep, log: LogEntry[], now: number): number {
  const seen = ignored(log.filter((e) => e.stepId === s.id).sort((a, b) => a.at - b.at)).days;
  return 20 * s.impact + Math.min(30, s.overdueDays ?? 0) + Math.min(20, (s.dollarsPerYear ?? 0) / 25) - 4 * s.effort - 5 * Math.min(IGNORED_AT, seen) + learned(s, log, now) + (s.urgent ? 1000 : 0);
}

/** Best first, hidden ones out, and one "see a doctor" at a time. */
export function rankSteps(steps: NextStep[], log: LogEntry[], now: number): NextStep[] {
  const xs = steps
    .filter((s) => !isHidden(s, log, now))
    .map((s) => ({ s, p: priority(s, log, now) }))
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
