/**
 * Vitamins and supplements evaluator (docs/architecture/supplements.md). Pure: no database, no AI,
 * no clock (today is passed in). Educational only; NEEDS CLINICIAN REVIEW with src/data/supplement-facts.ts.
 *
 * supplementInsights(person, today) answers, for one person:
 *  - safety first: interactions, cautions and lab-test interference for what they take;
 *  - the USPSTF grade A folic acid line for anyone who is pregnant, planning or could become pregnant;
 *  - which vitamins they may run low on (from their medicines, diet and conditions) and the test
 *    that checks it, so the engine can offer a test whose result feeds the graph;
 *  - "check your level" for D, B12 and iron when they take it and no recent level is on file;
 *  - what each thing they take is known to do.
 * Wording: never "you have", never "take this"; every line ends with "ask your doctor or pharmacist".
 */
import { catalogRange, testById } from '@/data/lab-catalog';
import { ASK_LINE, SOURCES, SUPPLEMENT_FACTS, type SourceId, type SupplementFact, type TriggerId, type Words } from '@/data/supplement-facts';
import type { RangeKey } from '@/data/ranges';
import { BRANDS, CLASS_WORDS, genericName, norm } from '@/lib/kb/vocab';

export type Sex = 'F' | 'M' | 'X';
export type LabValue = { value: number; date: string };

export type SupplementPerson = {
  age: number | null;
  sex: Sex | null;
  pregnantOrPlanning?: boolean;
  diet?: 'vegan' | 'vegetarian' | 'pescatarian' | 'omnivore' | string | null;
  conditions: string[];
  /** Medicine names as the person or a label wrote them; brands map through vocab. */
  medicines: string[];
  /** Supplement names as written ("Nature Made D3 2000 IU"). */
  supplements: string[];
  /** Latest value per test: lab-catalog id ("vitamin-b12") or ranges key ("b12"). */
  labs: Record<string, LabValue>;
  /** Tests coming up (lab-catalog ids or words like "thyroid"): lab-interference lines rank first. */
  plannedTests?: string[];
  littleSun?: boolean;
  darkSkin?: boolean;
  bmi?: number | null;
};

export type InsightKind = 'what-it-does' | 'may-be-low' | 'check-level' | 'caution' | 'interaction' | 'lab-interference';

export type SupplementInsight = {
  /** supplement-facts id */
  supplement: string;
  name: Words;
  kind: InsightKind;
  why: Words;
  /** The test that checks it: lab-catalog id (+ ranges key), so a result can be written to the graph. */
  test?: { lab: string; range?: RangeKey; name: Words };
  /** Triggers that matched (metformin, acid-reducer…), for the "because" chips and the graph links. */
  because: TriggerId[];
  sources: { name: string; url: string }[];
  grade?: 'USPSTF A';
  /** Lower comes first. */
  rank: number;
  /** Pregnancy-based lines are private: never on Home, a lock screen or a cloud prompt. */
  sensitive: boolean;
  review?: boolean;
};

// ---------- matching ----------

const has = (hay: string, phrase: string) => ` ${hay} `.includes(` ${norm(phrase)} `);

/** Which supplement facts a written supplement name means (a combo like "D3 + K2" gives two). */
export function matchSupplement(name: string): SupplementFact[] {
  const n = norm(name);
  if (!n) return [];
  return SUPPLEMENT_FACTS.filter((f) => f.words.some((w) => has(n, w)));
}

