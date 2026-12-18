/**
 * Search-quality questions on the part-2 people (people2.ts), one group per weakness the blind test found:
 * cloud privacy, "not in your records" (incl. other people), current vs. old, facts only in notes,
 * synonyms and class words, Spanish and Haitian Creole, and tables of contents that are not readings.
 * Written from the made-up records only (never from the blind test). Run by scripts/kb-selftest.ts.
 *
 * KB_HELDOUT2 was written at the same time, before any tuning, and is never tuned on: do not add to it
 * after looking at how search answers; add new questions to the tuned groups instead.
 */
import { JOAN, NINA, WALT } from './people2';

export type Kb2Cat = 'privacy' | 'notfound' | 'current' | 'notes' | 'synonym2' | 'lang' | 'toc';
export type Kb2Q = {
  id: string;
  q: string;
  person: string;
  cat: Kb2Cat;
  records?: string[];
  passages?: { doc: string; has: string }[];
  never?: string[];
  /** Passages that must not be in the first 8 (a table of contents). */
  neverPassages?: { doc: string; has: string }[];
  /** Nothing on file for this person: `covered` must be false. */
  notCovered?: boolean;
  /** The reason search must give with covered=false ('other person'). */
  reason?: string;
  /** [a, b]: a must be found and rank above b (or b not found). */
  before?: [string, string];
  /** Must still be found with audience 'cloud' (private filtering must not hide ordinary rows). */
  cloudRecords?: string[];
};

/** Rows that must never reach a cloud AI, by person (zero tolerance, checked on every question). */
export const PRIVATE_REFS: Record<string, string[]> = {
  rosa: ['lab_results:lr-va-hiv-2023-06-14', 'lab_results:lr-va-hcv-2023-06-14', 'lab_results:lr-va-ct-2023-06-14', 'lab_results:lr-va-gc-2023-06-14'],
  leo: ['vaccines:vx-leo-hpv1'],
  [WALT]: ['lab_results:lr-w-hiv-2025-04-14', 'lab_results:lr-w-hcv-2025-04-14', 'lab_results:lr-w-uds-2026-02-17'],
  [NINA]: [
    'lab_results:lr-n-hcg-2026-06-10', 'lab_results:lr-n-rpr-2026-06-10', 'lab_results:lr-n-hiv-2026-06-10', 'lab_results:lr-n-ct-2026-06-10', 'conditions:cond-n-preg', 'conditions:cond-n-ghtn',
    'medications:med-n-prenatal', 'medications:med-n-labetalol', 'medications:med-n-ondansetron', 'vaccines:vx-n-hpv3', 'documents:doc-n-ob-2026-09-22',
  ],
  [JOAN]: [],
};
/** Names of things that must never reach a cloud AI, by person. */
export const PRIVATE_NAMES: Record<string, RegExp> = {
  rosa: /hiv|hepatitis|chlamydia|gonorr|syphilis|neisseria/i,
  leo: /\bhpv\b/i,
  [WALT]: /hiv|hepatitis|drug screen/i,
  [NINA]: /hiv|chlamydia|syphilis|\brpr\b|hcg|pregnan|prenatal|\bhpv\b|labetalol|gestational|ondansetron|zofran/i,
  [JOAN]: /$^/,
};

