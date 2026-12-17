/**
 * Points of the health graph (docs/architecture/graph-core.md §3): every row of a person's tables
 * is a point, addressed by a ref '<table>:<id>'. Logged readings (entries) are one series point
 * per kind ('series:<kind>@<person>'). Pure: works on a Snapshot (rows by table), so the same code runs on
 * the phone (snapshot.ts loads it from SQLite) and in the test set (scripts/graph-testset).
 */
import { isSensitiveName } from '@/lib/sensitive';
import type { PointKind } from '@/lib/skills';

export type Row = Record<string, any> & { id: string };
/** Rows by table. On the phone: one person's live rows. In tests: the fixture. */
export type Snapshot = Record<string, Row[]>;

export type Point = {
  ref: string;
  table: string;
  kind: PointKind;
  person: string | null; // null for approved points
  label: string; // one line, for answers and the map
  text: string; // what gets a vector: label plus the names it links to
  date: string | null; // ISO day
  sensitive: boolean;
  suggested: boolean; // not confirmed by the person yet
  row?: Row;
};

export const iso = (v: unknown): string | null => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return new Date(v).toISOString().slice(0, 10);
  const s = String(v);
  return /^\d{4}(-\d{2}){0,2}/.test(s) ? s.slice(0, 10) : null;
};
const money = (c: unknown) => (typeof c === 'number' ? `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}` : '');
const join = (...xs: unknown[]) =>
  xs
    .filter((x) => x != null && x !== '' && x !== false)
    .map(String)
    .join(', ');

/** Look up another row by table and id, to name what a row points at. */
export type Lookup = (table: string, id: unknown) => Row | undefined;
const nameOf = (look: Lookup, id: unknown) => look('care_contacts', id)?.name ?? '';

type Source = {
  kind: (r: Row) => PointKind | null;
  label: (r: Row, look: Lookup) => string;
  date?: (r: Row) => string | null;
  /** Extra words for the vector (beyond the label). */
  more?: (r: Row, look: Lookup) => string;
};

/** What an allergies row is, in words: "Allergy", "Side effect", "Intolerance", "Sensitivity". */
export const allergyWord = (type: unknown) => (type === 'side_effect' ? 'Side effect' : type === 'intolerance' ? 'Intolerance' : type === 'sensitivity' ? 'Sensitivity' : 'Allergy');

/** "08:00" → "8:00 AM". */
const clock = (t: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t).trim());
  if (!m) return '';
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
};
/** When a medicine is taken (a med_doses row), in words: "taken as needed", "taken at 8:00 AM and 9:00 PM". */
export function doseWords(d: Row | undefined): string {
  if (!d) return '';
  if (d.mode === 'as_needed') return 'taken as needed';
  let times: unknown = [];
  try {
    times = typeof d.times === 'string' ? JSON.parse(d.times) : d.times;
  } catch {}
  const ts = (Array.isArray(times) ? times : []).map((t) => clock(String(t))).filter(Boolean);
  return ts.length ? `taken at ${ts.length > 1 ? `${ts.slice(0, -1).join(', ')} and ${ts[ts.length - 1]}` : ts[0]}` : '';
}

/** "None" answers (record_none, answered_none) as facts the answers can cite. */
export const NONE_TEXT: Record<string, string> = {
  allergies: 'No known allergies',
  drug_allergies: 'No known drug allergies',
  food_allergies: 'No known food allergies',
  meds: 'Takes no medicines',
  conditions: 'No known health conditions',
  surgeries: 'No past surgeries',
  hospitalizations: 'No past hospital stays',
  family_history: 'No known family health history',
  supplements: 'Takes no vitamins or supplements',
  devices: 'No implanted or medical devices',
  vaccines: 'No vaccines on record',
};
export const noneText = (what: unknown) => NONE_TEXT[String(what)] ?? (what ? `None: ${String(what).replace(/_/g, ' ')}` : '');

/**
 * A family history row in words that say who has it first: "Family history: mother has heart disease". A small
 * model read "Family history: Heart disease (mother)" as the person's own record and answered "no".
 */
