/**
 * Links of the health graph (docs/architecture/graph-core.md §4-5; moved here from graph/links.ts by
 * graph-db-v3.md WP3):
 * - FK_LINKS: the database's own foreign keys, read live and named with a plain verb.
 * - text links: names held as text ("Dr. Patel") resolved to the right care_contacts row.
 * - rule links: a medicine's reason to a condition, a lab result to the earlier one of the same test,
 *   and every person point to its approved page ("about").
 * - stored links: the graph_links table (person- and builder-made).
 * - approved links: src/data/approved-links.ts, between approved points.
 * Pure: works on a Snapshot.
 */
import { APPROVED_LINKS, DRUG_GROUPS, SUPPLEMENTS, TOPICS, type ApprovedThing } from '@/data/approved-links';
import { LAB_TESTS, matchTest, testById } from '@/data/lab-catalog';
import { LIBRARY, type LibraryItem } from '@/lib/library';
import { makeLookup, type Point, type Row, type Snapshot } from '@/lib/graph/points';
import { kindOf, linkFits, linkUntil, sameAsEdges } from '@/lib/graph/integrity';
import { canon, norm, sameAs, toks } from '@/lib/kb/vocab';
import { facilityOf } from './facility';
import { areaOf } from '@/lib/dental-eye';

/** The approved topic a dental visit or eye exam is about. */
const CARE_TOPIC = { dental: 'topic:teeth', eye: 'topic:eyes' } as const;

/** Refs of the approved layer (graph-core.md §5). */
export const APPROVED_REF = /^(lab|panel|topic|supp|drug|price|place):/;
/** An approved panel page's ref: `panel:<the panel's name, normalized>` (the same key as a person's own panel). */
export const panelRef = (name: string) => `panel:${norm(name)}`;
/** Every panel the lab catalog names, with its tests. */
const PANELS = (() => {
  const m = new Map<string, { name: string; tests: string[] }>();
  for (const t of LAB_TESTS)
    for (const p of t.panels ?? []) {
      const ref = panelRef(p);
      const x = m.get(ref);
      if (x) x.tests.push(t.id);
      else m.set(ref, { name: p, tests: [t.id] });
    }
  return m;
})();

export type Edge = {
  a: string;
  rel: string;
  b: string;
  by: 'db' | 'rule' | 'approved' | 'person' | 'builder' | 'migrated';
  suggested?: boolean;
  note?: string;
  source?: string;
  /** The day the link stopped being true (a stopped medicine, a doctor they no longer see), or 'ended'. */
  until?: string;
  /** Who made it, finer than `by`: `rule:<name>` for a rule (graph-db-v3 §5 origins). */
  rule?: string;
};

/** Links that say what something is for (a reason): never confirmed to a suspected condition. */
const REASON_RELS = new Set(['for', 'test for', 'referral for', 'visit for']);

/** The closed list of links people and the builder may store (graph_links.rel). */
export const STORED_RELS = ['for', 'mentions', 'same as', 'follow up for'] as const;
/** Health-meaning links: approved content only, never the AI. */
export const APPROVED_RELS = ['monitors', 'can affect test', 'interacts with', 'matters for'] as const;

export const FK_LINKS: { table: string; col: string; rel: string; to: string }[] = [
  { table: 'medications', col: 'prescriber_id', rel: 'prescribed by', to: 'care_contacts' },
  { table: 'medications', col: 'pharmacy_id', rel: 'filled at', to: 'care_contacts' },
  { table: 'med_prices', col: 'medication_id', rel: 'price of', to: 'medications' },
  { table: 'prescriptions', col: 'medication_id', rel: 'prescription for', to: 'medications' },
  { table: 'prescriptions', col: 'prescriber_id', rel: 'written by', to: 'care_contacts' },
  { table: 'prescriptions', col: 'pharmacy_id', rel: 'filled at', to: 'care_contacts' },
  { table: 'prescriptions', col: 'document_id', rel: 'came from', to: 'documents' },
  { table: 'contact_events', col: 'contact_id', rel: 'with', to: 'care_contacts' },
  { table: 'contact_events', col: 'document_id', rel: 'came from', to: 'documents' },
  { table: 'visit_summaries', col: 'event_id', rel: 'summary of', to: 'contact_events' },
  { table: 'lab_results', col: 'lab_id', rel: 'tested at', to: 'care_contacts' },
  { table: 'lab_results', col: 'report_id', rel: 'in report', to: 'lab_reports' },
  { table: 'care_orders', col: 'from_contact_id', rel: 'ordered by', to: 'care_contacts' },
  { table: 'care_orders', col: 'to_contact_id', rel: 'sent to', to: 'care_contacts' },
  { table: 'care_orders', col: 'visit_summary_id', rel: 'from visit', to: 'visit_summaries' },
  { table: 'care_orders', col: 'document_id', rel: 'came from', to: 'documents' },
  { table: 'bills', col: 'from_contact_id', rel: 'billed by', to: 'care_contacts' },
  { table: 'bills', col: 'event_id', rel: 'for visit', to: 'contact_events' },
  { table: 'bills', col: 'coverage_id', rel: 'under coverage', to: 'coverages' },
  { table: 'bills', col: 'document_id', rel: 'came from', to: 'documents' },
  { table: 'coverages', col: 'card_front_doc_id', rel: 'card photo', to: 'documents' },
  { table: 'coverages', col: 'card_back_doc_id', rel: 'card photo', to: 'documents' },
  // The explanation of benefits a bill was checked against (a saved document).
  { table: 'bills', col: 'eob_id', rel: 'came from', to: 'documents' },
  // A visit or a lab draw that does what an order asked (a referral kept, a test drawn).
  { table: 'contact_events', col: 'order_id', rel: 'fulfils', to: 'care_orders' },
  // A corrected lab result and the one it replaces (that one stays, out of trends).
  { table: 'lab_results', col: 'supersedes_id', rel: 'corrects', to: 'lab_results' },
  // Who did a procedure, where a shot was given.
  { table: 'procedures', col: 'doctor_id', rel: 'done by', to: 'care_contacts' },
  { table: 'vaccines', col: 'place_id', rel: 'given at', to: 'care_contacts' },
  // A family member's condition, when that relative is in the app too.
  { table: 'conditions', col: 'relative_person_id', rel: 'family member', to: 'people' },
];

