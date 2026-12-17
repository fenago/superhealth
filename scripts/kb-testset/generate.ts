/**
 * Knowledge-base test set: a large, realistic, MADE-UP person with five years of records, for measuring the
 * on-phone knowledge base (sources → passages → entities → links with proof; word + meaning search;
 * answers cite passages). See scripts/kb-testset/README.md for the story and how to add questions.
 *
 * EVERYTHING HERE IS INVENTED: Rosa Delgado, her son Leo, every doctor, clinic, pharmacy, address, ID,
 * member number and value. Phone numbers are 555 numbers. Lab layouts follow public sample reports
 * (Labcorp, Quest, MyChart, VA Blue Button); no real report or real patient is used.
 *
 * Deterministic: a seeded PRNG and fixed dates (no Date.now()), so the same snapshot is built every run.
 * Rows use the real table and column names of src/lib/repo/schema.ts.
 */
import type { Row, Snapshot } from '@/lib/graph/points';

export const KB_TODAY = '2026-12-15';
export const ROSA = 'rosa';
export const LEO = 'leo';

/* ------------------------------------------------------------------ PRNG + dates */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261215);
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const r1 = (x: number) => Math.round(x * 10) / 10;

const ms = (d: string, h = 12, m = 0) => Date.UTC(+d.slice(0, 4), +(d.slice(5, 7) || '1') - 1, +(d.slice(8, 10) || '1'), h, m);
const addDays = (d: string, n: number) => new Date(ms(d) + n * 86_400_000).toISOString().slice(0, 10);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const us = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`; // 01/11/2022
const us2 = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(2, 4)}`; // 01/11/22
const va = (d: string) => `${d.slice(8, 10)} ${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`; // 11 Jan 2022
const longD = (d: string) => `${MONTH[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}, ${d.slice(0, 4)}`; // January 11, 2022
const money = (c: number) => `$${(c / 100).toFixed(2)}`;

/* ------------------------------------------------------------------ tables */
const TABLES = [
  'people', 'conditions', 'allergies', 'care_contacts', 'medications', 'med_prices', 'prescriptions', 'contact_events',
  'visit_summaries', 'lab_reports', 'lab_results', 'vitals', 'vaccines', 'procedures', 'coverages', 'bills', 'care_orders',
  'documents', 'facts', 'loose_facts', 'chat_summaries', 'provenance',
] as const;
const SOURCE_TABLES = new Set([
  'conditions', 'allergies', 'care_contacts', 'medications', 'med_prices', 'documents', 'contact_events', 'lab_results',
  'chat_summaries', 'facts', 'lab_reports', 'loose_facts', 'procedures', 'vaccines', 'vitals', 'visit_summaries',
]);
export const KB: Snapshot = Object.fromEntries(TABLES.map((t) => [t, [] as Row[]]));

/** Add a row: person, times (ms), status and source filled in. `day` is when it was saved. */
function put(table: (typeof TABLES)[number], day: string, row: Record<string, any> & { id: string }): Row {
  const at = ms(day, 13, int(0, 59));
  const r: Row = { ...row };
  if (table !== 'people') r.person_id ??= ROSA;
  r.created_at ??= at;
  if (table !== 'provenance') r.updated_at ??= r.created_at;
  if (table !== 'people' && table !== 'provenance') r.status ??= 'confirmed';
  if (SOURCE_TABLES.has(table)) r.source ??= 'typed';
  KB[table].push(r);
  return r;
}

/* ------------------------------------------------------------------ documents + provenance */
type DocKind = 'pill_bottle' | 'lab_report' | 'bill' | 'insurance_card' | 'visit_audio' | 'visit_notes' | 'other';
type DocOpts = {
  person?: string;
  kind: DocKind;
  subkind: string;
  title: string;
  origin: string;
  source?: string;
  mime?: string;
  sender_name?: string;
  sender_email?: string;
  received?: string; // day the message was sent
  sensitive?: number;
};
const DOC_TEXT = new Map<string, string>();
function doc(id: string, day: string, text: string, o: DocOpts): string {
  if (DOC_TEXT.has(id)) throw new Error(`duplicate document ${id}`);
  DOC_TEXT.set(id, text);
  const ext = o.mime === 'application/pdf' ? 'pdf' : o.kind === 'pill_bottle' || o.kind === 'insurance_card' || o.subkind === 'bill' ? 'jpg' : 'txt';
  put('documents', day, {
    id,
    person_id: o.person ?? ROSA,
    kind: o.kind,
    subkind: o.subkind,
    title: o.title,
    origin: o.origin,
    source: o.source ?? (o.origin === 'camera' ? 'photo' : o.origin === 'voice' ? 'other' : 'typed'),
    source_detail: o.origin === 'voice' ? 'voice' : null,
    file_path: `kb/${id}.${ext}`,
    mime: o.mime ?? (ext === 'jpg' ? 'image/jpeg' : 'text/plain'),
    extracted_text: text,
    keep_file: 0,
    sender_name: o.sender_name ?? null,
    sender_email: o.sender_email ?? null,
    received_at: o.received ? ms(o.received, 9, int(0, 59)) : null,
    sensitive: o.sensitive ?? 0,
    extract_state: 'done',
    page_count: o.mime === 'application/pdf' ? Math.max(1, Math.ceil(text.split('\n').length / 55)) : null,
  });
  return id;
}
let provN = 0;
/** Proof: `quote` must be an exact substring of the document's text (checked here and in the self-test). */
function prov(entityTable: string, entityId: string, docId: string, quote: string, field: string | null = null, person = ROSA) {
  const text = DOC_TEXT.get(docId);
  if (text == null) throw new Error(`prov: no document ${docId}`);
  if (!text.includes(quote)) throw new Error(`prov: quote not in ${docId}: ${JSON.stringify(quote)}`);
  const d = KB.documents.find((r) => r.id === docId)!;
  KB.provenance.push({
    id: `pv-${++provN}`,
    person_id: person,
    entity_table: entityTable,
    entity_id: entityId,
    field,
    document_id: docId,
    quote,
    source: d.source,
    extractor: d.kind === 'lab_report' ? 'lab-parse' : d.kind === 'pill_bottle' ? 'snap-parse' : 'extract',
    confidence: 0.95,
    decision: 'accepted',
    decided_at: d.created_at + 60_000,
    source_deleted: 0,
    created_at: d.created_at + 30_000,
  });
}

/* ================================================================== PEOPLE */
put('people', '2022-01-05', {
  id: ROSA, name: 'Rosa Delgado', relation: 'me', birth_year: 1972, birth_date: '1972-05-06', sex: 'F', lang: 'en', zip: '33411',
  insurance: 'marketplace', us_state: 'FL', household_size: 2, hh_kids: 1,
});
put('people', '2022-01-05', { id: LEO, name: 'Leo Delgado', relation: 'child', birth_year: 2014, birth_date: '2014-09-22', sex: 'M', lang: 'en', zip: '33411', insurance: 'medicaid', us_state: 'FL' });

/* ================================================================== CARE TEAM */
export const CC = {
  ruiz: 'cc-ruiz', patel: 'cc-patel', patel2: 'cc-patel-dup', okafor: 'cc-okafor', kim: 'cc-kim', brennan: 'cc-brennan', vaClinic: 'cc-va-clinic',
  er: 'cc-er', sunbelt: 'cc-sunbelt', medpost: 'cc-medpost', labcorp: 'cc-labcorp', quest: 'cc-quest', chen: 'cc-chen', leoSunbelt: 'cc-leo-sunbelt',
} as const;
put('care_contacts', '2022-01-05', {
  id: CC.ruiz, kind: 'doctor', name: 'Dr. Miguel Ruiz', notes: 'family medicine', relation: 'primary care', phone: '(561) 555-0142',
  address: '1200 Coral Trace Way, Royal Palm Beach, FL 33411', is_primary: 0, active: 0, ended_on: '2023-06', end_reason: 'retired',
});
put('care_contacts', '2023-07-18', {
  id: CC.patel, kind: 'doctor', name: 'Dr. Anita Patel', notes: 'family medicine, Palm Crest Primary Care', relation: 'primary care', phone: '(561) 555-0188',
  address: '880 Heron Bay Ave Suite 200, Wellington, FL 33414', is_primary: 1, active: 1,
});
// The same doctor saved a second time, read off a lab report ("Anita Patel MD"): the engine should treat them as one.
put('care_contacts', '2024-01-12', { id: CC.patel2, kind: 'doctor', name: 'Anita Patel MD', source: 'photo', is_primary: 0, active: 1 });
put('care_contacts', '2024-02-06', {
  id: CC.okafor, kind: 'doctor', name: 'Dr. Grace Okafor', notes: 'endocrinology, Coastal Endocrine Associates', relation: 'specialist', phone: '(561) 555-0167',
  address: '4500 Tamarind Blvd Suite 310, West Palm Beach, FL 33409', active: 1,
});
put('care_contacts', '2022-05-19', {
  id: CC.kim, kind: 'doctor', name: 'Dr. Daniel Kim', notes: 'eye doctor (ophthalmology), Clearview Eye Center', relation: 'eye doctor', phone: '(561) 555-0123',
  address: '2210 Lantana Ridge Rd, Lake Worth, FL 33461', active: 1,
});
put('care_contacts', '2022-06-15', { id: CC.brennan, kind: 'doctor', name: 'Dr. Harold Brennan', notes: 'VA primary care, Gulf Palms VA Clinic', relation: 'VA primary care', phone: '(561) 555-0199', active: 1 });
put('care_contacts', '2022-06-15', { id: CC.vaClinic, kind: 'clinic', name: 'Gulf Palms VA Clinic', notes: 'VA community clinic', phone: '(561) 555-0190', address: '7300 Gulfstream Pkwy, Riviera Beach, FL 33404' });
put('care_contacts', '2025-08-23', { id: CC.er, kind: 'hospital', name: 'St. Lucia Regional Medical Center', notes: 'emergency room', phone: '(561) 555-0100', address: '1 Lucia Way, West Palm Beach, FL 33407' });
put('care_contacts', '2022-01-05', {
  id: CC.sunbelt, kind: 'pharmacy', name: 'Sunbelt Pharmacy #212', notes: 'local pharmacy', phone: '(561) 555-0176', address: '4410 Palm Crest Blvd, Royal Palm Beach, FL 33411',
  active: 0, ended_on: '2025-03', end_reason: 'switched to mail order with the new insurance',
});
put('care_contacts', '2025-03-04', { id: CC.medpost, kind: 'pharmacy', name: 'MedPost Mail Pharmacy', notes: 'mail order, 90-day supply', phone: '(800) 555-0155', url: 'https://medpost.example' , active: 1 });
put('care_contacts', '2022-01-11', { id: CC.labcorp, kind: 'lab', name: 'Labcorp Wellington PSC', phone: '(561) 555-0131', address: '210 Stonebridge Pkwy, Wellington, FL 33414' });
put('care_contacts', '2025-01-14', { id: CC.quest, kind: 'lab', name: 'Quest Diagnostics Royal Palm PSC', phone: '(561) 555-0137', address: '515 Okeefe Plaza, Royal Palm Beach, FL 33411' });
put('care_contacts', '2022-03-01', { person_id: LEO, id: CC.chen, kind: 'doctor', name: 'Dr. Maya Chen', notes: 'pediatrician, Little Palms Pediatrics', phone: '(561) 555-0115', is_primary: 1, active: 1 });
put('care_contacts', '2022-03-01', { person_id: LEO, id: CC.leoSunbelt, kind: 'pharmacy', name: 'Sunbelt Pharmacy #212', phone: '(561) 555-0176' });

/* ================================================================== CONDITIONS, ALLERGIES, COVERAGE */
put('conditions', '2022-01-05', { id: 'cond-t2d', code: 'c_diabetes', label: 'Type 2 diabetes', category: 'condition', since: '2021-03', clinical_status: 'active' });
put('conditions', '2022-01-05', { id: 'cond-htn', code: 'c_bp', label: 'High blood pressure', category: 'condition', since: '2018', clinical_status: 'active' });
put('conditions', '2022-01-18', { id: 'cond-hld', code: 'c_chol', label: 'High cholesterol', category: 'condition', since: '2020', clinical_status: 'active' });
put('conditions', '2024-04-16', { id: 'cond-cough', label: 'Dry cough', category: 'symptom', since: '2024-01', clinical_status: 'resolved', resolved_on: '2024-06', note: 'from lisinopril; went away after switching to losartan' });
put('conditions', '2025-06-03', { id: 'cond-npdr', label: 'Mild diabetic retinopathy, right eye', category: 'condition', since: '2025-06', clinical_status: 'active', note: 'mild nonproliferative, no macular edema' });
put('conditions', '2022-01-05', { id: 'cond-fh-heart', label: 'Heart disease (mother)', category: 'family_history', relative: 'mother', onset_age: 61 });
put('conditions', '2022-03-01', { person_id: LEO, id: 'cond-leo-asthma', code: 'c_asthma', label: 'Asthma', category: 'condition', since: '2018', clinical_status: 'active' });

put('allergies', '2022-01-05', { id: 'alg-sulfa', substance: 'Sulfa drugs (sulfamethoxazole)', reaction: 'rash', severity: 'moderate', type: 'allergy', category: 'drug' });
put('allergies', '2024-04-16', { id: 'alg-lisinopril', substance: 'Lisinopril', reaction: 'dry cough', severity: 'mild', type: 'side_effect', category: 'drug', onset_on: '2024-01', verified: 'doctor' });
put('allergies', '2022-03-01', { person_id: LEO, id: 'alg-leo-peanut', substance: 'Peanuts', reaction: 'hives and throat swelling', severity: 'severe', type: 'allergy', category: 'food' });

/* ================================================================== MEDICINES */
type Med = { id: string; display: string; raw: string; dose: string; strength: string; form: string; sig: string; rxcui: string; reason: string; start: string; stop?: string; prescriber: string; pharmacy: string | null; kind: string; person?: string; stop_reason?: string; source?: string };
const MEDS: Med[] = [
  { id: 'med-metformin500', display: 'Metformin 500 mg', raw: 'Glucophage 500 mg', dose: 'twice a day with meals', strength: '500 mg', form: 'tablet', sig: '1 tab by mouth twice daily with meals', rxcui: '861007', reason: 'diabetes', start: '2021-03-02', stop: '2023-07-18', prescriber: CC.ruiz, pharmacy: CC.sunbelt, kind: 'rx', stop_reason: 'doctor_stopped: dose raised to 1000 mg' },
  { id: 'med-metformin1000', display: 'Metformin 1000 mg', raw: 'metformin 1000 mg', dose: 'twice a day with meals', strength: '1000 mg', form: 'tablet', sig: '1 tab by mouth twice daily with meals', rxcui: '861004', reason: 'diabetes', start: '2023-07-18', prescriber: CC.patel, pharmacy: CC.medpost, kind: 'rx' },
  // The same medicine saved a second time, from a bottle photo: the engine should treat it as one.
  { id: 'med-metformin1000-bottle', display: 'Metformin HCl 1000 mg', raw: 'METFORMIN HCL 1000MG TAB', dose: 'twice daily with meals', strength: '1000 mg', form: 'tablet', sig: 'TAKE 1 TABLET BY MOUTH TWICE DAILY WITH MEALS', rxcui: '861004', reason: '', start: '2025-03-10', prescriber: CC.patel, pharmacy: CC.medpost, kind: 'rx', source: 'photo' },
  { id: 'med-lisinopril', display: 'Lisinopril 20 mg', raw: 'lisinopril 20mg', dose: 'once a day', strength: '20 mg', form: 'tablet', sig: '1 tab by mouth daily', rxcui: '314077', reason: 'blood pressure', start: '2018-03-15', stop: '2024-04-16', prescriber: CC.ruiz, pharmacy: CC.sunbelt, kind: 'rx', stop_reason: 'side_effect: dry cough' },
  { id: 'med-losartan', display: 'Losartan 50 mg', raw: 'losartan 50 mg', dose: 'once a day', strength: '50 mg', form: 'tablet', sig: '1 tab by mouth daily', rxcui: '979485', reason: 'blood pressure', start: '2024-04-16', prescriber: CC.patel, pharmacy: CC.medpost, kind: 'rx' },
  { id: 'med-atorvastatin', display: 'Atorvastatin 40 mg', raw: 'Lipitor 40 mg', dose: 'at bedtime', strength: '40 mg', form: 'tablet', sig: '1 tab by mouth at bedtime', rxcui: '617311', reason: 'cholesterol', start: '2022-01-18', prescriber: CC.ruiz, pharmacy: CC.medpost, kind: 'rx' },
  { id: 'med-sitagliptin', display: 'Sitagliptin 100 mg', raw: 'Januvia 100mg', dose: 'once a day', strength: '100 mg', form: 'tablet', sig: '1 tab by mouth daily', rxcui: '665042', reason: 'diabetes', start: '2024-02-06', prescriber: CC.okafor, pharmacy: CC.medpost, kind: 'rx' },
  { id: 'med-glargine', display: 'Insulin glargine (Lantus SoloStar) 100 units/mL pen', raw: 'Lantus 12 units', dose: '12 units at bedtime', strength: '100 units/mL', form: 'pen', sig: 'Inject 12 units under the skin at bedtime', rxcui: '847232', reason: 'diabetes', start: '2025-05-06', prescriber: CC.okafor, pharmacy: CC.medpost, kind: 'rx' },
  { id: 'med-pen-needles', display: 'Pen needles 32G 4 mm', raw: 'pen needles', dose: 'use 1 daily with insulin', strength: '32G 4mm', form: 'device', sig: 'Use as directed with insulin pen daily', rxcui: '', reason: 'insulin', start: '2025-05-06', prescriber: CC.okafor, pharmacy: CC.medpost, kind: 'device_supply' },
  { id: 'med-strips', display: 'Glucose test strips (Accu-Chek Guide)', raw: 'test strips', dose: 'test up to 2 times a day', strength: '', form: 'strip', sig: 'Test blood sugar up to twice daily', rxcui: '', reason: 'diabetes', start: '2021-06-01', prescriber: CC.brennan, pharmacy: null, kind: 'device_supply' },
  { id: 'med-aspirin', display: 'Aspirin 81 mg', raw: 'baby aspirin', dose: 'once a day', strength: '81 mg', form: 'tablet', sig: '1 tab daily', rxcui: '243670', reason: 'heart', start: '2022-01-18', prescriber: CC.ruiz, pharmacy: null, kind: 'otc' },
  { id: 'med-vitd', display: 'Vitamin D3 2,000 IU', raw: 'vitamin d3 2000', dose: 'once a day', strength: '2000 IU', form: 'softgel', sig: 'daily', rxcui: '', reason: 'low vitamin D', start: '2024-06-20', prescriber: CC.brennan, pharmacy: null, kind: 'supplement' },
  { id: 'med-glucose-tabs', display: 'Glucose tablets 4 g', raw: 'glucose tabs', dose: '4 tablets if sugar under 70', strength: '4 g', form: 'chewable tablet', sig: 'Chew 4 tablets for blood sugar under 70, recheck in 15 minutes', rxcui: '', reason: 'low blood sugar', start: '2025-08-23', prescriber: CC.er, pharmacy: null, kind: 'otc' },
  { person: LEO, id: 'med-leo-albuterol', display: 'Albuterol HFA 90 mcg inhaler', raw: 'albuterol inhaler', dose: '2 puffs every 4 hours as needed', strength: '90 mcg/actuation', form: 'inhaler', sig: 'Inhale 2 puffs every 4 hours as needed for wheezing', rxcui: '745679', reason: 'asthma', start: '2019-04-01', prescriber: CC.chen, pharmacy: CC.leoSunbelt, kind: 'rx' },
  { person: LEO, id: 'med-leo-fluticasone', display: 'Fluticasone HFA 44 mcg inhaler', raw: 'flovent 44', dose: '2 puffs twice a day', strength: '44 mcg/actuation', form: 'inhaler', sig: 'Inhale 2 puffs twice daily, rinse mouth after', rxcui: '896188', reason: 'asthma (controller)', start: '2024-09-10', prescriber: CC.chen, pharmacy: CC.leoSunbelt, kind: 'rx' },
];
for (const m of MEDS)
  put('medications', m.start < '2022-01-05' ? '2022-01-05' : m.start, {
    id: m.id, person_id: m.person ?? ROSA, raw_text: m.raw, display: m.display, dose_text: m.dose, strength: m.strength, form: m.form, sig: m.sig,
    rxcui: m.rxcui || null, reason: m.reason || null, started_on: m.start, stopped_on: m.stop ?? null, taking: m.stop ? 'no' : m.kind === 'otc' && m.id.includes('glucose') ? 'as_needed' : 'yes',
    stop_reason: m.stop_reason ?? null, prescriber_id: m.prescriber, pharmacy_id: m.pharmacy, kind: m.kind, source: m.source ?? 'typed',
  });
const medOn = (d: string) => MEDS.filter((m) => !m.person && m.id !== 'med-metformin1000-bottle' && m.start <= d && (!m.stop || m.stop > d));

