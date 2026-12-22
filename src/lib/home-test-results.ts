/**
 * Home test results → records for the health graph (Labs promise). Pure: no React Native, no database,
 * so scripts/home-tests-selftest.ts checks every rule here with bun. Saving lives in home-test-save.ts.
 *
 * - A body result becomes lab result rows (one per thing measured) with the box's own words:
 *   Positive / Negative / Reactive / Invalid. Invalid (a line didn't show) is saved as "Invalid", never
 *   as negative. Breath alcohol is a plain number (0.04), the unit is fixed ("% BAC"), never typed.
 * - A test of tap water or a product, and a kit that is not a medical test (ancestry, paternity),
 *   becomes a fact record about the person's life (loose_facts), never a result about their body.
 * - Chat: "my covid test came back positive" is recognized (en/es/ht) so the app can OFFER to save it.
 *   Nothing here saves anything.
 */
import { getHomeTest, RESULT_WORDS, type FactKind, type HomeTest, type HomeTestId, type ResultWord } from '@/data/home-tests';
import { testById } from '@/data/lab-catalog';
import { looksWrong, type RangeKey } from '@/data/ranges';
import type { ReviewRow } from '@/lib/lab-import';

/** Catalog id → the app's range key, to catch a mistyped number. */
const RANGE_OF: Record<string, RangeKey> = { 'hemoglobin-a1c': 'a1c', glucose: 'glu', 'total-cholesterol': 'chol', 'hdl-cholesterol': 'hdl', triglycerides: 'tg' };
/** The panel each saved result goes under, so the catalog matches the right specimen. */
const PANEL_OF: Record<string, string> = { glucose: 'Diabetes Panel', lh: "Women's Hormone Panel" };

/** Catalog id → the hometests.r_* label key suffix shown on the screen and in chat. */
export const ROW_LABEL: Record<string, string> = {
  'hemoglobin-a1c': 'a1c',
  glucose: 'glucose',
  'total-cholesterol': 'chol',
  'hdl-cholesterol': 'hdl',
  triglycerides: 'tg',
  'u-urine-pregnancy-test': 'preg',
  'sw-covid-19': 'covid',
  'sw-influenza-a-antigen': 'fluA',
  'sw-influenza-b-antigen': 'fluB',
  'sw-influenza-a-b': 'flu',
  'sw-rsv': 'rsv',
  'hiv-1-2-oral-antibody': 'hiv',
  lh: 'lh',
  'u-nitrite': 'nitrite',
  'u-leukocyte-esterase': 'le',
  'st-fit': 'fit',
  'u-fentanyl': 'fentanyl',
  'br-breath-alcohol': 'bac',
  'u-drug-thc': 'd_thc',
  'u-drug-cocaine': 'd_cocaine',
  'u-drug-opiates': 'd_opiates',
  'u-drug-amphetamine': 'd_amphetamine',
  'u-drug-methamphetamine': 'd_methamphetamine',
  'u-drug-benzodiazepines': 'd_benzodiazepines',
  'u-drug-oxycodone': 'd_oxycodone',
  'u-drug-mdma': 'd_mdma',
  'u-drug-pcp': 'd_pcp',
  'u-drug-barbiturates': 'd_barbiturates',
  'u-drug-methadone': 'd_methadone',
  'u-drug-buprenorphine': 'd_buprenorphine',
  'u-drug-tricyclics': 'd_tricyclics',
  'u-drug-propoxyphene': 'd_propoxyphene',
  'u-urine-drug-screen': 'd_other',
  'o-drug-thc': 'd_thc',
  'o-drug-cocaine': 'd_cocaine',
  'o-drug-opiates': 'd_opiates',
  'o-drug-amphetamine': 'd_amphetamine',
  'o-drug-methamphetamine': 'd_methamphetamine',
  'o-drug-benzodiazepines': 'd_benzodiazepines',
  'o-drug-screen': 'd_other',
  syphilis: 'syphilis',
  'u-chlamydia-home': 'chlamydia',
  'u-gonorrhea-home': 'gonorrhea',
  'u-trichomonas': 'trich',
  'hiv-1-2-antigen-antibody': 'hiv',
  'sm-sperm-count-home': 'sperm',
  'sw-vaginal-ph-home': 'vph',
  'u-fsh-home': 'fsh',
  'u-ketones': 'ketones',
};

