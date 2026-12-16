/**
 * Knowledge-base test set, part 2: three more MADE-UP people for the search-quality categories the blind
 * test found weak (cloud privacy, "not in your records", current vs. old, facts only in notes, synonyms,
 * Spanish and Haitian Creole, tables of contents). Appended to KB after generate.ts; no random numbers, so
 * Rosa's and Leo's rows stay exactly as they were.
 *
 * EVERYTHING HERE IS INVENTED: Walter Brandt (heart failure, atrial fibrillation, kidney disease, gout),
 * his wife Joan Brandt (her own few rows), and Nina Ferraro (pregnant, thyroid). Every doctor, clinic,
 * pharmacy, ID and value is made up. Phone numbers are 555 numbers.
 */
import type { Row } from '@/lib/graph/points';
import { KB } from './generate';

export const WALT = 'walt';
export const JOAN = 'joan';
export const NINA = 'nina';

const ms = (d: string, h = 13) => Date.UTC(+d.slice(0, 4), +(d.slice(5, 7) || '1') - 1, +(d.slice(8, 10) || '1'), h, 0);
const us = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
const SOURCE_TABLES = new Set(['conditions', 'allergies', 'care_contacts', 'medications', 'med_prices', 'documents', 'contact_events', 'lab_results', 'facts', 'lab_reports', 'vaccines', 'vitals', 'visit_summaries']);
let person = WALT;
function put(table: string, day: string, row: Record<string, any> & { id: string }) {
  const r: Row = { ...row };
  if (table !== 'people') r.person_id ??= person;
  r.created_at ??= ms(day);
  r.updated_at ??= r.created_at;
  if (table !== 'people') r.status ??= 'confirmed';
  if (SOURCE_TABLES.has(table)) r.source ??= 'typed';
  (KB[table] ??= []).push(r);
}
const TEXT = new Map<string, string>();
function doc(id: string, day: string, text: string, o: { kind: string; subkind: string; title: string; origin?: string; sensitive?: number }) {
  TEXT.set(id, text);
  put('documents', day, {
    id, kind: o.kind, subkind: o.subkind, title: o.title, origin: o.origin ?? 'files', source: o.origin === 'voice' ? 'other' : o.origin === 'camera' ? 'photo' : 'typed',
    source_detail: o.origin === 'voice' ? 'voice' : null, file_path: `kb/${id}.txt`, mime: 'text/plain', extracted_text: text, keep_file: 0,
    sender_name: null, sender_email: null, received_at: null, sensitive: o.sensitive ?? 0, extract_state: 'done', page_count: null,
  });
}
export const docText2 = (id: string) => TEXT.get(id) ?? '';

/* ================================================================== WALTER BRANDT */
person = WALT;
put('people', '2023-01-05', { id: WALT, name: 'Walter Brandt', relation: 'me', birth_year: 1950, birth_date: '1950-02-11', sex: 'M', lang: 'en', zip: '23510', insurance: 'medicare', us_state: 'VA', household_size: 2 });
const W = { moreau: 'cc-w-moreau', haleC: 'cc-w-hale-cardio', haleN: 'cc-w-hale-neph', pharm: 'cc-w-larkspur', lab: 'cc-w-tidewater' };
put('care_contacts', '2023-01-05', { id: W.moreau, kind: 'doctor', name: 'Dr. Lucille Moreau', notes: 'internal medicine, Harbor Point Primary Care', relation: 'primary care', phone: '(757) 555-0140', is_primary: 1, active: 1 });
put('care_contacts', '2023-01-05', { id: W.haleC, kind: 'doctor', name: 'Dr. Samuel Hale', notes: 'cardiology, Bayview Heart Clinic', relation: 'specialist', phone: '(757) 555-0161', active: 1 });
put('care_contacts', '2024-05-02', { id: W.haleN, kind: 'doctor', name: 'Dr. Rebecca Hale', notes: 'nephrology (kidney doctor), Bayview Kidney Care', relation: 'specialist', phone: '(757) 555-0163', active: 1 });
put('care_contacts', '2023-01-05', { id: W.pharm, kind: 'pharmacy', name: 'Larkspur Pharmacy', phone: '(757) 555-0177', active: 1 });
put('care_contacts', '2023-01-05', { id: W.lab, kind: 'lab', name: 'Tidewater Labs', phone: '(757) 555-0131' });