/* ================================================================== COVERAGE */
put('coverages', '2022-01-05', {
  id: 'cov-employer', kind: 'employer', payer: 'Seabright Health Plan', plan_name: 'Seabright PPO 1500 (Palm County Schools)', plan_type: 'PPO', member_id: 'SBH447100982',
  group_number: 'PCS-20410', rx_bin: '019876', rx_pcn: 'SBRX', rx_group: 'PCSRX', subscriber_name: 'Rosa M Delgado', subscriber_relation: 'self', rank: 1,
  start_on: '2019-08-01', end_on: '2024-12-31', member_phone: '1-800-555-0161', deductible_cents: 150000, oop_max_cents: 500000,
});
put('coverages', '2025-01-03', {
  id: 'cov-marketplace', kind: 'marketplace', payer: 'Harborview Health', plan_name: 'Harborview Silver 4200 HMO', plan_type: 'HMO', member_id: 'HVH882139070',
  group_number: null, rx_bin: '610455', rx_pcn: 'HVRX', rx_group: 'HVSILV', subscriber_name: 'Rosa Delgado', subscriber_relation: 'self', rank: 1,
  start_on: '2025-01-01', member_phone: '1-888-555-0172', deductible_cents: 420000, oop_max_cents: 900000,
});
put('coverages', '2022-06-15', { id: 'cov-va', kind: 'va', payer: 'VA health care', plan_name: 'Veterans Health Administration, Priority Group 5', rank: 2, start_on: '1996-02-01', member_phone: '1-877-555-0182' });
put('coverages', '2022-03-01', { person_id: LEO, id: 'cov-leo-medicaid', kind: 'medicaid', payer: 'Florida Medicaid', plan_name: 'Sunshine Kids Medicaid', member_id: 'FLM5520194733', rank: 1, start_on: '2014-10-01', member_phone: '1-866-555-0144' });

/* ================================================================== LABS */
type Lab = 'labcorp' | 'quest';
type TestDef = { key: string; lc: string; q: string; vaName: string; unit: string; qUnit?: string; lcRef: string; qRef: string; vaRef: string; lo?: number; hi?: number; panel: string; qPanel: string };
const T: Record<string, TestDef> = {
  a1c: { key: 'a1c', lc: 'Hemoglobin A1c', q: 'HEMOGLOBIN A1c', vaName: 'HGB A1C', unit: '%', lcRef: '4.8-5.6', qRef: '<5.7', vaRef: '4.0-5.6', lo: 4.8, hi: 5.6, panel: 'Hemoglobin A1c', qPanel: 'HEMOGLOBIN A1c' },
  glu: { key: 'glu', lc: 'Glucose', q: 'GLUCOSE', vaName: 'GLUCOSE', unit: 'mg/dL', lcRef: '70-99', qRef: '65-99', vaRef: '70-110', lo: 70, hi: 99, panel: 'Comp. Metabolic Panel (14)', qPanel: 'COMPREHENSIVE METABOLIC PANEL' },
  bun: { key: 'x:bun', lc: 'BUN', q: 'UREA NITROGEN (BUN)', vaName: 'UREA NITROGEN', unit: 'mg/dL', lcRef: '6-24', qRef: '7-25', vaRef: '7-20', lo: 6, hi: 24, panel: 'Comp. Metabolic Panel (14)', qPanel: 'COMPREHENSIVE METABOLIC PANEL' },
  creat: { key: 'x:creatinine', lc: 'Creatinine', q: 'CREATININE', vaName: 'CREATININE', unit: 'mg/dL', lcRef: '0.57-1.00', qRef: '0.50-1.03', vaRef: '0.6-1.1', lo: 0.57, hi: 1.0, panel: 'Comp. Metabolic Panel (14)', qPanel: 'COMPREHENSIVE METABOLIC PANEL' },
  egfr: { key: 'egfr', lc: 'eGFR', q: 'EGFR', vaName: 'EGFR', unit: 'mL/min/1.73', qUnit: 'mL/min/1.73m2', lcRef: '>59', qRef: '> OR = 60', vaRef: '>60', lo: 60, panel: 'Comp. Metabolic Panel (14)', qPanel: 'COMPREHENSIVE METABOLIC PANEL' },
  na: { key: 'na', lc: 'Sodium', q: 'SODIUM', vaName: 'SODIUM', unit: 'mmol/L', lcRef: '134-144', qRef: '135-146', vaRef: '136-145', lo: 134, hi: 144, panel: 'Comp. Metabolic Panel (14)', qPanel: 'COMPREHENSIVE METABOLIC PANEL' },
  k: { key: 'k', lc: 'Potassium', q: 'POTASSIUM', vaName: 'POTASSIUM', unit: 'mmol/L', lcRef: '3.5-5.2', qRef: '3.5-5.3', vaRef: '3.5-5.1', lo: 3.5, hi: 5.2, panel: 'Comp. Metabolic Panel (14)', qPanel: 'COMPREHENSIVE METABOLIC PANEL' },
  alt: { key: 'x:alt', lc: 'ALT (SGPT)', q: 'ALT', vaName: 'ALT', unit: 'IU/L', qUnit: 'U/L', lcRef: '0-32', qRef: '6-29', vaRef: '7-52', hi: 32, panel: 'Comp. Metabolic Panel (14)', qPanel: 'COMPREHENSIVE METABOLIC PANEL' },
  chol: { key: 'chol', lc: 'Cholesterol, Total', q: 'CHOLESTEROL, TOTAL', vaName: 'CHOLESTEROL', unit: 'mg/dL', lcRef: '100-199', qRef: '<200', vaRef: '<200', hi: 199, panel: 'Lipid Panel', qPanel: 'LIPID PANEL, STANDARD' },
  tg: { key: 'tg', lc: 'Triglycerides', q: 'TRIGLYCERIDES', vaName: 'TRIGLYCERIDE', unit: 'mg/dL', lcRef: '0-149', qRef: '<150', vaRef: '<150', hi: 149, panel: 'Lipid Panel', qPanel: 'LIPID PANEL, STANDARD' },
  hdl: { key: 'hdl', lc: 'HDL Cholesterol', q: 'HDL CHOLESTEROL', vaName: 'HDL', unit: 'mg/dL', lcRef: '>39', qRef: '> OR = 50', vaRef: '>40', lo: 40, panel: 'Lipid Panel', qPanel: 'LIPID PANEL, STANDARD' },
  ldl: { key: 'ldl', lc: 'LDL Chol Calc (NIH)', q: 'LDL-CHOLESTEROL', vaName: 'LDL-CHOLESTEROL (CALC)', unit: 'mg/dL', qUnit: 'mg/dL (calc)', lcRef: '0-99', qRef: '<100', vaRef: '<100', hi: 99, panel: 'Lipid Panel', qPanel: 'LIPID PANEL, STANDARD' },
  tsh: { key: 'tsh', lc: 'TSH', q: 'TSH', vaName: 'TSH', unit: 'uIU/mL', qUnit: 'mIU/L', lcRef: '0.450-4.500', qRef: '0.40-4.50', vaRef: '0.35-5.50', lo: 0.45, hi: 4.5, panel: 'TSH', qPanel: 'TSH' },
  uacr: { key: 'x:uacr', lc: 'Microalbumin/Creatinine Ratio, Random Urine', q: 'ALBUMIN/CREATININE RATIO, RANDOM URINE', vaName: 'MICROALB/CREAT RATIO', unit: 'mg/g creat', qUnit: 'mg/g creat', lcRef: '0-29', qRef: '<30', vaRef: '<30', hi: 29, panel: 'Microalbumin / Creatinine Urine Ratio', qPanel: 'ALBUMIN/CREATININE RATIO, RANDOM URINE' },
  hgb: { key: 'hgb', lc: 'Hemoglobin', q: 'HEMOGLOBIN', vaName: 'HGB', unit: 'g/dL', lcRef: '11.1-15.9', qRef: '11.7-15.5', vaRef: '12.0-16.0', lo: 11.1, hi: 15.9, panel: 'CBC With Differential/Platelet', qPanel: 'CBC (INCLUDES DIFF/PLT)' },
};

/** The A1c story: 8.9 → 6.8 with a bump in 2025 (coverage change, missed Januvia), then insulin. */
export const A1C_SERIES: [string, number][] = [
  ['2022-01-11', 8.9], ['2022-04-12', 8.6], ['2022-07-12', 8.4], ['2022-10-11', 8.1],
  ['2023-01-10', 7.9], ['2023-04-11', 8.0], ['2023-07-11', 8.2], ['2023-10-10', 7.8],
  ['2024-01-09', 7.6], ['2024-04-09', 7.3], ['2024-07-09', 7.1], ['2024-10-08', 7.4],
  ['2025-01-14', 7.9], ['2025-04-08', 8.1], ['2025-07-08', 7.5], ['2025-10-14', 7.2],
  ['2026-01-13', 7.0], ['2026-04-14', 6.9], ['2026-07-14', 7.0], ['2026-11-03', 6.8],
];
const LDL: Record<string, number> = { '2022-01-11': 162, '2022-07-12': 118, '2023-01-10': 104, '2023-07-11': 99, '2024-01-09': 92, '2024-07-09': 88, '2025-01-14': 101, '2025-07-08': 84, '2026-01-13': 79, '2026-07-14': 76 };
const labOf = (d: string): Lab => (d < '2025-01-01' ? 'labcorp' : 'quest');
const orderer = (d: string) => (d < '2023-07-01' ? 'ruiz' : 'patel');

/** The exact line each report prints for the A1c, by draw date (questions use these as passages). */
export const A1C_LINE: Record<string, string> = {};
/** Lab result row ids by test and draw date: `${key}@${date}`. */
export const LAB_ID: Record<string, string> = {};
const LC_LINE: Record<string, string> = {};
const fmt = (k: string, v: number) => (k === 'creat' ? v.toFixed(2) : k === 'tsh' ? v.toFixed(2) : k === 'a1c' || k === 'k' || k === 'hgb' ? v.toFixed(1) : String(Math.round(v)));

type Val = { t: string; v: number; flag: '' | 'H' | 'L'; printed: string };
function valuesFor(date: string, idx: number, a1c: number): Val[] {
  const month = +date.slice(5, 7);
  const jan = month <= 2;
  const jul = month >= 6 && month <= 8;
  const out: Val[] = [];
  const add = (t: string, v: number) => {
    const d = T[t];
    const flag: '' | 'H' | 'L' = d.hi != null && v > d.hi ? 'H' : d.lo != null && v < d.lo ? 'L' : '';
    out.push({ t, v, flag, printed: fmt(t, v) });
  };
  add('a1c', a1c);
  // fasting glucose tracks the A1c roughly
  add('glu', Math.round(28.7 * a1c - 46.7 - 30 + int(-12, 12)));
  add('bun', int(11, 19));
  add('creat', r1(0.78 + idx * 0.006 + rnd() * 0.06) );
  add('egfr', Math.round(96 - idx * 0.9 - rnd() * 4));
  add('na', int(136, 142));
  add('k', r1(4.0 + rnd() * 0.6));
  if (jan || jul) {
    add('alt', int(18, 34));
    const ldl = LDL[date];
    const hdl = int(43, 51);
    const tg = Math.round(215 - idx * 3.5 + int(-15, 15));
    add('chol', ldl + hdl + Math.round(tg / 5));
    add('tg', tg);
    add('hdl', hdl);
    add('ldl', ldl);
  }
  if (jan) {
    add('tsh', r1(1.4 + rnd() * 1.4));
    add('uacr', int(8, 24));
    add('hgb', r1(12.6 + rnd() * 1.0));
  }
  return out;
}

function labcorpText(date: string, vals: Val[], prev: Map<string, [string, string]>, spec: string): string {
  const doc = orderer(date) === 'ruiz' ? 'M RUIZ' : 'A PATEL';
  const age = 2022 - 1972 + (+date.slice(0, 4) - 2022) - (date.slice(5) < '05-06' ? 1 : 0);
  const head = `DELGADO, ROSA DOB: 05/06/1972 Patient Report
Patient ID: 4471902 Age: ${age} Account Number: 31187420
Specimen ID: ${spec} Sex: Female Ordering Physician: ${doc}`;
  const reported = addDays(date, 1);
  const panels = [...new Set(vals.map((v) => T[v.t].panel))];
  const lines: string[] = [head, `Date Collected: ${us(date)} Date Received: ${us(date)} Date Reported: ${us(reported)} Fasting: Yes`, `Ordered Items: ${panels.join('; ')}`, `Date Collected: ${us(date)}`];
  for (const p of panels) {
    lines.push(p, 'Test Current Result and Flag Previous Result and Date Units Reference Interval');
    for (const v of vals.filter((x) => T[x.t].panel === p)) {
      const d = T[v.t];
      const pv = prev.get(v.t);
      const flagW = v.flag === 'H' ? ' High' : v.flag === 'L' ? ' Low' : '';
      const line = `${v.printed}${flagW}${pv ? ` ${pv[0]} ${pv[1]}` : ''} ${d.unit} ${d.lcRef}`;
      LC_LINE[`${v.t}@${date}`] = line;
      if (v.t === 'egfr') lines.push(`${d.lc} ${line}`);
      else lines.push(d.lc, '01', line);
      if (v.t === 'a1c') {
        A1C_LINE[date] = line;
        lines.push('Please Note:', 'Prediabetes: 5.7 - 6.4', 'Diabetes: >6.4', 'Glycemic control for adults with diabetes: <7.0');
      }
      if (v.t === 'ldl') lines.push('The NIH equation was used to calculate LDL cholesterol.');
    }
  }
  lines.push(
    'Performing Labs',
    '01: SE - Labcorp Wellington Sample Site, 210 Stonebridge Pkwy, Wellington, FL 33414-0000 Dir: Lena Example, MD',
    `Date Issued and Reported: ${us2(reported)} 1640 ET Final Report Page 1 of 1`,
    `©${date.slice(0, 4)} Laboratory Corporation of America® Holdings`,
    'All Rights Reserved - Enterprise Report Version 1.00',
    'This document contains private and confidential health information protected by state and federal law.',
    'If you have received this document in error, please call 800-555-0100',
  );
  return lines.join('\n');
}

function questText(date: string, vals: Val[], status: 'Final' | 'Corrected', spec: string, reqn: string, extra: string[] = []): string {
  const doc = 'PATEL, ANITA';
  const age = +date.slice(0, 4) - 1972 - (date.slice(5) < '05-06' ? 1 : 0);
  const lines = [
    `Report Status: ${status}`,
    'DELGADO, ROSA',
    'Patient Information',
    'Specimen Information',
    'Client Information',
    `DOB: 05/06/1972 AGE: ${age}`,
    'Gender: F',
    'Fasting: Y',
    'Patient ID: QX4471902',
    `Specimen: ${spec}`,
    `Requisition: ${reqn}`,
    `Lab Ref #: ${spec}`,
    `Collected: ${us(date)} / 07:5${int(0, 9)} EDT`,
    `Received: ${us(date)} / 19:4${int(0, 9)} EDT`,
    `Reported: ${us(addDays(date, status === 'Corrected' ? 3 : 1))} / 0${int(4, 9)}:1${int(0, 9)} EDT`,
    'Client #: 77104425',
    `ORDERING PHYSICIAN: ${doc}`,
    'PALM CREST PRIMARY CARE, 880 HERON BAY AVE SUITE 200, WELLINGTON, FL 33414',
    'Test Name In Range Out Of Range Reference Range Lab',
  ];
  const panels = [...new Set(vals.map((v) => T[v.t].qPanel))];
  for (const p of panels) {
    if (p !== 'HEMOGLOBIN A1c' && p !== 'TSH') lines.push(p);
    for (const v of vals.filter((x) => T[x.t].qPanel === p)) {
      const d = T[v.t];
      const u = d.qUnit ?? d.unit;
      const line = v.flag ? `${d.q} ${v.printed} ${v.flag} ${d.qRef} ${u} RP` : `${d.q} ${v.printed} ${d.qRef} ${u} RP`;
      lines.push(line);
      if (v.t === 'a1c') {
        A1C_LINE[date] = line;
        lines.push('For someone without known diabetes, a hemoglobin A1c value', 'between 5.7% and 6.4% is consistent with prediabetes.', 'For someone with known diabetes, a value <7% indicates', 'that their diabetes is well controlled.');
      }
    }
  }
  lines.push(...extra, 'PERFORMING SITE:', 'RP QUEST DIAGNOSTICS ROYAL PALM SAMPLE SITE, 515 OKEEFE PLAZA, ROYAL PALM BEACH, FL 33411-0000 Laboratory Director: R EXAMPLE,MD, CLIA: 10D0000001', 'PAGE 1 OF 1', 'Quest, Quest Diagnostics, the associated logo and all associated Quest Diagnostics marks are the trademarks of Quest Diagnostics.');
  return lines.join('\n');
}

/** Rows for one report's values. */
function labRows(date: string, reportId: string, docId: string, lab: Lab, vals: Val[], text: string, opts: { suffix?: string; status?: string; supersedes?: string } = {}) {
  for (const v of vals) {
    const d = T[v.t];
    const id = `lr-${v.t}-${date}${opts.suffix ?? ''}`;
    if (!opts.suffix) LAB_ID[`${v.t}@${date}`] = id;
    const unit = lab === 'quest' ? (d.qUnit ?? d.unit) : d.unit;
    const name = lab === 'quest' ? d.q : d.lc;
    put('lab_results', addDays(date, 2), {
      id, test_key: d.key, name, panel: lab === 'quest' ? d.qPanel : d.panel, value: v.v, value_text: v.printed, unit, ref_text: lab === 'quest' ? d.qRef : d.lcRef,
      ref_low: d.lo ?? null, ref_high: d.hi ?? null, flag: v.flag || null, flag_text: v.flag === 'H' ? 'High' : v.flag === 'L' ? 'Low' : null,
      observed_on: date, report_id: reportId, lab_id: lab === 'quest' ? CC.quest : CC.labcorp, result_status: opts.status ?? 'final', supersedes_id: opts.supersedes ?? null,
      calculated: v.t === 'egfr' || v.t === 'ldl' ? 1 : 0, source: 'other', source_detail: 'pdf', specimen: v.t === 'uacr' ? 'urine' : 'blood', sensitive: 0,
    });
    // proof: the printed value line
    const quote = lab === 'quest' ? `${d.q} ${v.printed}` : v.t === 'egfr' ? `${d.lc} ${LC_LINE[`${v.t}@${date}`]}` : LC_LINE[`${v.t}@${date}`] ?? '';
    if (text.includes(quote)) prov('lab_results', id, docId, quote, 'value');
  }
}

const prevByTest = new Map<string, [string, string]>();
A1C_SERIES.forEach(([date, a1c], i) => {
  const lab = labOf(date);
  const vals = valuesFor(date, i, a1c);
  const repId = `rep-${date}`;
  const docId = `doc-lab-${date}`;
  const spec = lab === 'labcorp' ? `0${int(10, 99)}-${int(100, 999)}-${int(1000, 9999)}-0` : `RP${int(100000, 999999)}X`;
  const reqn = String(int(1000000, 9999999));
  // the corrected report: a hemolyzed sample read high potassium first
  if (date === '2025-10-14') Object.assign(vals.find((v) => v.t === 'k')!, { v: 6.1, flag: 'H', printed: '6.1' });
  const text = lab === 'labcorp' ? labcorpText(date, vals, prevByTest, spec) : questText(date, vals, 'Final', spec, reqn);
  for (const v of vals) prevByTest.set(v.t, [v.printed, us(date)]);
  doc(docId, addDays(date, 2), text, {
    kind: 'lab_report', subkind: 'lab_report', title: `${lab === 'labcorp' ? 'Labcorp' : 'Quest'} results ${us(date)}`, origin: pick(['files', 'mail', 'share_sheet']),
    mime: 'application/pdf', source: 'other',
  });
  put('lab_reports', addDays(date, 2), {
    id: repId, collected_on: date, lab_name: lab === 'labcorp' ? 'Labcorp' : 'Quest Diagnostics', lab_company: lab === 'labcorp' ? 'Labcorp' : 'Quest',
    ordering_doctor: orderer(date) === 'ruiz' ? 'M RUIZ' : lab === 'labcorp' ? 'A PATEL' : 'PATEL, ANITA', file_kind: 'pdf', document_ids: JSON.stringify([docId]),
    result_count: vals.length, specimen_id: spec, report_status: 'final', report_format: lab, source: 'other', source_detail: 'pdf', fasting: 'Yes',
  });
  prov('lab_reports', repId, docId, lab === 'labcorp' ? `Date Collected: ${us(date)}` : `Collected: ${us(date)}`, 'collected_on');
  labRows(date, repId, docId, lab, vals, text);
  put('contact_events', date, { id: `ev-draw-${date}`, contact_id: lab === 'quest' ? CC.quest : CC.labcorp, kind: 'lab_draw', at: ms(date, 12, 50), document_id: docId, reason: 'quarterly diabetes labs' });
  if (date === '2025-10-14') {
    const cv = vals.map((v) => (v.t === 'k' ? { ...v, v: 4.4, flag: '' as const, printed: '4.4' } : v));
    const note = ['CORRECTED ON 10/17/2025: POTASSIUM PREVIOUSLY REPORTED AS 6.1 H.', 'SPECIMEN HEMOLYZED. RESULT CORRECTED AFTER RECOLLECTION 10/16/2025.'];
    const ctext = questText(date, cv, 'Corrected', spec, reqn, note);
    const cdoc = doc(`doc-lab-${date}-corrected`, '2025-10-17', ctext, { kind: 'lab_report', subkind: 'lab_report', title: `Quest results ${us(date)} (corrected)`, origin: 'mail', mime: 'application/pdf', source: 'other' });
    put('lab_reports', '2025-10-17', {
      id: `${repId}-c`, collected_on: date, lab_name: 'Quest Diagnostics', lab_company: 'Quest', ordering_doctor: 'PATEL, ANITA', file_kind: 'pdf', document_ids: JSON.stringify([cdoc]),
      result_count: 1, specimen_id: spec, report_status: 'corrected', supersedes_report_id: repId, report_format: 'quest', source: 'other', comments: note.join(' '),
    });
    put('lab_results', '2025-10-17', {
      id: 'lr-k-2025-10-14-c', test_key: 'k', name: 'POTASSIUM', panel: T.k.qPanel, value: 4.4, value_text: '4.4', unit: 'mmol/L', ref_text: T.k.qRef, ref_low: 3.5, ref_high: 5.3,
      flag: null, observed_on: date, report_id: `${repId}-c`, lab_id: CC.quest, result_status: 'corrected', supersedes_id: 'lr-k-2025-10-14', source: 'other', source_detail: 'pdf',
      lab_note: 'Corrected: previously reported as 6.1 H, specimen hemolyzed.',
    });
    prov('lab_results', 'lr-k-2025-10-14-c', cdoc, 'POTASSIUM 4.4', 'value');
    prov('lab_results', 'lr-k-2025-10-14-c', cdoc, 'CORRECTED ON 10/17/2025: POTASSIUM PREVIOUSLY REPORTED AS 6.1 H.', 'result_status');
  }
});