/** Names held as text, resolved to a care contact (until the builder fills the id). */
const TEXT_LINKS: { table: string; col: string; rel: string; idCol?: string; kinds?: string[] }[] = [
  { table: 'visit_summaries', col: 'doctor', rel: 'with' },
  { table: 'lab_reports', col: 'ordering_doctor', rel: 'ordered by' },
  { table: 'lab_reports', col: 'lab_name', rel: 'tested at' },
  // The doctor's name as the report's own header prints it (when ordering_doctor is empty).
  { table: 'lab_reports', col: 'ordering_provider_name', rel: 'ordered by', idCol: 'ordering_doctor' },
  // A referral sent to someone named only in words ("Dr. Patel, cardiology").
  { table: 'care_orders', col: 'to_text', rel: 'sent to', idCol: 'to_contact_id' },
  { table: 'prescriptions', col: 'prescriber_text', rel: 'written by', idCol: 'prescriber_id' },
  { table: 'bills', col: 'from_text', rel: 'billed by', idCol: 'from_contact_id' },
  // Who did the work (a dentist's filling, an eye doctor's laser, the ER's care): a doctor, clinic or hospital.
  { table: 'procedures', col: 'facility', rel: 'done by', idCol: 'doctor_id', kinds: ['doctor', 'clinic', 'hospital'] },
  // Where a shot was given, as written ("CVS on Main St"): a pharmacy or clinic only.
  { table: 'vaccines', col: 'place', rel: 'given at', idCol: 'place_id', kinds: ['pharmacy', 'clinic'] },
];

/**
 * Readings that keep track of a condition: a reading's name (or a check-in list's kind) and the words of the
 * person's own condition or symptom it watches. A "tracks" link, never a reason or a diagnosis.
 */
const TRACKS: { reading: RegExp; condition: RegExp }[] = [
  { reading: /blood pressure|systolic|diastolic|\bbp\b|^reading$/i, condition: /hypertension|high blood pressure|\bhtn\b|blood pressure/i },
  { reading: /glucose|blood sugar|\bsugar\b|^reading$/i, condition: /diabet|prediabet|blood sugar|hyperglyc|insulin resistance/i },
  { reading: /\bweight\b|\bbmi\b|body mass/i, condition: /obes|overweight|weight gain|weight loss/i },
  { reading: /heart rate|\bpulse\b|heart rhythm|\bhrv\b/i, condition: /atrial fib|\bafib\b|a-fib|arrhythm|tachycard|bradycard|palpitation/i },
  { reading: /oxygen|spo2|o2 sat|respiratory rate|breathing rate|peak flow|^night$/i, condition: /\bcopd\b|asthma|sleep apnea|emphysema|shortness of breath/i },
  { reading: /^night$/i, condition: /\bcough|snor/i },
  { reading: /eye pressure|\biop\b/i, condition: /glaucoma|ocular hypertension/i },
  { reading: /^vision$|visual acuity/i, condition: /macular|cataract|retinopathy|vision loss|low vision/i },
  { reading: /^hearing$/i, condition: /hearing loss|tinnitus|hard of hearing/i },
  { reading: /^(mood|checkin)$/i, condition: /depress|anxiety|bipolar|low mood/i },
  { reading: /temperature/i, condition: /\bfever/i },
  { reading: /\bsleep\b/i, condition: /insomnia|sleep apnea|trouble sleeping/i },
];
/** What a symptom check-in names, in the words a symptom row uses. */
const SYMPTOM_WORDS: Record<string, string> = { joint: 'joint pain', mood: 'low mood' };

const NAME_NOISE = new Set(['dr', 'doctor', 'md', 'do', 'np', 'pa', 'the', 'of', 'and', 'inc', 'llc', 'pharmacy', 'clinic', 'center', 'lab', 'labs', 'medical']);
export const nameWords = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !NAME_NOISE.has(w));

/** A care contact with its name's distinctive words worked out once. */
type NamedContact = { row: Row; cw: Set<string> };
const named = (contacts: Row[]): NamedContact[] => contacts.map((row) => ({ row, cw: new Set(nameWords(row.name)) }));

/** The care contact whose name best matches a name written as text, or null. */
export function resolveContact(name: string, contacts: Row[]): Row | null {
  return bestContact(name, named(contacts));
}
function bestContact(name: string, contacts: NamedContact[]): Row | null {
  const ws = nameWords(name);
  if (!ws.length) return null;
  let best: Row | null = null;
  let bestScore = 0;
  for (const { row: c, cw } of contacts) {
    const hit = ws.filter((w) => cw.has(w)).length;
    // Every distinctive word of the shorter name must match ("Dr. Patel" ⊂ "Dr. Anita Patel").
    const score = hit / Math.min(ws.length, cw.size || 1);
    if (hit && score >= 1 && hit > bestScore) {
      best = c;
      bestScore = hit;
    }
  }
  return best;
}

/** A day plus n days, as YYYY-MM-DD. */
const addDaysIso = (day: string, n: number) => {
  const t = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(t) ? new Date(t + n * 86_400_000).toISOString().slice(0, 10) : day;
};

