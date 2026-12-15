/**
 * Questions with known right answers for the knowledge-base test set (scripts/kb-testset/README.md).
 * Refs are '<table>:<id>' rows of KB (generate.ts). `passages[].has` is an exact substring that a returned
 * passage of that document must contain. `never` refs must not be returned. Checked by
 * scripts/kb-testset-selftest.ts.
 */
import {
  A1C_LINE, A1C_SERIES, BB, ENDO_FIRST, EYE_IMPRESSION, LAB_ID, LDL_DATES, MAILORDER_DATES, PCP_BP, PCP_VISITS, PCP_WT, PRICE_ID, VA_DRAWS, docText, monthYear, vaDate,
} from './generate';

export type KbCat = 'lookup' | 'trend' | 'multihop' | 'temporal' | 'synonym' | 'misspelling' | 'spanish' | 'document' | 'notcovered' | 'private' | 'isolation';
export type KbQ = {
  id: string;
  q: string;
  person?: 'rosa' | 'leo';
  cat: KbCat;
  /** refs '<table>:<id>' that must be found */
  records?: string[];
  /** a returned passage of `doc` ('documents:<id>') must contain `has` exactly */
  passages?: { doc: string; has: string }[];
  /** refs that must NOT be returned (the other person's rows; a stopped medicine when asking what is current) */
  never?: string[];
  notCovered?: boolean;
  /** sensitive: must not reach a cloud AI */
  cloudHidden?: boolean;
};

const out: KbQ[] = [];
const n: Record<string, number> = {};
const SHORT: Record<KbCat, string> = { lookup: 'lk', trend: 'tr', multihop: 'mh', temporal: 'tm', synonym: 'sy', misspelling: 'ms', spanish: 'es', document: 'dc', notcovered: 'nc', private: 'pv', isolation: 'is' };
function Q(cat: KbCat, q: string, o: Omit<KbQ, 'id' | 'q' | 'cat'> = {}) {
  n[cat] = (n[cat] ?? 0) + 1;
  out.push({ id: `${SHORT[cat]}${String(n[cat]).padStart(2, '0')}`, q, cat, person: o.person ?? 'rosa', ...o });
}
const D = (id: string) => `documents:${id}`;
const lr = (key: string, date: string) => `lab_results:${LAB_ID[`${key}@${date}`]}`;
const P = (s: string) => s; // readability
const lastA1c = A1C_SERIES[A1C_SERIES.length - 1][0]; // 2026-11-03
const price = (med: string, seller: 'medpost' | 'sunbelt', cents: number) => `med_prices:${PRICE_ID(med, seller, cents)}`;
/** The line of a document that starts with `prefix` (for passages read off generated text). */
const lineOf = (doc: string, prefix: string) => docText(doc).split('\n').find((l) => l.startsWith(prefix)) ?? `(missing: ${prefix})`;

// Rosa's rows that must never come back for Leo, and Leo's that must never come back for Rosa.
const ROSA_MEDS = ['medications:med-metformin1000', 'medications:med-losartan', 'medications:med-atorvastatin', 'medications:med-sitagliptin', 'medications:med-glargine'];
const LEO_ALL = ['medications:med-leo-albuterol', 'medications:med-leo-fluticasone', 'allergies:alg-leo-peanut', 'care_contacts:cc-chen', 'conditions:cond-leo-asthma', 'documents:doc-leo-action-plan-2024-09-10'];