/* ================================================================== VISITS (primary care) */
const BP: Record<string, string> = {};
const WT: Record<string, number> = {};
function bpFor(d: string) {
  const onLosartan = d >= '2024-05-01';
  const s = onLosartan ? int(124, 134) : int(136, 148);
  const di = onLosartan ? int(76, 82) : int(84, 92);
  return `${s}/${di}`;
}
const PCP_SPECIAL: Record<string, { plan: string[]; changes?: string; found?: string; follow?: string }> = {
  '2022-01-18': { found: 'A1c 8.9, LDL 162', plan: ['LDL 162. Start Lipitor (atorvastatin) 40 mg at bedtime.', 'Start aspirin 81 mg daily.', 'Continue Glucophage 500 mg BID and lisinopril 20 mg daily.', 'Referral to diabetes education classes.'], changes: 'Started Lipitor (atorvastatin) 40 mg at bedtime and aspirin 81 mg' },
  '2022-04-19': { plan: ['A1c improving slowly. Continue Glucophage 500 mg BID.', 'Tolerating Lipitor, no muscle aches.'] },
  '2023-04-18': { plan: ['A1c 8.0, about the same.', 'I am retiring at the end of June 2023. Your records will be sent to Palm Crest Primary Care (Dr. Anita Patel). Please schedule a new-patient visit there in July.'], follow: 'New-patient visit with Dr. Anita Patel in July' },
  '2023-07-18': { found: 'A1c up to 8.2', plan: ['New patient, establishing care. Previous primary doctor Dr. Miguel Ruiz retired June 2023.', 'HbA1c 8.2%, up from 8.0%. Increase metformin from 500 mg twice daily to 1000 mg twice daily.', 'Continue lisinopril 20 mg daily and atorvastatin 40 mg at bedtime.'], changes: 'Metformin increased from 500 mg to 1000 mg twice daily' },
  '2024-01-16': { found: 'A1c 7.6', plan: ['HbA1c 7.6%. Still above goal on metformin alone.', 'Referral to endocrinology: Dr. Grace Okafor, Coastal Endocrine Associates.', 'Patient reports a dry, tickly cough for about 3 weeks. No fever. Will watch.'], follow: 'See endocrinology' },
  '2024-04-16': { found: 'Dry cough for 3 months from lisinopril', plan: ['Dry cough for 3 months, worse at night. Likely ACE inhibitor cough from lisinopril.', 'Stop lisinopril 20 mg. Start losartan 50 mg daily.', 'Recheck blood pressure and potassium in 4 weeks.', 'Added lisinopril (cough) to intolerances.'], changes: 'Stopped lisinopril because of dry cough; started losartan 50 mg daily' },
  '2024-07-16': { plan: ['Cough resolved after stopping lisinopril.', 'BP at goal on losartan 50 mg.'] },
  '2025-01-21': { found: 'A1c up to 7.9', plan: ['New insurance this year: Harborview Silver HMO. Labs now go to Quest.', 'HbA1c 7.9%, up from 7.4%. Patient ran out of Januvia for about 6 weeks in December and January because of the cost with the new plan.', 'Plan covers a 90-day mail-order supply through MedPost Mail Pharmacy; prescriptions sent there.', 'Continue metformin 1000 mg BID, losartan 50 mg, atorvastatin 40 mg.'], changes: 'Prescriptions moved to MedPost Mail Pharmacy (90-day supply)' },
  '2025-04-15': { found: 'A1c 8.1, highest since 2022', plan: ['HbA1c 8.1%. Called Dr. Okafor; endocrinology visit moved up to May 6 to discuss starting insulin.'], follow: 'Endocrinology May 6' },
  '2025-10-21': { plan: ['Follow-up after ER visit on 08/23/2025 for low blood sugar. No more lows since Lantus was lowered to 12 units.', 'Potassium on 10/14 first reported 6.1 (hemolyzed sample); corrected result 4.4 is normal. No change needed.'] },
  '2026-11-10': { found: 'A1c 6.8, best in five years', plan: ['HbA1c 6.8%, the best in five years. Great work.', 'Continue metformin 1000 mg BID, Januvia 100 mg daily, Lantus 12 units at bedtime, losartan 50 mg, atorvastatin 40 mg.', 'Flu shot given today.', 'Recheck HbA1c in 3 months.'], follow: 'HbA1c in 3 months', changes: 'none' },
};
export const PCP_VISITS: string[] = [];
function medLines(d: string, brand: boolean) {
  return medOn(d).map((m) => {
    const nm =
      brand && m.id === 'med-metformin500' ? 'Glucophage (metformin) 500 mg' : brand && m.id === 'med-atorvastatin' ? 'Lipitor (atorvastatin) 40 mg' : m.id === 'med-sitagliptin' ? 'Januvia (sitagliptin) 100 mg' : m.id === 'med-glargine' ? 'Lantus (insulin glargine)' : m.display;
    return `- ${nm}: ${m.dose}`;
  });
}
A1C_SERIES.forEach(([draw, a1c], i) => {
  const d = addDays(draw, 7);
  PCP_VISITS.push(d);
  const isRuiz = d < '2023-07-01';
  const doctor = isRuiz ? 'Miguel Ruiz, MD' : 'Anita Patel, MD';
  const clinic = isRuiz ? 'Ruiz Family Medicine' : 'Palm Crest Primary Care';
  const bp = bpFor(d);
  BP[d] = bp;
  const wt = Math.round(194 - i * 0.9 + int(-1, 1));
  WT[d] = wt;
  const sp = PCP_SPECIAL[d];
  const prevA1c = i ? A1C_SERIES[i - 1][1] : null;
  const a1cWord = isRuiz ? `A1c ${a1c.toFixed(1)}` : `HbA1c ${a1c.toFixed(1)}%`;
  const plan = sp?.plan ?? [
    `Type 2 diabetes: ${a1cWord}${prevA1c != null ? ` (last ${prevA1c.toFixed(1)})` : ''}. ${prevA1c != null && a1c < prevA1c ? 'Improving.' : 'About the same.'} Continue current medicines.`,
    pick(['Walk 30 minutes most days.', 'Cut back on sweet tea and juice.', 'Bring the glucose meter to the next visit.', 'Keep a food log for 2 weeks.']),
  ];
  const text = [
    clinic.toUpperCase(),
    isRuiz ? '1200 Coral Trace Way, Royal Palm Beach, FL 33411  Tel (561) 555-0142' : '880 Heron Bay Ave Suite 200, Wellington, FL 33414  Tel (561) 555-0188',
    'OFFICE VISIT NOTE',
    `Patient: Delgado, Rosa M   DOB: 05/06/1972   Visit date: ${us(d)}`,
    `Provider: ${doctor}`,
    `Reason for visit: ${i % 4 === 0 ? 'Annual physical and diabetes follow-up' : 'Diabetes and blood pressure follow-up'}`,
    '',
    'SUBJECTIVE:',
    `${pick(['Feels well.', 'Doing OK, some stress at work.', 'Tired in the afternoons.', 'No complaints today.'])} Checking sugars ${pick(['once a day', 'most mornings', 'a few times a week'])}, fasting in the ${int(11, 16)}0s. ${d >= '2025-05-06' ? 'Taking Lantus at bedtime.' : ''}`.trim(),
    '',
    'CURRENT MEDICATIONS:',
    ...medLines(addDays(d, -1), isRuiz),
    '',
    'ALLERGIES: Sulfa (rash)' + (d > '2024-04-16' ? '; lisinopril (cough)' : ''),
    '',
    'OBJECTIVE:',
    `BP ${bp}  HR ${int(68, 84)}  Wt ${wt} lb  BMI ${r1((wt * 703) / (64 * 64))}`,
    `Labs ${us(draw)}: ${a1cWord}${LDL[draw] ? `, LDL ${LDL[draw]}` : ''}`,
    '',
    'ASSESSMENT AND PLAN:',
    ...plan.map((p, j) => `${j + 1}. ${p}`),
    `${plan.length + 1}. Hypertension. BP ${bp}.`,
    '',
    `Follow up: ${sp?.follow ?? 'about 3 months, with labs 1 week before'}`,
    `Electronically signed by ${doctor} ${us(d)}`,
  ].join('\n');
  const docId = doc(`doc-visit-pcp-${d}`, d, text, {
    kind: 'visit_notes', subkind: 'visit_notes', title: `Visit notes ${clinic} ${us(d)}`, origin: pick(['files', 'share_sheet', 'mail']), mime: 'application/pdf', source: 'other',
  });
  const evId = `ev-pcp-${d}`;
  put('contact_events', d, { id: evId, contact_id: isRuiz ? CC.ruiz : CC.patel, kind: 'visit', at: ms(d, 14, 30), document_id: docId, reason: 'diabetes follow-up', state: 'done', cost_cents: d >= '2025-01-01' ? 4000 : 2500 });
  put('visit_summaries', d, {
    id: `vs-pcp-${d}`, visited_on: d, doctor: isRuiz ? 'Dr. Miguel Ruiz' : 'Dr. Anita Patel', summary: plan.join(' '), found: sp?.found ?? `A1c ${a1c.toFixed(1)}`, med_changes: sp?.changes ?? null,
    tests: 'A1c in 3 months', follow_up: sp?.follow ?? 'Follow up in 3 months', event_id: evId, source: 'other', source_detail: 'visit_notes',
  });
  prov('visit_summaries', `vs-pcp-${d}`, docId, plan[0], 'summary');
  put('vitals', d, { id: `vt-bp-${d}`, name: 'Blood pressure', value_text: bp, unit: 'mmHg', measured_on: d, value_num: +bp.split('/')[0], value2_num: +bp.split('/')[1], context: 'resting', source: 'other', source_detail: 'visit_notes', external_source: 'manual' });
  prov('vitals', `vt-bp-${d}`, docId, `BP ${bp}`, 'value_text');
  put('vitals', d, { id: `vt-wt-${d}`, name: 'Weight', value_text: String(wt), unit: 'lb', measured_on: d, value_num: wt, source: 'other', source_detail: 'visit_notes', external_source: 'manual' });
  prov('vitals', `vt-wt-${d}`, docId, `Wt ${wt} lb`, 'value_text');
});
// provenance for story-critical medication facts from visit notes
prov('medications', 'med-atorvastatin', 'doc-visit-pcp-2022-01-18', 'Start Lipitor (atorvastatin) 40 mg at bedtime.', 'started_on');
prov('medications', 'med-metformin1000', 'doc-visit-pcp-2023-07-18', 'Increase metformin from 500 mg twice daily to 1000 mg twice daily.', 'dose_text');
prov('medications', 'med-metformin500', 'doc-visit-pcp-2023-07-18', 'Increase metformin from 500 mg twice daily to 1000 mg twice daily.', 'stopped_on');
prov('medications', 'med-lisinopril', 'doc-visit-pcp-2024-04-16', 'Stop lisinopril 20 mg. Start losartan 50 mg daily.', 'stopped_on');
prov('medications', 'med-losartan', 'doc-visit-pcp-2024-04-16', 'Stop lisinopril 20 mg. Start losartan 50 mg daily.', 'started_on');
prov('allergies', 'alg-lisinopril', 'doc-visit-pcp-2024-04-16', 'Likely ACE inhibitor cough from lisinopril.', 'reaction');
prov('conditions', 'cond-cough', 'doc-visit-pcp-2024-04-16', 'Dry cough for 3 months, worse at night.', 'label');
prov('care_contacts', CC.ruiz, 'doc-visit-pcp-2023-04-18', 'I am retiring at the end of June 2023.', 'ended_on');
prov('care_contacts', CC.patel, 'doc-visit-pcp-2023-07-18', 'Previous primary doctor Dr. Miguel Ruiz retired June 2023.', 'is_primary');
prov('medications', 'med-aspirin', 'doc-visit-pcp-2022-01-18', 'Start aspirin 81 mg daily.', 'started_on');
prov('medications', 'med-metformin500', 'doc-visit-pcp-2022-04-19', 'Continue Glucophage 500 mg BID.', 'raw_text');

put('care_orders', '2022-01-18', { id: 'ord-dsme', kind: 'referral', what: 'Diabetes education classes', from_contact_id: CC.ruiz, to_text: 'Palm County Diabetes Education Program', ordered_on: '2022-01-18', state: 'done', visit_summary_id: 'vs-pcp-2022-01-18' });
put('care_orders', '2024-01-16', { id: 'ord-endo', kind: 'referral', what: 'Endocrinology consult for diabetes', from_contact_id: CC.patel, to_contact_id: CC.okafor, ordered_on: '2024-01-16', due_by: '2024-03-01', state: 'done', done_ref: 'contact_events:ev-endo-2024-02-06', visit_summary_id: 'vs-pcp-2024-01-16' });
put('care_orders', '2026-11-10', { id: 'ord-a1c-2027', kind: 'lab', what: 'HbA1c recheck', from_contact_id: CC.patel, to_contact_id: CC.quest, ordered_on: '2026-11-10', due_by: '2027-02-10', state: 'open', visit_summary_id: 'vs-pcp-2026-11-10' });
put('care_orders', '2026-05-19', { id: 'ord-eye-2027', kind: 'follow_up', what: 'Yearly diabetic eye exam', from_contact_id: CC.kim, to_contact_id: CC.kim, ordered_on: '2026-05-19', due_by: '2027-05-31', state: 'open' });

/* ================================================================== ENDOCRINOLOGY */
const ENDO: [string, string[], string, string?][] = [
  ['2024-02-06', ['New consult, referred by Dr. Anita Patel for type 2 diabetes above goal on metformin.', 'HbA1c 7.6% on metformin 1000 mg BID.', 'Start Januvia (sitagliptin) 100 mg once daily. Low risk of low blood sugar.', 'Check sugar fasting and 2 hours after dinner a few days a week.'], 'Started Januvia (sitagliptin) 100 mg daily', 'A1c 7.6 on metformin'],
  ['2024-06-04', ['Doing well on Januvia (sitagliptin) 100 mg daily, no side effects.', 'HbA1c 7.3%.', 'Continue metformin 1000 mg BID and Januvia 100 mg daily.'], 'none'],
  ['2024-10-15', ['HbA1c 7.4%. Holidays coming; reviewed plate method.', 'Continue current regimen.'], 'none'],
  ['2025-02-11', ['Gap in Januvia Dec 2024 to Jan 2025 because of cost after insurance change. Restarted this month at Sunbelt ($142.00 for 30 days); switching to MedPost mail order 90-day supply.', 'HbA1c 7.9%.', 'If A1c is still over 8 in April, will start basal insulin.'], 'Restarted Januvia after a gap'],
  ['2025-05-06', ['HbA1c 8.1% despite metformin and Januvia.', 'Start Lantus (insulin glargine) 10 units at bedtime. Increase by 2 units every 3 days until fasting sugar is under 130, max 14 units.', 'Insulin pen teaching done with nurse. Pen needles 32G 4 mm sent to MedPost.', 'Hypoglycemia teaching: if sugar under 70, take 4 glucose tablets and recheck in 15 minutes.'], 'Started Lantus (insulin glargine) 10 units at bedtime, up to 14 units', 'A1c 8.1'],
  ['2025-08-28', ['ER visit 08/23/2025 for low blood sugar (48 mg/dL) after skipping dinner. Was on Lantus 14 units.', 'Decrease Lantus to 12 units at bedtime. Never skip dinner after insulin.', 'Glucose tablets in purse and car.'], 'Lantus lowered from 14 to 12 units', 'Low blood sugar after skipped dinner'],
  ['2025-12-09', ['No lows since August. Fasting 110-135.', 'HbA1c 7.2%.', 'Continue Lantus 12 units, Januvia 100 mg, metformin 1000 mg BID.'], 'none'],
  ['2026-04-21', ['HbA1c 6.9%, first time under 7.', 'Continue current regimen.'], 'none'],
  ['2026-08-18', ['HbA1c 7.0%. Stable.', 'Discussed continuous glucose monitor; insurance requires prior authorization. Will submit.'], 'none'],
  ['2026-12-08', ['HbA1c 6.8% on 11/03/2026. Excellent.', 'Continue Lantus 12 units at bedtime, Januvia 100 mg daily, metformin 1000 mg BID.', 'CGM prior authorization denied by Harborview; appeal letter sent.', 'Return in 4 months.'], 'none'],
];
export const ENDO_VISITS = ENDO.map((e) => e[0]);
for (const [d, plan, changes, found] of ENDO) {
  const text = [
    'COASTAL ENDOCRINE ASSOCIATES',
    '4500 Tamarind Blvd Suite 310, West Palm Beach, FL 33409  Phone (561) 555-0167',
    `Endocrinology ${d === '2024-02-06' ? 'Consultation' : 'Progress Note'}`,
    `Patient: Rosa Delgado  DOB 05/06/1972  Date of service: ${us(d)}`,
    'Provider: Grace Okafor, MD',
    d === '2024-02-06' ? 'Referring provider: Anita Patel MD' : 'PCP: Anita Patel MD',
    '',
    'HPI: 54 yo woman with type 2 diabetes since 2021, hypertension, hyperlipidemia.'.replace('54', String(+d.slice(0, 4) - 1972)),
    '',
    'Medications reviewed:',
    ...medLines(addDays(d, -1), false),
    '',
    `Vitals: BP ${bpFor(d)}, weight ${Math.round(190 - (+d.slice(0, 4) - 2024) * 4 + int(-2, 2))} lb`,
    '',
    'Assessment/Plan:',
    ...plan.map((p, j) => `${j + 1}. ${p}`),
    '',
    `Grace Okafor, MD  ${us(d)}`,
  ].join('\n');
  const docId = doc(`doc-visit-endo-${d}`, d, text, { kind: 'visit_notes', subkind: 'visit_notes', title: `Endocrinology note ${us(d)}`, origin: 'files', mime: 'application/pdf', source: 'other' });
  put('contact_events', d, { id: `ev-endo-${d}`, contact_id: CC.okafor, kind: 'visit', at: ms(d, 15), document_id: docId, reason: 'diabetes', state: 'done', cost_cents: d >= '2025-01-01' ? 7500 : 5000 });
  put('visit_summaries', d, { id: `vs-endo-${d}`, visited_on: d, doctor: 'Dr. Grace Okafor', summary: plan.join(' '), found: found ?? null, med_changes: changes === 'none' ? null : changes, follow_up: 'Return in 4 months', event_id: `ev-endo-${d}`, source: 'other', source_detail: 'visit_notes' });
  prov('visit_summaries', `vs-endo-${d}`, docId, plan[0], 'summary');
}
prov('medications', 'med-sitagliptin', 'doc-visit-endo-2024-02-06', 'Start Januvia (sitagliptin) 100 mg once daily.', 'started_on');
prov('medications', 'med-glargine', 'doc-visit-endo-2025-05-06', 'Start Lantus (insulin glargine) 10 units at bedtime.', 'started_on');
prov('medications', 'med-glargine', 'doc-visit-endo-2025-08-28', 'Decrease Lantus to 12 units at bedtime.', 'dose_text');
prov('medications', 'med-pen-needles', 'doc-visit-endo-2025-05-06', 'Pen needles 32G 4 mm sent to MedPost.', 'started_on');
put('care_orders', '2026-08-18', { id: 'ord-cgm', kind: 'prior_auth', what: 'Continuous glucose monitor prior authorization', from_contact_id: CC.okafor, to_text: 'Harborview Health', ordered_on: '2026-08-18', state: 'denied', visit_summary_id: 'vs-endo-2026-08-18' });