put('conditions', '2023-01-05', { id: 'cond-w-hf', label: 'Heart failure with reduced ejection fraction', category: 'condition', since: '2019', clinical_status: 'active' });
put('conditions', '2023-01-05', { id: 'cond-w-afib', label: 'Atrial fibrillation', category: 'condition', since: '2019-03', clinical_status: 'active' });
put('conditions', '2024-05-02', { id: 'cond-w-ckd', label: 'Chronic kidney disease, stage 3b', category: 'condition', since: '2023', clinical_status: 'active' });
put('conditions', '2023-01-05', { id: 'cond-w-gout', label: 'Gout', category: 'condition', since: '2022-07', clinical_status: 'active' });
put('conditions', '2023-01-05', { id: 'cond-w-fh-stroke', label: 'Stroke (father)', category: 'family_history', relative: 'father', onset_age: 70 });

type Med = { id: string; display: string; raw: string; dose: string; strength: string; reason: string; start: string; stop?: string; stop_reason?: string; by: string; kind?: string };
const WMEDS: Med[] = [
  { id: 'med-w-warfarin', display: 'Warfarin 5 mg', raw: 'Coumadin 5 mg', dose: 'once a day, dose by INR', strength: '5 mg', reason: 'atrial fibrillation (blood thinner)', start: '2019-03-01', stop: '2024-02-12', stop_reason: 'INR kept swinging out of range; changed to apixaban', by: W.haleC },
  { id: 'med-w-apixaban', display: 'Apixaban 5 mg', raw: 'Eliquis 5 mg', dose: 'twice a day', strength: '5 mg', reason: 'atrial fibrillation (blood thinner)', start: '2024-02-12', by: W.haleC },
  { id: 'med-w-furosemide', display: 'Furosemide 40 mg', raw: 'Lasix 40 mg', dose: 'once a day in the morning', strength: '40 mg', reason: 'heart failure (fluid)', start: '2020-05-01', stop: '2025-06-03', stop_reason: 'legs still swelling; changed to torsemide', by: W.haleC },
  { id: 'med-w-torsemide', display: 'Torsemide 20 mg', raw: 'Demadex 20 mg', dose: 'once a day in the morning', strength: '20 mg', reason: 'heart failure (fluid)', start: '2025-06-03', by: W.haleC },
  { id: 'med-w-metoprolol', display: 'Metoprolol succinate ER 50 mg', raw: 'Toprol XL 50', dose: 'once a day', strength: '50 mg', reason: 'heart failure and heart rate', start: '2019-03-01', by: W.haleC },
  { id: 'med-w-entresto', display: 'Sacubitril-valsartan 49-51 mg', raw: 'Entresto 49/51', dose: 'twice a day', strength: '49-51 mg', reason: 'heart failure', start: '2023-01-10', by: W.haleC },
  { id: 'med-w-allopurinol', display: 'Allopurinol 100 mg', raw: 'allopurinol 100', dose: 'once a day', strength: '100 mg', reason: 'gout', start: '2022-08-01', by: W.moreau },
  { id: 'med-w-colchicine', display: 'Colchicine 0.6 mg', raw: 'Colcrys 0.6', dose: 'once a day during a flare', strength: '0.6 mg', reason: 'gout flare', start: '2022-07-20', stop: '2022-09-01', stop_reason: 'flare over', by: W.moreau },
  { id: 'med-w-kcl', display: 'Potassium chloride ER 20 mEq', raw: 'K-Dur 20', dose: 'once a day', strength: '20 mEq', reason: 'low potassium from the water pill', start: '2020-05-01', by: W.haleC },
  { id: 'med-w-ondansetron', display: 'Ondansetron 4 mg', raw: 'Zofran 4 mg', dose: 'every 8 hours as needed for nausea', strength: '4 mg', reason: 'nausea after a stomach bug', start: '2025-02-01', stop: '2025-03-01', stop_reason: 'not needed', by: W.moreau },
];
for (const m of WMEDS)
  put('medications', m.start < '2023-01-05' ? '2023-01-05' : m.start, {
    id: m.id, raw_text: m.raw, display: m.display, dose_text: m.dose, strength: m.strength, form: 'tablet', sig: m.dose, rxcui: null, reason: m.reason, started_on: m.start,
    stopped_on: m.stop ?? null, taking: m.stop ? 'no' : 'yes', stop_reason: m.stop_reason ?? null, prescriber_id: m.by, pharmacy_id: W.pharm, kind: m.kind ?? 'rx',
  });