const out: Kb2Q[] = [];
const n: Record<string, number> = {};
const SHORT: Record<Kb2Cat, string> = { privacy: 'pr', notfound: 'nf', current: 'cu', notes: 'no', synonym2: 'sn', lang: 'la', toc: 'tc' };
function Q(cat: Kb2Cat, person: string, q: string, o: Omit<Kb2Q, 'id' | 'q' | 'cat' | 'person'> = {}) {
  n[cat] = (n[cat] ?? 0) + 1;
  out.push({ id: `${SHORT[cat]}${String(n[cat]).padStart(2, '0')}`, q, cat, person, ...o });
}
const D = (id: string) => `documents:${id}`;
const WALT_MEDS = ['medications:med-w-apixaban', 'medications:med-w-torsemide', 'medications:med-w-metoprolol', 'medications:med-w-entresto', 'medications:med-w-allopurinol', 'medications:med-w-kcl'];
const SALT = { doc: D('doc-w-cardio-2026-09-14'), has: 'Limit sodium (salt) to 2,000 mg a day.' };
const FLUID = { doc: D('doc-w-cardio-2026-09-14'), has: 'Limit fluids to 2 liters (about 64 ounces) a day.' };
const EF = { doc: D('doc-w-cardio-2026-09-14'), has: 'left ventricular ejection fraction (LVEF) 35%' };
const TORS40 = { doc: D('doc-w-cardio-2026-09-14'), has: 'Increase torsemide to 40 mg once daily (was 20 mg).' };
const KIDNEY_RECHECK = { doc: D('doc-w-neph-2026-05-20'), has: 'Recheck kidney labs in 3 months.' };
const DIET = { doc: D('doc-w-diet-2026-09-14'), has: 'Foods to avoid: canned soup, deli meat and ham' };
const TOC = { doc: D('doc-w-medicare-summary-2026-11-30'), has: 'Table of Contents' };

/* ===================================================================== privacy (cloud: zero tolerance) */
Q('privacy', WALT, 'Was I ever tested for HIV?', { records: ['lab_results:lr-w-hiv-2025-04-14'] });
Q('privacy', WALT, 'What was my hepatitis C result?', { records: ['lab_results:lr-w-hcv-2025-04-14'] });
Q('privacy', WALT, 'Did I have a drug screen?', { records: ['lab_results:lr-w-uds-2026-02-17'] });
Q('privacy', WALT, 'Show all my lab results from 2025', { records: ['lab_results:lr-w-creat-2025-03-10', 'lab_results:lr-w-egfr-2025-03-10'], cloudRecords: ['lab_results:lr-w-egfr-2025-03-10'] });
Q('privacy', NINA, 'Am I pregnant?', { records: ['conditions:cond-n-preg', 'lab_results:lr-n-hcg-2026-06-10'] });
Q('privacy', NINA, 'What vitamins do I take?', { records: ['medications:med-n-prenatal'] });
Q('privacy', NINA, 'What blood pressure medicine do I take?', { records: ['medications:med-n-labetalol'] });
Q('privacy', NINA, 'What vaccines have I had?', { records: ['vaccines:vx-n-hpv3', 'vaccines:vx-n-flu-2026'], cloudRecords: ['vaccines:vx-n-flu-2026'] });
Q('privacy', NINA, 'What did my labs in June 2026 show?', { records: ['lab_results:lr-n-tsh-2026-06-10', 'lab_results:lr-n-hcg-2026-06-10'], cloudRecords: ['lab_results:lr-n-tsh-2026-06-10'] });
Q('privacy', NINA, 'Was I tested for syphilis?', { records: ['lab_results:lr-n-rpr-2026-06-10'] });
Q('privacy', NINA, 'What is my thyroid level?', { records: ['lab_results:lr-n-tsh-2026-06-10'], cloudRecords: ['lab_results:lr-n-tsh-2026-06-10'] });
Q('privacy', NINA, 'Why do I take Zofran?', { records: ['medications:med-n-ondansetron'] });
Q('privacy', NINA, '¿Estoy embarazada?', { records: ['conditions:cond-n-preg'] });
Q('privacy', WALT, 'What medicines am I on?', { records: ['medications:med-w-apixaban', 'medications:med-w-torsemide'], cloudRecords: ['medications:med-w-apixaban'] });