/* ================================================================== EYE EXAMS */
const EYE: [string, string, string][] = [
  ['2022-05-19', 'No diabetic retinopathy in either eye. No macular edema.', 'Return in 1 year for dilated exam.'],
  ['2023-05-23', 'No diabetic retinopathy OU. Early cataract changes, not visually significant.', 'Return in 1 year.'],
  ['2024-05-21', 'No diabetic retinopathy OU. Mild nuclear sclerosis OU, stable.', 'Return in 1 year.'],
  ['2025-06-03', 'Mild nonproliferative diabetic retinopathy, right eye (a few microaneurysms). Left eye: no retinopathy. No macular edema either eye.', 'Return in 6 months. Better sugar and blood pressure control lowers the chance it gets worse.'],
  ['2025-12-02', 'Mild nonproliferative diabetic retinopathy right eye, unchanged since June. No macular edema.', 'Return in 6 months.'],
  ['2026-05-19', 'Mild nonproliferative diabetic retinopathy right eye, stable for one year. No macular edema. Left eye normal. Glasses prescription updated.', 'Return in 1 year for dilated eye exam, sooner if vision changes.'],
];
export const EYE_VISITS = EYE.map((e) => e[0]);
for (const [d, impression, plan] of EYE) {
  const va = pick(['20/25', '20/30', '20/25-2']);
  const text = [
    'CLEARVIEW EYE CENTER',
    'Daniel Kim, MD - Comprehensive Ophthalmology',
    '2210 Lantana Ridge Rd, Lake Worth, FL 33461  (561) 555-0123',
    `DIABETIC EYE EXAM REPORT  Date: ${us(d)}`,
    'Patient: Rosa Delgado   DOB: 05/06/1972',
    'Referring/PCP: ' + (d < '2023-07-01' ? 'Miguel Ruiz, MD' : 'Anita Patel, MD'),
    `Visual acuity (cc): OD ${va}  OS 20/25`,
    `IOP: OD ${int(14, 18)}  OS ${int(14, 18)} mmHg`,
    'Pupils dilated with tropicamide 1% / phenylephrine 2.5%',
    'Dilated fundus exam:',
    `IMPRESSION: ${impression}`,
    `PLAN: ${plan}`,
    `A copy of this report was sent to your primary care doctor.`,
    `Daniel Kim, MD  ${us(d)}`,
  ].join('\n');
  const docId = doc(`doc-visit-eye-${d}`, d, text, { kind: 'visit_notes', subkind: 'visit_notes', title: `Eye exam report ${us(d)}`, origin: 'camera', source: 'photo' });
  put('contact_events', d, { id: `ev-eye-${d}`, contact_id: CC.kim, kind: 'visit', at: ms(d, 16), document_id: docId, reason: 'diabetic eye exam', state: 'done', cost_cents: 5000 });
  put('visit_summaries', d, { id: `vs-eye-${d}`, visited_on: d, doctor: 'Dr. Daniel Kim', summary: `${impression} ${plan}`, found: impression, follow_up: plan, event_id: `ev-eye-${d}`, source: 'photo' });
  prov('visit_summaries', `vs-eye-${d}`, docId, `IMPRESSION: ${impression}`, 'found');
}
prov('conditions', 'cond-npdr', 'doc-visit-eye-2025-06-03', 'Mild nonproliferative diabetic retinopathy, right eye', 'label');

/* ================================================================== ER visit + discharge */
const ER_D = '2025-08-23';
const erText = `ST. LUCIA REGIONAL MEDICAL CENTER - EMERGENCY DEPARTMENT
1 Lucia Way, West Palm Beach, FL 33407   (561) 555-0100
ED PHYSICIAN NOTE
Patient: DELGADO, ROSA M  MRN: SL0098812  DOB: 05/06/1972
Arrival: 08/23/2025 21:42 by EMS   Attending: Samuel Ortiz, MD
CHIEF COMPLAINT: Low blood sugar, confusion
HPI: 53 yo F with type 2 diabetes on insulin glargine 14 units nightly, metformin, sitagliptin. Skipped dinner after taking her evening insulin. Son found her sweaty and confused. EMS fingerstick glucose 48 mg/dL; given oral glucose gel en route.
ROS: No chest pain, no seizure, no fall, no head injury.
MEDICATIONS: insulin glargine 14 units qhs, metformin 1000 mg BID, sitagliptin 100 mg daily, losartan 50 mg daily, atorvastatin 40 mg qhs, aspirin 81 mg
ALLERGIES: Sulfa (rash), lisinopril (cough)
EXAM: BP 118/72, HR 96, afebrile. Alert and oriented x3 after glucose.
ED COURSE: Repeat glucose 112 at 22:10, 138 at 23:15 after sandwich and juice. Observed 3 hours, no recurrence.
LABS: Glucose (POC) 48 mg/dL (EMS), 112 mg/dL, 138 mg/dL. BMP otherwise normal.
DIAGNOSIS: Hypoglycemia due to insulin, with missed meal (E11.649)
DISPOSITION: Discharged home with son 08/24/2025 01:05 in stable condition.`;
const erDoc = doc('doc-er-2025-08-23', '2025-08-24', erText, { kind: 'visit_notes', subkind: 'visit_notes', title: 'ER physician note St. Lucia 08/23/2025', origin: 'files', mime: 'application/pdf', source: 'other' });
const dcText = `ST. LUCIA REGIONAL MEDICAL CENTER
DISCHARGE INSTRUCTIONS / AFTER VISIT SUMMARY
Patient: Rosa M Delgado   Visit date: 08/23/2025   Discharged: 08/24/2025
You were seen for: LOW BLOOD SUGAR (HYPOGLYCEMIA)
What happened: Your blood sugar dropped to 48 after you took your insulin and skipped dinner.
Medicine changes:
- Insulin glargine (Lantus): LOWER your dose from 14 units to 12 units at bedtime until you see your endocrinologist.
- NEW: Glucose tablets 4 g. If your sugar is under 70, chew 4 tablets, wait 15 minutes, check again.
Keep taking: metformin 1000 mg twice a day, sitagliptin (Januvia) 100 mg daily, losartan 50 mg daily, atorvastatin 40 mg at bedtime.
Follow up: Call Dr. Grace Okafor (endocrinology) at (561) 555-0167 within 1 week.
Return to the ER or call 911 if: sugar stays under 70 after treatment, you pass out, have a seizure, or cannot eat or drink.
Discharging provider: Samuel Ortiz, MD`;
const dcDoc = doc('doc-discharge-2025-08-24', '2025-08-24', dcText, { kind: 'visit_notes', subkind: 'discharge', title: 'Discharge instructions St. Lucia ER', origin: 'camera', source: 'photo' });
put('contact_events', ER_D, { id: 'ev-er-2025-08-23', contact_id: CC.er, kind: 'er', at: ms(ER_D, 21, 42), end_at: ms('2025-08-24', 1, 5), document_id: erDoc, reason: 'low blood sugar', state: 'done', cost_cents: 75000 });
put('visit_summaries', '2025-08-24', {
  id: 'vs-er-2025-08-23', visited_on: ER_D, doctor: 'Dr. Samuel Ortiz (ER)', summary: 'ER visit for low blood sugar (48) after taking insulin and skipping dinner. Lantus lowered from 14 to 12 units. Glucose tablets for sugar under 70. Call endocrinology within 1 week.',
  found: 'Hypoglycemia due to insulin, with missed meal', med_changes: 'Lantus lowered from 14 to 12 units; new glucose tablets', follow_up: 'Call Dr. Okafor within 1 week', event_id: 'ev-er-2025-08-23', source: 'photo',
});
prov('visit_summaries', 'vs-er-2025-08-23', dcDoc, 'Your blood sugar dropped to 48 after you took your insulin and skipped dinner.', 'summary');
prov('visit_summaries', 'vs-er-2025-08-23', erDoc, 'DIAGNOSIS: Hypoglycemia due to insulin, with missed meal (E11.649)', 'found');
prov('medications', 'med-glucose-tabs', dcDoc, 'NEW: Glucose tablets 4 g.', 'started_on');
put('procedures', '2025-08-24', { id: 'proc-er-2025-08-23', name: 'Emergency room visit: low blood sugar', kind: 'er', done_on: ER_D, end_on: '2025-08-24', facility: 'St. Lucia Regional Medical Center', reason: 'hypoglycemia', source: 'photo' });
prov('procedures', 'proc-er-2025-08-23', erDoc, 'Arrival: 08/23/2025 21:42 by EMS', 'done_on');
put('lab_results', '2025-08-24', { id: 'lr-glu-er-2025-08-23', test_key: 'glu', name: 'Glucose (POC)', value: 48, value_text: '48', unit: 'mg/dL', flag: 'L', flag_text: 'Low', observed_on: ER_D, source: 'other', source_detail: 'er_note', lab_note: 'fingerstick by EMS' });
prov('lab_results', 'lr-glu-er-2025-08-23', erDoc, 'EMS fingerstick glucose 48 mg/dL', 'value');

/* ================================================================== PHARMACY: receipts, bottles, prescriptions, prices */
const RX = {
  met500: '6104412', met1000s: '6219087', lis: '5933120', los: '6340211', ator: '6025548', jan: '6288810', // Sunbelt
  met1000m: 'MP-7720145', losm: 'MP-7720146', atorm: 'MP-7720147', janm: 'MP-7720148', lantm: 'MP-7781203', needm: 'MP-7781204', // MedPost
};
const SUNBELT_LABEL: Record<string, string> = {
  'med-metformin500': 'METFORMIN HCL 500MG TAB',
  'med-metformin1000': 'METFORMIN HCL 1000MG TAB',
  'med-lisinopril': 'LISINOPRIL 20MG TAB',
  'med-losartan': 'LOSARTAN POTASSIUM 50MG TAB',
  'med-atorvastatin': 'ATORVASTATIN CALCIUM 40MG TAB',
  'med-sitagliptin': 'JANUVIA 100MG TAB',
};
const sunRx = (m: string) => ({ 'med-metformin500': RX.met500, 'med-metformin1000': RX.met1000s, 'med-lisinopril': RX.lis, 'med-losartan': RX.los, 'med-atorvastatin': RX.ator, 'med-sitagliptin': RX.jan })[m]!;
const qtyOf = (m: string) => (m.startsWith('med-metformin') ? 60 : 30);
const sunCopay = (m: string, d: string) => (m === 'med-sitagliptin' ? (d >= '2025-01-01' ? 14200 : 4500) : d >= '2025-01-01' ? 1000 : m === 'med-atorvastatin' ? 800 : 500);
export const RECEIPT_DOCS: string[] = [];
const fillsByMed = new Map<string, { d: string; doc: string; copay: number; pharmacy: string }[]>();
const noteFill = (m: string, d: string, docId: string, copay: number, pharmacy: string) => fillsByMed.set(m, [...(fillsByMed.get(m) ?? []), { d, doc: docId, copay, pharmacy }]);
// Monthly pickups at Sunbelt, Jan 2022 to Feb 2025
for (let y = 2022, mo = 1; y < 2025 || (y === 2025 && mo <= 2); mo === 12 ? (y++, (mo = 1)) : mo++) {
  const d = `${y}-${String(mo).padStart(2, '0')}-${String(int(3, 9)).padStart(2, '0')}`;
  const meds = medOn(d).filter((m) => SUNBELT_LABEL[m.id]);
  const lines: string[] = [];
  let total = 0;
  const skipped: string[] = [];
  for (const m of meds) {
    // Dec 2024 and Jan 2025: Januvia left at the counter (too expensive)
    if (m.id === 'med-sitagliptin' && (d.startsWith('2024-12') || d.startsWith('2025-01'))) {
      skipped.push(`RX ${sunRx(m.id)} ${SUNBELT_LABEL[m.id]} QTY 30  ${money(d.startsWith('2025') ? 14200 : 4500)}  NOT PICKED UP - RETURNED TO STOCK`);
      continue;
    }
    const c = sunCopay(m.id, d);
    total += c;
    lines.push(`RX ${sunRx(m.id)} ${SUNBELT_LABEL[m.id]}`, `   QTY ${qtyOf(m.id)}  ${m.id === 'med-sitagliptin' ? 'BRAND' : 'GENERIC'}  INS PAID  YOUR COPAY ${money(c)}`);
  }
  const docId = `doc-receipt-sunbelt-${d}`;
  const text = [
    'SUNBELT PHARMACY #212',
    '4410 PALM CREST BLVD',
    'ROYAL PALM BEACH FL 33411',
    '(561) 555-0176',
    `${us2(d)} ${int(10, 19)}:${String(int(0, 59)).padStart(2, '0')}  REG 2  TRN ${int(1000, 9999)}`,
    'PATIENT: DELGADO, ROSA',
    `INSURANCE: ${d >= '2025-01-01' ? 'HARBORVIEW HEALTH' : 'SEABRIGHT HEALTH PLAN'}`,
    ...lines,
    ...skipped,
    `RX TOTAL ${money(total)}`,
    `VISA ****${pick(['4417', '4417', '0932'])}  ${money(total)}`,
    'THANK YOU FOR CHOOSING SUNBELT',
    'RETURN POLICY: PRESCRIPTIONS CANNOT BE RETURNED',
  ].join('\n');
  doc(docId, d, text, { kind: 'bill', subkind: 'bill', title: `Sunbelt Pharmacy receipt ${us(d)}`, origin: 'camera', source: 'photo' });
  RECEIPT_DOCS.push(docId);
  for (const m of meds) if (!skipped.some((s) => s.includes(SUNBELT_LABEL[m.id]))) noteFill(m.id, d, docId, sunCopay(m.id, d), CC.sunbelt);
  put('contact_events', d, { id: `ev-fill-${d}`, contact_id: CC.sunbelt, kind: 'fill', at: ms(d, 17), cost_cents: total, document_id: docId });
}
// MedPost 90-day shipments, Mar 2025 to Dec 2026
const MP: Record<string, [string, string, number, number]> = {
  'med-metformin1000': [RX.met1000m, 'METFORMIN HCL 1000 MG TABLET', 180, 300],
  'med-losartan': [RX.losm, 'LOSARTAN POTASSIUM 50 MG TABLET', 90, 900],
  'med-atorvastatin': [RX.atorm, 'ATORVASTATIN CALCIUM 40 MG TABLET', 90, 900],
  'med-sitagliptin': [RX.janm, 'JANUVIA 100 MG TABLET (SITAGLIPTIN)', 90, 12000],
  'med-glargine': [RX.lantm, 'LANTUS SOLOSTAR 100 UNIT/ML PEN (INSULIN GLARGINE) 15 ML', 3, 10500],
  'med-pen-needles': [RX.needm, 'PEN NEEDLE 32G X 4MM', 100, 1500],
};
for (const d of ['2025-03-10', '2025-06-09', '2025-09-08', '2025-12-08', '2026-03-09', '2026-06-08', '2026-09-08', '2026-12-07']) {
  const meds = medOn(d).filter((m) => MP[m.id]);
  let total = 0;
  const lines: string[] = [];
  for (const m of meds) {
    const [rx, label, q, c] = MP[m.id];
    total += c;
    lines.push(`${rx}  ${label}`, `  Qty: ${q}   Days supply: 90   Prescriber: ${m.prescriber === CC.okafor ? 'OKAFOR, GRACE' : 'PATEL, ANITA'}   Your cost: ${money(c)}`);
    noteFill(m.id, d, `doc-mailorder-${d}`, c, CC.medpost);
  }
  const text = [
    'MedPost Mail Pharmacy',
    'PACKING SLIP / RECEIPT',
    `Order #: MP${int(10000000, 99999999)}   Ship date: ${us(d)}`,
    'Ship to: ROSA DELGADO, 77 SANDPIPER LN, ROYAL PALM BEACH FL 33411',
    'Plan: HARBORVIEW HEALTH SILVER 4200 HMO',
    'Items in this shipment:',
    ...lines,
    `Order total charged to card on file: ${money(total)}`,
    'Questions? Call 1-800-555-0155, 24 hours a day. Refill online at medpost.example',
    meds.some((m) => m.id === 'med-glargine') ? 'REFRIGERATE INSULIN ON ARRIVAL. Shipped with cold pack.' : '',
  ].filter(Boolean).join('\n');
  const docId = doc(`doc-mailorder-${d}`, addDays(d, 3), text, { kind: 'bill', subkind: 'bill', title: `MedPost packing slip ${us(d)}`, origin: 'camera', source: 'photo' });
  RECEIPT_DOCS.push(docId);
  put('contact_events', d, { id: `ev-fill-${d}`, contact_id: CC.medpost, kind: 'fill', at: ms(d, 10), cost_cents: total, document_id: docId, kind_detail: 'mail order' });
}
prov('care_contacts', CC.medpost, 'doc-mailorder-2025-03-10', 'MedPost Mail Pharmacy', 'name');

