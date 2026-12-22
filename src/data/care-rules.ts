/**
 * NEEDS CLINICIAN REVIEW before launch. Rules marked `review: true` need it most.
 *
 * "What is due": the fixed, sourced rules the proactive engine (src/lib/care-rules.ts) uses to say
 * which tests and visits are due for a person, and WHY. Labs promise first, Doctor promise for visits.
 *
 * - Every rule is plain data a clinician can read and check: who it is for, which test, how often,
 *   the source (with grade, year and URL), and a short plain-language why. Never AI, never a diagnosis.
 * - Tests point at real things the app can order or explain: `catalog` = ids in src/data/lab-catalog.ts,
 *   `labTest` = ids in src/data/lab-tests.ts (Jason Health / Quest / Labcorp prices), `labcorp` = slugs
 *   in src/data/labcorp-ondemand.json, `homeTest` = ids in src/data/home-tests.ts. Visits and imaging
 *   (mammogram, colonoscopy, eye exam) have no catalog id; they go to the Doctor promise.
 * - `feeds` are the graph facts a result fills, keyed like the engine's `labKeyOf` (see CareFact).
 *   `unlocks` are the scores those facts make possible (SCORES). This is the "feed the beast" part:
 *   a due test that also fills missing facts ranks higher among rules of the same clinical priority.
 * - `sensitive` (HIV, hepatitis, STI, genetic, pregnancy, lithium): shown calmly and privately, never
 *   in notifications or on Home, never sent to a cloud AI (same rule as lab-catalog.ts / sensitive.ts).
 * - `why` is English, 6th-grade. Spanish (es) and Haitian Creole (ht) are DRAFTS: a fluent writer must
 *   check them before they ship (WHY_DRAFT_LANGS).
 * - Sources were checked on 2026-12-15 against the USPSTF A and B list, the ADA Standards of Care 2026,
 *   the 2026 ACC/AHA dyslipidemia guideline and KDIGO 2024. Where an interval is not set by the source
 *   or was not confirmed, the rule says `review: true` and `reviewNote` says what to check.
 *
 * Pure data, no React Native imports: scripts/care-rules-selftest.ts runs it with bun.
 */
import type { HomeTestId } from '@/data/home-tests';
import type { LabTestId } from '@/data/lab-tests';

/**
 * 'genetic': worth knowing about, never "due" (always sensitive, always "talk to a genetic counselor or doctor").
 * 'optional': a choice to make with a doctor (PSA). 'baseline': starting numbers, not a USPSTF rule.
 */
export type CareKind = 'screening' | 'monitoring-condition' | 'monitoring-medicine' | 'risk-input' | 'baseline' | 'optional' | 'genetic';

/**
 * Keys of the facts a test result fills. Lab keys are the SAME keys the next-steps engine's `labKeyOf` uses
 * (docs/architecture/next-steps-engine.md §2b): the range key from src/data/ranges.ts when the test has one
 * (a1c, glu, ldl, chol, tg, hdl, egfr, tsh, vitd, b12, k, na, hgb), else the lab-catalog.ts id
 * ('u-urine-albumin-creatinine-ratio', 'alt', 'lipoprotein-a'…). Vitals are 'sbp', 'dbp', 'bmi' (StepFacts.vitals).
 * Visits and imaging have their own keys (no lab series): the visit summary or the person adds them.
 */
export type RangeFact = 'a1c' | 'glu' | 'ldl' | 'chol' | 'tg' | 'hdl' | 'egfr' | 'tsh' | 'vitd' | 'b12' | 'k' | 'na' | 'hgb';
export type CatalogFact =
  | 'creatinine'
  | 'u-urine-albumin-creatinine-ratio'
  | 'alt'
  | 'ast'
  | 'platelets'
  | 'inr'
  | 'lipoprotein-a'
  | 'apolipoprotein-b'
  | 'hepatitis-c-antibody'
  | 'hepatitis-b-surface-antigen'
  | 'hiv-1-2-antigen-antibody'
  | 'syphilis'
  | 'u-chlamydia-gonorrhea'
  | 'psa';
/** Lab results with no lab-catalog.ts id yet (need one before a report line can fill them). */
export type UncataloguedFact = 'lithium-level' | 'tb-igra';
export type VitalFact = 'sbp' | 'dbp' | 'bmi';
export type VisitFact =
  | 'colorectal_screen'
  | 'cervical_screen'
  | 'mammogram'
  | 'lung_ldct'
  | 'bmd_tscore'
  | 'aaa_us'
  | 'cac_score'
  | 'retina_exam'
  | 'foot_exam'
  | 'brca_risk'
  | 'genetic_panel';
export type CareFact = RangeFact | CatalogFact | UncataloguedFact | VitalFact | VisitFact;

/** Conditions a rule can ask about. The app maps the person's own words to these (see CONDITION_WORDS). */
export type CareCondition =
  | 'diabetes'
  | 'prediabetes'
  | 'hypertension'
  | 'ckd'
  | 'ascvd'
  | 'hypothyroid'
  | 'heart-failure'
  | 'hysterectomy'
  | 'hiv'
  | 'hepatitis-b'
  | 'hepatitis-c';

/** Medicine classes. The app maps medicine names to these (see MED_CLASS_WORDS). */
export type MedClass = 'metformin' | 'statin' | 'ace-arb' | 'thiazide' | 'loop-diuretic' | 'mra' | 'levothyroxine' | 'warfarin' | 'lithium' | 'amiodarone' | 'clopidogrel';

/** Family history flags (same meaning as the profile's f_* checkboxes in src/lib/insights.ts). */
/** 'heart-early': a parent, brother or sister with heart disease young (men before 55, women before 65). 'fh': familial hypercholesterolemia known in the family. */
export type FamilyFlag = 'colon' | 'breast' | 'ovarian' | 'prostate' | 'heart-early' | 'bone' | 'diabetes' | 'brca' | 'fh';

/** Risk answers the person gives (never guessed). */
export type RiskFlag = 'hbv-risk' | 'sti-risk' | 'sexually-active' | 'hiv-risk' | 'tb-risk' | 'fracture-risk' | 'planning-pregnancy';

export type Grade = 'A' | 'B' | 'C' | 'Level 1' | 'Level 2a' | 'Expert' | 'Label' | 'None';

export type Source = {
  org: string;
  title: string;
  year: number;
  grade?: Grade;
  url: string;
};

/** One way to do the test. A rule is satisfied by ANY of its options (colonoscopy OR yearly FIT). */
export type CareTest = {
  /** Key used in person.lastDone (also accepts the rule id). */
  key: string;
  name: string;
  how: 'lab' | 'home' | 'visit' | 'imaging' | 'questionnaire';
  catalog?: string[];
  labTest?: LabTestId[];
  labcorp?: string[];
  homeTest?: HomeTestId[];
  /** Months until it is due again. Omit with `once`. */
  intervalMonths?: number;
  once?: boolean;
  /**
   * What part of this test cannot be bought from Jason Health / Quest (lab-tests.ts LabTestId), so the app
   * must send the person to Labcorp OnDemand or ask their doctor to add it. Shown to the person; checked by the selftest.
   */
  gap?: string;
  /** Key into TEST_EDU (what it is, what it tells you, how to get ready). Defaults to `key`. */
  edu?: string;
  /** Where to get it without insurance when there is no cash lab price (visits, imaging). Key into COST_NOTES. */
  cost?: CostNote;
  /** Facts whose dates prove this was done (all of them). Defaults to none: then only lastDone counts. */
  doneBy?: CareFact[];
};

export type Who = {
  minAge?: number;
  maxAge?: number;
  /** A higher floor for one sex (CAC: men over 40, women over 45). */
  minAgeBySex?: { female?: number; male?: number };
  sex?: 'female' | 'male';
  /** At least one of these conditions. */
  conditionsAny?: CareCondition[];
  /** None of these conditions. */
  conditionsNone?: CareCondition[];
  /** On at least one of these medicine classes. */
  medsAny?: MedClass[];
  /** 'current': smokes now. 'ever': ever smoked. 'lung': 20+ pack-years and smokes now or quit within 15 years. */
  smoker?: 'current' | 'ever' | 'lung';
  /** true: only in pregnancy. false: never in pregnancy (radiation, statins). */
  pregnant?: boolean;
  postmenopausal?: boolean;
  familyAny?: FamilyFlag[];
  riskAny?: RiskFlag[];
  /** BMI at or above this. Unknown BMI keeps the rule but marks it `unsure` (ask for weight and height). */
  bmiMin?: number;
  /** A fact's value must sit in this range (e.g. 10-year PREVENT risk 3 to <10). Unknown → not eligible. */
  factRange?: { fact: string; min?: number; maxBelow?: number };
  /** Only when the person has NONE of these facts and none of these tests on file (baseline). */
  noneOnFile?: CareFact[];
};

export type Why = { en: string; es: string; ht: string };

export type CareRule = {
  id: string;
  kind: CareKind;
  /** 1 = act first (medicine safety) … 5 = nice to have. Sorts before data value. */
  priority: 1 | 2 | 3 | 4 | 5;
  title: string;
  who: Who;
  /** Also fits when ANY of these fits (e.g. FH testing: LDL 190+ OR early heart disease in the family). */
  orWho?: Who[];
  tests: CareTest[];
  /** Due again N months after the person starts (or changes the dose of) this medicine; see afterStart. */
  afterStart?: { med: MedClass; dueWeeksMin: number; dueWeeksMax: number };
  /** A1c: every 3 months above the goal, every 6 months at goal. */
  intervalBy?: { fact: CareFact; atOrAbove: number; months: number; elseMonths: number };
  feeds: CareFact[];
  unlocks: ScoreId[];
  sources: Source[];
  sensitive?: boolean;
  /** Also shown when the person asks for it (genetic tests, PSA talk). */
  onRequest?: boolean;
  /** Shown only when asked for, never offered on its own. */
  requestOnly?: boolean;
  review?: boolean;
  reviewNote?: string;
  why: Why;
};

/** Spanish and Haitian Creole whys are machine-free drafts by the team; a fluent reviewer must check them. */
export const WHY_DRAFT_LANGS = ['es', 'ht'] as const;

// ---------- scores the facts unlock ----------

export type ScoreId = 'prevent-10y' | 'fib4' | 'kfre' | 'cac-risk';
export type Score = {
  id: ScoreId;
  name: string;
  /** Facts the score cannot run without. Age, sex, smoking and medicines come from the profile. */
  needs: CareFact[];
  /** Facts that make it more accurate. */
  better: CareFact[];
  ages?: [number, number];
  source: Source;
};

export const SCORES: Score[] = [
  {
    id: 'prevent-10y',
    name: 'PREVENT 10-year heart and stroke risk',
    needs: ['chol', 'hdl', 'sbp', 'bmi', 'egfr'],
    better: ['a1c', 'u-urine-albumin-creatinine-ratio'],
    ages: [30, 79],
    source: { org: 'AHA', title: 'Development and validation of the PREVENT equations (Khan SS et al., Circulation 2024;149:430-449)', year: 2024, url: 'https://doi.org/10.1161/CIRCULATIONAHA.123.067626' },
  },
  {
    id: 'fib4',
    name: 'FIB-4 liver scarring check',
    needs: ['ast', 'alt', 'platelets'],
    better: [],
    source: { org: 'ADA', title: 'Standards of Care in Diabetes 2026, Section 4 (MASLD screening with FIB-4)', year: 2026, url: 'https://diabetesjournals.org/care/issue/49/Supplement_1' },
  },
  {
    id: 'kfre',
    name: 'Kidney failure risk (KFRE)',
    needs: ['egfr', 'u-urine-albumin-creatinine-ratio'],
    better: [],
    source: { org: 'KDIGO', title: 'KDIGO 2024 Clinical Practice Guideline for CKD', year: 2024, url: 'https://kdigo.org/guidelines/ckd-evaluation-and-management/' },
  },
  {
    id: 'cac-risk',
    name: 'Heart risk with calcium score',
    needs: ['cac_score'],
    better: [],
    source: { org: 'ACC/AHA', title: '2026 ACC/AHA Guideline on the Management of Dyslipidemia', year: 2026, grade: 'Level 1', url: 'https://doi.org/10.1016/j.jacc.2025.11.016' },
  },
];

// ---------- how lab lines and words map to facts and classes ----------

/** Range key → lab-catalog.ts id (a catalog-id fact is its own id). Lets a saved report line count as "done". */
export const RANGE_CATALOG: Record<RangeFact, string> = {
  a1c: 'hemoglobin-a1c',
  glu: 'glucose',
  ldl: 'ldl-cholesterol',
  chol: 'total-cholesterol',
  tg: 'triglycerides',
  hdl: 'hdl-cholesterol',
  egfr: 'egfr',
  tsh: 'tsh',
  vitd: 'vitamin-d-25-hydroxy',
  b12: 'vitamin-b12',
  k: 'potassium',
  na: 'sodium',
  hgb: 'hemoglobin',
};
export const RANGE_FACTS = Object.keys(RANGE_CATALOG) as RangeFact[];
/** The lab-catalog.ts id behind a fact key, or undefined for vitals, visits and uncatalogued facts. */
export function catalogIdOf(fact: string): string | undefined {
  if (fact in RANGE_CATALOG) return RANGE_CATALOG[fact as RangeFact];
  if (/^(sbp|dbp|bmi|lithium-level|tb-igra)$/.test(fact) || fact.includes('_')) return undefined;
  return fact;
}

/** Medicine words → class. Words match generic or brand names (lowercase). */
export const MED_CLASS_WORDS: Record<MedClass, string[]> = {
  metformin: ['metformin', 'glucophage', 'glumetza', 'fortamet', 'riomet', 'janumet', 'synjardy', 'xigduo', 'invokamet', 'jentadueto', 'kazano', 'kombiglyze'],
  statin: ['atorvastatin', 'rosuvastatin', 'simvastatin', 'pravastatin', 'lovastatin', 'pitavastatin', 'fluvastatin', 'lipitor', 'crestor', 'zocor', 'pravachol', 'livalo', 'vytorin'],
  'ace-arb': ['lisinopril', 'enalapril', 'ramipril', 'benazepril', 'quinapril', 'captopril', 'fosinopril', 'perindopril', 'trandolapril', 'losartan', 'valsartan', 'olmesartan', 'irbesartan', 'telmisartan', 'candesartan', 'azilsartan', 'sacubitril', 'zestril', 'prinivil', 'vasotec', 'altace', 'lotensin', 'cozaar', 'diovan', 'benicar', 'avapro', 'micardis', 'atacand', 'entresto', 'hyzaar', 'zestoretic'],
  thiazide: ['hydrochlorothiazide', 'hctz', 'chlorthalidone', 'indapamide', 'metolazone', 'microzide'],
  'loop-diuretic': ['furosemide', 'torsemide', 'bumetanide', 'lasix', 'bumex', 'demadex'],
  mra: ['spironolactone', 'eplerenone', 'finerenone', 'aldactone', 'inspra', 'kerendia', 'carospir'],
  levothyroxine: ['levothyroxine', 'synthroid', 'levoxyl', 'unithroid', 'euthyrox', 'tirosint', 'liothyronine', 'armour thyroid'],
  warfarin: ['warfarin', 'coumadin', 'jantoven'],
  lithium: ['lithium', 'lithobid', 'eskalith'],
  amiodarone: ['amiodarone', 'pacerone', 'cordarone', 'nexterone'],
  clopidogrel: ['clopidogrel', 'plavix'],
};

/** Condition words (English, Spanish, Creole) → condition. */
export const CONDITION_WORDS: Record<CareCondition, string[]> = {
  diabetes: ['diabetes', 'type 2 diabetes', 'type 1 diabetes', 't2d', 'diabetic', 'azucar alta', 'sik', 'dyabèt'],
  prediabetes: ['prediabetes', 'pre-diabetes', 'prediabetic', 'prediabetis'],
  hypertension: ['hypertension', 'high blood pressure', 'high bp', 'htn', 'presion alta', 'hipertension', 'tansyon'],
  ckd: ['ckd', 'chronic kidney disease', 'kidney disease', 'enfermedad renal', 'maladi ren'],
  ascvd: ['heart attack', 'stroke', 'coronary artery disease', 'cad', 'stent', 'bypass', 'peripheral artery disease', 'ascvd', 'infarto', 'derrame'],
  hypothyroid: ['hypothyroid', 'hypothyroidism', 'underactive thyroid', 'hipotiroidismo'],
  'heart-failure': ['heart failure', 'chf', 'insuficiencia cardiaca'],
  hysterectomy: ['hysterectomy', 'histerectomia'],
  hiv: ['hiv'],
  'hepatitis-b': ['hepatitis b', 'hep b', 'hbv'],
  'hepatitis-c': ['hepatitis c', 'hep c', 'hcv'],
};

