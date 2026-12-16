import { useEffect, useSyncExternalStore } from 'react';

import { translate } from '@/i18n';
import { closeTags, triageFact, triageFresh, triageTags, triageVisitEvent } from '@/lib/care-rows';
import { PROBLEMS, type CareId } from '@/lib/care-costs';
import { dbAvailable } from '@/lib/db';
import { usePeople } from '@/lib/people';
import AsyncStorage from '@/lib/store';

/**
 * "The loop closes" (imagineer.md D2): the last "Where to go" answer, so Home can ask "How did it go?" one to
 * three days later. It is a loose fact in the person's record ("Asked where to go for a cold: urgent care",
 * graph-coverage.md G7); "I went" adds the visit as a contact_events row with what it cost. Only the kind of
 * problem and place are saved. kv (KEY) is only the web build's stand-in and the source of a one-time copy
 * of an answer under 7 days old.
 */
export type LastTriage = {
  t: number;
  /** Problem id from triage (e.g. "cold"), and the place we suggested. */
  problem: string;
  place: CareId;
  /** Set once the person answered or closed the card, so it never asks twice. */
  closed?: boolean;
  /** The loose fact it is saved as (phone only). */
  factId?: string;
};
/** How the person answered "How did it go?". */
export type TriageOutcome = { outcome: 'better' | 'went' | 'sick' | 'skipped'; paid?: number | null };

const KEY = 'hsl-last-triage';
const COPIED = 'hsl-last-triage-graph';
const DAY = 24 * 60 * 60 * 1000;
type Repo = typeof import('@/lib/repo');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const repoNow = (): Repo => require('@/lib/repo') as Repo;
const pidNow = (): string => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('@/lib/people') as typeof import('@/lib/people')).activeId();
  } catch {
    return 'me';
  }
};
/** The problem's English name for the record ("a cold"), or null for a nearby search. */
const problemName = (id: string) => {
  const p = PROBLEMS.find((x) => x.id === id);
  return p ? translate(p.label, 'en') : null;
};

let last: LastTriage | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

async function kvLast(): Promise<LastTriage | null> {
  try {
    const s = await AsyncStorage.getItem(KEY);
    return s ? (JSON.parse(s) as LastTriage) : null;
  } catch {
    return null;
  }
}

async function addFact(personId: string, v: LastTriage): Promise<string> {
  return (await repoNow().looseFacts.add(personId, triageFact(v.problem, problemName(v.problem), v.place, v.t, !!v.closed))).id;
}

/** Once: an answer saved by an older version is copied if it is under 7 days old. */
async function copyOnce(): Promise<void> {
  if (await AsyncStorage.getItem(COPIED)) return;
  const old = await kvLast();
  if (old && triageFresh(old.t, Date.now())) await addFact(pidNow(), old);
  await AsyncStorage.setItem(COPIED, '1');
  if (old) await AsyncStorage.removeItem(KEY);
}

/** The newest "where to go" fact of the selected person, as the card's state. */
async function readLast(): Promise<LastTriage | null> {
  if (!dbAvailable) return kvLast();
  await copyOnce();
  const rows = (await repoNow().looseFacts.list(pidNow(), { limit: 50 })).filter((r) => r.source_detail === 'triage');
  const r = rows[0];
  if (!r) return null;
  const tg = triageTags(r.tags);
  if (!tg.place) return null;
  return { t: r.created_at, problem: tg.problem ?? 'nearby', place: tg.place as CareId, closed: tg.closed, factId: r.id };
}

/** Load (or reload after the selected person changed). */
export function refreshTriage() {
  return readLast()
    .then((v) => {
      last = v;
      emit();
    })
    .catch(() => {});
}
setTimeout(() => void refreshTriage(), 0);

/** Remember a new triage result (replaces the old one). */
export async function saveTriage(problem: string, place: CareId) {
  // The same answer shown again (the result screen re-rendering) is not a new ask.
  if (last && !last.closed && last.problem === problem && last.place === place && Date.now() - last.t < 30 * 60_000) return;
  const v: LastTriage = { t: Date.now(), problem, place };
  last = v;
  emit();
  if (!dbAvailable) return AsyncStorage.setItem(KEY, JSON.stringify(v)).catch(() => {});
  try {
    await copyOnce();
    last = { ...v, factId: await addFact(pidNow(), v) };
  } catch {
    /* the card still works for this session */
  }
}

/** Stop asking about the last result; what the person answered goes into the record ("I went" → a visit). */
export async function closeTriage(answer?: TriageOutcome) {
  if (!last) return;
  const cur = last;
  last = { ...cur, closed: true };
  emit();
  if (!dbAvailable) return AsyncStorage.setItem(KEY, JSON.stringify(last)).catch(() => {});
  if (!cur.factId) return;
  try {
    const repo = repoNow();
    const row = await repo.looseFacts.get(cur.factId);
    if (!row) return;
    await repo.looseFacts.update(cur.factId, { tags: closeTags(row.tags, answer?.outcome ?? null) });
    if (answer?.outcome === 'went')
      await repo.contactEvents.add(row.person_id, { ...triageVisitEvent(cur.place, cur.t, answer.paid ?? null, problemName(cur.problem)), source_ref: `loose_facts:${cur.factId}` });
  } catch {
    /* closed for this session; asked again at most once */
  }
}

/** Show the check-in from 1 day until 3 days after the result, once. */
export const checkInDue = (r: LastTriage | null, now = Date.now()) => !!r && !r.closed && now - r.t >= DAY && now - r.t <= 3 * DAY;

export function useLastTriage() {
  // The card is per person: reload it when someone else is selected.
  const { active } = usePeople();
  useEffect(() => {
    refreshTriage();
  }, [active]);
  return useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => {
        subs.delete(l);
      };
    },
    () => last,
  );
}