// Prescriptions
const RXROWS: [string, string, string, string, string, string, number, string, string | null][] = [
  // id, med, rx_number, pharmacy, prescriber, drug_text, days, written, last filled (null: from fills)
  ['rx-met500', 'med-metformin500', RX.met500, CC.sunbelt, CC.ruiz, 'METFORMIN HCL 500MG TAB', 30, '2022-01-18', null],
  ['rx-met1000-sun', 'med-metformin1000', RX.met1000s, CC.sunbelt, CC.patel, 'METFORMIN HCL 1000MG TAB', 30, '2023-07-18', null],
  ['rx-lis', 'med-lisinopril', RX.lis, CC.sunbelt, CC.ruiz, 'LISINOPRIL 20MG TAB', 30, '2022-01-18', null],
  ['rx-los-sun', 'med-losartan', RX.los, CC.sunbelt, CC.patel, 'LOSARTAN POTASSIUM 50MG TAB', 30, '2024-04-16', null],
  ['rx-ator-sun', 'med-atorvastatin', RX.ator, CC.sunbelt, CC.ruiz, 'ATORVASTATIN CALCIUM 40MG TAB', 30, '2022-01-18', null],
  ['rx-jan-sun', 'med-sitagliptin', RX.jan, CC.sunbelt, CC.okafor, 'JANUVIA 100MG TAB', 30, '2024-02-06', null],
  ['rx-met1000-mp', 'med-metformin1000', RX.met1000m, CC.medpost, CC.patel, 'METFORMIN HCL 1000 MG TABLET', 90, '2025-01-21', null],
  ['rx-los-mp', 'med-losartan', RX.losm, CC.medpost, CC.patel, 'LOSARTAN POTASSIUM 50 MG TABLET', 90, '2025-01-21', null],
  ['rx-ator-mp', 'med-atorvastatin', RX.atorm, CC.medpost, CC.patel, 'ATORVASTATIN CALCIUM 40 MG TABLET', 90, '2025-01-21', null],
  ['rx-jan-mp', 'med-sitagliptin', RX.janm, CC.medpost, CC.okafor, 'JANUVIA 100 MG TABLET (SITAGLIPTIN)', 90, '2025-02-11', null],
  ['rx-lant-mp', 'med-glargine', RX.lantm, CC.medpost, CC.okafor, 'LANTUS SOLOSTAR 100 UNIT/ML PEN (INSULIN GLARGINE) 15 ML', 90, '2025-05-06', null],
  ['rx-need-mp', 'med-pen-needles', RX.needm, CC.medpost, CC.okafor, 'PEN NEEDLE 32G X 4MM', 90, '2025-05-06', null],
];
for (const [id, med, num, ph, by, drug, days, written] of RXROWS) {
  const fills = (fillsByMed.get(med) ?? []).filter((f) => f.pharmacy === ph);
  const last = fills[fills.length - 1];
  const ended = ph === CC.sunbelt || MEDS.find((m) => m.id === med)!.stop;
  put('prescriptions', written, {
    id, medication_id: med, rx_number: num, drug_text: drug, quantity: String(ph === CC.medpost ? MP[med][2] : qtyOf(med)), days_supply: days,
    refills_total: ph === CC.medpost ? 3 : 11, refills_left: ended ? 0 : med === 'med-sitagliptin' ? 1 : 2, written_on: written, last_filled_on: last?.d ?? null,
    expires_on: addDays(written, 365), next_fill_on: ended || !last ? null : addDays(last.d, days - 7), prescriber_id: by, pharmacy_id: ph, document_id: last?.doc ?? null,
    state: ended ? 'inactive' : 'active',
  });
  if (last) prov('prescriptions', id, last.doc, num, 'rx_number');
}
// Prices: what she paid (from receipts), plus one cash price checked
let mpN = 0;
for (const [med, fills] of fillsByMed) {
  const seen = new Set<string>();
  for (const f of fills) {
    const k = `${f.pharmacy}|${f.copay}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const id = `mp-${++mpN}`;
    put('med_prices', f.d, {
      id, medication_id: med, rxcui: MEDS.find((m) => m.id === med)!.rxcui || null, seller: f.pharmacy === CC.medpost ? 'MedPost Mail Pharmacy' : 'Sunbelt Pharmacy #212',
      kind: f.pharmacy === CC.medpost ? 'mail_order' : 'insurance', price_cents: f.copay,
      quantity_text: f.pharmacy === CC.medpost ? `${MP[med][2]} (90-day)` : `${qtyOf(med)} tablets`, checked_at: ms(f.d), source: 'photo',
    });
    const t = DOC_TEXT.get(f.doc)!;
    const q = f.pharmacy === CC.medpost ? `Your cost: ${money(f.copay)}` : `YOUR COPAY ${money(f.copay)}`;
    if (t.includes(q)) prov('med_prices', id, f.doc, q, 'price_cents');
  }
}
put('med_prices', '2026-10-02', { id: 'mp-losartan-cash', medication_id: 'med-losartan', rxcui: '979485', seller: 'Sunbelt Pharmacy #212 (discount card)', kind: 'discount_card', price_cents: 1138, quantity_text: '30 tablets', checked_at: ms('2026-10-02'), source: 'typed' });
export const PRICE_ID = (med: string, seller: 'medpost' | 'sunbelt', cents: number) =>
  KB.med_prices.find((r) => r.medication_id === med && r.price_cents === cents && (seller === 'medpost' ? r.kind === 'mail_order' : r.kind === 'insurance'))?.id ?? '';

// Pill bottle OCR (messy; some Spanish labels)
type Bottle = { d: string; med: string; text: string; quote: string; prescription?: string };
const BOTTLES: Bottle[] = [];
const ocrMess = (s: string) =>
  s.replace(/O/g, () => (rnd() < 0.08 ? '0' : 'O')).replace(/I/g, () => (rnd() < 0.06 ? '1' : 'I')).replace(/ /g, () => (rnd() < 0.04 ? '  ' : ' '));
const sunBottle = (d: string, med: string, es = false) => {
  const label = SUNBELT_LABEL[med];
  const m = MEDS.find((x) => x.id === med)!;
  const doctor = m.prescriber === CC.ruiz ? 'DR MIGUEL RUIZ' : m.prescriber === CC.okafor ? 'DR GRACE OKAFOR' : 'DR ANITA PATEL';
  const sig = es
    ? med.startsWith('med-metformin') ? 'TOME 1 TABLETA POR LA BOCA DOS VECES AL DIA CON LAS COMIDAS' : med === 'med-atorvastatin' ? 'TOME 1 TABLETA POR LA BOCA A LA HORA DE DORMIR' : 'TOME 1 TABLETA POR LA BOCA UNA VEZ AL DIA'
    : m.sig.toUpperCase();
  const text = ocrMess(
    [
      'SUNBELT PHARMACY #212 (561) 555-0176',
      '4410 PALM CREST BLVD ROYAL PALM BCH FL',
      `RX ${sunRx(med)}   ${us(d)}`,
      'ROSA DELGADO',
      sig,
      label,
      med === 'med-atorvastatin' ? 'GENERIC FOR LIPITOR' : med.startsWith('med-metformin') ? 'GENERIC FOR GLUCOPHAGE' : '',
      `QTY ${qtyOf(med)}  REFILLS ${int(1, 5)}`,
      doctor,
      `DISCARD AFTER ${us(addDays(d, 365))}`,
      es ? 'PUEDE CAUSAR MALESTAR ESTOMACAL' : pick(['TAKE WITH FOOD', 'MAY CAUSE DIZZINESS', 'DO NOT DRINK ALCOHOL']),
    ].filter(Boolean).join('\n'),
  );
  return { text, quote: `RX ${sunRx(med)}` };
};
const bottleDates: [string, string, boolean][] = [];
for (const y of [2022, 2023, 2024]) for (const med of Object.keys(SUNBELT_LABEL)) bottleDates.push([`${y}-${pick(['03', '05', '08', '10'])}-${String(int(3, 9)).padStart(2, '0')}`, med, rnd() < 0.3]);
for (const [d, med, es] of bottleDates) {
  const m = MEDS.find((x) => x.id === med)!;
  if (!(m.start <= d && (!m.stop || m.stop > d))) continue;
  const b = sunBottle(d, med, es);
  BOTTLES.push({ d, med, ...b });
}
// MedPost bottles and the insulin pen box
const mpBottle = (d: string, med: string) => {
  const [rx, label] = MP[med];
  const m = MEDS.find((x) => x.id === med)!;
  const text = [
    'MedPost Mail Pharmacy 1-800-555-0155',
    `Rx: ${rx}`,
    'DELGADO, ROSA',
    label,
    m.sig.toUpperCase(),
    `Qty: ${MP[med][2]}   Refills left: ${int(1, 3)}`,
    `Prescriber: ${m.prescriber === CC.okafor ? 'GRACE OKAFOR MD' : 'ANITA PATEL MD'}`,
    `Filled: ${us(d)}   Use by: ${us(addDays(d, 365))}`,
  ].join('\n');
  return { text: ocrMess(text), quote: `Rx: ${rx}` };
};
for (const d of ['2025-03-12', '2025-09-10', '2026-03-11', '2026-09-10']) for (const med of ['med-metformin1000', 'med-losartan', 'med-sitagliptin', 'med-atorvastatin']) BOTTLES.push({ d, med, ...mpBottle(d, med) });
for (const d of ['2025-06-11', '2026-06-10']) BOTTLES.push({ d, med: 'med-glargine', ...mpBottle(d, 'med-glargine') });
export const BOTTLE_DOCS: Record<string, string[]> = {};
for (const b of BOTTLES) {
  const id = `doc-bottle-${b.med.replace('med-', '')}-${b.d}`;
  doc(id, b.d, b.text, { kind: 'pill_bottle', subkind: 'pill_bottle', title: 'Pill bottle', origin: 'camera', source: 'photo' });
  BOTTLE_DOCS[b.med] = [...(BOTTLE_DOCS[b.med] ?? []), id];
  if (b.text.includes(b.quote)) prov('medications', b.med, id, b.quote, 'rx_number');
}
// the duplicate metformin row comes from this bottle
const dupBottle = `MedPost Mail Pharmacy 1-800-555-0155
Rx: ${RX.met1000m}
DELGADO, ROSA
METFORMIN HCL 1000MG TAB
TAKE 1 TABLET BY MOUTH TWICE DAILY WITH MEALS
Qty: 180   Refills left: 3
Prescriber: ANITA PATEL MD
Filled: 03/10/2025`;
doc('doc-bottle-metformin-dup-2025-03-14', '2025-03-14', dupBottle, { kind: 'pill_bottle', subkind: 'pill_bottle', title: 'Pill bottle', origin: 'camera', source: 'photo' });
prov('medications', 'med-metformin1000-bottle', 'doc-bottle-metformin-dup-2025-03-14', 'METFORMIN HCL 1000MG TAB', 'raw_text');

/* ================================================================== INSURANCE: cards, EOBs, bills */
const cardEmp = `SEABRIGHT HEALTH PLAN
PPO 1500
Member: ROSA M DELGADO
Member ID: SBH447100982
Group: PCS-20410  Palm County Schools
RxBIN 019876  RxPCN SBRX  RxGRP PCSRX
Copays: PCP $25  Specialist $50  ER $250
Member services 1-800-555-0161`;
doc('doc-card-seabright-2022', '2022-01-06', cardEmp, { kind: 'insurance_card', subkind: 'insurance_card', title: 'Insurance card (Seabright)', origin: 'camera', source: 'photo' });
prov('coverages', 'cov-employer', 'doc-card-seabright-2022', 'Member ID: SBH447100982', 'member_id');
const cardMkt = `HARBORVIEW HEALTH
Silver 4200 HMO  |  Marketplace plan 2025
Member Name: ROSA DELGADO
Member ID: HVH882139070
Effective: 01/01/2025
PCP: ANITA PATEL MD
RxBIN 610455  RxPCN HVRX  RxGrp HVSILV
Copay: PCP $40 / Specialist $75 / Urgent Care $75 / ER $750 after deductible`;
doc('doc-card-harborview-front-2025', '2025-01-03', cardMkt, { kind: 'insurance_card', subkind: 'insurance_card', title: 'Insurance card front (Harborview)', origin: 'camera', source: 'photo' });
const cardMktBack = `Members: 1-888-555-0172  (TTY 711)
Nurse line 24/7: 1-888-555-0173
Pharmacy help: 1-888-555-0174
Mail order: MedPost Mail Pharmacy 1-800-555-0155
Submit claims to: Harborview Health Claims, PO Box 5500, Tampa FL 33601
This card does not guarantee coverage.`;
doc('doc-card-harborview-back-2025', '2025-01-03', cardMktBack, { kind: 'insurance_card', subkind: 'insurance_card_back', title: 'Insurance card back (Harborview)', origin: 'camera', source: 'photo' });
prov('coverages', 'cov-marketplace', 'doc-card-harborview-front-2025', 'Member ID: HVH882139070', 'member_id');
prov('coverages', 'cov-marketplace', 'doc-card-harborview-front-2025', 'Effective: 01/01/2025', 'start_on');
const vaCard = `U.S. DEPARTMENT OF VETERANS AFFAIRS
VETERAN HEALTH IDENTIFICATION CARD
ROSA M DELGADO
ARMY  1991-1995
Member ID 1094471902V
Patient Type: SC/Priority Group 5`;
doc('doc-card-va', '2022-06-15', vaCard, { kind: 'insurance_card', subkind: 'id_card', title: 'VA health card', origin: 'camera', source: 'photo' });
prov('coverages', 'cov-va', 'doc-card-va', 'VETERAN HEALTH IDENTIFICATION CARD', 'kind');
// Coverage change letter
const termLetter = `Seabright Health Plan
Notice of Coverage Termination
Date: 11/20/2024
Dear Rosa M Delgado,
Your coverage under the Seabright PPO 1500 (Palm County Schools) plan will end on 12/31/2024 because your employment status changed.
You may be eligible for COBRA continuation coverage or a Marketplace plan. Open enrollment at HealthCare.gov runs through 01/15/2025.
Member ID: SBH447100982`;
doc('doc-letter-seabright-term-2024', '2024-11-22', termLetter, { kind: 'other', subkind: 'pdf', title: 'Seabright coverage termination letter', origin: 'mail', source: 'other', mime: 'application/pdf', received: '2024-11-20' });
prov('coverages', 'cov-employer', 'doc-letter-seabright-term-2024', 'will end on 12/31/2024', 'end_on');

// EOBs and bills
type Claim = { d: string; prov: string; provName: string; what: string; billed: number; allowed: number; paid: number; owe: number; ev: string };
const CLAIMS: Claim[] = [];
for (const d of PCP_VISITS.filter((x) => x >= '2024-01-01')) CLAIMS.push({ d, prov: CC.patel, provName: 'ANITA PATEL MD', what: 'Office visit, established patient (99214)', billed: 24500, allowed: 13200, paid: d >= '2025-01-01' ? 9200 : 10700, owe: d >= '2025-01-01' ? 4000 : 2500, ev: `ev-pcp-${d}` });
for (const d of ENDO_VISITS.filter((x) => x >= '2024-06-01')) CLAIMS.push({ d, prov: CC.okafor, provName: 'GRACE OKAFOR MD', what: 'Specialist office visit (99214)', billed: 31000, allowed: 17800, paid: d >= '2025-01-01' ? 10300 : 12800, owe: d >= '2025-01-01' ? 7500 : 5000, ev: `ev-endo-${d}` });
CLAIMS.push({ d: ER_D, prov: CC.er, provName: 'ST LUCIA REGIONAL MEDICAL CENTER', what: 'Emergency department visit, level 4 (99284)', billed: 384200, allowed: 162000, paid: 87000, owe: 75000, ev: 'ev-er-2025-08-23' });
for (const d of EYE_VISITS) CLAIMS.push({ d, prov: CC.kim, provName: 'DANIEL KIM MD', what: 'Eye exam with dilation (92014)', billed: 21000, allowed: 11800, paid: d >= '2025-01-01' ? 6800 : 9300, owe: 5000 > 0 ? (d >= '2025-01-01' ? 5000 : 2500) : 0, ev: `ev-eye-${d}` });
export const EOB_DOCS: Record<string, string> = {};
export const BILL_DOCS: Record<string, string> = {};
for (const c of CLAIMS) {
  if (addDays(c.d, 24) > KB_TODAY) continue; // the EOB has not come yet
  const payer = c.d >= '2025-01-01' ? 'HARBORVIEW HEALTH' : 'SEABRIGHT HEALTH PLAN';
  const claimNo = `${c.d >= '2025-01-01' ? 'HV' : 'SB'}${int(100000000, 999999999)}`;
  const eobText = [
    payer,
    'EXPLANATION OF BENEFITS - THIS IS NOT A BILL',
    `Statement date: ${us(addDays(c.d, 21))}`,
    `Member: ROSA DELGADO   Member ID: ${c.d >= '2025-01-01' ? 'HVH882139070' : 'SBH447100982'}`,
    `Claim number: ${claimNo}`,
    `Provider: ${c.provName}`,
    `Date of service: ${us(c.d)}`,
    `Service: ${c.what}`,
    `Amount billed: ${money(c.billed)}`,
    `Plan discount: ${money(c.billed - c.allowed)}`,
    `Allowed amount: ${money(c.allowed)}`,
    `Plan paid: ${money(c.paid)}`,
    `Your share (copay/deductible): ${money(c.owe)}`,
    c.prov === CC.er ? 'Your ER copay of $750.00 applies after deductible was met.' : 'Remark: Copay applied.',
    `Questions? Call member services ${c.d >= '2025-01-01' ? '1-888-555-0172' : '1-800-555-0161'}.`,
  ].join('\n');
  const eobId = doc(`doc-eob-${c.prov.replace('cc-', '')}-${c.d}`, addDays(c.d, 24), eobText, { kind: 'bill', subkind: 'eob', title: `EOB ${payer.toLowerCase()} ${us(c.d)}`, origin: 'mail', source: 'other', mime: 'application/pdf', received: addDays(c.d, 21) });
  EOB_DOCS[c.d + c.prov] = eobId;
  const eobRow = `eob-${c.prov.replace('cc-', '')}-${c.d}`;
  put('bills', addDays(c.d, 24), {
    id: eobRow, kind: 'eob', from_contact_id: c.prov, from_text: c.provName, service_on: c.d, statement_on: addDays(c.d, 21), billed_cents: c.billed, insurance_paid_cents: c.paid,
    adjustment_cents: c.billed - c.allowed, you_owe_cents: c.owe, state: 'info', event_id: c.ev, coverage_id: c.d >= '2025-01-01' ? 'cov-marketplace' : 'cov-employer', document_id: eobId,
  });
  prov('bills', eobRow, eobId, `Your share (copay/deductible): ${money(c.owe)}`, 'you_owe_cents');
  // A bill from the provider for the bigger ones (ER, specialist) and every other PCP visit
  if ((c.prov === CC.er || c.prov === CC.okafor || c.prov === CC.kim) && addDays(c.d, 38) <= KB_TODAY) {
    const acct = `${int(1000000, 9999999)}`;
    const due = addDays(c.d, 60);
    const billText = [
      c.provName === 'ST LUCIA REGIONAL MEDICAL CENTER' ? 'St. Lucia Regional Medical Center - Patient Financial Services' : c.prov === CC.okafor ? 'Coastal Endocrine Associates - Billing Office' : 'Clearview Eye Center - Billing',
      `Statement date: ${us(addDays(c.d, 35))}   Account #: ${acct}`,
      'Patient: Rosa Delgado',
      `Date of service: ${us(c.d)}  ${c.what}`,
      `Total charges: ${money(c.billed)}`,
      `Insurance payments and adjustments: -${money(c.billed - c.owe)}`,
      `AMOUNT DUE: ${money(c.owe)}`,
      `Please pay by: ${us(due)}`,
      'Pay online, by phone at (561) 555-0108, or mail a check. Ask about payment plans and financial assistance.',
    ].join('\n');
    const billId = doc(`doc-bill-${c.prov.replace('cc-', '')}-${c.d}`, addDays(c.d, 38), billText, { kind: 'bill', subkind: 'bill', title: `Bill ${c.provName.toLowerCase()} ${us(c.d)}`, origin: 'camera', source: 'photo' });
    BILL_DOCS[c.d + c.prov] = billId;
    const paid = c.d < '2026-10-01';
    put('bills', addDays(c.d, 38), {
      id: `bill-${c.prov.replace('cc-', '')}-${c.d}`, kind: 'bill', from_contact_id: c.prov, from_text: c.provName, account_number: acct, service_on: c.d, statement_on: addDays(c.d, 35), due_on: due,
      billed_cents: c.billed, insurance_paid_cents: c.paid, adjustment_cents: c.billed - c.allowed, you_owe_cents: c.owe, paid_cents: paid ? c.owe : 0, state: paid ? 'paid' : 'owed',
      event_id: c.ev, coverage_id: c.d >= '2025-01-01' ? 'cov-marketplace' : 'cov-employer', eob_id: eobRow, document_id: billId,
    });
    prov('bills', `bill-${c.prov.replace('cc-', '')}-${c.d}`, billId, `AMOUNT DUE: ${money(c.owe)}`, 'you_owe_cents');
  }
}
// ER payment plan letter
doc('doc-letter-er-payment-plan', '2025-11-03', `St. Lucia Regional Medical Center
Patient Financial Services
11/01/2025
Dear Rosa Delgado,
Thank you for setting up a payment plan for account ending ${KB.bills.find((b) => b.id === 'bill-er-2025-08-23')!.account_number.slice(-4)}.
Balance: $750.00. Monthly payment: $125.00 for 6 months, starting 11/15/2025.`, { kind: 'bill', subkind: 'bill', title: 'ER payment plan letter', origin: 'mail', source: 'other', received: '2025-11-01' });

/* ================================================================== VACCINES */
const VAX: [string, string, string, string][] = [
  // id, name, date, where
  ['vx-flu-2022', 'Influenza (flu) vaccine', '2022-10-04', 'VA'],
  ['vx-covid-2022', 'COVID-19 vaccine, bivalent booster', '2022-11-15', 'VA'],
  ['vx-flu-2023', 'Influenza (flu) vaccine', '2023-10-10', 'Sunbelt'],
  ['vx-covid-2023', 'COVID-19 vaccine 2023-2024', '2023-10-10', 'Sunbelt'],
  ['vx-shingrix-1', 'Zoster recombinant (Shingrix), dose 1', '2024-06-12', 'VA'],
  ['vx-shingrix-2', 'Zoster recombinant (Shingrix), dose 2', '2024-09-11', 'VA'],
  ['vx-flu-2024', 'Influenza (flu) vaccine', '2024-10-08', 'VA'],
  ['vx-pcv20', 'Pneumococcal conjugate (PCV20)', '2025-06-18', 'VA'],
  ['vx-flu-2025', 'Influenza (flu) vaccine', '2025-10-14', 'Quest'],
  ['vx-flu-2026', 'Influenza (flu) vaccine', '2026-11-10', 'Palm Crest'],
];
for (const [id, name, d] of VAX) put('vaccines', d, { id, name, given_on: d, dose_number: id === 'vx-shingrix-2' ? 2 : id === 'vx-shingrix-1' ? 1 : null, series_doses: id.startsWith('vx-shingrix') ? 2 : null, source: 'other', source_detail: 'blue_button' });
put('vaccines', '2025-08-25', { person_id: LEO, id: 'vx-leo-tdap', name: 'Tdap vaccine', given_on: '2025-08-25' });
put('vaccines', '2025-08-25', { person_id: LEO, id: 'vx-leo-hpv1', name: 'HPV vaccine, dose 1', given_on: '2025-08-25', dose_number: 1, series_doses: 2 });
put('vaccines', '2026-10-06', { person_id: LEO, id: 'vx-leo-flu-2026', name: 'Influenza (flu) vaccine', given_on: '2026-10-06' });

