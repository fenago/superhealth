/**
 * B-057: the always-on fallback for "Ask anything" when no AI is on (no Gemma downloaded, no key,
 * airplane mode). Plain keyword rules send the words to one of the three promises:
 *
 * - symptoms ("sore throat", "fever")              → Where to go now (triage)
 * - a medicine name (common list, the person's own) → Lower prices (Cheaper), with the name filled in
 * - lab words ("A1c", "cholesterol", "blood test") → Get lab tests, on the right test
 * - "doctor", "appointment", "video"               → See a doctor by video (telehealth)
 *
 * Pure (no React Native), so scripts/ai-selftest.ts checks it with bun. English, Spanish and
 * Haitian Creole words. Emergency and crisis words are NOT handled here: screens check
 * detectRedFlags first and show the 911/988 card.
 */

export type RouteKind = 'triage' | 'cheaper' | 'labs' | 'telehealth';

export type WordRoute = {
  kind: RouteKind;
  /** The app route to open. */
  href: string;
  /** What matched, as typed (for the chip: "Lower price for metformin"). */
  matched: string;
  /** Medicine name for Cheaper, or lab test id for Labs. */
  q?: string;
  test?: LabWordTest;
};

export type LabWordTest = 'a1c' | 'lipid' | 'cmp' | 'cbc' | 'tsh' | 'vitd' | 'b12' | 'urine' | 'sti' | 'pregnancy';

/** Lowercase, no accents, single spaces: "Garganta  DOLORIDA" → "garganta dolorida". */
export const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Whole-word (or whole-phrase) match in folded text. Returns the index, or -1. */
function find(text: string, phrase: string): number {
  const re = new RegExp(`(^|\\s)${phrase.replace(/\s+/g, '\\s+')}(?=\\s|$)`);
  const m = re.exec(text);
  return m ? m.index + m[1].length : -1;
}

/** Symptoms and "I feel sick" words, in en/es/ht (already folded). */
const SYMPTOMS = [
  // English
  'sore throat', 'throat', 'fever', 'temperature', 'cough', 'coughing', 'cold', 'flu', 'headache', 'migraine', 'pain', 'hurts', 'hurt',
  'ache', 'aches', 'earache', 'ear', 'toothache', 'rash', 'itch', 'itchy', 'vomit', 'vomiting', 'throwing up', 'nausea', 'diarrhea',
  'stomach', 'stomachache', 'dizzy', 'sick', 'runny nose', 'stuffy', 'congestion', 'sneezing', 'burning', 'pee', 'uti', 'sprain',
  'swollen', 'swelling', 'cut', 'burn', 'pink eye', 'eye', 'back pain', 'tired', 'symptom', 'symptoms', 'covid', 'chills',
  // Spanish
  'dolor', 'duele', 'me duele', 'garganta', 'fiebre', 'calentura', 'tos', 'gripe', 'gripa', 'resfriado', 'catarro', 'vomito', 'vomitos',
  'nausea', 'diarrea', 'mareo', 'mareado', 'mareada', 'enfermo', 'enferma', 'sarpullido', 'picazon', 'oido', 'muela', 'estomago',
  'barriga', 'sintoma', 'sintomas', 'escalofrios', 'ardor',
  // Haitian Creole
  'doule', 'fe mal', 'lafyev', 'fyev', 'tous', 'grip', 'gwo grip', 'vant fe mal', 'tet fe mal', 'gòj', 'goj', 'vomi', 'dyare', 'tet vire',
  'malad', 'gratel', 'zorey', 'dan', 'frison', 'sentom',
];

