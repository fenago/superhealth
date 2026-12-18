/**
 * What to save for the items a person kept in "I found these. Save?" (paste, talk, a visit note, a
 * photo's words): pure, no database. you.ts saveFound runs the plan; scripts/graph-bench/read-docs.ts runs
 * the same plan on the made-up people's notes to measure what free text puts in the health graph.
 */
import { NAME_TITLES, personName, placeName, samePerson, samePlace } from '@/lib/pocket-graph/ground/names';
import { doctorLinks, classifyLooseFact, isLooseCategory, roleFromText } from '@/lib/care-parse';
import type { Found } from '@/lib/extract';
import { labKeyOrSlug, matchLabTest } from '@/lib/lab-name';
import { looksLikeMedicine } from '@/lib/med-name';
import { clinicalDate } from '@/lib/partial-date';
import { isGenericMed, niceMedName, rangeOf } from '@/lib/said-rules';
import { vaccineKind } from '@/lib/reader/care-items';
import { isSensitiveName } from '@/lib/sensitive';
import { newVisitDay, savedVisitDays } from '@/lib/visit-days';

export type PlanKind = 'meds' | 'conditions' | 'allergies' | 'labs' | 'contacts' | 'procedures' | 'vaccines' | 'vitals' | 'loose' | 'notes';
/** The rows already saved, as you.ts loadYou gives them (title and form values). */
export type PlanRow = { id?: string; title: string; values: Record<string, string | undefined> };
export type PlanCur = Partial<Record<PlanKind | 'visits' | 'events' | 'orders' | 'bills', PlanRow[]>>;
export type PlanOp =
  | { t: 'none'; none: NonNullable<Found['none']> }
  /** `ref` names the new row inside the plan (a later step of a later plan can point at it: run.ids maps it). */
  | { t: 'add'; ref: string; kind: PlanKind; values: Record<string, string>; extra: Record<string, unknown>; asNeeded?: string; prescriber?: string; pharmacy?: string }
  /** A medicine already saved that the text says was stopped (and why, when the note says: "side_effect: cough"). */
  | { t: 'stop'; id: string; on: string; reason?: string }
  /**
   * A saved row the text adds to: a contact's fuller name ("Dr. M Ruiz" → "Dr. Miguel Ruiz") or their practice,
   * a medicine's prescriber or pharmacy (by contact name). Only empty fields are filled; a name only grows.
   */
  | { t: 'update'; id: string; kind: PlanKind; values: Record<string, string>; prescriber?: string; pharmacy?: string }
  /** `found`: the note's assessment and plan lines, kept on the visit. */
  | { t: 'visit'; summary: string; visitedOn: string; doctor?: string; found?: string[] }
  /** A visit or lab draw booked for a later day (contact_events, state scheduled). */
  | { t: 'appointment'; ref: string; on: string; reason: string; with?: string; location?: string; phone?: string; kind: 'visit' | 'lab_draw' }
  /** Something asked for and not done yet (care_orders): a recheck, a return visit, a referral, a prior authorization. */
  | { t: 'order'; ref: string; kind: string; what: string; orderedOn?: string; dueBy?: string; state: string; from?: string }
  /** A saved order the text moves on ("denied" → "appealed"). */
  | { t: 'order_state'; id: string; state: string }
  /** A statement or an explanation of benefits (bills). */
  | { t: 'bill'; ref: string; kind: 'bill' | 'eob'; from: string; serviceOn?: string; dueOn?: string; state: string; oweCents?: number; billedCents?: number; planCents?: number }
  | { t: 'insurance'; name: string };