/** The rows a test saves: its own list, or the other way to take it (saliva) when picked. */
export const rowsOf = (t: HomeTest, alt?: string | null): string[] => (alt && t.alt?.key === alt ? t.alt.catalog : (t.catalog ?? []));

const DEFAULT_WORDS: ResultWord[] = ['Positive', 'Negative', 'Invalid'];
/** The result words to offer for one test (the box's own words). */
export const wordsFor = (t: HomeTest): ResultWord[] => t.words ?? DEFAULT_WORDS;

/** A typed breath alcohol number (0.04, .04, 0,04): the person types the number only. Null when it can't be a BAC. */
export function parseBac(raw: string): number | null {
  const s = raw.trim().replace(',', '.').replace(/%$/, '').trim();
  if (!/^\d?\.\d{1,3}$|^0$|^0\.0*$/.test(s)) return null;
  const n = parseFloat(s);
  return Number.isFinite(n) && n >= 0 && n <= 0.5 ? n : null;
}

export type RowsResult = { rows: ReviewRow[] } | { problem: 'number'; id: string };

/**
 * The lab result rows for a body test: `picks` maps a catalog id to the chosen word or the typed number.
 * Empty picks are skipped (a cup without that drug). A number that can't be right → problem.
 */
export function homeRows(test: HomeTest, picks: Record<string, string>, alt?: string | null): RowsResult {
  const rows: ReviewRow[] = [];
  const own = rowsOf(test, alt);
  // A chat message can name a row the screen doesn't show ("flu positive", A or B not said: sw-influenza-a-b).
  const extra = Object.keys(picks).filter((id) => !own.includes(id) && id in ROW_LABEL);
  for (const id of [...own, ...extra]) {
    const cat = testById(id);
    const raw = (picks[id] ?? '').trim();
    if (!cat || !raw) continue;
    const base = { id: `home-${id}`, panel: PANEL_OF[id] ?? cat.panels[0] ?? '', name: cat.name, range: '', flag: '', ...(test.sensitive ? { sensitive: true } : {}) };
    const word = RESULT_WORDS.find((w) => w === raw);
    if (word) {
      rows.push({ ...base, value: word, unit: '' });
      continue;
    }
    if (cat.resultType !== 'numeric') return { problem: 'number', id };
    if (id === 'br-breath-alcohol') {
      const n = parseBac(raw);
      if (n == null) return { problem: 'number', id };
      rows.push({ ...base, value: String(n), unit: cat.unit });
      continue;
    }
    const n = parseFloat(raw.replace(',', '.').replace(/[^\d.]/g, ''));
    const rk = RANGE_OF[id];
    if (!Number.isFinite(n) || (rk && looksWrong(rk, n))) return { problem: 'number', id };
    rows.push({ ...base, value: String(n), unit: cat.unit });
  }
  return { rows };
}

/* ------------------------------ facts (not the body) ------------------------------ */

export const WATER_ITEMS = ['lead', 'bacteria', 'nitrate', 'nitrite', 'hardness', 'ph', 'chlorine'] as const;
export type WaterItem = (typeof WATER_ITEMS)[number];
/** Lead, bacteria, nitrate and nitrite are found or not; the others are a level. */
export const WATER_LEVELS: Record<WaterItem, readonly WaterLevel[]> = {
  lead: ['found', 'notFound', 'unclear'],
  bacteria: ['found', 'notFound', 'unclear'],
  nitrate: ['found', 'notFound', 'unclear'],
  nitrite: ['found', 'notFound', 'unclear'],
  hardness: ['low', 'ok', 'high', 'unclear'],
  ph: ['low', 'ok', 'high', 'unclear'],
  chlorine: ['low', 'ok', 'high', 'unclear'],
};
export type WaterLevel = 'found' | 'notFound' | 'low' | 'ok' | 'high' | 'unclear';
const WATER_NAME: Record<WaterItem, string> = { lead: 'lead', bacteria: 'bacteria', nitrate: 'nitrate', nitrite: 'nitrite', hardness: 'hardness', ph: 'pH', chlorine: 'chlorine' };
const LEVEL_TEXT: Record<WaterLevel, string> = { found: 'found', notFound: 'not found', low: 'low', ok: 'in the usual range', high: 'high', unclear: 'unclear' };
/** Lead or bacteria found: the water "Then what?" comes first. */
export const waterWarn = (items: Partial<Record<WaterItem, WaterLevel>>) => items.lead === 'found' || items.bacteria === 'found' || items.nitrate === 'found' || items.nitrite === 'found';