/** Lab words, mapped to the test they most likely mean. Longest first so "blood sugar test" wins over "blood". */
const LAB_WORDS: [string, LabWordTest | undefined][] = [
  ['hemoglobin a1c', 'a1c'], ['a1c', 'a1c'], ['hba1c', 'a1c'], ['a1 c', 'a1c'], ['sugar test', 'a1c'], ['glucose test', 'a1c'], ['diabetes test', 'a1c'],
  ['cholesterol', 'lipid'], ['lipid', 'lipid'], ['lipids', 'lipid'], ['lipid panel', 'lipid'], ['triglycerides', 'lipid'], ['ldl', 'lipid'], ['hdl', 'lipid'],
  ['colesterol', 'lipid'], ['trigliceridos', 'lipid'], ['kolestewol', 'lipid'],
  ['metabolic panel', 'cmp'], ['cmp', 'cmp'], ['kidney test', 'cmp'], ['kidney function', 'cmp'], ['liver test', 'cmp'], ['creatinine', 'cmp'],
  ['cbc', 'cbc'], ['blood count', 'cbc'], ['anemia', 'cbc'], ['anemia test', 'cbc'], ['hemograma', 'cbc'],
  ['thyroid', 'tsh'], ['tsh', 'tsh'], ['tiroides', 'tsh'], ['tiwoyid', 'tsh'],
  ['vitamin d', 'vitd'], ['vitamina d', 'vitd'], ['vitamin b12', 'b12'], ['b12', 'b12'],
  ['urine test', 'urine'], ['urinalysis', 'urine'], ['examen de orina', 'urine'],
  ['std test', 'sti'], ['sti test', 'sti'], ['std', 'sti'], ['sti', 'sti'], ['hiv test', 'sti'],
  ['pregnancy test', 'pregnancy'], ['prueba de embarazo', 'pregnancy'], ['tes gwose', 'pregnancy'],
  ['blood test', undefined], ['blood tests', undefined], ['blood work', undefined], ['bloodwork', undefined], ['lab test', undefined],
  ['lab tests', undefined], ['lab', undefined], ['labs', undefined], ['lab results', undefined], ['test results', undefined],
  ['analisis', undefined], ['analisis de sangre', undefined], ['examen de sangre', undefined], ['prueba de sangre', undefined], ['laboratorio', undefined],
  ['tes san', undefined], ['egzamen san', undefined], ['laboratwa', undefined],
];

/** Seeing-a-doctor words. */
const DOCTOR_WORDS = [
  'doctor', 'doctors', 'doc', 'physician', 'nurse', 'appointment', 'appointments', 'video', 'video visit', 'telehealth', 'telemedicine',
  'virtual visit', 'see someone', 'checkup', 'check up', 'clinic', 'visit',
  'medico', 'medica', 'doctora', 'cita', 'consulta', 'videollamada', 'clinica', 'enfermera',
  'dokte', 'randevou', 'klinik', 'vizit', 'enfimye',
];

/** "Medicine" words without a name: open Cheaper with nothing filled in. */
const MED_WORDS = [
  'medicine', 'medicines', 'medication', 'medications', 'meds', 'pill', 'pills', 'prescription', 'prescriptions', 'refill', 'refills',
  'pharmacy', 'drug', 'drugs', 'generic', 'coupon', 'goodrx',
  'medicina', 'medicinas', 'medicamento', 'medicamentos', 'pastilla', 'pastillas', 'receta', 'farmacia', 'generico',
  'medikaman', 'grenn', 'preskripsyon', 'famasi',
];

/**
 * Common US generic and brand names (lowercase). Not a full drug list: enough that everyday names
 * route to Cheaper offline. The person's own medicines are added by the caller.
 */