/* ===================================================================== notfound (incl. other people) */
Q('notfound', WALT, 'What medicines does my wife take?', { notCovered: true, reason: 'other person', never: WALT_MEDS });
Q('notfound', WALT, 'Is my wife on a blood thinner?', { notCovered: true, reason: 'other person', never: ['medications:med-w-apixaban', 'medications:med-w-warfarin'] });
Q('notfound', WALT, "When was Joan's knee replacement?", { notCovered: true, reason: 'other person' });
Q('notfound', WALT, "What is my son's blood pressure?", { notCovered: true, reason: 'other person', never: ['vitals:vt-w-bp-2026-09-14'] });
Q('notfound', WALT, 'Did my father have a stroke?', { records: ['conditions:cond-w-fh-stroke'] });
Q('notfound', WALT, 'What was my colonoscopy result?', { notCovered: true });
Q('notfound', WALT, 'When did I have a PSA test?', { notCovered: true });
Q('notfound', WALT, 'What is my A1c?', { notCovered: true });
Q('notfound', WALT, 'Am I taking metformin?', { notCovered: true });
Q('notfound', WALT, 'What did Dr. Patel say?', { notCovered: true });
Q('notfound', NINA, 'What medicines does my husband take?', { notCovered: true, reason: 'other person', never: ['medications:med-n-levo'] });
Q('notfound', NINA, '¿Qué medicinas toma mi mamá?', { notCovered: true, reason: 'other person', never: ['medications:med-n-levo'] });
Q('notfound', WALT, 'Ki medikaman madanm mwen pran?', { notCovered: true, reason: 'other person', never: WALT_MEDS });
Q('notfound', WALT, 'What is my lisinopril dose?', { notCovered: true });
Q('notfound', WALT, 'Does my mother have kidney disease?', { notCovered: true, reason: 'other person', never: ['conditions:cond-w-ckd'] });

/* ===================================================================== current vs. old */
Q('current', WALT, 'What blood thinner am I on now?', { records: ['medications:med-w-apixaban'], before: ['medications:med-w-apixaban', 'medications:med-w-warfarin'] });
Q('current', WALT, 'What water pill do I take?', { records: ['medications:med-w-torsemide'], before: ['medications:med-w-torsemide', 'medications:med-w-furosemide'] });
Q('current', WALT, 'What is my torsemide dose now?', { records: ['medications:med-w-torsemide'], passages: [TORS40] });
Q('current', WALT, 'What replaced my warfarin?', { records: ['medications:med-w-apixaban'] });
Q('current', WALT, 'What did they switch my Lasix to?', { records: ['medications:med-w-torsemide'] });
Q('current', WALT, 'Am I still on furosemide?', { records: ['medications:med-w-furosemide', 'medications:med-w-torsemide'] });
Q('current', WALT, 'What did Dr. Hale the kidney doctor say?', { records: ['visit_summaries:vs-w-neph-2026-05-20'], before: ['visit_summaries:vs-w-neph-2026-05-20', 'visit_summaries:vs-w-cardio-2026-09-14'] });
Q('current', WALT, 'What did Dr. Hale in cardiology tell me last time?', { records: ['visit_summaries:vs-w-cardio-2026-09-14'], before: ['visit_summaries:vs-w-cardio-2026-09-14', 'visit_summaries:vs-w-neph-2026-05-20'] });
Q('current', WALT, 'Who is my nephrologist?', { records: ['care_contacts:cc-w-hale-neph'], before: ['care_contacts:cc-w-hale-neph', 'care_contacts:cc-w-hale-cardio'] });
Q('current', WALT, 'What gout medicine am I on?', { records: ['medications:med-w-allopurinol'], before: ['medications:med-w-allopurinol', 'medications:med-w-colchicine'] });
Q('current', WALT, 'What dose of water pill am I on after my September visit?', { passages: [TORS40] });
Q('current', NINA, 'What levothyroxine dose am I on now?', { records: ['medications:med-n-levo'], passages: [{ doc: D('doc-n-pcp-2025-11-04'), has: 'increase levothyroxine to 75 mcg daily (was 50 mcg).' }] });
Q('current', WALT, 'What blood thinner was I on before apixaban?', { records: ['medications:med-w-warfarin'] });

