import { LAB_NAMES, type LabId, type LabTestId } from '@/data/lab-tests';
import { translateOr } from '@/i18n';
import { fastingNote, labDayAt, labDayCovered, labDayOrder, parseLabDayRef, planStillAhead, ymd } from '@/lib/care-rows';
import { dbAvailable } from '@/lib/db';
import { fastingHours, type LabVisit } from '@/lib/lab-day';
import AsyncStorage from '@/lib/store';

/**
 * The lab-day plan in the person's record (graph-coverage.md G4): a `care_orders` row kind lab (the tests,
 * the lab, the day, state open) and a scheduled `contact_events` lab_draw (the time, the place, the fasting
 * note) that points at it. When a lab report with one of the planned tests comes in, lab-store.ts calls
 * closeLabDayOrders and the order is done (done_ref report:<id>): the "ordered → result" loop of
 * next-steps-engine.md. One plan at a time, as before. The kv copy (KV) is only the web build's stand-in and
 * the source of a one-time copy of a plan dated today or later.
 */
const KV = 'hsl-lab-visit';
const COPIED = 'hsl-lab-visit-graph';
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
const nameOf = (id: string) => translateOr(`labs.t_${id}`, 'en', id.toUpperCase());
const localTz = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
};

async function kvPlan(): Promise<LabVisit | null> {
  try {
    const s = await AsyncStorage.getItem(KV);
    return s ? (JSON.parse(s) as LabVisit) : null;
  } catch {
    return null;
  }
}

type OrderRow = Awaited<ReturnType<Repo['careOrders']['list']>>[number];
/** Open lab-day plans of everyone on the phone (the arrival alert does not know who is selected), newest first. */
async function openPlans(personId?: string): Promise<OrderRow[]> {
  const { db } = await import('@/lib/repo/base');
  return db().getAllAsync<OrderRow>(
    `SELECT * FROM care_orders WHERE source_detail = 'lab-day' AND state IN ('open','scheduled') AND deleted_at IS NULL ${personId ? 'AND person_id = ?' : ''} ORDER BY updated_at DESC`,
    ...(personId ? [personId] : []),
  );
}

async function drawsOf(orderId: string) {
  const { db } = await import('@/lib/repo/base');
  return db().getAllAsync<{ id: string }>(`SELECT id FROM contact_events WHERE order_id = ? AND kind = 'lab_draw' AND deleted_at IS NULL`, orderId);
}

async function writePlan(v: LabVisit, personId: string): Promise<void> {
  const repo = repoNow();
  // One plan at a time (one arrival alert): an earlier open plan is replaced.
  for (const o of await openPlans()) {
    await repo.careOrders.update(o.id, { state: 'cancelled' });
    for (const e of await drawsOf(o.id)) await repo.contactEvents.update(e.id, { state: 'cancelled' });
  }
  const labName = v.place?.name || (v.lab ? LAB_NAMES[v.lab] : null);
  let contactId: string | null = null;
  if (labName) {
    const labs = (await repo.careContacts.list(personId, { status: 'all' })).filter((c) => c.kind === 'lab');
    const same = labs.find((c) => c.name.trim().toLowerCase() === labName.trim().toLowerCase() && (!v.place || (c.lat != null && Math.abs(c.lat - v.place.lat) < 0.001 && Math.abs((c.lng ?? 0) - v.place.lng) < 0.001)));
    contactId =
      same?.id ??
      (
        await repo.careContacts.add(personId, {
          kind: 'lab',
          name: labName.slice(0, 200),
          address: v.place?.address ?? null,
          lat: v.place?.lat ?? null,
          lng: v.place?.lng ?? null,
          status: 'confirmed',
          source: 'typed',
          source_detail: 'lab-day',
        })
      ).id;
  }
  const order = await repo.careOrders.add(personId, { ...labDayOrder(v, nameOf, labName, ymd(Date.now())), to_contact_id: contactId });
  await repo.contactEvents.add(personId, {
    kind: 'lab_draw',
    at: labDayAt(v.date, v.time),
    state: 'scheduled',
    contact_id: contactId,
    location: (v.place?.address || v.place?.name || labName || '').slice(0, 300) || null,
    notes: fastingNote(fastingHours(v)),
    order_id: order.id,
    tz: localTz(),
    source: 'typed',
    source_detail: 'lab-day',
  });
}

/** Once: the plan saved by an older version is copied into the record if its day is today or later. */
async function copyOnce(): Promise<void> {
  if (await AsyncStorage.getItem(COPIED)) return;
  const old = await kvPlan();
  if (old && old.tests?.length && planStillAhead(old.date, ymd(Date.now())) && !(await openPlans()).length) await writePlan(old, pidNow());
  await AsyncStorage.setItem(COPIED, '1');
  if (old) await AsyncStorage.removeItem(KV);
}

/** The current plan (from the record; kv on web), or null. */
export async function loadPlan(): Promise<LabVisit | null> {
  if (!dbAvailable) return kvPlan();
  try {
    await copyOnce();
    const o = (await openPlans())[0];
    const ref = parseLabDayRef(o?.source_ref);
    if (!o || !ref || !o.due_by) return null;
    const c = o.to_contact_id ? await repoNow().careContacts.get(o.to_contact_id) : null;
    const place = c && c.lat != null && c.lng != null ? { name: c.name, lat: c.lat, lng: c.lng, ...(c.address ? { address: c.address } : {}) } : null;
    const lab = ref.lab && ref.lab in LAB_NAMES ? (ref.lab as LabId) : null;
    return { tests: ref.tests as LabTestId[], lab, place, date: o.due_by, time: ref.time, source: ref.source };
  } catch {
    return null;
  }
}

/** Save the plan for the selected person (replaces any earlier plan). */
export async function savePlan(v: LabVisit, personId: string = pidNow()): Promise<void> {
  if (!dbAvailable) {
    await AsyncStorage.setItem(KV, JSON.stringify(v));
    return;
  }
  await copyOnce().catch(() => {});
  await writePlan(v, personId);
}

/** "Forget this visit": the plan and its planned draw are removed (undoable for 7 days, like other records). */
export async function forgetPlan(): Promise<void> {
  if (!dbAvailable) return AsyncStorage.removeItem(KV);
  const repo = repoNow();
  for (const o of await openPlans()) {
    for (const e of await drawsOf(o.id)) await repo.contactEvents.remove(e.id);
    await repo.careOrders.remove(o.id);
  }
}

/**
 * A lab report came in (lab-store.ts): an open lab-day plan of this person with a matching test is done,
 * linked to the report (done_ref), and its planned draw is marked done. Returns how many closed.
 */
export async function closeLabDayOrders(personId: string, reportId: string, testNames: string[]): Promise<number> {
  if (!dbAvailable) return 0;
  const repo = repoNow();
  let n = 0;
  for (const o of await openPlans(personId)) {
    const ref = parseLabDayRef(o.source_ref);
    if (!ref || !labDayCovered(ref.tests, testNames)) continue;
    await repo.careOrders.update(o.id, { state: 'done', done_ref: `report:${reportId}` }, 'import');
    for (const e of await drawsOf(o.id)) await repo.contactEvents.update(e.id, { state: 'done' });
    n++;
  }
  return n;
}