// ---------- sources ----------

const U = 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/';
const usp = (slug: string, title: string, year: number, grade: Grade): Source => ({ org: 'USPSTF', title, year, grade, url: U + slug });
const ADA: Source = { org: 'ADA', title: 'Standards of Care in Diabetes 2026 (Diabetes Care 49, Suppl 1)', year: 2026, grade: 'Expert', url: 'https://diabetesjournals.org/care/issue/49/Supplement_1' };
const ADA6: Source = { ...ADA, title: 'Standards of Care in Diabetes 2026, Section 6: Glycemic Goals' };
const ADA10: Source = { ...ADA, title: 'Standards of Care in Diabetes 2026, Section 10: Cardiovascular Disease and Risk Management' };
const ADA11: Source = { ...ADA, title: 'Standards of Care in Diabetes 2026, Section 11: Chronic Kidney Disease and Risk Management' };
const ADA12: Source = { ...ADA, title: 'Standards of Care in Diabetes 2026, Section 12: Retinopathy, Neuropathy and Foot Care' };
const ADA9: Source = { ...ADA, title: 'Standards of Care in Diabetes 2026, Section 9: Pharmacologic Approaches (metformin and vitamin B12)' };
const ADA4: Source = { ...ADA, title: 'Standards of Care in Diabetes 2026, Section 4: Comprehensive Medical Evaluation (MASLD, FIB-4)' };
const LIPID26: Source = { org: 'ACC/AHA', title: '2026 ACC/AHA Guideline on the Management of Dyslipidemia (Blumenthal RS et al., JACC)', year: 2026, grade: 'Level 1', url: 'https://doi.org/10.1016/j.jacc.2025.11.016' };
const LIPID18: Source = { org: 'AHA/ACC', title: '2018 AHA/ACC Guideline on the Management of Blood Cholesterol (lipids 4-12 weeks after starting a statin)', year: 2018, grade: 'Level 1', url: 'https://doi.org/10.1161/CIR.0000000000000625' };
const KDIGO: Source = { org: 'KDIGO', title: 'KDIGO 2024 Clinical Practice Guideline for the Evaluation and Management of CKD', year: 2024, grade: 'Expert', url: 'https://kdigo.org/guidelines/ckd-evaluation-and-management/' };
const HBP25: Source = { org: 'AHA/ACC', title: '2025 AHA/ACC Guideline for the Prevention, Detection, Evaluation and Management of High Blood Pressure in Adults', year: 2025, grade: 'Expert', url: 'https://doi.org/10.1161/CIR.0000000000001356' };
const label = (drug: string): Source => ({ org: 'FDA label', title: `${drug} prescribing information (DailyMed)`, year: 2026, grade: 'Label', url: `https://dailymed.nlm.nih.gov/dailymed/search.cfm?labeltype=all&query=${encodeURIComponent(drug)}` });

// ---------- the rules ----------

const LIPID_TEST: CareTest = { key: 'lipid', name: 'Lipid panel (cholesterol)', how: 'lab', catalog: ['total-cholesterol', 'ldl-cholesterol', 'hdl-cholesterol', 'triglycerides'], labTest: ['lipid'], labcorp: ['cholesterol-test-lipid-panel'], homeTest: ['cholesterol'], doneBy: ['chol', 'hdl'] };
const KIDNEY_TEST = (months: number): CareTest => ({ key: 'kidney', name: 'Kidney check: eGFR (blood) and urine albumin (UACR)', how: 'lab', catalog: ['egfr', 'creatinine', 'u-urine-albumin-creatinine-ratio'], labTest: ['cmp'], labcorp: ['kidney-health-test', 'albumin-creatinine-ratio-acr-test'], gap: 'Urine albumin (UACR) has no Jason Health / Quest test in lab-tests.ts: Labcorp OnDemand sells it (albumin-creatinine-ratio-acr-test), or ask the doctor to add it.', intervalMonths: months, doneBy: ['egfr', 'u-urine-albumin-creatinine-ratio'] });
const BMP_TEST = (months: number, key = 'bmp'): CareTest => ({ key, edu: 'bmp', name: 'Metabolic panel (potassium, kidney)', how: 'lab', catalog: ['potassium', 'sodium', 'creatinine', 'egfr'], labTest: ['cmp'], labcorp: ['comprehensive-metabolic-panel', 'electrolyte-test'], intervalMonths: months, doneBy: ['k', 'egfr'] });
const A1C_TEST = (months?: number): CareTest => ({ key: 'a1c', name: 'Hemoglobin A1c', how: 'lab', catalog: ['hemoglobin-a1c'], labTest: ['a1c'], labcorp: ['diabetes-risk-hbA1c-test'], homeTest: ['a1c'], intervalMonths: months, doneBy: ['a1c'] });