const MED_TRIGGERS: Partial<Record<TriggerId, string[]>> = {
  metformin: ['metformin'],
  'acid-reducer': ['omeprazole', 'esomeprazole', 'pantoprazole', 'lansoprazole', 'rabeprazole', 'dexlansoprazole', 'famotidine', 'cimetidine', 'nizatidine', 'ranitidine'],
  'loop-thiazide': ['furosemide', 'torsemide', 'bumetanide', 'hydrochlorothiazide', 'chlorthalidone', 'metolazone', 'indapamide', 'chlorothiazide'],
  thiazide: ['hydrochlorothiazide', 'chlorthalidone', 'metolazone', 'indapamide', 'chlorothiazide'],
  'k-raising': ['lisinopril', 'enalapril', 'ramipril', 'benazepril', 'quinapril', 'captopril', 'fosinopril', 'losartan', 'valsartan', 'olmesartan', 'irbesartan', 'telmisartan', 'candesartan', 'sacubitril', 'spironolactone', 'eplerenone', 'triamterene', 'amiloride', 'trimethoprim'],
  warfarin: ['warfarin'],
  'blood-thinner': ['warfarin', 'apixaban', 'rivaroxaban', 'dabigatran', 'edoxaban', 'enoxaparin', 'heparin', 'clopidogrel', 'ticagrelor', 'prasugrel'],
  levothyroxine: ['levothyroxine', 'liothyronine', 'thyroid'],
  statin: ['atorvastatin', 'rosuvastatin', 'simvastatin', 'pravastatin', 'lovastatin', 'pitavastatin', 'fluvastatin'],
  antiseizure: ['phenytoin', 'carbamazepine', 'phenobarbital', 'primidone', 'valproate', 'divalproex', 'oxcarbazepine', 'dilantin', 'tegretol'],
  steroid: ['prednisone', 'prednisolone', 'methylprednisolone', 'dexamethasone', 'hydrocortisone'],
  serotonergic: ['sertraline', 'escitalopram', 'citalopram', 'fluoxetine', 'paroxetine', 'venlafaxine', 'desvenlafaxine', 'duloxetine', 'trazodone', 'mirtazapine', 'tramadol', 'sumatriptan', 'buspirone', 'lithium'],
  'birth-control': ['birth control', 'ethinyl estradiol', 'norethindrone', 'levonorgestrel', 'drospirenone', 'norgestimate', 'desogestrel', 'etonogestrel', 'the pill', 'anticonceptivo'],
  'hiv-meds': ['bictegravir', 'emtricitabine', 'tenofovir', 'dolutegravir', 'elvitegravir', 'efavirenz', 'darunavir', 'ritonavir', 'rilpivirine', 'abacavir', 'lamivudine', 'cabotegravir'],
  transplant: ['cyclosporine', 'tacrolimus', 'sirolimus', 'mycophenolate'],
  'diabetes-meds': ['metformin', 'glipizide', 'glimepiride', 'glyburide', 'insulin', 'sitagliptin', 'empagliflozin', 'dapagliflozin', 'canagliflozin', 'semaglutide', 'tirzepatide', 'dulaglutide', 'liraglutide', 'pioglitazone'],
  'abx-binding': ['ciprofloxacin', 'levofloxacin', 'moxifloxacin', 'doxycycline', 'minocycline', 'tetracycline'],
  bisphosphonate: ['alendronate', 'risedronate', 'ibandronate'],
  digoxin: ['digoxin'],
  sedative: ['alprazolam', 'lorazepam', 'clonazepam', 'diazepam', 'temazepam', 'zolpidem', 'eszopiclone'],
};

const CONDITION_TRIGGERS: Partial<Record<TriggerId, string[]>> = {
  vegan: ['vegan', 'vegana', 'vegano'],
  vegetarian: ['vegetarian', 'vegetariana', 'vegetariano', 'vejetaryen'],
  'heavy-periods': ['heavy period', 'heavy periods', 'menorrhagia', 'heavy menstrual bleeding', 'heavy bleeding', 'regla abundante', 'reglas abundantes', 'fibroids'],
  pregnant: ['pregnant', 'pregnancy', 'embarazada', 'embarazo', 'ansent', 'gwoses'],
  bariatric: ['bariatric', 'gastric bypass', 'gastric sleeve', 'sleeve gastrectomy', 'weight loss surgery', 'lap band', 'bypass gastrico'],
  malabsorption: ['celiac', 'coeliac', 'crohn', 'crohns', 'ulcerative colitis', 'inflammatory bowel', 'ibd', 'short bowel', 'cystic fibrosis', 'celiaquia'],
  'pernicious-anemia': ['pernicious anemia', 'atrophic gastritis', 'anemia perniciosa'],
  kidney: ['kidney disease', 'chronic kidney', 'ckd', 'kidney failure', 'renal failure', 'renal disease', 'dialysis', 'enfermedad renal', 'maladi ren'],
  'kidney-stones': ['kidney stone', 'kidney stones', 'piedras en los rinones', 'calculos renales'],
  liver: ['liver disease', 'cirrhosis', 'hepatitis', 'fatty liver', 'enfermedad del higado', 'maladi fwa'],
  obesity: ['obesity', 'obese', 'obesidad'],
  alcohol: ['alcohol use', 'alcoholism', 'heavy drinking', 'alcohol use disorder', 'alcoholismo'],
  'little-sun': ['little sun', 'homebound', 'housebound', 'nursing home', 'bedbound'],
};

function medHay(med: string): string {
  const n = norm(med);
  const parts = [n, norm(genericName(med)), BRANDS[n] ?? '', ...(CLASS_WORDS[n] ?? [])];
  return parts.filter(Boolean).join(' ');
}