const CLINIC_WORDS = /\b(clinic|cl[ií]nica|klinik|center|centro|sant|health center|fqhc|chc)\b/i;
export function contactKindOf(name: string, role = ''): string {
  const s = `${name} ${role}`;
  if (/\b(pharmacy|farmacia|famasi|cvs|walgreens|rite aid)\b/i.test(s)) return 'pharmacy';
  if (/\b(lab|laboratory|laboratorio|quest|labcorp)\b/i.test(s)) return 'lab';
  if (/\b(hospital|lopital|medical center)\b/i.test(s)) return 'other';
  if (CLINIC_WORDS.test(s)) return 'clinic';
  return 'doctor';
}
export const loose = (s: unknown) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
/** The medicine word that names it ("Metformin 500 mg" and "metformin ER" → metformin). */
const medKeyOf = (s: unknown) => {
  const w = loose(s).split(' ');
  return /^(insulin|vitamin|potassium|calcium|sodium|magnesium|fish|folic|ferrous|iron)$/.test(w[0] ?? '') ? w.slice(0, 2).join(' ') : (w[0] ?? '');
};
/** A doctor's name as people write it: "PATEL, ANITA" → "Dr. Anita Patel" (pocket-graph ground/names.ts). */
const DOCTOR_TITLES = [...NAME_TITLES, 'doctor', 'doctora', 'dokt[eè]'];
export function doctorName(s: string): string {
  const n = personName(s, DOCTOR_TITLES);
  return n ? `Dr. ${n}` : '';
}
/** Enough to be a new doctor: two name words ("Anita Patel", "A PATEL"), or a title and a surname that is not a set of initials. */
export function personLike(raw: string): boolean {
  const words = personName(raw).split(' ').filter(Boolean);
  if (words.length >= 2) return true;
  const w = String(raw).replace(/\b(dr|md|do|np|pa|rn|dds)\b\.?/gi, ' ').trim();
  const titled = /\b(dr|doctor|md|do|np|pa)\b\.?/i.test(String(raw));
  return titled && words.length === 1 && words[0].length >= 3 && !/^[A-Z]{2,4}$/.test(w);
}
export { placeName, samePlace };
/** "Dr. Anita Patel", "PATEL, ANITA", "A PATEL", "Dr Patel": one doctor (pocket-graph ground/names.ts samePerson). */
export const sameDoctor = (a: unknown, b: unknown) => samePerson(a, b);
/** Words that only say which kind or how far along ("Type 2", "stage 3b", "with reduced ejection fraction"). */
const SPECIFIER = new Set(
  'type stage with without reduced preserved ejection fraction mild moderate severe chronic acute essential primary persistent paroxysmal controlled uncontrolled right left both eye eyes nonproliferative proliferative diabetic mellitus disease i ii iii iv'.split(' '),
);
const condWords = (s: unknown) => loose(s).split(' ').filter(Boolean);
/**
 * How a condition's name compares with a saved one: 'same', 'more' (it adds only specifiers: "Type 2 diabetes"
 * for a saved "Diabetes"), 'less' (the saved one is more specific), or null (another condition). "Gestational
 * hypertension" is not "hypertension": only specifier words count.
 */
export function conditionMatch(name: unknown, saved: unknown): 'same' | 'more' | 'less' | null {
  const a = condWords(name);
  const b = condWords(saved);
  if (!a.length || !b.length) return null;
  if (a.join(' ') === b.join(' ')) return 'same';
  const onlySpec = (extra: string[]) => extra.length > 0 && extra.every((w) => SPECIFIER.has(w) || /^\d+[a-z]?$/.test(w));
  const sa = new Set(a);
  const sb = new Set(b);
  if (b.every((w) => sa.has(w)) && onlySpec(a.filter((w) => !sb.has(w)))) return 'more';
  if (a.every((w) => sb.has(w)) && onlySpec(b.filter((w) => !sa.has(w)))) return 'less';
  return null;
}
const saysAsNeeded = (text: string | null | undefined) => /\b(as needed|prn|p\.r\.n|when needed|if needed|seg[uú]n (sea )?necesario|si (es )?necesario|lè w bezwen)\b/i.test(String(text ?? ''));

/**
 * The plan for the kept items. `cur` grows as the plan adds rows, so one paste never saves the same
 * thing twice. `source` and `ref` go on every row (where it came from).
 */