export const COMMON_MEDS = [
  'atorvastatin', 'lipitor', 'simvastatin', 'zocor', 'rosuvastatin', 'crestor', 'pravastatin', 'lovastatin',
  'lisinopril', 'zestril', 'prinivil', 'enalapril', 'ramipril', 'benazepril', 'losartan', 'cozaar', 'valsartan', 'diovan', 'olmesartan', 'irbesartan',
  'amlodipine', 'norvasc', 'nifedipine', 'diltiazem', 'verapamil', 'metoprolol', 'lopressor', 'toprol', 'carvedilol', 'atenolol', 'propranolol',
  'hydrochlorothiazide', 'hctz', 'chlorthalidone', 'furosemide', 'lasix', 'spironolactone', 'clonidine', 'hydralazine',
  'metformin', 'glucophage', 'glipizide', 'glyburide', 'glimepiride', 'pioglitazone', 'sitagliptin', 'januvia', 'jardiance', 'empagliflozin',
  'farxiga', 'dapagliflozin', 'ozempic', 'semaglutide', 'wegovy', 'mounjaro', 'tirzepatide', 'trulicity', 'victoza', 'liraglutide',
  'insulin', 'lantus', 'glargine', 'humalog', 'novolog', 'basaglar', 'levemir', 'tresiba',
  'levothyroxine', 'synthroid', 'omeprazole', 'prilosec', 'pantoprazole', 'protonix', 'esomeprazole', 'nexium', 'famotidine', 'pepcid',
  'sertraline', 'zoloft', 'escitalopram', 'lexapro', 'citalopram', 'fluoxetine', 'prozac', 'paroxetine', 'bupropion', 'wellbutrin',
  'trazodone', 'duloxetine', 'cymbalta', 'venlafaxine', 'mirtazapine', 'buspirone', 'quetiapine', 'aripiprazole', 'lithium',
  'gabapentin', 'neurontin', 'pregabalin', 'lyrica', 'cyclobenzaprine', 'tramadol', 'meloxicam', 'ibuprofen', 'naproxen', 'acetaminophen', 'tylenol', 'advil', 'aleve',
  'albuterol', 'ventolin', 'proair', 'fluticasone', 'flonase', 'advair', 'symbicort', 'budesonide', 'montelukast', 'singulair', 'cetirizine', 'zyrtec', 'loratadine', 'claritin',
  'amoxicillin', 'augmentin', 'azithromycin', 'zithromax', 'doxycycline', 'cephalexin', 'keflex', 'ciprofloxacin', 'cipro', 'nitrofurantoin', 'macrobid', 'bactrim',
  'sulfamethoxazole', 'clindamycin', 'penicillin', 'valacyclovir', 'valtrex', 'acyclovir', 'fluconazole', 'diflucan', 'prednisone', 'methylprednisolone',
  'warfarin', 'coumadin', 'apixaban', 'eliquis', 'rivaroxaban', 'xarelto', 'clopidogrel', 'plavix', 'aspirin',
  'allopurinol', 'colchicine', 'tamsulosin', 'flomax', 'finasteride', 'sildenafil', 'viagra', 'tadalafil', 'cialis',
  'alprazolam', 'xanax', 'lorazepam', 'ativan', 'clonazepam', 'klonopin', 'zolpidem', 'ambien', 'hydroxyzine', 'promethazine', 'ondansetron', 'zofran',
  'estradiol', 'norethindrone', 'medroxyprogesterone', 'birth control', 'levonorgestrel',
  'donepezil', 'memantine', 'carbidopa', 'levodopa', 'lamotrigine', 'levetiracetam', 'keppra', 'topiramate', 'phenytoin', 'carbamazepine', 'valproic acid', 'divalproex',
  'methotrexate', 'hydroxychloroquine', 'adalimumab', 'humira', 'epipen', 'epinephrine', 'naloxone', 'narcan', 'buprenorphine', 'suboxone',
];

/** Drug-name endings, for names not in the list ("olmesartan", "rabeprazole"). Words of 7+ letters only. */
const MED_SUFFIX = /^[a-z]{3,}(pril|sartan|olol|dipine|statin|formin|gliptin|gliflozin|glutide|prazole|tidine|cillin|mycin|floxacin|cycline|azole|vir|pam|lam|tine|pine|done|zine|mab|nib)$/;