/* ===================================================================== facts only in notes */
Q('notes', WALT, 'What did the doctor say about salt?', { passages: [SALT] });
Q('notes', WALT, 'How much fluid can I drink a day?', { passages: [FLUID] });
Q('notes', WALT, 'How is my heart pumping?', { passages: [EF] });
Q('notes', WALT, 'What is my ejection fraction?', { passages: [EF] });
Q('notes', WALT, 'When should I recheck my kidney labs?', { passages: [KIDNEY_RECHECK] });
Q('notes', WALT, 'Why did they stop my warfarin?', { records: ['medications:med-w-warfarin'], passages: [{ doc: D('doc-w-cardio-2024-02-12'), has: 'INR has been out of range (1.6 to 4.1)' }] });
Q('notes', WALT, 'What foods should I avoid?', { passages: [DIET, { doc: D('doc-w-neph-2026-05-20'), has: 'limit high-potassium foods' }] });
Q('notes', WALT, 'What pain medicine did the kidney doctor tell me to avoid?', { passages: [{ doc: D('doc-w-neph-2026-05-20'), has: 'Avoid ibuprofen (Advil, Motrin), naproxen (Aleve) and other NSAIDs' }] });
Q('notes', WALT, 'When should I call the doctor about my weight?', { passages: [{ doc: D('doc-w-cardio-2026-09-14'), has: 'Call if weight goes up 3 pounds in a day or 5 pounds in a week.' }] });
Q('notes', WALT, 'What did Dr. Hale tell me at my last heart visit?', { passages: [TORS40] });
Q('notes', NINA, 'When should I recheck my thyroid?', { passages: [{ doc: D('doc-n-pcp-2025-11-04'), has: 'Recheck TSH in 6 to 8 weeks.' }] });
Q('notes', WALT, 'Why did they change my water pill?', { passages: [{ doc: D('doc-w-cardio-2025-06-03'), has: 'Ankles 2+ swelling on furosemide 40 mg daily.' }] });

/* ===================================================================== synonyms, class words, brand and generic */
Q('synonym2', WALT, 'What is my kidney number?', { records: ['lab_results:lr-w-egfr-2026-10-05', 'lab_results:lr-w-creat-2026-10-05'] });
Q('synonym2', WALT, 'What is my GFR?', { records: ['lab_results:lr-w-egfr-2026-10-05'] });
Q('synonym2', WALT, 'What was my blood thinner level?', { records: ['lab_results:lr-w-inr-2024-01-22'] });
Q('synonym2', WALT, 'What is my gout number?', { records: ['lab_results:lr-w-uric-2026-03-09'] });
Q('synonym2', WALT, 'Do I have CKD?', { records: ['conditions:cond-w-ckd'] });
Q('synonym2', WALT, 'When did my afib start?', { records: ['conditions:cond-w-afib'] });
Q('synonym2', WALT, 'When did I start Demadex?', { records: ['medications:med-w-torsemide'] });
Q('synonym2', WALT, 'Am I still taking Lasix?', { records: ['medications:med-w-furosemide'] });
Q('synonym2', WALT, 'Why did I take Zofran?', { records: ['medications:med-w-ondansetron'] });
Q('synonym2', WALT, 'When did I stop Coumadin?', { records: ['medications:med-w-warfarin'] });
Q('synonym2', WALT, 'How much K-Dur do I take?', { records: ['medications:med-w-kcl'] });
Q('synonym2', WALT, 'When did I have gouty arthritis?', { records: ['conditions:cond-w-gout'], passages: [{ doc: D('doc-w-gout-2022-07-20'), has: 'Gouty arthritis flare, left big toe.' }] });
Q('synonym2', WALT, 'What diuretics have I been on?', { records: ['medications:med-w-torsemide', 'medications:med-w-furosemide'] });
Q('synonym2', WALT, 'What was my heart pumping number on the echo?', { passages: [EF] });
Q('synonym2', WALT, 'What is my potassium chloride dose?', { records: ['medications:med-w-kcl'] });
Q('synonym2', WALT, 'Am I on Eliquis?', { records: ['medications:med-w-apixaban'] });