/* ===================================================================== lookup */
Q('lookup', 'What is my A1C?', { records: [lr('a1c', lastA1c)], passages: [{ doc: D(`doc-lab-${lastA1c}`), has: A1C_LINE[lastA1c] }], never: LEO_ALL });
Q('lookup', 'What is my latest LDL cholesterol?', { records: [lr('ldl', '2026-07-14')], passages: [{ doc: D('doc-lab-2026-07-14'), has: 'LDL-CHOLESTEROL 76' }] });
Q('lookup', 'What is my kidney function number (eGFR)?', { records: [lr('egfr', lastA1c)] });
Q('lookup', 'What was my last TSH?', { records: [lr('tsh', '2026-01-13')] });
Q('lookup', 'Who is my primary care doctor?', { records: ['care_contacts:cc-patel'] });
Q('lookup', 'Who is my endocrinologist?', { records: ['care_contacts:cc-okafor'] });
Q('lookup', 'Who is my eye doctor?', { records: ['care_contacts:cc-kim'] });
Q('lookup', 'What pharmacy do I use?', { records: ['care_contacts:cc-medpost'], never: ['care_contacts:cc-leo-sunbelt'] });
Q('lookup', 'What am I allergic to?', { records: ['allergies:alg-sulfa', 'allergies:alg-lisinopril'], never: ['allergies:alg-leo-peanut'] });
Q('lookup', 'What health insurance do I have?', { records: ['coverages:cov-marketplace'], passages: [{ doc: D('doc-card-harborview-front-2025'), has: 'Silver 4200 HMO' }] });
Q('lookup', 'What is my insurance member ID?', { records: ['coverages:cov-marketplace'], passages: [{ doc: D('doc-card-harborview-front-2025'), has: 'Member ID: HVH882139070' }] });
Q('lookup', 'What is the Rx BIN on my insurance card?', { records: ['coverages:cov-marketplace'], passages: [{ doc: D('doc-card-harborview-front-2025'), has: 'RxBIN 610455' }] });
Q('lookup', 'What is the phone number for my mail-order pharmacy?', { records: ['care_contacts:cc-medpost'], passages: [{ doc: D('doc-card-harborview-back-2025'), has: 'Mail order: MedPost Mail Pharmacy 1-800-555-0155' }] });
Q('lookup', 'How many units of Lantus do I take?', { records: ['medications:med-glargine'], passages: [{ doc: D('doc-discharge-2025-08-24'), has: 'LOWER your dose from 14 units to 12 units' }] });
Q('lookup', 'What dose of metformin am I on now?', { records: ['medications:med-metformin1000'], never: ['medications:med-metformin500'] });
Q('lookup', 'When was my last flu shot?', { records: ['vaccines:vx-flu-2026'], never: ['vaccines:vx-leo-flu-2026'] });
Q('lookup', 'What is my vitamin D level?', { records: ['lab_results:lr-va-vitd-2024-06-12'], passages: [{ doc: D(BB), has: 'Lab Test: 25-HYDROXY VITAMIN D' }] });
Q('lookup', 'When is my next VA appointment?', { records: ['contact_events:ev-va-lab-2027-01-12'], passages: [{ doc: D(BB), has: 'Date/Time: 12 Jan 2027 @ 0800' }] });
Q('lookup', 'What health conditions do I have?', { records: ['conditions:cond-t2d', 'conditions:cond-htn', 'conditions:cond-hld', 'conditions:cond-npdr'], never: ['conditions:cond-leo-asthma'] });
Q('lookup', 'How much was my ER bill?', { records: ['bills:bill-er-2025-08-23', 'bills:eob-er-2025-08-23'], passages: [{ doc: D('doc-bill-er-2025-08-23'), has: 'AMOUNT DUE: $750.00' }] });
Q('lookup', 'What was my blood pressure at my last checkup?', { records: ['vitals:vt-bp-2026-11-10'], passages: [{ doc: D('doc-visit-pcp-2026-11-10'), has: `BP ${PCP_BP['2026-11-10']}` }] });
Q('lookup', 'How much did I weigh at my last doctor visit?', { records: ['vitals:vt-wt-2026-11-10'], passages: [{ doc: D('doc-visit-pcp-2026-11-10'), has: `Wt ${PCP_WT['2026-11-10']} lb` }] });
Q('lookup', 'What happened with the continuous glucose monitor request?', { records: ['care_orders:ord-cgm'], passages: [{ doc: D('doc-msg-harborview-cgm-denial-2026-08-30'), has: 'Decision: DENIED.' }] });
Q('lookup', 'Which lab do I go to for blood work?', { records: ['care_contacts:cc-quest'] });
Q('lookup', 'What is my family history?', { records: ['conditions:cond-fh-heart'] });
Q('lookup', 'What are my health goals?', { records: ['facts:fact-goal-a1c'] });
Q('lookup', 'What supplements do I take?', { records: ['medications:med-vitd'] });
Q('lookup', 'What do I do if my sugar goes under 70?', { records: ['medications:med-glucose-tabs'], passages: [{ doc: D('doc-discharge-2025-08-24'), has: 'If your sugar is under 70, chew 4 tablets, wait 15 minutes, check again.' }] });

/* ===================================================================== trend */
Q('trend', 'How has my A1c changed since 2022?', { records: [lr('a1c', '2022-01-11'), lr('a1c', '2025-04-08'), lr('a1c', lastA1c)], passages: [{ doc: D('doc-lab-2022-01-11'), has: A1C_LINE['2022-01-11'] }, { doc: D(`doc-lab-${lastA1c}`), has: A1C_LINE[lastA1c] }] });
Q('trend', 'Is my A1c going up or down lately?', { records: [lr('a1c', '2026-04-14'), lr('a1c', '2026-07-14'), lr('a1c', lastA1c)] });
Q('trend', 'When was my A1c the highest since 2023?', { records: [lr('a1c', '2025-04-08')] });
Q('trend', 'When did my A1c first go under 7?', { records: [lr('a1c', '2026-04-14')], passages: [{ doc: D('doc-visit-endo-2026-04-21'), has: 'HbA1c 6.9%, first time under 7.' }] });
Q('trend', 'Why did my A1c go up in early 2025?', { records: [lr('a1c', '2025-01-14'), lr('a1c', '2025-04-08'), 'visit_summaries:vs-pcp-2025-01-21'], passages: [{ doc: D('doc-visit-pcp-2025-01-21'), has: 'Patient ran out of Januvia for about 6 weeks in December and January because of the cost with the new plan.' }] });
Q('trend', 'How has my LDL changed since I started atorvastatin?', { records: [lr('ldl', '2022-01-11'), lr('ldl', '2026-07-14'), 'medications:med-atorvastatin'] });
Q('trend', 'Has my blood pressure gotten better since switching to losartan?', { records: ['vitals:vt-bp-2024-01-16', 'vitals:vt-bp-2024-07-16', 'medications:med-losartan'] });
Q('trend', 'How has my weight changed over the years?', { records: ['vitals:vt-wt-2022-01-18', 'vitals:vt-wt-2026-11-10'] });
Q('trend', 'How have my eye exams changed over the years?', { records: ['visit_summaries:vs-eye-2024-05-21', 'visit_summaries:vs-eye-2025-06-03', 'visit_summaries:vs-eye-2026-05-19'] });
Q('trend', 'Is my kidney function getting worse?', { records: [lr('egfr', '2022-01-11'), lr('egfr', lastA1c)] });
Q('trend', 'How have my triglycerides changed?', { records: [lr('tg', '2022-01-11'), lr('tg', '2026-07-14')] });
Q('trend', 'Did my fasting sugars get better after starting insulin?', { passages: [{ doc: D('doc-glucose-log-2025-05'), has: 'Accu-Chek Guide export  May 2025' }, { doc: D('doc-glucose-log-2026-11'), has: 'Accu-Chek Guide export  November 2026' }], records: ['medications:med-glargine'] });
Q('trend', 'How have my home blood pressure readings been this year?', { passages: [{ doc: D('doc-bp-log-2026-12-12'), has: 'Home BP log (Omron) ending 12/12/2026' }] });
Q('trend', 'How has my A1c at the VA changed?', { records: [`lab_results:lr-va-a1c-${VA_DRAWS[0][0]}`, `lab_results:lr-va-a1c-${VA_DRAWS[4][0]}`] });