const words = (s: string) => ` ${String(s ?? '').toLowerCase().replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ')} `;

/** A library item's ref: prices are 'price:', programs and finders are 'place:'. */
export const libraryRef = (it: LibraryItem) => `${it.kind === 'free_program' || it.kind === 'clinic_finder' ? 'place' : 'price'}:${it.id}`;

/** Approved points (graph-core.md §5): the lab catalog, topics, supplements, drug groups. */
export function approvedPoints(): Point[] {
  const mk = (ref: string, label: string, text: string, sensitive = false): Point => ({ ref, table: 'approved', kind: 'approved', person: null, label, text, date: null, sensitive, suggested: false });
  return [
    ...LAB_TESTS.map((t) => mk(`lab:${t.id}`, `${t.name} (lab test)`, `${t.name}. Also called ${t.aliases.slice(0, 4).join(', ')}. ${t.whatIs} Usual range ${t.range.text}.`, !!t.sensitive)),
    ...[...PANELS].map(([ref, p]) => mk(ref, `${p.name} (lab panel)`, `${p.name}, a group of lab tests: ${p.tests.length} tests.`)),
    ...TOPICS.map((t) => mk(`topic:${t.id}`, t.name, `${t.name}. ${t.words.join(', ')}`)),
    ...SUPPLEMENTS.map((t) => mk(`supp:${t.id}`, `${t.name} (supplement)`, `${t.name}, a vitamin or supplement. ${t.words.join(', ')}`)),
    ...DRUG_GROUPS.map((t) => mk(`drug:${t.id}`, t.name, `${t.name}. ${t.words.join(', ')}`)),
    ...LIBRARY.map((it) => mk(libraryRef(it), it.name, `${it.name}. ${it.what} Checked ${it.checked}. ${it.url}`, it.about.length > 0 && it.about.every((r) => !!testById(r.slice(4))?.sensitive))),
  ];
}

/** The approved page a lab result is about: by the app's test id, the catalog id, or its printed name. */
export function labRefFor(r: Row): string | null {
  const byEngine = LAB_TESTS.find((t) => t.engine === r.test_key);
  const t = byEngine ?? testById(r.test_key) ?? (r.name ? matchTest(String(r.name)) : null);
  return t ? `lab:${t.id}` : null;
}


// ---------- reasons (graph-db-v3.md §11 B2, graph-ontology-review.md §0 and §4) ----------

/** Words that never make two health words the same thing on their own. */
const COMMON = new Set(['blood', 'pain', 'high', 'low', 'level', 'levels', 'pressure', 'problem', 'problems', 'issue', 'issues', 'heart', 'sugar', 'test', 'tests', 'check', 'chronic', 'disease', 'type', 'stage', 'mellitus', 'essential', 'primary', 'unspecified', 'without', 'complications', 'with', 'of', 'the', 'history', 'dx', 'mild', 'moderate', 'severe', 'controlled', 'uncontrolled', 'for', 'and', 'my', 'a', 'to', 'in', 'on', 'follow', 'up', 'visit', 'recheck', 'repeat', 'care', 'condition']);
const CONDITION_NOISE = new Set(['mellitus', 'disease', 'essential', 'primary', 'chronic', 'unspecified', 'without', 'complications', 'with', 'of', 'the', 'history', 'dx', 'mild', 'moderate', 'controlled', 'uncontrolled']);
/** A condition's key: its canonical name, or its main words sorted (as the knowledge base groups conditions). */
export const condKey = (label: string) => {
  const c = canon(label);
  if (c !== norm(label)) return c;
  return toks(label)
    .filter((w) => !CONDITION_NOISE.has(w))
    .map((w) => (w === 'ii' ? '2' : w === 'i' ? '1' : w))
    .sort()
    .join(' ');
};
/** The words of a condition's key that say which condition it is ("ckd", "diabetes"), never "blood" or "high". */
const distinctive = (key: string) => key.split(' ').filter((w) => w.length >= 3 && !COMMON.has(w) && !/^\d+$/.test(w));

/** Rows whose label is the person's own condition or symptom: never a family member's, a diet or a note. */
export const ownCondition = (r: Row) => r.category == null || r.category === 'condition' || r.category === 'symptom';

type CondInfo = { row: Row; key: string; dw: string[]; names: Set<string>; code: RegExp | null; topics: boolean[]; heads: Set<string> };
/** A reason's words, read once however many conditions it is compared with. */
/** A reason as written, worked out once: lowercased, normalized, its condition key, canonical form, words, and the
 * phrases its first part can begin a condition's name with ("heart failure (fluid)" → "heart failure"). */
export type Reason = { low: string; r: string; rk: string; c: string; rw: Set<string>; lead: string[]; symptomOf: boolean };
/** "Nausea of pregnancy", "pain from gout", "cough with a cold": a symptom that comes with a condition. A medicine
 * for it treats the symptom, so the condition it names is only a likely link, never a sure one. */
