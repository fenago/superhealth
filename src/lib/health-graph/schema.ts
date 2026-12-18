/**
 * The health plug-in's schema (docs/architecture/graph-db-v3.md §3, lane WP2): every kind of dot and every kind
 * of link Super Health's graph may hold, and which kinds each link may join. One list, merging what used to be
 * four, plus the additions of docs/architecture/graph-ontology-review.md §4 (build 49 must-haves):
 *   - LINK_RULES (graph/integrity.ts): the older graph's links between records;
 *   - REL_BY_KINDS (kb/build.ts): the knowledge base's links between things;
 *   - STORED_RELS and APPROVED_RELS (graph/links.ts): what people may store, and what only approved content makes;
 *   - ThingKind (kb/build.ts) and PointKind (skills.ts).
 *
 * Rules that matter for trust:
 *   - Health-meaning links (monitors, can affect test, interacts with, contraindicated with, cross reacts with)
 *     are made by approved content only, each with its source as proof. Never the
 *     AI, never a rule, never a person's fix.
 *   - The AI may only *suggest* the links marked `aiMay: 'suggest'` (relation extraction, §6c, and the
 *     "for" family split by start kind: for, test for, visit for, referral for). An `ai:` link is always
 *     `suggested` until the person confirms it (pocket-graph refuses a confirmed `ai:` edge).
 *   - A family history is its own kind, never the person's condition.
 *   - "same as" only joins things of one family (two medicines, two care places), never a pharmacy and a test.
 *
 * Pure data and no app imports, so skills.ts, scripts and the core can all import it.
 * Checked by scripts/pg-schema-selftest.ts against everything today's derivation makes.
 */
import { defineSchema } from '@/lib/pocket-graph/schema';
import { hash, type OriginType } from '@/lib/pocket-graph/core/model';
import type { CompiledSchema, KindDef, OnViolation, RelDef, Schema } from '@/lib/pocket-graph/core/schema';

// ---------- kinds ----------

/** Kinds of the app's own rows (record layer), as the older graph named its points. */
export const RECORD_KINDS = [
  'person',
  'condition',
  'symptom',
  'family_history',
  'allergy',
  'medicine',
  'supplement',
  'prescription',
  'price',
  'doctor',
  'pharmacy',
  'lab',
  'clinic',
  'visit',
  'visit_summary',
  'lab_report',
  'lab_result',
  'vital',
  'vaccine',
  'procedure',
  'coverage',
  'bill',
  'order',
  'document',
  'fact',
  'chat_summary',
  'series',
] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];
/**
 * The point kinds skills read and write (skills.ts re-exports this). 'approved' stands for the whole approved
 * layer (lab pages, topics, drug groups, prices, places), whose nodes have their own kinds below.
 */
export type PointKind = RecordKind | 'approved';

/** Kinds of real things (thing layer): one dot per real thing, however many rows name it. */
export const THING_KINDS = [
  'medicine',
  'supplement',
  'lab_test',
  'lab_panel',
  'condition',
  'symptom',
  'family_history',
  'allergy',
  'doctor',
  'pharmacy',
  'lab',
  'clinic',
  'seller',
  'vaccine',
  'procedure',
  'insurance',
  'vital',
  'device',
  'substance',
  'relative',
  'person',
  'topic',
] as const;
export type ThingKind = (typeof THING_KINDS)[number];

/** Kinds of the approved layer, by the ref's prefix (`lab:a1c` is a lab_test page). */
export const APPROVED_KIND: Record<string, string> = { lab: 'lab_test', panel: 'lab_panel', topic: 'topic', supp: 'supplement', drug: 'drug_group', price: 'price', place: 'place' };
/**
 * graph-ontology-review.md §4 wrote the approved kinds as placeholders. They are the same kinds as the
 * person's own things, in the approved layer: approved_lab → lab_test, approved_topic → topic,
 * approved_drug → drug_group, approved_supp → supplement, approved_price → price, approved_place → place.
 */
