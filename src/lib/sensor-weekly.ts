import type { Line } from '@/lib/weekly-review';
import { listSteadyChecks, listSymptomDays } from '@/lib/sensor-store';
import type { SteadyCheck } from '@/lib/tremor';

/**
 * Small data functions that feed the steadiness check and the weather check-ins into
 * "Your week in health" (weekly-run.ts appends these to the review's "What changed").
 * Pure builders (steadyWeekLine, triggersWeekLine) are separate from the loaders so they can be tested.
 */
const WEEK = 7 * 86_400_000;
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** "Steadiness check: shake level 6.2 mg this week, higher than the week before." null with no checks this week. */
export function steadyWeekLine(checks: SteadyCheck[], sinceMs: number): Line | null {
  const now = checks.filter((c) => c.at >= sinceMs).map((c) => c.rmsMg);
  if (!now.length) return null;
  const before = checks.filter((c) => c.at < sinceMs && c.at >= sinceMs - WEEK).map((c) => c.rmsMg);
  const a = avg(now);
  const key = !before.length ? 'steady.weeklyFirst' : a > avg(before) * 1.2 ? 'steady.weeklyUp' : a < avg(before) * 0.8 ? 'steady.weeklyDown' : 'steady.weeklySame';
  return { id: 'steady', key, vars: { mg: a.toFixed(1) }, icon: 'hand.raised' };
}

/** "Weather check-ins: 5 days logged this week." null with none. */
export function triggersWeekLine(days: string[], sinceDay: string): Line | null {
  const n = days.filter((d) => d >= sinceDay).length;
  return n ? { id: 'triggers', key: 'triggers.weeklyLine', vars: { n }, icon: 'cloud.sun' } : null;
}

const isoLocal = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Every sensor line for the week since `sinceMs`. Never throws. */
export async function sensorWeekLines(personId: string, sinceMs: number): Promise<Line[]> {
  const [checks, sym] = await Promise.all([listSteadyChecks(personId, sinceMs - WEEK).catch(() => []), listSymptomDays(personId).catch(() => ({}))]);
  return [steadyWeekLine(checks, sinceMs), triggersWeekLine(Object.keys(sym), isoLocal(sinceMs))].filter((l): l is Line => !!l);
}