/** Every trigger that matches this person. Pure. */
export function personTriggers(p: SupplementPerson): Set<TriggerId> {
  const out = new Set<TriggerId>();
  const meds = p.medicines.map(medHay);
  for (const [id, names] of Object.entries(MED_TRIGGERS) as [TriggerId, string[]][])
    if (meds.some((h) => names.some((w) => has(h, w)))) out.add(id);
  const conds = [...p.conditions, p.diet ?? ''].map(norm).filter(Boolean);
  for (const [id, words] of Object.entries(CONDITION_TRIGGERS) as [TriggerId, string[]][])
    if (conds.some((c) => words.some((w) => has(c, w)))) out.add(id);
  if (out.has('vegan')) out.delete('vegetarian');
  if (p.pregnantOrPlanning && p.sex !== 'M') out.add('pregnant');
  if ((p.age ?? 0) >= 65) out.add('age65');
  if (p.littleSun) out.add('little-sun');
  if (p.darkSkin) out.add('dark-skin');
  if ((p.bmi ?? 0) >= 30) out.add('obesity');
  return out;
}

// ---------- labs ----------

const DAY = 86_400_000;
type LabStatus = { position: 'below' | 'in' | 'above' | 'unknown'; ageDays: number } | null;

function labStatus(p: SupplementPerson, lab: string, range: RangeKey | undefined, today: Date): LabStatus {
  const v = p.labs[lab] ?? (range ? p.labs[range] : undefined);
  if (!v || !Number.isFinite(v.value)) return null;
  const t = Date.parse(v.date);
  const ageDays = Number.isFinite(t) ? Math.max(0, Math.floor((today.getTime() - t) / DAY)) : Infinity;
  const test = testById(lab);
  const b = test ? catalogRange(test, p.sex) : null;
  const position =
    !b || (b.low == null && b.high == null) ? 'unknown' : b.low != null && v.value < b.low ? 'below' : b.high != null && v.value > b.high ? 'above' : 'in';
  return { position, ageDays };
}

// ---------- building lines ----------

const W = (en: string, es: string, ht: string): Words => ({ en, es, ht });
const join = (...ws: (Words | null | undefined)[]): Words => {
  const xs = ws.filter(Boolean) as Words[];
  return { en: xs.map((w) => w.en).join(' '), es: xs.map((w) => w.es).join(' '), ht: xs.map((w) => w.ht).join(' ') };
};
const src = (ids: SourceId[]) => [...new Set(ids)].map((id) => ({ ...SOURCES[id] }));

const TEST_LINE = (f: SupplementFact): Words | null =>
  f.test
    ? W(
        `A ${f.test.name.en.charAt(0).toLowerCase()}${f.test.name.en.slice(1)} can check it.`,
        `Una ${f.test.name.es.charAt(0).toLowerCase()}${f.test.name.es.slice(1)} puede revisarlo.`,
        `Yon ${f.test.name.ht.charAt(0).toLowerCase()}${f.test.name.ht.slice(1)} ka tcheke l.`,
      )
    : null;
const WHETHER = W('Ask your doctor whether a test makes sense for you.', 'Pregunte a su médico si una prueba tiene sentido para usted.', 'Mande doktè ou si yon tès fè sans pou ou.');
const BELOW = W('Your last level was below the usual range.', 'Su último nivel estuvo por debajo del rango habitual.', 'Dènye nivo ou te pi ba pase nivo nòmal la.');
const ABOVE = W('Your last level was above the usual range.', 'Su último nivel estuvo por encima del rango habitual.', 'Dènye nivo ou te pi wo pase nivo nòmal la.');
const OLD = W('Your last level on file is more than a year old.', 'Su último nivel guardado tiene más de un año.', 'Dènye nivo ou genyen an gen plis pase yon an.');
const VITD_NOTE = W(
  'Experts do not agree on testing people who feel fine.',
  'Los expertos no están de acuerdo en hacer la prueba a personas que se sienten bien.',
  'Ekspè yo pa dakò sou fè tès pou moun ki santi yo byen.',
);

const RANK = { safetyHigh: 0, planned: 0, safety: 10, labInt: 20, gradeA: 30, lowStrong: 40, lowSome: 50, check: 45, does: 90 } as const;