/** Words that end like a drug but aren't. */
const NOT_MEDS = new Set(['routine', 'machine', 'medicine', 'vaccine', 'nicotine', 'caffeine', 'examine', 'determine', 'magazine', 'morphine', 'genuine', 'feminine', 'masculine', 'gasoline', 'airline', 'deadline', 'online', 'baseline', 'discipline', 'combine', 'decline', 'opine', 'divine', 'engine', 'imagine', 'figurine', 'quarantine', 'trampoline', 'condone', 'postpone', 'cologne']);

function routeFor(kind: RouteKind, matched: string, extra: { q?: string; test?: LabWordTest } = {}): WordRoute {
  const href =
    kind === 'triage'
      ? '/tools/triage'
      : kind === 'telehealth'
        ? '/doctor?tele=1'
        : kind === 'cheaper'
          ? extra.q
            ? `/tools/cheaper?q=${encodeURIComponent(extra.q)}`
            : '/tools/cheaper'
          : extra.test
            ? `/tools/lab-tests?test=${extra.test}`
            : '/need/labs';
  return { kind, href, matched, ...extra };
}

/** The first phrase from `list` found in `text`, longest phrases first: [index, phrase]. */
function firstOf(text: string, list: string[]): [number, string] | null {
  let best: [number, string] | null = null;
  for (const p of [...list].sort((a, b) => b.length - a.length)) {
    const i = find(text, fold(p));
    if (i >= 0 && (!best || i < best[0] || (i === best[0] && p.length > best[1].length))) best = [i, p];
  }
  return best;
}

/**
 * Where these words should go, best first, at most one per promise. Empty when nothing matched
 * (the screen then shows the three doors). `meds`: the person's own medicines, matched first.
 */
export function routeWords(text: string, opts: { meds?: string[] } = {}): WordRoute[] {
  const t = fold(text);
  if (!t) return [];
  const found: { at: number; route: WordRoute }[] = [];

  // Medicines: the person's own first, then the common list, then drug-like endings.
  const own = (opts.meds ?? []).map((m) => fold(m).split(' ')[0]).filter((m) => m.length >= 3);
  const named = firstOf(t, [...own, ...COMMON_MEDS]) ?? (() => {
    const w = t.split(' ').find((x) => x.length >= 7 && MED_SUFFIX.test(x) && !NOT_MEDS.has(x));
    return w ? ([t.indexOf(w), w] as [number, string]) : null;
  })();
  if (named) found.push({ at: named[0], route: routeFor('cheaper', named[1], { q: named[1] }) });

  const lab = firstOf(t, LAB_WORDS.map(([w]) => w));
  if (lab) found.push({ at: lab[0], route: routeFor('labs', lab[1], { test: LAB_WORDS.find(([w]) => w === lab[1])?.[1] }) });

  // "Blood sugar" / "cold" are lab or symptom words depending on context; a lab hit wins for "sugar test".
  const sym = firstOf(t, SYMPTOMS);
  if (sym && !(lab && lab[0] <= sym[0] && lab[0] + fold(lab[1]).length > sym[0])) found.push({ at: sym[0], route: routeFor('triage', sym[1]) });

  const doc = firstOf(t, DOCTOR_WORDS);
  if (doc) found.push({ at: doc[0], route: routeFor('telehealth', doc[1]) });

  if (!named) {
    const mw = firstOf(t, MED_WORDS);
    if (mw) found.push({ at: mw[0], route: routeFor('cheaper', mw[1]) });
  }

  // A symptom is the most urgent need, so it leads; then the rest in the order they were said.
  const rank = (r: WordRoute) => (r.kind === 'triage' ? 0 : 1);
  return found.sort((a, b) => rank(a.route) - rank(b.route) || a.at - b.at).map((f) => f.route);
}

/** The three doors, for when nothing matched. */
export const DOOR_ROUTES: WordRoute[] = [
  { kind: 'triage', href: '/need/doctor', matched: '' },
  { kind: 'cheaper', href: '/need/medicine', matched: '' },
  { kind: 'labs', href: '/need/labs', matched: '' },
];