export const CARE_RULES: CareRule[] = [
  /* =================== USPSTF A/B screenings =================== */
  {
    id: 'diabetes-screen',
    kind: 'screening',
    priority: 3,
    title: 'Blood sugar check for prediabetes and diabetes',
    who: { minAge: 35, maxAge: 70, bmiMin: 25, conditionsNone: ['diabetes', 'prediabetes'], pregnant: false },
    tests: [
      { ...A1C_TEST(36) },
      { key: 'fasting-glucose', name: 'Fasting glucose', how: 'lab', catalog: ['glucose'], labTest: ['cmp'], labcorp: ['fasting-glucose-test'], intervalMonths: 36, doneBy: ['glu'] },
    ],
    feeds: ['a1c', 'glu'],
    unlocks: ['prevent-10y'],
    sources: [usp('screening-for-prediabetes-and-type-2-diabetes', 'Prediabetes and Type 2 Diabetes: Screening (adults 35-70 with overweight or obesity)', 2021, 'B')],
    review: true,
    reviewNote: 'USPSTF says every 3 years "may be reasonable". USPSTF and ADA suggest a lower BMI cutoff (23) for Asian American adults; the app has no ancestry field yet.',
    why: {
      en: 'At your age and weight, a simple blood test can find high blood sugar early, before it causes harm.',
      es: 'A su edad y con su peso, un análisis de sangre sencillo puede detectar el azúcar alta a tiempo, antes de que cause daño.',
      ht: 'Nan laj ou ak pwa ou, yon ti tès san ka jwenn sik ki wo bonè, anvan li fè ou mal.',
    },
  },
  {
    id: 'lipids-statin-risk',
    kind: 'screening',
    priority: 3,
    title: 'Cholesterol check for heart risk',
    who: { minAge: 40, maxAge: 75, conditionsNone: ['ascvd'], pregnant: false },
    tests: [{ ...LIPID_TEST, intervalMonths: 60 }],
    feeds: ['chol', 'ldl', 'hdl', 'tg'],
    unlocks: ['prevent-10y'],
    sources: [usp('statin-use-in-adults-preventive-medication', 'Statin Use for the Primary Prevention of CVD in Adults (ages 40-75)', 2022, 'B'), LIPID26],
    review: true,
    reviewNote: 'USPSTF sets no repeat interval for lipids; 5 years is the common practice (2018 AHA/ACC said every 4-6 years). Confirm.',
    why: {
      en: 'Cholesterol numbers help show your chance of a heart attack or stroke, and whether a medicine could help.',
      es: 'Los números del colesterol ayudan a ver su riesgo de un ataque al corazón o derrame, y si una medicina le podría ayudar.',
      ht: 'Chif kolestewòl yo ede montre chans ou genyen pou yon atak kè oswa yon estwòk, epi si yon medikaman ta ka ede ou.',
    },
  },
  {
    id: 'bp-screen-40',
    kind: 'screening',
    priority: 3,
    title: 'Blood pressure check',
    who: { minAge: 40, conditionsNone: ['hypertension'] },
    tests: [
      { key: 'bp', name: 'Blood pressure reading (clinic, pharmacy or home cuff)', how: 'home', cost: 'pharmacy-free', intervalMonths: 12, doneBy: ['sbp'] },
    ],
    feeds: ['sbp', 'dbp'],
    unlocks: ['prevent-10y'],
    sources: [usp('hypertension-in-adults-screening', 'Hypertension in Adults: Screening (yearly from age 40 or with risk)', 2021, 'A')],
    why: {
      en: 'High blood pressure has no signs. A yearly reading is the only way to know.',
      es: 'La presión alta no da señales. Medirla cada año es la única forma de saber.',
      ht: 'Tansyon wo pa bay siy. Pran tansyon ou chak ane se sèl fason pou konnen.',
    },
  },
  {
    id: 'bp-screen-18',
    kind: 'screening',
    priority: 4,
    title: 'Blood pressure check',
    who: { minAge: 18, maxAge: 39, conditionsNone: ['hypertension'] },
    tests: [{ key: 'bp', name: 'Blood pressure reading (clinic, pharmacy or home cuff)', how: 'home', cost: 'pharmacy-free', intervalMonths: 36, doneBy: ['sbp'] }],
    feeds: ['sbp', 'dbp'],
    unlocks: ['prevent-10y'],
    sources: [usp('hypertension-in-adults-screening', 'Hypertension in Adults: Screening (every 3-5 years at 18-39 without risk)', 2021, 'A')],
    reviewNote: 'USPSTF: every 3-5 years at 18-39 with normal BP and no risk factors; yearly with risk factors (overweight, Black adults, high-normal BP). The rule uses 3 years.',
    why: {
      en: 'High blood pressure has no signs. A quick reading every few years catches it early.',
      es: 'La presión alta no da señales. Medirla cada pocos años ayuda a encontrarla a tiempo.',
      ht: 'Tansyon wo pa bay siy. Pran tansyon ou chak kèk ane ede jwenn li bonè.',
    },
  },
  {
    id: 'colorectal-45',
    kind: 'screening',
    priority: 2,
    title: 'Colon cancer screening',
    who: { minAge: 45, maxAge: 49 },
    tests: [
      { key: 'fit', name: 'FIT stool test at home (yearly)', how: 'home', catalog: ['st-fit'], labTest: ['fit'], homeTest: ['fit'], intervalMonths: 12 },
      { key: 'stool-dna', name: 'Stool DNA-FIT test (every 1-3 years)', how: 'home', cost: 'ask-doctor', catalog: ['st-stool-dna-test'], intervalMonths: 36 },
      { key: 'colonoscopy', name: 'Colonoscopy (every 10 years)', how: 'visit', cost: 'clinic', intervalMonths: 120 },
    ],
    feeds: ['colorectal_screen'],
    unlocks: [],
    sources: [usp('colorectal-cancer-screening', 'Colorectal Cancer: Screening (adults 45-49)', 2021, 'B')],
    why: {
      en: 'Colon cancer is easier to treat, or even prevent, when found early. A home stool test is a low-cost way to start.',
      es: 'El cáncer de colon es más fácil de tratar, o hasta prevenir, si se encuentra a tiempo. Una prueba de heces en casa es una forma barata de empezar.',
      ht: 'Kansè kolon pi fasil pou trete, oswa menm anpeche, lè yo jwenn li bonè. Yon tès poupou lakay se yon fason ki pa koute chè pou kòmanse.',
    },
  },
  {
    id: 'colorectal-50',
    kind: 'screening',
    priority: 2,
    title: 'Colon cancer screening',
    who: { minAge: 50, maxAge: 75 },
    tests: [
      { key: 'fit', name: 'FIT stool test at home (yearly)', how: 'home', catalog: ['st-fit'], labTest: ['fit'], homeTest: ['fit'], intervalMonths: 12 },
      { key: 'stool-dna', name: 'Stool DNA-FIT test (every 1-3 years)', how: 'home', cost: 'ask-doctor', catalog: ['st-stool-dna-test'], intervalMonths: 36 },
      { key: 'colonoscopy', name: 'Colonoscopy (every 10 years)', how: 'visit', cost: 'clinic', intervalMonths: 120 },
    ],
    feeds: ['colorectal_screen'],
    unlocks: [],
    sources: [usp('colorectal-cancer-screening', 'Colorectal Cancer: Screening (adults 50-75)', 2021, 'A')],
    why: {
      en: 'Colon cancer is easier to treat, or even prevent, when found early. A home stool test is a low-cost way to stay on track.',
      es: 'El cáncer de colon es más fácil de tratar, o hasta prevenir, si se encuentra a tiempo. Una prueba de heces en casa es una forma barata de seguir al día.',
      ht: 'Kansè kolon pi fasil pou trete, oswa menm anpeche, lè yo jwenn li bonè. Yon tès poupou lakay se yon fason ki pa koute chè pou rete ajou.',
    },
  },
  {
    id: 'colorectal-family',
    kind: 'screening',
    priority: 2,
    title: 'Earlier colon cancer screening (family history)',
    who: { minAge: 40, maxAge: 44, familyAny: ['colon'] },
    tests: [{ key: 'colonoscopy', name: 'Colonoscopy (every 5 years)', how: 'visit', cost: 'clinic', intervalMonths: 60 }],
    feeds: ['colorectal_screen'],
    unlocks: [],
    sources: [{ org: 'US Multi-Society Task Force on Colorectal Cancer', title: 'Colorectal cancer screening: recommendations for physicians and patients (Rex DK et al., Gastroenterology 2017)', year: 2017, grade: 'Expert', url: 'https://doi.org/10.1053/j.gastro.2017.05.013' }],
    review: true,
    reviewNote: 'USPSTF does not cover family history. USMSTF: a first-degree relative diagnosed before 60 (or 2+ relatives) → colonoscopy from 40, or 10 years before the youngest diagnosis, every 5 years. The app does not ask the relative\'s age at diagnosis yet.',
    why: {
      en: 'A parent, brother or sister with colon cancer can mean starting screening sooner. Ask a doctor when to start.',
      es: 'Si su padre, madre, hermano o hermana tuvo cáncer de colon, puede que deba empezar antes. Pregunte a un médico cuándo empezar.',
      ht: 'Si papa ou, manman ou, frè ou oswa sè ou te gen kansè kolon, ou ka bezwen kòmanse pi bonè. Mande yon doktè ki lè pou kòmanse.',
    },
  },
  {
    id: 'cervical-21',
    kind: 'screening',
    priority: 2,
    title: 'Cervical cancer screening (Pap test)',
    who: { minAge: 21, maxAge: 29, sex: 'female', conditionsNone: ['hysterectomy'] },
    tests: [{ key: 'pap', name: 'Pap test (every 3 years)', how: 'visit', catalog: ['sw-pap-test'], cost: 'nbccedp', intervalMonths: 36 }],
    feeds: ['cervical_screen'],
    unlocks: [],
    sources: [usp('cervical-cancer-screening', 'Cervical Cancer: Screening (21-29: cytology every 3 years)', 2018, 'A')],
    reviewNote: 'A 2024 USPSTF draft adds HPV self-collection; the final listed on the A and B page is still 2018. Re-check when the update is final.',
    why: {
      en: 'A Pap test finds changes in the cervix early, years before they could turn into cancer.',
      es: 'La prueba de Papanicolaou encuentra cambios en el cuello del útero a tiempo, años antes de que se vuelvan cáncer.',
      ht: 'Tès Pap la jwenn chanjman nan kòl matris la bonè, plizyè ane anvan yo ta ka tounen kansè.',
    },
  },
  {
    id: 'cervical-30',
    kind: 'screening',
    priority: 2,
    title: 'Cervical cancer screening (HPV or Pap test)',
    who: { minAge: 30, maxAge: 65, sex: 'female', conditionsNone: ['hysterectomy'] },
    tests: [
      { key: 'hpv', name: 'HPV test (every 5 years)', how: 'visit', catalog: ['sw-hpv-test'], cost: 'nbccedp', labcorp: ['hpv-cervical-cancer-screening-test'], intervalMonths: 60 },
      { key: 'pap', name: 'Pap test (every 3 years)', how: 'visit', catalog: ['sw-pap-test'], cost: 'nbccedp', intervalMonths: 36 },
    ],
    feeds: ['cervical_screen'],
    unlocks: [],
    sources: [usp('cervical-cancer-screening', 'Cervical Cancer: Screening (30-65: cytology every 3 years, hrHPV or cotest every 5 years)', 2018, 'A')],
    reviewNote: 'Re-check when the 2024 draft (HPV self-collection) becomes final.',
    why: {
      en: 'An HPV or Pap test finds changes in the cervix early, years before they could turn into cancer.',
      es: 'La prueba del VPH o de Papanicolaou encuentra cambios en el cuello del útero a tiempo, años antes de que se vuelvan cáncer.',
      ht: 'Tès HPV oswa tès Pap la jwenn chanjman nan kòl matris la bonè, plizyè ane anvan yo ta ka tounen kansè.',
    },
  },
  {
    id: 'breast-40',
    kind: 'screening',
    priority: 2,
    title: 'Mammogram',
    who: { minAge: 40, maxAge: 74, sex: 'female' },
    tests: [{ key: 'mammogram', name: 'Screening mammogram (every 2 years)', how: 'imaging', cost: 'nbccedp', intervalMonths: 24 }],
    feeds: ['mammogram'],
    unlocks: [],
    sources: [usp('breast-cancer-screening', 'Breast Cancer: Screening (women 40-74, every 2 years)', 2024, 'B')],
    why: {
      en: 'A mammogram can find breast cancer when it is small and easier to treat.',
      es: 'Una mamografía puede encontrar el cáncer de seno cuando es pequeño y más fácil de tratar.',
      ht: 'Yon mamografi ka jwenn kansè tete lè li toujou piti epi pi fasil pou trete.',
    },
  },
  {
    id: 'lung-ldct',
    kind: 'screening',
    priority: 2,
    title: 'Lung cancer screening (low-dose CT)',
    who: { minAge: 50, maxAge: 80, smoker: 'lung', pregnant: false },
    tests: [{ key: 'ldct', name: 'Low-dose CT scan of the chest (yearly)', how: 'imaging', cost: 'clinic', intervalMonths: 12 }],
    feeds: ['lung_ldct'],
    unlocks: [],
    sources: [usp('lung-cancer-screening', 'Lung Cancer: Screening (50-80, 20 pack-years, smoke now or quit within 15 years)', 2021, 'B')],
    why: {
      en: 'Years of smoking raise the chance of lung cancer. A yearly low-dose scan can find it early, when it is easier to treat.',
      es: 'Fumar por años aumenta el riesgo de cáncer de pulmón. Un escáner de baja dosis cada año puede encontrarlo a tiempo.',
      ht: 'Plizyè ane ap fimen ogmante chans pou kansè poumon. Yon ti eskanè chak ane ka jwenn li bonè, lè li pi fasil pou trete.',
    },
  },
  {
    id: 'osteoporosis-65',
    kind: 'screening',
    priority: 3,
    title: 'Bone density scan',
    who: { minAge: 65, sex: 'female', pregnant: false },
    tests: [{ key: 'dxa', name: 'Bone density scan (DXA)', how: 'imaging', cost: 'medicare', intervalMonths: 24 }],
    feeds: ['bmd_tscore'],
    unlocks: [],
    sources: [usp('osteoporosis-screening', 'Osteoporosis to Prevent Fractures: Screening (women 65 and older)', 2025, 'B')],
    review: true,
    reviewNote: 'USPSTF sets no repeat interval. 2 years (the Medicare limit) is a placeholder; after a normal scan many clinicians wait longer.',
    why: {
      en: 'After 65, bones can get thin without any signs. A quick scan shows your bone strength so you can prevent a break.',
      es: 'Después de los 65, los huesos pueden debilitarse sin dar señales. Un escaneo rápido muestra la fuerza de sus huesos para prevenir fracturas.',
      ht: 'Apre 65 an, zo yo ka vin fèb san okenn siy. Yon ti eskanè montre fòs zo ou pou ou ka anpeche yon kase.',
    },
  },
  {
    id: 'osteoporosis-postmeno',
    kind: 'screening',
    priority: 3,
    title: 'Bone density scan (higher fracture risk)',
    who: { maxAge: 64, sex: 'female', postmenopausal: true, riskAny: ['fracture-risk'], pregnant: false },
    tests: [{ key: 'dxa', name: 'Bone density scan (DXA)', how: 'imaging', cost: 'medicare', intervalMonths: 24 }],
    feeds: ['bmd_tscore'],
    unlocks: [],
    sources: [usp('osteoporosis-screening', 'Osteoporosis to Prevent Fractures: Screening (postmenopausal women under 65 at increased risk)', 2025, 'B')],
    review: true,
    reviewNote: 'Risk is judged with a tool such as FRAX; the app only has a yes/no "fracture-risk" answer. Interval not set by USPSTF.',
    why: {
      en: 'After menopause, some women lose bone faster. A scan shows your bone strength so you can prevent a break.',
      es: 'Después de la menopausia, algunas mujeres pierden hueso más rápido. Un escaneo muestra la fuerza de sus huesos.',
      ht: 'Apre menopoz, gen fanm ki pèdi zo pi vit. Yon eskanè montre fòs zo ou.',
    },
  },
  {
    id: 'aaa-men',
    kind: 'screening',
    priority: 2,
    title: 'Belly aorta ultrasound (once)',
    who: { minAge: 65, maxAge: 75, sex: 'male', smoker: 'ever' },
    tests: [{ key: 'aaa-us', name: 'Abdominal aorta ultrasound (one time)', how: 'imaging', cost: 'medicare', once: true }],
    feeds: ['aaa_us'],
    unlocks: [],
    sources: [usp('abdominal-aortic-aneurysm-screening', 'Abdominal Aortic Aneurysm: Screening (men 65-75 who ever smoked, once)', 2019, 'B')],
    why: {
      en: 'Men who ever smoked can get a weak spot in the main blood vessel of the belly. One painless ultrasound checks for it.',
      es: 'Los hombres que han fumado pueden tener un punto débil en la arteria principal del abdomen. Un ultrasonido sin dolor lo revisa.',
      ht: 'Gason ki te fimen ka gen yon pwen fèb nan gwo venn vant lan. Yon sèl ekografi san doulè ka tcheke sa.',
    },
  },
  {
    id: 'hep-c-once',
    kind: 'screening',
    priority: 3,
    title: 'Hepatitis C test (once)',
    who: { minAge: 18, maxAge: 79, conditionsNone: ['hepatitis-c'] },
    tests: [{ key: 'hcv', name: 'Hepatitis C antibody test (one time)', how: 'lab', catalog: ['hepatitis-c-antibody'], labcorp: ['hepatitis-c-test'], gap: 'No Jason Health / Quest hepatitis C test in lab-tests.ts yet: Labcorp OnDemand.', once: true, doneBy: ['hepatitis-c-antibody'] }],
    feeds: ['hepatitis-c-antibody'],
    unlocks: [],
    sources: [usp('hepatitis-c-screening', 'Hepatitis C Virus Infection in Adolescents and Adults: Screening (18-79, once)', 2020, 'B')],
    sensitive: true,
    reviewNote: 'Repeat testing is advised for people with ongoing risk (e.g. injection drug use); the app does not ask that yet.',
    why: {
      en: 'Many people with hepatitis C feel fine. One blood test in your life can find it, and today it can be cured.',
      es: 'Muchas personas con hepatitis C se sienten bien. Una sola prueba de sangre puede encontrarla, y hoy se puede curar.',
      ht: 'Anpil moun ki gen epatit C santi yo byen. Yon sèl tès san nan lavi ou ka jwenn li, e jodi a li ka geri.',
    },
  },
  {
    id: 'hep-b-risk',
    kind: 'screening',
    priority: 3,
    title: 'Hepatitis B test',
    who: { minAge: 18, riskAny: ['hbv-risk'], conditionsNone: ['hepatitis-b'] },
    tests: [{ key: 'hbv', name: 'Hepatitis B surface antigen test', how: 'lab', catalog: ['hepatitis-b-surface-antigen', 'hepatitis-b-surface-antibody'], labcorp: ['hepatitis-b-immunity-test'], once: true, doneBy: ['hepatitis-b-surface-antigen'] }],
    feeds: ['hepatitis-b-surface-antigen'],
    unlocks: [],
    sources: [usp('hepatitis-b-virus-infection-screening', 'Hepatitis B Virus Infection in Adolescents and Adults: Screening (at increased risk)', 2020, 'B')],
    sensitive: true,
    review: true,
    reviewNote: 'USPSTF: periodic re-testing for people with ongoing risk; interval not set. Note CDC 2023 advises testing all adults once (not used here; confirm which to follow).',
    why: {
      en: 'Hepatitis B can harm the liver without signs. A blood test tells you if you have it or need the vaccine.',
      es: 'La hepatitis B puede dañar el hígado sin dar señales. Un análisis de sangre le dice si la tiene o si necesita la vacuna.',
      ht: 'Epatit B ka fè fwa a mal san siy. Yon tès san di ou si ou genyen li oswa si ou bezwen vaksen an.',
    },
  },
  {
    id: 'hiv-once',
    kind: 'screening',
    priority: 3,
    title: 'HIV test (at least once)',
    who: { minAge: 18, maxAge: 65, conditionsNone: ['hiv'] },
    tests: [{ key: 'hiv', name: 'HIV-1/2 antigen and antibody test', how: 'lab', catalog: ['hiv-1-2-antigen-antibody'], labTest: ['sti'], labcorp: ['hiv-test'], homeTest: ['hiv'], cost: 'free-hiv', once: true, doneBy: ['hiv-1-2-antigen-antibody'] }],
    feeds: ['hiv-1-2-antigen-antibody'],
    unlocks: [],
    sources: [usp('human-immunodeficiency-virus-hiv-infection-screening', 'HIV Infection: Screening (adolescents and adults 15-65)', 2019, 'A')],
    sensitive: true,
    reviewNote: 'USPSTF starts at 15; the app gives no adult screenings under 18. Repeat testing for people at risk is in hiv-risk-yearly.',
    why: {
      en: 'Everyone should have an HIV test at least once. It is private, and treatment today keeps people healthy.',
      es: 'Todos deberían hacerse la prueba del VIH al menos una vez. Es privada, y el tratamiento de hoy mantiene sana a la gente.',
      ht: 'Tout moun ta dwe fè tès VIH omwen yon fwa. Li prive, e tretman jodi a kenbe moun an sante.',
    },
  },
  {
    id: 'hiv-risk-yearly',
    kind: 'screening',
    priority: 3,
    title: 'HIV test (with ongoing risk)',
    who: { minAge: 18, riskAny: ['hiv-risk'], conditionsNone: ['hiv'] },
    tests: [{ key: 'hiv', name: 'HIV-1/2 antigen and antibody test', how: 'lab', catalog: ['hiv-1-2-antigen-antibody'], labTest: ['sti'], labcorp: ['hiv-test'], homeTest: ['hiv'], intervalMonths: 12, doneBy: ['hiv-1-2-antigen-antibody'] }],
    feeds: ['hiv-1-2-antigen-antibody'],
    unlocks: [],
    sources: [usp('human-immunodeficiency-virus-hiv-infection-screening', 'HIV Infection: Screening (repeat for people at increased risk)', 2019, 'A')],
    sensitive: true,
    review: true,
    reviewNote: 'USPSTF leaves the repeat interval to judgment (yearly is common; every 3-6 months for some). Yearly used here.',
    why: {
      en: 'With ongoing risk, a regular HIV test keeps you sure. It is private.',
      es: 'Si hay riesgo, hacerse la prueba del VIH con regularidad le da tranquilidad. Es privada.',
      ht: 'Si gen risk, fè tès VIH regilyèman ba ou kè poze. Li prive.',
    },
  },
  {
    id: 'syphilis-risk',
    kind: 'screening',
    priority: 3,
    title: 'Syphilis test',
    who: { minAge: 18, riskAny: ['sti-risk'] },
    tests: [{ key: 'syphilis', name: 'Syphilis blood test', how: 'lab', catalog: ['syphilis'], labTest: ['sti'], labcorp: ['syphilis-rpr-test'], intervalMonths: 12, doneBy: ['syphilis'] }],
    feeds: ['syphilis'],
    unlocks: [],
    sources: [usp('syphilis-infection-nonpregnant-adults-adolescents-screening', 'Syphilis Infection in Nonpregnant Adolescents and Adults: Screening (at increased risk)', 2022, 'A')],
    sensitive: true,
    review: true,
    reviewNote: 'Interval not set by USPSTF (yearly; every 3 months for some). Yearly used.',
    why: {
      en: 'Syphilis often has no signs at first, and it is easy to cure when found. The test is private.',
      es: 'La sífilis muchas veces no da señales al principio, y es fácil de curar si se encuentra. La prueba es privada.',
      ht: 'Sifilis souvan pa bay siy okòmansman, e li fasil pou geri lè yo jwenn li. Tès la prive.',
    },
  },
  {
    id: 'chlamydia-gonorrhea',
    kind: 'screening',
    priority: 3,
    title: 'Chlamydia and gonorrhea test',
    who: { minAge: 18, maxAge: 24, sex: 'female', riskAny: ['sexually-active'] },
    tests: [{ key: 'ct-ng', name: 'Chlamydia and gonorrhea urine test (yearly)', how: 'lab', catalog: ['u-chlamydia-gonorrhea'], labTest: ['sti'], labcorp: ['sti-test-chlamydia-gonorrhea-trichomoniasis'], intervalMonths: 12, doneBy: ['u-chlamydia-gonorrhea'] }],
    feeds: ['u-chlamydia-gonorrhea'],
    unlocks: [],
    sources: [usp('chlamydia-and-gonorrhea-screening', 'Chlamydia and Gonorrhea: Screening (sexually active women 24 or younger, or older at increased risk)', 2021, 'B')],
    sensitive: true,
    reviewNote: 'Women 25+ at increased risk also qualify (sti-risk); add if the clinician agrees.',
    why: {
      en: 'These common infections often have no signs but can make it hard to get pregnant later. A urine test is private and easy.',
      es: 'Estas infecciones comunes muchas veces no dan señales, pero pueden dificultar un embarazo más adelante. La prueba de orina es privada y fácil.',
      ht: 'Enfeksyon sa yo souvan pa bay siy, men yo ka fè li difisil pou vin ansent pita. Tès pipi a prive e fasil.',
    },
  },
  {
    id: 'latent-tb-risk',
    kind: 'screening',
    priority: 4,
    title: 'TB blood test',
    who: { minAge: 18, riskAny: ['tb-risk'] },
    tests: [{ key: 'tb', name: 'TB blood test (IGRA)', how: 'lab', labcorp: ['tuberculosis-test'], cost: 'health-dept', once: true, doneBy: ['tb-igra'] }],
    feeds: ['tb-igra'],
    unlocks: [],
    sources: [usp('latent-tuberculosis-infection-screening', 'Latent Tuberculosis Infection in Adults: Screening (at increased risk)', 2023, 'B')],
    review: true,
    reviewNote: 'Repeat interval depends on ongoing exposure; set to once.',
    why: {
      en: 'TB can sleep in the body for years. If you were born or lived where TB is common, a blood test can find it so it can be treated.',
      es: 'La tuberculosis puede estar dormida en el cuerpo por años. Si nació o vivió donde es común, una prueba de sangre puede encontrarla.',
      ht: 'TB ka dòmi nan kò a pandan plizyè ane. Si ou te fèt oswa viv kote TB komen, yon tès san ka jwenn li.',
    },
  },

  /* =================== pregnancy (USPSTF A, sensitive) =================== */
  {
    id: 'pregnancy-infections',
    kind: 'screening',
    priority: 1,
    title: 'Pregnancy blood tests: HIV, hepatitis B, syphilis',
    who: { pregnant: true, sex: 'female', minAge: 18 },
    tests: [{ key: 'prenatal-infections', name: 'HIV, hepatitis B and syphilis tests (early in each pregnancy)', how: 'lab', catalog: ['hiv-1-2-antigen-antibody', 'hepatitis-b-surface-antigen', 'syphilis'], labcorp: ['custom-prenatal-test'], intervalMonths: 9, doneBy: ['hiv-1-2-antigen-antibody', 'hepatitis-b-surface-antigen', 'syphilis'] }],
    feeds: ['hiv-1-2-antigen-antibody', 'hepatitis-b-surface-antigen', 'syphilis'],
    unlocks: [],
    sources: [
      usp('human-immunodeficiency-virus-hiv-infection-screening', 'HIV Infection: Screening (all pregnant persons)', 2019, 'A'),
      usp('hepatitis-b-virus-infection-in-pregnant-women-screening', 'Hepatitis B in Pregnant Women: Screening', 2019, 'A'),
      usp('syphilis-infection-in-pregnancy-screening', 'Syphilis Infection During Pregnancy: Screening', 2025, 'A'),
    ],
    sensitive: true,
    review: true,
    reviewNote: 'Should be tied to each pregnancy (first visit), not a 9-month clock. Syphilis in pregnancy: USPSTF May 2025 (A).',
    why: {
      en: 'These tests early in pregnancy protect you and the baby. Treatment works best when started early.',
      es: 'Estas pruebas al principio del embarazo los protegen a usted y al bebé. El tratamiento funciona mejor si empieza temprano.',
      ht: 'Tès sa yo bonè nan gwosès la pwoteje ou ak tibebe a. Tretman mache pi byen lè li kòmanse bonè.',
    },
  },

  /* =================== heart risk inputs (PREVENT, Lp(a), CAC) =================== */
  {
    id: 'prevent-inputs',
    kind: 'risk-input',
    priority: 3,
    title: 'Heart risk numbers (kidney and sugar)',
    who: { minAge: 40, maxAge: 79, conditionsNone: ['ascvd'], pregnant: false },
    orWho: [{ minAge: 30, maxAge: 79, conditionsAny: ['diabetes'], conditionsNone: ['ascvd'], pregnant: false }],
    tests: [
      { key: 'prevent-labs', name: 'Metabolic panel (eGFR) and A1c, plus urine albumin if you can', how: 'lab', catalog: ['egfr', 'creatinine', 'hemoglobin-a1c', 'u-urine-albumin-creatinine-ratio'], labTest: ['cmp', 'a1c'], labcorp: ['comprehensive-metabolic-panel', 'diabetes-risk-hbA1c-test', 'albumin-creatinine-ratio-acr-test'], gap: 'Urine albumin (UACR) has no Jason Health / Quest test in lab-tests.ts: Labcorp OnDemand sells it (albumin-creatinine-ratio-acr-test), or ask the doctor to add it.', intervalMonths: 60, doneBy: ['egfr', 'a1c'] },
    ],
    feeds: ['egfr', 'creatinine', 'a1c', 'u-urine-albumin-creatinine-ratio'],
    unlocks: ['prevent-10y', 'kfre'],
    sources: [LIPID26, { org: 'AHA', title: 'PREVENT equations (Khan SS et al., Circulation 2024)', year: 2024, url: 'https://doi.org/10.1161/CIRCULATIONAHA.123.067626' }],
    review: true,
    reviewNote: 'Not a screening recommendation by itself: these are the PREVENT inputs (kidney function is required; A1c and UACR improve it). The 2026 guideline uses PREVENT from age 30; the rule starts at 40 like the USPSTF statin statement. Interval (5 years, like lipids) to confirm.',
    why: {
      en: 'Your kidney and sugar numbers, with cholesterol and blood pressure, let us estimate your heart risk the way doctors do.',
      es: 'Sus números de riñón y de azúcar, junto con el colesterol y la presión, nos dejan calcular su riesgo del corazón como lo hacen los médicos.',
      ht: 'Chif ren ou ak chif sik ou, ansanm ak kolestewòl ak tansyon, pèmèt nou kalkile risk kè ou jan doktè yo fè li.',
    },
  },
  {
    id: 'weight-height',
    kind: 'risk-input',
    priority: 4,
    title: 'Weight and height',
    who: { minAge: 18 },
    tests: [{ key: 'bmi', name: 'Weight and height (at home)', how: 'home', cost: 'free', intervalMonths: 12, doneBy: ['bmi'] }],
    feeds: ['bmi'],
    unlocks: ['prevent-10y'],
    sources: [{ org: 'AHA', title: 'PREVENT equations need BMI (Khan SS et al., Circulation 2024)', year: 2024, url: 'https://doi.org/10.1161/CIRCULATIONAHA.123.067626' }],
    why: {
      en: 'Your weight and height take a minute to add and make your heart risk and sugar checks more accurate.',
      es: 'Su peso y estatura se agregan en un minuto y hacen más exactos los cálculos del corazón y del azúcar.',
      ht: 'Pwa ou ak wotè ou pran yon minit pou mete, epi yo fè kalkil kè ak sik yo pi egzak.',
    },
  },
  {
    id: 'lpa-once',
    kind: 'risk-input',
    priority: 4,
    title: 'Lp(a) test (once in your life)',
    who: { minAge: 18, pregnant: false },
    tests: [{ key: 'lpa', name: 'Lipoprotein(a) blood test (one time)', how: 'lab', catalog: ['lipoprotein-a'], labcorp: ['lipoprotein-a-test'], gap: 'No Jason Health / Quest Lp(a) in lab-tests.ts yet: Labcorp OnDemand.', once: true, doneBy: ['lipoprotein-a'] }],
    feeds: ['lipoprotein-a'],
    unlocks: [],
    sources: [
      LIPID26,
      { org: 'NLA', title: 'A focused update to the 2019 NLA scientific statement on use of lipoprotein(a) in clinical practice (Koschinsky ML et al., J Clin Lipidol 2024)', year: 2024, grade: 'Expert', url: 'https://doi.org/10.1016/j.jacl.2024.03.001' },
    ],
    reviewNote: 'The 2026 ACC/AHA guideline says measure Lp(a) at least once in adulthood. Ranked low (4) so it rides along with another blood draw.',
    why: {
      en: 'Lp(a) is a cholesterol type you inherit. It does not change much, so one test in your life tells you if it adds to your heart risk.',
      es: 'La Lp(a) es un tipo de colesterol que se hereda. Casi no cambia, así que una sola prueba en la vida dice si aumenta su riesgo del corazón.',
      ht: 'Lp(a) se yon kalite kolestewòl ou eritye. Li pa chanje anpil, kidonk yon sèl tès nan lavi ou di si li ogmante risk kè ou.',
    },
  },
  {
    id: 'cac-borderline',
    kind: 'risk-input',
    priority: 3,
    title: 'Coronary calcium score (ask a doctor)',
    who: { minAge: 40, maxAge: 79, minAgeBySex: { female: 45 }, conditionsNone: ['ascvd'], pregnant: false, factRange: { fact: 'prevent-10y', min: 3, maxBelow: 10 } },
    tests: [{ key: 'cac', name: 'Coronary artery calcium (CAC) CT scan', how: 'imaging', cost: 'cac-cash', once: true, doneBy: ['cac_score'] }],
    feeds: ['cac_score'],
    unlocks: ['cac-risk'],
    sources: [LIPID26],
    review: true,
    reviewNote: '2026 ACC/AHA: CAC for men over 40 and women over 45 with borderline (3-<5%) or intermediate (5-<10%) 10-year PREVENT-ASCVD risk. Repeat timing after CAC 0 (often 5-10 years) is not set here.',
    why: {
      en: 'Your heart risk sits in the middle. A calcium scan of the heart can show if a cholesterol medicine would help you. Ask a doctor.',
      es: 'Su riesgo del corazón está en el medio. Un escaneo de calcio del corazón puede mostrar si una medicina para el colesterol le ayudaría. Pregunte a un médico.',
      ht: 'Risk kè ou nan mitan. Yon eskanè kalsyòm kè a ka montre si yon medikaman kolestewòl ta ede ou. Mande yon doktè.',
    },
  },

  /* =================== conditions: diabetes (ADA 2026) =================== */
  {
    id: 'dm-a1c',
    kind: 'monitoring-condition',
    priority: 2,
    title: 'A1c check (diabetes)',
    who: { conditionsAny: ['diabetes'] },
    tests: [A1C_TEST()],
    intervalBy: { fact: 'a1c', atOrAbove: 7, months: 3, elseMonths: 6 },
    feeds: ['a1c'],
    unlocks: ['prevent-10y'],
    sources: [ADA6],
    reviewNote: 'ADA: at least twice a year at goal, about every 3 months when not at goal or after a treatment change. Goal is set per person; 7% is used as the default goal.',
    why: {
      en: 'A1c shows your average sugar over 3 months. It tells you and your doctor if the plan is working.',
      es: 'La A1c muestra su azúcar promedio de 3 meses. Les dice a usted y a su médico si el plan está funcionando.',
      ht: 'A1c montre mwayèn sik ou pandan 3 mwa. Li di ou menm ak doktè ou si plan an ap mache.',
    },
  },
  {
    id: 'dm-kidney',
    kind: 'monitoring-condition',
    priority: 2,
    title: 'Kidney check (diabetes)',
    who: { conditionsAny: ['diabetes'] },
    tests: [KIDNEY_TEST(12)],
    feeds: ['egfr', 'creatinine', 'u-urine-albumin-creatinine-ratio'],
    unlocks: ['prevent-10y', 'kfre'],
    sources: [ADA11],
    why: {
      en: 'Diabetes can hurt the kidneys quietly. A yearly blood and urine test catches it early, when it can be slowed.',
      es: 'La diabetes puede dañar los riñones sin avisar. Una prueba de sangre y orina cada año lo detecta a tiempo.',
      ht: 'Dyabèt ka fè ren yo mal san bri. Yon tès san ak pipi chak ane jwenn li bonè.',
    },
  },
  {
    id: 'dm-lipids',
    kind: 'monitoring-condition',
    priority: 3,
    title: 'Cholesterol check (diabetes)',
    who: { conditionsAny: ['diabetes'] },
    tests: [{ ...LIPID_TEST, intervalMonths: 12 }],
    feeds: ['chol', 'ldl', 'hdl', 'tg'],
    unlocks: ['prevent-10y'],
    sources: [ADA10],
    review: true,
    reviewNote: 'ADA: lipid profile at diagnosis, at statin start, 4-12 weeks after, and yearly after that. Yearly for people with diabetes not on a statin to confirm.',
    why: {
      en: 'Diabetes raises heart risk, so cholesterol is checked every year.',
      es: 'La diabetes aumenta el riesgo del corazón, por eso el colesterol se revisa cada año.',
      ht: 'Dyabèt ogmante risk kè, se poutèt sa yo tcheke kolestewòl chak ane.',
    },
  },
  {
    id: 'dm-eye',
    kind: 'monitoring-condition',
    priority: 2,
    title: 'Eye exam (diabetes)',
    who: { conditionsAny: ['diabetes'] },
    tests: [{ key: 'eye', name: 'Dilated eye exam or retinal photo', how: 'visit', cost: 'clinic', intervalMonths: 12, doneBy: ['retina_exam'] }],
    feeds: ['retina_exam'],
    unlocks: [],
    sources: [ADA12],
    reviewNote: 'ADA: every 1-2 years may be considered after one or more normal yearly exams with glucose at goal. Yearly used.',
    why: {
      en: 'Diabetes can damage the back of the eye before you notice. A yearly eye exam protects your sight.',
      es: 'La diabetes puede dañar el fondo del ojo antes de que lo note. Un examen de la vista cada año protege su visión.',
      ht: 'Dyabèt ka abime dèyè je a anvan ou remake. Yon egzamen je chak ane pwoteje je ou.',
    },
  },
  {
    id: 'dm-foot',
    kind: 'monitoring-condition',
    priority: 3,
    title: 'Foot exam (diabetes)',
    who: { conditionsAny: ['diabetes'] },
    tests: [{ key: 'foot', name: 'Foot exam at a clinic visit (feeling and pulses)', how: 'visit', cost: 'clinic', intervalMonths: 12, doneBy: ['foot_exam'] }],
    feeds: ['foot_exam'],
    unlocks: [],
    sources: [ADA12],
    why: {
      en: 'Diabetes can numb the feet, so small sores go unnoticed. A yearly foot check helps prevent serious problems.',
      es: 'La diabetes puede dormir los pies y las heridas pequeñas pasan sin notarse. Un chequeo de pies cada año ayuda a prevenir problemas.',
      ht: 'Dyabèt ka fè pye yo pa santi, kidonk ti blese pase san ou pa wè. Yon tchèk pye chak ane ede anpeche gwo pwoblèm.',
    },
  },
  {
    id: 'dm-liver-fib4',
    kind: 'monitoring-condition',
    priority: 4,
    title: 'Liver check (diabetes or prediabetes)',
    who: { conditionsAny: ['diabetes', 'prediabetes'] },
    tests: [{ key: 'fib4-labs', name: 'Liver tests (AST, ALT) and platelet count', how: 'lab', catalog: ['ast', 'alt', 'platelets'], labTest: ['cmp', 'cbc'], labcorp: ['liver-health-test'], intervalMonths: 24, doneBy: ['ast', 'alt', 'platelets'] }],
    feeds: ['ast', 'alt', 'platelets'],
    unlocks: ['fib4'],
    sources: [ADA4],
    review: true,
    reviewNote: 'ADA screens adults with type 2 diabetes or prediabetes (especially with obesity or cardiometabolic risk) for liver fibrosis with FIB-4. Repeat interval (1-3 years) to confirm.',
    why: {
      en: 'Extra fat in the liver is common with high sugar. Two simple blood numbers show if the liver needs a closer look.',
      es: 'La grasa en el hígado es común con el azúcar alta. Dos números sencillos de la sangre muestran si el hígado necesita más revisión.',
      ht: 'Grès nan fwa a komen lè sik wo. De chif san senp montre si fwa a bezwen plis egzamen.',
    },
  },

  /* =================== conditions: kidney, blood pressure =================== */
  {
    id: 'ckd-monitor',
    kind: 'monitoring-condition',
    priority: 2,
    title: 'Kidney check (kidney disease)',
    who: { conditionsAny: ['ckd'] },
    tests: [KIDNEY_TEST(12), BMP_TEST(12)],
    feeds: ['egfr', 'creatinine', 'u-urine-albumin-creatinine-ratio', 'k'],
    unlocks: ['kfre', 'prevent-10y'],
    sources: [KDIGO],
    review: true,
    reviewNote: 'KDIGO: at least yearly; 2-4 times a year or more at lower eGFR or higher albuminuria. The app does not know the stage yet, so yearly is the floor.',
    why: {
      en: 'With kidney disease, a yearly blood and urine test shows if your kidneys are steady and if the plan is working.',
      es: 'Con enfermedad de los riñones, una prueba de sangre y orina cada año muestra si sus riñones están estables.',
      ht: 'Avèk maladi ren, yon tès san ak pipi chak ane montre si ren ou estab e si plan an ap mache.',
    },
  },
  {
    id: 'htn-labs',
    kind: 'monitoring-condition',
    priority: 3,
    title: 'Blood tests for high blood pressure',
    who: { conditionsAny: ['hypertension'] },
    tests: [BMP_TEST(12)],
    feeds: ['k', 'na', 'creatinine', 'egfr'],
    unlocks: ['prevent-10y'],
    sources: [HBP25],
    review: true,
    reviewNote: 'The 2025 BP guideline lists baseline labs (BMP, lipids, A1c, TSH, UACR, ECG) at diagnosis; a yearly BMP is common practice, not a numbered recommendation. Confirm.',
    why: {
      en: 'High blood pressure can strain the kidneys. A yearly blood test checks your kidneys and salts.',
      es: 'La presión alta puede afectar los riñones. Una prueba de sangre cada año revisa sus riñones y sales.',
      ht: 'Tansyon wo ka fatige ren yo. Yon tès san chak ane tcheke ren ou ak sèl yo.',
    },
  },
  {
    id: 'htn-uacr',
    kind: 'monitoring-condition',
    priority: 3,
    title: 'Urine albumin check (high blood pressure)',
    who: { conditionsAny: ['hypertension'], conditionsNone: ['diabetes', 'ckd'] },
    tests: [{ key: 'uacr', name: 'Urine albumin-creatinine ratio (UACR)', how: 'lab', catalog: ['u-urine-albumin-creatinine-ratio'], labcorp: ['albumin-creatinine-ratio-acr-test'], gap: 'Urine albumin (UACR) has no Jason Health / Quest test in lab-tests.ts: Labcorp OnDemand sells it (albumin-creatinine-ratio-acr-test), or ask the doctor to add it.', intervalMonths: 12, doneBy: ['u-urine-albumin-creatinine-ratio'] }],
    feeds: ['u-urine-albumin-creatinine-ratio'],
    unlocks: ['kfre', 'prevent-10y'],
    sources: [HBP25, KDIGO],
    review: true,
    reviewNote: 'UACR is a baseline test in the 2025 BP guideline and part of PREVENT; yearly repeat to confirm.',
    why: {
      en: 'A urine test shows early kidney strain from high blood pressure, long before blood tests change.',
      es: 'Una prueba de orina muestra si la presión alta empieza a afectar los riñones, mucho antes de que cambien los análisis de sangre.',
      ht: 'Yon tès pipi montre si tansyon wo kòmanse fatige ren yo, lontan anvan tès san yo chanje.',
    },
  },

  /* =================== medicine monitoring =================== */
  {
    id: 'acearb-start',
    kind: 'monitoring-medicine',
    priority: 1,
    title: 'Potassium and kidney check after starting a pressure medicine',
    who: { medsAny: ['ace-arb', 'thiazide', 'loop-diuretic'] },
    afterStart: { med: 'ace-arb', dueWeeksMin: 1, dueWeeksMax: 4 },
    tests: [BMP_TEST(0, 'bmp-start')],
    feeds: ['k', 'creatinine', 'egfr', 'na'],
    unlocks: [],
    sources: [HBP25, KDIGO, label('lisinopril')],
    review: true,
    reviewNote: 'Common practice: potassium and creatinine 1-2 weeks after starting or raising an ACE inhibitor or ARB (KDIGO: within 2-4 weeks). Only an ACE inhibitor or ARB start date triggers this check today; diuretic starts (also a potassium/sodium risk) are not modeled yet.',
    why: {
      en: 'This medicine can change potassium and kidney numbers. A blood test a few weeks after starting makes sure the dose is safe.',
      es: 'Esta medicina puede cambiar el potasio y los riñones. Una prueba de sangre unas semanas después de empezar asegura que la dosis es segura.',
      ht: 'Medikaman sa a ka chanje potasyòm ak chif ren yo. Yon tès san kèk semèn apre ou kòmanse asire dòz la an sekirite.',
    },
  },
  {
    id: 'acearb-yearly',
    kind: 'monitoring-medicine',
    priority: 2,
    title: 'Potassium and kidney check (pressure medicine)',
    who: { medsAny: ['ace-arb', 'thiazide', 'loop-diuretic'] },
    tests: [BMP_TEST(12)],
    feeds: ['k', 'na', 'creatinine', 'egfr'],
    unlocks: ['prevent-10y'],
    sources: [label('lisinopril'), label('hydrochlorothiazide'), KDIGO],
    review: true,
    reviewNote: 'Labels say "periodically"; yearly is the common floor. Confirm.',
    why: {
      en: 'Blood pressure medicines can change potassium, salt and kidney numbers. A yearly blood test keeps them safe.',
      es: 'Las medicinas de la presión pueden cambiar el potasio, la sal y los riñones. Una prueba de sangre cada año las mantiene seguras.',
      ht: 'Medikaman tansyon ka chanje potasyòm, sèl ak chif ren. Yon tès san chak ane kenbe yo an sekirite.',
    },
  },
  {
    id: 'mra-potassium',
    kind: 'monitoring-medicine',
    priority: 1,
    title: 'Potassium check (spironolactone)',
    who: { medsAny: ['mra'] },
    tests: [BMP_TEST(4, 'bmp-mra')],
    feeds: ['k', 'creatinine', 'egfr'],
    unlocks: [],
    sources: [label('spironolactone'), { org: 'AHA/ACC/HFSA', title: '2022 AHA/ACC/HFSA Guideline for the Management of Heart Failure (potassium and kidney monitoring on MRAs)', year: 2022, grade: 'Expert', url: 'https://doi.org/10.1161/CIR.0000000000001063' }],
    review: true,
    reviewNote: 'Label: potassium and kidney function before starting, within 1 week, then periodically. HF guideline: 1 week, 4 weeks, then about every 3 months at first. Every 4 months used once stable; with an ACE/ARB too the risk of high potassium is higher.',
    why: {
      en: 'Spironolactone can raise potassium, which can affect the heartbeat. Regular blood tests keep it safe.',
      es: 'La espironolactona puede subir el potasio, lo que puede afectar el ritmo del corazón. Las pruebas de sangre regulares la mantienen segura.',
      ht: 'Espironolaktòn ka fè potasyòm monte, sa ki ka afekte batman kè a. Tès san regilye kenbe li an sekirite.',
    },
  },
  {
    id: 'mra-start',
    kind: 'monitoring-medicine',
    priority: 1,
    title: 'Potassium check after starting spironolactone',
    who: { medsAny: ['mra'] },
    afterStart: { med: 'mra', dueWeeksMin: 1, dueWeeksMax: 2 },
    tests: [BMP_TEST(0, 'bmp-mra-start')],
    feeds: ['k', 'creatinine', 'egfr'],
    unlocks: [],
    sources: [label('spironolactone')],
    why: {
      en: 'A blood test about a week after starting makes sure potassium stays safe.',
      es: 'Una prueba de sangre como una semana después de empezar asegura que el potasio siga seguro.',
      ht: 'Yon tès san anviwon yon semèn apre ou kòmanse asire potasyòm nan rete an sekirite.',
    },
  },
  {
    id: 'metformin-b12',
    kind: 'monitoring-medicine',
    priority: 3,
    title: 'Vitamin B12 check (metformin)',
    who: { medsAny: ['metformin'] },
    tests: [{ key: 'b12', name: 'Vitamin B12 blood test', how: 'lab', catalog: ['vitamin-b12'], labTest: ['b12'], labcorp: ['vitamin-b12-test'], intervalMonths: 24, doneBy: ['b12'] }],
    feeds: ['b12'],
    unlocks: [],
    sources: [ADA9, label('metformin')],
    review: true,
    reviewNote: 'ADA: "periodic" B12 testing on long-term metformin, especially with neuropathy or anemia. Drug monographs summarize the label as B12 every 2-3 years and blood counts yearly. Confirm against the current label text.',
    why: {
      en: 'Taking metformin for a long time can lower vitamin B12, which can cause tiredness or numb feet. A blood test checks it.',
      es: 'Tomar metformina por mucho tiempo puede bajar la vitamina B12, lo que puede causar cansancio o pies dormidos. Una prueba de sangre lo revisa.',
      ht: 'Pran metfòmin pandan lontan ka fè vitamin B12 desann, sa ki ka bay fatig oswa pye ki pa santi. Yon tès san tcheke sa.',
    },
  },
  {
    id: 'metformin-kidney',
    kind: 'monitoring-medicine',
    priority: 2,
    title: 'Kidney check (metformin)',
    who: { medsAny: ['metformin'] },
    tests: [{ key: 'egfr', name: 'Kidney function (eGFR) blood test', how: 'lab', catalog: ['egfr', 'creatinine'], labTest: ['cmp'], labcorp: ['comprehensive-metabolic-panel', 'kidney-health-test'], intervalMonths: 12, doneBy: ['egfr'] }],
    feeds: ['egfr', 'creatinine'],
    unlocks: ['prevent-10y'],
    sources: [label('metformin')],
    why: {
      en: 'Metformin is cleared by the kidneys. A yearly kidney test makes sure the dose is still right.',
      es: 'La metformina sale del cuerpo por los riñones. Una prueba de riñón cada año asegura que la dosis siga bien.',
      ht: 'Se ren yo ki retire metfòmin nan kò a. Yon tès ren chak ane asire dòz la toujou bon.',
    },
  },
  {
    id: 'statin-start',
    kind: 'monitoring-medicine',
    priority: 2,
    title: 'Cholesterol check after starting a statin',
    who: { medsAny: ['statin'] },
    afterStart: { med: 'statin', dueWeeksMin: 4, dueWeeksMax: 12 },
    tests: [{ ...LIPID_TEST, key: 'lipid-statin-start', edu: 'lipid', intervalMonths: 0 }],
    feeds: ['chol', 'ldl', 'hdl', 'tg'],
    unlocks: ['prevent-10y'],
    sources: [LIPID18, ADA10],
    reviewNote: 'The 2018 guideline and ADA: lipids 4-12 weeks after starting or changing the dose. Check the 2026 guideline keeps this timing.',
    why: {
      en: 'A cholesterol test 1 to 3 months after starting shows how well the statin is working.',
      es: 'Una prueba de colesterol de 1 a 3 meses después de empezar muestra qué tan bien funciona la estatina.',
      ht: 'Yon tès kolestewòl 1 a 3 mwa apre ou kòmanse montre si estatin nan ap mache byen.',
    },
  },
  {
    id: 'statin-yearly',
    kind: 'monitoring-medicine',
    priority: 3,
    title: 'Cholesterol check (statin)',
    who: { medsAny: ['statin'] },
    tests: [{ ...LIPID_TEST, intervalMonths: 12 }],
    feeds: ['chol', 'ldl', 'hdl', 'tg'],
    unlocks: ['prevent-10y'],
    sources: [LIPID18, ADA10],
    review: true,
    reviewNote: '2018 guideline: every 3-12 months as needed after the first check. Yearly used.',
    why: {
      en: 'A yearly cholesterol test shows the statin is still doing its job.',
      es: 'Una prueba de colesterol cada año muestra que la estatina sigue funcionando.',
      ht: 'Yon tès kolestewòl chak ane montre estatin nan toujou ap fè travay li.',
    },
  },
  {
    id: 'levothyroxine-tsh',
    kind: 'monitoring-medicine',
    priority: 2,
    title: 'Thyroid check (TSH)',
    who: { medsAny: ['levothyroxine'] },
    tests: [{ key: 'tsh', name: 'TSH blood test', how: 'lab', catalog: ['tsh'], labTest: ['tsh'], labcorp: ['thyroid-stimulating-hormone-tsh-test'], intervalMonths: 12, doneBy: ['tsh'] }],
    feeds: ['tsh'],
    unlocks: [],
    sources: [{ org: 'ATA', title: 'Guidelines for the Treatment of Hypothyroidism (Jonklaas J et al., Thyroid 2014)', year: 2014, grade: 'Expert', url: 'https://doi.org/10.1089/thy.2014.0028' }, label('levothyroxine')],
    reviewNote: 'ATA: TSH 4-8 weeks after a dose change, then yearly once stable (every 6 months at first).',
    why: {
      en: 'A TSH test shows if your thyroid dose is still right. Doses often need small changes over time.',
      es: 'La prueba de TSH muestra si su dosis de tiroides sigue bien. Las dosis a veces necesitan pequeños cambios.',
      ht: 'Tès TSH montre si dòz tiwoyid ou toujou bon. Dòz yo souvan bezwen ti chanjman avèk tan.',
    },
  },
  {
    id: 'levothyroxine-change',
    kind: 'monitoring-medicine',
    priority: 2,
    title: 'Thyroid check after a dose change',
    who: { medsAny: ['levothyroxine'] },
    afterStart: { med: 'levothyroxine', dueWeeksMin: 6, dueWeeksMax: 8 },
    tests: [{ key: 'tsh-change', edu: 'tsh', name: 'TSH blood test', how: 'lab', catalog: ['tsh'], labTest: ['tsh'], labcorp: ['thyroid-stimulating-hormone-tsh-test'], intervalMonths: 0, doneBy: ['tsh'] }],
    feeds: ['tsh'],
    unlocks: [],
    sources: [{ org: 'ATA', title: 'Guidelines for the Treatment of Hypothyroidism (Jonklaas J et al., Thyroid 2014)', year: 2014, grade: 'Expert', url: 'https://doi.org/10.1089/thy.2014.0028' }],
    why: {
      en: 'After a new dose, a TSH test in about 6 to 8 weeks shows if it is the right amount.',
      es: 'Después de una dosis nueva, una prueba de TSH en unas 6 a 8 semanas muestra si es la cantidad correcta.',
      ht: 'Apre yon nouvo dòz, yon tès TSH nan anviwon 6 a 8 semèn montre si se bon kantite a.',
    },
  },
  {
    id: 'warfarin-inr',
    kind: 'monitoring-medicine',
    priority: 1,
    title: 'INR check (warfarin)',
    who: { medsAny: ['warfarin'] },
    tests: [{ key: 'inr', name: 'PT/INR blood test (clinic or home meter)', how: 'lab', catalog: ['inr', 'pt'], labcorp: ['prothrombin-time-inr-pt-inr-test'], gap: 'No Jason Health / Quest INR in lab-tests.ts; usually done at the anticoagulation clinic or with a home meter.', intervalMonths: 1, doneBy: ['inr'] }],
    feeds: ['inr'],
    unlocks: [],
    sources: [label('warfarin'), { org: 'ACCP (CHEST)', title: 'Evidence-based management of anticoagulant therapy, 9th ed. (Holbrook A et al., Chest 2012)', year: 2012, grade: 'Expert', url: 'https://doi.org/10.1378/chest.11-2295' }],
    review: true,
    reviewNote: 'Warfarin needs regular INR checks; monthly is the usual floor. CHEST 2012 allows up to every 12 weeks for very stable people. The person\'s own clinic schedule should override this.',
    why: {
      en: 'Warfarin needs regular INR blood tests so your blood is thin enough but not too thin.',
      es: 'La warfarina necesita pruebas de INR regulares para que la sangre esté lo bastante fluida, pero no demasiado.',
      ht: 'Warfarin bezwen tès INR regilye pou san ou pa twò epè ni twò klè.',
    },
  },
  {
    id: 'lithium-monitor',
    kind: 'monitoring-medicine',
    priority: 1,
    title: 'Lithium level, thyroid and kidney check',
    who: { medsAny: ['lithium'] },
    tests: [{ key: 'lithium-labs', name: 'Lithium level, TSH and kidney (eGFR) blood tests', how: 'lab', catalog: ['tsh', 'egfr', 'creatinine', 'calcium'], labTest: ['tsh', 'cmp'], gap: 'The lithium level itself is not sold direct-to-consumer here: the prescriber orders it.', intervalMonths: 6, doneBy: ['lithium-level', 'tsh', 'egfr'] }],
    feeds: ['lithium-level', 'tsh', 'egfr', 'creatinine'],
    unlocks: [],
    sources: [label('lithium'), { org: 'NICE', title: 'Bipolar disorder: assessment and management (CG185), lithium monitoring', year: 2023, grade: 'Expert', url: 'https://www.nice.org.uk/guidance/cg185' }],
    sensitive: true,
    review: true,
    reviewNote: 'NICE: lithium level every 3 months in the first year, then every 6 months; kidney and thyroid every 6 months. Lithium level has no lab-catalog id yet (needs one). Sensitive because it implies a mental health condition.',
    why: {
      en: 'Lithium works best in a narrow range. Regular blood tests check the level, your kidneys and your thyroid.',
      es: 'El litio funciona mejor en un rango pequeño. Las pruebas de sangre regulares revisan el nivel, los riñones y la tiroides.',
      ht: 'Lityòm mache pi byen nan yon ti limit. Tès san regilye tcheke nivo a, ren ou ak tiwoyid ou.',
    },
  },
  {
    id: 'amiodarone-monitor',
    kind: 'monitoring-medicine',
    priority: 2,
    title: 'Thyroid and liver check (amiodarone)',
    who: { medsAny: ['amiodarone'] },
    tests: [{ key: 'amio-labs', name: 'TSH and liver tests (ALT, AST)', how: 'lab', catalog: ['tsh', 'free-t4', 'alt', 'ast'], labTest: ['tsh', 'cmp'], intervalMonths: 6, doneBy: ['tsh', 'alt'] }],
    feeds: ['tsh', 'alt', 'ast'],
    unlocks: [],
    sources: [label('amiodarone')],
    review: true,
    reviewNote: 'Label: thyroid and liver tests at baseline and periodically; every 6 months is common practice (HRS practical guide). Eye exams and chest X-ray/lung tests are also advised and not modeled.',
    why: {
      en: 'Amiodarone can affect the thyroid and liver over time. Blood tests every few months catch changes early.',
      es: 'La amiodarona puede afectar la tiroides y el hígado con el tiempo. Las pruebas de sangre cada pocos meses detectan cambios a tiempo.',
      ht: 'Amyodaròn ka afekte tiwoyid ak fwa a avèk tan. Tès san chak kèk mwa jwenn chanjman bonè.',
    },
  },

  /* =================== baseline (honest: not a guideline) =================== */
  {
    id: 'baseline-panel',
    kind: 'baseline',
    priority: 5,
    title: 'A starting set of numbers (baseline, not a USPSTF rule)',
    who: { minAge: 18, noneOnFile: ['hgb', 'egfr', 'chol', 'a1c'] },
    tests: [{ key: 'baseline', name: 'CBC, metabolic panel, cholesterol and A1c', how: 'lab', catalog: ['hemoglobin', 'white-blood-cells', 'platelets', 'egfr', 'glucose', 'potassium', 'alt', 'total-cholesterol', 'ldl-cholesterol', 'hdl-cholesterol', 'hemoglobin-a1c'], labTest: ['cbc', 'cmp', 'lipid', 'a1c'], labcorp: ['basic-wellness', 'comprehensive-health-screening'], once: true, doneBy: ['hgb', 'egfr', 'chol', 'a1c'] }],
    feeds: ['hgb', 'platelets', 'egfr', 'creatinine', 'glu', 'k', 'na', 'alt', 'ast', 'chol', 'ldl', 'hdl', 'tg', 'a1c'],
    unlocks: ['prevent-10y', 'fib4'],
    sources: [{ org: 'Super Health', title: 'Baseline, not a USPSTF rule: USPSTF does not recommend a routine CBC or metabolic panel for healthy adults. Offered only so the app has starting numbers to compare against later.', year: 2026, grade: 'None', url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation-topics/uspstf-a-and-b-recommendations' }],
    review: true,
    reviewNote: 'Not guideline-based. Clinician to decide if the app should offer it at all, and with what wording.',
    why: {
      en: 'This is not a must. We have no numbers for you yet. One basic blood test gives a starting point to compare against later.',
      es: 'No es obligatorio. Aún no tenemos números suyos. Un análisis básico da un punto de partida para comparar más adelante.',
      ht: 'Sa a pa obligatwa. Nou poko gen chif pou ou. Yon tès san debaz bay yon pwen depa pou konpare pita.',
    },
  },

  /* =================== optional (sensitive, asked for, or talk-first) =================== */
  {
    id: 'brca-risk-tool',
    kind: 'genetic',
    priority: 4,
    title: 'Family cancer risk questions (BRCA)',
    who: { minAge: 18, sex: 'female', familyAny: ['breast', 'ovarian', 'brca'] },
    tests: [
      { key: 'brca-tool', name: 'Short family history questions (a risk tool), then genetic counseling if it points that way', how: 'questionnaire', cost: 'free', once: true, doneBy: ['brca_risk'] },
    ],
    feeds: ['brca_risk'],
    unlocks: [],
    sources: [usp('brca-related-cancer-risk-assessment-genetic-counseling-and-genetic-testing', 'BRCA-Related Cancer: Risk Assessment, Genetic Counseling, and Genetic Testing', 2019, 'B')],
    sensitive: true,
    onRequest: true,
    reviewNote: 'USPSTF B is for a brief risk tool first; genetic testing only after counseling. Never a direct genetic test from this rule.',
    why: {
      en: 'Breast or ovarian cancer in the family can mean a higher inherited risk. A few questions show if genetic counseling could help.',
      es: 'El cáncer de seno o de ovario en la familia puede significar un riesgo heredado más alto. Unas preguntas muestran si una consulta genética le ayudaría.',
      ht: 'Kansè tete oswa kansè ovè nan fanmi an ka vle di yon risk eritaj ki pi wo. Kèk kesyon montre si konsèy jenetik ta ka ede.',
    },
  },
  {
    id: 'genetic-panel-request',
    kind: 'genetic',
    priority: 5,
    title: 'Genetic health panel (only if you ask)',
    who: { minAge: 18 },
    tests: [{ key: 'genetic-panel', name: 'Genetic health panel', how: 'lab', labcorp: ['marker-by-labcorp-genetic-health-panel'], once: true, doneBy: ['genetic_panel'] }],
    feeds: ['genetic_panel'],
    unlocks: [],
    sources: [{ org: 'Super Health', title: 'Optional, person-requested only; no guideline recommends general genetic panels for healthy adults', year: 2026, grade: 'None', url: U + 'brca-related-cancer-risk-assessment-genetic-counseling-and-genetic-testing' }],
    sensitive: true,
    requestOnly: true,
    review: true,
    reviewNote: 'Show only when the person asks. Suggest genetic counseling before and after.',
    why: {
      en: 'You asked about genetic testing. Results can affect you and your family, so talking with a genetic counselor first is a good idea.',
      es: 'Usted preguntó por pruebas genéticas. Los resultados pueden afectarle a usted y a su familia, así que es buena idea hablar antes con un consejero genético.',
      ht: 'Ou te mande pou tès jenetik. Rezilta yo ka afekte ou ak fanmi ou, kidonk li bon pou pale ak yon konseye jenetik anvan.',
    },
  },
  {
    id: 'psa-talk',
    kind: 'optional',
    priority: 5,
    title: 'Talk with a doctor about a PSA test',
    who: { minAge: 55, maxAge: 69, sex: 'male' },
    tests: [{ key: 'psa', name: 'PSA blood test, after talking it over with a doctor', how: 'lab', catalog: ['psa'], labcorp: ['psa-prostate-cancer-screening-test'], intervalMonths: 24, doneBy: ['psa'] }],
    feeds: ['psa'],
    unlocks: [],
    sources: [usp('prostate-cancer-screening', 'Prostate Cancer: Screening (men 55-69: individual decision)', 2018, 'C')],
    onRequest: true,
    review: true,
    reviewNote: 'Grade C: an individual choice after a talk about benefits and harms. Interval (2 years) is a placeholder; a 2025 USPSTF update is in progress.',
    why: {
      en: 'A PSA test has pros and cons. It is your choice, made with a doctor.',
      es: 'La prueba de PSA tiene ventajas y desventajas. Es su decisión, junto con un médico.',
      ht: 'Tès PSA a gen avantaj ak dezavantaj. Se chwa pa ou, ansanm ak yon doktè.',
    },
  },
  /* =================== genetic: worth knowing about, never "due" (all sensitive) =================== */
  {
    id: 'fh-genetic',
    kind: 'genetic',
    priority: 4,
    title: 'Inherited high cholesterol (FH) genetic test',
    who: { minAge: 18, factRange: { fact: 'ldl', min: 190 } },
    orWho: [{ minAge: 18, familyAny: ['heart-early', 'fh'] }],
    tests: [{ key: 'fh-genetic', name: 'Familial hypercholesterolemia gene test (LDLR, APOB, PCSK9), after genetic counseling', how: 'lab', gap: 'Not sold direct-to-consumer in the app\'s lab lists: a doctor or genetic counselor orders it.', cost: 'genetic-counselor', once: true }],
    feeds: [],
    unlocks: [],
    sources: [
      { org: 'ACC (JACC Scientific Expert Panel)', title: 'Clinical Genetic Testing for Familial Hypercholesterolemia (Sturm AC et al., JACC 2018;72:662-680)', year: 2018, grade: 'Expert', url: 'https://doi.org/10.1016/j.jacc.2018.05.044' },
      LIPID26,
    ],
    sensitive: true,
    onRequest: true,
    review: true,
    reviewNote: 'Expert panel: offer FH genetic testing with LDL 190+ (adults) or a family history of FH or early heart disease with high LDL. The app treats either as "worth knowing about". Confirm the 2026 guideline wording on genetic testing.',
    why: {
      en: 'A very high LDL, or heart disease young in the family, can be inherited. A gene test can explain it and help your family get checked.',
      es: 'Un LDL muy alto, o enfermedad del corazón temprana en la familia, puede ser heredado. Una prueba genética puede explicarlo y ayudar a que su familia se revise.',
      ht: 'Yon LDL ki wo anpil, oswa maladi kè bonè nan fanmi an, ka eritye. Yon tès jèn ka esplike li epi ede fanmi ou fè tcheke tou.',
    },
  },
  {
    id: 'pgx-optional',
    kind: 'genetic',
    priority: 5,
    title: 'Medicine and genes (pharmacogenomics)',
    who: { minAge: 18, medsAny: ['clopidogrel', 'warfarin', 'statin'] },
    tests: [{ key: 'pgx', name: 'Pharmacogenomic test (how your genes handle some medicines)', how: 'lab', gap: 'No pharmacogenomic test in the app\'s lab lists: ask the doctor or pharmacist.', cost: 'ask-doctor', once: true }],
    feeds: [],
    unlocks: [],
    sources: [{ org: 'FDA', title: 'Table of Pharmacogenetic Associations', year: 2026, grade: 'Label', url: 'https://www.fda.gov/medical-devices/precision-medicine/table-pharmacogenetic-associations' }],
    sensitive: true,
    onRequest: true,
    review: true,
    reviewNote: 'Educational only. FDA lists gene-drug pairs (CYP2C19-clopidogrel, CYP2C9/VKORC1-warfarin, SLCO1B1-simvastatin). No guideline says to test everyone on these medicines. Never change a medicine because of this without the prescriber.',
    why: {
      en: 'Your genes can change how some medicines work for you. For a few medicines you take, a test could help your doctor pick the dose.',
      es: 'Sus genes pueden cambiar cómo le funcionan algunas medicinas. Para algunas que usted toma, una prueba podría ayudar a su médico a elegir la dosis.',
      ht: 'Jèn ou ka chanje jan kèk medikaman mache pou ou. Pou kèk medikaman ou pran, yon tès ta ka ede doktè ou chwazi dòz la.',
    },
  },
  {
    id: 'carrier-screening',
    kind: 'genetic',
    priority: 4,
    title: 'Carrier screening before or during pregnancy',
    who: { minAge: 18, maxAge: 50, riskAny: ['planning-pregnancy'] },
    orWho: [{ minAge: 18, pregnant: true }],
    tests: [{ key: 'carrier', name: 'Carrier screening (cystic fibrosis, spinal muscular atrophy, sickle cell and other blood conditions)', how: 'lab', labcorp: ['sickle-cell-trait-screening-test'], gap: 'Full carrier panels are ordered by a doctor or genetic counselor; Labcorp OnDemand sells only the sickle cell trait part.', cost: 'genetic-counselor', once: true }],
    feeds: [],
    unlocks: [],
    sources: [{ org: 'ACOG', title: 'Committee Opinion 691: Carrier Screening for Genetic Conditions', year: 2017, grade: 'Expert', url: 'https://www.acog.org/clinical/clinical-guidance/committee-opinion/articles/2017/03/carrier-screening-for-genetic-conditions' }],
    sensitive: true,
    onRequest: true,
    review: true,
    reviewNote: 'ACOG: offer CF, SMA and hemoglobinopathy carrier screening to everyone considering or in pregnancy; expanded panels are acceptable. Check for a newer ACOG update.',
    why: {
      en: 'Parents can carry a gene for a health condition without having it. Knowing before or early in pregnancy gives you time to plan.',
      es: 'Los padres pueden llevar un gen de una enfermedad sin tenerla. Saberlo antes o al principio del embarazo le da tiempo para planear.',
      ht: 'Paran ka pote yon jèn pou yon maladi san yo pa malad. Konnen sa anvan oswa bonè nan gwosès la ba ou tan pou planifye.',
    },
  },
];

// ---------- education per test (what it is, what it tells you, how to get ready) ----------

export type TestEdu = { what: Why; tells: Why; prep?: Why };
const w = (en: string, es: string, ht: string): Why => ({ en, es, ht });
const NO_FAST = w('No need to fast unless the lab tells you to.', 'No necesita ayunar, a menos que el laboratorio se lo pida.', 'Ou pa bezwen fè jèn sof si laboratwa a di ou fè l.');
const FAST8 = w('Do not eat or drink anything but water for 8 to 12 hours before.', 'No coma ni beba nada más que agua de 8 a 12 horas antes.', 'Pa manje ni bwè anyen eksepte dlo pandan 8 a 12 èdtan anvan.');
const TALK = w('Talk with a genetic counselor or doctor before and after. Results are private and can affect your family too.', 'Hable con un consejero genético o un médico antes y después. Los resultados son privados y también pueden afectar a su familia.', 'Pale ak yon konseye jenetik oswa yon doktè anvan ak apre. Rezilta yo prive e yo ka afekte fanmi ou tou.');
const PRIVATE = w('The result is private. If it is positive, a doctor or clinic will help with next steps and treatment.', 'El resultado es privado. Si sale positivo, un médico o clínica le ayudará con los próximos pasos y el tratamiento.', 'Rezilta a prive. Si li pozitif, yon doktè oswa yon klinik ap ede ou ak pwochen etap yo ak tretman.');

export const TEST_EDU: Record<string, TestEdu> = {
  bp: {
    what: w('A cuff on your arm measures the pressure of blood in your arteries.', 'Un brazalete en el brazo mide la presión de la sangre en las arterias.', 'Yon bracelè sou bra ou mezire presyon san an nan venn ou.'),
    tells: w('Under 120/80 is the usual goal. If it is high twice, see a doctor.', 'Menos de 120/80 es la meta común. Si sale alta dos veces, vea a un médico.', 'Mwens pase 120/80 se objektif abityèl la. Si li wo de fwa, al wè yon doktè.'),
    prep: w('Sit quietly for 5 minutes first, feet flat, arm at heart level.', 'Siéntese tranquilo 5 minutos antes, pies en el piso, brazo a la altura del corazón.', 'Chita trankil 5 minit anvan, pye a plat, bra a nivo kè a.'),
  },
  a1c: {
    what: w('A blood test that shows your average blood sugar over about 3 months.', 'Un análisis de sangre que muestra su azúcar promedio de unos 3 meses.', 'Yon tès san ki montre mwayèn sik ou pandan anviwon 3 mwa.'),
    tells: w('Under 5.7% is usual. 5.7 to 6.4% is prediabetes. 6.5% or more can mean diabetes: a doctor confirms it.', 'Menos de 5.7% es lo usual. De 5.7 a 6.4% es prediabetes. 6.5% o más puede indicar diabetes: un médico lo confirma.', 'Mwens pase 5.7% se nòmal. 5.7 a 6.4% se predyabèt. 6.5% oswa plis ka vle di dyabèt: se yon doktè ki konfime l.'),
    prep: NO_FAST,
  },
  'fasting-glucose': {
    what: w('A blood test of your sugar after not eating overnight.', 'Un análisis del azúcar en la sangre después de no comer en la noche.', 'Yon tès sik nan san apre ou pa manje pandan lannwit.'),
    tells: w('Under 100 is usual. 100 to 125 is prediabetes. 126 or more twice can mean diabetes.', 'Menos de 100 es lo usual. De 100 a 125 es prediabetes. 126 o más dos veces puede indicar diabetes.', 'Mwens pase 100 se nòmal. 100 a 125 se predyabèt. 126 oswa plis de fwa ka vle di dyabèt.'),
    prep: FAST8,
  },
  lipid: {
    what: w('A blood test for cholesterol: LDL, HDL, total cholesterol and triglycerides.', 'Un análisis de colesterol: LDL, HDL, colesterol total y triglicéridos.', 'Yon tès san pou kolestewòl: LDL, HDL, kolestewòl total ak trigliserid.'),
    tells: w('Your numbers, with age and blood pressure, show your heart risk and whether a medicine could help.', 'Sus números, con la edad y la presión, muestran su riesgo del corazón y si una medicina le ayudaría.', 'Chif ou yo, ak laj ou ak tansyon ou, montre risk kè ou ak si yon medikaman ta ka ede.'),
    prep: NO_FAST,
  },
  kidney: {
    what: w('A blood test (eGFR) for how well your kidneys filter, and a urine test (UACR) for protein leaking out.', 'Un análisis de sangre (eGFR) que mide cómo filtran los riñones, y uno de orina (UACR) que busca proteína.', 'Yon tès san (eGFR) pou wè jan ren ou filtre, ak yon tès pipi (UACR) pou chèche pwoteyin.'),
    tells: w('eGFR 60 or more and UACR under 30 are usual. Other numbers mean a doctor should look at kidney care.', 'Un eGFR de 60 o más y un UACR menor de 30 son lo usual. Otros números significan que un médico debe revisar sus riñones.', 'eGFR 60 oswa plis ak UACR mwens pase 30 se nòmal. Lòt chif vle di yon doktè dwe gade ren ou.'),
    prep: NO_FAST,
  },
  uacr: {
    what: w('A urine test that looks for a protein (albumin) leaking from the kidneys.', 'Una prueba de orina que busca una proteína (albúmina) que se escapa de los riñones.', 'Yon tès pipi ki chèche yon pwoteyin (albimin) ki soti nan ren yo.'),
    tells: w('Under 30 is usual. Higher can be an early sign of kidney strain that can often be slowed.', 'Menos de 30 es lo usual. Más alto puede ser una señal temprana de daño al riñón que muchas veces se puede frenar.', 'Mwens pase 30 se nòmal. Pi wo ka yon siy bonè ren an fatige, e souvan yo ka ralanti l.'),
  },
  bmp: {
    what: w('A blood test for potassium, sodium and kidney numbers (creatinine, eGFR).', 'Un análisis de potasio, sodio y números del riñón (creatinina, eGFR).', 'Yon tès san pou potasyòm, sodyòm ak chif ren (kreyatinin, eGFR).'),
    tells: w('If potassium or kidney numbers move, the doctor may change the dose. Never stop a medicine on your own.', 'Si el potasio o los números del riñón cambian, el médico puede cambiar la dosis. Nunca deje una medicina por su cuenta.', 'Si potasyòm oswa chif ren yo chanje, doktè a ka chanje dòz la. Pa janm sispann yon medikaman pou kont ou.'),
    prep: NO_FAST,
  },
  egfr: {
    what: w('A blood test for how well your kidneys filter.', 'Un análisis de sangre que mide cómo filtran sus riñones.', 'Yon tès san pou wè jan ren ou filtre.'),
    tells: w('60 or more is usual. Lower can mean a dose change is needed.', '60 o más es lo usual. Más bajo puede significar que hay que cambiar la dosis.', '60 oswa plis se nòmal. Pi ba ka vle di yo bezwen chanje dòz la.'),
  },
  fit: {
    what: w('A home kit: you take a tiny stool sample and mail it. It looks for hidden blood.', 'Un kit para la casa: toma una muestra pequeña de heces y la envía por correo. Busca sangre escondida.', 'Yon kit lakay: ou pran yon ti echantiyon poupou epi ou voye l pa lapòs. Li chèche san kache.'),
    tells: w('Negative: repeat in a year. Positive: you need a colonoscopy. It does not mean cancer.', 'Negativo: repita en un año. Positivo: necesita una colonoscopia. No quiere decir cáncer.', 'Negatif: refè l nan yon ane. Pozitif: ou bezwen yon kolonoskopi. Sa pa vle di kansè.'),
    prep: w('No diet changes needed.', 'No necesita cambiar su dieta.', 'Ou pa bezwen chanje manje ou.'),
  },
  'stool-dna': {
    what: w('A home stool kit that looks for blood and DNA changes.', 'Un kit de heces para la casa que busca sangre y cambios en el ADN.', 'Yon kit poupou lakay ki chèche san ak chanjman nan ADN.'),
    tells: w('Negative: repeat in 1 to 3 years. Positive: you need a colonoscopy.', 'Negativo: repita en 1 a 3 años. Positivo: necesita una colonoscopia.', 'Negatif: refè l nan 1 a 3 ane. Pozitif: ou bezwen yon kolonoskopi.'),
  },
  colonoscopy: {
    what: w('A doctor looks inside the colon with a thin camera while you sleep, and can remove growths.', 'Un médico mira dentro del colon con una cámara delgada mientras usted duerme, y puede quitar bultos.', 'Yon doktè gade anndan kolon an ak yon ti kamera pandan w ap dòmi, epi li ka retire boul.'),
    tells: w('Normal: next one in about 10 years. If growths are found, sooner.', 'Normal: la próxima en unos 10 años. Si encuentran bultos, antes.', 'Nòmal: pwochen an nan anviwon 10 ane. Si yo jwenn boul, pi bonè.'),
    prep: w('You drink a cleanout liquid the day before and need a ride home.', 'Toma un líquido de limpieza el día antes y necesita que alguien la lleve a casa.', 'Ou bwè yon likid netwayaj jou anvan an epi ou bezwen yon moun pou mennen ou lakay.'),
  },
  pap: {
    what: w('A quick swab of the cervix during a pelvic exam.', 'Una muestra rápida del cuello del útero durante un examen pélvico.', 'Yon ti pran echantiyon rapid nan kòl matris la pandan yon egzamen pèlvis.'),
    tells: w('Normal: repeat in 3 years. Changes often go away; some need a closer look.', 'Normal: repita en 3 años. Los cambios muchas veces se van; algunos necesitan más revisión.', 'Nòmal: refè l nan 3 ane. Chanjman souvan ale; gen kèk ki bezwen plis egzamen.'),
  },
  hpv: {
    what: w('A swab test for the HPV virus types that can cause cervical cancer.', 'Una prueba de muestra para los tipos del virus VPH que pueden causar cáncer de cuello uterino.', 'Yon tès echantiyon pou kalite viris HPV ki ka bay kansè kòl matris.'),
    tells: w('Negative: repeat in 5 years. Positive is common and usually clears; your doctor will plan a follow-up.', 'Negativo: repita en 5 años. Positivo es común y casi siempre se va; su médico planeará un seguimiento.', 'Negatif: refè l nan 5 ane. Pozitif komen e souvan li ale; doktè ou ap planifye yon swivi.'),
  },
  mammogram: {
    what: w('An X-ray picture of the breasts.', 'Una radiografía de los senos.', 'Yon radyografi tete yo.'),
    tells: w('Most results are normal. If something needs a closer look, you may get more pictures. That is common and usually not cancer.', 'La mayoría de los resultados son normales. Si algo necesita más revisión, le pueden tomar más imágenes. Es común y casi nunca es cáncer.', 'Pifò rezilta nòmal. Si yon bagay bezwen plis egzamen, yo ka pran plis foto. Sa komen e souvan se pa kansè.'),
    prep: w('Skip deodorant or powder that day.', 'Ese día no use desodorante ni talco.', 'Jou sa a pa mete dezodoran ni poud.'),
  },
  ldct: {
    what: w('A quick CT scan of the chest with a low dose of X-rays.', 'Una tomografía rápida del pecho con una dosis baja de rayos X.', 'Yon eskanè CT rapid nan pwatrin nan ak yon ti dòz reyon X.'),
    tells: w('Most spots found are not cancer. Some need a repeat scan. Quitting smoking helps at any age.', 'La mayoría de las manchas no son cáncer. Algunas necesitan otro escáner. Dejar de fumar ayuda a cualquier edad.', 'Pifò tach yo jwenn se pa kansè. Gen kèk ki bezwen yon lòt eskanè. Kite fimen ede nan nenpòt laj.'),
  },
  dxa: {
    what: w('A painless scan of your hip and spine that measures bone strength.', 'Un escáner sin dolor de la cadera y la columna que mide la fuerza de los huesos.', 'Yon eskanè san doulè nan ranch ak rèl do ou ki mezire fòs zo ou.'),
    tells: w('A T-score shows normal bone, thin bone, or osteoporosis. Medicine, exercise and calcium can lower the chance of a break.', 'Un puntaje T muestra hueso normal, delgado u osteoporosis. Medicina, ejercicio y calcio pueden bajar el riesgo de fractura.', 'Yon nòt T montre zo nòmal, zo fèb oswa osteopowoz. Medikaman, egzèsis ak kalsyòm ka diminye chans pou kase.'),
    prep: w('Skip calcium pills for 24 hours before.', 'No tome pastillas de calcio 24 horas antes.', 'Pa pran grenn kalsyòm pandan 24 èdtan anvan.'),
  },
  'aaa-us': {
    what: w('A painless ultrasound of the big blood vessel in your belly.', 'Un ultrasonido sin dolor de la arteria grande del abdomen.', 'Yon ekografi san doulè nan gwo venn vant ou.'),
    tells: w('Normal: no more checks needed. If it is wide, a doctor watches it or fixes it.', 'Normal: no necesita más pruebas. Si está ancha, un médico la vigila o la arregla.', 'Nòmal: ou pa bezwen lòt tès. Si li laj, yon doktè ap siveye l oswa ranje l.'),
    prep: w('Do not eat for a few hours before, if the clinic asks.', 'No coma unas horas antes, si la clínica se lo pide.', 'Pa manje kèk èdtan anvan, si klinik la mande sa.'),
  },
  hcv: {
    what: w('A blood test for antibodies to the hepatitis C virus.', 'Un análisis de sangre que busca anticuerpos contra el virus de la hepatitis C.', 'Yon tès san pou antikò kont viris epatit C.'),
    tells: PRIVATE,
  },
  hbv: {
    what: w('A blood test for the hepatitis B virus and for protection from the vaccine.', 'Un análisis de sangre para el virus de la hepatitis B y la protección de la vacuna.', 'Yon tès san pou viris epatit B ak pwoteksyon vaksen an.'),
    tells: PRIVATE,
  },
  hiv: {
    what: w('A blood test (or home test) for HIV.', 'Un análisis de sangre (o prueba en casa) para el VIH.', 'Yon tès san (oswa tès lakay) pou VIH.'),
    tells: PRIVATE,
  },
  syphilis: {
    what: w('A blood test for syphilis.', 'Un análisis de sangre para la sífilis.', 'Yon tès san pou sifilis.'),
    tells: PRIVATE,
  },
  'ct-ng': {
    what: w('A urine test for chlamydia and gonorrhea.', 'Una prueba de orina para clamidia y gonorrea.', 'Yon tès pipi pou klamidya ak gonore.'),
    tells: PRIVATE,
    prep: w('Do not urinate for 1 hour before.', 'No orine durante 1 hora antes.', 'Pa pipi pandan 1 èdtan anvan.'),
  },
  tb: {
    what: w('A blood test that shows if TB germs have ever entered your body.', 'Un análisis de sangre que muestra si los gérmenes de tuberculosis han entrado en su cuerpo.', 'Yon tès san ki montre si mikwòb TB te janm antre nan kò ou.'),
    tells: w('Positive does not mean you are sick or contagious. A doctor checks and can treat it to prevent illness.', 'Positivo no quiere decir que esté enfermo ni que contagie. Un médico revisa y puede tratarlo para prevenir la enfermedad.', 'Pozitif pa vle di ou malad ni ou ka bay li. Yon doktè ap tcheke epi li ka trete l pou anpeche maladi.'),
  },
  'prenatal-infections': {
    what: w('Blood tests early in pregnancy for HIV, hepatitis B and syphilis.', 'Análisis de sangre al inicio del embarazo para VIH, hepatitis B y sífilis.', 'Tès san bonè nan gwosès pou VIH, epatit B ak sifilis.'),
    tells: w('Results are private. If one is positive, treatment protects the baby.', 'Los resultados son privados. Si uno sale positivo, el tratamiento protege al bebé.', 'Rezilta yo prive. Si youn pozitif, tretman pwoteje tibebe a.'),
  },
  'prevent-labs': {
    what: w('Blood tests for kidney function (eGFR) and A1c, and a urine albumin test if you can.', 'Análisis de sangre del riñón (eGFR) y A1c, y una prueba de albúmina en orina si puede.', 'Tès san pou ren (eGFR) ak A1c, ak yon tès albimin nan pipi si ou kapab.'),
    tells: w('With cholesterol and blood pressure, these give your 10-year heart and stroke risk (PREVENT). Take that number to a doctor.', 'Con el colesterol y la presión, dan su riesgo del corazón y derrame en 10 años (PREVENT). Lleve ese número a un médico.', 'Avèk kolestewòl ak tansyon, yo bay risk kè ak estwòk ou pou 10 ane (PREVENT). Pote chif sa a bay yon doktè.'),
    prep: NO_FAST,
  },
  bmi: {
    what: w('Your weight and height, typed in or synced from your phone.', 'Su peso y estatura, escritos o tomados del teléfono.', 'Pwa ou ak wotè ou, ou tape yo oswa telefòn ou bay yo.'),
    tells: w('Body mass index (BMI) is one input to heart and sugar risk. It is not a judgment.', 'El índice de masa corporal (IMC) es un dato para el riesgo del corazón y del azúcar. No es un juicio.', 'Endis mas kòporèl (BMI) se yon done pou risk kè ak sik. Se pa yon jijman.'),
  },
  lpa: {
    what: w('A blood test for Lp(a), a cholesterol particle you inherit.', 'Un análisis de sangre de Lp(a), una partícula de colesterol que se hereda.', 'Yon tès san pou Lp(a), yon patikil kolestewòl ou eritye.'),
    tells: w('High Lp(a) adds to heart risk. It usually means working harder on LDL and blood pressure, and telling your family.', 'Una Lp(a) alta aumenta el riesgo del corazón. Suele significar cuidar más el LDL y la presión, y avisar a su familia.', 'Yon Lp(a) ki wo ogmante risk kè. Anjeneral sa vle di travay pi di sou LDL ak tansyon, epi di fanmi ou.'),
    prep: NO_FAST,
  },
  cac: {
    what: w('A quick CT scan that counts calcium in the heart arteries.', 'Una tomografía rápida que cuenta el calcio en las arterias del corazón.', 'Yon eskanè CT rapid ki konte kalsyòm nan venn kè yo.'),
    tells: w('A score of 0 means low risk for now. Any calcium usually means a cholesterol medicine helps. Talk it over with a doctor.', 'Un puntaje de 0 significa riesgo bajo por ahora. Cualquier calcio suele significar que una medicina para el colesterol ayuda. Háblelo con un médico.', 'Yon nòt 0 vle di risk ba pou kounye a. Nenpòt kalsyòm souvan vle di yon medikaman kolestewòl ap ede. Pale sou li ak yon doktè.'),
  },
  eye: {
    what: w('An eye doctor looks at the back of your eye, or takes a photo of it.', 'Un oculista mira el fondo del ojo o le toma una foto.', 'Yon doktè je gade dèyè je ou, oswa li pran yon foto l.'),
    tells: w('Early damage can be treated before it hurts your sight.', 'El daño temprano se puede tratar antes de que afecte la vista.', 'Yo ka trete domaj bonè anvan li fè je ou mal.'),
  },
  foot: {
    what: w('A clinician checks the feeling, skin and pulses in your feet.', 'Un profesional revisa la sensibilidad, la piel y el pulso de sus pies.', 'Yon pwofesyonèl tcheke sansasyon, po ak batman nan pye ou.'),
    tells: w('If feeling is low, you learn daily foot care and may get special shoes.', 'Si la sensibilidad está baja, aprende a cuidar sus pies cada día y puede recibir zapatos especiales.', 'Si pye ou pa santi byen, w ap aprann swen pye chak jou epi ou ka jwenn soulye espesyal.'),
    prep: w('Take off shoes and socks at the visit.', 'Quítese zapatos y medias en la visita.', 'Retire soulye ak chosèt ou nan vizit la.'),
  },
  'fib4-labs': {
    what: w('Liver blood tests (AST, ALT) and a platelet count, used to compute a FIB-4 score.', 'Análisis del hígado (AST, ALT) y conteo de plaquetas, para calcular el puntaje FIB-4.', 'Tès san fwa (AST, ALT) ak konte plakèt, pou kalkile nòt FIB-4.'),
    tells: w('A low FIB-4 means liver scarring is unlikely. A higher one means a doctor may order a liver scan.', 'Un FIB-4 bajo significa que es poco probable que haya cicatrices en el hígado. Uno más alto significa que el médico puede pedir un escáner.', 'Yon FIB-4 ki ba vle di gen ti chans pou fwa a gen sikatris. Youn ki pi wo vle di doktè a ka mande yon eskanè fwa.'),
  },
  b12: {
    what: w('A blood test for vitamin B12.', 'Un análisis de sangre de vitamina B12.', 'Yon tès san pou vitamin B12.'),
    tells: w('If low, a B12 pill or shot usually fixes it. Keep taking metformin unless your doctor says otherwise.', 'Si está baja, una pastilla o inyección de B12 casi siempre lo arregla. Siga tomando metformina, a menos que su médico diga otra cosa.', 'Si li ba, yon grenn oswa piki B12 souvan ranje l. Kontinye pran metfòmin sof si doktè ou di lòt bagay.'),
  },
  tsh: {
    what: w('A blood test that shows if your thyroid dose is right.', 'Un análisis de sangre que muestra si su dosis de tiroides es correcta.', 'Yon tès san ki montre si dòz tiwoyid ou bon.'),
    tells: w('If it is off, the doctor adjusts the dose and checks again in 6 to 8 weeks.', 'Si no está bien, el médico ajusta la dosis y vuelve a revisar en 6 a 8 semanas.', 'Si li pa bon, doktè a ajiste dòz la epi li tcheke ankò nan 6 a 8 semèn.'),
    prep: w('Take your thyroid pill after the blood draw that day, if your doctor agrees.', 'Ese día tome su pastilla de tiroides después de sacarse sangre, si su médico está de acuerdo.', 'Jou sa a pran grenn tiwoyid ou apre yo fin pran san, si doktè ou dakò.'),
  },
  inr: {
    what: w('A blood test (finger stick or vein) that shows how long your blood takes to clot.', 'Un análisis (pinchazo en el dedo o vena) que muestra cuánto tarda la sangre en coagular.', 'Yon tès san (pike dwèt oswa venn) ki montre konbyen tan san ou pran pou kaye.'),
    tells: w('Your clinic sets your goal range, often 2 to 3. Out of range: they change the dose.', 'Su clínica fija su rango meta, muchas veces de 2 a 3. Fuera de rango: le cambian la dosis.', 'Klinik ou fikse objektif ou, souvan 2 a 3. Si li deyò: yo chanje dòz la.'),
  },
  'lithium-labs': {
    what: w('Blood tests for the lithium level, thyroid (TSH) and kidneys.', 'Análisis de sangre del nivel de litio, la tiroides (TSH) y los riñones.', 'Tès san pou nivo lityòm, tiwoyid (TSH) ak ren.'),
    tells: w('Your prescriber uses them to keep the dose safe.', 'Quien le receta los usa para mantener la dosis segura.', 'Moun ki preskri l la itilize yo pou kenbe dòz la an sekirite.'),
    prep: w('Have blood drawn about 12 hours after your last dose.', 'Sáquese sangre unas 12 horas después de su última dosis.', 'Fè pran san anviwon 12 èdtan apre dènye dòz ou.'),
  },
  'amio-labs': {
    what: w('Blood tests for thyroid (TSH) and liver (ALT, AST).', 'Análisis de sangre de tiroides (TSH) e hígado (ALT, AST).', 'Tès san pou tiwoyid (TSH) ak fwa (ALT, AST).'),
    tells: w('Changes are watched by your heart doctor, who may adjust treatment.', 'Su cardiólogo vigila los cambios y puede ajustar el tratamiento.', 'Doktè kè ou siveye chanjman yo epi li ka ajiste tretman an.'),
  },
  baseline: {
    what: w('A basic blood panel: blood count (CBC), metabolic panel (CMP), cholesterol and A1c.', 'Un panel básico: conteo sanguíneo (CBC), panel metabólico (CMP), colesterol y A1c.', 'Yon panèl debaz: konte san (CBC), panèl metabolik (CMP), kolestewòl ak A1c.'),
    tells: w('It gives you starting numbers to compare later. Anything outside the range goes on a list to ask a doctor about.', 'Le da números de partida para comparar más adelante. Lo que salga fuera de rango va a una lista para preguntar a un médico.', 'Li ba ou chif depa pou konpare pita. Nenpòt sa ki deyò limit la ale sou yon lis pou mande yon doktè.'),
    prep: FAST8,
  },
  'brca-tool': {
    what: w('A few questions about cancer in your family.', 'Unas preguntas sobre el cáncer en su familia.', 'Kèk kesyon sou kansè nan fanmi ou.'),
    tells: TALK,
  },
  'genetic-panel': {
    what: w('A saliva or blood test that reads some of your genes.', 'Una prueba de saliva o sangre que lee algunos de sus genes.', 'Yon tès krache oswa san ki li kèk nan jèn ou.'),
    tells: TALK,
  },
  'fh-genetic': {
    what: w('A gene test for inherited high cholesterol (familial hypercholesterolemia).', 'Una prueba genética para colesterol alto heredado (hipercolesterolemia familiar).', 'Yon tès jèn pou kolestewòl wo ki eritye (ipèkolestewolemi familyal).'),
    tells: TALK,
  },
  pgx: {
    what: w('A gene test that shows how your body handles some medicines.', 'Una prueba genética que muestra cómo su cuerpo maneja algunas medicinas.', 'Yon tès jèn ki montre jan kò ou jere kèk medikaman.'),
    tells: TALK,
  },
  carrier: {
    what: w('A blood or saliva test that shows if you carry a gene for conditions like cystic fibrosis or sickle cell.', 'Una prueba de sangre o saliva que muestra si usted lleva un gen de enfermedades como fibrosis quística o anemia falciforme.', 'Yon tès san oswa krache ki montre si ou pote yon jèn pou maladi tankou fibwoz kistik oswa anemi falsifòm.'),
    tells: TALK,
  },
  psa: {
    what: w('A blood test for a protein made by the prostate.', 'Un análisis de sangre de una proteína que hace la próstata.', 'Yon tès san pou yon pwoteyin pwostat la fè.'),
    tells: w('A high PSA can come from many things, not just cancer. Decide with a doctor before testing.', 'Un PSA alto puede venir de muchas cosas, no solo cáncer. Decida con un médico antes de hacerse la prueba.', 'Yon PSA ki wo ka soti nan anpil bagay, pa sèlman kansè. Deside ak yon doktè anvan tès la.'),
  },
};

/** The education for a test, or undefined (the selftest makes sure every test has one). */
export const eduFor = (t: CareTest): TestEdu | undefined => TEST_EDU[t.edu ?? t.key];

// ---------- where to get it without insurance (no invented prices) ----------

export type CostNote = 'clinic' | 'nbccedp' | 'medicare' | 'free-hiv' | 'health-dept' | 'pharmacy-free' | 'free' | 'ask-doctor' | 'genetic-counselor' | 'cac-cash';

export const COST_NOTES: Record<CostNote, { text: Why; url?: string }> = {
  clinic: { text: w('Community health centers charge by income. Ask the clinic for its cash price first.', 'Los centros de salud comunitarios cobran según sus ingresos. Pregunte primero el precio en efectivo.', 'Sant sante kominotè yo fè ou peye selon revni ou. Mande klinik la pri kach li anvan.'), url: 'https://findahealthcenter.hrsa.gov/' },
  nbccedp: { text: w('Free or low-cost mammograms and cervical tests for women with low income or no insurance (CDC program).', 'Mamografías y pruebas de cuello uterino gratis o de bajo costo para mujeres con bajos ingresos o sin seguro (programa de los CDC).', 'Mamografi ak tès kòl matris gratis oswa bon mache pou fanm ki pa gen asirans oswa ki gen ti revni (pwogram CDC).'), url: 'https://www.cdc.gov/breast-cervical-cancer-screening/about/screenings.html' },
  medicare: { text: w('Medicare covers it at 65 and older. Without coverage, ask a health center for the cash price.', 'Medicare lo cubre a los 65 años o más. Sin cobertura, pregunte el precio en efectivo en un centro de salud.', 'Medicare peye l a 65 an oswa plis. San asirans, mande yon sant sante pri kach la.'), url: 'https://findahealthcenter.hrsa.gov/' },
  'free-hiv': { text: w('Free HIV testing is common at health departments and clinics.', 'La prueba del VIH gratis es común en departamentos de salud y clínicas.', 'Tès VIH gratis komen nan depatman sante ak klinik.'), url: 'https://gettested.cdc.gov/' },
  'health-dept': { text: w('Your local health department may test for free or at low cost.', 'Su departamento de salud local puede hacer la prueba gratis o a bajo costo.', 'Depatman sante lokal ou ka fè tès la gratis oswa bon mache.'), url: 'https://gettested.cdc.gov/' },
  'pharmacy-free': { text: w('Free at many pharmacies, or use a home cuff.', 'Gratis en muchas farmacias, o use un aparato en casa.', 'Gratis nan anpil famasi, oswa sèvi ak yon aparèy lakay.') },
  free: { text: w('Free in the app.', 'Gratis en la app.', 'Gratis nan app la.') },
  'ask-doctor': { text: w('Ask a doctor or pharmacist; price varies.', 'Pregunte a un médico o farmacéutico; el precio varía.', 'Mande yon doktè oswa famasyen; pri a chanje.') },
  'genetic-counselor': { text: w('Ordered after a genetic counselor visit; ask about cash prices and financial help.', 'Se pide después de ver a un consejero genético; pregunte por precios en efectivo y ayuda financiera.', 'Yo kòmande l apre yon vizit ak yon konseye jenetik; mande pri kach ak èd finansye.'), url: 'https://findageneticcounselor.nsgc.org/' },
  'cac-cash': { text: w('Many imaging centers sell a calcium score for a cash price; call and ask before you book.', 'Muchos centros de imágenes venden el puntaje de calcio a precio en efectivo; llame y pregunte antes de reservar.', 'Anpil sant imaj vann nòt kalsyòm nan pou yon pri kach; rele epi mande anvan ou pran randevou.') },
};

// ---------- reason phrases the engine fills in (why it fits THIS person) ----------

export type Reason =
  | { kind: 'age'; age: number }
  | { kind: 'sex-age'; sex: 'female' | 'male'; age: number }
  /** `sugar`: they only said "high blood sugar, prediabetes or diabetes" (the setup choice), so say it that way. */
  | { kind: 'condition'; id: CareCondition; sugar?: boolean }
  | { kind: 'medicine'; id: MedClass }
  | { kind: 'family'; id: FamilyFlag }
  | { kind: 'risk'; id: RiskFlag }
  | { kind: 'smoking' }
  | { kind: 'pregnant' }
  | { kind: 'score'; fact: string; value: number }
  | { kind: 'nothing-on-file' }
  | { kind: 'asked' };

const CONDITION_NAMES: Record<CareCondition, Why> = {
  diabetes: w('diabetes', 'diabetes', 'dyabèt'),
  prediabetes: w('prediabetes', 'prediabetes', 'predyabèt'),
  hypertension: w('high blood pressure', 'presión alta', 'tansyon wo'),
  ckd: w('kidney disease', 'enfermedad de los riñones', 'maladi ren'),
  ascvd: w('heart or blood vessel disease', 'enfermedad del corazón o de las arterias', 'maladi kè oswa venn'),
  hypothyroid: w('low thyroid', 'tiroides baja', 'tiwoyid ki ba'),
  'heart-failure': w('heart failure', 'insuficiencia cardíaca', 'kè ki fèb'),
  hysterectomy: w('a hysterectomy', 'una histerectomía', 'yon isterektomi'),
  hiv: w('HIV', 'VIH', 'VIH'),
  'hepatitis-b': w('hepatitis B', 'hepatitis B', 'epatit B'),
  'hepatitis-c': w('hepatitis C', 'hepatitis C', 'epatit C'),
};
const MED_NAMES: Record<MedClass, Why> = {
  metformin: w('metformin', 'metformina', 'metfòmin'),
  statin: w('a statin', 'una estatina', 'yon estatin'),
  'ace-arb': w('an ACE inhibitor or ARB', 'un inhibidor de la ECA o un ARA', 'yon inibitè ACE oswa ARB'),
  thiazide: w('a water pill', 'una pastilla para orinar', 'yon grenn pipi'),
  'loop-diuretic': w('a water pill', 'una pastilla para orinar', 'yon grenn pipi'),
  mra: w('spironolactone', 'espironolactona', 'espironolaktòn'),
  levothyroxine: w('thyroid medicine', 'medicina para la tiroides', 'medikaman tiwoyid'),
  warfarin: w('warfarin', 'warfarina', 'warfarin'),
  lithium: w('lithium', 'litio', 'lityòm'),
  amiodarone: w('amiodarone', 'amiodarona', 'amyodaròn'),
  clopidogrel: w('clopidogrel', 'clopidogrel', 'klopidogrèl'),
};
const FAMILY_NAMES: Record<FamilyFlag, Why> = {
  colon: w('colon cancer', 'cáncer de colon', 'kansè kolon'),
  breast: w('breast cancer', 'cáncer de seno', 'kansè tete'),
  ovarian: w('ovarian cancer', 'cáncer de ovario', 'kansè ovè'),
  prostate: w('prostate cancer', 'cáncer de próstata', 'kansè pwostat'),
  'heart-early': w('early heart disease', 'enfermedad del corazón temprana', 'maladi kè bonè'),
  bone: w('osteoporosis', 'osteoporosis', 'osteopowoz'),
  diabetes: w('diabetes', 'diabetes', 'dyabèt'),
  brca: w('a BRCA gene change', 'un cambio en el gen BRCA', 'yon chanjman nan jèn BRCA'),
  fh: w('inherited high cholesterol', 'colesterol alto heredado', 'kolestewòl wo eritye'),
};

export type Lang = 'en' | 'es' | 'ht';
/** One short sentence per reason, in the person's language (es and ht are drafts). */
export function reasonText(r: Reason, lang: Lang): string {
  const L = (x: Why) => x[lang];
  switch (r.kind) {
    case 'age':
      return L(w(`You are ${r.age}.`, `Usted tiene ${r.age} años.`, `Ou gen ${r.age} an.`));
    case 'sex-age':
      return L(r.sex === 'female' ? w(`You are a woman, ${r.age}.`, `Usted es mujer, de ${r.age} años.`, `Ou se fanm, ${r.age} an.`) : w(`You are a man, ${r.age}.`, `Usted es hombre, de ${r.age} años.`, `Ou se gason, ${r.age} an.`));
    case 'condition':
      if (r.sugar) return L(w('You told us about high blood sugar.', 'Nos dijo que tiene el azúcar alta.', 'Ou te di nou ou gen sik wo.'));
      return L(w(`You told us about ${CONDITION_NAMES[r.id].en}.`, `Nos dijo que tiene ${CONDITION_NAMES[r.id].es}.`, `Ou te di nou ou gen ${CONDITION_NAMES[r.id].ht}.`));
    case 'medicine':
      return L(w(`You take ${MED_NAMES[r.id].en}.`, `Usted toma ${MED_NAMES[r.id].es}.`, `Ou pran ${MED_NAMES[r.id].ht}.`));
    case 'family':
      return L(w(`Your family has ${FAMILY_NAMES[r.id].en}.`, `En su familia hay ${FAMILY_NAMES[r.id].es}.`, `Fanmi ou gen ${FAMILY_NAMES[r.id].ht}.`));
    case 'risk':
      return L(w('Because of what you shared with us.', 'Por lo que nos contó.', 'Akoz sa ou te pataje avè nou.'));
    case 'smoking':
      return L(w('You smoke or used to smoke.', 'Usted fuma o fumaba.', 'Ou fimen oswa ou te konn fimen.'));
    case 'pregnant':
      return L(w('You are pregnant.', 'Usted está embarazada.', 'Ou ansent.'));
    case 'score':
      return L(w(`Your ${r.fact} is ${r.value}.`, `Su ${r.fact} es ${r.value}.`, `${r.fact} ou se ${r.value}.`));
    case 'nothing-on-file':
      return L(w('We have no lab numbers for you yet.', 'Aún no tenemos números de laboratorio suyos.', 'Nou poko gen chif laboratwa pou ou.'));
    case 'asked':
      return L(w('You asked about it.', 'Usted lo preguntó.', 'Ou te mande sa.'));
  }
}

export const getCareRule = (id: string) => CARE_RULES.find((r) => r.id === id);
