/**
 * Family history → screenings to ask about earlier (docs/architecture/care-rules.md, "Family history").
 *
 * Reads the family part of the graph (family_history rows: what, which relative, age at diagnosis) and applies
 * published screening-age guidance as fixed, sourced rules. Each step is something to ASK a doctor about,
 * phrased from the person's own record ("Because of your dad's colon cancer at 52, ask about starting colon
 * screening at 42."). It never diagnoses, never says the person has a higher risk "for sure", and never names a
 * gene result as theirs.
 *
 * Privacy: genetic counseling steps (BRCA, Lynch) are `sensitive` and `public: false`: never in notifications,
 * on Home or in widgets (filter with familyForPublicSurfaces). A cloud AI sees them only when the person allowed
 * sensitive results (sensor-tools family_screenings).
 *
 * Rules first. A learned prior from the license-filtered public knowledge graph (src/data/family-kg.ts) only adds a
 * low-key "tell your doctor about it" for a relative's condition no rule knows, and it is never quoted as a reason.
 *
 * Pure: no React Native, no network. Tested by scripts/family-screening-selftest.ts. NEEDS CLINICIAN REVIEW.
 */
import { FAMILY_KG } from '@/data/family-kg';
import type { FamilyFlag } from '@/data/care-rules';

export type Lang = 'en' | 'es' | 'ht';
type Words = Record<Lang, string>;

/** One family_history row as the graph holds it (repo conditions, category family_history). */
export type FamilyEntry = { label: string; code?: string | null; relative?: string | null; onsetAge?: number | null };
export type FamilyPerson = { age: number | null; sex: 'female' | 'male' | null; bmi?: number | null };

export type FamilySource = { org: string; title: string; year: number; url: string };
export type FamilyStepKind = 'screen-earlier' | 'screen-now' | 'talk' | 'counseling' | 'tell-doctor';
export type FamilyStep = {
  id: string;
  kind: FamilyStepKind;
  /** The age to ask about starting at, when the guidance gives one. */
  startAge?: number;
  /** The person is already at or past that age: ask about it now. */
  now: boolean;
  /** The relatives and conditions this comes from (the person's own record). */
  because: { relative: string; condition: string; onsetAge: number | null }[];
  text: Words;
  sources: FamilySource[];
  /** Genetic counseling and talk-first items: never in notifications, on Home or in widgets. */
  sensitive: boolean;
  public: boolean;
  /** Something we need to say more (e.g. the relative's age at diagnosis). */
  unsure?: ('onset_age' | 'bmi' | 'relative')[];
  review: true;
};

// ---------- relatives ----------

type Rel = { key: string; degree: 1 | 2 | 3; sex: 'female' | 'male' | null; side: 'maternal' | 'paternal' | null; name: Words };
const R = (key: string, degree: 1 | 2 | 3, sex: Rel['sex'], en: string, es: string, ht: string): Omit<Rel, 'side'> => ({ key, degree, sex, name: { en, es, ht } });
const RELS: [RegExp, Omit<Rel, 'side'>][] = [
  [/^(mother|mom|mum|mama|mamá|mamá|madre|manman)$/, R('mother', 1, 'female', 'your mom', 'su mamá', 'manman ou')],
  [/^(father|dad|daddy|papa|papá|padre|papi)$/, R('father', 1, 'male', 'your dad', 'su papá', 'papa ou')],
  [/^(parent|parents|padres|paran)$/, R('parent', 1, null, 'a parent', 'uno de sus padres', 'youn nan paran ou')],
  [/^(sister|hermana|sè)$/, R('sister', 1, 'female', 'your sister', 'su hermana', 'sè ou')],
  [/^(brother|hermano|frè)$/, R('brother', 1, 'male', 'your brother', 'su hermano', 'frè ou')],
  [/^(sibling|hermanos?|frè ak sè)$/, R('sibling', 1, null, 'a brother or sister', 'un hermano o hermana', 'yon frè oswa yon sè')],
  [/^(daughter|hija|pitit fi)$/, R('daughter', 1, 'female', 'your daughter', 'su hija', 'pitit fi ou')],
  [/^(son|hijo|pitit gason)$/, R('son', 1, 'male', 'your son', 'su hijo', 'pitit gason ou')],
  [/^(child|hijos?|pitit)$/, R('child', 1, null, 'your child', 'su hijo o hija', 'pitit ou')],
  [/^(half[_ ]?sister|media hermana)$/, R('half_sister', 2, 'female', 'your half-sister', 'su media hermana', 'demi sè ou')],
  [/^(half[_ ]?brother|medio hermano)$/, R('half_brother', 2, 'male', 'your half-brother', 'su medio hermano', 'demi frè ou')],
  [/^(grandmother|grandma|granny|abuela|grann)$/, R('grandmother', 2, 'female', 'your grandmother', 'su abuela', 'grann ou')],
  [/^(grandfather|grandpa|abuelo|granpè)$/, R('grandfather', 2, 'male', 'your grandfather', 'su abuelo', 'granpè ou')],
  [/^(aunt|auntie|tía|tia|matant)$/, R('aunt', 2, 'female', 'your aunt', 'su tía', 'matant ou')],
  [/^(uncle|tío|tio|tonton)$/, R('uncle', 2, 'male', 'your uncle', 'su tío', 'tonton ou')],
  [/^(niece|sobrina|nyès)$/, R('niece', 2, 'female', 'your niece', 'su sobrina', 'nyès ou')],
  [/^(nephew|sobrino|neve)$/, R('nephew', 2, 'male', 'your nephew', 'su sobrino', 'neve ou')],
  [/^(cousin|primo|prima|kouzen|kouzin)$/, R('cousin', 3, null, 'your cousin', 'su primo o prima', 'kouzen ou')],
];
/** A family row with no relative named (the profile's f_* boxes mean a parent, brother, sister or child). */
const CLOSE: Omit<Rel, 'side'> = R('close', 1, null, 'a close relative', 'un familiar cercano', 'yon fanmi pwòch');