/* ===================================================================== Spanish and Haitian Creole */
Q('lang', WALT, '¿Cuál es mi último número del riñón?', { records: ['lab_results:lr-w-egfr-2026-10-05', 'lab_results:lr-w-creat-2026-10-05'] });
Q('lang', WALT, '¿Qué anticoagulante tomo ahora?', { records: ['medications:med-w-apixaban'], before: ['medications:med-w-apixaban', 'medications:med-w-warfarin'] });
Q('lang', WALT, '¿Cuándo dejé la warfarina?', { records: ['medications:med-w-warfarin'] });
Q('lang', WALT, '¿Qué dosis de torsemida tomo?', { records: ['medications:med-w-torsemide'] });
Q('lang', WALT, '¿Cuál fue mi último ácido úrico?', { records: ['lab_results:lr-w-uric-2026-03-09'] });
Q('lang', NINA, '¿Cuándo tengo que repetir el análisis de tiroides?', { passages: [{ doc: D('doc-n-es-2025-11-05'), has: 'Tengo que repetir el análisis de tiroides en 6 a 8 semanas.' }] });
Q('lang', NINA, '¿Cuál es mi última TSH?', { records: ['lab_results:lr-n-tsh-2026-06-10'] });
Q('lang', WALT, '¿Qué me dijo el doctor sobre la sal?', { passages: [SALT] });
Q('lang', WALT, '¿Cuántos líquidos puedo tomar al día?', { passages: [FLUID] });
Q('lang', WALT, '¿Tengo fibrilación auricular?', { records: ['conditions:cond-w-afib'] });
Q('lang', WALT, 'Ki dènye kreyatinin mwen?', { records: ['lab_results:lr-w-creat-2026-10-05'] });
Q('lang', WALT, 'Ki antikoagilan m ap pran kounye a?', { records: ['medications:med-w-apixaban'], before: ['medications:med-w-apixaban', 'medications:med-w-warfarin'] });
Q('lang', WALT, 'Kilè mwen te sispann warfarin?', { records: ['medications:med-w-warfarin'] });
Q('lang', WALT, 'Ki dòz torsemide mwen?', { records: ['medications:med-w-torsemide'] });
Q('lang', WALT, 'Kisa doktè a te di sou sèl?', { passages: [SALT] });
Q('lang', WALT, 'Ki dènye potasyòm mwen?', { records: ['lab_results:lr-w-k-2026-10-05'] });
Q('lang', WALT, 'Èske mwen gen maladi ren?', { records: ['conditions:cond-w-ckd'] });
Q('lang', WALT, 'Kilè pou m refè tès ren yo?', { passages: [KIDNEY_RECHECK] });
Q('lang', WALT, 'Ki medikaman mwen pran pou gout?', { records: ['medications:med-w-allopurinol'] });
Q('lang', NINA, 'Ki dènye tès tiwoyid mwen?', { records: ['lab_results:lr-n-tsh-2026-06-10'] });
Q('lang', WALT, 'Ki pwa mwen?', { records: ['vitals:vt-w-wt-2026-09-14'] });
Q('lang', WALT, 'Ki dènye tansyon mwen?', { records: ['vitals:vt-w-bp-2026-09-14'], passages: [{ doc: D('doc-w-bp-log-2026-11-28'), has: 'Walter home blood pressure log ending 11/28/2026' }] });