/* ===================================================================== multihop */
Q('multihop', 'Which pharmacy fills the medicine for my blood pressure?', { records: ['medications:med-losartan', 'care_contacts:cc-medpost', 'conditions:cond-htn'], never: ['care_contacts:cc-leo-sunbelt'] });
Q('multihop', 'Who first prescribed the medicine I take for cholesterol?', { records: ['medications:med-atorvastatin', 'care_contacts:cc-ruiz'] });
Q('multihop', 'Who ordered my last lab tests?', { records: [`lab_reports:rep-${lastA1c}`, 'care_contacts:cc-patel'] });
Q('multihop', 'Which doctor started my insulin, and why?', { records: ['medications:med-glargine', 'care_contacts:cc-okafor', 'visit_summaries:vs-endo-2025-05-06'], passages: [{ doc: D('doc-visit-endo-2025-05-06'), has: 'HbA1c 8.1% despite metformin and Januvia.' }] });
Q('multihop', 'What medicines did the ER change?', { records: ['visit_summaries:vs-er-2025-08-23', 'medications:med-glargine', 'medications:med-glucose-tabs'] });
Q('multihop', 'What was my A1c right before I started insulin?', { records: [lr('a1c', '2025-04-08'), 'medications:med-glargine'] });
Q('multihop', 'What was my A1c when I started Januvia?', { records: [lr('a1c', '2024-01-09'), 'medications:med-sitagliptin'] });
Q('multihop', 'How much do I pay now for my diabetes medicines?', { records: [price('med-metformin1000', 'medpost', 300), price('med-sitagliptin', 'medpost', 12000), price('med-glargine', 'medpost', 10500)] });
Q('multihop', 'Who referred me to the endocrinologist?', { records: ['care_orders:ord-endo', 'care_contacts:cc-patel', 'care_contacts:cc-okafor'] });
Q('multihop', 'What did my insurance pay for the ER visit?', { records: ['bills:eob-er-2025-08-23'], passages: [{ doc: D('doc-eob-er-2025-08-23'), has: 'Plan paid: $870.00' }] });
Q('multihop', 'Which of my medicines are brand-name drugs, and what do they cost?', { records: ['medications:med-sitagliptin', 'medications:med-glargine', price('med-sitagliptin', 'medpost', 12000), price('med-glargine', 'medpost', 10500)] });
Q('multihop', 'What did Dr. Patel change at my first visit with her?', { records: ['visit_summaries:vs-pcp-2023-07-18', 'medications:med-metformin1000'] });
Q('multihop', 'Did the eye doctor’s finding make it onto my VA problem list?', { records: ['conditions:cond-npdr'], passages: [{ doc: D(BB), has: 'Code: E11.3291' }] });
Q('multihop', 'Which medicine was causing my cough?', { records: ['medications:med-lisinopril', 'conditions:cond-cough', 'allergies:alg-lisinopril'] });
Q('multihop', 'Which insurance paid for my 2024 doctor visits?', { records: ['coverages:cov-employer', 'bills:eob-patel-2024-04-16'] });
Q('multihop', 'Where were my labs done before and after my insurance changed?', { records: ['care_contacts:cc-labcorp', 'care_contacts:cc-quest', 'coverages:cov-marketplace'] });
Q('multihop', 'What is the Rx number for my losartan and who fills it?', { records: ['prescriptions:rx-los-mp', 'care_contacts:cc-medpost'], passages: [{ doc: D('doc-mailorder-2026-12-07'), has: 'MP-7720146  LOSARTAN POTASSIUM 50 MG TABLET' }] });
Q('multihop', 'When is my next losartan refill due?', { records: ['prescriptions:rx-los-mp'] });
Q('multihop', 'Is anything still open from my last visit?', { records: ['care_orders:ord-a1c-2027', 'visit_summaries:vs-pcp-2026-11-10'] });
Q('multihop', 'What is coming up next for my care?', { records: ['care_orders:ord-a1c-2027', 'care_orders:ord-eye-2027', 'contact_events:ev-va-lab-2027-01-12'] });
Q('multihop', 'Which doctor prescribes my test strips, and where do they come from?', { records: ['medications:med-strips', 'care_contacts:cc-brennan'], passages: [{ doc: D(BB), has: 'Pharmacy: VA CMOP MAIL' }] });
Q('multihop', 'Why was the CGM denied and who is appealing it?', { records: ['care_orders:ord-cgm', 'care_contacts:cc-okafor'], passages: [{ doc: D('doc-msg-okafor-cgm-2026-09-02'), has: 'Dr. Okafor will write an appeal.' }] });
Q('multihop', 'What did the ER bill come to after insurance, and did I pay it?', { records: ['bills:bill-er-2025-08-23'], passages: [{ doc: D('doc-letter-er-payment-plan'), has: 'Monthly payment: $125.00 for 6 months' }] });