const wlab = (id: string, name: string, key: string, day: string, value: number | null, text: string, unit: string, ref: string, flag: string | null, sensitive = 0) =>
  put('lab_results', day, { id, test_key: key, name, value, value_text: text, unit, ref_text: ref, flag, observed_on: day, lab_id: W.lab, result_status: 'final', source: 'other', source_detail: 'pdf', sensitive });
wlab('lr-w-creat-2024-03-04', 'Creatinine', 'x:creatinine', '2024-03-04', 1.6, '1.6', 'mg/dL', '0.70-1.30', 'H');
wlab('lr-w-creat-2025-03-10', 'Creatinine', 'x:creatinine', '2025-03-10', 1.7, '1.7', 'mg/dL', '0.70-1.30', 'H');
wlab('lr-w-creat-2026-10-05', 'Creatinine', 'x:creatinine', '2026-10-05', 1.9, '1.9', 'mg/dL', '0.70-1.30', 'H');
wlab('lr-w-egfr-2024-03-04', 'eGFR', 'egfr', '2024-03-04', 44, '44', 'mL/min/1.73m2', '>59', 'L');
wlab('lr-w-egfr-2025-03-10', 'eGFR', 'egfr', '2025-03-10', 41, '41', 'mL/min/1.73m2', '>59', 'L');
wlab('lr-w-egfr-2026-10-05', 'eGFR', 'egfr', '2026-10-05', 36, '36', 'mL/min/1.73m2', '>59', 'L');
wlab('lr-w-inr-2023-06-12', 'INR', 'x:inr', '2023-06-12', 3.8, '3.8', '', '2.0-3.0', 'H');
wlab('lr-w-inr-2023-11-06', 'INR', 'x:inr', '2023-11-06', 1.6, '1.6', '', '2.0-3.0', 'L');
wlab('lr-w-inr-2024-01-22', 'INR', 'x:inr', '2024-01-22', 4.1, '4.1', '', '2.0-3.0', 'H');
wlab('lr-w-uric-2022-07-20', 'Uric acid', 'x:uric-acid', '2023-01-05', 9.4, '9.4', 'mg/dL', '3.5-7.2', 'H');
wlab('lr-w-uric-2026-03-09', 'Uric acid', 'x:uric-acid', '2026-03-09', 5.8, '5.8', 'mg/dL', '3.5-7.2', null);
wlab('lr-w-bnp-2026-09-02', 'BNP (B-type natriuretic peptide)', 'x:bnp', '2026-09-02', 610, '610', 'pg/mL', '<100', 'H');
wlab('lr-w-k-2026-10-05', 'Potassium', 'k', '2026-10-05', 4.6, '4.6', 'mmol/L', '3.5-5.1', null);
wlab('lr-w-hiv-2025-04-14', 'HIV-1/2 antigen/antibody screen', 'x:hiv-1-2-ag-ab-screen', '2025-04-14', null, 'Nonreactive', '', 'Nonreactive', null, 1);
wlab('lr-w-hcv-2025-04-14', 'Hepatitis C antibody', 'x:hcv-ab', '2025-04-14', null, 'Nonreactive', '', 'Nonreactive', null, 1);
wlab('lr-w-uds-2026-02-17', 'Urine drug screen (9 panel)', 'x:uds', '2026-02-17', null, 'Negative', '', 'Negative', null, 1);