export const REVIEW_KIND_NAMES: Record<string, string> = { approved_lab: 'lab_test', approved_topic: 'topic', approved_drug: 'drug_group', approved_supp: 'supplement', approved_price: 'price', approved_place: 'place' };
/** The kind of an approved ref, or null when it is not one. */
export const approvedKind = (ref: string): string | null => APPROVED_KIND[ref.slice(0, ref.indexOf(':'))] ?? null;

const MEDS = ['medicine', 'supplement'] as const;
const CARE = ['doctor', 'clinic', 'lab', 'pharmacy'] as const;
const DOCTORISH = ['doctor', 'clinic'] as const;
/** Why something was done: a condition or a symptom of the person's own (never a family member's). */
const WHY = ['condition', 'symptom'] as const;
/** What a visit note is in the graph: the visit, its summary, or the note's own document. */
const VISITISH = ['visit', 'visit_summary', 'document'] as const;
const NOTE_LIKE = ['document', 'chat_summary', 'fact', 'visit_summary', 'visit', 'order', 'lab_report'] as const;
/** Approved pages that name a medicine or a group of them (graph-ontology-review §4 `APPROVED_DRUGLIKE`). */
const DRUGLIKE = ['drug_group', 'supplement'] as const;
const APPROVED_ONLY = ['lab_test', 'lab_panel', 'topic', 'supplement', 'drug_group', 'price', 'place'] as const;

/** Anything a record can be "about": a thing, or an approved page. */
const ABOUT_TARGETS = [...new Set<string>([...THING_KINDS, ...APPROVED_ONLY])];

const k = (layer: KindDef['layer'], label: string, extra: Omit<KindDef, 'layer' | 'label'> = {}): KindDef => ({ layer, label, ...extra });

/** Allergy rows carry their type and severity, so a side effect never reads as an allergy (ontology review §0). */
const ALLERGY_PROPS: KindDef['props'] = {
  type: { type: 'string', enum: ['allergy', 'intolerance', 'side_effect', 'sensitivity'], indexed: true },
  severity: { type: 'string', enum: ['mild', 'moderate', 'severe', 'unknown'] },
  category: { type: 'string', enum: ['drug', 'food', 'environment', 'latex', 'insect', 'contrast', 'other'] },
  verified: { type: 'string', enum: ['self', 'doctor', 'tested'] },
  reaction: { type: 'string' },
};