export type ProductSubstance = 'fentanyl' | 'thc' | 'cocaine';
export const PRODUCT_SUBSTANCES: ProductSubstance[] = ['fentanyl', 'thc', 'cocaine'];
export type FactInput =
  | { kind: 'water'; items: Partial<Record<WaterItem, WaterLevel>> }
  | { kind: 'ancestry'; text: string }
  | { kind: 'paternity'; text: string }
  | { kind: 'gender'; text: string }
  | { kind: 'product'; substance: ProductSubstance; word: ResultWord; what?: string }
  | { kind: 'radon'; value: string };

/** A typed radon number in pCi/L (plain number, the unit is fixed). Null when it can't be one. */
export function parseRadon(raw: string): number | null {
  const s = raw.trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$|^\.\d{1,2}$/.test(s)) return null;
  const n = parseFloat(s);
  return Number.isFinite(n) && n >= 0 && n < 1000 ? n : null;
}
/** EPA: fix the home at 4 pCi/L or more. */
export const RADON_ACTION = 4;

/** One fact record to save (loose_facts): English words, like every other record. */
export type FactRecord = { text: string; tags: string[]; sensitive: boolean; happened_on: string };

/** Typed words, kept short and on one line. */
const typed = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 200);

export function factRecords(kind: FactKind, input: FactInput, date: string): FactRecord[] {
  if (input.kind !== kind) return [];
  if (input.kind === 'water')
    return WATER_ITEMS.filter((i) => input.items[i]).map((i) => ({
      text: `Home tap water test (${date}): ${WATER_NAME[i]} ${LEVEL_TEXT[input.items[i]!]}.`,
      tags: ['home_test', 'water', `water:${i}`],
      sensitive: false,
      happened_on: date,
    }));
  if (input.kind === 'radon') {
    const n = parseRadon(input.value);
    return n == null ? [] : [{ text: `Home radon test (${date}): ${n} pCi/L${n >= RADON_ACTION ? ', at or above the EPA action level of 4' : ''}.`, tags: ['home_test', 'radon'], sensitive: false, happened_on: date }];
  }
  if (input.kind === 'ancestry') {
    const t = typed(input.text);
    return t ? [{ text: `Family origins from a home ancestry DNA kit (${date}): ${t}. Not a health test.`, tags: ['home_test', 'ancestry'], sensitive: false, happened_on: date }] : [];
  }
  if (input.kind === 'paternity') {
    const t = typed(input.text);
    return t ? [{ text: `Home paternity test (${date}): ${t}`, tags: ['home_test', 'paternity'], sensitive: true, happened_on: date }] : [];
  }
  if (input.kind === 'gender') {
    const t = typed(input.text);
    return t ? [{ text: `Early gender DNA test in pregnancy (${date}): ${t}. Not a medical test.`, tags: ['home_test', 'gender'], sensitive: true, happened_on: date }] : [];
  }
  const what = typed(input.what ?? '') || 'a product';
  const word = input.word === 'Invalid' ? 'invalid (no clear result)' : input.word === 'Negative' ? 'negative' : 'positive';
  return [
    {
      text: `Home surface test of ${what} (${date}): ${word} for ${input.substance === 'thc' ? 'THC (cannabis)' : input.substance}. This tested a product, not a person.`,
      tags: ['home_test', 'product', `product:${input.substance}`],
      sensitive: true,
      happened_on: date,
    },
  ];
}