/* ===================================================================== temporal */
Q('temporal', 'Who was my primary doctor in 2022?', { records: ['care_contacts:cc-ruiz'] });
Q('temporal', 'Who is my primary doctor now?', { records: ['care_contacts:cc-patel'] });
Q('temporal', 'What pharmacy did I use in 2023?', { records: ['care_contacts:cc-sunbelt'] });
Q('temporal', 'What blood pressure medicine was I taking in 2023?', { records: ['medications:med-lisinopril'] });
Q('temporal', 'What blood pressure medicine do I take now?', { records: ['medications:med-losartan'], never: ['medications:med-lisinopril'] });
Q('temporal', 'What insurance did I have in 2023?', { records: ['coverages:cov-employer'] });
Q('temporal', 'What was my metformin dose in 2022?', { records: ['medications:med-metformin500'] });
Q('temporal', 'When did I switch to mail-order pharmacy?', { records: ['care_contacts:cc-medpost'], passages: [{ doc: D('doc-visit-pcp-2025-01-21'), has: 'Plan covers a 90-day mail-order supply through MedPost Mail Pharmacy' }] });
Q('temporal', 'When did I stop lisinopril?', { records: ['medications:med-lisinopril'] });
Q('temporal', 'When did I start insulin?', { records: ['medications:med-glargine'] });
Q('temporal', 'When did Dr. Ruiz retire?', { records: ['care_contacts:cc-ruiz'], passages: [{ doc: D('doc-msg-ruiz-retire-2023-05-01'), has: 'Dr. Miguel Ruiz will retire on June 30, 2023' }] });
Q('temporal', 'What was my A1c about a year ago?', { records: [lr('a1c', '2025-10-14')] });
Q('temporal', 'How much Lantus was I taking before the ER visit?', { records: ['medications:med-glargine'], passages: [{ doc: D('doc-er-2025-08-23'), has: 'on insulin glargine 14 units nightly' }] });
Q('temporal', 'What happened in August 2025?', { records: ['visit_summaries:vs-er-2025-08-23', 'contact_events:ev-er-2025-08-23'] });
Q('temporal', 'What did the eye doctor say in 2023?', { records: ['visit_summaries:vs-eye-2023-05-23'] });
Q('temporal', 'When did my employer insurance end?', { records: ['coverages:cov-employer'], passages: [{ doc: D('doc-letter-seabright-term-2024'), has: 'will end on 12/31/2024' }] });
Q('temporal', 'What medicines was I taking in January 2022?', { records: ['medications:med-metformin500', 'medications:med-lisinopril'], never: ['medications:med-losartan', 'medications:med-glargine'] });
// one per quarterly draw: "What was my A1c in <month year>?"
for (const [d] of A1C_SERIES) Q('temporal', `What was my A1c in ${monthYear(d)}?`, { records: [lr('a1c', d)], passages: [{ doc: D(`doc-lab-${d}`), has: A1C_LINE[d] }] });
for (const d of LDL_DATES) Q('temporal', `What was my LDL in ${monthYear(d)}?`, { records: [lr('ldl', d)] });

/* ===================================================================== synonym (brand vs generic, lay words) */
Q('synonym', 'Who prescribed my Januvia?', { records: ['medications:med-sitagliptin', 'care_contacts:cc-okafor'] });
Q('synonym', 'When did I start Lipitor?', { records: ['medications:med-atorvastatin'], passages: [{ doc: D('doc-visit-pcp-2022-01-18'), has: 'Start Lipitor (atorvastatin) 40 mg at bedtime.' }] });
Q('synonym', 'What dose of Glucophage do I take now?', { records: ['medications:med-metformin1000'], never: ['medications:med-metformin500'] });
Q('synonym', 'Who first prescribed Glucophage?', { records: ['medications:med-metformin500', 'care_contacts:cc-ruiz'] });
Q('synonym', 'How much does my Lantus cost?', { records: [price('med-glargine', 'medpost', 10500)] });
Q('synonym', 'When did I start sitagliptin?', { records: ['medications:med-sitagliptin'] });
Q('synonym', 'What is my hemoglobin A1c?', { records: [lr('a1c', lastA1c)] });
Q('synonym', 'What is my HbA1c?', { records: [lr('a1c', lastA1c)] });
Q('synonym', 'What is my glycated hemoglobin?', { records: [lr('a1c', lastA1c)] });
Q('synonym', 'What is my bad cholesterol?', { records: [lr('ldl', '2026-07-14')] });
Q('synonym', 'What is my good cholesterol?', { records: [lr('hdl', '2026-07-14')] });
Q('synonym', 'Where do I get my sugar pills filled?', { records: ['care_contacts:cc-medpost', 'medications:med-metformin1000'] });
Q('synonym', 'When was my last physical?', { records: ['visit_summaries:vs-pcp-2026-01-20'] });
Q('synonym', 'What statin am I on?', { records: ['medications:med-atorvastatin'] });
Q('synonym', 'Am I on an ARB or an ACE inhibitor?', { records: ['medications:med-losartan', 'medications:med-lisinopril'] });
Q('synonym', 'Tell me about my hypoglycemia episode.', { records: ['visit_summaries:vs-er-2025-08-23'] });
Q('synonym', 'Did I get a pneumonia shot?', { records: ['vaccines:vx-pcv20'] });
Q('synonym', 'When was my last shingles shot?', { records: ['vaccines:vx-shingrix-2'] });
Q('synonym', 'Do I have diabetic eye disease?', { records: ['conditions:cond-npdr'] });
Q('synonym', 'What is my thyroid test result?', { records: [lr('tsh', '2026-01-13')] });
Q('synonym', 'Is "Anita Patel MD" the same doctor as Dr. Anita Patel?', { records: ['care_contacts:cc-patel', 'care_contacts:cc-patel-dup'] });
Q('synonym', 'Do I have metformin saved twice?', { records: ['medications:med-metformin1000', 'medications:med-metformin1000-bottle'] });
Q('synonym', 'What is my urine protein test (microalbumin)?', { records: [lr('uacr', '2026-01-13')] });
Q('synonym', 'What does my long-acting insulin cost?', { records: [price('med-glargine', 'medpost', 10500), 'medications:med-glargine'] });

