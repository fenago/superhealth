/**
 * Day-one answers without the AI (chat.ts fromRecords). Before the phone AI is downloaded, or when it is off or fails,
 * three kinds of typed question still get a real answer from code the app already has:
 *
 * 1. A medicine's cost said by what it is for ("my blood pressure pill costs $60"): the person's own saved medicine
 *    for that, found through the drug families in kb/vocab.ts CLASS_WORDS, then the usual price lookup.
 * 2. A lab number ("My A1C came back 7.2"): where it sits against the usual range (data/ranges.ts), or against the
 *    range on their own report when that same result is saved (record-tools.ts checkResultRange), with a range bar.
 *    Never a diagnosis: in, above or below the usual range, then "talk to your doctor".
 * 3. Feeling sick now ("I have a fever, where should I go"): Where to go. Red flags are answered by chat.ts first.
 *
 * Pure parsing here (scripts/chat-selftest.ts); the words are in i18n/voice.ts.
 */
import { RANGES, positionOf, toCanonical, urgentFor, type RangeKey } from '@/data/ranges';
import { CLASS_WORDS, genericName } from '@/lib/kb/vocab';
import { normFor } from '@/lib/number-meaning';
import { checkResultRange, type RangeRow } from '@/lib/record-tools';
import { fold, routeWords } from '@/lib/route-words';

/* ---------------- 1. "my blood pressure pill costs $60" ---------------- */

const cls = (...keys: string[]) => keys.flatMap((k) => CLASS_WORDS[k] ?? []);
/** What a medicine is for, in everyday words (folded: no accents), and the medicines that treat it. */
const TOPICS: { re: RegExp; members: string[] }[] = [
  {
    re: /\b(blood pressure|pressure|bp|hypertension|high blood|presion|presion arterial|tension|tansyon|presyon)\b/,
    members: [...cls('ace inhibitor', 'arb', 'blood pressure medicine'), 'amlodipine', 'nifedipine', 'diltiazem', 'verapamil', 'chlorthalidone', 'atenolol', 'carvedilol', 'bisoprolol', 'nebivolol', 'labetalol', 'propranolol', 'clonidine', 'hydralazine', 'spironolactone', 'triamterene', 'olmesartan', 'irbesartan'],
  },
  {
    re: /\b(sugar|diabetes|diabetic|glucose|azucar|sik|dyabet)\b/,
    members: [...cls('diabetes medicine', 'insulin'), 'glimepiride', 'glyburide', 'pioglitazone', 'dapagliflozin', 'canagliflozin', 'liraglutide', 'dulaglutide', 'tirzepatide', 'linagliptin'],
  },
  { re: /\b(cholesterol|colesterol|kolestewol|lipids?|statins?)\b/, members: [...cls('statin', 'cholesterol medicine'), 'fenofibrate', 'gemfibrozil'] },
  { re: /\b(thyroid|tiroides|tiwoyid)\b/, members: cls('thyroid medicine') },
  { re: /\b(blood thinners?|anticoagulants?|anticoagulante|antikoagilan)\b/, members: cls('blood thinner') },
  { re: /\b(water pills?|diuretics?|diuretico|pastilla de agua)\b/, members: cls('water pill') },
  { re: /\b(inhalers?|asthma|asma|opresyon|copd|breathing)\b/, members: [...cls('inhaler'), 'montelukast', 'tiotropium'] },
  { re: /\b(gout|gota)\b/, members: cls('gout medicine') },
  { re: /\b(acid|heartburn|reflux|acidez|ulcer)\b/, members: ['omeprazole', 'pantoprazole', 'esomeprazole', 'lansoprazole', 'rabeprazole', 'famotidine'] },
];
/** Words that make it about a medicine (a "blood pressure check" that costs $40 is not). */
const MED_WORD = /\b(pills?|medicines?|medication|medications|meds?|prescriptions?|refills?|tablets?|drugs?|rx|inhalers?|insulin|statins?|water pills?|blood thinners?|pastillas?|medicinas?|medicamentos?|remedios?|receta|grenn|medikaman|renmed)\b/;
const PRICE_WORD = /\b(cost|costs|costing|price|prices|priced|pay|paying|paid|afford|expensive|cheap|cheaper|cheapest|cuesta|cuestan|costo|precio|precios|caro|cara|pagar|pago|barato|barata|koute|pri|cher|peye|bon mache)\b/;

