/**
 * The health plug-in's rows → record and source nodes (graph-db-v3.md §1c: POINT_SOURCES and buildPoints, as
 * the knowledge base read them). One scope = one person: their rows, and the rows that belong to nobody.
 *
 * - Documents are sources (their whole text is cut into passages); their day is the day printed at the top
 *   (a receipt, a letter, a visit note), not the day they were saved, unless that is later than the save.
 * - Every other row is a record with one passage: its one-line description (graph/points.ts).
 */
import { isCameraEstimate } from '@/lib/camera-estimates';
import { vitalNumbers } from '@/lib/vital-numbers';
import { docReadings, loggedReadings } from '@/lib/graph/logged-readings';
import { buildPointsSteps, isDeviceVital, iso, type Point, type Row, type Snapshot } from '@/lib/graph/points';
import type { RecordIn } from '@/lib/pocket-graph/core/plugin';
import type { Origin, Props } from '@/lib/pocket-graph/core/model';
import { dayIn } from './dates';
import { MERGED_ROWS, resolveContact } from './derive';
import { startStated } from './med-start';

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
    const folded: Snapshot = {};
    for (const [t, rows] of Object.entries(snap)) {
      mine[t] = (rows ?? []).filter((r) => (t === 'people' ? r.id === person : r.person_id === person || r.person_id == null) && !r.deleted_at && r.status !== 'rejected' && !r.merged_into);
      const f = (rows ?? []).filter((r) => r.merged_into && r.person_id === person && !r.deleted_at);
      if (f.length) folded[t] = f;
    }
    // Rows folded into another: not records of their own, but their links move to the kept row (derive.ts).
    if (Object.keys(folded).length) MERGED_ROWS.set(mine, folded);
    yield;
    // Readings that come every day (watch, cuff, scale, steps, sleep) and the checks that keep their own lists
    // (hearing, vision, nights, mood, check-ins, symptoms, doses): each recent one, and one record a month before that.
    // Readings in a pasted or photographed log (a home blood pressure diary, a meter export) go the same way: each
    // recent one its own reading, older months one record a month.
    const fromDocs = docReadings(mine.documents ?? [], mine.vitals ?? []);
    const logged = loggedReadings([...(mine.vitals ?? []).filter(isDeviceVital), ...fromDocs], (mine.entries ?? []).filter((r) => r.person === person));
    if (logged.length) mine.vitals = [...(mine.vitals ?? []).filter((r) => !isDeviceVital(r)), ...logged];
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
/** A doctor's practice read from the letterhead of their own visit notes ("RUIZ FAMILY MEDICINE"), when their row
 * names none: the practice was only ever in the notes, so it was missing from the graph. */