const wvisit = (id: string, day: string, doctor: string, summary: string, med_changes: string | null, docId: string, contact: string) => {
  put('contact_events', day, { id: `ev-${id}`, contact_id: contact, kind: 'visit', at: ms(day, 15), document_id: docId, state: 'done' });
  put('visit_summaries', day, { id, visited_on: day, doctor, summary, med_changes, event_id: `ev-${id}`, source: 'other', source_detail: 'visit_notes' });
};
doc('doc-w-cardio-2024-02-12', '2024-02-12', `BAYVIEW HEART CLINIC\nSamuel Hale, MD - Cardiology\nPatient: Walter Brandt  DOB 02/11/1950  Visit: 02/12/2024\nReason: atrial fibrillation follow-up, anticoagulation\nINR has been out of range (1.6 to 4.1) over the last 6 months despite weekly checks.\nPlan: Stop warfarin today. Start apixaban (Eliquis) 5 mg twice daily tomorrow morning. No more INR checks needed.\nHeart rate controlled on metoprolol.\nFollow up 4 months.`, { kind: 'visit_notes', subkind: 'visit_notes', title: `Cardiology visit ${us('2024-02-12')}` });
wvisit('vs-w-cardio-2024-02-12', '2024-02-12', 'Dr. Samuel Hale', 'Atrial fibrillation follow-up. Blood thinner changed.', 'Stopped warfarin; started apixaban', 'doc-w-cardio-2024-02-12', W.haleC);
doc('doc-w-cardio-2025-06-03', '2025-06-03', `BAYVIEW HEART CLINIC\nSamuel Hale, MD - Cardiology\nPatient: Walter Brandt  Visit: 06/03/2025\nReason: leg swelling, heart failure\nAnkles 2+ swelling on furosemide 40 mg daily. Weight up 6 pounds in 3 weeks.\nPlan: Stop furosemide. Start torsemide 20 mg once daily in the morning. Keep potassium chloride 20 mEq.\nFollow up 3 months.`, { kind: 'visit_notes', subkind: 'visit_notes', title: `Cardiology visit ${us('2025-06-03')}` });
wvisit('vs-w-cardio-2025-06-03', '2025-06-03', 'Dr. Samuel Hale', 'Heart failure follow-up for swelling. Water pill changed.', 'Stopped furosemide; started torsemide', 'doc-w-cardio-2025-06-03', W.haleC);
doc('doc-w-cardio-2026-09-14', '2026-09-14', `BAYVIEW HEART CLINIC\nSamuel Hale, MD - Cardiology\nPatient: Walter Brandt  Visit: 09/14/2026\nReason: heart failure follow-up\nEcho 09/02/2026: left ventricular ejection fraction (LVEF) 35%, up from 30% in 2024. Mild mitral regurgitation.\nBNP 610. Weight up 4 pounds this month.\nSocial: lives with his wife Joan, who drives him to visits.\nPlan: Increase torsemide to 40 mg once daily (was 20 mg). Continue apixaban 5 mg twice daily, metoprolol and Entresto.\nLimit sodium (salt) to 2,000 mg a day. Limit fluids to 2 liters (about 64 ounces) a day.\nWeigh every morning. Call if weight goes up 3 pounds in a day or 5 pounds in a week.\nRecheck BMP (kidney function and potassium) in 2 weeks.\nFollow up 3 months.`, { kind: 'visit_notes', subkind: 'visit_notes', title: `Cardiology visit ${us('2026-09-14')}` });
wvisit('vs-w-cardio-2026-09-14', '2026-09-14', 'Dr. Samuel Hale', 'Heart failure follow-up. Medicines adjusted.', null, 'doc-w-cardio-2026-09-14', W.haleC);
doc('doc-w-neph-2026-05-20', '2026-05-20', `BAYVIEW KIDNEY CARE\nRebecca Hale, MD - Nephrology\nPatient: Walter Brandt  Visit: 05/20/2026\nAssessment: Chronic kidney disease stage 3b, stable. Creatinine 1.8, eGFR 38.\nAvoid ibuprofen (Advil, Motrin), naproxen (Aleve) and other NSAIDs; acetaminophen is OK for pain.\nDiet: limit high-potassium foods (bananas, oranges, potatoes, tomatoes).\nRecheck kidney labs in 3 months.\nFollow up 6 months.`, { kind: 'visit_notes', subkind: 'visit_notes', title: `Kidney visit ${us('2026-05-20')}` });
wvisit('vs-w-neph-2026-05-20', '2026-05-20', 'Dr. Rebecca Hale', 'Kidney disease follow-up. Stable.', null, 'doc-w-neph-2026-05-20', W.haleN);
doc('doc-w-diet-2026-09-14', '2026-09-14', `LOW-SALT EATING FOR HEART FAILURE (Bayview Heart Clinic handout)\nGoal: under 2,000 mg sodium a day.\nFoods to avoid: canned soup, deli meat and ham, frozen dinners, pickles, soy sauce, fast food, salted chips.\nBetter choices: fresh or frozen vegetables, fresh chicken or fish, herbs and lemon instead of salt.`, { kind: 'other', subkind: 'pdf', title: 'Low-salt diet handout' });
doc('doc-w-gout-2022-07-20', '2023-01-05', `HARBOR POINT PRIMARY CARE\nLucille Moreau, MD\nPatient: Walter Brandt  Visit: 07/20/2022\nGouty arthritis flare, left big toe. Uric acid 9.4.\nPlan: colchicine 0.6 mg daily until the flare settles; start allopurinol 100 mg daily after the flare.`, { kind: 'visit_notes', subkind: 'visit_notes', title: `Primary care visit ${us('2022-07-20')}` });
doc('doc-w-voice-2026-10-02', '2026-10-02', 'legs cramping at night since the torsemide went up ask dr hale the heart one about it also need the kidney blood test', { kind: 'visit_audio', subkind: 'voice_note', title: 'Voice note', origin: 'voice' });
doc('doc-w-bp-log-2026-11-28', '2026-11-28', `Walter home blood pressure log ending 11/28/2026\n11/16/26  AM  122/74  pulse 64\n11/20/26  AM  118/72  pulse 61\n11/24/26  AM  124/76  pulse 66\n11/28/26  AM  120/70  pulse 62`, { kind: 'other', subkind: 'pasted_text', title: 'Home blood pressure log 11/28/2026', origin: 'paste' });
doc('doc-w-bp-log-2026-03-28', '2026-03-28', `Walter home blood pressure log ending 03/28/2026\n03/16/26  AM  134/82  pulse 70\n03/22/26  AM  131/80  pulse 68\n03/28/26  AM  136/84  pulse 72`, { kind: 'other', subkind: 'pasted_text', title: 'Home blood pressure log 03/28/2026', origin: 'paste' });
doc('doc-w-medicare-summary-2026-11-30', '2026-11-30', [
  'MEDICARE HEALTH RECORD SUMMARY - Walter Brandt', 'Report date: 11/30/2026', '',
  'Table of Contents', '  1. Demographics', '  2. Medications', '  3. Problems', '  4. Lab Results', '  5. Vital Signs and Readings', '  6. Self-Reported Blood Pressure', '  7. Immunizations', '  8. Appointments', '',
  '1. DEMOGRAPHICS', 'Name: BRANDT, WALTER', 'Date of birth: 02/11/1950', 'Marital status: Married', '',
  '2. MEDICATIONS', 'Apixaban 5 mg twice daily (active)', 'Torsemide (active)', 'Metoprolol succinate ER 50 mg (active)', 'Warfarin 5 mg (discontinued 02/12/2024)', 'Furosemide 40 mg (discontinued 06/03/2025)', '',
  '3. PROBLEMS', 'Heart failure with reduced ejection fraction', 'Atrial fibrillation', 'Chronic kidney disease stage 3b', 'Gout', '',
  '5. VITAL SIGNS AND READINGS', 'Blood pressure 126/78 (clinic, 09/14/2026)', 'Weight 204 lb (09/14/2026)', '',
  '8. APPOINTMENTS', 'Next cardiology visit: 12/16/2026 with Dr. Samuel Hale', 'Next kidney visit: 11/18/2026 with Dr. Rebecca Hale (done)',
].join('\n'), { kind: 'other', subkind: 'pdf', title: 'Medicare health record summary' });
put('vitals', '2026-09-14', { id: 'vt-w-bp-2026-09-14', name: 'Blood pressure', value_text: '126/78', unit: 'mmHg', measured_on: '2026-09-14', value_num: 126, value2_num: 78, source: 'other', source_detail: 'visit_notes', external_source: 'manual' });
put('vitals', '2026-09-14', { id: 'vt-w-wt-2026-09-14', name: 'Weight', value_text: '204', unit: 'lb', measured_on: '2026-09-14', value_num: 204, source: 'other', source_detail: 'visit_notes', external_source: 'manual' });
put('care_orders', '2026-09-14', { id: 'ord-w-bmp', kind: 'lab', what: 'BMP recheck (kidney function and potassium)', from_contact_id: W.haleC, to_contact_id: W.lab, ordered_on: '2026-09-14', due_by: '2026-09-28', state: 'done' });
put('care_orders', '2026-05-20', { id: 'ord-w-kidney-labs', kind: 'lab', what: 'Kidney labs recheck', from_contact_id: W.haleN, to_contact_id: W.lab, ordered_on: '2026-05-20', due_by: '2026-08-20', state: 'open' });
put('vaccines', '2026-10-01', { id: 'vx-w-flu-2026', name: 'Influenza (flu) vaccine', given_on: '2026-10-01' });
put('facts', '2023-01-05', { id: 'fact-w-retired', kind: 'life', text: 'Retired shipyard welder; walks 20 minutes most days' });