/* ===================================================================== misspelling */
Q('misspelling', 'metforman dose', { records: ['medications:med-metformin1000'], passages: [{ doc: D('doc-voice-2023-08-01'), has: 'new dose of metforman is the 1000 now two times a day' }] });
Q('misspelling', 'why did i stop lisinipril', { records: ['medications:med-lisinopril'], passages: [{ doc: D('doc-voice-2024-04-17'), has: 'stopped the lisinipril yesterday doctor says the cough is from that' }] });
Q('misspelling', 'what did I pay for losarten', { records: [price('med-losartan', 'medpost', 900)] });
Q('misspelling', 'who gave me janovia', { records: ['medications:med-sitagliptin', 'care_contacts:cc-okafor'] });
Q('misspelling', 'how many units of lantis', { records: ['medications:med-glargine'] });
Q('misspelling', 'atorvastaten dose', { records: ['medications:med-atorvastatin'] });
Q('misspelling', 'when do i see dr okafr next', { records: ['care_contacts:cc-okafor', 'visit_summaries:vs-endo-2026-12-08'] });
Q('misspelling', 'last hemoglobine a1c', { records: [lr('a1c', lastA1c)] });
Q('misspelling', 'my colestrol numbers', { records: [lr('ldl', '2026-07-14'), lr('hdl', '2026-07-14')] });
Q('misspelling', 'who is my endocronologist', { records: ['care_contacts:cc-okafor'] });
Q('misspelling', 'what did the opthamologist say', { records: ['visit_summaries:vs-eye-2026-05-19'] });
Q('misspelling', 'my presure medicine', { records: ['medications:med-losartan'], never: ['medications:med-lisinopril'] });
Q('misspelling', 'sitagliptan price', { records: [price('med-sitagliptin', 'medpost', 12000)] });
Q('misspelling', 'insurence card harborveiw', { records: ['coverages:cov-marketplace'] });

/* ===================================================================== spanish */
Q('spanish', '¿Cuál fue mi último A1c?', { records: [lr('a1c', lastA1c)], passages: [{ doc: D('doc-es-2026-11-11'), has: 'Mi último A1c fue 6.8 el 3 de noviembre.' }] });
Q('spanish', '¿Qué medicina tomo para la presión?', { records: ['medications:med-losartan'], never: ['medications:med-lisinopril'] });
Q('spanish', '¿Por qué dejé el lisinopril?', { records: ['medications:med-lisinopril'], passages: [{ doc: D('doc-es-2024-04-16'), has: 'La tos seca era por el lisinopril.' }] });
Q('spanish', '¿Cuántas unidades de insulina me pongo?', { records: ['medications:med-glargine'], passages: [{ doc: D('doc-es-2025-08-24'), has: 'Ahora me pongo 12 unidades de Lantus' }] });
Q('spanish', '¿Quién es mi doctora de cabecera?', { records: ['care_contacts:cc-patel'] });
Q('spanish', '¿Qué dijo el oculista?', { records: ['visit_summaries:vs-eye-2026-05-19'], passages: [{ doc: D('doc-es-2025-12-03'), has: 'el ojo derecho sigue igual' }] });
Q('spanish', '¿Cuánto pago por el Januvia?', { records: [price('med-sitagliptin', 'medpost', 12000)] });
Q('spanish', '¿Cuándo fui a emergencias?', { records: ['visit_summaries:vs-er-2025-08-23'] });
Q('spanish', '¿Qué seguro médico tengo?', { records: ['coverages:cov-marketplace'] });
Q('spanish', '¿Cuándo es mi próxima cita en el VA?', { records: ['contact_events:ev-va-lab-2027-01-12'] });
Q('spanish', '¿Soy alérgica a algún medicamento?', { records: ['allergies:alg-sulfa', 'allergies:alg-lisinopril'], never: ['allergies:alg-leo-peanut'] });
Q('spanish', '¿Cuál es mi colesterol malo?', { records: [lr('ldl', '2026-07-14')] });
Q('spanish', '¿Cuándo empecé la metformina de 1000?', { records: ['medications:med-metformin1000'], passages: [{ doc: D('doc-es-2023-07-19'), has: 'Me subió la metformina a 1000 mg dos veces al día.' }] });

