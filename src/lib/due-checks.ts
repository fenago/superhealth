import { daysBetween } from '@/lib/next-steps/build';

/**
 * Which small checks are worth doing again: weight each month, pulse every two weeks, and the phone checks a person has
 * already used. Pure (scripts/due-checks-selftest.ts); due-checks-load.ts reads the record. Shown on Home
 * (components/due-checks-card.tsx) and, last in line, in the morning heads-up (proactive.ts).
 */
export type CheckRow = { name: string; on: string | null };
export type DueCheck = { id: string; route: string; last: string | null };
type Rule = { id: string; route: string; names: string[]; every: number; /** Ask even if never done. */ ask?: boolean };

const RULES: Rule[] = [
  { id: 'weight', route: '/you/profile?edit=1', names: ['Weight'], every: 30, ask: true },
  { id: 'pulse', route: '/tools/face-pulse', names: ['Heart rate'], every: 14, ask: true },
  { id: 'bp', route: '/tools/meter', names: ['Blood pressure'], every: 60 },
  { id: 'breathing', route: '/tools/breathing', names: ['Breathing rate'], every: 30, ask: true },
  { id: 'gait', route: '/tools/gait', names: ['Walking speed'], every: 30 },
  { id: 'lung', route: '/tools/lung', names: ['Peak flow (phone estimate)'], every: 30 },
  { id: 'steady', route: '/tools/steady', names: ['Hand shake at rest', 'Hand shake, arm held out'], every: 60 },
  { id: 'sitstand', route: '/tools/sit-stand', names: ['Chair stands in 30 s'], every: 30 },
  { id: 'reaction', route: '/tools/reaction', names: ['Reaction time'], every: 90 },
  { id: 'vision', route: '/tools/vision', names: ['Vision grid marks (right eye)', 'Vision grid marks (left eye)'], every: 180 },
  { id: 'hearing', route: '/tools/hearing', names: ['Hearing check (right ear)', 'Hearing check (left ear)'], every: 365 },
];

/** The check that gives this reading again, and how long one stays fresh (days). */
export const checkFor = (name: string) => RULES.find((r) => r.names.some((n) => n.toLowerCase() === name.trim().toLowerCase()));

export const DUE_MAX = 3;

/** At most three, weight and pulse first, then whatever has waited longest. Nothing for a brand-new person. */
export function dueChecks(p: { rows: CheckRow[]; today: string; age?: number | null; highBp?: boolean; empty?: boolean }): DueCheck[] {
  if (p.empty) return [];
  const adult = p.age == null || p.age >= 18;
  const due = RULES.flatMap((r, i) => {
    if (r.id === 'bp' && !adult) return [];
    const ask = r.ask || (r.id === 'bp' && p.highBp) || (r.id === 'gait' && (p.age ?? 0) >= 65);
    const every = r.id === 'bp' && p.highBp ? 7 : r.every;
    const last = p.rows.reduce<string | null>((m, x) => (x.on && r.names.includes(x.name) && (!m || x.on > m) ? x.on.slice(0, 10) : m), null);
    if (!last) return ask ? [{ id: r.id, route: r.route, last, rank: i }] : [];
    const days = daysBetween(last, p.today);
    if (days < every) return [];
    // Weight and pulse keep their place; the others go by how long they have waited.
    return [{ id: r.id, route: r.route, last, rank: i < 2 ? i : 2 - Math.min(0.99, days / every / 100) }];
  });
  return due.sort((a, b) => a.rank - b.rank).slice(0, DUE_MAX).map(({ id, route, last }) => ({ id, route, last }));
}