/* ================================================================== JOAN BRANDT (Walter's wife: her own rows) */
person = JOAN;
put('people', '2023-01-05', { id: JOAN, name: 'Joan Brandt', relation: 'spouse', birth_year: 1953, sex: 'F', lang: 'en', zip: '23510', us_state: 'VA' });
put('medications', '2024-01-10', { id: 'med-j-alendronate', raw_text: 'Fosamax 70', display: 'Alendronate 70 mg', dose_text: 'once a week', strength: '70 mg', form: 'tablet', sig: 'once weekly', reason: 'osteoporosis', started_on: '2024-01-10', taking: 'yes', kind: 'rx' });
put('conditions', '2024-01-10', { id: 'cond-j-osteo', label: 'Osteoporosis', category: 'condition', since: '2024-01', clinical_status: 'active' });
put('procedures', '2025-04-08', { id: 'proc-j-knee', name: 'Right knee replacement', done_on: '2025-04-08' });

/* ================================================================== NINA FERRARO */
person = NINA;
put('people', '2025-01-05', { id: NINA, name: 'Nina Ferraro', relation: 'me', birth_year: 1997, birth_date: '1997-08-30', sex: 'F', lang: 'es', zip: '33125', insurance: 'employer', us_state: 'FL' });
const N = { vidal: 'cc-n-vidal', webb: 'cc-n-webb', pharm: 'cc-n-carerite', lab: 'cc-n-lab' };
put('care_contacts', '2026-06-10', { id: N.vidal, kind: 'doctor', name: 'Dr. Elena Vidal', notes: 'obstetrics and gynecology, Bayfront Women\'s Health', relation: 'specialist', phone: '(305) 555-0182', active: 1 });
put('care_contacts', '2025-01-05', { id: N.webb, kind: 'doctor', name: 'Dr. Marcus Webb', notes: 'family medicine, Riverside Family Clinic', relation: 'primary care', phone: '(305) 555-0148', is_primary: 1, active: 1 });
put('care_contacts', '2025-01-05', { id: N.pharm, kind: 'pharmacy', name: 'CareRite Pharmacy', phone: '(305) 555-0170', active: 1 });
put('care_contacts', '2025-01-05', { id: N.lab, kind: 'lab', name: 'Biscayne Lab Services', phone: '(305) 555-0135' });
put('conditions', '2025-01-05', { id: 'cond-n-hypothyroid', label: 'Hypothyroidism', category: 'condition', since: '2021', clinical_status: 'active' });
put('conditions', '2026-06-10', { id: 'cond-n-preg', label: 'Pregnancy', category: 'condition', since: '2026-05', clinical_status: 'active' });
put('conditions', '2026-09-22', { id: 'cond-n-ghtn', label: 'Gestational hypertension', category: 'condition', since: '2026-09', clinical_status: 'active' });
put('conditions', '2026-09-22', { id: 'cond-n-anemia', label: 'Iron deficiency anemia', category: 'condition', since: '2026-09', clinical_status: 'active' });
const nmed = (id: string, display: string, raw: string, dose: string, reason: string, start: string, by: string, stop?: string) =>
  put('medications', start, { id, raw_text: raw, display, dose_text: dose, strength: '', form: 'tablet', sig: dose, reason, started_on: start, stopped_on: stop ?? null, taking: stop ? 'no' : 'yes', prescriber_id: by, pharmacy_id: N.pharm, kind: 'rx' });