/* ------------------------------ a photo of the box ------------------------------ */

/** The test a photo of a box names (on-phone text reading), or null. Reads the box name only, never a result. */
export function testFromBoxText(text: string): HomeTestId | null {
  const s = ` ${text.toLowerCase().replace(/\s+/g, ' ')} `;
  if (/verifique|surface test|vape|edible|drugcheck|test strips? for fentanyl|fentanyl test strip/.test(s)) return 'productcheck';
  if (/fentanyl/.test(s)) return 'fentanyl';
  if (/sneak ?peek|peekaboo|gender (dna|test|prediction)|baby gender/.test(s)) return 'earlygender';
  if (/paternity/.test(s)) return 'paternity';
  if (/homedna|ancestry/.test(s)) return 'ancestry';
  if (/water test|tap water|drinking water/.test(s)) return 'water';
  if (/radon/.test(s)) return 'radon';
  if (/syphilis|first to know/.test(s)) return 'syphilis';
  if (/\bsti\b|\bstd\b|chlamydia|gonorrhea|simple healthkit/.test(s)) return 'stipanel';
  if (/sperm|swimcount|male fertility/.test(s)) return 'fertility';
  if (/vaginal|feminine screening|winx/.test(s)) return 'vaginalph';
  if (/menopause/.test(s)) return 'menopause';
  if (/ketone|ketostix|ketocare/.test(s)) return 'ketones';
  if (/blood pressure monitor|upper arm|wrist (bp|blood pressure)/.test(s)) return 'bpmonitor';
  if (/pulse oximeter|oximeter|spo2/.test(s)) return 'pulseox';
  if (/peak flow/.test(s)) return 'peakflow';
  if (/thermometer/.test(s)) return 'thermometer';
  if (/bactrack|breathalyzer|breath alcohol|\bbac\b/.test(s)) return 'alcohol';
  if (/\brsv\b/.test(s)) return 'rsvcombo';
  if (/covid/.test(s) && /\bflu\b|influenza/.test(s)) return 'covidflu';
  if (/covid/.test(s)) return 'covid';
  if (/oraquick|\bhiv\b/.test(s)) return 'hiv';
  if (/colorectal|\bfit\b|occult|stool/.test(s)) return 'fit';
  if (/drug test|panel|\bthc\b|cocaine|marijuana|cannabis/.test(s)) return 'drugs';
  if (/pregnan/.test(s)) return 'pregnancy';
  if (/ovulation/.test(s)) return 'ovulation';
  if (/\buti\b|urinary tract|test strips/.test(s)) return 'uti';
  if (/a1c/.test(s)) return 'a1c';
  if (/cholesterol|cardiochek/.test(s)) return 'cholesterol';
  if (/glucose|blood sugar/.test(s)) return 'glucose';
  return null;
}

/* ------------------------------ chat: "my covid test came back positive" ------------------------------ */

export type HomeSaid = { test: HomeTestId; rows: { id: string; value: string }[]; sensitive: boolean };

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