/** One person's supplement insights, ranked safety-first. Pure. */
export function supplementInsights(p: SupplementPerson, today: Date | string): SupplementInsight[] {
  const now = typeof today === 'string' ? new Date(today) : today;
  const trig = personTriggers(p);
  const taking = new Map<string, SupplementFact>();
  for (const s of p.supplements) for (const f of matchSupplement(s)) taking.set(f.id, f);
  const planned = (p.plannedTests ?? []).map(norm);
  const plannedHits = (labs: string[]) =>
    labs.some((id) => {
      const t = testById(id);
      const names = [id, ...(t ? [t.name, ...t.aliases] : [])].map(norm);
      return planned.some((q) => names.some((n) => n === q || has(n, q) || has(q, n)) || (q.includes('thyroid') && /^(tsh|free t|total t4)/.test(id.replace(/-/g, ' '))));
    });
  const out: SupplementInsight[] = [];
  const base = (f: SupplementFact) => ({ supplement: f.id, name: f.name });

  // 1. Safety for what they take.
  for (const f of taking.values()) {
    for (const r of f.safety) {
      if (!trig.has(r.when)) continue;
      // The warfarin-only rule is covered by the broader blood-thinner rule when both exist.
      out.push({
        ...base(f),
        kind: r.kind,
        why: join(r.why, ASK_LINE),
        because: [r.when],
        sources: src([r.source]),
        rank: (r.level === 'high' ? RANK.safetyHigh : RANK.safety) + (r.kind === 'interaction' ? 0 : 1),
        sensitive: r.when === 'pregnant',
        review: r.review || f.review,
      });
    }
    for (const li of f.labInterference ?? []) {
      const soon = plannedHits(li.labs);
      out.push({
        ...base(f),
        kind: 'lab-interference',
        why: join(
          soon ? W('This can affect a test on your list.', 'Esto puede afectar una prueba en su lista.', 'Sa ka afekte yon tès ki sou lis ou.') : null,
          li.why,
          ASK_LINE,
        ),
        test: { lab: li.labs[0], name: W(testById(li.labs[0])?.name ?? li.labs[0], testById(li.labs[0])?.name ?? li.labs[0], testById(li.labs[0])?.name ?? li.labs[0]) },
        because: [],
        sources: src([li.source]),
        rank: soon ? RANK.planned : RANK.labInt,
        sensitive: false,
        review: li.review || f.review,
      });
    }
  }

  // 2. Folic acid: USPSTF grade A for anyone who could become pregnant.
  const folate = SUPPLEMENT_FACTS.find((f) => f.id === 'folate')!;
  const couldBePregnant = p.sex === 'F' && p.age != null && p.age >= 12 && p.age <= 50;
  // Most multivitamins and every prenatal hold 400 mcg folic acid, which USPSTF counts.
  if ((trig.has('pregnant') || couldBePregnant) && !taking.has('folate') && !taking.has('multivitamin')) {
    const planning = trig.has('pregnant');
    out.push({
      ...base(folate),
      kind: 'what-it-does',
      grade: 'USPSTF A',
      why: join(
        planning
          ? W('Before and early in pregnancy, folic acid lowers the chance of serious birth defects of the brain and spine.', 'Antes y al inicio del embarazo, el ácido fólico baja el riesgo de defectos graves del cerebro y la columna del bebé.', 'Anvan ak nan kòmansman gwosès, asid folik bese chans pou gwo defo nan sèvo ak kolòn ti bebe a.')
          : W('For anyone who could become pregnant, folic acid every day lowers the chance of serious birth defects if a pregnancy happens.', 'Para quien pueda quedar embarazada, el ácido fólico diario baja el riesgo de defectos graves si ocurre un embarazo.', 'Pou nenpòt moun ki ka vin ansent, asid folik chak jou bese chans pou gwo defo si yon gwosès rive.'),
        W('The U.S. Preventive Services Task Force gives this its top grade (A): 0.4 to 0.8 mg a day, often in a prenatal vitamin.', 'El Grupo de Trabajo de Servicios Preventivos de EE. UU. le da su nota más alta (A): 0.4 a 0.8 mg al día, a menudo en una vitamina prenatal.', 'Gwoup Travay Sèvis Prevantif Etazini ba li pi wo nòt li (A): 0.4 a 0.8 mg chak jou, souvan nan yon vitamin prenatal.'),
        ASK_LINE,
      ),
      because: planning ? ['pregnant'] : [],
      sources: src(['uspstf-folic']),
      rank: RANK.gradeA,
      sensitive: planning,
    });
  }

  // 3. May be low (not taking it) / check the level (taking it).
  for (const f of SUPPLEMENT_FACTS) {
    const hits = f.runsLow.filter((r) => trig.has(r.when));
    const isTaking = taking.has(f.id);
    const lab = f.test ? labStatus(p, f.test.lab, f.test.range, now) : null;
    const recent = lab != null && lab.ageDays <= 365;
    if (!isTaking && (hits.length || (recent && lab!.position === 'below'))) {
      if (recent && (lab!.position === 'in' || lab!.position === 'above')) continue; // a recent normal level answers it
      const strong = hits.some((h) => h.strength === 'strong') || (recent && lab!.position === 'below');
      out.push({
        ...base(f),
        kind: 'may-be-low',
        why: join(
          ...hits.slice(0, 2).map((h) => h.why),
          recent && lab!.position === 'below' ? BELOW : lab && !recent ? OLD : null,
          TEST_LINE(f),
          f.id === 'vitamin-d' && !strong ? VITD_NOTE : null,
          f.test ? WHETHER : ASK_LINE,
        ),
        test: f.test,
        because: hits.map((h) => h.when),
        sources: src([...hits.map((h) => h.source), ...(f.id === 'vitamin-d' ? (['uspstf-vitd-screen'] as SourceId[]) : [])]),
        rank: (strong ? RANK.lowStrong : RANK.lowSome) - (f.test ? 1 : 0),
        sensitive: hits.some((h) => h.when === 'pregnant'),
        review: hits.some((h) => h.review) || f.review,
      });
    } else if (isTaking && f.test && f.checkWhenTaking && (!lab || lab.ageDays > 730 || lab.position === 'above')) {
      const reason =
        f.id === 'vitamin-d'
          ? W('Vitamin D helps mainly if your level is low.', 'La vitamina D ayuda sobre todo si su nivel está bajo.', 'Vitamin D ede sitou si nivo ou ba.')
          : f.id === 'iron'
            ? W('Iron helps when iron is low, but extra iron can build up and do harm.', 'El hierro ayuda cuando está bajo, pero el exceso se puede acumular y hacer daño.', 'Fè ede lè fè ba, men twòp fè ka rasanble epi fè mal.')
            : W('B12 helps mainly if your level is low.', 'La B12 ayuda sobre todo si su nivel está bajo.', 'B12 ede sitou si nivo ou ba.');
      out.push({
        ...base(f),
        kind: lab?.position === 'above' && lab.ageDays <= 730 ? 'caution' : 'check-level',
        why: join(
          ...hits.slice(0, 1).map((h) => h.why),
          lab?.position === 'above' && lab.ageDays <= 730 ? ABOVE : lab ? OLD : W('There is no level on file.', 'No hay un nivel guardado.', 'Pa gen okenn nivo anrejistre.'),
          reason,
          TEST_LINE(f),
          WHETHER,
        ),
        test: f.test,
        because: hits.map((h) => h.when),
        sources: src([...f.sources.filter((s) => s.startsWith('ods-')), ...hits.map((h) => h.source)]),
        rank: lab?.position === 'above' ? RANK.safety + 2 : RANK.check,
        sensitive: false,
        review: f.review,
      });
    }
  }

  // 4. What each thing they take is known to do (and not do).
  for (const f of taking.values()) {
    const top = f.addresses[0];
    const not = f.doesNot[0];
    out.push({
      ...base(f),
      kind: 'what-it-does',
      why: join(
        W(`Known to help with: ${top.what.en.charAt(0).toLowerCase()}${top.what.en.slice(1)}.`, `Se sabe que ayuda con: ${top.what.es.charAt(0).toLowerCase()}${top.what.es.slice(1)}.`, `Yo konnen li ede ak: ${top.what.ht.charAt(0).toLowerCase()}${top.what.ht.slice(1)}.`),
        not?.what,
        ASK_LINE,
      ),
      because: [],
      sources: src([top.source, ...(not ? [not.source] : [])]),
      rank: RANK.does,
      sensitive: false,
      review: f.review,
    });
  }

  // Dedupe (same supplement + kind + same trigger set) and rank.
  const seen = new Set<string>();
  const uniq = out.filter((i) => {
    const k = `${i.supplement}|${i.kind}|${i.because.join(',')}|${i.test?.lab ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  // When both the warfarin and blood-thinner rule fire for one supplement, keep one line per kind.
  const thinner = new Set(uniq.filter((i) => i.because.includes('blood-thinner')).map((i) => `${i.supplement}|${i.kind}`));
  return uniq
    .filter((i) => !(i.because.length === 1 && i.because[0] === 'warfarin' && thinner.has(`${i.supplement}|${i.kind}`)))
    .sort((a, b) => a.rank - b.rank || a.supplement.localeCompare(b.supplement));
}

/** "If I have a vitamin, what is it known to address?" One supplement's educational card. */
export function supplementCard(name: string): SupplementFact | null {
  return matchSupplement(name)[0] ?? null;
}

/** The vitamins section: every supplement, in list order. */
export const supplementSection = (): SupplementFact[] => SUPPLEMENT_FACTS;
