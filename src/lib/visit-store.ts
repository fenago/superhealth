import { followUpsDated, rowToSaved, sameVisit, visitInput, ymd, type SavedVisit, type VisitSummary } from '@/lib/care-rows';
import { dbAvailable } from '@/lib/db';
import AsyncStorage from '@/lib/store';

/**
 * Visit tool summaries in the person's record (graph-coverage.md G5): each one is a `visit_summaries` row
 * with a `contact_events` visit row, open `care_orders` for the tests ordered and each follow-up (you.ts
 * saveVisit, the same path "What did the doctor say?" uses). Nudges and the doctor report read them back here.
 * The kv list (KV) is only the web build's stand-in and the source of a one-time copy (filed under the person
 * selected at copy time; the old list never said whose visit it was).
 */
const KV = 'hsl-visits';
const COPIED = 'hsl-visits-graph';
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

async function kvList(): Promise<SavedVisit[]> {
  try {
    const all = JSON.parse((await AsyncStorage.getItem(KV)) ?? '[]');
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
}

type Heads = { watch: string; ask: string };
/** Plain English headings for copies made at startup (no screen, so no translation at hand). */
const EN_HEADS: Heads = { watch: 'Watch for', ask: 'Questions to ask' };

async function writeVisit(personId: string, v: SavedVisit, raw: string, heads: Heads, migrated: boolean): Promise<string | null> {
  const input = visitInput(v, raw, heads);
  if (migrated) {
    // A copy: skip one that is already there, and don't open orders for old tests (they were never tracked).
    const have = await repoNow().visitSummaries.list(personId);
    if (have.some((r) => sameVisit(r, input))) return null;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { saveVisit } = require('@/lib/you') as typeof import('@/lib/you');
  const recent = (d?: string | null) => !d || d >= ymd(Date.now() - 21 * 86_400_000);
  const res = await saveVisit(personId, {
    summary: input.summary,
    visitedOn: input.visitedOn,
    found: input.found,
    medChanges: input.medChanges,
    tests: migrated ? [] : input.tests,
    followUp: migrated && !recent(input.followUp?.date) ? undefined : input.followUp,
    raw: input.raw,
  });
  // Copies keep the tests in the summary row (saveVisit writes `tests` from what it was given).
  if (migrated && res.id && input.tests.length) await repoNow().visitSummaries.update(res.id, { tests: JSON.stringify(input.tests), source: 'migrated' });
  else if (migrated && res.id) await repoNow().visitSummaries.update(res.id, { source: 'migrated' });
  for (const f of input.moreFollowUps) {
    if (migrated && !recent(f.date)) continue;
    await repoNow().careOrders.add(personId, {
      kind: 'follow_up',
      what: f.what,
      ordered_on: input.visitedOn,
      due_by: f.date,
      state: 'open',
      status: 'confirmed',
      source: migrated ? 'migrated' : 'interview',
      source_ref: res.eventId ? `event:${res.eventId}` : 'visit-summary',
    });
  }
  return res.id;
}

/** Once: the Visit tool's old list (up to 20) is copied into the selected person's record. */
async function copyOnce(): Promise<void> {
  if (await AsyncStorage.getItem(COPIED)) return;
  const old = await kvList();
  const pid = pidNow();
  for (const v of [...old].reverse()) if (v?.summary && v.date) await writeVisit(pid, v, '', EN_HEADS, true);
  await AsyncStorage.setItem(COPIED, '1');
  if (old.length) await AsyncStorage.removeItem(KV);
}

/** This person's visit summaries for the Visit screen, newest first (kv on web). */
export async function loadVisitSummaries(personId: string = pidNow()): Promise<SavedVisit[]> {
  if (!dbAvailable) return kvList();
  try {
    await copyOnce();
    return (await repoNow().visitSummaries.list(personId)).map(rowToSaved);
  } catch {
    return [];
  }
}

/** Save a new summary from the Visit tool into the person's record. `heads` are the screen's translated headings. */
export async function saveVisitSummary(s: VisitSummary, transcript: string, heads: Heads, personId: string = pidNow()): Promise<void> {
  const v: SavedVisit = { date: Date.now(), summary: s };
  if (!dbAvailable) {
    await AsyncStorage.setItem(KV, JSON.stringify([v, ...(await kvList())].slice(0, 20)));
    return;
  }
  await copyOnce().catch(() => {});
  await writeVisit(personId, v, transcript, heads, false);
}

/**
 * Follow-ups still to book, for nudges: open (not yet scheduled) follow-up orders with a due day.
 * Web: from the kv list. `key` is stable per follow-up (snoozes keep working).
 */
export async function openFollowUps(personId: string = pidNow()): Promise<{ key: string; what: string; due: string }[]> {
  if (!dbAvailable)
    return (await kvList()).flatMap((v) =>
      followUpsDated(v.date, v.summary)
        .filter((f) => f.date)
        .map((f) => ({ key: `${v.date}-${f.what.slice(0, 20)}`, what: f.what, due: f.date! })),
    );
  try {
    await copyOnce();
    return (await repoNow().careOrders.list(personId))
      .filter((o) => o.kind === 'follow_up' && o.state === 'open' && o.due_by)
      .map((o) => ({ key: o.id, what: o.what, due: o.due_by! }));
  } catch {
    return [];
  }
}