/** "maternal_grandmother", "Dad", "mi mamá" → who, how close, which side. Unknown → null. */
export function relativeOf(raw: string | null | undefined): Rel | null {
  let s = String(raw ?? '')
    .toLowerCase()
    .trim()
    .replace(/^(my|mi|mis|su|the)\s+/, '')
    .replace(/\s+(mwen|ou)$/, '');
  if (!s) return null;
  let side: Rel['side'] = null;
  const m = /^(maternal|paternal|mother'?s side|father'?s side)[_ ]+(.*)$/.exec(s) ?? /^(.*?)[_ ]+(materna|paterna|maternal|paternal)$/.exec(s);
  if (m) {
    const sideWord = /^(maternal|paternal|mother|father)/.test(m[1]) ? m[1] : m[2];
    side = /^(maternal|materna|mother)/.test(sideWord) ? 'maternal' : 'paternal';
    s = /^(maternal|paternal|mother|father)/.test(m[1]) ? m[2] : m[1];
  }
  for (const [re, rel] of RELS) if (re.test(s)) return { ...rel, side };
  return null;
}

// ---------- conditions ----------

export type FamilyTopic = 'colon' | 'polyp' | 'breast' | 'breast-male' | 'ovarian' | 'prostate' | 'pancreatic' | 'endometrial' | 'lynch-other' | 'diabetes' | 'diabetes-1' | 'heart' | 'aaa' | 'brca' | 'lynch' | 'fh' | 'bone';
const TOPICS: [FamilyTopic, RegExp][] = [
  ['brca', /\bbrca\s*[12]?\b|hereditary breast (and|&) ovarian/],
  ['lynch', /\blynch\b|hnpcc|hereditary non-?polyposis/],
  ['fh', /familial hypercholesterol|\bfh\b|inherited high cholesterol|colesterol (alto )?heredit/],
  ['aaa', /abdominal aortic aneurysm|\baaa\b|aneurisma (de la )?aorta|aortic aneurysm/],
  ['polyp', /advanced (adenoma|polyp)|precancerous (colon )?polyp|p[oó]lipo/],
  ['colon', /\b(colon|colorectal|rectal|rectum|bowel)\b.*\b(cancer|carcinoma|tumou?r)|c[aá]ncer (de )?(colon|recto|colorrectal)|kansè (kolon|rektòm)|^f_colon$/],
  ['breast-male', /male breast cancer|breast cancer in (a )?(man|male)/],
  ['breast', /\bbreast\b.*\b(cancer|carcinoma)|c[aá]ncer de (seno|mama)|kansè tete|^f_breast$/],
  ['ovarian', /\b(ovarian|ovary|fallopian|peritoneal)\b.*\b(cancer|carcinoma)|c[aá]ncer de ovario|kansè ovè/],
  ['prostate', /\bprostate\b.*\b(cancer|carcinoma)|c[aá]ncer de pr[oó]stata|kansè pwostat|^f_prostate$/],
  ['pancreatic', /\bpancrea\w*\b.*\b(cancer|carcinoma)|c[aá]ncer de p[aá]ncreas|kansè pankreyas/],
  ['endometrial', /\b(endometrial|uterine|uterus|womb)\b.*\b(cancer|carcinoma)|c[aá]ncer de (útero|utero|endometrio)|kansè matris/],
  ['lynch-other', /\b(stomach|gastric|small (intestine|bowel)|ureter|renal pelvis|bile duct|biliary)\b.*\b(cancer|carcinoma)|c[aá]ncer de est[oó]mago|kansè vant/],
  ['diabetes-1', /type\s*(1|one|i)\b.*diabet|diabet\w*\s*(tipo|type)\s*(1|i)\b|juvenile diabetes/],
  ['diabetes', /diabet|high blood sugar|az[uú]car alta|sik wo|dyab[eè]t|^f_sugar$/],
  ['heart', /heart attack|myocardial infarction|coronary|heart disease|bypass|stent|angina|stroke|ataque al coraz[oó]n|infarto|enfermedad del coraz[oó]n|derrame|kriz kè|maladi kè|estwòk|^f_heart$/],
  ['bone', /osteoporosis|hip fracture|osteopowoz|^f_bone$/],
];