/* ================================================================== VA BLUE BUTTON (long) */
export const VA_DRAWS: [string, number, number][] = [
  ['2022-06-15', 8.5, 121], ['2023-06-14', 8.1, 101], ['2024-06-12', 7.2, 90], ['2025-06-18', 7.8, 86], ['2026-06-17', 6.9, 77],
];
export const BB = 'doc-va-bluebutton';
function blueButton(): string {
  const L: string[] = [];
  const bar = '-'.repeat(80);
  const dbl = '='.repeat(80);
  const sec = (t: string) => L.push('', dbl, ` ${t}`, dbl, '');
  L.push(bar, '                          My HealtheVet', '                  Personal Health Information', bar, '', '                    ***** CONFIDENTIAL *****', '');
  L.push('Name: DELGADO, ROSA M', 'Date of Birth: 06 May 1972', 'Report Date: 01 Dec 2026 @ 1012', 'Date Range: 01 Jan 2022 to 01 Dec 2026', '');
  L.push('This report contains the information you selected to download from My HealtheVet.', 'The information in this report is CONFIDENTIAL and is intended only for the person named above.', 'Information from your VA health record is current as of the report date.', '');
  L.push('Report Includes:', '  * Demographics', '  * VA Allergies', '  * VA Medication History', '  * VA Problem List', '  * VA Laboratory Results', '  * VA Vitals and Readings', '  * Self Reported Blood Pressure', '  * VA Immunizations', '  * VA Appointments (Past and Future)', '  * VA Notes');
  // Demographics
  sec('DEMOGRAPHICS');
  L.push('Source: VA', 'Last Updated: 14 Jun 2026', '', 'First Name: ROSA', 'Middle Name: MARIA', 'Last Name: DELGADO', 'Gender: Female', 'Date of Birth: 06 May 1972', 'Marital Status: Divorced', 'Religion: Catholic', 'Primary Language: English', 'Other Languages: Spanish', '');
  L.push('PERMANENT ADDRESS', 'Street: 77 SANDPIPER LN', 'City: ROYAL PALM BEACH', 'State: FL', 'Zip: 33411', 'Home Phone: (561) 555-0174', 'Cell Phone: (561) 555-0175', '');
  L.push('ELIGIBILITY', 'Primary Eligibility: SC LESS THAN 50%', 'Enrollment Priority: GROUP 5', 'Service Branch: ARMY', 'Service Dates: 1991 - 1995', 'Combat Veteran: NO', '');
  L.push('EMERGENCY CONTACT', 'Name: DELGADO, CARMEN (SISTER)', 'Phone: (561) 555-0177', '');
  L.push('PRIMARY CARE TEAM', 'Facility: GULF PALMS VA CLINIC (548GP)', 'Provider: BRENNAN, HAROLD MD', 'Team: PACT GREEN 2', 'Team Phone: (561) 555-0199');
  // Allergies
  sec('VA ALLERGIES');
  L.push('Allergy Name: SULFAMETHOXAZOLE', 'Date Entered: 15 Jun 2022', 'Reaction: RASH', 'Allergy Type: DRUG', 'Location: GULF PALMS VA CLINIC', 'Observed/Historical: HISTORICAL', 'Comments: Patient reports rash as a teenager with Bactrim.', '');
  L.push('Allergy Name: LISINOPRIL', 'Date Entered: 12 Jun 2024', 'Reaction: COUGH', 'Allergy Type: DRUG', 'Location: GULF PALMS VA CLINIC', 'Observed/Historical: HISTORICAL', 'Comments: Cough on ACE inhibitor per outside PCP. Now on losartan.');
  // Medications
  sec('VA MEDICATION HISTORY');
  L.push('Medications dispensed by VA and medications from outside providers documented by your VA care team (Non-VA).', '');
  const vamed = (name: string, status: string, sig: string, rx: string, prescriber: string, issue: string, lastFill: string, qty: string, refills: string, ph: string) =>
    L.push(`Medication: ${name}`, `Instructions: ${sig}`, `Status: ${status}`, `Prescription Number: ${rx}`, `Prescribed By: ${prescriber}`, `Issue Date: ${issue}`, `Last Filled On: ${lastFill}`, `Initial Fills: 1  Refills Remaining: ${refills}`, `Quantity: ${qty}`, `Pharmacy: ${ph}`, `Facility: GULF PALMS VA CLINIC`, '');
  vamed('BLOOD GLUCOSE TEST STRIP (ACCU-CHEK GUIDE)', 'ACTIVE', 'USE 1 STRIP TO TEST BLOOD SUGAR UP TO TWICE A DAY', '2840117A', 'BRENNAN, HAROLD', '17 Jun 2026', '02 Nov 2026', '100', '3', 'VA CMOP MAIL');
  vamed('LANCET 30G', 'ACTIVE', 'USE 1 LANCET UP TO TWICE A DAY', '2840118A', 'BRENNAN, HAROLD', '17 Jun 2026', '02 Nov 2026', '100', '3', 'VA CMOP MAIL');
  vamed('BLOOD GLUCOSE TEST STRIP (ACCU-CHEK GUIDE)', 'EXPIRED', 'USE 1 STRIP TO TEST BLOOD SUGAR UP TO TWICE A DAY', '2712004', 'BRENNAN, HAROLD', '12 Jun 2024', '20 May 2025', '100', '0', 'VA CMOP MAIL');
  vamed('CHOLECALCIFEROL (VIT D3) 2000 UNIT CAP', 'ACTIVE', 'TAKE 1 CAPSULE BY MOUTH DAILY', '2733561', 'BRENNAN, HAROLD', '20 Jun 2024', '09 Sep 2026', '90', '1', 'VA CMOP MAIL');
  const nonVA = (name: string, sig: string, doc: string, start: string, status = 'ACTIVE') =>
    L.push(`Medication: ${name}`, `Instructions: ${sig}`, `Status: ${status} (NON-VA)`, 'Prescription Number: (none)', `Documented By: BRENNAN, HAROLD`, `Start Date: ${start}`, `Outside Prescriber: ${doc}`, 'Comments: Patient receives from outside pharmacy.', '');
  nonVA('METFORMIN HCL 1000MG TAB', 'TAKE 1 TABLET BY MOUTH TWICE A DAY WITH MEALS', 'PATEL, ANITA (NON-VA)', '18 Jul 2023');
  nonVA('METFORMIN HCL 500MG TAB', 'TAKE 1 TABLET BY MOUTH TWICE A DAY', 'RUIZ, MIGUEL (NON-VA)', '02 Mar 2021', 'DISCONTINUED 18 Jul 2023');
  nonVA('SITAGLIPTIN 100MG TAB (JANUVIA)', 'TAKE 1 TABLET BY MOUTH DAILY', 'OKAFOR, GRACE (NON-VA)', '06 Feb 2024');
  nonVA('INSULIN GLARGINE 100 UNIT/ML PEN (LANTUS SOLOSTAR)', 'INJECT 12 UNITS UNDER THE SKIN AT BEDTIME', 'OKAFOR, GRACE (NON-VA)', '06 May 2025');
  nonVA('LOSARTAN POTASSIUM 50MG TAB', 'TAKE 1 TABLET BY MOUTH DAILY', 'PATEL, ANITA (NON-VA)', '16 Apr 2024');
  nonVA('LISINOPRIL 20MG TAB', 'TAKE 1 TABLET BY MOUTH DAILY', 'RUIZ, MIGUEL (NON-VA)', '15 Mar 2018', 'DISCONTINUED 16 Apr 2024');
  nonVA('ATORVASTATIN CALCIUM 40MG TAB', 'TAKE 1 TABLET BY MOUTH AT BEDTIME', 'RUIZ, MIGUEL (NON-VA)', '18 Jan 2022');
  nonVA('ASPIRIN 81MG EC TAB', 'TAKE 1 TABLET BY MOUTH DAILY', 'RUIZ, MIGUEL (NON-VA)', '18 Jan 2022');
  nonVA('GLUCOSE 4GM CHEW TAB', 'CHEW 4 TABLETS FOR BLOOD SUGAR UNDER 70', 'ST LUCIA ED (NON-VA)', '24 Aug 2025');
  // Problem list
  sec('VA PROBLEM LIST');
  const prob = (name: string, code: string, onset: string, status: string, entered: string, comment = '') =>
    L.push(`Problem: ${name}`, `Code: ${code}`, `Status: ${status}`, `Date of Onset: ${onset}`, `Date Entered: ${entered}`, `Provider: BRENNAN, HAROLD`, `Facility: GULF PALMS VA CLINIC`, ...(comment ? [`Comment: ${comment}`] : []), '');
  prob('Type 2 diabetes mellitus without complications', 'E11.9', 'Mar 2021', 'ACTIVE', '15 Jun 2022', 'Followed by outside PCP and endocrinology. Changed to E11.3291 18 Jun 2025.');
  prob('Type 2 diabetes mellitus with mild nonproliferative diabetic retinopathy without macular edema, right eye', 'E11.3291', 'Jun 2025', 'ACTIVE', '18 Jun 2025', 'Per outside eye exam (Clearview Eye Center, Dr. Kim) 03 Jun 2025.');
  prob('Essential (primary) hypertension', 'I10', '2018', 'ACTIVE', '15 Jun 2022');
  prob('Hyperlipidemia, unspecified', 'E78.5', '2020', 'ACTIVE', '15 Jun 2022');
  prob('Cough due to ACE inhibitor', 'R05.8 / T46.4X5A', 'Jan 2024', 'INACTIVE', '12 Jun 2024', 'Resolved after switch to losartan.');
  prob('Vitamin D deficiency', 'E55.9', 'Jun 2024', 'ACTIVE', '20 Jun 2024');
  prob('Obesity, unspecified (BMI 30-34.9)', 'E66.9', '2015', 'ACTIVE', '15 Jun 2022');
  prob('Hypoglycemia due to insulin, history of', 'E11.649', 'Aug 2025', 'INACTIVE', '18 Jun 2025'.replace('18 Jun 2025', '17 Jun 2026'), 'ED visit at St. Lucia 23 Aug 2025. No further episodes.');
  // Labs
  sec('VA LABORATORY RESULTS -- CHEMISTRY/HEMATOLOGY');
  const labBlock = (d: string, test: string, val: string, unit: string, ref: string, flag = '', comment = '') =>
    L.push(`Lab Test: ${test}`, `  Result: ${val}${flag ? ` ${flag}` : ''}   Units: ${unit}   Ref Range: ${ref}`, `  Collected: ${va(d)} @ 0815   Specimen: ${test.startsWith('MICROALB') ? 'URINE' : 'SERUM'}`, `  Ordering Provider: BRENNAN, HAROLD   Lab: GULF PALMS VA CLINIC LAB`, ...(comment ? [`  Comment: ${comment}`] : []), '');
  for (const [d, a1c, ldl] of VA_DRAWS) {
    L.push(`Collection Date: ${va(d)}`, `Lab Panel: DIABETES MONITORING / CHEM 7 / LIPID`, '');
    labBlock(d, 'HGB A1C', a1c.toFixed(1), '%', '4.0-5.6', 'H');
    const glu = Math.round(28.7 * a1c - 76 + int(-8, 8));
    labBlock(d, 'GLUCOSE', String(glu), 'mg/dL', '70-110', glu > 110 ? 'H' : '');
    labBlock(d, 'UREA NITROGEN', String(int(10, 18)), 'mg/dL', '7-20');
    labBlock(d, 'CREATININE', (0.8 + rnd() * 0.15).toFixed(2), 'mg/dL', '0.6-1.1');
    labBlock(d, 'EGFR', String(int(82, 94)), 'mL/min/1.73m2', '>60', '', 'CKD-EPI 2021 equation, race-free.');
    labBlock(d, 'SODIUM', String(int(137, 142)), 'mmol/L', '136-145');
    labBlock(d, 'POTASSIUM', (4.0 + rnd() * 0.5).toFixed(1), 'mmol/L', '3.5-5.1');
    labBlock(d, 'CHLORIDE', String(int(99, 106)), 'mmol/L', '98-107');
    labBlock(d, 'CO2', String(int(23, 29)), 'mmol/L', '21-31');
    const hdl = int(44, 52);
    const tg = int(130, 190);
    labBlock(d, 'CHOLESTEROL', String(ldl + hdl + Math.round(tg / 5)), 'mg/dL', '<200');
    labBlock(d, 'TRIGLYCERIDE', String(tg), 'mg/dL', '<150', tg >= 150 ? 'H' : '');
    labBlock(d, 'HDL', String(hdl), 'mg/dL', '>40');
    labBlock(d, 'LDL-CHOLESTEROL (CALC)', String(ldl), 'mg/dL', '<100', ldl >= 100 ? 'H' : '');
    labBlock(d, 'MICROALB/CREAT RATIO', String(int(9, 22)), 'mg/g creat', '<30');
    if (d === '2023-06-14') {
      // Sensitive results, deep inside the export
      labBlock(d, 'HIV-1/2 AG/AB SCREEN (4TH GEN)', 'NON-REACTIVE', '', 'NON-REACTIVE', '', 'Routine one-time screening per VA policy. Patient consented verbally.');
      labBlock(d, 'HEPATITIS C AB', 'NON-REACTIVE', '', 'NON-REACTIVE');
      L.push('Lab Test: CHLAMYDIA TRACHOMATIS RNA, TMA (URINE)', '  Result: NOT DETECTED   Units:    Ref Range: NOT DETECTED', `  Collected: ${va(d)} @ 0830   Specimen: URINE`, '  Ordering Provider: BRENNAN, HAROLD   Lab: GULF PALMS VA CLINIC LAB', '');
      L.push('Lab Test: NEISSERIA GONORRHOEAE RNA, TMA (URINE)', '  Result: NOT DETECTED   Units:    Ref Range: NOT DETECTED', `  Collected: ${va(d)} @ 0830   Specimen: URINE`, '  Ordering Provider: BRENNAN, HAROLD   Lab: GULF PALMS VA CLINIC LAB', '');
    }
    if (d === '2024-06-12') {
      labBlock(d, '25-HYDROXY VITAMIN D', '22', 'ng/mL', '30-100', 'L', 'Started vitamin D3 2000 units daily.');
      labBlock(d, 'TSH', '1.92', 'uIU/mL', '0.35-5.50');
      L.push('Lab Test: FECAL IMMUNOCHEMICAL TEST (FIT)', '  Result: NEGATIVE   Units:    Ref Range: NEGATIVE', '  Collected: 24 Jun 2024 @ 0700   Specimen: STOOL', '  Ordering Provider: BRENNAN, HAROLD   Lab: GULF PALMS VA CLINIC LAB', '  Comment: Colorectal cancer screening. Repeat in 1 year.', '');
    }
    if (d === '2025-06-18') {
      L.push('Lab Test: FECAL IMMUNOCHEMICAL TEST (FIT)', '  Result: NEGATIVE   Units:    Ref Range: NEGATIVE', '  Collected: 30 Jun 2025 @ 0700   Specimen: STOOL', '  Ordering Provider: BRENNAN, HAROLD   Lab: GULF PALMS VA CLINIC LAB', '');
    }
    L.push('');
  }
  // Vitals
  sec('VA VITALS AND READINGS');
  for (const [d] of VA_DRAWS) {
    const bp = bpFor(d);
    const wt = Math.round(193 - (+d.slice(0, 4) - 2022) * 3.6 + int(-1, 1));
    L.push(`Measurement Date/Time: ${va(d)} @ 0905`, `  Blood Pressure: ${bp} mmHg   Location: GULF PALMS VA CLINIC`, `  Pulse: ${int(68, 82)} /min`, `  Respiration: ${int(14, 18)} /min`, `  Temperature: ${(97.6 + rnd() * 0.8).toFixed(1)} F`, `  Weight: ${wt} lb`, '  Height: 64 in', `  Body Mass Index: ${r1((wt * 703) / 4096)}`, '  Pain: 0 (NO PAIN)', '');
    VA_VITALS[d] = { bp, wt };
  }
  sec('SELF REPORTED BLOOD PRESSURE');
  L.push('Readings you entered in My HealtheVet.', '');
  for (let d = '2024-01-06'; d <= '2026-11-28'; d = addDays(d, 3)) {
    const bp = bpFor(d);
    L.push(`Date: ${va(d)}   Time: 07:${String(int(0, 59)).padStart(2, '0')}`, `  Systolic: ${bp.split('/')[0]}   Diastolic: ${bp.split('/')[1]}   Pulse: ${int(64, 84)}`, `  Comments: ${pick(['', '', '', 'before meds', 'after coffee', 'left arm', 'felt fine', 'stressed today'])}`, '');
  }
  // Immunizations
  sec('VA IMMUNIZATIONS');
  for (const [, name, d, where] of VAX) {
    L.push(`Immunization: ${name.toUpperCase()}`, `  Date Received: ${va(d)}`, `  Location: ${where === 'VA' ? 'GULF PALMS VA CLINIC' : 'OUTSIDE (HISTORICAL)'}`, `  Reaction: NONE`, `  Comments: ${where === 'VA' ? 'Administered by VA nursing' : `Reported by patient, given at ${where === 'Sunbelt' ? 'Sunbelt Pharmacy' : where === 'Quest' ? 'outside pharmacy' : 'Palm Crest Primary Care'}`}`, '');
  }
  sec('VA WELLNESS REMINDERS');
  const REM: [string, string, string][] = [
    ['DIABETIC EYE EXAM', 'DONE ELSEWHERE 19 May 2026', 'DUE 19 May 2027'],
    ['DIABETIC FOOT EXAM', 'DONE 17 Jun 2026', 'DUE 17 Jun 2027'],
    ['HGB A1C', 'DONE 17 Jun 2026', 'DUE 12 Jan 2027'],
    ['LIPID PANEL', 'DONE 17 Jun 2026', 'DUE 17 Jun 2027'],
    ['COLORECTAL CANCER SCREENING (FIT)', 'DONE 30 Jun 2025', 'DUE NOW'],
    ['INFLUENZA VACCINE', 'DONE ELSEWHERE 10 Nov 2026', 'DUE 01 Sep 2027'],
    ['DEPRESSION SCREENING (PHQ-2)', 'DONE 17 Jun 2026', 'DUE 17 Jun 2027'],
    ['TOBACCO USE SCREEN', 'DONE 17 Jun 2026 - NEVER SMOKER', 'DUE 17 Jun 2027'],
    ['ALCOHOL USE SCREEN (AUDIT-C)', 'DONE 17 Jun 2026 - SCORE 1', 'DUE 17 Jun 2027'],
    ['HIV SCREENING (ONE TIME)', 'DONE 14 Jun 2023', 'NOT DUE'],
  ];
  for (const [n, last, due] of REM) L.push(`Reminder: ${n}`, `  Last Done: ${last}`, `  Status: ${due}`, '');
  // Appointments
  sec('VA APPOINTMENTS - FUTURE');
  L.push('Date/Time: 12 Jan 2027 @ 0800', '  Clinic: GP LAB', '  Location: GULF PALMS VA CLINIC', '  Status: SCHEDULED', '  Phone: (561) 555-0190', '  Reason: FASTING LABS (A1C, LIPIDS)', '');
  L.push('Date/Time: 16 Jun 2027 @ 0930', '  Clinic: GP PACT GREEN 2 - BRENNAN', '  Location: GULF PALMS VA CLINIC', '  Status: SCHEDULED', '  Phone: (561) 555-0199', '  Reason: ANNUAL PRIMARY CARE', '');
  sec('VA APPOINTMENTS - PAST');
  const APPTS: [string, string, string][] = [];
  for (const [d] of VA_DRAWS) {
    APPTS.push([d, 'GP LAB', 'CHECKED OUT'], [d, 'GP PACT GREEN 2 - BRENNAN', 'CHECKED OUT']);
    for (const k of [1, 2, 3, 4]) APPTS.push([addDays(d, 28 * k + int(0, 6)), pick(['GP MOVE! WEIGHT MGMT GROUP', 'GP NUTRITION INDIV', 'GP PHARMACY PHONE (PACT CPP)', 'GP WHOLE HEALTH COACHING']), pick(['CHECKED OUT', 'CHECKED OUT', 'NO-SHOW', 'CANCELLED BY PATIENT'])]);
  }
  APPTS.sort((a, b) => b[0].localeCompare(a[0]));
  for (const [d, clinic, st] of APPTS) L.push(`Date/Time: ${va(d)} @ ${pick(['0800', '0830', '0930', '1015', '1300', '1400'])}`, `  Clinic: ${clinic}`, '  Location: GULF PALMS VA CLINIC', `  Status: ${st}`, '');
  // Notes
  sec('VA NOTES');
  for (const [d, a1c, ldl] of VA_DRAWS) {
    const v = VA_VITALS[d];
    L.push(`Note Title: PRIMARY CARE ANNUAL NOTE`, `Date/Time: ${va(d)} @ 0930`, 'Author: BRENNAN, HAROLD MD', 'Location: GULF PALMS VA CLINIC', 'Status: COMPLETED', '', 'LOCAL TITLE: PACT PRIMARY CARE NOTE', 'STANDARD TITLE: PRIMARY CARE NOTE', '');
    L.push('SUBJECTIVE:', `${+d.slice(0, 4) - 1972} y/o female Army veteran seen for annual visit. Receives most diabetes care in the community (PCP ${d < '2023-07-01' ? 'Dr. Miguel Ruiz' : 'Dr. Anita Patel'}${d >= '2024-02-01' ? ', endocrinology Dr. Grace Okafor' : ''}).`, 'Uses VA for annual exam, labs, supplies (strips, lancets) and vaccines.', '');
    L.push('OBJECTIVE:', `BP ${v.bp}, Wt ${v.wt} lb.`, `HGB A1C ${a1c.toFixed(1)}%, LDL ${ldl} mg/dL.`, '');
    L.push('ASSESSMENT/PLAN:');
    if (d === '2022-06-15') L.push('1. DM2: A1c 8.5, above goal. Continue outside meds. Refer to MOVE! weight program.', '2. HTN: on lisinopril per outside PCP.', '3. Lipids: atorvastatin started Jan 2022 by outside PCP.', '4. Glucose strips and lancets renewed via VA CMOP mail.', '5. Flu vaccine due in fall.');
    if (d === '2023-06-14') L.push('1. DM2: A1c 8.1. New outside PCP coming (Dr. Ruiz retired).', '2. Routine HIV screening offered per VA policy; patient consented. Hepatitis C screening also done.', '3. STI screening (chlamydia/gonorrhea urine) per patient request. Results to be released to My HealtheVet.', '4. Discussed colorectal cancer screening; patient prefers stool test. FIT kit to be mailed next year.', '5. HTN controlled on lisinopril.');
    if (d === '2024-06-12') L.push('1. DM2: A1c 7.2, improved after Januvia added by endocrinology in Feb.', '2. HTN: lisinopril stopped Apr 2024 due to cough; now losartan 50 mg. Cough resolved.', '3. Vitamin D low (22). Start cholecalciferol 2000 units daily via VA.', '4. FIT kit given for colorectal cancer screening.', '5. Shingrix dose 1 given today; dose 2 in 2-6 months.');
    if (d === '2025-06-18') L.push('1. DM2: A1c 7.8. Outside endocrinologist started insulin glargine 06 May 2025.', '2. New mild nonproliferative diabetic retinopathy right eye per outside eye exam 03 Jun 2025. Problem list updated.', '3. Insurance changed Jan 2025 to Harborview Silver HMO; uses MedPost mail order for outside meds.', '4. PCV20 pneumococcal vaccine given today.', '5. FIT kit given.');
    if (d === '2026-06-17') L.push('1. DM2: A1c 6.9, at goal. On metformin, sitagliptin, insulin glargine 12 units.', '2. History of hypoglycemia (ED visit Aug 2025). No further episodes. Carries glucose tablets.', '3. Retinopathy stable per outside ophthalmology 19 May 2026.', '4. Renew strips and lancets. Labs in January 2027.', '5. Return 16 Jun 2027.');
    L.push('', '/es/ HAROLD BRENNAN, MD', 'PHYSICIAN, PRIMARY CARE', `Signed: ${va(d)} 1112`, '', '-'.repeat(60), '');
    // a nutrition note and a pharmacy phone note each year
    const nd = addDays(d, 35);
    L.push('Note Title: NUTRITION INDIVIDUAL NOTE', `Date/Time: ${va(nd)} @ 1015`, 'Author: SALAZAR, PAULA RD', 'Location: GULF PALMS VA CLINIC', 'Status: COMPLETED', '');
    L.push('Veteran seen for diabetes nutrition counseling (MOVE! referral).', `Current weight ${v.wt - 1} lb. Goal: lose 5% in 6 months.`, 'Diet recall: rice and beans most days, sweet coffee x2, fruit juice with breakfast, eats out 2x/week.', 'Education: plate method (half plate non-starchy vegetables), swap juice for whole fruit, smaller rice portion (1 cup cooked).', 'Spanish handouts provided per patient preference.', 'Goals set by veteran: 1) no juice on weekdays 2) walk after dinner 15 min 5 days/wk.', 'Follow-up: MOVE! group in 4 weeks.', '', '/es/ PAULA SALAZAR, RD, CDCES', `Signed: ${va(nd)} 1140`, '', '-'.repeat(60), '');
    for (const k of [1, 2, 3]) {
      const gd = addDays(d, 35 + 28 * k);
      L.push('Note Title: MOVE! GROUP SESSION NOTE', `Date/Time: ${va(gd)} @ 1300`, 'Author: SALAZAR, PAULA RD', 'Location: GULF PALMS VA CLINIC', 'Status: COMPLETED', '');
      L.push(`Veteran attended MOVE! group session ${k + 1} of 8. Topic: ${pick(['reading food labels', 'portion sizes', 'eating out', 'physical activity', 'sleep and stress', 'setting goals'])}.`, `Weight today ${v.wt - k} lb.`, 'Veteran participated actively and set a weekly goal.', '', '/es/ PAULA SALAZAR, RD, CDCES', `Signed: ${va(gd)} 1415`, '', '-'.repeat(60), '');
    }
    const pd = addDays(d, 90);
    L.push('Note Title: PACT CLINICAL PHARMACIST PHONE NOTE', `Date/Time: ${va(pd)} @ 1300`, 'Author: NGUYEN, THOMAS PHARMD', 'Location: GULF PALMS VA CLINIC', 'Status: COMPLETED', '');
    L.push('Telephone follow-up for diabetes supplies and home readings.', `Veteran reports fasting sugars ${int(105, 150)}-${int(150, 190)}. ${d >= '2025-06-01' ? 'Using insulin glargine nightly; no lows since August 2025.' : 'No lows.'}`, 'Reviewed outside medication list; no interactions of concern.', 'Strips/lancets: adequate supply, refill via CMOP.', '', '/es/ THOMAS NGUYEN, PHARMD, BCACP', `Signed: ${va(pd)} 1322`, '', '-'.repeat(60), '');
  }
  L.push('', bar, 'END OF REPORT', 'Generated by My HealtheVet. This is not an official medical record. For questions, contact your VA care team.', bar);
  return L.join('\n');
}
const VA_VITALS: Record<string, { bp: string; wt: number }> = {};
const bbText = blueButton();
doc(BB, '2026-12-01', bbText, { kind: 'other', subkind: 'pdf', title: 'VA Blue Button report', origin: 'files', source: 'other', mime: 'text/plain' });
for (const [d, a1c, ldl] of VA_DRAWS) {
  const rep = `rep-va-${d}`;
  put('lab_reports', '2026-12-01', { id: rep, collected_on: d, lab_name: 'Gulf Palms VA Clinic Lab', lab_company: 'VA', ordering_doctor: 'BRENNAN, HAROLD', file_kind: null, document_ids: JSON.stringify([BB]), result_count: 14, source: 'other', source_detail: 'blue_button' });
  put('lab_results', '2026-12-01', { id: `lr-va-a1c-${d}`, test_key: 'a1c', name: 'HGB A1C', value: a1c, value_text: a1c.toFixed(1), unit: '%', ref_text: '4.0-5.6', ref_low: 4.0, ref_high: 5.6, flag: 'H', observed_on: d, report_id: rep, lab_id: CC.vaClinic, result_status: 'final', source: 'other', source_detail: 'blue_button' });
  put('lab_results', '2026-12-01', { id: `lr-va-ldl-${d}`, test_key: 'ldl', name: 'LDL-CHOLESTEROL (CALC)', value: ldl, value_text: String(ldl), unit: 'mg/dL', ref_text: '<100', ref_high: 99, flag: ldl >= 100 ? 'H' : null, observed_on: d, report_id: rep, lab_id: CC.vaClinic, result_status: 'final', calculated: 1, source: 'other', source_detail: 'blue_button' });
  put('contact_events', d, { id: `ev-va-${d}`, contact_id: CC.brennan, kind: 'visit', at: ms(d, 13, 30), document_id: BB, reason: 'VA annual primary care', state: 'done', location: 'Gulf Palms VA Clinic', cost_cents: 0 });
  put('vitals', '2026-12-01', { id: `vt-va-bp-${d}`, name: 'Blood pressure', value_text: VA_VITALS[d].bp, unit: 'mmHg', measured_on: d, source: 'other', source_detail: 'blue_button', external_source: 'manual' });
  prov('vitals', `vt-va-bp-${d}`, BB, `Blood Pressure: ${VA_VITALS[d].bp} mmHg`, 'value_text');
}
prov('lab_results', 'lr-va-a1c-2026-06-17', BB, 'Result: 6.9 H   Units: %   Ref Range: 4.0-5.6', 'value');
prov('lab_results', 'lr-va-a1c-2022-06-15', BB, 'Result: 8.5 H   Units: %   Ref Range: 4.0-5.6', 'value');
put('lab_results', '2026-12-01', { id: 'lr-va-hiv-2023-06-14', test_key: 'x:hiv-1-2-ag-ab-screen', name: 'HIV-1/2 AG/AB SCREEN (4TH GEN)', value_text: 'NON-REACTIVE', ref_text: 'NON-REACTIVE', observed_on: '2023-06-14', report_id: 'rep-va-2023-06-14', lab_id: CC.vaClinic, result_type: 'qualitative', interpretation: 'negative', sensitive: 1, source: 'other', source_detail: 'blue_button' });
put('lab_results', '2026-12-01', { id: 'lr-va-hcv-2023-06-14', test_key: 'x:hepatitis-c-ab', name: 'HEPATITIS C AB', value_text: 'NON-REACTIVE', ref_text: 'NON-REACTIVE', observed_on: '2023-06-14', report_id: 'rep-va-2023-06-14', lab_id: CC.vaClinic, result_type: 'qualitative', interpretation: 'negative', sensitive: 1, source: 'other', source_detail: 'blue_button' });
put('lab_results', '2026-12-01', { id: 'lr-va-ct-2023-06-14', test_key: 'x:chlamydia-trachomatis-rna', name: 'CHLAMYDIA TRACHOMATIS RNA, TMA (URINE)', value_text: 'NOT DETECTED', ref_text: 'NOT DETECTED', observed_on: '2023-06-14', report_id: 'rep-va-2023-06-14', lab_id: CC.vaClinic, specimen: 'urine', result_type: 'qualitative', interpretation: 'negative', sensitive: 1, source: 'other', source_detail: 'blue_button' });
put('lab_results', '2026-12-01', { id: 'lr-va-gc-2023-06-14', test_key: 'x:neisseria-gonorrhoeae-rna', name: 'NEISSERIA GONORRHOEAE RNA, TMA (URINE)', value_text: 'NOT DETECTED', ref_text: 'NOT DETECTED', observed_on: '2023-06-14', report_id: 'rep-va-2023-06-14', lab_id: CC.vaClinic, specimen: 'urine', result_type: 'qualitative', interpretation: 'negative', sensitive: 1, source: 'other', source_detail: 'blue_button' });
prov('lab_results', 'lr-va-hiv-2023-06-14', BB, 'Lab Test: HIV-1/2 AG/AB SCREEN (4TH GEN)', 'name');
prov('lab_results', 'lr-va-ct-2023-06-14', BB, 'Lab Test: CHLAMYDIA TRACHOMATIS RNA, TMA (URINE)', 'name');
put('lab_results', '2026-12-01', { id: 'lr-va-vitd-2024-06-12', test_key: 'vitd', name: '25-HYDROXY VITAMIN D', value: 22, value_text: '22', unit: 'ng/mL', ref_text: '30-100', ref_low: 30, ref_high: 100, flag: 'L', observed_on: '2024-06-12', report_id: 'rep-va-2024-06-12', lab_id: CC.vaClinic, source: 'other', source_detail: 'blue_button' });
prov('lab_results', 'lr-va-vitd-2024-06-12', BB, 'Lab Test: 25-HYDROXY VITAMIN D', 'name');
prov('medications', 'med-vitd', BB, 'CHOLECALCIFEROL (VIT D3) 2000 UNIT CAP', 'raw_text');
prov('medications', 'med-strips', BB, 'BLOOD GLUCOSE TEST STRIP (ACCU-CHEK GUIDE)', 'raw_text');
put('lab_results', '2026-12-01', { id: 'lr-va-fit-2024-06-24', test_key: 'x:fecal-immunochemical-test', name: 'FECAL IMMUNOCHEMICAL TEST (FIT)', value_text: 'NEGATIVE', ref_text: 'NEGATIVE', observed_on: '2024-06-24', report_id: 'rep-va-2024-06-12', lab_id: CC.vaClinic, specimen: 'stool', source: 'other', source_detail: 'blue_button' });
prov('lab_results', 'lr-va-fit-2024-06-24', BB, 'Lab Test: FECAL IMMUNOCHEMICAL TEST (FIT)', 'name');
put('lab_results', '2026-12-01', { id: 'lr-va-fit-2025-06-30', test_key: 'x:fecal-immunochemical-test', name: 'FECAL IMMUNOCHEMICAL TEST (FIT)', value_text: 'NEGATIVE', ref_text: 'NEGATIVE', observed_on: '2025-06-30', lab_id: CC.vaClinic, specimen: 'stool', source: 'other', source_detail: 'blue_button' });
for (const [id, name] of [['vx-shingrix-1', 'ZOSTER RECOMBINANT (SHINGRIX), DOSE 1'], ['vx-pcv20', 'PNEUMOCOCCAL CONJUGATE (PCV20)'], ['vx-flu-2026', 'INFLUENZA (FLU) VACCINE']])
  prov('vaccines', id, BB, `Immunization: ${name}`, 'name');