/** "$60", "60 dollars", "60 dolares": what they pay now, or null. */
export function paidAmount(text: string): number | null {
  const m = /\$\s?(\d+(?:[.,]\d{1,2})?)|\b(\d+(?:[.,]\d{1,2})?)\s*(?:dollars?|dolares|dolar|dola|bucks)\b/i.exec(text);
  const v = m ? Number((m[1] ?? m[2]).replace(',', '.')) : NaN;
  return Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * A cost question that names what the medicine is for, and the person's own saved medicines for it
 * (`meds` as saved, "Losartan 50 mg"). Null when it isn't one; an empty list when none of theirs fits.
 */
export function medsForCost(text: string, meds: readonly string[]): string[] | null {
  const t = fold(text);
  if (!(PRICE_WORD.test(t) || /\$\s?\d/.test(text)) || !MED_WORD.test(t)) return null;
  const topics = TOPICS.filter((x) => x.re.test(t));
  if (!topics.length) return null;
  const members = new Set(topics.flatMap((x) => x.members.map(fold)));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of meds) {
    const g = fold(genericName(m));
    const hit = members.has(g) || [...members].some((x) => fold(m).split(' ').includes(x));
    if (hit && !seen.has(g)) {
      seen.add(g);
      out.push(m);
    }
  }
  return out;
}

/* ---------------- 2. "My A1C came back 7.2, what does that mean?" ---------------- */

/** Test names, most specific first (A1c before hemoglobin, LDL and HDL before cholesterol). Folded text. */
const LAB_NAMES: [RegExp, RangeKey, string][] = [
  [/\b(hemoglobin a1c|hemoglobina a1c|hba1c|a1c|a1 c|a 1 c)\b/, 'a1c', 'A1c'],
  [/\b(ldl)\b/, 'ldl', 'LDL cholesterol'],
  [/\b(hdl)\b/, 'hdl', 'HDL cholesterol'],
  [/\b(triglycerides?|trigliceridos|trigliserid)\b/, 'tg', 'Triglycerides'],
  [/\b(total cholesterol|cholesterol|colesterol|kolestewol)\b/, 'chol', 'Total cholesterol'],
  [/\b(egfr|gfr|kidney function)\b/, 'egfr', 'eGFR'],
  [/\b(tsh|thyroid)\b/, 'tsh', 'TSH'],
  [/\b(vitamin d3?|vitamina d|vitamin d 25)\b/, 'vitd', 'Vitamin D'],
  [/\b(vitamin b12|b12|b 12)\b/, 'b12', 'Vitamin B12'],
  [/\b(potassium|potasio|potasyom)\b/, 'k', 'Potassium'],
  [/\b(sodium|sodio)\b/, 'na', 'Sodium'],
  [/\b(hemoglobin|hemoglobina|hgb)\b/, 'hgb', 'Hemoglobin'],
  [/\b(fasting glucose|fasting sugar|fasting blood sugar|glucose|blood sugar|sugar|glucosa|azucar|sik)\b/, 'glu', 'Blood sugar'],
];

export type LabAsk = { key: RangeKey; test: string; value: number; unit: string; usual: [number, number]; fasting?: boolean };

/** The test and the number in a question ("my a1c came back 7.2"), in the test's usual unit. Null when not both. */
export function labInQuestion(text: string): LabAsk | null {
  const raw = text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const t = fold(text);
  const hit = LAB_NAMES.find(([re]) => re.test(t));
  if (!hit) return null;
  const [re, key, test] = hit;
  // The number, once the test's own digits ("A1c", "B12", "D3") are out of the way. "7,2" is 7.2.
  const rest = raw.replace(new RegExp(re.source.replace(/ /g, '\\s*'), 'g'), ' ').replace(/\b(a1c|b12|d3|25-?oh)\b/g, ' ');
  const nums = [...rest.matchAll(/(?<![\d/])(\d+(?:[.,]\d+)?)(?!\s*(?:years?|yrs?|months?|weeks?|days?|anos?|meses|semanas|dias|ane|mwa|jou|\/|-\d))/g)]
    .map((m) => Number(m[1].replace(',', '.')))
    .filter((n) => Number.isFinite(n) && !(Number.isInteger(n) && n >= 1900 && n <= 2100));
  if (!nums.length) return null;
  const r = RANGES[key];
  const alt = r.alt?.find((a) => raw.includes(a.unit.toLowerCase().replace('µ', 'u')) || raw.includes(a.unit.toLowerCase()));
  const value = alt ? toCanonical(key, nums[0], alt.unit) : nums[0];
  if (value == null || value < r.sane[0] || value > r.sane[1]) return null;
  // A sugar on a meter is not a fasting lab: the usual range depends on whether they had eaten (number-meaning.ts).
  if (key === 'glu') {
    const fasting = /\b(fasting|ayunas|ajen|a jen)\b/.test(t);
    const n = normFor('sugar', {}, fasting ? 'fasting' : '');
    return { key, test, value, unit: r.unit, usual: [n?.lo ?? 70, n?.hi ?? (fasting ? 99 : 139)], fasting };
  }
  return { key, test, value: Math.round(value * 10 ** r.dp) / 10 ** r.dp, unit: r.unit, usual: r.usual };
}

