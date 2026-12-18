/**
 * Plain rules the graph model can never override (gnn-build-50.md §7b). Pure.
 *
 * The model was trained on tidy made-up people. On realistic, messy records it ranked well but also said things that
 * must not reach a person: the illness a medicine treats as its "side effect", adult lab tests for a child, dollar
 * ranges too wide to mean anything (2026-12-16, scripts/shipped-model-look.ts). So the model may only choose among
 * things these rules already find reasonable for this person; unknown age means no age-based suggestion.
 */
import { conditionsOf, medClassesOf } from '@/lib/care-rules';

export type RulePerson = {
  /** Years, or null when the app does not know it. */
  age: number | null;
  female: boolean | null;
  conditions: string[];
  medicines: string[];
  /** Names of shots, visits, procedures and checks on the record, with days since each. */
  done: { name: string; daysAgo: number }[];
};

const any = (xs: string[], re: RegExp) => xs.some((x) => re.test(x));

/** Is this lab group reasonable to bring up for this adult? Children, unknown ages and unlisted groups: never. */
export function labFits(item: string, p: RulePerson): boolean {
  if (p.age == null || p.age < 18) return false;
  const c = conditionsOf(p.conditions);
  const m = medClassesOf(p.medicines);
  const sugar = c.has('diabetes') || c.has('prediabetes');
  const heart = c.has('hypertension') || c.has('ascvd') || c.has('heart-failure');
  const kidneyMeds = m.has('ace-arb') || m.has('thiazide') || m.has('loop-diuretic') || m.has('mra') || m.has('metformin') || m.has('lithium');
  switch (item) {
    case 'a1c':
      return sugar || (p.age >= 35 && p.age <= 70);
    case 'lipid_panel':
      return sugar || heart || m.has('statin') || any(p.conditions, /cholesterol|lipid/i) || (p.age >= 40 && p.age <= 75);
    case 'egfr':
    case 'metabolic_panel':
      return sugar || heart || c.has('ckd') || kidneyMeds;
    case 'urine_albumin':
      return c.has('diabetes') || c.has('hypertension') || c.has('ckd');
    case 'cbc':
      return c.has('ckd') || m.has('warfarin') || any(p.conditions, /an(a)?emia/i);
    case 'liver_panel':
      return any(p.conditions, /\bliver|hepatitis|cirrhosis/i) || any(p.medicines, /methotrexate|isoniazid|valpro|amiodarone/i);
    case 'tsh':
      return c.has('hypothyroid') || m.has('levothyroxine') || any(p.conditions, /thyroid/i);
    case 'inr':
      return m.has('warfarin');
    case 'hiv':
    case 'hiv_test':
    case 'hiv_screen':
      return p.age <= 65;
    default:
      return false; // urinalysis, culture, PSA, B12, allergy tests: a doctor's call, not a reminder
  }
}

/** Care steps: who they are for, and how long after the last one they make sense again (days). */
const STEPS: Record<string, { fits: (age: number, female: boolean | null) => boolean; done: RegExp; every: number; anyAge?: true }> = {
  flu_vaccine: { fits: () => true, anyAge: true, done: /\bflu\b|influenza/i, every: 270 },
  covid_vaccine: { fits: () => true, anyAge: true, done: /covid|sars/i, every: 300 },
  tetanus_vaccine: { fits: (a) => a >= 11, done: /tetanus|tdap|\btd\b/i, every: 3560 },
  pneumococcal_vaccine: { fits: (a) => a >= 50, done: /pneumo|prevnar/i, every: 36500 },
  shingles_vaccine: { fits: (a) => a >= 50, done: /shingles|zoster|shingrix/i, every: 36500 },
  hpv_vaccine: { fits: (a) => a >= 9 && a <= 26, done: /\bhpv\b|gardasil/i, every: 3650 },
  hepatitis_vaccine: { fits: (a) => a < 60, done: /hep(atitis)?\b.*\b[ab]\b/i, every: 36500 },
  childhood_vaccine: { fits: (a) => a < 18, done: /mmr|dtap|polio|varicella/i, every: 365 },
  dental_cleaning: { fits: () => true, anyAge: true, done: /dental|dentist|teeth/i, every: 170 },
  depression_screening: { fits: (a) => a >= 12, done: /depression|phq/i, every: 330 },
  anxiety_check: { fits: (a) => a >= 8 && a < 65, done: /anxiety|gad/i, every: 330 },
  substance_use_check: { fits: (a) => a >= 18, done: /substance|alcohol use|audit/i, every: 330 },
  colon_screening: { fits: (a) => a >= 45 && a <= 75, done: /colonoscop|\bfit\b|stool|cologuard/i, every: 330 },
  cervical_screening: { fits: (a, f) => f === true && a >= 21 && a <= 65, done: /\bpap\b|cervical|\bhpv test/i, every: 1000 },
  mammogram: { fits: (a, f) => f === true && a >= 40 && a <= 74, done: /mammogra/i, every: 330 },
  bone_density: { fits: (a, f) => f === true && a >= 65, done: /bone density|dexa|dxa/i, every: 700 },
  medicine_review: { fits: () => true, anyAge: true, done: /medic(ine|ation) review/i, every: 170 },
  wellness_visit: { fits: () => true, anyAge: true, done: /wellness|annual (exam|visit|physical)|physical exam|well.child/i, every: 330 },
  follow_up_visit: { fits: () => true, anyAge: true, done: /follow.?up/i, every: 30 },
  check_up: { fits: () => true, anyAge: true, done: /check.?up|wellness|annual/i, every: 170 },
};

