import { dbAvailable } from '@/lib/db';
import { refillToRx, rxToRefill, sameRefill, type Refill, type RefillInput } from '@/lib/graph-gap-rows';
import AsyncStorage from '@/lib/store';

/**
 * Refill countdowns (Refills tool, pill-bottle scan): each one is a `prescriptions` row of the person it is
 * for, linked to their medicine (matched by name, or added), with last_filled_on, days_supply and
 * next_fill_on, so the graph, offers and answers see when a medicine runs out (graph-coverage.md G2).
 *
 * kv holds only: the web build's stand-in list (KEY: no database there), the reminder ids by prescription
 * (REMS: notification ids, a setting) and the one-time copy flag. The old phone-wide list (always "me")
 * is copied into my record once, then removed.
 */
export type { Refill } from '@/lib/graph-gap-rows';
export { refillDaysLeft, refillRunsOut } from '@/lib/graph-gap-rows';

const KEY = 'hsl-refills';
const REMS = 'hsl-refill-reminders';
const COPIED = 'hsl-refills-graph';
/** source_detail of the rows the countdown tools write (other prescriptions, e.g. a hospital's, are not countdowns). */
const TRACKER = new Set(['refills', 'pill_scan']);

type Repo = typeof import('@/lib/repo');
const repoNow = (): Repo | null =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  dbAvailable ? (require('@/lib/repo') as Repo) : null;
const pidNow = (): string => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('@/lib/people') as typeof import('@/lib/people')).activeId();
  } catch {
    return 'me';
  }
};

type KvItem = RefillInput & { person?: string };
async function loadKv(): Promise<KvItem[]> {
  try {
    const all = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
}
async function reminderIds(): Promise<Record<string, string>> {
  try {
    const m = JSON.parse((await AsyncStorage.getItem(REMS)) ?? '{}');
    return m && typeof m === 'object' ? m : {};
  } catch {
    return {};
  }
}
async function setReminderId(rxId: string, reminderId: string | undefined) {
  const m = await reminderIds();
  if (reminderId) m[rxId] = reminderId;
  else delete m[rxId];
  await AsyncStorage.setItem(REMS, JSON.stringify(m));
}

/** The person's medicine with this name (same generic name), or a new one. Returns its id. */
async function medicineFor(repo: Repo, personId: string, name: string, source: 'typed' | 'photo' | 'migrated', tool: string): Promise<string | null> {
  const key = repo.medKey(name);
  if (key) {
    const meds = await repo.medications.list(personId, { status: ['confirmed', 'suggested'] });
    const hit = meds.find((m) => repo.medKey(m.raw_text) === key || (m.display && repo.medKey(m.display) === key));
    if (hit) return hit.id;
  }
  // Not on their list yet: add it. A copied one waits in "Check these" as a suggestion the person can merge.
  const row =
    source === 'migrated'
      ? await repo.medications.suggest(personId, { raw_text: name, source, source_detail: tool })
      : await repo.medications.add(personId, { raw_text: name, status: 'confirmed', source, source_detail: tool });
  return row?.id ?? null;
}

async function writeRx(repo: Repo, personId: string, r: RefillInput, source: 'typed' | 'photo' | 'migrated', tool: string) {
  const rx = refillToRx(r);
  if (!rx) return null;
  const medication_id = await medicineFor(repo, personId, rx.drug_text, source, tool).catch(() => null);
  const row = await repo.prescriptions.add(personId, { ...rx, medication_id, status: 'confirmed', source, source_detail: source === 'migrated' ? 'refills' : tool });
  if (r.reminderId) await setReminderId(row.id, r.reminderId);
  return row;
}

/** Once: the old phone-wide list (always "me") becomes my prescriptions, skipping ones already there; then it is removed. */
export async function copyRefillsOnce(): Promise<void> {
  const repo = repoNow();
  if (!repo || (await AsyncStorage.getItem(COPIED))) return;
  const old = await loadKv();
  if (old.length) {
    const have = await repo.prescriptions.list('me', { status: 'all' });
    for (const r of old) if (!have.some((row) => sameRefill(row, r))) await writeRx(repo, 'me', r, 'migrated', 'refills');
    // In the record now: drop the list (and its log rows), so the graph doesn't hold it twice.
    await AsyncStorage.removeItem(KEY);
  }
  await AsyncStorage.setItem(COPIED, '1');
}

/** This person's refill countdowns (default: whoever is selected), soonest to run out first. */
export async function loadRefills(personId: string = pidNow()): Promise<Refill[]> {
  const repo = repoNow();
  if (!repo) {
    return (await loadKv())
      .filter((r) => (r.person ?? 'me') === personId)
      .map((r) => {
        const rx = refillToRx(r);
        return rx ? rxToRefill({ id: r.id ?? String(r.filled), ...rx }, r.name, r.reminderId) : null;
      })
      .filter((x): x is Refill => !!x)
      .sort((a, b) => a.runsOut - b.runsOut);
  }
  try {
    await copyRefillsOnce().catch((e) => console.warn('refills copy', e));
    const [rows, rems] = await Promise.all([repo.prescriptions.list(personId), reminderIds()]);
    return rows
      .filter((row) => TRACKER.has(String(row.source_detail ?? '')) || (row.source === 'migrated' && row.source_detail === 'refills'))
      .map((row) => rxToRefill(row, null, rems[row.id]))
      .filter((x): x is Refill => !!x)
      .sort((a, b) => a.runsOut - b.runsOut);
  } catch {
    return [];
  }
}

/** Save a countdown for the person (a prescriptions row linked to the medicine). `tool`: refills | pill_scan. */
export async function addRefill(r: RefillInput, personId: string = pidNow(), tool: 'refills' | 'pill_scan' = 'refills'): Promise<void> {
  const repo = repoNow();
  if (!repo) {
    const item: KvItem = { ...r, id: r.id ?? String(Date.now()), person: personId };
    await AsyncStorage.setItem(KEY, JSON.stringify([...(await loadKv()), item]));
    return;
  }
  await copyRefillsOnce().catch(() => {});
  const row = await writeRx(repo, personId, r, tool === 'pill_scan' ? 'photo' : 'typed', tool);
  if (!row) throw new Error('refill not saved');
}

/** Stop tracking one (the row is removed from the record, undoable like any record; its reminder is cancelled). */
export async function removeRefill(r: Pick<Refill, 'id' | 'reminderId'>): Promise<void> {
  if (r.reminderId) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    await (require('@/lib/reminders') as typeof import('@/lib/reminders')).removeReminder(r.reminderId).catch(() => {});
  }
  const repo = repoNow();
  if (!repo) {
    await AsyncStorage.setItem(KEY, JSON.stringify((await loadKv()).filter((x) => (x.id ?? String(x.filled)) !== r.id)));
    return;
  }
  await repo.prescriptions.remove(r.id);
  await setReminderId(r.id, undefined);
}