const MEANING = /\b(mean|means|meaning|normal|high|low|bad|good|ok|okay|fine|worried|worry|significa|alto|alta|bajo|baja|malo|bien|preocup\w*|vle di|nomal|wo|ba|bon|move)\b/;
/**
 * "What does my A1c mean?" with no number: their newest saved result for that test, when it is in the usual unit.
 * Only for meaning questions ("when is my next A1c due" is not one).
 */
export function labFromSaved(text: string, labs: readonly RangeRow[]): LabAsk | null {
  const t = fold(text);
  const hit = LAB_NAMES.find(([re]) => re.test(t));
  if (!hit || !MEANING.test(t)) return null;
  const [, key, test] = hit;
  if (key === 'glu') return null; // a saved sugar's fasting state isn't known
  const r = RANGES[key];
  const saved = checkResultRange(test, labs, { aliases: [key, ...(key === 'a1c' ? ['Hemoglobin A1c', 'HbA1c'] : [])] });
  if (!saved.found || typeof saved.value !== 'number') return null;
  if (saved.unit && fold(saved.unit).replace(/\s/g, '') !== fold(r.unit).replace(/\s/g, '')) return null;
  return { key, test, value: saved.value, unit: r.unit, usual: r.usual };
}

export type LabSay = {
  ask: LabAsk;
  position: 'above' | 'below' | 'inside';
  /** The range the position comes from: the report's own (that same result is saved) or the usual one. */
  from: 'report' | 'usual';
  range: string;
  source: string;
  /** Their saved result before this one, to say up or down. */
  before?: { value: number; date: string | null };
  urgent?: { level: 'now' | 'today'; msg: string };
  higherIsBetter: boolean;
};

/** Where the number sits, worked out in code. `labs` are their saved results (may be empty). */
export function labPosition(ask: LabAsk, labs: readonly RangeRow[]): LabSay {
  const r = RANGES[ask.key];
  const unit = ask.unit === '%' ? '%' : ` ${ask.unit}`;
  const saved = checkResultRange(ask.test, labs, { aliases: [r.key, ...(ask.key === 'a1c' ? ['Hemoglobin A1c', 'HbA1c'] : [])] });
  const same = saved.found && typeof saved.value === 'number' && Math.abs(saved.value - ask.value) < 1e-6 && saved.position && saved.position !== 'no range to compare';
  const pos = positionOf(ask.key, ask.value);
  const usualPos = ask.key === 'glu' ? (ask.value < ask.usual[0] ? 'below' : ask.value > ask.usual[1] ? 'above' : 'inside') : pos === 'in' ? 'inside' : pos;
  const prior = saved.found && typeof saved.value === 'number' ? (same ? saved.previous : { value: saved.value, date: saved.date ?? null }) : undefined;
  const before = prior && typeof prior.value === 'number' ? { value: prior.value, date: prior.date && prior.date !== 'date not saved' ? prior.date : null } : undefined;
  const u = urgentFor(ask.key, ask.value);
  return {
    ask,
    position: same ? (saved.position as LabSay['position']) : usualPos,
    from: same ? 'report' : 'usual',
    range: same ? String(saved.range) : `${ask.usual[0]}–${ask.usual[1]}${unit}`,
    source: ask.key === 'glu' ? (ask.fasting ? 'American Diabetes Association (fasting)' : 'American Diabetes Association') : r.source,
    before,
    ...(u ? { urgent: { level: u.level, msg: u.msg } } : {}),
    higherIsBetter: !!r.higherIsBetter,
  };
}

/** The ```range block the chat draws as a bar (components/charts.tsx RangeGauge). */
export const rangeBlock = (s: LabSay, title: string) =>
  '```range\n' + JSON.stringify({ title, value: s.ask.value, unit: s.ask.unit, usual: s.ask.usual, source: s.source, from: 'app-ranges' }) + '\n```';

/* ---------------- 3. sick now ---------------- */

const WHERE = /\b(where (should|do|can) i go|where to go|urgent care|emergency room|go to the er|walk in clinic|donde (debo |puedo )?ir|a donde voy|urgencias|sala de emergencia|ki kote (pou )?m (ta )?(dwe )?ale|kote pou m ale|ijans)\b/;
/** Feeling sick now, or asking where to go for it. */
export function isSickNow(text: string, meds: readonly string[] = []): boolean {
  const t = fold(text);
  if (WHERE.test(t)) return true;
  // Symptom words (route-words.ts), but not a question about a test, a price or a medicine's side effect.
  const r = routeWords(text, { meds: [...meds] });
  return r[0]?.kind === 'triage' && !/\b(side effects?|efectos? secundarios?|efe segonde|cost|price|precio)\b/.test(t);
}