const KINDS: Record<string, KindDef> = {
  // Both a row of the person's and a real thing.
  // none: what the person said they have none of ("allergies,medicines,conditions"), only while no such record exists.
  person: k(['record', 'thing'], 'person', { props: { none: { type: 'string' } } }),
  condition: k(['record', 'thing'], 'condition', { codes: ['name', 'icd10', 'snomed'] }),
  symptom: k(['record', 'thing'], 'symptom', { codes: ['name', 'icd10', 'snomed'] }),
  // Never the person's own condition: a family member's (ontology review §0 Blocker). Key fhx:<condition>.
  family_history: k(['record', 'thing'], 'family history', { codes: ['icd10', 'snomed', 'name'], props: { relative: { type: 'string' }, onset_age: { type: 'number' } } }),
  allergy: k(['record', 'thing'], 'allergy', { codes: ['rxnorm', 'name'], props: ALLERGY_PROPS, required: ['type'] }),
  // start_stated: the source's words say it started on first_on (med-start.ts); absent = the date may be a fill or written date.
  medicine: k(['record', 'thing'], 'medicine', { codes: ['rxnorm', 'ndc', 'name'], props: { start_stated: { type: 'boolean' } } }),
  supplement: k(['record', 'thing', 'approved'], 'supplement', { codes: ['rxnorm', 'ndc', 'name'] }),
  doctor: k(['record', 'thing'], 'doctor', { codes: ['npi', 'name'] }),
  pharmacy: k(['record', 'thing'], 'pharmacy', { codes: ['npi', 'name'] }),
  lab: k(['record', 'thing'], 'lab', { codes: ['npi', 'name'] }),
  clinic: k(['record', 'thing'], 'clinic', { codes: ['npi', 'name'] }),
  vaccine: k(['record', 'thing'], 'vaccine', { codes: ['cvx', 'name'] }),
  procedure: k(['record', 'thing'], 'procedure', { codes: ['cpt', 'snomed', 'icd10', 'name'] }),
  vital: k(['record', 'thing'], 'reading', { codes: ['loinc', 'name'], props: {
    value: { type: 'number' }, value2: { type: 'number' }, unit: { type: 'string' }, observed_on: { type: 'day' }, measured_at: { type: 'string' },
    context: { type: 'string' }, tool: { type: 'string' }, device: { type: 'string' }, estimate: { type: 'boolean' }, readings: { type: 'number' },
    // the same on every reading taken in one check (heart rate, oxygen and blood pressure from one fingertip recording)
    check: { type: 'string', indexed: true },
  } }),
  // Rows only.
  prescription: k('record', 'prescription', { codes: ['rxnorm', 'ndc'] }),
  // A price says what, how much, when checked and where from (approved price pages too: the library's checked day and url).
  price: k(['record', 'approved'], 'price', {
    props: {
      cents: { type: 'number', indexed: true },
      checked_on: { type: 'day', indexed: true },
      source: { type: 'string' },
      kind: { type: 'string', enum: ['cash', 'coupon', 'discount_card', 'mail_order', 'nadac', 'insurance', 'other'] },
    },
    required: ['cents', 'checked_on', 'source'],
  }),
  visit: k('record', 'visit'),
  visit_summary: k('record', 'visit note'),
  lab_report: k('record', 'lab report'),
  lab_result: k('record', 'lab result', {
    codes: ['loinc'],
    props: { value: { type: 'number' }, value_text: { type: 'string' }, unit: { type: 'string' }, range: { type: 'string' }, flag: { type: 'string', indexed: true }, observed_on: { type: 'day', indexed: true } },
  }),
  coverage: k('record', 'insurance card'),
  bill: k('record', 'bill'),
  order: k('record', 'order or referral', { codes: ['cpt', 'loinc'] }),
  document: k(['source', 'record'], 'document'),
  fact: k('record', 'note'),
  chat_summary: k('record', 'chat summary'),
  series: k('record', 'saved readings'),
  // Things only, and approved pages.
  lab_test: k(['thing', 'approved'], 'lab test', { codes: ['loinc', 'cpt', 'name'] }),
  lab_panel: k(['thing', 'approved'], 'lab panel', { codes: ['loinc', 'cpt', 'name'] }),
  insurance: k('thing', 'insurance plan', { props: { kind: { type: 'string' }, start_on: { type: 'day' }, end_on: { type: 'day' } } }),
  seller: k('thing', 'seller', { props: { sells: { type: 'string', enum: ['medicine', 'lab', 'visit', 'mixed'], indexed: true }, url: { type: 'string' } } }),
  device: k('thing', 'device or supply', { codes: ['ndc', 'name'] }),
  substance: k('thing', 'substance', { props: { category: { type: 'string', enum: ['food', 'environment', 'latex', 'insect', 'contrast', 'other'] } } }),
  relative: k('thing', 'family member', { props: { relation: { type: 'string', indexed: true } }, required: ['relation'] }),
  topic: k(['thing', 'approved'], 'health topic'),
  drug_group: k('approved', 'group of medicines'),
  place: k('approved', 'place or program'),
  // Group summaries (§6b).
  group: k('group', 'group', { props: { recipe: { type: 'string', indexed: true } }, required: ['recipe'] }),
};

// ---------- rels ----------

/** Made from the app's rows (or a reader that saved them), worked out by a rule, or fixed by the person. */
const ROWS: OriginType[] = ['record', 'reader', 'rule', 'decision'];
/** A reason the rows, a reader, the AI (suggested) or the person states. Never a rule: co-occurrence is not a reason. */
const STATED: OriginType[] = ['record', 'reader', 'ai', 'decision'];
const r = (from: RelDef['from'], to: RelDef['to'], madeBy: OriginType[], extra: Omit<RelDef, 'from' | 'to' | 'madeBy'> = {}): RelDef => ({ from, to, madeBy, ...extra });