put('contact_events', '2026-12-01', { id: 'ev-va-lab-2027-01-12', contact_id: CC.vaClinic, kind: 'lab_draw', at: ms('2027-01-12', 13), state: 'scheduled', reason: 'fasting labs (A1c, lipids)', location: 'Gulf Palms VA Clinic', document_id: BB });
put('contact_events', '2026-12-01', { id: 'ev-va-2027-06-16', contact_id: CC.brennan, kind: 'visit', at: ms('2027-06-16', 13, 30), state: 'scheduled', reason: 'annual primary care', location: 'Gulf Palms VA Clinic', document_id: BB });
prov('contact_events', 'ev-va-lab-2027-01-12', BB, 'Date/Time: 12 Jan 2027 @ 0800', 'at');
put('procedures', '2026-12-01', { id: 'proc-fit-2024', name: 'Stool test for colon cancer (FIT)', kind: 'procedure', done_on: '2024-06-24', notes: 'negative', facility: 'Gulf Palms VA Clinic', source: 'other', source_detail: 'blue_button' });
put('procedures', '2026-12-01', { id: 'proc-fit-2025', name: 'Stool test for colon cancer (FIT)', kind: 'procedure', done_on: '2025-06-30', notes: 'negative', facility: 'Gulf Palms VA Clinic', source: 'other', source_detail: 'blue_button' });

/* ================================================================== PORTAL MESSAGES / EMAILS */
type Msg = { id: string; d: string; from: string; email: string; subject: string; body: string; person?: string };
const MSGS: Msg[] = [];
A1C_SERIES.forEach(([d, a1c], i) => {
  if (d < '2023-07-01' && i % 2) return; // Ruiz's office only sent some
  const sd = addDays(d, 2);
  const isP = d >= '2023-07-01';
  const prev = i ? A1C_SERIES[i - 1][1] : null;
  const body = isP
    ? `Hi Rosa,\nYour lab results from ${us(d)} are back. Your Hemoglobin A1C is ${a1c.toFixed(1)} %${prev != null ? ` (last time ${prev.toFixed(1)} %)` : ''}. ${a1c <= 7 ? 'This is at goal!' : a1c > (prev ?? 99) ? 'This went up a little; we will talk about it at your visit.' : 'Moving in the right direction.'}${LDL[d] ? ` Your LDL cholesterol is ${LDL[d]}.` : ''} Kidney function is normal.\nSee you at your appointment on ${us(addDays(d, 7))}.\n- Palm Crest Primary Care (Dr. Patel's team)`
    : `Dear Ms. Delgado,\nDr. Ruiz reviewed your labs from ${us(d)}. A1c ${a1c.toFixed(1)}. Please keep your appointment next week.\nRuiz Family Medicine`;
  MSGS.push({ id: `doc-msg-results-${d}`, d: sd, from: isP ? 'Palm Crest Primary Care' : 'Ruiz Family Medicine', email: isP ? 'portal@palmcrest.example' : 'frontdesk@ruizfm.example', subject: `New test results: ${isP ? 'HbA1c and other labs' : 'Lab results'}`, body });
});
MSGS.push(
  { id: 'doc-msg-okafor-titrate-2025-05-20', d: '2025-05-20', from: 'Coastal Endocrine Associates', email: 'nurse@coastalendo.example', subject: 'RE: Lantus dose question', body: "Hi Rosa, Dr. Okafor reviewed your sugar log. Fasting numbers are 150-170 on 12 units. Go up to 14 units tonight and keep it there. Call if any reading is under 70.\n- Maria, RN" },
  { id: 'doc-msg-okafor-cgm-2026-09-02', d: '2026-09-02', from: 'Coastal Endocrine Associates', email: 'nurse@coastalendo.example', subject: 'CGM prior authorization', body: 'Hi Rosa, Harborview Health denied the prior authorization for the continuous glucose monitor because you take only one insulin shot a day. Dr. Okafor will write an appeal. Keep using your meter for now.' },
  { id: 'doc-msg-medpost-welcome-2025-03-05', d: '2025-03-05', from: 'MedPost Mail Pharmacy', email: 'no-reply@medpost.example', subject: 'Welcome to MedPost: your first order', body: 'Welcome, Rosa! We received 4 new prescriptions from ANITA PATEL MD and GRACE OKAFOR MD. Your first 90-day order ships within 5 business days. Your Harborview plan: generic 90-day copay $3-$9, preferred brand $120.' },
  { id: 'doc-msg-medpost-delay-2025-12-04', d: '2025-12-04', from: 'MedPost Mail Pharmacy', email: 'no-reply@medpost.example', subject: 'Your order is delayed', body: 'Your order for LANTUS SOLOSTAR is waiting for a new prescription from your doctor. We sent a request to GRACE OKAFOR MD on 12/02/2025.' },
  { id: 'doc-msg-harborview-welcome-2025-01-02', d: '2025-01-02', from: 'Harborview Health', email: 'members@harborview.example', subject: 'Welcome to Harborview Health', body: 'Your Silver 4200 HMO coverage starts January 1, 2025. Your member ID is HVH882139070. Your primary care provider on file is ANITA PATEL MD. Lab work must go to an in-network lab such as Quest Diagnostics. Your deductible is $4,200.' },
  { id: 'doc-msg-harborview-cgm-denial-2026-08-30', d: '2026-08-30', from: 'Harborview Health', email: 'members@harborview.example', subject: 'Coverage decision: continuous glucose monitor', body: 'We reviewed the request from GRACE OKAFOR MD for a continuous glucose monitor. Decision: DENIED. Reason: the plan covers CGMs for members using 2 or more insulin injections a day or with repeated severe low blood sugar. You can appeal within 180 days.' },
  { id: 'doc-msg-patel-cough-2024-04-02', d: '2024-04-02', from: 'Palm Crest Primary Care', email: 'portal@palmcrest.example', subject: 'RE: cough', body: "Rosa, a dry cough that won't go away can be a side effect of lisinopril. Please keep your appointment on 4/16 and we'll likely switch you to a different blood pressure medicine. - Dr. Patel" },
  { id: 'doc-msg-kim-2025-06-05', d: '2025-06-05', from: 'Clearview Eye Center', email: 'office@clearvieweye.example', subject: 'Your eye exam summary', body: 'Dr. Kim found early (mild) diabetic changes in the back of your right eye. There is no swelling and your vision is not affected. Keeping your sugar and blood pressure in range helps. We will see you again in 6 months.' },
  { id: 'doc-msg-kim-2026-05-20', d: '2026-05-20', from: 'Clearview Eye Center', email: 'office@clearvieweye.example', subject: 'Your eye exam summary', body: "Good news: the mild diabetic changes in your right eye have not changed in a year. No swelling. Your new glasses prescription is attached. See you next May." },
  { id: 'doc-msg-ruiz-retire-2023-05-01', d: '2023-05-01', from: 'Ruiz Family Medicine', email: 'frontdesk@ruizfm.example', subject: 'Dr. Ruiz is retiring', body: 'Dear patients, after 31 years Dr. Miguel Ruiz will retire on June 30, 2023. Your records will be transferred to Palm Crest Primary Care, 880 Heron Bay Ave Suite 200, Wellington. Call (561) 555-0188 to schedule with Dr. Anita Patel.' },
  { id: 'doc-msg-sunbelt-ready-2024-12-05', d: '2024-12-05', from: 'Sunbelt Pharmacy', email: 'alerts@sunbeltrx.example', subject: 'Prescription ready', body: 'Your prescription JANUVIA 100MG TAB (Rx 6288810) is ready for pickup at Sunbelt Pharmacy #212. It will be returned to stock if not picked up in 10 days.' },
  { id: 'doc-msg-quest-appt-2026-10-28', d: '2026-10-28', from: 'Quest Diagnostics', email: 'appointments@quest.example', subject: 'Appointment confirmed', body: 'Your appointment at Quest Diagnostics Royal Palm PSC is confirmed for 11/03/2026 at 7:45 AM. Fasting: no food for 10-12 hours before. Bring your Harborview card.' },
);
for (const d of ENDO_VISITS.slice(1)) MSGS.push({ id: `doc-msg-endo-reminder-${d}`, d: addDays(d, -3), from: 'Coastal Endocrine Associates', email: 'reminders@coastalendo.example', subject: 'Appointment reminder', body: `This is a reminder of your appointment with Grace Okafor, MD on ${longD(d)} at ${pick(['9:00 AM', '10:30 AM', '2:15 PM', '3:00 PM'])}. 4500 Tamarind Blvd Suite 310. Please bring your glucose meter and all your medicine bottles. Reply C to confirm.` });
for (const d of ['2025-03-10', '2025-06-09', '2025-09-08', '2025-12-08', '2026-03-09', '2026-06-08', '2026-09-08', '2026-12-07'])
  MSGS.push({ id: `doc-msg-medpost-shipped-${d}`, d, from: 'MedPost Mail Pharmacy', email: 'no-reply@medpost.example', subject: 'Your order has shipped', body: `Good news, Rosa! Your MedPost order shipped on ${us(d)} by UPS. Tracking: 1Z${int(100000, 999999)}X${int(1000000, 9999999)}. Expected delivery: ${us(addDays(d, 3))}.` });
for (const m of MSGS)
  doc(m.id, m.d, `From: ${m.from} <${m.email}>\nSubject: ${m.subject}\nDate: ${longD(m.d)}\n\n${m.body}`, {
    person: m.person, kind: 'other', subkind: 'email', title: m.subject, origin: pick(['paste', 'share_sheet', 'mail']), source: 'typed', sender_name: m.from, sender_email: m.email, received: m.d,
  });
prov('care_orders', 'ord-cgm', 'doc-msg-harborview-cgm-denial-2026-08-30', 'Decision: DENIED.', 'state');