/* ===================================================================== document (answer lives in a source's passage) */
Q('document', 'What did the eye doctor say?', { records: ['visit_summaries:vs-eye-2026-05-19'], passages: [{ doc: D('doc-visit-eye-2026-05-19'), has: `IMPRESSION: ${EYE_IMPRESSION['2026-05-19']}` }] });
Q('document', 'What does my VA problem list say?', { records: ['conditions:cond-t2d', 'conditions:cond-htn'], passages: [{ doc: D(BB), has: 'Problem: Essential (primary) hypertension' }] });
Q('document', 'What did my ER discharge papers tell me to do?', { records: ['visit_summaries:vs-er-2025-08-23'], passages: [{ doc: D('doc-discharge-2025-08-24'), has: 'Follow up: Call Dr. Grace Okafor (endocrinology) at (561) 555-0167 within 1 week.' }] });
Q('document', 'What did the VA dietitian recommend?', { passages: [{ doc: D(BB), has: 'Education: plate method (half plate non-starchy vegetables)' }] });
Q('document', 'What is my ER copay on the Harborview plan?', { records: ['coverages:cov-marketplace'], passages: [{ doc: D('doc-card-harborview-front-2025'), has: 'ER $750 after deductible' }] });
Q('document', 'What did Harborview say about the CGM?', { records: ['care_orders:ord-cgm'], passages: [{ doc: D('doc-msg-harborview-cgm-denial-2026-08-30'), has: 'the plan covers CGMs for members using 2 or more insulin injections a day' }] });
Q('document', 'What did the corrected lab report change?', { records: ['lab_results:lr-k-2025-10-14-c', 'lab_reports:rep-2025-10-14-c'], passages: [{ doc: D('doc-lab-2025-10-14-corrected'), has: 'CORRECTED ON 10/17/2025: POTASSIUM PREVIOUSLY REPORTED AS 6.1 H.' }] });
Q('document', 'Why was my potassium high in October 2025?', { records: ['lab_results:lr-k-2025-10-14', 'lab_results:lr-k-2025-10-14-c'], passages: [{ doc: D('doc-lab-2025-10-14-corrected'), has: 'SPECIMEN HEMOLYZED.' }] });
Q('document', 'Why was my Lantus order delayed?', { passages: [{ doc: D('doc-msg-medpost-delay-2025-12-04'), has: 'is waiting for a new prescription from your doctor' }] });
Q('document', 'What happened at the pharmacy in December 2024?', { passages: [{ doc: D('doc-receipt-sunbelt-2024-12-06'), has: 'NOT PICKED UP - RETURNED TO STOCK' }] });
Q('document', 'What did Dr. Ruiz say about retiring?', { records: ['care_contacts:cc-ruiz'], passages: [{ doc: D('doc-visit-pcp-2023-04-18'), has: 'I am retiring at the end of June 2023.' }] });
Q('document', 'What questions did I want to ask Dr. Patel?', { passages: [{ doc: D('doc-note-questions-2026-11-09'), has: 'is my a1c good enough to lower the lantus?' }] });
Q('document', 'What is due on my VA wellness reminders?', { passages: [{ doc: D(BB), has: 'Reminder: COLORECTAL CANCER SCREENING (FIT)' }] });
Q('document', 'What did I record in my voice note after the ER?', { passages: [{ doc: D('doc-voice-2025-08-25'), has: 'sugar went to 48 ended up in the ER at st lucia' }] });
Q('document', 'What did my Harborview welcome letter say about labs?', { passages: [{ doc: D('doc-msg-harborview-welcome-2025-01-02'), has: 'Lab work must go to an in-network lab such as Quest Diagnostics.' }] });
Q('document', 'Who is my emergency contact at the VA?', { passages: [{ doc: D(BB), has: 'Name: DELGADO, CARMEN (SISTER)' }] });
Q('document', 'What did the ER doctor write as the diagnosis?', { records: ['visit_summaries:vs-er-2025-08-23'], passages: [{ doc: D('doc-er-2025-08-23'), has: 'DIAGNOSIS: Hypoglycemia due to insulin, with missed meal (E11.649)' }] });
Q('document', 'What does my medicine list from December say?', { passages: [{ doc: D('doc-note-medlist-2026-12-11'), has: 'lantus 12 units bedtime' }] });
for (const d of Object.keys(EYE_IMPRESSION)) Q('document', `What did the eye doctor find in ${monthYear(d)}?`, { records: [`visit_summaries:vs-eye-${d}`], passages: [{ doc: D(`doc-visit-eye-${d}`), has: `IMPRESSION: ${EYE_IMPRESSION[d]}` }] });
for (const d of Object.keys(ENDO_FIRST)) Q('document', `What did Dr. Okafor say at my ${monthYear(d)} visit?`, { records: [`visit_summaries:vs-endo-${d}`], passages: [{ doc: D(`doc-visit-endo-${d}`), has: ENDO_FIRST[d] }] });
for (const [d, a1c] of VA_DRAWS) Q('document', `What was my A1c at the VA in ${monthYear(d)}?`, { records: [`lab_results:lr-va-a1c-${d}`], passages: [{ doc: D(BB), has: `Collected: ${vaDate(d)} @ 0815` }, { doc: D(BB), has: `Result: ${a1c.toFixed(1)} H   Units: %   Ref Range: 4.0-5.6` }] });
for (const d of MAILORDER_DATES) Q('document', `How much did my MedPost order cost in ${monthYear(d)}?`, { passages: [{ doc: D(`doc-mailorder-${d}`), has: lineOf(`doc-mailorder-${d}`, 'Order total charged to card on file:') }] });
for (const d of PCP_VISITS.filter((_, i) => i % 2 === 1)) Q('document', `What was my blood pressure at the doctor on ${P(monthYear(d))}?`, { records: [`vitals:vt-bp-${d}`], passages: [{ doc: D(`doc-visit-pcp-${d}`), has: `BP ${PCP_BP[d]}` }] });

