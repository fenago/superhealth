/**
 * Turning a health store's samples into readings to keep, one day at a time (health-import.ts). Pure, no React
 * Native (scripts/logged-readings-selftest.ts).
 */
export type Span = { start: Date; end: Date };
export const ymdLocal = (d: Date) => d.toLocaleDateString('en-CA');

/** Hours asleep per night, by the day the person woke up. Overlapping times (a phone and a watch) count once. */
export function sleepNights(xs: Span[]): { day: string; hours: number; start: Date; end: Date }[] {
  const nights = new Map<string, Span[]>();
  for (const s of xs) {
    if (!(s.end > s.start)) continue;
    // Sleep that starts after 6 pm belongs to the next morning.
    const day = ymdLocal(new Date(s.start.getTime() + 6 * 3_600_000));
    nights.set(day, [...(nights.get(day) ?? []), s]);
  }
  return [...nights.entries()].map(([day, spans]) => {
    spans.sort((a, b) => a.start.getTime() - b.start.getTime());
    let ms = 0;
    let end = 0;
    for (const s of spans) {
      const from = Math.max(s.start.getTime(), end);
      if (s.end.getTime() > from) ms += s.end.getTime() - from;
      end = Math.max(end, s.end.getTime());
    }
    return { day, hours: Math.round((ms / 3_600_000) * 10) / 10, start: spans[0].start, end: new Date(end) };
  });
}

/** Most samples of a kind kept one by one in a day; a sensor that reads all day keeps its latest and the day's average. */
export const EACH_PER_DAY = 8;
export type DaySummary = { day: string; n: number; avg: number; min: number; max: number; end: Date };

/** Which samples to keep as readings, and the days that also get an average. Samples come newest first. */
export function keepPerDay<S extends { end: Date; value: number }>(xs: S[]): { keep: S[]; days: DaySummary[] } {
  const by = new Map<string, S[]>();
  for (const s of xs) {
    const d = ymdLocal(s.end);
    const at = by.get(d);
    if (at) at.push(s);
    else by.set(d, [s]);
  }
  const keep: S[] = [];
  const days: DaySummary[] = [];
  for (const [day, all] of by) {
    if (all.length <= EACH_PER_DAY) keep.push(...all);
    else {
      keep.push(all[0]);
      const v = all.map((s) => s.value);
      days.push({ day, n: v.length, avg: v.reduce((a, b) => a + b, 0) / v.length, min: Math.min(...v), max: Math.max(...v), end: all[0].end });
    }
  }
  return { keep, days };
}

/** How many days back to read: a year the first time, then since the last time plus two days (late watch syncs). */
export const daysToRead = (last: number | null, now: number, firstDays = 365) => (last == null ? firstDays : Math.min(firstDays, Math.max(3, Math.ceil((now - last) / 86_400_000) + 2)));