export function planFound(items: Found[], cur: PlanCur, opts: { source: string; ref: string; label: string; today: string; saidAt?: Date }): PlanOp[] {
  const saidAt = opts.saidAt ?? new Date(`${opts.today}T12:00:00`);
  const keep = items.filter((x) => x.on).map((f) => (f.date ? { ...f, date: clinicalDate(f.date, saidAt) ?? undefined } : f));
  const rows = (k: PlanKind) => (cur[k] ??= []);
  const known = (kind: PlanKind, title: string) => rows(kind).some((r) => loose(r.title) === loose(title) || loose(r.values.name) === loose(title));
  const base0 = { source: opts.source, source_ref: opts.ref.slice(0, 120) };
  const visitDays = savedVisitDays((cur.visits ?? []).map((v) => ({ values: { visited_on: v.values.visited_on } })));
  const ops: PlanOp[] = [];
  const add = (kind: PlanKind, title: string, values: Record<string, string>, extra: Record<string, unknown>, asNeeded?: string, prescriber?: string, pharmacy?: string) => {
    const ref = `plan:${opts.ref}:${ops.length}`;
    ops.push({ t: 'add', ref, kind, values, extra, ...(asNeeded ? { asNeeded } : {}), ...(prescriber ? { prescriber } : {}), ...(pharmacy ? { pharmacy } : {}) });
    // The plan's own copy also holds the columns later steps compare against (a reason, a stop day, a lab's test).
    const seen: Record<string, string> = {};
    for (const k of ['reason', 'started_on', 'stopped_on', 'stop_reason', 'relative', 'catalog_id', 'name', 'dose_number', 'place'] as const) if (extra[k] != null && extra[k] !== '') seen[k] = String(extra[k]);
    rows(kind).push({ id: ref, title, values: { ...seen, ...values } });
  };
  // A contact the text names: the saved one (its name made fuller when the text has more of it), or a new one.
  const contact = (raw: string, kind: 'doctor' | 'pharmacy' | 'lab' | 'clinic', base: Record<string, unknown>, more: { specialty?: string; phone?: string; notes?: string } = {}): string => {
    const name = kind === 'doctor' ? doctorName(raw) : placeName(raw);
    if (!name) return '';
    const had = rows('contacts').find((r) => (kind === 'doctor' ? sameDoctor(r.title, name) : samePlace(r.title, name)) && (r.values.kind ?? kind) === kind);
    if (had) {
      const values: Record<string, string> = {};
      if (kind === 'doctor' && loose(name).length > loose(had.title).length) values.name = name;
      if (more.notes && !had.values.notes) values.notes = more.notes.slice(0, 200);
      // Seen first on a prescription ("by Dr. Okafor"), then on her signed note ("Endocrinology"): fill what was empty.
      if (more.specialty && !had.values.specialty) {
        values.specialty = more.specialty.slice(0, 80);
        const role = roleFromText(more.specialty);
        if (role && !had.values.role) values.role = role;
      }
      if (more.phone && !had.values.phone) values.phone = more.phone;
      if (had.id && Object.keys(values).length) {
        ops.push({ t: 'update', id: had.id, kind: 'contacts', values });
        if (values.name) had.title = values.name;
        Object.assign(had.values, values);
      }
      return had.title;
    }
    // A new doctor needs a person's name: "VA" or "RUIZ" alone (a clinic's initials, a bare surname) can name a
    // doctor already saved, but never makes one. "Dr. Okafor" (a title and a surname) is enough.
    if (kind === 'doctor' && !personLike(raw)) return '';
    add(
      'contacts',
      name,
      { name, phone: more.phone ?? '', specialty: more.specialty ?? '' },
      { ...base, kind, role: roleFromText(more.specialty), ...(more.notes ? { notes: more.notes.slice(0, 200) } : {}), links: JSON.stringify(doctorLinks({ name, practice: '', address: '', npi: '', specialty: more.specialty ?? '' })) },
    );
    rows('contacts')[rows('contacts').length - 1].values.kind = kind;
    return name;
  };
  const saidDay = saidAt.toISOString().slice(0, 10) < opts.today ? saidAt.toISOString().slice(0, 10) : opts.today;

  for (let f of keep) {
    const base = { ...base0, ...(f.quote ? { quote: f.quote, extractor: 'edited-by-person' } : { quote: f.said || f.name }) };
    switch (f.type) {
      case 'none':
        if (f.none) ops.push({ t: 'none', none: f.none });
        break;
      case 'condition': {
        // The same condition said the same, more or less fully: one row, named the fuller way, with the details it
        // was missing ("since 2021" said in a later note, "Date of Onset: Mar 2021" in an export).
        const had = rows('conditions').find((r) => loose(r.title) === loose(f.name) || loose(r.values.label) === loose(f.name)) ?? rows('conditions').find((r) => conditionMatch(f.name, r.title));
        if (had) {
          const values: Record<string, string> = {};
          if (conditionMatch(f.name, had.title) === 'more') values.label = f.name;
          const since = had.values.since ?? '';
          // The earliest start wins; a month of the same year makes a year more exact ("2021" → "2021-03").
          if (f.date && (!since || f.date.slice(0, 4) < since.slice(0, 4) || (f.date.slice(0, 4) === since.slice(0, 4) && f.date.length > since.length && f.date < `${since}~`))) values.since = f.date;
          if (had.id && Object.keys(values).length) {
            ops.push({ t: 'update', id: had.id, kind: 'conditions', values });
            if (values.label) had.title = values.label;
            Object.assign(had.values, values);
          }
          break;
        }
        add('conditions', f.name, { label: f.name, since: f.date ?? '' }, { ...base, category: 'condition', ...(f.resolved ? { clinical_status: 'resolved' } : {}) });
        break;
      }
      case 'family': {
        const label = f.relation ? `${f.name} (${f.relation})` : f.name;
        if (known('conditions', label)) break;
        const age = Number(f.value);
        add('conditions', label, { label }, { ...base, category: 'family_history', ...(f.relation ? { relative: f.relation } : {}), ...(age >= 1 && age <= 120 ? { onset_age: age } : {}) });
        break;
      }
      case 'medication': {
        if (isGenericMed(f.name) || !looksLikeMedicine(f.name)) break;
        f = { ...f, name: niceMedName(f.name) };
        const name = [f.name, f.detail].filter(Boolean).join(' ');
        const stopped = f.status === 'stopped';
        // Already saved: a stop said now ends it (on the day said, else the day of the text); nothing else changes.
        const had = rows('meds').find((r) => loose(r.title) === loose(name) || loose(r.title) === loose(f.name) || medKeyOf(r.title) === medKeyOf(f.name));
        if (had) {
          if (stopped && had.id && !had.values.stopped_on) {
            ops.push({ t: 'stop', id: had.id, on: f.date ?? saidDay, ...(f.why ? { reason: f.why.slice(0, 120) } : {}) });
            had.values.stopped_on = f.date ?? saidDay;
            if (f.why) had.values.stop_reason = f.why;
          } else if (stopped && had.id && f.why && !had.values.stop_reason && (!f.date || f.date === had.values.stopped_on)) {
            // Its stop was saved before without a reason; this note gives it.
            ops.push({ t: 'update', id: had.id, kind: 'meds', values: { stop_reason: f.why.slice(0, 120) } });
            had.values.stop_reason = f.why;
          }
          // What it is for and when it began, when the saved row has none (a pharmacy receipt never says why).
          if (!stopped && had.id && !had.values.stopped_on) {
            const fill: Record<string, string> = {};
            if (f.for && !had.values.reason) fill.reason = f.for.slice(0, 80);
            // A start day only for the same strength: "increase metformin to 1000 mg" does not date the 500 mg row.
            const n1 = /(\d+(?:\.\d+)?)\s*(?:mg|mcg|units?|meq|g)\b/i.exec(`${had.title} ${had.values.dose_text ?? ''}`)?.[1];
            const n2 = /(\d+(?:\.\d+)?)\s*(?:mg|mcg|units?|meq|g)\b/i.exec(`${f.name} ${f.detail ?? ''}`)?.[1];
            if (f.date && !had.values.started_on && (!n1 || !n2 || Number(n1) === Number(n2))) fill.started_on = f.date;
            if (Object.keys(fill).length) {
              ops.push({ t: 'update', id: had.id, kind: 'meds', values: fill });
              Object.assign(had.values, fill);
            }
          }
          // A bottle or a note that names who prescribed it or where it is filled: linked if the row has none yet.
          const prescriber = f.by && !had.values.prescriber ? contact(f.by, 'doctor', base) : '';
          const pharmacy = f.at && !had.values.pharmacy ? contact(f.at, 'pharmacy', base) : '';
          if (had.id && (prescriber || pharmacy)) {
            ops.push({ t: 'update', id: had.id, kind: 'meds', values: {}, ...(prescriber ? { prescriber } : {}), ...(pharmacy ? { pharmacy } : {}) });
            if (prescriber) had.values.prescriber = prescriber;
            if (pharmacy) had.values.pharmacy = pharmacy;
          }
          break;
        }
        add(
          'meds',
          name,
          { raw_text: name, dose_text: f.how ?? '' },
          { ...base, ...(f.date && !stopped ? { started_on: f.date } : {}), ...(stopped ? { stopped_on: f.date ?? saidDay, taking: 'no', ...(f.why ? { stop_reason: f.why.slice(0, 120) } : {}) } : {}), ...(f.for ? { reason: f.for.slice(0, 80) } : {}) },
          !stopped && saysAsNeeded(f.how) ? name : undefined,
          f.by ? contact(f.by, 'doctor', base) || undefined : undefined,
          f.at ? contact(f.at, 'pharmacy', base) || undefined : undefined,
        );
        Object.assign(rows('meds')[rows('meds').length - 1].values, { ...(f.by ? { prescriber: f.by } : {}), ...(f.at ? { pharmacy: f.at } : {}) });
        break;
      }
      case 'allergy':
        if (known('allergies', f.name)) break;
        add('allergies', f.name, { substance: f.name, reaction: f.detail ?? '' }, base);
        break;
      case 'visit': {
        const day = newVisitDay(f.date, visitDays, opts.today);
        if (!day) break;
        ops.push({ t: 'visit', summary: [f.name || 'Doctor visit', f.notes].filter(Boolean).join('. ').slice(0, 1000), visitedOn: day, doctor: f.detail || undefined, ...(f.notes ? { found: [f.notes] } : {}) });
        (cur.visits ??= []).push({ title: f.name, values: { visited_on: day } });
        break;
      }
      case 'procedure':
        if (known('procedures', f.name)) break;
        add('procedures', f.name, { name: f.name, done_on: f.date ?? '' }, base);
        break;
      case 'vaccine': {
        // The same shot on the same day, however it is named ("INFLUENZA (FLU) VACCINE", "flu shot").
        const kind = vaccineKind(f.name);
        if (rows('vaccines').some((r) => (loose(r.title) === loose(f.name) || vaccineKind(r.title) === kind) && (r.values.given_on ?? '') === (f.date ?? ''))) break;
        const dose = /\bdose (\d)\b/.exec(f.detail ?? '')?.[1];
        add('vaccines', f.name, { name: f.name, given_on: f.date ?? '' }, { ...base, ...(dose ? { dose_number: Number(dose) } : {}), ...(f.at ? { place: f.at.slice(0, 120) } : {}) });
        break;
      }
      case 'appointment': {
        // Only a day still ahead is booked; a past one is a visit (saved from its own note) or was missed.
        if (!f.date || f.date < opts.today) break;
        if ((cur.events ??= []).some((r) => r.values.on === f.date && (loose(r.title) === loose(f.name) || !r.title))) break;
        const ref = `plan:${opts.ref}:${ops.length}`;
        const lab = /\b(lab|labs|blood (?:work|draw|test)|fasting|draw)\b/i.test(`${f.name} ${f.detail ?? ''}`);
        ops.push({ t: 'appointment', ref, on: f.date, reason: f.name, kind: lab ? 'lab_draw' : 'visit', ...(f.detail ? { with: f.detail } : {}), ...(f.at ? { location: f.at } : {}), ...(f.phone ? { phone: f.phone } : {}) });
        cur.events.push({ id: ref, title: f.name, values: { on: f.date } });
        break;
      }
      case 'order': {
        const kind = f.detail ?? 'follow_up';
        const what = f.name.slice(0, 200);
        const list = (cur.orders ??= []);
        // A prior authorization for the same thing, said again later: its state moves on (denied → appealed).
        if (kind === 'prior_auth') {
          const thing = loose(what.replace(/^prior authorization:\s*/i, ''));
          // The same thing said in full or by its initials ("continuous glucose monitor" and "CGM").
          const initials = (x: string) => x.split(/\s+/).filter(Boolean).map((w) => w[0]).join('');
          const same = (a: string, b: string) => a === b || a.includes(b) || b.includes(a) || (b.length >= 2 && !b.includes(' ') && initials(a) === b) || (a.length >= 2 && !a.includes(' ') && initials(b) === a);
          const had = list.find((r) => r.values.kind === 'prior_auth' && same(loose(r.values.thing), thing));
          if (had) {
            if (had.id && f.state && f.state !== had.values.state) {
              ops.push({ t: 'order_state', id: had.id, state: f.state });
              had.values.state = f.state;
            }
            break;
          }
        }
        // The same order from the same day (a note read twice, a plan line said twice).
        if (list.some((r) => r.values.kind === kind && loose(r.title) === loose(what) && (r.values.ordered_on ?? '') === (f.date ?? ''))) break;
        const ref = `plan:${opts.ref}:${ops.length}`;
        ops.push({ t: 'order', ref, kind, what, state: f.state ?? 'open', ...(f.date ? { orderedOn: f.date } : {}), ...(f.due ? { dueBy: f.due } : {}), ...(f.by ? { from: f.by } : {}) });
        list.push({ id: ref, title: what, values: { kind, ordered_on: f.date ?? '', state: f.state ?? 'open', thing: what.replace(/^prior authorization:\s*/i, '') } });
        break;
      }
      case 'bill': {
        const list = (cur.bills ??= []);
        const owe = f.money?.owe;
        if (list.some((r) => samePlace(r.title, f.name) && (r.values.service_on ?? '') === (f.date ?? '') && r.values.kind === (f.detail ?? 'bill') && r.values.owe === String(owe ?? ''))) break;
        const ref = `plan:${opts.ref}:${ops.length}`;
        ops.push({
          t: 'bill',
          ref,
          kind: f.detail === 'eob' ? 'eob' : 'bill',
          from: f.name,
          state: f.state ?? 'owed',
          ...(f.date ? { serviceOn: f.date } : {}),
          ...(f.due ? { dueOn: f.due } : {}),
          ...(owe !== undefined ? { oweCents: owe } : {}),
          ...(f.money?.billed !== undefined ? { billedCents: f.money.billed } : {}),
          ...(f.money?.plan !== undefined ? { planCents: f.money.plan } : {}),
        });
        list.push({ id: ref, title: f.name, values: { service_on: f.date ?? '', kind: f.detail ?? 'bill', owe: String(owe ?? '') } });
        break;
      }
      case 'vital':
        add('vitals', f.name, { name: f.name, value_text: f.value ?? '', unit: f.detail ?? '', measured_on: f.date ?? '' }, base);
        break;
      case 'provider': {
        // A person's name with a title ("Dr. Samuel Hale", "Anita Patel, MD") is a doctor, whatever their practice is called.
        const k = /^(dr|dra)\.?\s|,?\s(md|do|np|pa-c)\b/i.test(f.name) ? 'doctor' : f.detail === 'pharmacy' || f.detail === 'lab' ? f.detail : contactKindOf(f.name, f.detail);
        if (k === 'doctor' || k === 'pharmacy' || k === 'lab' || k === 'clinic') {
          // "Cardiology, Bayview Heart Clinic": the practice is where they work (the graph's "works at").
          // Their practice ("Bayview Heart Clinic") goes in their notes: the graph reads it as where they work.
          contact(f.name, k, base, { specialty: f.detail && k === 'doctor' ? f.detail : '', phone: f.phone, notes: k === 'doctor' ? f.org : undefined });
          break;
        }
        if (known('contacts', f.name)) break;
        add(
          'contacts',
          f.name,
          { name: f.name, phone: f.phone ?? '', specialty: f.detail ?? '' },
          { ...base, kind: k, role: roleFromText(f.detail), links: JSON.stringify(doctorLinks({ name: f.name, practice: '', address: '', npi: '', specialty: f.detail ?? '' })) },
        );
        break;
      }
      case 'lab': {
        if (!f.value) break;
        const test = labKeyOrSlug(f.name);
        const cat = matchLabTest(f.name)?.id ?? null;
        const sameTest = (r: PlanRow) => r.values.test_key === test || (!!cat && r.values.catalog_id === cat) || (!!r.values.name && labKeyOrSlug(r.values.name) === test);
        const sameValue = (r: PlanRow) => {
          const a = String(r.values.value_text ?? '').trim();
          const b = f.value!.trim();
          return a === b || (a !== '' && !Number.isNaN(Number(a)) && Number(a) === Number(b)) || a.toLowerCase() === b.toLowerCase();
        };
        if (rows('labs').some((r) => sameTest(r) && sameValue(r) && (r.values.observed_on ?? '') === (f.date ?? ''))) break;
        // A result repeated in a later note or message ("Your A1c is 6.8"), with no date of its own or only the note's:
        // the result already saved (same test, same value, taken up to 60 days before), not another one.
        if (!f.date || f.dated === 'note') {
          const when = f.date ?? saidDay;
          const near = (d: string) => {
            const gap = (Date.parse(`${when.slice(0, 10)}T00:00:00Z`) - Date.parse(`${d.slice(0, 10)}T00:00:00Z`)) / 86_400_000;
            return gap >= 0 && gap <= 60;
          };
          if (rows('labs').some((r) => sameTest(r) && sameValue(r) && (!r.values.observed_on || near(r.values.observed_on)))) break;
        }
        add(
          'labs',
          f.name,
          { test_key: test, value_text: f.value, unit: f.detail ?? '', observed_on: f.date ?? '' },
          {
            ...base,
            source_detail: 'said',
            name: f.name.slice(0, 120),
            catalog_id: f.testId || (matchLabTest(f.name)?.id ?? null),
            ...(f.flag ? { flag: f.flag.slice(0, 12) } : {}),
            ...(f.range ? { ref_text: f.range.slice(0, 40), ...rangeOf(f.range) } : {}),
            sensitive: matchLabTest(f.name)?.sensitive || isSensitiveName(f.name) ? 1 : 0,
          },
        );
        break;
      }
      case 'contact': {
        if (rows('contacts').some((r) => loose(r.values.name) === loose(f.name) && loose(r.values.organization) === loose(f.org))) break;
        const s2 = `${f.org ?? ''} ${f.detail ?? ''}`;
        add(
          'contacts',
          f.name,
          { name: f.name, phone: f.phone ?? '', email: f.email ?? '', specialty: f.detail ?? '', notes: opts.label },
          {
            ...base,
            kind: /pharmac|cvs|walgreens/i.test(s2) ? 'pharmacy' : /\blab|quest|labcorp/i.test(s2) ? 'lab' : /clinic|cl[ií]nica/i.test(s2) ? 'clinic' : 'other',
            role: 'staff',
            organization: f.org ?? null,
            department: f.dept ?? null,
            phone_ext: f.ext ?? null,
            related_ref: opts.ref.startsWith('doc:') ? opts.ref : null,
          },
        );
        break;
      }
      case 'insurance':
        ops.push({ t: 'insurance', name: f.name });
        break;
      case 'fact':
        if (known('loose', f.name)) break;
        add(
          'loose',
          f.name,
          // Undated: the day of the text, when it is known (a saved document's own day), never today by default.
          { text: f.name, happened_on: f.date ?? (opts.saidAt ? saidDay : '') },
          { ...base, source_label: opts.label.slice(0, 120), category: isLooseCategory(f.detail) ? f.detail : classifyLooseFact(f.name) },
        );
        break;
    }
  }
  return ops;
}