/** Is this step for someone like this person, and not done lately? */
export function stepFits(item: string, p: RulePerson): boolean {
  const s = STEPS[item];
  if (!s) return false;
  if (p.age == null ? !s.anyAge : !s.fits(p.age, p.female)) return false;
  if (item === 'medicine_review' && !p.medicines.length) return false;
  if (item === 'cervical_screening' && conditionsOf([...p.conditions, ...p.done.map((d) => d.name)]).has('hysterectomy')) return false;
  return !p.done.some((d) => d.daysAgo >= 0 && d.daysAgo < s.every && s.done.test(d.name));
}

/** Strips, needles, meters and sugar tablets sit on medicine lists but are not medicines. */
export const isSupply = (name: string) => /\b(strips?|lancets?|needles?|syringes?|meters?|sensors?|monitors?|swabs?|tubing|glucose tab(let)?s?|glucose gel)\b/i.test(name);

/** A possible side effect is a symptom that started near a real medicine, never an illness or what the medicine is for. */
export function effectFits(medicine: string, symptom: { kind: string; name: string }, treats: boolean): boolean {
  return symptom.kind === 'symptom' && !treats && !isSupply(medicine) && conditionsOf([symptom.name]).size === 0;
}

/** Lab tests it can make sense to ask "so soon?" about, and the gap (days) below which to ask. The rest are watched closely on purpose. */
const SOON: [RegExp, number][] = [
  [/a1c|hemoglobin a1|glycated/i, 60],
  [/cholesterol|lipid|\bldl\b|\bhdl\b|triglycer/i, 28],
  [/\btsh\b/i, 28],
  [/vitamin (d|b.?12)|25-hydroxy/i, 60],
];
export const tooSoon = (test: string, gapDays: number) => SOON.some(([re, d]) => re.test(test) && gapDays > 0 && gapDays < d);

/** A dollar range worth saying: the high end at most four times the low end. */
export const usefulRange = (lo: number, hi: number) => lo > 0 && hi <= lo * 4;

/**
 * May "your next result will likely be between…" be shown? Adults with a known age, two or more past results spread over
 * time (not two from one sitting), the newest one not old, a range narrow enough to mean something, and a guess near where they are now. High readings
 * never get a forecast: those need a doctor, not "if things stay as they are".
 */
const FORECAST: Record<string, { maxAge: number; span: number; min: number; max: number; width: number; move: number }> = {
  a1c: { maxAge: 400, span: 30, min: 4, max: 9, width: 1.5, move: 0.8 },
  systolic_bp: { maxAge: 180, span: 7, min: 95, max: 154, width: 30, move: 12 },
  diastolic_bp: { maxAge: 180, span: 7, min: 55, max: 94, width: 22, move: 8 },
};
export function forecastFits(measure: string, age: number | null, past: { daysAgo: number; value: number }[], guess: { mean: number; lo: number; hi: number }): boolean {
  const r = FORECAST[measure];
  const last = past[past.length - 1];
  if (!r || age == null || age < 18 || past.length < 2 || !last) return false;
  if (past[0].daysAgo - last.daysAgo < r.span) return false;
  if (last.daysAgo < 0 || last.daysAgo > r.maxAge || last.value < r.min || last.value > r.max) return false;
  return guess.lo < guess.hi && guess.hi - guess.lo <= r.width && Math.abs(guess.mean - last.value) <= r.move;
}

/** Conditions where "start with your primary care doctor" is safe to say: ongoing ones, never an emergency or a specialist's condition. */
export const routineCondition = (name: string) =>
  !!name.trim() && !/acute|attack|infarct|stroke|\btia\b|embol|thrombos|clot|sepsis|bleed|hemorrh|rupture|chest pain|seizure|overdose|anaphyl|fracture|injur|trauma|concussion|appendic|unstable|ketoacid|suicid|self.harm|cancer|carcinoma|tumou?r|lymphoma|leuk(a)?emia|pregnan|transplant|dialysis|retinopath|glaucoma|macular|heart failure|cardiomyopath|fibrillation|arrhythm|cirrhosis|multiple sclerosis|epilep|schizo|bipolar|psycho/i.test(name);

/** The question that would help: only about something the record really lacks, and a lab only when it fits the person. */
export function questionFits(item: string, p: RulePerson, has: { labs: ReadonlySet<string>; bpDaysAgo: number | null; coverage: boolean }): boolean {
  const adult = p.age != null && p.age >= 18;
  switch (item) {
    case 'a1c_result':
      return !has.labs.has('a1c') && labFits('a1c', p);
    case 'cholesterol_result':
      return !has.labs.has('lipid_panel') && labFits('lipid_panel', p);
    case 'kidney_result':
      return !has.labs.has('egfr') && !has.labs.has('metabolic_panel') && labFits('egfr', p);
    case 'blood_pressure':
      return adult && (has.bpDaysAgo == null || has.bpDaysAgo > 90);
    case 'coverage':
      return !has.coverage;
    case 'recent_visits':
      return !p.done.some((d) => d.daysAgo >= 0 && d.daysAgo < 365 && /visit|appointment|exam|check.?up/i.test(d.name));
    case 'medicine_list':
    case 'condition_list':
      return true;
    default:
      return false;
  }
}