const SYMPTOM_OF = /^(nausea|vomiting|morning sickness|pain|aches?|cough(ing)?|itch\w*|swelling|heartburn|reflux|constipation|diarrh\w+|cramps?|headaches?|fever|insomnia|trouble sleeping|n[aá]useas?|v[oó]mitos?|dolor|tos)\b.*\b(of|in|during|from|with|due to|del?|en|durante|por)\b/;
const reasonMemo = new Map<string, Reason>();
export function reasonOf(reason: string): Reason {
  let x = reasonMemo.get(reason);
  if (x) return x;
  const rw = new Set(toks(reason).map((w) => (w === 'ii' ? '2' : w === 'i' ? '1' : w)));
  for (const w of [...rw]) rw.add(canon(w));
  // Phrases too: "high blood pressure" → hypertension, "in pregnancy" → gestational.
  const ws = toks(reason);
  for (let n = 2; n <= 3; n++) for (let i = 0; i + n <= ws.length; i++) for (const c of toks(canon(ws.slice(i, i + n).join(' ')))) rw.add(c);
  const low = reason.toLowerCase();
  const r = norm(reason);
  const lead = [...new Set([r, norm(low.split(/\(|\band\b|\by\b|,|;/)[0])])].filter((p) => p.split(' ').length >= 2);
  x = { low, r, rk: condKey(reason), c: canon(reason), rw, lead, symptomOf: SYMPTOM_OF.test(low.trim()) };
  if (reasonMemo.size > 5000) reasonMemo.clear();
  reasonMemo.set(reason, x);
  return x;
}
/**
 * How surely a reason written on a row names a condition:
 *  - 'exact': its printed code, the same condition key, every distinctive word of the key, or one of the
 *    condition's other names (vocab sameAs) as the whole reason;
 *  - 'loose': one shared distinctive word, or (for a medicine in a known group) one shared topic;
 *  - null: nothing in common but common words.
 */
export function reasonMatch(reason: string | Reason, c: CondInfo, o: { topics?: boolean[]; inGroup?: boolean } = {}): 'exact' | 'loose' | null {
  const x = typeof reason === 'string' ? reasonOf(reason) : reason;
  if (!x.r) return null;
  if (c.code && c.code.test(x.low)) return 'exact';
  if (x.rk === c.key || c.names.has(x.r) || c.names.has(x.c)) return 'exact';
  if (c.dw.length && c.dw.every((w) => x.rw.has(w))) return x.symptomOf && !c.dw.some((w) => toks(x.low.split(/\b(of|in|during|from|with|due to|del?|en|durante|por)\b/)[0]).includes(w)) ? 'loose' : 'exact';
  // The reason is how the condition's name begins ("heart failure" for "Heart failure with reduced ejection
  // fraction"): the same condition, more briefly. Two words at least ("diabetes" alone names several).
  // Its first part counts too: "heart failure (fluid)", "heart failure and heart rate".
  if (x.lead.some((r) => c.heads.has(r))) return 'exact';
  if (c.dw.some((w) => x.rw.has(w))) return 'loose';
  if (o.inGroup && o.topics && o.topics.some((hit, i) => hit && c.topics[i])) return 'loose';
  return null;
}
export const condInfo = (row: Row, topics: boolean[]): CondInfo => {
  const label = String(row.label ?? '');
  const key = condKey(label);
  const names = new Set<string>([norm(label), canon(label), ...sameAs(label).map(norm)]);
  const code = row.code ? new RegExp(`(^|[^a-z0-9.])${String(row.code).toLowerCase().replace(/[.]/g, '\\.')}($|[^a-z0-9])`) : null;
  // How each name begins, two words or more ("heart failure" of "heart failure with reduced ejection fraction"):
  // a reason that is one of these names the condition briefly (reasonMatch).
  const heads = new Set<string>(names);
  for (const n of names) {
    const ws = n.split(' ');
    for (let i = 2; i < ws.length; i++) heads.add(ws.slice(0, i).join(' '));
  }
  return { row, key, dw: distinctive(key), names, code, topics, heads };
};

/** What each reason field links: the rel, the table, the field (graph-ontology-review §4). */
export const REASON_LINKS: { table: string; col: string; rel: string; when?: (r: Row) => boolean }[] = [
  { table: 'contact_events', col: 'reason', rel: 'visit for' },
  { table: 'procedures', col: 'reason', rel: 'visit for' },
  { table: 'visit_summaries', col: 'found', rel: 'visit for' },
  { table: 'care_orders', col: 'reason', rel: 'test for', when: (r) => r.kind === 'lab' },
  { table: 'care_orders', col: 'reason', rel: 'referral for', when: (r) => r.kind !== 'lab' },
  { table: 'care_orders', col: 'what', rel: 'referral for', when: (r) => r.kind === 'referral' && !r.reason },
];

/**
 * Rows folded into another (merged_into), kept beside a snapshot that leaves them out (records.ts prepare): their
 * links move to the row they were folded into, so a prescription for a merged medicine still reaches it.
 */
export const MERGED_ROWS = new WeakMap<Snapshot, Snapshot>();

/** Every edge in a snapshot: database links, text links, rule links, stored links, approved links. */
export function buildEdges(snap: Snapshot, points: Point[]): Edge[] {
  const it = buildEdgesSteps(snap, points);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** buildEdges in steps: yields between its parts, so a caller can give the thread back (a 30x export). */
export function* buildEdgesSteps(snap: Snapshot, points: Point[]): Generator<void, Edge[]> {
  const lookIn = makeLookup(snap);
  const have = new Set(points.map((p) => p.ref));
  const out: Edge[] = [];
  // Merged rows: a folded row's ref is its kept row's ref (followed a few steps, for a row merged twice).
  const folded = MERGED_ROWS.get(snap) ?? {};
  const into = new Map<string, string>();
  for (const src of [snap, folded]) for (const [t, rows] of Object.entries(src)) for (const r of rows ?? []) if (r?.merged_into && !r.deleted_at) into.set(`${t}:${r.id}`, `${t}:${r.merged_into}`);
  const kept = (ref: string) => {
    let x = ref;
    for (let i = 0; i < 4 && into.has(x); i++) x = into.get(x)!;
    return x;
  };
  // A row looked up by id: the row it was folded into, when it was merged.
  const look = (table: string, id: unknown) => {
    if (id == null) return undefined;
    const ref = into.size ? kept(`${table}:${id}`) : `${table}:${id}`;
    return lookIn(table, ref.slice(table.length + 1));
  };
  const keyed = new Set<string>();
  const add = (e: Edge) => {
    let moved = false;
    if (into.size) {
      const a = kept(e.a);
      const b = kept(e.b);
      if (a !== e.a || b !== e.b) {
        e = { ...e, a, b };
        moved = true;
      }
    }
    if (e.a === e.b || !(have.has(e.a) || APPROVED_REF.test(e.a)) || !(have.has(e.b) || APPROVED_REF.test(e.b))) return;
    // A merged row's link lands on its kept row, which may have it already: added once.
    const k = `${e.a}|${e.rel}|${e.b}`;
    if (moved && keyed.has(k)) return;
    keyed.add(k);
    out.push(e);
  };
  // Each table's live rows, filtered once (callers never change the array). Rows folded into another come
  // along (their links move to the kept row through add).
  const liveRows = new Map<string, Row[]>();
  const live = (t: string) => {
    let rs = liveRows.get(t);
    if (!rs) liveRows.set(t, (rs = [...(snap[t] ?? []), ...(folded[t] ?? [])].filter((r) => !r.deleted_at && r.status !== 'rejected')));
    return rs;
  };
  // Rows by person, in table order (a text name only matches that person's contacts; a reason their conditions).
  const byPerson = <T>(rows: Row[], f: (r: Row) => T) => {
    const m = new Map<unknown, T[]>();
    for (const r of rows) {
      const k = r.person_id;
      const xs = m.get(k);
      if (xs) xs.push(f(r));
      else m.set(k, [f(r)]);
    }
    return m;
  };
  // Approved-word checks, worked out once per text: the same names and reasons repeat across many rows.
  // hitsOf(list, text)[i]: does the text hold one of list[i].words, as a whole word?
  const memos = new Map<ApprovedThing[], Map<string, boolean[]>>();
  const hitsOf = (list: ApprovedThing[], text: string) => {
    let memo = memos.get(list);
    if (!memo) memos.set(list, (memo = new Map()));
    let hits = memo.get(text);
    if (!hits) {
      const w = words(text);
      memo.set(text, (hits = list.map((t) => t.words.some((x) => w.includes(` ${x} `)))));
    }
    return hits;
  };

  // 1. Foreign keys.
  for (const l of FK_LINKS)
    for (const r of live(l.table)) {
      const target = r[l.col];
      if (target && look(l.to, target)) add({ a: `${l.table}:${r.id}`, rel: l.rel, b: `${l.to}:${target}`, by: 'db' });
    }
  // Provenance: the document a row came from.
  for (const r of snap.provenance ?? [])
    if (r.document_id && r.decision !== 'rejected' && look(r.entity_table, r.entity_id)) add({ a: `${r.entity_table}:${r.entity_id}`, rel: 'came from', b: `documents:${r.document_id}`, by: 'db', note: r.quote ?? undefined });
  // A lab report's own list of the papers it was read from (a JSON list of document ids).
  for (const r of live('lab_reports')) {
    let ids: unknown = [];
    try {
      ids = JSON.parse(String(r.document_ids ?? '[]'));
    } catch {}
    if (Array.isArray(ids)) for (const d of ids) if (typeof d === 'string' && look('documents', d)) add({ a: `lab_reports:${r.id}`, rel: 'came from', b: `documents:${d}`, by: 'db' });
  }

  yield;
  // 2. Names as text.
  const contactsOf = byPerson(live('care_contacts'), (row) => named([row])[0]);
  const resolved = new Map<unknown, Map<string, Row | null>>();
  for (const l of TEXT_LINKS)
    for (const r of live(l.table)) {
      if (!r[l.col] || (l.idCol && r[l.idCol])) continue;
      let memo = resolved.get(r.person_id);
      if (!memo) resolved.set(r.person_id, (memo = new Map()));
      const text = String(r[l.col]);
      let c = memo.get(text);
      if (c === undefined) memo.set(text, (c = bestContact(r[l.col], contactsOf.get(r.person_id) ?? [])));
      if (c && (!l.kinds || l.kinds.includes(String(c.kind)))) add({ a: `${l.table}:${r.id}`, rel: l.rel, b: `care_contacts:${c.id}`, by: 'rule' });
    }

  yield;
  // 3. Rules.
  const conditions = live('conditions');
  // A reason links only the person's own conditions and symptoms (never a family history, a diet or a note).
  const conditionsOf = byPerson(conditions.filter(ownCondition), (row) => condInfo(row, hitsOf(TOPICS, row.label)));
  // A doctor's specialty that is about a condition's topic (a kidney doctor, chronic kidney disease): they may be the
  // one who looks after it. Only a suggestion: a specialty is not a record of care.
  for (const d of live('care_contacts')) {
    if (d.kind !== 'doctor' || d.active === 0) continue;
    const said = `${d.specialty ?? ''} ${d.relation ?? ''} ${String(d.notes ?? '').split(',')[0]}`;
    const hits = hitsOf(TOPICS, said);
    if (!hits.some(Boolean)) continue;
    for (const c of conditionsOf.get(d.person_id) ?? []) if (c.topics.some((h, i) => h && hits[i])) add({ a: `care_contacts:${d.id}`, rel: 'treats', b: `conditions:${c.row.id}`, by: 'rule', suggested: true, note: said.trim(), rule: 'rule:treats-specialty' });
  }
  for (const m of live('medications')) {
    if (m.reason) {
      const reason = String(m.reason);
      const name = `${m.display ?? ''} ${m.raw_text ?? ''}`;
      const o = { topics: hitsOf(TOPICS, reason), inGroup: hitsOf(DRUG_GROUPS, name).some(Boolean) };
      // The best match only: "diabetes" names Type 2 diabetes, not also diabetic retinopathy (a loose word match);
      // "high blood pressure in pregnancy" names gestational hypertension (both words) more than pregnancy (one).
      const x = reasonOf(reason);
      const cands = (conditionsOf.get(m.person_id) ?? []).flatMap((c) => {
        const how = reasonMatch(reason, c, o);
        return how ? [{ c, how, n: c.dw.filter((w) => x.rw.has(w)).length }] : [];
      });
      const exact = cands.filter((k) => k.how === 'exact');
      const top = Math.max(0, ...exact.map((k) => k.n));
      const keep = exact.length ? exact.filter((k) => k.n === top || k.n === 0) : cands;
      for (const { c, how } of keep) {
        // An exact match is what the row says; anything weaker is only a suggestion the person confirms.
        add({ a: `medications:${m.id}`, rel: 'for', b: `conditions:${c.row.id}`, by: how === 'exact' ? 'db' : 'rule', suggested: how === 'loose', note: reason, rule: how === 'exact' ? undefined : 'rule:for-words' });
      }
    }
    const name = `${m.display ?? ''} ${m.raw_text ?? ''}`;
    SUPPLEMENTS.forEach((s, i) => hitsOf(SUPPLEMENTS, name)[i] && add({ a: `medications:${m.id}`, rel: 'about', b: `supp:${s.id}`, by: 'rule' }));
    DRUG_GROUPS.forEach((g, i) => hitsOf(DRUG_GROUPS, name)[i] && add({ a: `medications:${m.id}`, rel: 'about', b: `drug:${g.id}`, by: 'rule' }));
    if (m.reason) TOPICS.forEach((t, i) => hitsOf(TOPICS, m.reason)[i] && add({ a: `medications:${m.id}`, rel: 'about', b: `topic:${t.id}`, by: 'rule' }));
  }
  yield;
  // Fields that state a reason (a visit's reason, a procedure's, an order's, a visit note's findings): "for" a
  // condition only when they name it exactly. Never from things merely named together.
  for (const l of REASON_LINKS)
    for (const r of live(l.table)) {
      const reason = r[l.col];
      if (!reason || (l.when && !l.when(r))) continue;
      const cs = conditionsOf.get(r.person_id);
      if (!cs) continue;
      const rx = reasonOf(String(reason));
      for (const c of cs) if (reasonMatch(rx, c) === 'exact') add({ a: `${l.table}:${r.id}`, rel: l.rel, b: `conditions:${c.row.id}`, by: 'db', note: String(reason) });
    }
  yield;
  // Teeth and eyes (dental-eye.ts): a dental visit or eye exam is about its topic; the work done and the
  // readings taken that day (a filling, a glasses prescription, eye pressure) link to that visit.
  const deVisit = new Map<string, string>();
  for (const v of live('visit_summaries')) {
    const area = areaOf(`${v.summary ?? ''} ${v.doctor ?? ''}`);
    if (!area) continue;
    add({ a: `visit_summaries:${v.id}`, rel: 'about', b: CARE_TOPIC[area], by: 'rule' });
    const day = String(v.visited_on ?? '');
    if (day && !deVisit.has(`${v.person_id}|${area}|${day}`)) deVisit.set(`${v.person_id}|${area}|${day}`, `visit_summaries:${v.id}`);
  }
  for (const [t, col] of [['procedures', 'done_on'], ['vitals', 'measured_on']] as const)
    for (const r of live(t)) {
      const area = areaOf(String(r.name ?? ''));
      if (!area) continue;
      add({ a: `${t}:${r.id}`, rel: 'about', b: CARE_TOPIC[area], by: 'rule' });
      const v = deVisit.get(`${r.person_id}|${area}|${String(r[col] ?? '')}`);
      if (v) add({ a: `${t}:${r.id}`, rel: 'from visit', b: v, by: 'rule' });
    }
  yield;
  // What an order led to (care_orders.done_ref 'report:<id>' or 'event:<id>'): that report or visit fulfils it.
  for (const o of live('care_orders')) {
    const m = /^(report|event):(.+)$/.exec(String(o.done_ref ?? ''));
    if (!m) continue;
    const t = m[1] === 'report' ? 'lab_reports' : 'contact_events';
    if (look(t, m[2])) add({ a: `${t}:${m[2]}`, rel: 'fulfils', b: `care_orders:${o.id}`, by: 'db' });
  }
  // The person's insurance: covered by each plan (until the day it ended).
  for (const c of live('coverages')) if (c.person_id) add({ a: `people:${c.person_id}`, rel: 'covered by', b: `coverages:${c.id}`, by: 'db', until: c.end_on ? String(c.end_on) : undefined });
  yield;
  // A visit note's medicine changes and tests ("started lisinopril", "A1c and lipids") name the person's own
  // records: the medicine, and the result of that test drawn after the visit (within four months).
  const medsOf = byPerson(live('medications'), (row) => ({ row, ws: nameWords(`${row.display ?? ''} ${row.raw_text ?? ''}`).filter((w) => w.length >= 4 && !/^\d/.test(w)) }));
  const resultsOf = byPerson(live('lab_results'), (row) => ({ row, ref: labRefFor(row) }));
  for (const v of live('visit_summaries')) {
    const changes = String(v.med_changes ?? '');
    if (changes.trim()) {
      const cw = new Set(nameWords(changes));
      for (const { row, ws } of medsOf.get(v.person_id) ?? []) {
        const hit = ws.find((w) => cw.has(w));
        if (!hit) continue;
        // "Stop" or "hold" in the words around the name: the note named it, it did not start it (a suggestion).
        const near = changes.toLowerCase().split(/[.;\n]/).find((x) => x.includes(hit)) ?? '';
        add({ a: `visit_summaries:${v.id}`, rel: 'mentions', b: `medications:${row.id}`, by: 'rule', rule: 'rule:visit-note-meds', note: near.trim().slice(0, 120) || undefined, suggested: /\b(stop|stopped|discontinu|hold|held|quit)\w*/.test(near) });
      }
    }
    const tests = String(v.tests ?? '');
    const day = String(v.visited_on ?? '').slice(0, 10);
    if (tests.trim() && day) {
      const want = new Set(
        tests
          .split(/[,;\n]|\band\b/i)
          .map((x) => matchTest(x.replace(/\b(recheck|repeat|test|check|order(ed)?|draw)\b/gi, '').trim()))
          .filter((t): t is NonNullable<typeof t> => !!t)
          .map((t) => `lab:${t.id}`),
      );
      const until = addDaysIso(day, 120);
      const got = new Set<string>();
      const rs = (resultsOf.get(v.person_id) ?? []).filter((x) => x.ref && want.has(x.ref) && String(x.row.observed_on ?? '') >= day && String(x.row.observed_on ?? '') <= until);
      rs.sort((x, y) => String(x.row.observed_on).localeCompare(String(y.row.observed_on)));
      for (const { row, ref } of rs) {
        if (got.has(ref!)) continue; // the first draw of each test after the visit
        got.add(ref!);
        add({ a: `visit_summaries:${v.id}`, rel: 'mentions', b: `lab_results:${row.id}`, by: 'rule', rule: 'rule:visit-note-tests' });
      }
    }
  }
  yield;
  // Readings that keep track of the person's own condition or symptom (blood pressure → high blood pressure).
  const trackOf = (name: string) => TRACKS.filter((x) => x.reading.test(name));
  const ownOf = byPerson(conditions.filter(ownCondition), (row) => row);
  const tracks = (ref: string, person: unknown, name: string, extra: string[] = []) => {
    const rules = trackOf(name);
    if (!rules.length && !extra.length) return;
    for (const c of ownOf.get(person) ?? []) {
      const label = String(c.label ?? '');
      if (rules.some((x) => x.condition.test(label)) || (c.category === 'symptom' && extra.some((w) => norm(label).includes(w))))
        add({ a: ref, rel: 'tracks', b: `conditions:${c.id}`, by: 'rule', rule: 'rule:reading-tracks' });
    }
  };
  for (const r of live('vitals')) if (have.has(`vitals:${r.id}`)) tracks(`vitals:${r.id}`, r.person_id, String(r.name ?? ''));
  for (const p of points) {
    if (p.kind !== 'series' || !p.person) continue;
    const kind = String(p.row?.kind ?? '');
    if (kind.startsWith('dose')) continue;
    const rows = (p.row?.rows ?? []) as Row[];
    const name = kind.startsWith('vital.') ? String(rows[rows.length - 1]?.name ?? kind.slice(6)) : kind;
    // A symptom check-in list tracks each symptom row it has logged.
    const said = new Set<string>();
    if (kind === 'symptoms')
      for (const r of rows) {
        let d: any = {};
        try {
          d = typeof r.data === 'string' ? JSON.parse(r.data) : (r.data ?? {});
        } catch {}
        for (const x of Array.isArray(d.symptoms) ? d.symptoms : []) said.add(norm(SYMPTOM_WORDS[x] ?? String(x)));
      }
    tracks(p.ref, p.person, name, [...said].filter(Boolean));
  }
  yield;
  // Where a lab result was tested (§11 B3): its own lab; else its report's lab (the name on the report, found
  // above as a text link); else the clinic that issued the document it came from (a VA export).
  const reportLab = new Map<string, string>();
  for (const e of out) if (e.rel === 'tested at' && e.a.startsWith('lab_reports:') && !reportLab.has(e.a)) reportLab.set(e.a, e.b);
  const docOf = new Map<string, string>();
  for (const r of snap.provenance ?? []) if (r.entity_table === 'lab_results' && r.document_id && r.decision !== 'rejected') docOf.set(String(r.entity_id), String(r.document_id));
  const facility = new Map<string, Row | null>();
  for (const r of live('lab_results')) {
    if (r.lab_id && look('care_contacts', r.lab_id)) continue;
    const fromReport = r.report_id ? reportLab.get(`lab_reports:${r.report_id}`) : undefined;
    if (fromReport) {
      add({ a: `lab_results:${r.id}`, rel: 'tested at', b: fromReport, by: 'rule', rule: 'rule:tested-at-inherited' });
      continue;
    }
    const d = docOf.get(String(r.id)) ?? (r.document_id ? String(r.document_id) : null);
    if (!d) continue;
    let c = facility.get(d);
    if (c === undefined) {
      const doc = look('documents', d);
      const name = doc ? String(doc.sender_name ?? '') || facilityOf(String(doc.extracted_text ?? '')) : '';
      facility.set(d, (c = name ? bestContact(name, contactsOf.get(r.person_id) ?? []) : null));
    }
    if (c) add({ a: `lab_results:${r.id}`, rel: 'tested at', b: `care_contacts:${c.id}`, by: 'rule', rule: 'rule:tested-at-inherited' });
  }
  yield;
  // The dose log for a medicine (points.ts doseRows) sits by that medicine.
  for (const p of points) {
    if (!p.ref.startsWith('series:dose.')) continue;
    const rows = ((p.row?.rows ?? []) as Row[]).filter((r) => r.med);
    const dw = nameWords(String(rows[rows.length - 1]?.med ?? '')).filter((w) => w.length >= 4);
    const m = live('medications').find((x) => x.person_id === p.person && nameWords(`${x.display ?? ''} ${x.raw_text ?? ''}`).some((w) => dw.includes(w)));
    if (m) add({ a: p.ref, rel: 'doses of', b: `medications:${m.id}`, by: 'rule' });
  }
  for (const c of conditions) TOPICS.forEach((t, i) => hitsOf(TOPICS, c.label)[i] && add({ a: `conditions:${c.id}`, rel: 'about', b: `topic:${t.id}`, by: 'rule' }));
  const results = live('lab_results');
  const byTest = new Map<string, Row[]>();
  for (const r of results) {
    const ref = labRefFor(r);
    if (ref) add({ a: `lab_results:${r.id}`, rel: 'about', b: ref, by: 'rule' });
    const k = `${r.person_id}|${r.test_key}`;
    const xs = byTest.get(k);
    if (xs) xs.push(r);
    else byTest.set(k, [r]);
  }
  for (const rs of byTest.values()) {
    rs.sort((x, y) => String(x.observed_on).localeCompare(String(y.observed_on)));
    for (let i = 1; i < rs.length; i++) add({ a: `lab_results:${rs[i].id}`, rel: 'earlier result', b: `lab_results:${rs[i - 1].id}`, by: 'rule' });
  }
  for (const o of live('care_orders')) {
    if (o.kind !== 'lab') continue;
    const t = matchTest(String(o.what).replace(/\b(recheck|repeat|test)\b/gi, '').trim());
    if (t) add({ a: `care_orders:${o.id}`, rel: 'about', b: `lab:${t.id}`, by: 'rule' });
  }

  yield;
  // 4. Stored links (graph_links): only ones that fit the link rules (integrity.ts LINK_RULES) are walked.
  const byRef = new Map(points.map((p) => [p.ref, p]));
  const storedRow = new Map<string, Row>();
  for (const l of live('graph_links')) {
    const ak = kindOf(l.a_ref, byRef);
    const bk = kindOf(l.b_ref, byRef);
    if (!ak || !bk || !linkFits(l.rel, ak, bk)) continue;
    storedRow.set(`${l.a_ref}|${l.rel}|${l.b_ref}`, l);
    add({ a: l.a_ref, rel: l.rel, b: l.b_ref, by: (l.made_by as Edge['by']) ?? 'builder', suggested: l.status === 'suggested' });
  }
  // The same thing saved twice (by standard code, then name): one "same as" link, so it walks as one.
  const pair = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
  const samePairs = new Set(out.filter((x) => x.rel === 'same as').map((x) => pair(x.a, x.b)));
  // Never "the same" when the names differ by a number (stage 1 and stage 3 of a disease, type 1 and type 2).
  const nums = (ref: string) => (byRef.get(ref)?.label.match(/\d+(?:\.\d+)?/g) ?? []).join(',');
  for (const e of sameAsEdges(points)) {
    if (nums(e.a) !== nums(e.b)) continue;
    const k = pair(e.a, e.b);
    if (samePairs.has(k)) continue;
    const n = out.length;
    add(e);
    if (out.length > n) samePairs.add(k);
  }
  yield;
  // Time on links: when a link stopped being true.
  for (const e of out) {
    const u = linkUntil(e, byRef, storedRow.get(`${e.a}|${e.rel}|${e.b}`));
    if (u) e.until = u;
  }

  yield;
  // 5. Approved links.
  for (const l of APPROVED_LINKS) out.push({ a: l.a, rel: l.rel, b: l.b, by: 'approved', note: l.note, source: l.source });
  // Each catalog test is part of its panels.
  for (const [ref, p] of PANELS) for (const t of p.tests) out.push({ a: `lab:${t}`, rel: 'part of', b: ref, by: 'approved' });

  yield;
  // 6. The resource library (library.ts): what each item is about, the brand medicines it prices, and
  //    who it is for (no insurance → health centers and video-visit cash prices).
  const meds = live('medications').filter((m) => !m.stopped_on);
  const uninsured = live('people').filter((p) => p.insurance === 'none');
  for (const it of LIBRARY) {
    const ref = libraryRef(it);
    for (const b of it.about) out.push({ a: ref, rel: 'about', b, by: 'approved' });
    if (it.names?.length)
      for (const m of meds) if (it.names.some((n) => words(`${m.display ?? ''} ${m.raw_text ?? ''}`).includes(` ${n} `))) add({ a: `medications:${m.id}`, rel: 'about', b: ref, by: 'rule' });
    if (it.for === 'uninsured') for (const p of uninsured) add({ a: `people:${p.id}`, rel: 'can use', b: ref, by: 'rule' });
  }
  yield;
  // One place per lab result or report ("tested at" has no cardinality in the schema; derive keeps it to one):
  // the row's own lab first, then a name read in its text, then an inherited place.
  const rank = (e: Edge) => (e.by === 'db' ? 0 : e.rule === 'rule:tested-at-inherited' ? 2 : 1);
  const bestAt = new Map<string, Edge>();
  for (const e of out) if (e.rel === 'tested at') {
    const b = bestAt.get(e.a);
    if (!b || rank(e) < rank(b)) bestAt.set(e.a, e);
  }
  // An unconfirmed diagnosis (clinical_status 'suspected') is never the target of a confirmed reason link:
  // a medicine, test, referral or visit "for" it stays a suggestion the person confirms.
  const suspected = new Set(conditions.filter((c) => String(c.clinical_status ?? '').toLowerCase() === 'suspected').map((c) => `conditions:${c.id}`));
  if (suspected.size) for (const e of out) if (REASON_RELS.has(e.rel) && suspected.has(e.b)) e.suggested = true;
  return out.filter((e) => e.rel !== 'tested at' || bestAt.get(e.a) === e);
}
