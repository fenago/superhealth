/**
 * The health plug-in's rows → record and source nodes (graph-db-v3.md §1c: POINT_SOURCES and buildPoints, as
 * the knowledge base read them). One scope = one person: their rows, and the rows that belong to nobody.
 *
 * - Documents are sources (their whole text is cut into passages); their day is the day printed at the top
 *   (a receipt, a letter, a visit note), not the day they were saved, unless that is later than the save.
 * - Every other row is a record with one passage: its one-line description (graph/points.ts).
 */
import { buildPointsSteps, iso, type Point, type Row, type Snapshot } from '@/lib/graph/points';
import type { RecordIn } from '@/lib/pocket-graph/core/plugin';
import type { Origin, Props } from '@/lib/pocket-graph/core/model';
import { dayIn } from './dates';
import { resolveContact } from './derive';

export type Prepared = { mine: Snapshot; points: Point[]; byRef: Map<string, Point>; birth: string | null };

const prepared = new WeakMap<Snapshot, Map<string, Prepared>>();
/** One person's live rows and points, worked out once per snapshot. */
export function prepare(snap: Snapshot, person: string): Prepared {
  const it = prepareSteps(snap, person);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** prepare in steps (yields while the points are read), for derive's plug-in `prepare` hook. */
export function* prepareSteps(snap: Snapshot, person: string): Generator<void, Prepared> {
  let byPerson = prepared.get(snap);
  if (!byPerson) prepared.set(snap, (byPerson = new Map()));
  let p = byPerson.get(person);
  if (!p) {
    const mine: Snapshot = {};
    for (const [t, rows] of Object.entries(snap)) mine[t] = (rows ?? []).filter((r) => (t === 'people' ? r.id === person : r.person_id === person || r.person_id == null) && !r.deleted_at && r.status !== 'rejected' && !r.merged_into);
    yield;
    const points = (yield* buildPointsSteps(mine)).filter((x) => x.person === person && !x.ref.startsWith('series:'));
    const me = (mine.people ?? []).find((r) => r.id === person);
    p = { mine, points, byRef: new Map(points.map((x) => [x.ref, x])), birth: me?.birth_date ? String(me.birth_date).slice(0, 10) : null };
    byPerson.set(person, p);
  }
  return p;
}

/** A price's seller that is one of the person's own pharmacies or clinics: that contact's id. */
export const sellerIsContact = new WeakMap<Row, string>();

/** The kind of record a conditions row is (graph-ontology-review §0): a family member's, a fact, or the person's own. */
export const conditionKind = (r: Row) => (r.category === 'family_history' ? 'family_history' : r.category === 'diet' || r.category === 'about' ? 'fact' : r.category === 'symptom' ? 'symptom' : 'condition');

const ALLERGY_TYPES = new Set(['allergy', 'intolerance', 'side_effect', 'sensitivity']);
const SEVERITIES = new Set(['mild', 'moderate', 'severe', 'unknown']);
const ALLERGY_CATEGORIES = new Set(['drug', 'food', 'environment', 'latex', 'insect', 'contrast', 'other']);
const VERIFIED = new Set(['self', 'doctor', 'tested']);
/** An allergies row's props: its type (always), severity, category, how it was found, its reaction. */
export function allergyProps(r: Row): Props {
  const p: Props = { type: ALLERGY_TYPES.has(String(r.type)) ? String(r.type) : 'allergy' };
  if (SEVERITIES.has(String(r.severity))) p.severity = String(r.severity);
  if (ALLERGY_CATEGORIES.has(String(r.category))) p.category = String(r.category);
  if (VERIFIED.has(String(r.verified))) p.verified = String(r.verified);
  if (r.reaction) p.reaction = String(r.reaction);
  return p;
}

/** The point behind a record node (for thingKey, which sees only the RecordIn). */
export const pointOf = new WeakMap<RecordIn, Point>();
/** The person's birth date by scope (for dayOf, which sees only the scope). */
export const birthOf = new Map<string, string | null>();

/** The day a row stopped being true: a stopped medicine, a former doctor or pharmacy, a resolved condition, an
 *  ended plan. '' when it ended on a day not known; null while still true. */
export function endedOf(p: Point): string | null {
  const r = (p.row ?? {}) as Row;
  const d = (v: unknown) => (v ? String(v).slice(0, 10) : '');
  if (p.table === 'medications' && r.stopped_on) return d(r.stopped_on);
  if (p.table === 'care_contacts' && (r.active === 0 || r.ended_on)) return d(r.ended_on);
  if (p.table === 'conditions' && r.state === 'resolved') return d(r.resolved_on);
  if (p.table === 'coverages' && r.end_on && String(r.end_on) < (p.date ?? '9')) return d(r.end_on);
  return null;
}

/** Numbers and words the query layer reads from a record (series, flags). */
function propsOf(p: Point): Props {
  const r = p.row;
  if (!r) return {};
  const num = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const out: Props = {};
  const put = (k: string, v: string | number | null | undefined) => {
    if (v != null && v !== '') out[k] = v;
  };
  if (p.table === 'lab_results') {
    put('value', num(r.value));
    put('value_text', r.value_text == null ? null : String(r.value_text));
    put('unit', r.unit == null ? null : String(r.unit));
    put('range', r.ref_text ? String(r.ref_text) : r.ref_low != null || r.ref_high != null ? `${r.ref_low ?? ''}-${r.ref_high ?? ''}` : null);
    put('flag', r.flag ? String(r.flag) : null);
    put('observed_on', iso(r.observed_on));
  } else if (p.table === 'vitals') {
    put('value', num(r.value));
    put('unit', r.unit == null ? null : String(r.unit));
    put('observed_on', p.date);
  } else if (p.table === 'allergies') {
    Object.assign(out, allergyProps(r));
  } else if (p.table === 'conditions' && r.category === 'family_history') {
    put('relative', r.relative == null ? null : String(r.relative));
    put('onset_age', num(r.onset_age));
  } else if (p.table === 'conditions' && r.clinical_status) {
    put('clinical_status', String(r.clinical_status).toLowerCase());
  } else if (p.table === 'med_prices') {
    put('cents', num(r.price_cents));
    put('checked_on', iso(r.checked_at ?? r.updated_at ?? r.created_at));
    put('source', r.seller ? String(r.seller) : r.url ? String(r.url) : 'unknown');
    put('kind', r.kind ? String(r.kind) : null);
  }
  return out;
}

/** When a medicine is taken (its med_doses row): dose_mode times | as_needed, dose_times "08:00,21:00". */
export function doseProps(d: Row | undefined): Props {
  if (!d || (d.mode !== 'times' && d.mode !== 'as_needed')) return {};
  let ts: unknown = [];
  try {
    ts = typeof d.times === 'string' ? JSON.parse(d.times) : d.times;
  } catch {}
  const times = (Array.isArray(ts) ? ts : []).map(String).filter((t) => /^\d{1,2}:\d{2}$/.test(t));
  return d.mode === 'as_needed' ? { dose_mode: 'as_needed' } : times.length ? { dose_mode: 'times', dose_times: times.join(',') } : {};
}

/** Rows → record and source nodes, documents first (in their table's order), then the rest (points order). */
export function healthRecords(snap: Snapshot, person: string): RecordIn[] {
  const it = healthRecordSteps(snap, person);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** healthRecords in steps (every 2000 rows), for derive's `recordSteps` hook. */
export function* healthRecordSteps(snap: Snapshot, person: string): Generator<void, RecordIn[]> {
  let k = 0;
  const { mine, points, byRef, birth } = prepare(snap, person);
  birthOf.set(person, birth);
  const out: RecordIn[] = [];
  for (const d of mine.documents ?? []) {
    if (++k % 200 === 0) yield;
    const text = String(d.extracted_text ?? '');
    const ref = `documents:${d.id}`;
    const p = byRef.get(ref);
    // A receipt, letter or visit note prints its own day at the top; that day, not the day it was saved.
    const saved = iso(d.received_at ?? d.created_at);
    const head = dayIn(text.slice(0, 400), { birth });
    const on = head && head.length === 10 && (!saved || head <= saved) ? head : saved;
    const r: RecordIn = {
      ref,
      layer: 'source',
      kind: 'document',
      name: p?.label.split(',')[0] ?? String(d.title ?? 'Document'),
      text,
      date: on,
      ended: null,
      sensitive: !!p?.sensitive,
      suggested: false,
      props: { subkind: String(d.subkind ?? d.kind ?? 'document') },
      origin: `record:${ref}` as Origin,
    };
    if (p) pointOf.set(r, p);
    out.push(r);
  }
  const contacts = (mine.care_contacts ?? []).filter((c) => c.kind === 'pharmacy' || c.kind === 'clinic' || c.kind === 'chc');
  const doses = new Map((mine.med_doses ?? []).map((d) => [String(d.medication_id ?? d.id), d]));
  for (const p of points) {
    if (++k % 2000 === 0) yield;
    if (p.table === 'documents') continue;
    if (p.table === 'med_prices' && p.row?.seller && !sellerIsContact.has(p.row)) {
      const c = resolveContact(String(p.row.seller), contacts);
      if (c) sellerIsContact.set(p.row, String(c.id));
    }
    const kind = p.table === 'conditions' && p.row ? conditionKind(p.row) : p.kind;
    const props = p.table === 'medications' && p.row ? { ...propsOf(p), ...doseProps(doses.get(p.row.id)) } : propsOf(p);
    const r: RecordIn = { ref: p.ref, layer: 'record', kind, name: p.label, text: p.text, date: p.date, ended: endedOf(p), sensitive: p.sensitive, suggested: p.suggested, props, origin: `record:${p.ref}` as Origin };
    pointOf.set(r, p);
    out.push(r);
  }
  return out;
}