export const letterheadOf = new WeakMap<Row, string>();
const LETTERHEAD_PLACE = /\b(CLINIC|CARE|CENTER|CENTRE|ASSOCIATES|MEDICINE|HEALTH|PRACTICE|PEDIATRICS|GROUP|MEDICAL|PARTNERS|PHYSICIANS|SPECIALISTS|INSTITUTE)\b/;
/** The first lines of a note in capitals that name a place: "RUIZ FAMILY MEDICINE", not "ASSESSMENT" or "PLAN". */
function letterhead(text: string): string | null {
  for (const line of text.split(/\n| \/ /).slice(0, 3)) {
    const l = line.trim();
    const ws = l.split(/\s+/);
    if (l.length <= 60 && ws.length >= 2 && ws.length <= 6 && /^[A-Z][A-Z &'.-]+$/.test(l) && LETTERHEAD_PLACE.test(l)) return l.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }
  return null;
}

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
  // The status is saved as clinical_status ('resolved', 'inactive', 'remission'); 'state' was never set, so a
  // resolved condition stayed current in the graph.
  if (p.table === 'conditions' && /^(resolved|inactive|remission)$/i.test(String(r.clinical_status ?? r.state ?? ''))) return d(r.resolved_on ?? r.abated_on);
  // A plan that has ended by today (it was compared with the row's own start date, so an ended plan stayed current).
  if (p.table === 'coverages' && r.end_on && String(r.end_on).slice(0, 10) < new Date().toISOString().slice(0, 10)) return d(r.end_on);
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
    const [a, b] = vitalNumbers(r.value_text);
    put('value', num(r.value_num) ?? a);
    put('value2', num(r.value2_num) ?? b); // the bottom number of a blood pressure
    put('unit', r.unit == null ? null : String(r.unit));
    put('observed_on', p.date);
    put('context', r.context ? String(r.context) : null);
    put('tool', r.source_detail ? String(r.source_detail) : null);
    put('device', r.device ? String(r.device) : null);
    if (isCameraEstimate(r.name)) out.estimate = true;
    put('readings', num(r._rolled)); // how many readings a month's average or total stands for
    const at = num(r.measured_at);
    if (at && at > 0 && at < 8.64e15) {
      put('measured_at', new Date(at).toISOString());
      put('check', `${r.source_detail ?? r.source ?? 'typed'}:${at}`);
    }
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

const NONE_WORD: Record<string, string> = { allergies: 'allergies', meds: 'medicines', conditions: 'conditions' };
/**
 * What the person said they have none of (record_none), for the model: { none: 'allergies,medicines' }. An answer is
 * dropped as soon as a record of that kind exists, even a suggested one: the records always win.
 */
export function noneProps(points: readonly Point[]): Props {
  const said = new Set<string>();
  const held = new Set<string>();
  for (const p of points) {
    if (p.table === 'record_none') said.add(NONE_WORD[String(p.row?.what)] ?? '');
    else if (p.table === 'allergies') held.add('allergies');
    else if (p.table === 'medications' || p.table === 'prescriptions') held.add('medicines');
    else if (p.table === 'conditions' && p.row && conditionKind(p.row) === 'condition') held.add('conditions');
  }
  const none = Object.values(NONE_WORD).filter((w) => said.has(w) && !held.has(w));
  return none.length ? { none: none.join(',') } : {};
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
  // Letterheads: the same one on two or more of a doctor's own visit notes, and on no other doctor's.
  {
    const docText = new Map((mine.documents ?? []).map((d) => [String(d.id), String(d.extracted_text ?? d.text ?? '')]));
    const heads = new Map<string, Map<string, number>>();
    for (const ev of mine.contact_events ?? []) {
      if (!ev.contact_id || !ev.document_id || ev.deleted_at || !['visit', 'telehealth'].includes(String(ev.kind))) continue;
      const h = letterhead(docText.get(String(ev.document_id)) ?? '');
      if (!h) continue;
      const m = heads.get(String(ev.contact_id)) ?? new Map<string, number>();
      m.set(h, (m.get(h) ?? 0) + 1);
      heads.set(String(ev.contact_id), m);
    }
    const owners = new Map<string, number>();
    for (const m of heads.values()) for (const h of m.keys()) owners.set(h, (owners.get(h) ?? 0) + 1);
    for (const c of mine.care_contacts ?? []) {
      const best = [...(heads.get(String(c.id)) ?? [])].sort((a, b) => b[1] - a[1])[0];
      if (best && best[1] >= 2 && owners.get(best[0]) === 1) letterheadOf.set(c, best[0]);
    }
  }
  const doses = new Map((mine.med_doses ?? []).map((d) => [String(d.medication_id ?? d.id), d]));
  // What each medicine's source said, to tell a stated start from a fill, written or added date (med-start.ts).
  const medSaid = new Map<string, Row[]>();
  for (const r of mine.provenance ?? []) {
    if (r.entity_table !== 'medications') continue;
    const id = String(r.entity_id);
    const l = medSaid.get(id);
    if (l) l.push(r);
    else medSaid.set(id, [r]);
  }
  const docText = new Map<string, string>(); // lower case, once per document a medicine came from
  const textOf = (id: string) => {
    let t = docText.get(id);
    if (t === undefined) docText.set(id, (t = String((mine.documents ?? []).find((d) => String(d.id) === id)?.extracted_text ?? '').toLowerCase()));
    return t;
  };
  const none = noneProps(points);
  const startProps = (r: Row): Props => (startStated(r, medSaid.get(String(r.id)) ?? [], textOf) ? { start_stated: true } : {});
  for (const p of points) {
    if (++k % 2000 === 0) yield;
    if (p.table === 'documents') continue;
    if (p.table === 'med_prices' && p.row?.seller && !sellerIsContact.has(p.row)) {
      const c = resolveContact(String(p.row.seller), contacts);
      if (c) sellerIsContact.set(p.row, String(c.id));
    }
    const kind = p.table === 'conditions' && p.row ? conditionKind(p.row) : p.kind;
    const props = p.table === 'medications' && p.row ? { ...propsOf(p), ...doseProps(doses.get(p.row.id)), ...startProps(p.row) } : p.table === 'people' ? { ...propsOf(p), ...none } : propsOf(p);
    const r: RecordIn = { ref: p.ref, layer: 'record', kind, name: p.label, text: p.text, date: p.date, ended: endedOf(p), sensitive: p.sensitive, suggested: p.suggested, props, origin: `record:${p.ref}` as Origin };
    pointOf.set(r, p);
    out.push(r);
  }
  return out;
}
