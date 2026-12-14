/**
 * The graph test set's made-up family (docs/architecture/graph-core.md §12). No real person's data.
 * Rosa Díaz, 54, no insurance, type 2 diabetes, and her son Leo, 12, asthma.
 * Rows use the real column names of src/lib/repo/schema.ts, so the walk reads them the same way.
 */
export type Row = Record<string, string | number | null> & { id: string };
export type Fixture = Record<string, Row[]>;

const P = 'rosa';
const K = 'leo';

export const FIXTURE: Fixture = {
  people: [
    { id: P, name: 'Rosa', relation: 'me', birth_year: 1972, sex: 'F', lang: 'en', zip: '33411', insurance: 'none', us_state: 'FL' },
    { id: K, name: 'Leo', relation: 'child', birth_year: 2014, sex: 'M', lang: 'en', zip: '33411', insurance: 'medicaid', us_state: 'FL' },
  ],
  conditions: [
    { id: 'c1', person_id: P, label: 'Type 2 diabetes', category: 'condition', code: 'c_diabetes', since: '2021' },
    { id: 'c2', person_id: P, label: 'High blood pressure', category: 'condition', code: 'c_bp', since: '2019' },
    { id: 'c3', person_id: P, label: 'High cholesterol', category: 'condition', code: 'c_chol' },
    { id: 'c4', person_id: P, label: 'Heart disease (mother)', category: 'family_history', code: 'f_heart' },
    { id: 'c5', person_id: P, label: 'Tired all the time', category: 'symptom' },
    { id: 'c6', person_id: P, label: 'Knee pain', category: 'symptom' },
    { id: 'c7', person_id: K, label: 'Asthma', category: 'condition', code: 'c_asthma' },
  ],
  allergies: [
    { id: 'a1', person_id: P, substance: 'Penicillin', reaction: 'hives', severity: 'moderate' },
    { id: 'a2', person_id: K, substance: 'Peanuts', reaction: 'throat swelling', severity: 'severe' },
  ],
  care_contacts: [
    { id: 'd1', person_id: P, kind: 'doctor', name: 'Dr. Anita Patel', notes: 'family medicine', is_primary: 1, phone: '561-555-0101' },
    { id: 'd2', person_id: P, kind: 'doctor', name: 'Dr. Kevin Ross', notes: 'eye doctor' },
    { id: 'ph1', person_id: P, kind: 'pharmacy', name: 'Walgreens Okeechobee Blvd' },
    { id: 'ph2', person_id: P, kind: 'pharmacy', name: 'Mark Cuban Cost Plus Drugs', notes: 'mail order' },
    { id: 'lab1', person_id: P, kind: 'lab', name: 'Labcorp Royal Palm Beach' },
    { id: 'cl1', person_id: P, kind: 'chc', name: 'Caridad Center', sliding_fee: 1 },
    { id: 'd3', person_id: K, kind: 'doctor', name: 'Dr. Maya Chen', notes: 'pediatrician', is_primary: 1 },
  ],
  medications: [
    { id: 'm1', person_id: P, raw_text: 'metformin 500 mg', display: 'Metformin 500 mg', dose_text: 'twice a day', kind: 'rx', reason: 'diabetes', prescriber_id: 'd1', pharmacy_id: 'ph1', started_on: '2021-04-01', rxcui: '861007' },
    { id: 'm2', person_id: P, raw_text: 'lisinopril 10 mg', display: 'Lisinopril 10 mg', dose_text: 'once a day', kind: 'rx', reason: 'blood pressure', prescriber_id: 'd1', pharmacy_id: 'ph1', rxcui: '314076' },
    { id: 'm3', person_id: P, raw_text: 'atorvastatin 20 mg', display: 'Atorvastatin 20 mg', dose_text: 'at night', kind: 'rx', reason: 'cholesterol', prescriber_id: 'd1', pharmacy_id: 'ph2', rxcui: '617310' },
    { id: 'm4', person_id: P, raw_text: 'biotin 5000 mcg', display: 'Biotin 5,000 mcg', dose_text: 'once a day', kind: 'supplement', reason: 'hair and nails' },
    { id: 'm5', person_id: P, raw_text: 'vitamin d3 2000 iu', display: 'Vitamin D3 2,000 IU', dose_text: 'once a day', kind: 'supplement' },
    { id: 'm6', person_id: P, raw_text: 'fish oil', display: 'Fish oil 1,000 mg', dose_text: 'once a day', kind: 'supplement', reason: 'cholesterol' },
    { id: 'm7', person_id: P, raw_text: 'ibuprofen 200 mg', display: 'Ibuprofen 200 mg', dose_text: 'as needed', kind: 'otc', reason: 'knee pain', taking: 'as_needed' },
    { id: 'm8', person_id: K, raw_text: 'albuterol inhaler', display: 'Albuterol inhaler', dose_text: '2 puffs as needed', kind: 'rx', reason: 'asthma', prescriber_id: 'd3' },
  ],
  med_prices: [
    { id: 'pr1', person_id: P, medication_id: 'm1', seller: 'Walgreens', kind: 'cash', price_cents: 1899, quantity_text: '60 tablets', checked_at: '2026-12-01' },
    { id: 'pr2', person_id: P, medication_id: 'm1', seller: 'Cost Plus Drugs', kind: 'mail_order', price_cents: 420, quantity_text: '60 tablets', checked_at: '2026-12-01' },
    { id: 'pr3', person_id: P, medication_id: 'm2', seller: 'Walgreens', kind: 'cash', price_cents: 1200, quantity_text: '30 tablets', checked_at: '2026-12-01' },
    { id: 'pr4', person_id: P, medication_id: 'm3', seller: 'Cost Plus Drugs', kind: 'mail_order', price_cents: 510, quantity_text: '30 tablets', checked_at: '2026-12-01' },
  ],
  prescriptions: [
    { id: 'rx1', person_id: P, medication_id: 'm1', rx_number: '6012345', refills_left: 0, days_supply: 30, last_filled_on: '2026-11-20', next_fill_on: '2026-12-20', prescriber_id: 'd1', pharmacy_id: 'ph1' },
    { id: 'rx2', person_id: P, medication_id: 'm2', rx_number: '6012346', refills_left: 3, days_supply: 30, last_filled_on: '2026-12-05', next_fill_on: '2027-01-04', prescriber_id: 'd1', pharmacy_id: 'ph1' },
  ],
  contact_events: [
    { id: 'e1', person_id: P, contact_id: 'd1', kind: 'visit', at: '2026-11-10', cost_cents: 7500 },
    { id: 'e2', person_id: P, contact_id: 'lab1', kind: 'lab_draw', at: '2026-11-03', cost_cents: 4500 },
    { id: 'e3', person_id: P, contact_id: 'ph1', kind: 'fill', at: '2026-11-20' },
  ],
  visit_summaries: [
    {
      id: 'v1',
      person_id: P,
      visited_on: '2026-11-10',
      doctor: 'Dr. Patel',
      summary: 'A1c went up to 7.4. Walk 20 minutes a day and cut back on sweet drinks. Recheck A1c in 3 months. Referral for a diabetic eye exam. Keep the blood pressure medicine.',
      found: 'A1c higher than last time',
      tests: 'A1c in 3 months',
      follow_up: 'Recheck A1c',
      follow_up_on: '2027-02-10',
      event_id: 'e1',
    },
  ],
  lab_reports: [{ id: 'r1', person_id: P, collected_on: '2026-11-03', lab_name: 'Labcorp', ordering_doctor: 'Anita Patel MD', result_count: 6 }],
  lab_results: [
    { id: 'l1', person_id: P, test_key: 'a1c', name: 'Hemoglobin A1c', value: 7.4, unit: '%', ref_text: '4.8-5.6', ref_low: 4.8, ref_high: 5.6, flag: 'H', observed_on: '2026-11-03', report_id: 'r1', lab_id: 'lab1' },
    { id: 'l2', person_id: P, test_key: 'a1c', name: 'Hemoglobin A1c', value: 6.9, unit: '%', ref_text: '4.8-5.6', ref_low: 4.8, ref_high: 5.6, flag: 'H', observed_on: '2026-05-02' },
    { id: 'l3', person_id: P, test_key: 'ldl', name: 'LDL Chol Calc (NIH)', value: 131, unit: 'mg/dL', ref_text: '0-99', ref_low: 0, ref_high: 99, flag: 'H', observed_on: '2026-11-03', report_id: 'r1', lab_id: 'lab1' },
    { id: 'l4', person_id: P, test_key: 'tsh', name: 'TSH', value: 0.2, unit: 'uIU/mL', ref_text: '0.450-4.500', ref_low: 0.45, ref_high: 4.5, flag: 'L', observed_on: '2026-11-03', report_id: 'r1', lab_id: 'lab1' },
    { id: 'l5', person_id: P, test_key: 'egfr', name: 'eGFR', value: 88, unit: 'mL/min/1.73', ref_text: '>59', ref_low: 60, observed_on: '2026-11-03', report_id: 'r1', lab_id: 'lab1' },
    { id: 'l6', person_id: P, test_key: 'hiv', name: 'HIV Ag/Ab Screen', value_text: 'Non Reactive', observed_on: '2026-11-03', report_id: 'r1', lab_id: 'lab1', sensitive: 1 },
  ],
  vitals: [
    { id: 'vt1', person_id: P, name: 'Blood pressure', value_text: '138/86', unit: 'mmHg', measured_on: '2026-12-01' },
    // From devices (Apple Health, Health Connect): one series point per reading, not a point each (Phase 6).
    { id: 'vw1', person_id: P, name: 'Weight', value_text: '186', unit: 'lb', measured_on: '2026-10-01', source: 'healthkit', external_source: 'healthkit', external_id: 'hk-w1' },
    { id: 'vw2', person_id: P, name: 'Weight', value_text: '184.2', unit: 'lb', measured_on: '2026-11-15', source: 'healthkit', external_source: 'healthkit', external_id: 'hk-w2' },
    { id: 'vw3', person_id: P, name: 'Weight', value_text: '182.4', unit: 'lb', measured_on: '2026-12-12', source: 'healthkit', external_source: 'healthkit', external_id: 'hk-w3' },
    { id: 'vo1', person_id: K, name: 'Oxygen level', value_text: '97', unit: '%', measured_on: '2026-12-11', source: 'other', source_detail: 'health_connect', external_source: 'health_connect', external_id: 'hc-o1' },
    { id: 'vo2', person_id: K, name: 'Oxygen level', value_text: '95', unit: '%', measured_on: '2026-12-12', source: 'other', source_detail: 'health_connect', external_source: 'health_connect', external_id: 'hc-o2' },
  ],
  vaccines: [
    { id: 'vx1', person_id: P, name: 'Flu shot', given_on: '2025-10-15' },
    // From a hospital record (FHIR), with where it came from (Phase 6).
    { id: 'vx2', person_id: K, name: 'Tdap vaccine', given_on: '2026-08-20', source: 'other', source_detail: 'health_records', source_ref: 'fhir:Immunization/imm-77' },
  ],
  procedures: [{ id: 'pc1', person_id: P, name: 'Colonoscopy', done_on: '2019-06-01', notes: 'normal' }],
  bills: [{ id: 'b1', person_id: P, from_text: 'Palms West Hospital ER', service_on: '2026-09-14', due_on: '2027-01-01', billed_cents: 240000, you_owe_cents: 240000, state: 'owed' }],
  care_orders: [
    { id: 'o1', person_id: P, kind: 'referral', what: 'Diabetic eye exam', from_contact_id: 'd1', to_contact_id: 'd2', ordered_on: '2026-11-10', due_by: '2027-01-31', state: 'open', visit_summary_id: 'v1' },
    { id: 'o2', person_id: P, kind: 'lab', what: 'A1c recheck', from_contact_id: 'd1', ordered_on: '2026-11-10', due_by: '2027-02-10', state: 'open', visit_summary_id: 'v1' },
  ],
  facts: [
    { id: 'f1', person_id: P, kind: 'goal', text: 'Wants to get off metformin some day' },
    { id: 'f2', person_id: P, kind: 'money', text: 'Pays cash, no insurance', promise: 'medicine' },
    { id: 'f3', person_id: P, kind: 'worry', text: 'Worried about heart disease because her mother had it' },
  ],
  documents: [
    { id: 'doc1', person_id: P, kind: 'pill_bottle', file_path: 'photos/doc1.jpg', extracted_text: 'WALGREENS Rx 6012345 METFORMIN HCL 500MG TAKE 1 TABLET BY MOUTH TWICE DAILY WITH MEALS DR ANITA PATEL QTY 60 REFILLS 0' },
    { id: 'doc2', person_id: P, kind: 'lab_report', file_path: 'files/doc2.pdf', extracted_text: 'Labcorp report collected 11/03/2026 ordering physician Anita Patel MD' },
  ],
  provenance: [
    { id: 'pv1', person_id: P, entity_table: 'medications', entity_id: 'm1', document_id: 'doc1', quote: 'METFORMIN HCL 500MG TAKE 1 TABLET BY MOUTH TWICE DAILY', decision: 'accepted' },
    { id: 'pv2', person_id: P, entity_table: 'lab_results', entity_id: 'l1', document_id: 'doc2', quote: 'Hemoglobin A1c 7.4 High', decision: 'accepted' },
  ],
  chat_summaries: [{ id: 'cs1', person_id: P, period_start: '2026-12-01', period_end: '2026-12-07', summary: 'Asked whether fish oil helps cholesterol and how to pay less for metformin.', engine: 'device' }],
  // Logged readings: one series point per kind (graph-core.md §3).
  entries: [
    { id: 'bp1', person: P, kind: 'reading', day: '2026-11-15', value: 142, data: '{"sys":142,"dia":88}' },
    { id: 'bp2', person: P, kind: 'reading', day: '2026-12-01', value: 138, data: '{"sys":138,"dia":86}' },
    { id: 'bp3', person: P, kind: 'reading', day: '2026-12-10', value: 131, data: '{"sys":131,"dia":82}' },
    { id: 'st1', person: P, kind: 'steps', day: '2026-12-11', value: 6200, data: '{}' },
    { id: 'st2', person: P, kind: 'steps', day: '2026-12-12', value: 8100, data: '{}' },
  ],
};

/** "Today" for the test set, so due dates are stable. */
export const TODAY = '2026-12-13';