const RELS: Record<string, RelDef> = {
  // Identity and evidence.
  is: r('*', THING_KINDS, ['record', 'rule', 'decision'], { card: { out: 'one' }, label: 'is' }),
  'came from': r('*', ['document'], ['record', 'reader', 'rule'], { label: 'came from' }),
  mentions: r(NOTE_LIKE, '*', ['record', 'rule', 'decision'], { label: 'mentions' }),
  'mentioned with': r('*', '*', ['rule'], { symmetric: true, proof: 'required', label: 'named together with' }),
  about: r('*', ABOUT_TARGETS, ['record', 'rule', 'approved', 'decision'], { label: 'about' }),
  // Medicines by RxNorm or exact name, care places by NPI or name. A family history is never the same as a condition.
  'same as': r('*', '*', ['rule', 'decision'], { symmetric: true, sameFamily: [[...MEDS], [...CARE]], label: 'is the same as' }),
  'in group': r('*', ['group'], ['rule'], { label: 'in group' }),

  // The app's own foreign keys and names held as text (FK_LINKS, TEXT_LINKS), and the same links between things.
  'prescribed by': r(MEDS, DOCTORISH, ROWS, { temporal: true, card: { out: 'one', whileCurrent: true }, label: 'prescribed by' }),
  'written by': r(['prescription'], DOCTORISH, ROWS, { label: 'written by' }),
  'filled at': r([...MEDS, 'prescription'], ['pharmacy', 'clinic'], ROWS, { temporal: true, card: { out: 'one', whileCurrent: true }, label: 'filled at' }),
  'prescription for': r(['prescription'], MEDS, ROWS, { card: { out: 'one' }, label: 'prescription for' }),
  with: r(['visit', 'visit_summary'], CARE, ROWS, { temporal: true, label: 'with' }),
  'summary of': r(['visit_summary'], ['visit'], ROWS, { card: { out: 'one' }, label: 'summary of' }),
  // Not 'one': a lab test (thing) is tested at many labs over the years. One per lab result is WP3's check (B3).
  'tested at': r(['lab_result', 'lab_report', 'lab_test'], ['lab', 'clinic', 'doctor'], ROWS, { temporal: true, supersedes: true, label: 'tested at' }),
  'in report': r(['lab_result'], ['lab_report'], ROWS, { card: { out: 'one' }, label: 'in report' }),
  'ordered by': r(['order', 'lab_report', 'lab_test'], DOCTORISH, ROWS, { temporal: true, supersedes: true, label: 'ordered by' }),
  'sent to': r(['order'], CARE, ROWS, { label: 'sent to' }),
  // A filling or a glasses prescription from the dental visit or eye exam it was done at (dental-eye.ts).
  'from visit': r(['order', 'procedure', 'vital'], ['visit_summary', 'visit'], ROWS, { card: { out: 'one' }, label: 'from visit' }),
  'billed by': r(['bill'], CARE, ROWS, { label: 'billed by' }),
  'for visit': r(['bill'], ['visit'], ROWS, { label: 'for visit' }),
  'under coverage': r(['bill'], ['coverage'], ROWS, { label: 'under' }),
  'card photo': r(['coverage'], ['document'], ['record', 'reader', 'rule'], { label: 'card photo' }),
  // Between things only (REL_BY_KINDS; 'checks' is dropped: use 'test for' and the approved 'monitors').
  'billed to': r(['doctor', 'clinic', 'lab', 'pharmacy'], ['insurance'], ROWS, { temporal: true, label: 'billed to' }),
  'done by': r(['procedure'], DOCTORISH, ROWS, { label: 'done by' }),
  // Who looks after a condition: made by rule from medicines prescribed for it and visits for it (plugin.ts).
  treats: r(['doctor'], WHY, ['rule', 'decision'], { temporal: true, label: 'treats' }),
  // A doctor's practice, from the doctor's own row (schema-hooks practiceOf).
  'works at': r(['doctor'], ['clinic', 'lab'], ROWS, { temporal: true, label: 'works at' }),
  'given at': r(['vaccine'], ['pharmacy', 'clinic'], ROWS, { label: 'given at' }),

  // Prices (ontology review §4): what a price is of, and where. "Cheaper at" stays computed, never stored.
  'price of': r(['price'], [...MEDS, 'lab_test', 'lab_panel', 'device'], ['record', 'reader', 'rule', 'approved'], { card: { out: 'one' }, label: 'price of' }),
  'price at': r(['price'], ['seller', 'pharmacy', 'lab', 'clinic'], ['record', 'rule', 'approved'], { card: { out: 'one' }, label: 'at' }),
  'part of': r(['lab_test'], ['lab_panel'], ['record', 'rule', 'approved'], { label: 'part of' }),

  // Allergies, family, coverage.
  'allergic to': r(['allergy'], [...MEDS, 'substance', 'drug_group'], ['record', 'decision'], { card: { out: 'one' }, label: 'to' }),
  'family member has': r(['relative'], ['family_history'], ['record', 'decision'], { label: 'has' }),
  'is person': r(['relative'], ['person'], ['record', 'decision'], { card: { out: 'one' }, label: 'is' }),
  'covered by': r(['person'], ['insurance', 'coverage'], ['record', 'decision'], { temporal: true, label: 'covered by' }),
  // A family member's condition (a family history row) and that relative, when they are in the app too.
  'family member': r(['family_history', 'condition'], ['person'], ['record', 'decision'], { label: 'family member is' }),
  // What an order led to: the visit that kept a referral, the report of the test drawn.
  fulfils: r(['visit', 'lab_report'], ['order'], ROWS, { label: 'done for order' }),
  // A corrected lab result and the one it replaces.
  corrects: r(['lab_result'], ['lab_result'], ['record', 'reader', 'decision'], { card: { out: 'one' }, label: 'corrects' }),
  // Readings that keep track of a condition (blood pressure readings → high blood pressure). Never a reason.
  tracks: r(['series', 'vital'], [...WHY], ['rule', 'decision'], { label: 'keeps track of' }),

  // Rule links.
  'earlier result': r(['lab_result'], ['lab_result'], ['rule'], { card: { out: 'one', in: 'one' }, label: 'after' }),
  'doses of': r(['series'], MEDS, ['rule', 'decision'], { label: 'doses of' }),
  'can use': r(['person'], ['price', 'place'], ['rule', 'decision'], { label: 'can use' }),
  'follow up for': r(['visit', 'order', 'lab_result', 'procedure', 'visit_summary'], ['visit', 'visit_summary', 'condition', 'symptom', 'lab_result', 'order', 'procedure'], ['rule', 'decision'], { label: 'follow-up for' }),

  // "For", split by what it starts at (ontology review §4); all read "for" on screen. Each needs its words:
  // the reason field, a reader's or the AI's quote, or the person's decision. A rule-made "for" (a medicine's
  // reason sharing only a word with a condition) is always suggested; derive marks it.
  // 'vital': a measurement taken for something (a wound's size for its skin spot, snap-store.ts).
  for: r([...MEDS, 'prescription', 'device', 'vital'], WHY, ['record', 'rule', 'reader', 'ai', 'decision'], { temporal: true, aiMay: 'suggest', proof: 'required', label: 'for' }),
  'test for': r(['lab_result', 'lab_report', 'order'], WHY, STATED, { aiMay: 'suggest', proof: 'required', label: 'for' }),
  'visit for': r(['visit', 'visit_summary', 'procedure'], WHY, STATED, { aiMay: 'suggest', proof: 'required', label: 'for' }),
  'referral for': r(['order'], WHY, STATED, { aiMay: 'suggest', proof: 'required', label: 'for' }),

  // Read from a visit note (graph-db-v3 §6c, ontology review §4): the AI only ever suggests them.
  'started at': r(MEDS, VISITISH, ['ai', 'decision', 'reader'], { aiMay: 'suggest', proof: 'optional', label: 'started at' }),
  'stopped at': r(MEDS, VISITISH, ['ai', 'decision', 'reader'], { aiMay: 'suggest', proof: 'optional', label: 'stopped at' }),
  'stopped because': r(MEDS, ['symptom', 'condition', 'allergy'], ['ai', 'decision', 'reader'], { aiMay: 'suggest', proof: 'required', label: 'stopped because of' }),
  ordered: r(VISITISH, ['lab_test', 'lab_panel', 'order', 'procedure'], ['ai', 'decision', 'reader'], { aiMay: 'suggest', proof: 'optional', label: 'ordered' }),
  // From a visit note (§6c) as well as the review's order / doctor / clinic.
  'referred to': r([...VISITISH, 'order', 'doctor', 'clinic'], DOCTORISH, STATED, { temporal: true, aiMay: 'suggest', proof: 'optional', label: 'referred to' }),
  'side effect of': r(['symptom'], MEDS, STATED, { temporal: true, aiMay: 'suggest', proof: 'required', label: 'side effect of' }),
  'switched to': r(MEDS, MEDS, ['reader', 'ai', 'decision'], { temporal: true, card: { out: 'one', whileCurrent: true }, aiMay: 'suggest', proof: 'required', label: 'switched to' }),

  // Health meaning: approved content only, never the AI, a rule or a person; always with its source (APPROVED_RELS).
  monitors: r(['lab_test', 'lab_panel'], ['topic', ...DRUGLIKE], ['approved'], { proof: 'required', label: 'is used to watch' }),
  'can affect test': r(DRUGLIKE, ['lab_test', 'lab_panel'], ['approved'], { proof: 'required', label: 'can change the result of' }),
  'interacts with': r(DRUGLIKE, DRUGLIKE, ['approved'], { symmetric: true, proof: 'required', label: 'can interact with' }),
  'contraindicated with': r(DRUGLIKE, ['topic'], ['approved'], { proof: 'required', label: 'may not be right with' }),
  'cross reacts with': r(['drug_group'], ['drug_group'], ['approved'], { symmetric: true, proof: 'required', label: 'may also cause a reaction like' }),
  // Teeth and eyes: a blood thinner matters for dental work, diabetes for the eyes (approved-links.ts).
  'matters for': r([...DRUGLIKE, 'topic'], ['topic'], ['approved'], { proof: 'required', label: 'matters for' }),
};

/** Rels only approved content may make (health meaning): the AI and people never do. */
export const HEALTH_MEANING_RELS = Object.entries(RELS)
  .filter(([, d]) => d.madeBy.length === 1 && d.madeBy[0] === 'approved')
  .map(([name]) => name);

/** The health schema. `rev` follows the content, so any change to a kind or rel rebuilds every graph. */
export const HEALTH_SCHEMA: Schema = {
  name: 'super-health',
  rev: `h1-${hash(JSON.stringify({ KINDS, RELS }))}`,
  kinds: KINDS,
  rels: RELS,
};

declare const __DEV__: boolean | undefined;
/** Development and tests throw on a misfit; the shipped app sets it aside (pg_quarantine) and goes on. */
export const defaultOnViolation = (): OnViolation => (typeof __DEV__ === 'undefined' || __DEV__ ? 'throw' : 'quarantine');

const compiled = new Map<OnViolation, CompiledSchema>();
/** The compiled health schema (compiled once per mode). */
export function healthSchema(onViolation: OnViolation = defaultOnViolation()): CompiledSchema {
  let c = compiled.get(onViolation);
  if (!c) compiled.set(onViolation, (c = defineSchema(HEALTH_SCHEMA, { onViolation })));
  return c;
}