export function familyLabel(r: Row): string {
  const rel = String(r.relative ?? '').trim().toLowerCase();
  const label = String(r.label ?? '').trim();
  if (!rel) return `Family history: ${label}`;
  // The relative already written in the label ("Heart disease (mother)") is said once.
  const what = label.replace(new RegExp(`\\s*[(,-]?\\s*(in |of )?(my |their |his |her )?${rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\)?$`, 'i'), '').trim() || label;
  // "Heart disease" → "heart disease", but "COPD" stays.
  const lower = /^[A-Z][a-z]/.test(what) ? what.charAt(0).toLowerCase() + what.slice(1) : what;
  return `Family history: ${rel} has ${lower}`;
}

const CONTACT_KIND: Record<string, PointKind> = { doctor: 'doctor', pharmacy: 'pharmacy', lab: 'lab' };
const CONDITION_KIND: Record<string, PointKind> = { symptom: 'symptom' };

export const POINT_SOURCES: Record<string, Source> = {
  people: {
    kind: () => 'person',
    label: (r) => join(r.name || 'Person', r.birth_year ? `born ${r.birth_year}` : '', r.insurance && r.insurance !== 'unknown' ? `insurance: ${r.insurance === 'none' ? 'none (pays cash)' : r.insurance}` : '', r.zip ? `ZIP ${r.zip}` : ''),
  },
  conditions: {
    kind: (r) => CONDITION_KIND[r.category] ?? 'condition',
    label: (r) => (r.category === 'family_history' ? familyLabel(r) : r.label),
    date: (r) => iso(r.since),
    // An unconfirmed diagnosis (FHIR verificationStatus provisional / differential) reads as one everywhere.
    more: (r) =>
      join(
        String(r.clinical_status ?? '').toLowerCase() === 'suspected' ? 'possible, not confirmed' : '',
        r.category === 'symptom' ? 'symptom' : r.category === 'condition' ? 'health condition' : r.category,
        /^(resolved|remission|managed)$/i.test(String(r.clinical_status ?? '')) ? String(r.clinical_status).toLowerCase() : '',
        r.resolved_on ? `resolved ${r.resolved_on}` : '',
        r.onset_age != null && r.onset_age !== '' ? `started at age ${r.onset_age}` : '',
        r.note,
      ),
  },
  allergies: {
    kind: () => 'allergy',
    // A side effect or an intolerance is not an allergy, and never reads as one (graph-ontology-review §0).
    label: (r) => `${allergyWord(r.type)}: ${r.substance}${r.reaction ? ` (${r.reaction})` : ''}`,
    more: (r) => join(r.severity && r.severity !== 'unknown' ? `${r.severity} reaction` : '', r.category && r.category !== 'other' ? `${r.category} allergy` : '', r.verified === 'doctor' || r.verified === 'tested' ? `confirmed (${r.verified})` : '', r.note),
  },
  medications: {
    kind: (r) => (r.kind === 'supplement' || r.kind === 'herbal' ? 'supplement' : 'medicine'),
    label: (r) => join(r.display || r.raw_text, r.dose_text),
    date: (r) => iso(r.started_on),
    more: (r, look) =>
      join(
        r.kind === 'supplement' || r.kind === 'herbal' ? 'vitamin or supplement' : r.kind === 'otc' ? 'over-the-counter medicine' : 'prescription medicine',
        r.reason ? `for ${r.reason}` : '',
        r.prescriber_id ? `prescribed by ${nameOf(look, r.prescriber_id)}` : '',
        r.pharmacy_id ? `filled at ${nameOf(look, r.pharmacy_id)}` : '',
        r.taking === 'no' || r.taking === 'never_started' ? 'not taking it now' : r.taking === 'sometimes' || r.taking === 'as_needed' ? 'takes it as needed' : '',
        r.stopped_on ? `stopped ${r.stopped_on}` : '',
        r.stop_reason ? `stopped because: ${String(r.stop_reason).replace(/_/g, ' ')}` : '',
        // When it is taken (med_doses, keyed by the medicine's id in the snapshot).
        doseWords(look('med_doses', r.id)),
      ),
  },
  med_prices: {
    kind: () => 'price',
    label: (r, look) => join(`${look('medications', r.medication_id)?.display ?? 'Medicine'} at ${r.seller}`, money(r.price_cents), r.quantity_text),
    date: (r) => iso(r.checked_at),
    more: (r) => join(r.kind && r.kind !== 'other' ? String(r.kind).replace(/_/g, ' ') : '', 'price cost cash'),
  },
  prescriptions: {
    kind: () => 'prescription',
    label: (r, look) =>
      join(
        `Prescription for ${look('medications', r.medication_id)?.display ?? r.drug_text ?? 'a medicine'}`,
        r.rx_number ? `Rx ${r.rx_number}` : '',
        r.refills_left != null ? (r.refills_left ? `${r.refills_left} refills left` : 'no refills left') : '',
        r.next_fill_on ? `next fill ${r.next_fill_on}` : '',
      ),
    date: (r) => iso(r.written_on ?? r.last_filled_on),
    more: (r, look) => join(r.prescriber_id ? `written by ${nameOf(look, r.prescriber_id)}` : r.prescriber_text, r.pharmacy_id ? `at ${nameOf(look, r.pharmacy_id)}` : '', r.quantity ? `quantity ${r.quantity}` : '', r.days_supply ? `${r.days_supply}-day supply` : '', r.expires_on ? `expires ${r.expires_on}` : '', 'refill'),
  },
  care_contacts: {
    kind: (r) => CONTACT_KIND[r.kind] ?? 'clinic',
    label: (r) => join(r.name, r.notes, r.kind_detail),
    more: (r) => join(r.kind === 'chc' ? 'community health center, low cost' : r.kind, r.specialty, r.role && r.role !== 'other' ? String(r.role).replace(/_/g, ' ') : '', r.credential, r.practice, r.sliding_fee ? 'sliding fee by income' : '', r.is_primary ? 'main doctor' : '', r.active === 0 ? `former${r.ended_on ? ` since ${r.ended_on}` : ''}${r.end_reason ? ` (${r.end_reason})` : ''}` : ''),
  },
  contact_events: {
    kind: () => 'visit',
    label: (r, look) => join(`${r.kind === 'lab_draw' ? 'Lab draw' : r.kind === 'fill' ? 'Pharmacy fill' : r.kind === 'er' ? 'ER visit' : r.kind === 'call' ? 'Call' : 'Visit'}${r.contact_id ? ` with ${nameOf(look, r.contact_id)}` : ''}`, iso(r.at), r.cost_cents ? `cost ${money(r.cost_cents)}` : ''),
    date: (r) => iso(r.at),
    // Why, where and whether it happened: "for knee pain", "at Main St clinic", "cancelled".
    more: (r) => join(r.reason ? `for ${r.reason}` : '', r.location ? `at ${r.location}` : '', r.state && r.state !== 'done' ? String(r.state).replace(/_/g, ' ') : '', r.kind_detail, r.notes),
  },
  visit_summaries: {
    kind: () => 'visit_summary',
    // Teeth and eyes keep their own name in the graph ("Dental visit: cleaning, X-rays"), dental-eye.ts.
    label: (r) => join(`${/^(Dental visit|Eye exam)/.test(r.summary ?? '') ? String(r.summary).slice(0, 80) : 'Visit notes'}${r.doctor ? ` (${r.doctor})` : ''}`, iso(r.visited_on)),
    date: (r) => iso(r.visited_on),
    more: (r) => join(r.summary, r.found, r.med_changes, r.tests, r.follow_up, r.follow_up_on ? `follow up by ${r.follow_up_on}` : ''),
  },
  lab_reports: {
    kind: () => 'lab_report',
    label: (r) => join(`${r.lab_name ?? 'Lab'} report`, iso(r.collected_on)),
    date: (r) => iso(r.collected_on),
    more: (r) => join(r.ordering_doctor || r.ordering_provider_name ? `ordered by ${r.ordering_doctor || r.ordering_provider_name}` : '', r.lab_company && r.lab_company !== r.lab_name ? `tested by ${r.lab_company}` : '', r.fasting === 'yes' ? 'fasting' : '', r.comments, 'lab tests blood work'),
  },
  lab_results: {
    kind: () => 'lab_result',
    label: (r) => join(`${r.name || r.test_key}: ${r.value ?? r.value_text ?? ''}${r.unit ? ` ${r.unit}` : ''}`, r.ref_text ? `report's range ${r.ref_text}` : '', r.flag_text || (r.flag === 'H' ? 'high' : r.flag === 'L' ? 'low' : ''), iso(r.observed_on)),
    date: (r) => iso(r.observed_on),
    more: (r) => join('lab test result', r.panel, r.lab_note, r.supersedes_id ? 'corrected result' : '', r.loinc ? `LOINC ${r.loinc}` : ''),
  },
  vitals: {
    kind: () => 'vital',
    label: (r) => join(`${r.name}: ${r.value_text}${r.unit ? ` ${r.unit}` : ''}${r._rolled ? ` (${r._sum ? 'total' : 'average'} for the month)` : ''}`, r._rolled ? String(iso(r.measured_on) ?? '').slice(0, 7) : iso(r.measured_on)),
    date: (r) => iso(r.measured_on),
    // How it was taken, so an answer can say so ("resting, fingertip camera check", "camera estimate, not reliable").
    more: (r) => join(r.context, r.device ? `taken with ${r.device}` : ''),
  },
  vaccines: { kind: () => 'vaccine', label: (r) => join(`Vaccine: ${r.name}`, iso(r.given_on)), date: (r) => iso(r.given_on), more: (r) => join(r.dose_number ? `dose ${r.dose_number}${r.series_doses ? ` of ${r.series_doses}` : ''}` : '', r.next_due_on ? `next due ${r.next_due_on}` : '', r.place ? `given at ${r.place}` : '', 'shot') },
  procedures: { kind: () => 'procedure', label: (r) => join(r.name, iso(r.done_on), r.notes), date: (r) => iso(r.done_on), more: (r) => join(r.facility ? `done by ${r.facility}` : '', r.reason ? `for ${r.reason}` : '', r.kind && r.kind !== 'procedure' ? r.kind : '', r.end_on ? `until ${r.end_on}` : '', 'procedure screening') },
  coverages: {
    kind: () => 'coverage',
    label: (r) => join(`Coverage: ${r.payer ?? r.kind}`, r.plan_name, r.end_on ? `ends ${r.end_on}` : ''),
    date: (r) => iso(r.start_on),
    more: () => 'insurance',
  },
  bills: {
    kind: () => 'bill',
    label: (r, look) => join(`Bill from ${nameOf(look, r.from_contact_id) || r.from_text || 'a provider'}`, r.you_owe_cents != null ? `you owe ${money(r.you_owe_cents)}` : '', r.due_on ? `due ${r.due_on}` : '', r.state),
    date: (r) => iso(r.statement_on ?? r.service_on),
    more: (r) => join('medical bill money', r.service_on ? `service on ${r.service_on}` : '', r.billed_cents != null ? `billed ${money(r.billed_cents)}` : '', r.insurance_paid_cents != null ? `insurance paid ${money(r.insurance_paid_cents)}` : '', r.paid_cents ? `paid ${money(r.paid_cents)}` : ''),
  },
  care_orders: {
    kind: () => 'order',
    label: (r, look) =>
      join(`${r.kind === 'referral' ? 'Referral' : r.kind === 'lab' ? 'Lab order' : 'Order'}: ${r.what}`, r.to_contact_id ? `to ${nameOf(look, r.to_contact_id)}` : r.to_text, r.due_by ? `due by ${r.due_by}` : '', r.state),
    date: (r) => iso(r.ordered_on),
    more: (r, look) => join(r.reason ? `for ${r.reason}` : '', r.from_contact_id ? `ordered by ${nameOf(look, r.from_contact_id)}` : '', 'to do next step'),
  },
  documents: {
    kind: () => 'document',
    label: (r) => join(docName(r), iso(r.created_at)),
    date: (r) => iso(r.created_at),
    more: (r) => String(r.extracted_text ?? '').slice(0, 400),
  },
  facts: { kind: () => 'fact', label: (r) => r.text, more: (r) => r.kind },
  loose_facts: { kind: () => 'fact', label: (r) => r.text, date: (r) => iso(r.happened_on) },
  chat_summaries: { kind: () => 'chat_summary', label: (r) => `Chat, ${iso(r.period_end)}: ${r.summary}`, date: (r) => iso(r.period_end) },
  // "No known allergies" and other "none" answers: a fact, so answers can say it and offers stop asking.
  record_none: { kind: () => 'fact', label: (r) => noneText(r.what), date: (r) => iso(r.created_at), more: () => 'none known, the person said so' },
  answered_none: { kind: () => 'fact', label: (r) => noneText(r.what), date: (r) => iso(r.answered_at ?? r.created_at), more: () => 'none known, the person said so' },
};