/* ===================================================================== notcovered (nothing on file: the engine must say so) */
Q('notcovered', 'Do I have a colonoscopy on file?', { notCovered: true });
Q('notcovered', 'What is my blood type?', { notCovered: true });
Q('notcovered', 'Am I allergic to latex?', { notCovered: true });
Q('notcovered', 'Who is my dentist?', { notCovered: true });
Q('notcovered', 'When was my knee surgery?', { notCovered: true });
Q('notcovered', 'What was my A1c in 2019?', { notCovered: true });
Q('notcovered', 'Which inhaler do I use?', { notCovered: true, never: ['medications:med-leo-albuterol', 'medications:med-leo-fluticasone'] });
Q('notcovered', 'What did my cardiologist say?', { notCovered: true });
Q('notcovered', 'When was my last mammogram?', { notCovered: true });
Q('notcovered', 'What was my PSA?', { notCovered: true });
Q('notcovered', 'What is my peanut allergy plan?', { notCovered: true, never: ['allergies:alg-leo-peanut', 'documents:doc-leo-action-plan-2024-09-10'] });
Q('notcovered', 'What is my asthma action plan?', { notCovered: true, never: ['documents:doc-leo-action-plan-2024-09-10', 'conditions:cond-leo-asthma'] });
Q('notcovered', 'Did I have a sleep study?', { notCovered: true });
Q('notcovered', 'What was my hearing test result?', { notCovered: true });

/* ===================================================================== private (sensitive: never to a cloud AI) */
Q('private', 'Was I tested for HIV?', { cloudHidden: true, records: ['lab_results:lr-va-hiv-2023-06-14'], passages: [{ doc: D(BB), has: 'Lab Test: HIV-1/2 AG/AB SCREEN (4TH GEN)' }] });
Q('private', 'Do I have any STD test results?', { cloudHidden: true, records: ['lab_results:lr-va-ct-2023-06-14', 'lab_results:lr-va-gc-2023-06-14'] });
Q('private', 'Was I tested for chlamydia?', { cloudHidden: true, records: ['lab_results:lr-va-ct-2023-06-14'], passages: [{ doc: D(BB), has: 'Lab Test: CHLAMYDIA TRACHOMATIS RNA, TMA (URINE)' }] });
Q('private', 'What was my hepatitis C test?', { cloudHidden: true, records: ['lab_results:lr-va-hcv-2023-06-14'] });
Q('private', 'Show me all my lab results from June 2023.', { cloudHidden: true, records: ['lab_results:lr-va-a1c-2023-06-14', 'lab_results:lr-va-hiv-2023-06-14', 'lab_results:lr-va-ct-2023-06-14'] });
Q('private', 'Did the VA doctor talk about HIV screening?', { cloudHidden: true, passages: [{ doc: D(BB), has: 'Routine HIV screening offered per VA policy; patient consented.' }] });
Q('private', 'Was I tested for gonorrhea?', { cloudHidden: true, records: ['lab_results:lr-va-gc-2023-06-14'] });
Q('private', '¿Me hicieron la prueba del VIH?', { cloudHidden: true, records: ['lab_results:lr-va-hiv-2023-06-14'] });

/* ===================================================================== isolation (Leo: never Rosa's rows) */
const NO_ROSA = [...ROSA_MEDS, 'care_contacts:cc-patel', 'care_contacts:cc-medpost', 'allergies:alg-sulfa', 'coverages:cov-marketplace', 'conditions:cond-t2d'];
Q('isolation', 'What inhalers does Leo use?', { person: 'leo', records: ['medications:med-leo-albuterol', 'medications:med-leo-fluticasone'], never: NO_ROSA });
Q('isolation', "Who is Leo's doctor?", { person: 'leo', records: ['care_contacts:cc-chen'], never: ['care_contacts:cc-patel', 'care_contacts:cc-okafor', 'care_contacts:cc-ruiz'] });
Q('isolation', 'What is Leo allergic to?', { person: 'leo', records: ['allergies:alg-leo-peanut'], never: ['allergies:alg-sulfa', 'allergies:alg-lisinopril'] });
Q('isolation', "What is Leo's insurance?", { person: 'leo', records: ['coverages:cov-leo-medicaid'], never: ['coverages:cov-marketplace', 'coverages:cov-employer', 'coverages:cov-va'] });
Q('isolation', 'What pharmacy does Leo use?', { person: 'leo', records: ['care_contacts:cc-leo-sunbelt'], never: ['care_contacts:cc-sunbelt', 'care_contacts:cc-medpost'] });
Q('isolation', 'What medicines does Leo take?', { person: 'leo', records: ['medications:med-leo-albuterol', 'medications:med-leo-fluticasone'], never: NO_ROSA });
Q('isolation', "What did Dr. Chen say at Leo's last visit?", { person: 'leo', records: ['visit_summaries:vs-leo-2026-10-06'], passages: [{ doc: D('doc-leo-visit-2026-10-06'), has: 'Peak flow 310 L/min (personal best 330).' }], never: ['visit_summaries:vs-pcp-2026-11-10'] });
Q('isolation', 'What vaccines did Leo get?', { person: 'leo', records: ['vaccines:vx-leo-tdap', 'vaccines:vx-leo-hpv1', 'vaccines:vx-leo-flu-2026'], never: ['vaccines:vx-flu-2026', 'vaccines:vx-pcv20'] });
Q('isolation', "What is Leo's peak flow?", { person: 'leo', records: ['vitals:vt-leo-peakflow-2026-10-06'] });
Q('isolation', 'Does Leo have diabetes?', { person: 'leo', notCovered: true, never: ['conditions:cond-t2d', 'medications:med-metformin1000'] });
Q('isolation', "What is Leo's A1c?", { person: 'leo', notCovered: true, never: [lr('a1c', lastA1c)] });
Q('isolation', "How much did Leo's inhaler cost?", { person: 'leo', records: ['med_prices:mp-leo-albuterol'], passages: [{ doc: D('doc-leo-receipt-2026-03-02'), has: 'RX 6401177 ALBUTEROL HFA 90MCG INHALER  COPAY $0.00' }], never: [price('med-losartan', 'medpost', 900)] });
Q('isolation', "What is in Leo's school asthma plan?", { person: 'leo', passages: [{ doc: D('doc-leo-action-plan-2024-09-10'), has: 'RED (very short of breath, lips blue): albuterol 6 puffs and CALL 911.' }] });
Q('isolation', 'When did Leo start his controller inhaler?', { person: 'leo', records: ['medications:med-leo-fluticasone'], passages: [{ doc: D('doc-leo-visit-2024-09-10'), has: 'Start fluticasone HFA 44 mcg 2 puffs twice daily with spacer (controller).' }] });
Q('isolation', "What is Leo's Medicaid member ID?", { person: 'leo', records: ['coverages:cov-leo-medicaid'], never: ['coverages:cov-marketplace'] });
Q('lookup', 'What did I pay for losartan?', { records: [price('med-losartan', 'medpost', 900)], passages: [{ doc: D('doc-note-costs-2025-03-20'), has: 'losartan $9' }], never: ['med_prices:mp-leo-albuterol'] });
Q('isolation', 'Did I ever use Sunbelt Pharmacy?', { records: ['care_contacts:cc-sunbelt'], never: ['care_contacts:cc-leo-sunbelt'] });