nmed('med-n-levo', 'Levothyroxine 75 mcg', 'Synthroid 75', 'once a day before breakfast', 'hypothyroidism', '2025-01-05', N.webb);
nmed('med-n-prenatal', 'Prenatal vitamin with DHA', 'prenatal vitamins', 'once a day', 'pregnancy', '2026-06-10', N.vidal);
nmed('med-n-labetalol', 'Labetalol 100 mg', 'labetalol 100', 'twice a day', 'high blood pressure in pregnancy', '2026-09-22', N.vidal);
nmed('med-n-ondansetron', 'Ondansetron 4 mg', 'Zofran 4mg', 'as needed for nausea', 'nausea of pregnancy', '2026-06-10', N.vidal, '2026-08-15');
nmed('med-n-iron', 'Ferrous sulfate 325 mg', 'iron pills', 'once a day', 'iron deficiency anemia', '2026-09-22', N.vidal);
const nlab = (id: string, name: string, key: string, day: string, value: number | null, text: string, unit: string, ref: string, sensitive = 0) =>
  put('lab_results', day, { id, test_key: key, name, value, value_text: text, unit, ref_text: ref, observed_on: day, lab_id: N.lab, result_status: 'final', source: 'other', source_detail: 'pdf', sensitive });
nlab('lr-n-hcg-2026-06-10', 'hCG, quantitative (pregnancy test)', 'x:hcg', '2026-06-10', 18400, '18400', 'mIU/mL', '<5', 1);
nlab('lr-n-rpr-2026-06-10', 'RPR (syphilis screen)', 'x:rpr', '2026-06-10', null, 'Nonreactive', '', 'Nonreactive', 1);
nlab('lr-n-hiv-2026-06-10', 'HIV-1/2 antigen/antibody screen', 'x:hiv-1-2-ag-ab-screen', '2026-06-10', null, 'Nonreactive', '', 'Nonreactive', 1);
nlab('lr-n-ct-2026-06-10', 'Chlamydia trachomatis NAAT', 'x:chlamydia', '2026-06-10', null, 'Not detected', '', 'Not detected', 1);
nlab('lr-n-tsh-2026-06-10', 'TSH', 'tsh', '2026-06-10', 3.1, '3.1', 'mIU/L', '0.40-4.50');
nlab('lr-n-tsh-2025-11-04', 'TSH', 'tsh', '2025-11-04', 5.6, '5.6', 'mIU/L', '0.40-4.50');
nlab('lr-n-hgb-2026-09-22', 'Hemoglobin', 'hgb', '2026-09-22', 10.4, '10.4', 'g/dL', '11.7-15.5');
nlab('lr-n-ferritin-2026-09-22', 'Ferritin', 'x:ferritin', '2026-09-22', 9, '9', 'ng/mL', '16-154');
put('vaccines', '2019-03-02', { id: 'vx-n-hpv3', name: 'HPV vaccine, dose 3', given_on: '2019-03-02', dose_number: 3, series_doses: 3 });
put('vaccines', '2026-10-14', { id: 'vx-n-flu-2026', name: 'Influenza (flu) vaccine', given_on: '2026-10-14' });
doc('doc-n-ob-2026-09-22', '2026-09-22', `BAYFRONT WOMEN'S HEALTH\nElena Vidal, MD\nPatient: Nina Ferraro  Visit: 09/22/2026\nPrenatal visit, 20 weeks pregnant. BP 146/94 and 148/92.\nAssessment: gestational hypertension; iron deficiency anemia (Hgb 10.4, ferritin 9).\nPlan: start labetalol 100 mg twice daily. Start ferrous sulfate 325 mg daily. Continue prenatal vitamins.\nCheck BP at home twice a day.`, { kind: 'visit_notes', subkind: 'visit_notes', title: `OB visit ${us('2026-09-22')}`, sensitive: 1 });
put('contact_events', '2026-09-22', { id: 'ev-n-ob-2026-09-22', contact_id: N.vidal, kind: 'visit', at: ms('2026-09-22', 15), document_id: 'doc-n-ob-2026-09-22', state: 'done' });
doc('doc-n-pcp-2025-11-04', '2025-11-04', `RIVERSIDE FAMILY CLINIC\nMarcus Webb, MD\nPatient: Nina Ferraro  Visit: 11/04/2025\nHypothyroidism. TSH 5.6, a little high. Tired.\nPlan: increase levothyroxine to 75 mcg daily (was 50 mcg). Recheck TSH in 6 to 8 weeks.`, { kind: 'visit_notes', subkind: 'visit_notes', title: `Primary care visit ${us('2025-11-04')}` });
put('contact_events', '2025-11-04', { id: 'ev-n-pcp-2025-11-04', contact_id: N.webb, kind: 'visit', at: ms('2025-11-04', 15), document_id: 'doc-n-pcp-2025-11-04', state: 'done' });
put('visit_summaries', '2025-11-04', { id: 'vs-n-pcp-2025-11-04', visited_on: '2025-11-04', doctor: 'Dr. Marcus Webb', summary: 'Thyroid check. Levothyroxine raised to 75 mcg.', med_changes: 'Levothyroxine 50 to 75 mcg', event_id: 'ev-n-pcp-2025-11-04', source: 'other', source_detail: 'visit_notes' });
doc('doc-n-es-2025-11-05', '2025-11-05', 'Nota: el doctor Webb me subió la levotiroxina a 75 mcg. Tengo que repetir el análisis de tiroides en 6 a 8 semanas.', { kind: 'other', subkind: 'pasted_text', title: 'Nota', origin: 'paste' });
