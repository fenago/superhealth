/**
 * The checks and diaries that keep their own list: which storage keys become rows of the `entries` table (store.ts)
 * and how. The graph reads those rows (graph/logged-readings.ts). Pure, so self-tests can use it.
 */
/** Most items a check's own list keeps: ten years of one a day. Shorter lists used to delete older results for good. */
export const LOG_CAP = 3650;

/** Health log lists, by storage key. Anything else is stored in kv. */
export function logInfo(key: string): { kind: string; person: string } | null {
  let m = /^hsl-doses-([a-z0-9]+)-\d{4}-\d{2}-\d{2}$/i.exec(key);
  if (m) return { kind: 'dose', person: m[1] };
  m = /^hsl-(mood|nights|hearing|vision|journal)-([a-z0-9]+)$/i.exec(key);
  if (m) return { kind: m[1] === 'nights' ? 'night' : m[1], person: m[2] };
  if (key === 'hsl-checkins') return { kind: 'checkin', person: 'me' };
  // A family member's evening check-ins are theirs (graph-coverage.md G8).
  m = /^hsl-checkins-([a-z0-9]+)$/i.exec(key);
  if (m) return { kind: 'checkin', person: m[1] };
  if (key === 'hsl-readings') return { kind: 'reading', person: 'me' };
  if (key === 'hsl-wins') return { kind: 'win', person: 'me' };
  // Refill countdowns (Refills tool, pill scan): one row each, so My Care shows them as "Medicine refills".
  if (key === 'hsl-refills') return { kind: 'refill', person: 'me' };
  return null;
}

const localDay = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

export function rowFor(kind: string, item: any): { at: number; day: string; value: number | null } {
  const at = Number(item?.t ?? item?.end ?? item?.start ?? item?.filled ?? (item?.day ? new Date(`${item.day}T20:00:00`).getTime() : Date.now()));
  const day = typeof item?.day === 'string' ? item.day : localDay(at);
  const num = (x: unknown) => (typeof x === 'number' && isFinite(x) ? x : null);
  const value =
    kind === 'mood' || kind === 'checkin'
      ? num(item?.mood)
      : kind === 'reading'
        ? num(item?.sys ?? item?.mgdl)
        : kind === 'win'
          ? num(item?.saved)
          : kind === 'night'
            ? num(item?.coughs)
            : kind === 'vision'
              ? num(item?.smallest)
              : null;
  return { at, day, value };
}