/** What a family_history row is about, for the rules (several when a row names two). */
export function topicsOf(e: Pick<FamilyEntry, 'label' | 'code'>): FamilyTopic[] {
  const t = `${e.label ?? ''}`.toLowerCase().replace(/^family history( of)?:?\s*/, '');
  const code = String(e.code ?? '').toUpperCase();
  const out = new Set<FamilyTopic>();
  for (const [k, re] of TOPICS) if (re.test(t) || re.test(code.toLowerCase())) out.add(k);
  // ICD-10 codes on family rows (Z80.0 colon, Z80.3 breast, Z80.41 ovary, Z80.42 prostate, Z83.3 diabetes, Z82.49 heart).
  if (/^Z80\.0/.test(code) || /^C1[89]|^C20/.test(code)) out.add('colon');
  if (/^Z80\.3/.test(code) || /^C50/.test(code)) out.add('breast');
  if (/^Z80\.41/.test(code) || /^C56/.test(code)) out.add('ovarian');
  if (/^Z80\.42/.test(code) || /^C61/.test(code)) out.add('prostate');
  if (/^Z83\.3/.test(code) || /^E11/.test(code)) out.add('diabetes');
  if (/^Z82\.4/.test(code) || /^I2[0-5]/.test(code)) out.add('heart');
  if (out.has('diabetes-1')) out.delete('diabetes');
  if (out.has('breast-male')) out.add('breast');
  if (out.has('polyp')) out.delete('colon');
  return [...out];
}

const TOPIC_WORDS: Partial<Record<FamilyTopic, Words>> = {
  colon: { en: 'colon cancer', es: 'el cáncer de colon', ht: 'kansè kolon' },
  polyp: { en: 'an advanced colon polyp', es: 'el pólipo avanzado de colon', ht: 'yon polip kolon avanse' },
  breast: { en: 'breast cancer', es: 'el cáncer de seno', ht: 'kansè tete' },
  'breast-male': { en: 'breast cancer', es: 'el cáncer de seno', ht: 'kansè tete' },
  ovarian: { en: 'ovarian cancer', es: 'el cáncer de ovario', ht: 'kansè ovè' },
  prostate: { en: 'prostate cancer', es: 'el cáncer de próstata', ht: 'kansè pwostat' },
  pancreatic: { en: 'pancreatic cancer', es: 'el cáncer de páncreas', ht: 'kansè pankreyas' },
  endometrial: { en: 'uterine cancer', es: 'el cáncer de útero', ht: 'kansè matris' },
  'lynch-other': { en: 'a cancer that can run in families', es: 'el cáncer', ht: 'yon kansè ki ka nan fanmi' },
  diabetes: { en: 'diabetes', es: 'la diabetes', ht: 'dyabèt' },
  heart: { en: 'heart disease', es: 'la enfermedad del corazón', ht: 'maladi kè' },
  aaa: { en: 'an aortic aneurysm', es: 'el aneurisma de la aorta', ht: 'yon anevrism nan aòt la' },
  brca: { en: 'a BRCA gene change', es: 'el cambio en el gen BRCA', ht: 'yon chanjman nan jèn BRCA' },
  lynch: { en: 'Lynch syndrome', es: 'el síndrome de Lynch', ht: 'sendwòm Lynch' },
  fh: { en: 'inherited high cholesterol', es: 'el colesterol alto heredado', ht: 'kolestewòl wo eritye' },
  bone: { en: 'osteoporosis', es: 'la osteoporosis', ht: 'osteopowoz' },
};

// ---------- sources (opened and checked 2026-12-15) ----------