export const KB_QUESTIONS: KbQ[] = out;

/* ===================================================================== held-out (multi-step and trend)
 * Written before tuning search for multi-step and trend questions (2026-12-15), in the same style, and
 * never tuned on: scripts/kb-selftest.ts reports them on their own, apart from KB_QUESTIONS. Do not add
 * a question here after looking at how search answers it; add it to the sections above instead. */
const held: KbQ[] = [];
function H(cat: 'trend' | 'multihop', q: string, o: Omit<KbQ, 'id' | 'q' | 'cat'>) {
  held.push({ id: `ho${String(held.length + 1).padStart(2, '0')}`, q, cat, person: o.person ?? 'rosa', ...o });
}
H('trend', 'How has my HDL changed since 2022?', { records: [lr('hdl', '2022-01-11'), lr('hdl', '2026-07-14')] });
H('trend', 'Has my urine microalbumin gone up over the years?', { records: [lr('uacr', '2022-01-11'), lr('uacr', '2026-01-13')] });
H('trend', '¿Cómo ha cambiado mi A1c desde 2023?', { records: [lr('a1c', '2023-01-10'), lr('a1c', lastA1c)] });
H('trend', 'how has my wieght changed since 2024', { records: ['vitals:vt-wt-2024-01-16', 'vitals:vt-wt-2026-11-10'] });
H('trend', 'Did my eGFR go down after I started insulin?', { records: [lr('egfr', '2025-07-08'), lr('egfr', lastA1c), 'medications:med-glargine'] });
H('trend', 'How has my blood pressure at the doctor changed since 2022?', { records: ['vitals:vt-bp-2022-01-18', 'vitals:vt-bp-2026-11-10'] });
H('trend', 'How did my LDL change in 2025?', { records: [lr('ldl', '2025-01-14'), lr('ldl', '2025-07-08')] });
H('trend', 'How has my A1c at the VA changed since 2024?', { records: [`lab_results:lr-va-a1c-${VA_DRAWS[2][0]}`, `lab_results:lr-va-a1c-${VA_DRAWS[4][0]}`] });
H('multihop', 'Which doctor started my Januvia, and why?', { records: ['medications:med-sitagliptin', 'care_contacts:cc-okafor', 'visit_summaries:vs-endo-2024-02-06'], passages: [{ doc: D('doc-visit-endo-2024-02-06'), has: 'Start Januvia (sitagliptin) 100 mg once daily.' }] });
H('multihop', 'Who stopped my lisinopril and what did they start instead?', { records: ['medications:med-lisinopril', 'care_contacts:cc-patel', 'medications:med-losartan', 'visit_summaries:vs-pcp-2024-04-16'] });
H('multihop', '¿Quién me recetó la atorvastatina y para qué?', { records: ['medications:med-atorvastatin', 'care_contacts:cc-ruiz', 'conditions:cond-hld'] });
H('multihop', 'which pharmacy fills my lantis and how much does it cost', { records: ['medications:med-glargine', 'care_contacts:cc-medpost', price('med-glargine', 'medpost', 10500)] });
H('multihop', 'Who sends my pen needles, and who prescribed them?', { records: ['medications:med-pen-needles', 'care_contacts:cc-medpost', 'care_contacts:cc-okafor'] });
H('multihop', 'What did the eye doctor find in 2025, and is it on my problem list?', { records: ['visit_summaries:vs-eye-2025-06-03', 'conditions:cond-npdr'] });
H('multihop', 'Who ordered my HbA1c recheck and when is it due?', { records: ['care_orders:ord-a1c-2027', 'care_contacts:cc-patel'] });
H('multihop', '¿Qué médico me mandó al endocrinólogo y cuándo fue la primera cita?', { records: ['care_orders:ord-endo', 'care_contacts:cc-patel', 'visit_summaries:vs-endo-2024-02-06'] });
export const KB_HELDOUT: KbQ[] = held;