/**
 * A pill-bottle label (Magic Snap, snap-parse.ts Bottle) as found items: the medicine with its strength,
 * directions, prescriber and pharmacy, and the two of them as contacts, so the graph gets "prescribed by" and
 * "filled at" from a photo.
 */
export function bottleFound(b: { drug: string; strength?: string; directions?: string; prescriber?: string; pharmacy?: string; filled?: string }): Found[] {
  const by = b.prescriber ? doctorName(b.prescriber) : '';
  const at = b.pharmacy ? placeName(b.pharmacy) : '';
  const phone = /\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/.exec(b.pharmacy ?? '')?.[0];
  return [
    ...(by ? [{ key: 'by', type: 'provider' as const, name: by, on: true }] : []),
    ...(at ? [{ key: 'at', type: 'provider' as const, name: at, detail: 'pharmacy', ...(phone ? { phone } : {}), on: true }] : []),
    { key: 'med', type: 'medication', name: b.drug, detail: b.strength, how: b.directions, ...(by ? { by } : {}), ...(at ? { at } : {}), on: true },
  ];
}

/** A lab report's lab and ordering doctor as found items (lab-store.ts saves them as contacts with the report). */
export function labContacts(lab: string, doctor: string): Found[] {
  const out: Found[] = [];
  const d = doctor.trim() ? doctorName(doctor) : '';
  // A last name alone ("RUIZ") is too little to add a doctor; a first name or initial with it is enough.
  if (d && d.replace(/^Dr\. /, '').split(' ').length >= 2) out.push({ key: 'doc', type: 'provider', name: d, on: true });
  if (lab.trim()) out.push({ key: 'lab', type: 'provider', name: placeName(lab), detail: 'lab', on: true });
  return out;
}