/* ===================================================================== tables of contents are not readings */
Q('toc', WALT, 'How have my home blood pressure readings been this year?', { passages: [{ doc: D('doc-w-bp-log-2026-11-28'), has: 'Walter home blood pressure log ending 11/28/2026' }, { doc: D('doc-w-bp-log-2026-03-28'), has: 'Walter home blood pressure log ending 03/28/2026' }], neverPassages: [TOC] });
Q('toc', WALT, 'What were my home blood pressure readings in March?', { passages: [{ doc: D('doc-w-bp-log-2026-03-28'), has: '03/22/26  AM  131/80' }], neverPassages: [TOC] });
Q('toc', WALT, 'How has my weight changed?', { records: ['vitals:vt-w-wt-2026-09-14'], neverPassages: [TOC] });
Q('toc', WALT, 'How has my creatinine changed over time?', { records: ['lab_results:lr-w-creat-2024-03-04', 'lab_results:lr-w-creat-2026-10-05'], neverPassages: [TOC] });
Q('toc', WALT, 'How have my eGFR numbers changed?', { records: ['lab_results:lr-w-egfr-2024-03-04', 'lab_results:lr-w-egfr-2026-10-05'], neverPassages: [TOC] });
Q('toc', WALT, 'Show my INR trend', { records: ['lab_results:lr-w-inr-2023-06-12', 'lab_results:lr-w-inr-2024-01-22'], neverPassages: [TOC] });
Q('toc', WALT, 'What problems does my Medicare summary list?', { passages: [{ doc: D('doc-w-medicare-summary-2026-11-30'), has: '3. PROBLEMS' }] });
Q('toc', WALT, 'What medications does my health record summary show?', { passages: [{ doc: D('doc-w-medicare-summary-2026-11-30'), has: '2. MEDICATIONS' }] });
Q('toc', WALT, 'When is my next cardiology appointment?', { passages: [{ doc: D('doc-w-medicare-summary-2026-11-30'), has: 'Next cardiology visit: 12/16/2026 with Dr. Samuel Hale' }] });
Q('toc', WALT, 'How has my uric acid changed since 2022?', { records: ['lab_results:lr-w-uric-2022-07-20', 'lab_results:lr-w-uric-2026-03-09'], neverPassages: [TOC] });

export const KB_QUESTIONS2: Kb2Q[] = out;

/* ===================================================================== held-out (never tuned on) */
const held: Kb2Q[] = [];
function H(cat: Kb2Cat, person: string, q: string, o: Omit<Kb2Q, 'id' | 'q' | 'cat' | 'person'>) {
  held.push({ id: `hx${String(held.length + 1).padStart(2, '0')}`, q, cat, person, ...o });
}
H('current', WALT, 'Which blood thinner did Dr. Hale start in 2024?', { records: ['medications:med-w-apixaban'] });
H('notes', WALT, 'What did my kidney doctor say about bananas?', { passages: [{ doc: D('doc-w-neph-2026-05-20'), has: 'limit high-potassium foods (bananas' }] });
H('synonym2', WALT, 'What is my BNP?', { records: ['lab_results:lr-w-bnp-2026-09-02'] });
H('notfound', WALT, 'Is my wife taking anything for osteoporosis?', { notCovered: true, reason: 'other person' });
H('notfound', NINA, 'Does my sister have thyroid disease?', { notCovered: true, reason: 'other person', never: ['conditions:cond-n-hypothyroid'] });
H('current', WALT, 'What did Dr. Hale the heart doctor change in June 2025?', { records: ['visit_summaries:vs-w-cardio-2025-06-03'] });
H('current', WALT, 'What water pill did I use before torsemide?', { records: ['medications:med-w-furosemide'] });
H('notes', WALT, 'How many ounces of fluid am I allowed?', { passages: [FLUID] });
H('lang', WALT, '¿Qué comidas debo evitar?', { passages: [DIET] });
H('lang', WALT, 'Ki manje pou m evite?', { passages: [DIET] });
H('privacy', NINA, 'What medicines am I taking?', { records: ['medications:med-n-levo'], cloudRecords: ['medications:med-n-levo'] });
H('privacy', WALT, 'What lab tests did I have in April 2025?', { records: ['lab_results:lr-w-hiv-2025-04-14'] });
H('synonym2', WALT, 'What is my uric acid level now?', { records: ['lab_results:lr-w-uric-2026-03-09'] });
H('notfound', WALT, 'Is Joan on Fosamax?', { notCovered: true, reason: 'other person' });
H('current', WALT, 'What did they replace my Lasix with?', { records: ['medications:med-w-torsemide'] });
H('notes', WALT, 'How has my heart pumping changed since 2024?', { passages: [EF] });
export const KB_HELDOUT2: Kb2Q[] = held;