const POS = /\b(positive|positivo|positiva|pozitif|came back positive|tested positive)\b/;
const NEG = /\b(negative|negativo|negativa|negatif)\b/;
const INV = /\b(invalid|invalido|invalida|envalid|no line showed|no salio la linea)\b/;
const REACT = /\b(reactive|reactivo|reactiva|reyaktif)\b/;
const TESTISH = /\b(test|tested|testing|tests|prueba|pruebas|examen|tes|teste|rezilta|result|results|resultado|kit|screen|strip|strips|bac|breathalyzer|came back|salio|dio|bay)\b/;
const QUESTION = /^(what|how|why|should|can|could|does|do|is|are|where|que|como|por que|cual|debo|puedo|kisa|kijan|poukisa|eske|ki sa)\b/;
const MINE = /\b(my|i|i'm|im|mine|mi|me|salio|dio|mwen|pa m|m te)\b/;

/** "non-reactive", "no reactiva", "pa reyaktif": a negative HIV/syphilis result. Checked before REACT. */
const NONREACT = /\b(non[- ]?reactive|not reactive|no reactiv[oa]s?|pa reyaktif)\b/;
/** "not positive", "no negativo", "pa pozitif": unclear, so the person taps the result on the screen. */
const NOTWORD = /\b(not|no|pa) (positive|negative|positivo|positiva|negativo|negativa|pozitif|negatif)\b/;

function wordIn(s: string): ResultWord | null {
  if (INV.test(s)) return 'Invalid';
  if (NONREACT.test(s)) return 'Negative';
  if (NOTWORD.test(s)) return null;
  if (REACT.test(s)) return 'Reactive';
  if (NEG.test(s)) return 'Negative';
  if (POS.test(s)) return 'Positive';
  return null;
}

/** Any home test named in a part of the message (so one test never takes another test's result). */
const TESTNAME =
  /\b(covid|covid-19|covid19|coronavirus|kovid|flu|influenza|gripe|grip|rsv|vrs|vsr|hiv|vih|oraquick|syphilis|sifilis|chlamydia|clamidia|gonorr\w*|trichomon\w*|pregnan\w*|embaraz\w*|gwoses|ansent|ovulat\w*|ovulaci\w*|ovilasyon|lh|fentan\w*|drug|drogas?|dwog|ketones?|cetonas?|keton|fit|colon|stool|heces)\b/;

/**
 * The result word for the test `re` names: from its own part of the message; else the one word said in a part
 * that names no other test ("my HIV test came back. It was negative."); else null (unclear: tap it on the screen).
 */
function ownWord(s: string, re: RegExp): ResultWord | null {
  const all = clauses(s);
  for (const c of all)
    if (re.test(c)) {
      const w = wordIn(c);
      if (w || NOTWORD.test(c)) return w;
    }
  const rest = all.filter((c) => !re.test(c) && (wordIn(c) || NOTWORD.test(c)));
  if (rest.some((c) => TESTNAME.test(c) || NOTWORD.test(c))) return null;
  const ws = new Set(rest.map(wordIn));
  return ws.size === 1 ? [...ws][0] : null;
}

const DRUGS: [RegExp, string][] = [
  [/\b(thc|marijuana|cannabis|weed|pot|mariguana|marihuana|mariwana)\b/, 'u-drug-thc'],
  [/\b(cocaine|cocaina|kokayin|coke)\b/, 'u-drug-cocaine'],
  [/\b(opiates?|opiaceos?|morphine|morfina|heroin|heroina)\b/, 'u-drug-opiates'],
  [/\b(methamphetamine|meth|metanfetamina)\b/, 'u-drug-methamphetamine'],
  [/\b(amphetamines?|anfetaminas?|adderall)\b/, 'u-drug-amphetamine'],
  [/\b(benzodiazepines?|benzos?|benzodiazepinas?|xanax)\b/, 'u-drug-benzodiazepines'],
  [/\b(oxycodone|oxicodona|oxy)\b/, 'u-drug-oxycodone'],
  [/\b(mdma|ecstasy|extasis|molly)\b/, 'u-drug-mdma'],
  [/\b(pcp|phencyclidine)\b/, 'u-drug-pcp'],
  [/\b(barbiturates?|barbituricos?)\b/, 'u-drug-barbiturates'],
  [/\b(methadone|metadona)\b/, 'u-drug-methadone'],
  [/\b(buprenorphine|buprenorfina|suboxone)\b/, 'u-drug-buprenorphine'],
  [/\b(tricyclics?|triciclicos?)\b/, 'u-drug-tricyclics'],
  [/\b(propoxyphene)\b/, 'u-drug-propoxyphene'],
];

/** Split into parts that each carry their own result ("covid positive, flu negative"). */
const clauses = (s: string) => s.split(/[,.;:]| and | but | y | pero | e | men | ak /).map((x) => x.trim()).filter(Boolean);

/** For each part naming something, its own result word, else the only word said in the whole message. */
function perThing(s: string, hits: (part: string) => string[]): { id: string; word: ResultWord }[] {
  const all = clauses(s);
  const words = new Set(all.map(wordIn).filter(Boolean));
  const only = words.size === 1 ? [...words][0]! : null;
  const out = new Map<string, ResultWord>();
  for (const c of all)
    for (const id of hits(c)) {
      const w = wordIn(c) ?? only;
      if (w && !out.has(id)) out.set(id, w);
    }
  return [...out].map(([id, word]) => ({ id, word }));
}

/**
 * A home test result said in chat, or null. Needs a test word and a result word (or a BAC number), and is
 * not a general question ("what does a positive covid test mean?") unless it says it is theirs.
 */
export function homeTestSaid(text: string): HomeSaid | null {
  const s = ` ${fold(text).replace(/[¿?¡!]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  const plain = s.trim();
  if (QUESTION.test(plain) && !MINE.test(plain)) return null;
  if (/\?/.test(text) && !MINE.test(plain)) return null;
  // A sensitive test named with an unclear result still answers here (then-what, open the screen), never the AI.
  const mk = (test: HomeTestId, rows: HomeSaid['rows']): HomeSaid | null => {
    const sensitive = !!getHomeTest(test)?.sensitive;
    return rows.length || test === 'uti' || sensitive ? { test, rows, sensitive } : null;
  };

  // Breath alcohol: a number, not a word.
  if (/\b(bac|breathalyzer|breath alcohol|alcohol en el aliento|alcoholemia|alkol)\b/.test(s)) {
    const m = /(\d?[.,]\d{1,3})/.exec(s);
    const n = m ? parseBac(m[1]) : null;
    return n == null ? null : mk('alcohol', [{ id: 'br-breath-alcohol', value: String(n) }]);
  }
  // Urine ketone strips: a level word, not positive/negative (en, es, ht). Checked before the test words.
  const KETO = /\b(ketone|ketones|ketonas?|cetonas?|keton|ketonn)\b/;
  if (KETO.test(s)) {
    const part = ` ${clauses(s).find((c) => KETO.test(c)) ?? s} `;
    const lvl: [RegExp, ResultWord][] = [
      [/\b(large|high|lots|altas?|altos?|muchas?|grande|anpil|gwo|wo)\b/, 'Large'],
      [/\b(moderate|medium|moderadas?|moderados?|medianas?|modere|mwayen)\b/, 'Moderate'],
      [/\b(small|low|few|pocas?|bajas?|pequenas?|ti kras|piti|ba)\b/, 'Small'],
      [/\b(trace|traces|trazas?|rastros?|tras)\b/, 'Trace'],
      [/\b(negative|none|no ketones|negativas?|negativo|ninguna|sin cetonas|negatif|pa genyen)\b/, 'Negative'],
    ];
    const hit = lvl.find(([re]) => re.test(part));
    return hit ? mk('ketones', [{ id: 'u-ketones', value: hit[1] }]) : null;
  }
  // Pregnancy, said the way people say it: "not pregnant", "two lines", "embarazada", "ansent". Only with a test word.
  const PREG = /\b(pregnan\w*|embarazad[ao]|embarazo|gwoses|ansent)\b/;
  const LINES = /\b(two lines|2 lines|dos lineas|de liy|one line|1 line|una linea|yon sel liy)\b/;
  const otherTest = TESTNAME.test(s.replace(/\b(pregnan\w*|embaraz\w*|gwoses|ansent)\b/g, ' '));
  if (!otherTest && ((PREG.test(s) && TESTISH.test(s)) || (LINES.test(s) && /pregnan|embaraz|gwoses|ansent/.test(s)))) {
    const part = ` ${clauses(s).find((c) => PREG.test(c) || LINES.test(c)) ?? s} `;
    const no = /\b(not pregnant|no (estoy |esta )?embarazada|pa ansent|one line|1 line|una linea|yon sel liy)\b/.test(part);
    const yes = !no && /\b(pregnant|embarazada|ansent|two lines|2 lines|dos lineas|de liy)\b/.test(part);
    const w = no ? 'Negative' : yes ? 'Positive' : ownWord(s, PREG);
    return mk('pregnancy', w ? [{ id: 'u-urine-pregnancy-test', value: w === 'Reactive' ? 'Positive' : w }] : []);
  }
  if (!TESTISH.test(s) || (!wordIn(s) && !NOTWORD.test(s))) return null;
  const val = (w: ResultWord | null) => (w === 'Reactive' ? 'Positive' : w);
  const row = (id: string, w: ResultWord | null) => (w ? [{ id, value: w }] : []);

  if (/fentan/.test(s)) {
    // A strip or a pill is a product check: answered here and private, never sent to the AI.
    if (/\b(strip|strips|tira|tiras|pill|pills|pastilla|powder|polvo|vape|sample|muestra|product|producto|edible|surface|bandlet)\b/.test(s)) return mk('productcheck', []);
    return mk('fentanyl', row('u-fentanyl', val(ownWord(s, /fentan/))));
  }
  if (/\bhiv\b|\bvih\b|oraquick/.test(s)) {
    const w = ownWord(s, /\bhiv\b|\bvih\b|oraquick/);
    return mk('hiv', row('hiv-1-2-oral-antibody', w === 'Positive' ? 'Reactive' : w));
  }
  const drugTest = /drug (test|screen)|prueba de drogas?|antidoping|tes dwog|\bpanel\b/.test(s);
  const named = DRUGS.some(([re]) => re.test(s));
  if (drugTest || (named && TESTISH.test(s))) {
    const rows = perThing(s, (c) => DRUGS.filter(([re]) => re.test(c)).map(([, id]) => id));
    const any = wordIn(s);
    if (!rows.length && any) rows.push({ id: 'u-urine-drug-screen', word: any });
    return mk('drugs', rows.map((r) => ({ id: r.id, value: r.word === 'Reactive' ? 'Positive' : r.word })));
  }

  const covid = /\b(covid|covid-19|covid19|coronavirus|kovid)\b/.test(s);
  const flu = /\b(flu|influenza|gripe|grip)\b/.test(s);
  const rsv = /\b(rsv|vrs|vsr)\b/.test(s);
  if (covid || flu || rsv) {
    const rows = perThing(s, (c) => {
      const ids: string[] = [];
      if (/\b(covid|covid-19|covid19|coronavirus|kovid)\b/.test(c)) ids.push('sw-covid-19');
      if (/\b(flu|influenza|gripe|grip) ?a\b/.test(c)) ids.push('sw-influenza-a-antigen');
      if (/\b(flu|influenza|gripe|grip) ?b\b/.test(c)) ids.push('sw-influenza-b-antigen');
      if (/\b(flu|influenza|gripe|grip)\b(?! ?[ab]\b)/.test(c)) ids.push('sw-influenza-a-b');
      if (/\b(rsv|vrs|vsr)\b/.test(c)) ids.push('sw-rsv');
      return ids;
    }).map((r) => ({ id: r.id, value: r.word === 'Reactive' ? 'Positive' : r.word }));
    return mk(rsv ? 'rsvcombo' : flu ? 'covidflu' : 'covid', rows);
  }
  const one = (test: HomeTestId, id: string, re: RegExp) => mk(test, row(id, val(ownWord(s, re))));
  if (/syphilis|sifilis/.test(s)) return one('syphilis', 'syphilis', /syphilis|sifilis/);
  if (/chlamydia|clamidia|gonorr|trichomon/.test(s)) {
    const rows = perThing(s, (c) => [
      ...(/chlamydia|clamidia/.test(c) ? ['u-chlamydia-home'] : []),
      ...(/gonorr/.test(c) ? ['u-gonorrhea-home'] : []),
      ...(/trichomon/.test(c) ? ['u-trichomonas'] : []),
    ]);
    return mk('stipanel', rows.map((r) => ({ id: r.id, value: r.word === 'Reactive' ? 'Positive' : r.word })));
  }
  if (/pregnan|embaraz|gwoses|ansent/.test(s)) return one('pregnancy', 'u-urine-pregnancy-test', /pregnan|embaraz|gwoses|ansent/);
  if (/ovulat|ovulaci|ovilasyon|\blh\b/.test(s)) return one('ovulation', 'lh', /ovulat|ovulaci|ovilasyon|\blh\b/);
  if (/colon|colorectal|\bfit test\b|prueba fit|stool|heces|poupou/.test(s)) return one('fit', 'st-fit', /colon|colorectal|\bfit\b|stool|heces|poupou/);
  if (/\buti\b|urinary|infeccion de orina|enfeksyon pipi|bladder/.test(s)) return mk('uti', []);
  return null;
}

/** The rows a chat message offers, as the screen would save them (Invalid stays Invalid). */
export function saidPicks(h: HomeSaid): Record<string, string> {
  return Object.fromEntries(h.rows.map((r) => [r.id, r.value]));
}

/* ------------------------------ home devices ------------------------------ */

export type TempUnit = 'F' | 'C';
/** A device number as a reading row (vitals): plain number typed, the unit is fixed or switched, never typed. */
export type DeviceRow = { name: string; value: string; unit: string };
const num = (raw: string) => {
  const s = raw.trim().replace(',', '.');
  return /^\d{1,3}(\.\d)?$/.test(s) ? parseFloat(s) : null;
};
/**
 * The reading a home device showed, or null when it can't be one (a misread digit, the wrong unit).
 * Oxygen 50–100 %; peak flow 50–900 L/min; temperature 90–110 °F or 32–43.5 °C, saved in °F like vitals-kit.
 * Blood pressure goes through the meter screen (two numbers, the same checks as the cuff photo).
 */
export function deviceRow(kind: 'oxygen' | 'peakflow' | 'temp', raw: string, unit: TempUnit = 'F'): DeviceRow | null {
  const n = num(raw);
  if (n == null) return null;
  if (kind === 'oxygen') return n >= 50 && n <= 100 && Number.isInteger(n) ? { name: 'Oxygen level', value: String(n), unit: '%' } : null;
  if (kind === 'peakflow') return n >= 50 && n <= 900 && Number.isInteger(n) ? { name: 'Peak flow', value: String(n), unit: 'L/min' } : null;
  const f = unit === 'C' ? (n >= 32 && n <= 43.5 ? n * 1.8 + 32 : null) : n >= 90 && n <= 110 ? n : null;
  return f == null ? null : { name: 'Temperature', value: String(Math.round(f * 10) / 10), unit: '°F' };
}

/* ------------------------------ after a save ------------------------------ */

/**
 * What the screen repeats right after a save: the test's "Then what?" (`then`) and the 911 button (`call`).
 * Call: large ketones, blood sugar under 70 or over 300, fentanyl found (in a person or a product), any breath
 * alcohol, oxygen under 92, temperature 103 °F or more. Water and radon show "Then what?" only when there is a problem.
 */
export function afterSave(test: HomeTest, saved: { picks?: Record<string, string>; fact?: FactInput; reading?: DeviceRow | null }): { then: boolean; call: boolean } {
  const p = saved.picks ?? {};
  const n = (v: string | undefined) => (v == null ? NaN : parseFloat(v.replace(',', '.')));
  if (test.fact) {
    const f = saved.fact;
    if (!f || test.notMedical) return { then: false, call: false };
    if (f.kind === 'water') return { then: waterWarn(f.items), call: false };
    if (f.kind === 'radon') return { then: (parseRadon(f.value) ?? 0) >= RADON_ACTION, call: false };
    if (f.kind === 'product') return { then: true, call: f.substance === 'fentanyl' && f.word === 'Positive' };
    return { then: false, call: false };
  }
  if (test.reading) {
    const r = saved.reading;
    const v = r ? parseFloat(r.value) : NaN;
    return { then: true, call: !!r && ((r.name === 'Oxygen level' && v < 92) || (r.name === 'Temperature' && v >= 103)) };
  }
  const sugar = n(p.glucose);
  const call =
    p['u-ketones'] === 'Large' ||
    sugar < 70 ||
    sugar > 300 ||
    p['u-fentanyl'] === 'Positive' ||
    (p['br-breath-alcohol'] != null && p['br-breath-alcohol'].trim() !== '');
  return { then: true, call };
}