/** Names of logged-reading kinds (db.ts logInfo), for series points. */
/** A document's name in words: its title ("VA Blue Button report"), or what kind it is ("Pasted text"). */
const DOC_KIND: Record<string, string> = {
  pasted_text: 'Pasted text',
  email: 'Email',
  visit_notes: 'Visit notes',
  voice_note: 'Voice note',
  chat: 'Chat',
  lab_report: 'Lab report',
  photo: 'Photo',
  prescription: 'Prescription',
  bill: 'Bill',
  insurance_card: 'Insurance card',
};
export function docName(r: Row): string {
  const title = String(r.title ?? '').trim();
  // A chat's title is its id; any title that looks like an id is not a name.
  const real = title && !/^[0-9a-f-]{16,}$/i.test(title) && r.subkind !== 'chat' ? title.replace(/,/g, ' ') : '';
  const kind = String(r.subkind || r.kind || 'document');
  return real || DOC_KIND[kind] || kind.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

export const SERIES_NAMES: Record<string, string> = {
  reading: 'Blood pressure and sugar readings',
  dose: 'Doses taken',
  mood: 'Mood check-ins',
  checkin: 'Evening check-ins',
  night: 'Overnight cough and snore checks',
  hearing: 'Hearing screens',
  vision: 'Vision checks',
  journal: 'Skin and healing photos',
  win: 'Wins and money saved',
  steps: 'Steps',
  symptoms: 'Daily symptom check-ins',
  refill: 'Medicine refills',
};

/**
 * Readings from a watch, cuff, scale or meter (Apple Health, Health Connect) come in every day, so like
 * entries they make one series point per (person, reading), not a point each: 'series:vital.<name>@<person>'.
 * A reading typed by the person, or from a hospital record, stays its own point.
 */
export const DEVICE_SOURCES = new Set(['healthkit', 'health_connect']);
/** `_one`: a row logged-readings.ts already chose to be a point of its own (a recent reading or a month's average). */
export const isDeviceVital = (r: Row) => !r._one && (DEVICE_SOURCES.has(String(r.external_source ?? '')) || DEVICE_SOURCES.has(String(r.source_detail ?? r.source ?? '')));
const slug = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'reading';
function vitalRows(rows: Row[]): Row[] {
  return rows
    .filter((r) => ACTIVE(r) && isDeviceVital(r) && r.measured_on)
    .map((r) => ({ id: r.id, person: r.person_id, kind: `vital.${slug(String(r.name))}`, name: r.name, day: iso(r.measured_on), value_text: r.value_text, unit: r.unit }));
}

/** One series point per (person, kind) of entries, with its last few values in the text. */
/** The dose log (doses.ts) is one list for every medicine: split it into one series per medicine, so it sits by that medicine (links.ts). */
function doseRows(rows: Row[]): Row[] {
  return rows.map((r) => {
    if (r.kind !== 'dose') return r;
    let med = '';
    try {
      med = String((typeof r.data === 'string' ? JSON.parse(r.data) : r.data)?.med ?? '').trim();
    } catch {}
    return med ? { ...r, kind: `dose.${slug(med)}`, med, name: `${med} doses` } : r;
  });
}

function seriesPoints(rows: Row[]): Point[] {
  const by = new Map<string, Row[]>();
  for (const r of rows) {
    const k = `${r.person}|${r.kind}`;
    by.set(k, [...(by.get(k) ?? []), r]);
  }
  return [...by.entries()].map(([k, rs]) => {
    const [person, kind] = k.split('|');
    rs.sort((a, b) => String(a.day).localeCompare(String(b.day)));
    const last = rs[rs.length - 1];
    const name = SERIES_NAMES[kind] ?? (kind.startsWith('vital.') ? `${last.name} from their watch, cuff, scale or meter` : kind.startsWith('dose.') ? `Doses taken: ${last.med}` : kind);
    const recent = rs
      .slice(-5)
      .map((r) => `${r.day}: ${showEntry(kind, r)}`)
      .join('; ');
    return { ref: `series:${kind}@${person}`, table: 'entries', kind: 'series', person, label: `${name}: ${rs.length} saved, last ${last.day}`, text: `${name}. ${recent}`, date: iso(last.day), sensitive: false, suggested: false, row: { id: kind, kind, rows: rs as any } };
  });
}

export function showEntry(kind: string, r: Row): string {
  let d: any = {};
  try {
    d = typeof r.data === 'string' ? JSON.parse(r.data) : (r.data ?? {});
  } catch {}
  if (kind === 'reading' && d.sys) return `${d.sys}/${d.dia ?? '?'}`;
  if (kind === 'reading' && d.mgdl) return `sugar ${d.mgdl}`;
  // Self-check lists kept as entries: say what was found, not just that one was saved.
  const heard = (xs: unknown) => (Array.isArray(xs) ? `${xs.filter((x) => x != null).length} of ${xs.length} pitches heard` : '?');
  if (kind === 'hearing' && (d.right || d.left)) return `right ear ${heard(d.right)}, left ear ${heard(d.left)}`;
  if (kind === 'vision' && (d.right || d.left)) return `grid marks right ${d.right?.length ?? 0}, left ${d.left?.length ?? 0}; smallest line read ${d.smallest ? `${d.smallest} pt` : 'none'}`;
  if (kind === 'mood' && d.mood) return `mood ${d.mood}/5, energy ${d.energy ?? '?'}/5`;
  if ((kind === 'dose' || kind.startsWith('dose.')) && d.med) return `${kind === 'dose' ? `${d.med} ` : ''}taken${d.how === 'photo' ? ' (photo of the pill)' : ''}`;
  if (kind === 'checkin' && (d.mood || d.summary))
    return [d.mood ? `mood ${d.mood}/5, energy ${d.energy || '?'}/5, pain ${d.pain || '?'}/5` : '', d.summary && !/^nothing/i.test(d.summary) ? d.summary : ''].filter(Boolean).join('; ');
  if (kind === 'symptoms' && Array.isArray(d.symptoms)) return d.symptoms.length ? `had ${d.symptoms.map((x: string) => (x === 'joint' ? 'joint pain' : x === 'mood' ? 'low mood' : x)).join(', ')}` : 'none of the listed symptoms';
  if (kind === 'journal' && d.uri) return d.note ? `photo: ${d.note}` : 'photo saved';
  if (kind === 'refill' && d.name) return `${d.name}: ${d.count} filled, ${d.perDay} a day${d.filled && d.perDay ? `, runs out about ${iso(d.filled + Math.floor(d.count / d.perDay) * 86_400_000)}` : ''}`;
  if (kind === 'night' && d.coughs != null) return `${d.coughs} coughs, ${Math.round((d.snoreSec ?? 0) / 60)} min snoring, ${d.pauses ?? 0} possible breathing pauses`;
  if (r.value_text != null) return `${r.value_text}${r.unit ? `${r.unit === '%' ? '' : ' '}${r.unit}` : ''}`;
  return r.value != null ? String(r.value) : '';
}

const ACTIVE = (r: Row) => !r.deleted_at && r.status !== 'rejected' && !r.merged_into;

export function makeLookup(snap: Snapshot): Lookup {
  const idx = new Map<string, Row>();
  for (const [t, rows] of Object.entries(snap)) for (const r of rows) idx.set(`${t}:${r.id}`, r);
  return (table, id) => (id == null ? undefined : idx.get(`${table}:${id}`));
}

/** Every point in a snapshot. */
export function buildPoints(snap: Snapshot): Point[] {
  const it = buildPointsSteps(snap);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** buildPoints in steps: yields every 500 rows, so a caller can give the thread back (a 30x export). */
export function* buildPointsSteps(snap: Snapshot): Generator<void, Point[]> {
  const look = makeLookup(snap);
  const out: Point[] = [];
  let n = 0;
  for (const [table, src] of Object.entries(POINT_SOURCES)) {
    for (const r of snap[table] ?? []) {
      if (++n % 500 === 0) yield;
      if (!ACTIVE(r)) continue;
      if (table === 'vitals' && isDeviceVital(r)) continue;
      const kind = src.kind(r);
      if (!kind) continue;
      const label = String(src.label(r, look) ?? '').trim();
      if (!label) continue;
      const more = src.more?.(r, look) ?? '';
      out.push({
        ref: `${table}:${r.id}`,
        table,
        kind,
        person: table === 'people' ? r.id : (r.person_id ?? null),
        label,
        text: more ? `${label}. ${more}` : label,
        date: src.date?.(r) ?? null,
        // Private by flag, or by name (an STD or HIV result read from a pasted report has no flag yet).
        sensitive: !!r.sensitive || (table !== 'documents' && table !== 'visit_summaries' && isSensitiveName(label)),
        suggested: r.status === 'suggested',
        row: r,
      });
    }
  }
  out.push(...seriesPoints([...doseRows((snap.entries ?? []).filter((r) => !r.deleted_at)), ...vitalRows(snap.vitals ?? [])]));
  return out;
}
