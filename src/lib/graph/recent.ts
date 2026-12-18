/**
 * "Recently added" in My Care: the newest things saved to the person's health map, with when, so
 * they can see that what they said or snapped was learned. Pure (checked by scripts/care-selftest.ts).
 */
import type { Point } from '@/lib/graph/points';

const when = (p: Point): number => {
  const r: Record<string, unknown> = p.row ?? {};
  for (const v of [r.created_at, r.updated_at, r.added_at]) {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN;
    if (Number.isFinite(n) && n > 0) return n < 1e12 ? n * 1000 : n;
  }
  return 0;
};

/** The newest saved point with one of these names (a reading just taken), or the newest of all when there are none. */
export function newestNamed(points: Point[], names: string[], person: string): string | null {
  const mine = points.filter((p) => p.person === person && p.table === 'vitals');
  for (const name of names) {
    const hit = recentlyAdded(mine.filter((p) => p.row?.name === name), 1)[0];
    if (hit) return hit.point.ref;
  }
  return names.length ? null : (recentlyAdded(points.filter((p) => p.person === person), 1)[0]?.point.ref ?? null);
}

/** The newest `n` points (by when they were saved), private ones only when shown. */
export function recentlyAdded(points: Point[], n = 8, showPrivate = false): { point: Point; at: number }[] {
  return points
    .filter((p) => p.person && (showPrivate || !p.sensitive))
    // A chat is a conversation, not a record: what was learned from it shows as its own facts.
    .filter((p) => p.kind !== 'chat_summary' && p.kind !== 'person' && !(p.kind === 'document' && (p.row?.subkind === 'chat' || p.row?.origin === 'chat')))
    .map((point) => ({ point, at: when(point) }))
    .filter((x) => x.at > 0)
    .sort((a, b) => b.at - a.at)
    .slice(0, n);
}