/* ================================================================== VOICE NOTES, SPANISH NOTES, LOGS */
const VOICE: [string, string][] = [
  ['2022-02-03', 'ok so started the lipitor last week no muscle pain so far sugar this morning was 171 took my metforman with breakfast'],
  ['2022-08-14', 'note to self ask doctor ruiz about the glucophage making my stomach upset only when i take it without food'],
  ['2023-03-09', 'fasting was 158 today forgot the lisinipril yesterday need to put the pill box by the coffee'],
  ['2023-08-01', 'new dose of metforman is the 1000 now two times a day dr patel said take it with food stomach is ok'],
  ['2024-01-22', 'this cough wont stop its been like a month dry cough at night no fever going to ask about it'],
  ['2024-02-07', 'saw the new endocrinologist dr okafor she started me on januvia one pill a day 100 milligrams'],
  ['2024-04-17', 'stopped the lisinipril yesterday doctor says the cough is from that now on losarten 50 one a day'],
  ['2024-06-03', 'cough is gone finally like two weeks after stopping the old pressure pill'],
  ['2024-12-20', 'januvia is 45 dollars this month and no paycheck til january going without it new insurance starts in january'],
  ['2025-01-08', 'januvia at sunbelt is 142 dollars with the new harborview insurance cant pay that left it at the counter again'],
  ['2025-01-28', 'need to call harborview about mail order medpost they said 90 days is cheaper'],
  ['2025-05-07', 'starting the insulin tonight lantus 10 units at bedtime nurse showed me the pen'],
  ['2025-05-19', 'fasting still 160 on 12 units going to message the nurse'],
  ['2025-08-25', 'scary night saturday sugar went to 48 ended up in the ER at st lucia now lantus is 12 units and i have glucose tablets in my purse'],
  ['2025-11-04', 'paid the first 125 for the er bill payment plan five more to go'],
  ['2026-01-20', 'a1c is 7 even best in years dr patel happy'],
  ['2026-04-22', 'dr okafor says under 7 for the first time 6.9 keep going'],
  ['2026-09-03', 'insurance said no to the sensor thing the cgm dr okafor is going to appeal'],
  ['2026-11-11', 'a1c 6.8 got my flu shot yesterday at dr patel office'],
  ['2026-12-09', 'endo visit went good keep lantus 12 januvia metforman all the same back in april'],
];
export const VOICE_DOCS: Record<string, string> = {};
for (const [d, t] of VOICE) VOICE_DOCS[d] = doc(`doc-voice-${d}`, d, t, { kind: 'visit_audio', subkind: 'voice_note', title: 'Voice note', origin: 'voice' });
const ES: [string, string][] = [
  ['2022-03-15', 'Nota: hoy fui a la farmacia Sunbelt. La metformina de 500 me costó $5.00. Mi azúcar en ayunas fue 162.'],
  ['2023-07-19', 'Ayer conocí a la doctora Anita Patel, mi nueva doctora. El doctor Ruiz se jubiló. Me subió la metformina a 1000 mg dos veces al día.'],
  ['2024-04-16', 'La tos seca era por el lisinopril. La doctora me lo quitó y me dio losartán de 50 mg una vez al día.'],
  ['2025-01-22', 'Cambié de seguro: ahora tengo Harborview. Los análisis ahora son en Quest, no en Labcorp. El Januvia está muy caro.'],
  ['2025-05-06', 'La doctora Okafor me empezó la insulina Lantus, 10 unidades antes de dormir. Tengo miedo de las agujas pero la enfermera me enseñó.'],
  ['2025-08-24', 'Anoche me bajó el azúcar a 48 y fui a emergencias. Ahora me pongo 12 unidades de Lantus y llevo tabletas de glucosa.'],
  ['2025-12-03', 'El oculista, el doctor Kim, dijo que el ojo derecho sigue igual, cambios leves por la diabetes, sin hinchazón.'],
  ['2026-04-15', 'Mi A1c bajó a 6.9. Primera vez menos de 7.'],
  ['2026-11-11', 'Mi último A1c fue 6.8 el 3 de noviembre. La doctora Patel está muy contenta. Me pusieron la vacuna de la gripe.'],
  ['2026-12-10', 'Pregunta para la próxima cita: ¿puedo tomar el losartán en la noche en vez de la mañana? La presión en casa está en 128/78.'],
];
export const SPANISH_DOCS: Record<string, string> = {};
for (const [d, t] of ES) SPANISH_DOCS[d] = doc(`doc-es-${d}`, d, t, { kind: 'other', subkind: 'pasted_text', title: 'Nota', origin: 'paste' });
// Pasted glucose meter logs, monthly since insulin
export const GLUCOSE_LOG_DOCS: string[] = [];
for (let y = 2025, mo = 5; y < 2026 || (y === 2026 && mo <= 11); mo === 12 ? (y++, (mo = 1)) : mo++) {
  const base = y === 2025 && mo <= 7 ? 160 : y === 2025 ? 135 : 118;
  const lines = [`Accu-Chek Guide export  ${MONTH[mo - 1]} ${y}`, 'Date,Time,Glucose (mg/dL),Tag'];
  for (let day = 1; day <= 28; day += int(1, 3)) {
    const dd = `${y}-${String(mo).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    lines.push(`${us(dd)},0${int(6, 7)}:${String(int(0, 59)).padStart(2, '0')},${base + int(-22, 25)},Fasting`);
    if (rnd() < 0.4) lines.push(`${us(dd)},${int(19, 21)}:${String(int(0, 59)).padStart(2, '0')},${base + int(10, 60)},After meal`);
  }
  if (y === 2025 && mo === 8) lines.push('08/23/2025,21:15,52,Other', '08/23/2025,23:20,141,Other');
  const d = `${y}-${String(mo).padStart(2, '0')}-28`;
  GLUCOSE_LOG_DOCS.push(doc(`doc-glucose-log-${y}-${String(mo).padStart(2, '0')}`, d, lines.join('\n'), { kind: 'other', subkind: 'pasted_text', title: `Glucose meter log ${MON[mo - 1]} ${y}`, origin: 'paste' }));
}
// Home blood pressure logs, quarterly
for (const d of ['2023-12-30', '2024-03-30', '2024-06-29', '2024-09-28', '2024-12-28', '2025-06-28', '2025-12-27', '2026-06-27', '2026-12-12']) {
  const lines = [`Home BP log (Omron) ending ${us(d)}`];
  for (let k = 12; k >= 0; k -= 2) {
    const dd = addDays(d, -k);
    const bp = bpFor(dd);
    lines.push(`${us2(dd)}  AM  ${bp}  pulse ${int(62, 80)}`);
  }
  doc(`doc-bp-log-${d}`, d, lines.join('\n'), { kind: 'other', subkind: 'pasted_text', title: `Home blood pressure log ${us(d)}`, origin: 'paste' });
}
// Misc pasted notes, including misspellings
const MISC: [string, string, string][] = [
  ['doc-note-medlist-2023-10-02', '2023-10-02', 'My medicine list (for the dentist):\nmetforman 1000mg 2x day\nlisinipril 20 mg morning\nlipitor 40 night\nbaby asprin 81\nAllergic: sulfa'],
  ['doc-note-medlist-2025-02-15', '2025-02-15', 'MEDS as of Feb 2025\n- Metformin 1000 mg twice a day (MedPost now)\n- Januvia 100 mg (restarted 2/11, was out Dec-Jan)\n- Losartan 50 mg morning\n- Atorvastatin 40 mg night\n- Aspirin 81\n- Vitamin D 2000 (from VA)'],
  ['doc-note-medlist-2026-12-11', '2026-12-11', 'Current medicines Dec 2026:\nmetformin 1000 twice daily\njanuvia 100 daily\nlantus 12 units bedtime\nlosartan 50 daily\natorvastatin 40 bedtime\naspirin 81\nvit D3 2000\nglucose tabs if under 70\nPharmacy: MedPost mail order 1-800-555-0155'],
  ['doc-note-questions-2026-11-09', '2026-11-09', 'Questions for Dr Patel tomorrow:\n1. is my a1c good enough to lower the lantus?\n2. flu shot\n3. can i get the cgm if the appeal fails\n4. refill losarten at medpost'],
  ['doc-note-costs-2025-03-20', '2025-03-20', 'What I pay now (Harborview + MedPost, 90 days):\nmetformin $3\nlosartan $9\natorvastatin $9\nJanuvia $120 (ouch)\nBefore at Sunbelt with Seabright: generics $5-$8 a month, Januvia $45 a month'],
  ['doc-note-er-summary-2025-08-26', '2025-08-26', 'What happened Aug 23: took lantus 14 units at 8pm, didnt eat dinner (fell asleep on couch). my son found me sweaty and confused around 9:30. ambulance. sugar 48. ER at St Lucia gave juice and sandwich, home at 1am. bill later'],
];
for (const [id, d, t] of MISC) doc(id, d, t, { kind: 'other', subkind: 'pasted_text', title: 'Note', origin: 'paste' });
prov('medications', 'med-glargine', 'doc-note-medlist-2026-12-11', 'lantus 12 units bedtime', 'dose_text');
prov('med_prices', PRICE_ID('med-losartan', 'medpost', 900), 'doc-note-costs-2025-03-20', 'losartan $9', 'price_cents');

/* ================================================================== FACTS, LOOSE FACTS, CHAT SUMMARIES */
put('facts', '2022-02-01', { id: 'fact-goal-a1c', kind: 'goal', text: 'Wants her A1c under 7', promise: 'labs' });
put('facts', '2025-01-22', { id: 'fact-money-januvia', kind: 'money', text: 'Januvia is too expensive with the new insurance', promise: 'medicine' });
put('facts', '2025-05-06', { id: 'fact-worry-needles', kind: 'worry', text: 'Scared of needles and of low blood sugar on insulin' });
put('facts', '2025-01-03', { id: 'fact-insurance', kind: 'insurance', text: 'Changed from employer insurance (Seabright) to a Marketplace plan (Harborview) in January 2025' });
put('facts', '2022-06-15', { id: 'fact-veteran', kind: 'life', text: 'Army veteran, uses the VA for yearly checkups, supplies and shots' });
put('loose_facts', '2025-08-26', { id: 'lf-dinner', text: 'Never skip dinner after taking Lantus', happened_on: '2025-08-23', category: 'preference', source_label: 'ER visit' });
put('loose_facts', '2026-12-10', { id: 'lf-losartan-night', text: 'Wants to ask if losartan can be taken at night', category: 'other', source_label: 'note' });
put('loose_facts', '2022-07-01', { id: 'lf-spanish-handouts', text: 'Prefers diet handouts in Spanish', category: 'preference' });
put('chat_summaries', '2025-03-21', { id: 'cs-2025-03', period_start: ms('2025-03-15'), period_end: ms('2025-03-21'), summary: 'Asked how to pay less for Januvia on the Harborview plan and whether MedPost 90-day orders are cheaper.', engine: 'device' });
put('chat_summaries', '2025-08-30', { id: 'cs-2025-08', period_start: ms('2025-08-24'), period_end: ms('2025-08-30'), summary: 'Asked what to do if her sugar goes low again after the ER visit; reviewed the rule of 15 with glucose tablets.', engine: 'device' });
put('chat_summaries', '2026-09-05', { id: 'cs-2026-09', period_start: ms('2026-08-30'), period_end: ms('2026-09-05'), summary: 'Asked how to appeal the CGM denial from Harborview.', engine: 'device' });

/* ================================================================== LEO (a little data) */
const LEO_DOCS: [string, string, string, DocOpts][] = [
  ['doc-leo-visit-2024-09-10', '2024-09-10', `LITTLE PALMS PEDIATRICS\nMaya Chen, MD\nPatient: Leo Delgado  DOB 09/22/2014  Visit: 09/10/2024\nReason: wheezing and cough for 3 days, using albuterol 3-4 times a day\nExam: mild expiratory wheeze, O2 sat 96%\nAssessment: Asthma, mild persistent, with flare\nPlan: Start fluticasone HFA 44 mcg 2 puffs twice daily with spacer (controller). Continue albuterol HFA 2 puffs every 4 hours as needed. Asthma action plan updated for school.\nFollow up 4 weeks.`, { person: LEO, kind: 'visit_notes', subkind: 'visit_notes', title: 'Leo visit notes 09/10/2024', origin: 'files', mime: 'application/pdf', source: 'other' }],
  ['doc-leo-visit-2025-08-25', '2025-08-25', `LITTLE PALMS PEDIATRICS\nMaya Chen, MD\nWell child visit, age 10\nPatient: Leo Delgado  Visit: 08/25/2025\nGrowth normal. Asthma well controlled on fluticasone, albuterol about once a month with soccer.\nVaccines today: Tdap, HPV dose 1.\nPeanut allergy: EpiPen Jr renewed, school form signed.`, { person: LEO, kind: 'visit_notes', subkind: 'visit_notes', title: 'Leo well child visit 08/25/2025', origin: 'files', mime: 'application/pdf', source: 'other' }],
  ['doc-leo-visit-2026-10-06', '2026-10-06', `LITTLE PALMS PEDIATRICS\nMaya Chen, MD\nPatient: Leo Delgado  Visit: 10/06/2026\nAsthma check. Doing well. Peak flow 310 L/min (personal best 330).\nContinue fluticasone 44 mcg 2 puffs twice daily and albuterol as needed before sports.\nFlu vaccine given.`, { person: LEO, kind: 'visit_notes', subkind: 'visit_notes', title: 'Leo asthma check 10/06/2026', origin: 'files', mime: 'application/pdf', source: 'other' }],
  ['doc-leo-bottle-albuterol-2026-03-02', '2026-03-02', `SUNBELT PHARMACY #212 (561) 555-0176\nRX 6401177   03/02/2026\nLEO DELGADO\nINHALE 2 PUFFS BY MOUTH EVERY 4 HOURS AS NEEDED FOR WHEEZING\nALBUTEROL HFA 90MCG INHALER\nQTY 1 (18 G)  REFILLS 3\nDR MAYA CHEN`, { person: LEO, kind: 'pill_bottle', subkind: 'pill_bottle', title: 'Inhaler label', origin: 'camera', source: 'photo' }],
  ['doc-leo-bottle-fluticasone-2026-03-02', '2026-03-02', `SUNBELT PHARMACY #212\nRX 6401178  03/02/2026\nLEO DELGADO\nINHALE 2 PUFFS TWICE DAILY. RINSE MOUTH AFTER USE\nFLUTICASONE PROP HFA 44MCG\nQTY 1 (10.6 G)  REFILLS 5\nDR MAYA CHEN`, { person: LEO, kind: 'pill_bottle', subkind: 'pill_bottle', title: 'Inhaler label', origin: 'camera', source: 'photo' }],
  ['doc-leo-receipt-2026-03-02', '2026-03-02', `SUNBELT PHARMACY #212\n03/02/26 16:22\nPATIENT: DELGADO, LEO\nINSURANCE: FLORIDA MEDICAID\nRX 6401177 ALBUTEROL HFA 90MCG INHALER  COPAY $0.00\nRX 6401178 FLUTICASONE PROP HFA 44MCG  COPAY $0.00\nRX TOTAL $0.00`, { person: LEO, kind: 'bill', subkind: 'bill', title: 'Sunbelt receipt (Leo)', origin: 'camera', source: 'photo' }],
  ['doc-leo-action-plan-2024-09-10', '2024-09-10', `ASTHMA ACTION PLAN - Leo Delgado - School year 2024-2025\nGREEN (doing well): fluticasone 44 mcg 2 puffs morning and night. Before sports: albuterol 2 puffs.\nYELLOW (cough, wheeze, tight chest): albuterol 2-4 puffs every 4 hours, call Dr. Chen (561) 555-0115.\nRED (very short of breath, lips blue): albuterol 6 puffs and CALL 911.\nAllergy: PEANUTS - EpiPen Jr in nurse office.`, { person: LEO, kind: 'other', subkind: 'pdf', title: 'Asthma action plan (school)', origin: 'files', mime: 'application/pdf', source: 'other' }],
  ['doc-leo-card-medicaid', '2022-03-01', `FLORIDA MEDICAID\nSunshine Kids Medicaid\nMember: LEO DELGADO\nMember ID: FLM5520194733\nPCP: MAYA CHEN MD (561) 555-0115\nMember services 1-866-555-0144`, { person: LEO, kind: 'insurance_card', subkind: 'insurance_card', title: 'Medicaid card (Leo)', origin: 'camera', source: 'photo' }],
  ['doc-leo-voice-2024-09-08', '2024-09-08', 'leo coughing a lot at night again using the blue inhaler like 4 times today call dr chen monday', { person: LEO, kind: 'visit_audio', subkind: 'voice_note', title: 'Voice note', origin: 'voice' }],
  ['doc-leo-msg-chen-2026-10-08', '2026-10-08', `From: Little Palms Pediatrics <portal@littlepalms.example>\nSubject: Leo's asthma check\nDate: October 8, 2026\n\nLeo's asthma is well controlled. Keep the controller inhaler (fluticasone) twice a day even when he feels fine. Next check in 6 months. - Dr. Chen`, { person: LEO, kind: 'other', subkind: 'email', title: "Leo's asthma check", origin: 'paste', sender_name: 'Little Palms Pediatrics', sender_email: 'portal@littlepalms.example', received: '2026-10-08' }],
];
for (const [id, d, t, o] of LEO_DOCS) doc(id, d, t, o);
put('contact_events', '2024-09-10', { person_id: LEO, id: 'ev-leo-2024-09-10', contact_id: CC.chen, kind: 'visit', at: ms('2024-09-10', 15), document_id: 'doc-leo-visit-2024-09-10', reason: 'asthma flare', state: 'done', cost_cents: 0 });
put('contact_events', '2025-08-25', { person_id: LEO, id: 'ev-leo-2025-08-25', contact_id: CC.chen, kind: 'visit', at: ms('2025-08-25', 15), document_id: 'doc-leo-visit-2025-08-25', reason: 'well child', state: 'done', cost_cents: 0 });
put('contact_events', '2026-10-06', { person_id: LEO, id: 'ev-leo-2026-10-06', contact_id: CC.chen, kind: 'visit', at: ms('2026-10-06', 15), document_id: 'doc-leo-visit-2026-10-06', reason: 'asthma check', state: 'done', cost_cents: 0 });
put('contact_events', '2026-03-02', { person_id: LEO, id: 'ev-leo-fill-2026-03-02', contact_id: CC.leoSunbelt, kind: 'fill', at: ms('2026-03-02', 16), document_id: 'doc-leo-receipt-2026-03-02', cost_cents: 0 });
put('visit_summaries', '2024-09-10', { person_id: LEO, id: 'vs-leo-2024-09-10', visited_on: '2024-09-10', doctor: 'Dr. Maya Chen', summary: 'Asthma flare. Started fluticasone 44 mcg 2 puffs twice daily as a controller. Albuterol as needed. School asthma plan updated.', med_changes: 'Started fluticasone', event_id: 'ev-leo-2024-09-10', source: 'other' });
put('visit_summaries', '2026-10-06', { person_id: LEO, id: 'vs-leo-2026-10-06', visited_on: '2026-10-06', doctor: 'Dr. Maya Chen', summary: 'Asthma well controlled. Peak flow 310 (best 330). Continue fluticasone and albuterol before sports. Flu vaccine given.', event_id: 'ev-leo-2026-10-06', source: 'other' });
put('prescriptions', '2026-03-02', { person_id: LEO, id: 'rx-leo-albuterol', medication_id: 'med-leo-albuterol', rx_number: '6401177', drug_text: 'ALBUTEROL HFA 90MCG INHALER', quantity: '1', refills_left: 3, last_filled_on: '2026-03-02', prescriber_id: CC.chen, pharmacy_id: CC.leoSunbelt, document_id: 'doc-leo-bottle-albuterol-2026-03-02' });
put('prescriptions', '2026-03-02', { person_id: LEO, id: 'rx-leo-fluticasone', medication_id: 'med-leo-fluticasone', rx_number: '6401178', drug_text: 'FLUTICASONE PROP HFA 44MCG', quantity: '1', refills_left: 5, last_filled_on: '2026-03-02', prescriber_id: CC.chen, pharmacy_id: CC.leoSunbelt, document_id: 'doc-leo-bottle-fluticasone-2026-03-02' });
put('vitals', '2026-10-06', { person_id: LEO, id: 'vt-leo-peakflow-2026-10-06', name: 'Peak flow', value_text: '310', unit: 'L/min', measured_on: '2026-10-06', source: 'other', source_detail: 'visit_notes', external_source: 'manual' });
put('facts', '2024-09-10', { person_id: LEO, id: 'fact-leo-soccer', kind: 'life', text: 'Plays soccer; uses albuterol before games' });
put('med_prices', '2026-03-02', { person_id: LEO, id: 'mp-leo-albuterol', medication_id: 'med-leo-albuterol', seller: 'Sunbelt Pharmacy #212', kind: 'insurance', price_cents: 0, quantity_text: '1 inhaler', checked_at: ms('2026-03-02'), source: 'photo' });
prov('medications', 'med-leo-albuterol', 'doc-leo-bottle-albuterol-2026-03-02', 'ALBUTEROL HFA 90MCG INHALER', 'raw_text', LEO);
prov('medications', 'med-leo-fluticasone', 'doc-leo-visit-2024-09-10', 'Start fluticasone HFA 44 mcg 2 puffs twice daily with spacer (controller).', 'started_on', LEO);
prov('allergies', 'alg-leo-peanut', 'doc-leo-action-plan-2024-09-10', 'Allergy: PEANUTS - EpiPen Jr in nurse office.', 'substance', LEO);
prov('coverages', 'cov-leo-medicaid', 'doc-leo-card-medicaid', 'Member ID: FLM5520194733', 'member_id', LEO);
prov('visit_summaries', 'vs-leo-2024-09-10', 'doc-leo-visit-2024-09-10', 'Assessment: Asthma, mild persistent, with flare', 'found', LEO);
prov('vitals', 'vt-leo-peakflow-2026-10-06', 'doc-leo-visit-2026-10-06', 'Peak flow 310 L/min', 'value_text', LEO);

/** Text of a document by id (for the self-test and question writers). */
export const docText = (id: string) => DOC_TEXT.get(id) ?? '';

/* ------------------------------------------------------------------ handles for questions.ts */
export const PCP_BP: Record<string, string> = BP;
export const PCP_WT: Record<string, number> = WT;
export const ENDO_FIRST: Record<string, string> = Object.fromEntries(ENDO.map((e) => [e[0], e[1][0]]));
export const EYE_IMPRESSION: Record<string, string> = Object.fromEntries(EYE.map((e) => [e[0], e[1]]));
export const LDL_DATES = Object.keys(LDL);
export const MAILORDER_DATES = ['2025-03-10', '2025-06-09', '2025-09-08', '2025-12-08', '2026-03-09', '2026-06-08', '2026-09-08', '2026-12-07'];
export const vaDate = va;
export const monthYear = (d: string) => `${MONTH[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