const SRC = {
  usmstf: { org: 'US Multi-Society Task Force on Colorectal Cancer', title: 'Colorectal cancer screening: recommendations for physicians and patients (Rex et al., Gastroenterology 2017;153:307-323)', year: 2017, url: 'https://doi.org/10.1053/j.gastro.2017.05.013' },
  uspstfCrc: { org: 'USPSTF', title: 'Colorectal Cancer: Screening (A for 50-75, B for 45-49)', year: 2021, url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/colorectal-cancer-screening' },
  acr: { org: 'American College of Radiology', title: 'Breast cancer screening for women at higher-than-average risk: updated recommendations (Monticciolo et al., J Am Coll Radiol 2023;20:902-914)', year: 2023, url: 'https://doi.org/10.1016/j.jacr.2023.04.002' },
  uspstfBreast: { org: 'USPSTF', title: 'Breast Cancer: Screening (B, every 2 years from 40)', year: 2024, url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/breast-cancer-screening' },
  uspstfBrca: { org: 'USPSTF', title: 'BRCA-Related Cancer: Risk Assessment, Genetic Counseling, and Genetic Testing (B)', year: 2019, url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/brca-related-cancer-risk-assessment-genetic-counseling-and-genetic-testing' },
  nccnHboc: { org: 'NCCN', title: 'Genetic/Familial High-Risk Assessment: Breast, Ovarian, Pancreatic, and Prostate (testing criteria)', year: 2026, url: 'https://www.nccn.org/guidelines/guidelines-detail?category=2&id=1503' },
  nccnLynch: { org: 'NCCN', title: 'Genetic/Familial High-Risk Assessment: Colorectal, Endometrial, and Gastric (Lynch syndrome criteria)', year: 2026, url: 'https://www.nccn.org/guidelines/guidelines-detail?category=2&id=1436' },
  amsterdam: { org: 'International Collaborative Group on HNPCC', title: 'Amsterdam II criteria (Vasen et al., Gastroenterology 1999;116:1453-1456)', year: 1999, url: 'https://doi.org/10.1016/S0016-5085(99)70510-X' },
  acsProstate: { org: 'American Cancer Society', title: 'Recommendations for Prostate Cancer Early Detection (talk at 45 with a father or brother diagnosed before 65; at 40 with more than one)', year: 2023, url: 'https://www.cancer.org/cancer/types/prostate-cancer/detection-diagnosis-staging/acs-recommendations.html' },
  uspstfProstate: { org: 'USPSTF', title: 'Prostate Cancer: Screening (C, 55-69)', year: 2018, url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/prostate-cancer-screening' },
  ada: { org: 'American Diabetes Association', title: 'Standards of Care in Diabetes 2026, section 2: testing adults with overweight and a first-degree relative with diabetes', year: 2026, url: 'https://diabetesjournals.org/care/issue/49/Supplement_1' },
  accAha: { org: 'ACC/AHA', title: '2018 Guideline on the Management of Blood Cholesterol: family history of premature ASCVD is a risk-enhancing factor (Grundy et al., Circulation 2019;139:e1082)', year: 2018, url: 'https://doi.org/10.1161/CIR.0000000000000625' },
  nla: { org: 'National Lipid Association', title: 'Focused update on lipoprotein(a): measure with a family history of premature ASCVD (Koschinsky et al., J Clin Lipidol 2024)', year: 2024, url: 'https://doi.org/10.1016/j.jacl.2024.03.001' },
  svs: { org: 'Society for Vascular Surgery', title: 'Practice guidelines for abdominal aortic aneurysm: ultrasound once at 65-75 for first-degree relatives (Chaikof et al., J Vasc Surg 2018;67:2-77)', year: 2018, url: 'https://doi.org/10.1016/j.jvs.2017.10.044' },
} satisfies Record<string, FamilySource>;

// ---------- the rules ----------

type Hit = { rel: Rel; topic: FamilyTopic; onset: number | null; entry: FamilyEntry };

/** "your dad's colon cancer at 52" / "el cáncer de colon de su papá a los 52" / "kansè kolon papa ou a 52 an". */
function becauseText(h: Hit, lang: Lang): string {
  const what = (TOPIC_WORDS[h.topic] ?? TOPIC_WORDS.colon!)[lang];
  const at = h.onset != null ? { en: ` at ${h.onset}`, es: ` a los ${h.onset} años`, ht: ` a ${h.onset} an` }[lang] : '';
  if (lang === 'en') return `${h.rel.name.en}'s ${what}${at}`;
  if (lang === 'es') return `${what} de ${h.rel.name.es}${at}`;
  return `${what} ${h.rel.name.ht}${at}`;
}
const because = (hs: Hit[], lang: Lang) => {
  const parts = hs.slice(0, 2).map((h) => becauseText(h, lang));
  const and = { en: ' and ', es: ' y ', ht: ' ak ' }[lang];
  return parts.join(and);
};
const lead = (hs: Hit[]): Words => ({ en: `Because of ${because(hs, 'en')}`, es: `Por ${because(hs, 'es')}`, ht: `Akoz ${because(hs, 'ht')}` });

const step = (s: Omit<FamilyStep, 'review' | 'public' | 'because'> & { hits: Hit[]; public?: boolean }): FamilyStep => {
  const { hits, ...rest } = s;
  return {
    ...rest,
    public: s.public ?? (!s.sensitive && s.kind !== 'talk' && s.kind !== 'tell-doctor'),
    because: hits.map((h) => ({ relative: h.rel.key, condition: h.entry.label, onsetAge: h.onset })),
    review: true,
  };
};

const minOnset = (hs: Hit[]) => hs.reduce<number | null>((m, h) => (h.onset == null ? m : m == null ? h.onset : Math.min(m, h.onset)), null);
const sideOf = (h: Hit) => (h.rel.degree === 1 ? 'any' : (h.rel.side ?? 'unknown'));

/** The family steps for a person, best first. Adults only (18+); unknown age gets the steps with no "now". */
export function familySteps(entries: FamilyEntry[], p: FamilyPerson): FamilyStep[] {
  if (p.age != null && p.age < 18) return [];
  const hits: Hit[] = [];
  const unknown: FamilyEntry[] = [];
  for (const e of entries) {
    const rel = relativeOf(e.relative) ?? (/^f_/.test(String(e.code ?? '')) || !e.relative ? { ...CLOSE, side: null } : null);
    const topics = topicsOf(e);
    const onset = typeof e.onsetAge === 'number' && e.onsetAge > 0 && e.onsetAge < 110 ? Math.round(e.onsetAge) : null;
    if (!rel || rel.degree > 2) continue;
    if (!topics.length) unknown.push(e);
    for (const topic of topics) hits.push({ rel, topic, onset, entry: e });
  }
  const of = (t: FamilyTopic[], degree?: 1 | 2) => hits.filter((h) => t.includes(h.topic) && (!degree || h.rel.degree <= degree));
  const out: FamilyStep[] = [];
  const age = p.age;
  const nowAt = (start: number) => age != null && age >= start;

  // 1. Colon: USMSTF 2017. A first-degree relative with colon cancer or an advanced polyp before 60, or two
  //    first-degree relatives at any age: colonoscopy every 5 years from 40, or 10 years before the youngest
  //    diagnosis, whichever is earlier. One first-degree relative at 60+: start at 40 with the usual tests.
  const crc1 = of(['colon', 'polyp'], 1);
  if (crc1.length && (age == null || age < 76)) {
    const young = minOnset(crc1);
    const high = crc1.length >= 2 || (young != null && young < 60);
    const start = high && young != null ? Math.max(18, Math.min(40, young - 10)) : 40;
    const how: Words = high
      ? { en: 'a colonoscopy every 5 years', es: 'una colonoscopia cada 5 años', ht: 'yon kolonoskopi chak 5 an' }
      : { en: 'colon screening (a stool test or a colonoscopy)', es: 'la prueba de colon (de heces o colonoscopia)', ht: 'tès kolon an (tès poupou oswa kolonoskopi)' };
    const l = lead(crc1);
    out.push(
      step({
        id: 'family-colon',
        kind: nowAt(start) ? 'screen-now' : 'screen-earlier',
        startAge: start,
        now: nowAt(start),
        hits: crc1,
        text: nowAt(start)
          ? { en: `${l.en}, ask your doctor about ${how.en} now. Most people start at 45; with this family history it often starts at ${start}.`, es: `${l.es}, pregúntele a su médico por ${how.es} ahora. La mayoría empieza a los 45; con esta historia familiar a menudo se empieza a los ${start}.`, ht: `${l.ht}, mande doktè ou pou ${how.ht} kounye a. Pifò moun kòmanse a 45 an; ak istwa fanmi sa a, souvan li kòmanse a ${start} an.` }
          : { en: `${l.en}, ask your doctor about starting ${how.en} at ${start}, instead of 45.`, es: `${l.es}, pregúntele a su médico si debe empezar ${how.es} a los ${start}, en vez de a los 45.`, ht: `${l.ht}, mande doktè ou si ou ta dwe kòmanse ${how.ht} a ${start} an, olye 45.` },
        sources: [SRC.usmstf, SRC.uspstfCrc],
        sensitive: false,
        unsure: young == null && crc1.length < 2 ? ['onset_age'] : undefined,
      }),
    );
  }

  // 2. Breast (women): ACR 2023: a risk check by 25 for every woman; with a mother, sister or daughter who had breast
  //    cancer, ask whether to start earlier than 40 (often 10 years before her age at diagnosis, not before 30).
  const br1 = of(['breast'], 1);
  if (p.sex !== 'male' && br1.length && (age == null || age < 75)) {
    const young = minOnset(br1);
    const start = young != null ? Math.max(30, Math.min(40, young - 10)) : 40;
    const l = lead(br1);
    out.push(
      step({
        id: 'family-breast',
        kind: nowAt(start) ? 'screen-now' : 'screen-earlier',
        startAge: start,
        now: nowAt(start),
        hits: br1,
        text:
          start < 40 && !nowAt(start)
            ? { en: `${l.en}, ask your doctor for a breast cancer risk check, and whether to start mammograms at ${start} instead of 40.`, es: `${l.es}, pídale a su médico una evaluación de riesgo de cáncer de seno, y pregunte si debe empezar las mamografías a los ${start} en vez de a los 40.`, ht: `${l.ht}, mande doktè ou yon evalyasyon risk kansè tete, epi mande si ou ta dwe kòmanse mamografi a ${start} an olye 40.` }
            : { en: `${l.en}, ask your doctor for a breast cancer risk check and how often to have a mammogram.`, es: `${l.es}, pídale a su médico una evaluación de riesgo de cáncer de seno y pregunte cada cuánto hacerse una mamografía.`, ht: `${l.ht}, mande doktè ou yon evalyasyon risk kansè tete ak konbyen fwa pou fè mamografi.` },
        sources: [SRC.acr, SRC.uspstfBreast],
        sensitive: false,
        unsure: young == null ? ['onset_age'] : undefined,
      }),
    );
  }

  // 3. BRCA / HBOC counseling (any sex): USPSTF 2019 (women) + NCCN testing criteria: a close relative (first or
  //    second degree) with breast cancer at 50 or younger, ovarian cancer at any age, male breast cancer, pancreatic
  //    cancer; two relatives on the same side with breast cancer; or a known BRCA change in the family.
  const hboc = hits.filter(
    (h) => h.topic === 'brca' || h.topic === 'ovarian' || h.topic === 'breast-male' || h.topic === 'pancreatic' || (h.topic === 'breast' && h.onset != null && h.onset <= 50),
  );
  const brSides = new Map<string, Hit[]>();
  for (const h of of(['breast'])) brSides.set(sideOf(h), [...(brSides.get(sideOf(h)) ?? []), h]);
  const sameSide = [...brSides.entries()].find(([k, v]) => v.length >= 2 || (k !== 'any' && (brSides.get('any')?.length ?? 0) >= 1));
  const hbocHits = [...new Set([...hboc, ...(sameSide ? [...sameSide[1], ...(sameSide[0] !== 'any' ? (brSides.get('any') ?? []) : [])] : [])])];
  if (hbocHits.length) {
    const l = lead(hbocHits);
    out.push(
      step({
        id: 'family-brca-counseling',
        kind: 'counseling',
        now: true,
        hits: hbocHits,
        text: {
          en: `${l.en}, ask your doctor whether talking with a genetic counselor makes sense. Some cancers run in families, and a counselor can tell you if a test would help.`,
          es: `${l.es}, pregúntele a su médico si le conviene hablar con un consejero genético. Algunos cánceres vienen de familia, y un consejero puede decirle si una prueba le ayudaría.`,
          ht: `${l.ht}, mande doktè ou si sa ta bon pou ou pale ak yon konseye jenetik. Gen kèk kansè ki nan fanmi, e yon konseye ka di ou si yon tès ta ede.`,
        },
        sources: [SRC.uspstfBrca, SRC.nccnHboc],
        sensitive: true,
      }),
    );
  }

  // 4. Lynch counseling: NCCN + Amsterdam II / revised Bethesda: a first- or second-degree relative with colon or
  //    uterine cancer before 50; or 3+ relatives with Lynch cancers; or 2+ with one before 50; or Lynch known.
  const lynchCancers = hits.filter((h) => ['colon', 'endometrial', 'ovarian', 'lynch-other', 'lynch'].includes(h.topic));
  const early = lynchCancers.filter((h) => (h.topic === 'colon' || h.topic === 'endometrial') && h.onset != null && h.onset < 50);
  const known = hits.filter((h) => h.topic === 'lynch');
  const people = new Set(lynchCancers.map((h) => h.entry));
  const lynchHits = known.length ? known : early.length ? early : people.size >= 3 || (people.size >= 2 && lynchCancers.some((h) => h.onset != null && h.onset < 50)) ? lynchCancers : [];
  if (lynchHits.length) {
    const l = lead(lynchHits);
    out.push(
      step({
        id: 'family-lynch-counseling',
        kind: 'counseling',
        now: true,
        hits: lynchHits,
        text: {
          en: `${l.en}, ask your doctor whether talking with a genetic counselor about colon and uterine cancer in your family makes sense. If a gene change runs in the family, screening can start much earlier.`,
          es: `${l.es}, pregúntele a su médico si le conviene hablar con un consejero genético sobre el cáncer de colon y de útero en su familia. Si un cambio genético viene de familia, las pruebas pueden empezar mucho antes.`,
          ht: `${l.ht}, mande doktè ou si sa ta bon pou ou pale ak yon konseye jenetik sou kansè kolon ak matris nan fanmi ou. Si yon chanjman jèn nan fanmi an, tès yo ka kòmanse pi bonè anpil.`,
        },
        sources: [SRC.nccnLynch, SRC.amsterdam],
        sensitive: true,
      }),
    );
  }

  // 5. Prostate (men): ACS 2023: talk about PSA at 45 with a father or brother diagnosed before 65 (or age unknown),
  //    at 40 with more than one diagnosed young. Talk first (USPSTF C): never "due", never on Home.
  const pr1 = of(['prostate'], 1).filter((h) => h.rel.sex !== 'female');
  if (p.sex !== 'female' && pr1.length && (age == null || age < 70)) {
    const youngOnes = pr1.filter((h) => h.onset == null || h.onset < 65);
    const start = pr1.filter((h) => h.onset != null && h.onset < 65).length >= 2 ? 40 : youngOnes.length ? 45 : 50;
    const l = lead(pr1);
    out.push(
      step({
        id: 'family-prostate',
        kind: 'talk',
        startAge: start,
        now: nowAt(start),
        hits: pr1,
        text: nowAt(start)
          ? { en: `${l.en}, ask your doctor about the PSA blood test, and whether it is right for you. Talk it over first: it has pros and cons.`, es: `${l.es}, pregúntele a su médico por la prueba de sangre PSA y si es para usted. Háblelo primero: tiene ventajas y desventajas.`, ht: `${l.ht}, mande doktè ou pou tès san PSA a, epi si li bon pou ou. Pale sou li anvan: li gen avantaj ak dezavantaj.` }
          : { en: `${l.en}, plan to talk with your doctor about the PSA blood test at ${start}, earlier than most men.`, es: `${l.es}, planee hablar con su médico sobre la prueba PSA a los ${start}, antes que la mayoría de los hombres.`, ht: `${l.ht}, planifye pale ak doktè ou sou tès PSA a a ${start} an, pi bonè pase pifò gason.` },
        sources: [SRC.acsProstate, SRC.uspstfProstate],
        sensitive: false,
        public: false,
        unsure: pr1.some((h) => h.onset == null) ? ['onset_age'] : undefined,
      }),
    );
  }

  // 6. Type 2 diabetes: ADA 2026 §2: a first-degree relative with diabetes + BMI 25 or more (23 Asian American) →
  //    test at any adult age; everyone from 35.
  const dm1 = of(['diabetes'], 1);
  if (dm1.length && (age == null || age < 35)) {
    const l = lead(dm1);
    const overweight = p.bmi != null && p.bmi >= 25;
    out.push(
      step({
        id: 'family-diabetes',
        kind: overweight ? 'screen-now' : 'screen-earlier',
        startAge: overweight ? 18 : 35,
        now: overweight,
        hits: dm1,
        text: overweight
          ? { en: `${l.en}, ask your doctor about an A1c blood test for diabetes now, instead of waiting until 35.`, es: `${l.es}, pregúntele a su médico por una prueba de sangre A1c para la diabetes ahora, en vez de esperar a los 35.`, ht: `${l.ht}, mande doktè ou pou yon tès san A1c pou dyabèt kounye a, olye ou tann 35 an.` }
          : { en: `${l.en}, ask your doctor when to test for diabetes (an A1c blood test). With extra weight, it is usually right away.`, es: `${l.es}, pregúntele a su médico cuándo hacerse la prueba de diabetes (A1c). Con sobrepeso, suele ser de inmediato.`, ht: `${l.ht}, mande doktè ou ki lè pou fè tès dyabèt la (A1c). Si ou gen twòp pwa, anjeneral se touswit.` },
        sources: [SRC.ada],
        sensitive: false,
        unsure: p.bmi == null ? ['bmi'] : undefined,
      }),
    );
  }

  // 7. Early heart disease: ACC/AHA 2018 (risk-enhancing factor) + NLA 2024 (Lp(a)): a father or brother before 55,
  //    a mother or sister before 65. Age unknown: say what age matters.
  const ht1 = of(['heart', 'fh'], 1);
  const earlyHeart = ht1.filter((h) => h.topic === 'fh' || (h.onset != null && h.onset < (h.rel.sex === 'female' ? 65 : 55)));
  const unsureHeart = ht1.filter((h) => h.topic === 'heart' && h.onset == null);
  if (earlyHeart.length || unsureHeart.length) {
    const hs = earlyHeart.length ? earlyHeart : unsureHeart;
    const l = lead(hs);
    out.push(
      step({
        id: 'family-heart',
        kind: 'screen-now',
        now: true,
        hits: hs,
        text: earlyHeart.length
          ? { en: `${l.en}, ask your doctor about a cholesterol test and a one-time Lp(a) test now, even if you are young. It can change when to start treatment.`, es: `${l.es}, pregúntele a su médico por una prueba de colesterol y una prueba de Lp(a) (una sola vez) ahora, aunque sea joven. Puede cambiar cuándo empezar un tratamiento.`, ht: `${l.ht}, mande doktè ou pou yon tès kolestewòl ak yon tès Lp(a) (yon sèl fwa) kounye a, menm si ou jèn. Sa ka chanje ki lè pou kòmanse tretman.` }
          : { en: `${l.en}: if it happened before 55 for a man or 65 for a woman, ask your doctor about a cholesterol test and a one-time Lp(a) test now. How old were they?`, es: `${l.es}: si pasó antes de los 55 en un hombre o de los 65 en una mujer, pregúntele a su médico por una prueba de colesterol y una de Lp(a) ahora. ¿Qué edad tenía?`, ht: `${l.ht}: si sa te rive anvan 55 an pou yon gason oswa 65 an pou yon fanm, mande doktè ou pou yon tès kolestewòl ak yon tès Lp(a) kounye a. Ki laj li te genyen?` },
        sources: [SRC.accAha, SRC.nla],
        sensitive: false,
        unsure: earlyHeart.length ? undefined : ['onset_age'],
      }),
    );
  }

  // 8. Aortic aneurysm: SVS 2018: a first-degree relative with an abdominal aortic aneurysm → one ultrasound at 65-75.
  const aaa1 = of(['aaa'], 1);
  if (aaa1.length && (age == null || age <= 75)) {
    const l = lead(aaa1);
    out.push(
      step({
        id: 'family-aaa',
        kind: nowAt(65) ? 'screen-now' : 'screen-earlier',
        startAge: 65,
        now: nowAt(65),
        hits: aaa1,
        text: nowAt(65)
          ? { en: `${l.en}, ask your doctor about a one-time belly ultrasound to check your aorta.`, es: `${l.es}, pregúntele a su médico por un ultrasonido del abdomen (una sola vez) para revisar la aorta.`, ht: `${l.ht}, mande doktè ou pou yon ekografi vant (yon sèl fwa) pou tcheke aòt ou.` }
          : { en: `${l.en}, plan a one-time belly ultrasound to check your aorta at 65.`, es: `${l.es}, planee un ultrasonido del abdomen (una sola vez) para revisar la aorta a los 65.`, ht: `${l.ht}, planifye yon ekografi vant (yon sèl fwa) pou tcheke aòt ou a 65 an.` },
        sources: [SRC.svs],
        sensitive: false,
      }),
    );
  }

  // 9. No rule knows it: the public knowledge graph prior (ranking only). A relative's cancer that the graph places
  //    with cancers that run in families → "tell your doctor"; the reason is only their own record.
  for (const e of unknown) {
    const kg = kgTopics(e);
    const rel = relativeOf(e.relative) ?? { ...CLOSE, side: null };
    if ((kg.cancer ?? 0) >= 0.6 && !out.some((s) => s.id === `family-tell:${e.label}`)) {
      const h: Hit = { rel, topic: 'lynch-other', onset: typeof e.onsetAge === 'number' ? e.onsetAge : null, entry: e };
      const at = h.onset != null ? { en: ` at ${h.onset}`, es: ` a los ${h.onset} años`, ht: ` a ${h.onset} an` } : { en: '', es: '', ht: '' };
      out.push(
        step({
          id: `family-tell:${e.label}`,
          kind: 'tell-doctor',
          now: true,
          hits: [h],
          text: {
            en: `Tell your doctor about ${rel.name.en}'s ${e.label.toLowerCase()}${at.en}. It can matter for which screenings you need.`,
            es: `Cuéntele a su médico sobre ${e.label.toLowerCase()} de ${rel.name.es}${at.es}. Puede importar para saber qué pruebas necesita.`,
            ht: `Di doktè ou sou ${e.label.toLowerCase()} ${rel.name.ht}${at.ht}. Sa ka enpòtan pou konnen ki tès ou bezwen.`,
          },
          sources: [SRC.nccnLynch, SRC.nccnHboc],
          sensitive: false,
          public: false,
        }),
      );
    }
  }

  const ORDER: FamilyStepKind[] = ['screen-now', 'counseling', 'screen-earlier', 'talk', 'tell-doctor'];
  return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

/** Learned prior from the knowledge graph for a condition name or ICD-10 code (src/data/family-kg.ts). */
export function kgTopics(e: Pick<FamilyEntry, 'label' | 'code'>): { cancer?: number; cardiometabolic?: number } {
  const name = String(e.label ?? '')
    .toLowerCase()
    .replace(/^family history( of)?:?\s*/, '')
    .replace(/\bcarcinoma\b/, 'cancer')
    .trim();
  const code = String(e.code ?? '').toUpperCase().split('.')[0];
  const row = FAMILY_KG.find((r) => r.name === name || name.includes(r.name) || (code && r.icd10.includes(code)));
  return row?.topics ?? {};
}

/** Steps that may show on Home, in notifications and widgets: never genetic counseling or talk-first items. */
export const familyForPublicSurfaces = (steps: FamilyStep[]) => steps.filter((s) => s.public && !s.sensitive);

/** The care-rules engine's family flags (src/data/care-rules.ts FamilyFlag) from the graph's family rows. */
export function familyFlags(entries: FamilyEntry[]): FamilyFlag[] {
  const out = new Set<FamilyFlag>();
  for (const e of entries) {
    const rel = relativeOf(e.relative) ?? (!e.relative || /^f_/.test(String(e.code ?? '')) ? { ...CLOSE, side: null } : null);
    if (!rel || rel.degree > 2) continue;
    const onset = typeof e.onsetAge === 'number' ? e.onsetAge : null;
    for (const t of topicsOf(e)) {
      if ((t === 'colon' || t === 'polyp') && rel.degree === 1) out.add('colon');
      if (t === 'breast') out.add('breast');
      if (t === 'ovarian') out.add('ovarian');
      if (t === 'prostate' && rel.degree === 1) out.add('prostate');
      if (t === 'diabetes' && rel.degree === 1) out.add('diabetes');
      if (t === 'heart' && rel.degree === 1 && onset != null && onset < (rel.sex === 'female' ? 65 : 55)) out.add('heart-early');
      if (t === 'brca') out.add('brca');
      if (t === 'fh') out.add('fh');
      if (t === 'bone' && rel.degree === 1) out.add('bone');
    }
  }
  return [...out];
}

/** The family steps as short lines for the AI (sensor-tools family_screenings). Genetic items only when allowed. */
export function familyForAI(steps: FamilyStep[], lang: Lang, showSensitive: boolean) {
  return steps
    .filter((s) => showSensitive || !s.sensitive)
    .map((s) => ({ id: s.id, kind: s.kind, startAge: s.startAge, now: s.now, text: s.text[lang], sources: s.sources.map((x) => `${x.org} ${x.year}`), needs: s.unsure }));
}
