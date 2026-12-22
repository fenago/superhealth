/**
 * Food label check (owner, Dec 2026: "I took a picture of tuna fish … it just gave me a generic response"). A Nutrition
 * Facts panel and its ingredients, read by code and checked by code against the person's own record: conditions,
 * medicines, allergies, labs, readings and saved preferences. The AI only adds a few sentences on top.
 *
 * - Reading: `parseLabelText` reads the phone's own text reading (OCR) of a panel ("Sodium 230mg 10%", "Incl. 2g Added
 *   Sugars", "Servings Per Container about 2"); `labelFromAI` takes the AI's JSON; `mergeLabel` keeps the code's
 *   numbers and lets the AI fill gaps. `labelFromWords` reads numbers typed in the chat.
 * - Checking: `analyzeFood` → allergy and medicine alerts first, a one-line verdict for this person, bars as a share of
 *   their own daily limits, the diabetes view (deepest: carbs per serving and per container, the meal frame, their A1c,
 *   readings and medicines, what slows the rise, label claims, their own after-meal pattern), the rest of the details,
 *   "What's in it" (seed oils, additives), better choices (cheapest first) and links.
 * - The graph: the scanned product and "I ate this" are loose facts (food:label, food:ate); an "I ate this" and a blood
 *   sugar reading 1–3 hours later are linked ('mentions'). "I avoid seed oils" is a preference fact (eat:noseedoil).
 *
 * Never a diagnosis, never "safe" or "unsafe", never "stop" or "change" a medicine, no fear words. Pure except the
 * storage functions at the end, which load the database lazily. Tests: scripts/food-label-selftest.ts.
 * Words: i18n/food.ts. Data: data/food-label.ts.
 */
import type { MessageKey, Vars } from '@/i18n';
import * as D from '@/data/food-label';
import { WAY_TEXT, WAYS, type Way } from '@/data/sugar-foods';
import { ketoCautions, sugarMedKind, sugarWhy, wayFromFacts, type SugarCondition, type SugarLab } from '@/lib/sugar-foods';
import { clockText, inEatingWindow, planFromFacts, STYLE_DEFAULTS, type EatingStyle } from '@/lib/diabetes-plan';

type T = (key: MessageKey, vars?: Vars) => string;

/* ============================== the label ============================== */

export type FoodLabel = {
  name?: string;
  brand?: string;
  serving?: string;
  servingG?: number;
  servingMl?: number;
  servings?: number;
  servingsAbout?: boolean;
  calories?: number;
  fat?: number;
  satFat?: number;
  transFat?: number;
  cholesterol?: number;
  sodium?: number;
  carbs?: number;
  fiber?: number;
  sugars?: number;
  addedSugars?: number;
  sugarAlcohols?: number;
  protein?: number;
  potassium?: number;
  phosphorus?: number;
  vitD?: number;
  calcium?: number;
  iron?: number;
  ingredients?: string;
  contains?: string;
  /** Words on the package like "no sugar added", "keto", "sugar free". */
  claims?: string[];
  /** Only the front of the package was in the photo. */
  frontOnly?: boolean;
};
export const NUMBER_KEYS = ['calories', 'fat', 'satFat', 'transFat', 'cholesterol', 'sodium', 'carbs', 'fiber', 'sugars', 'addedSugars', 'sugarAlcohols', 'protein', 'potassium', 'phosphorus', 'vitD', 'calcium', 'iron'] as const;
type NumKey = (typeof NUMBER_KEYS)[number];

export const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’‘`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

/** A number as printed: "230", "7.5", "7,5", "<1" and "less than 1" (counted as 0.5), "O" read for 0. */
const toNum = (s: string | undefined): number | undefined => {
  if (s == null) return undefined;
  const v = s.trim().toLowerCase();
  if (/^(<|less than|menos de)/.test(v)) return 0.5;
  const n = parseFloat(v.replace(/^o$/, '0').replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
};

const NUM = String.raw`(<\s*\d+(?:[.,]\d+)?|less than \d+(?:[.,]\d+)?|menos de \d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?|o)`;
const PANEL: { key: NumKey; words: string; unit: string }[] = [
  { key: 'satFat', words: 'saturated fat|sat\\.? fat|grasa saturada|grasas saturadas', unit: 'g' },
  { key: 'transFat', words: 'trans fat|trans|grasa trans|grasas trans', unit: 'g' },
  { key: 'fat', words: 'total fat|fat|grasa total|grasas totales|grasa', unit: 'g' },
  { key: 'cholesterol', words: 'cholesterol|cholest\\.?|colesterol', unit: 'mg' },
  { key: 'sodium', words: 'sodium|sodio', unit: 'mg' },
  { key: 'fiber', words: 'dietary fiber|fiber|fibre|fibra dietetica|fibra', unit: 'g' },
  { key: 'sugarAlcohols', words: 'sugar alcohols?|polyols|alcoholes de azucar|polialcoholes', unit: 'g' },
  { key: 'carbs', words: 'total carbohydrates?|total carb\\.?|carbohydrates?|total carbs|carbs|carbohidratos totales|carbohidratos|carbohidrato total|carbohidrato', unit: 'g' },
  { key: 'protein', words: 'protein|proteinas?', unit: 'g' },
  { key: 'potassium', words: 'potassium|potasio', unit: 'mg' },
  { key: 'phosphorus', words: 'phosphorus|fosforo', unit: 'mg' },
  { key: 'calcium', words: 'calcium|calcio', unit: 'mg' },
  { key: 'iron', words: 'iron|hierro', unit: 'mg' },
  { key: 'vitD', words: 'vitamin d|vitamina d', unit: 'mcg' },
];

/** Every "word number unit" match, with where it starts. */
function all(text: string, words: string, unit: string): { n: number; at: number; before: string }[] {
  const re = new RegExp(String.raw`\b(?:${words})\b\s*[:.]?\s*${NUM}\s*(${unit}|m?g|mcg|ug)\b`, 'g');
  const out: { n: number; at: number; before: string }[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const n = toNum(m[1]);
    if (n != null) out.push({ n, at: m.index, before: text.slice(Math.max(0, m.index - 12), m.index) });
  }
  return out;
}

/**
 * The numbers on a Nutrition Facts panel, from the phone's text reading. Only what is printed; nothing guessed.
 * Each panel line is matched at most once, and "Saturated Fat" is never read as "Total Fat".
 */
export function parseLabelText(raw: string): FoodLabel {
  const text = fold(raw)
    .replace(/\b0\s*([a-z])/g, '0 $1')
    .replace(/(\d)\s*o\b/g, '$10')
    .replace(/\bo\s*(m?g)\b/g, '0$1');
  const out: FoodLabel = {};
  const taken: number[] = [];
  for (const p of PANEL) {
    const hits = all(text, p.words, p.unit).filter((h) => {
      if (taken.includes(h.at)) return false;
      if (p.key === 'fat' && /(saturated|trans|sat\.?|saturada|saturadas)\s*$/.test(h.before)) return false;
      if (p.key === 'carbs' && /sugar\s*$/.test(h.before)) return false;
      if (p.key === 'transFat' && /\b(fatty acids)\s*$/.test(h.before)) return false;
      return true;
    });
    const h = hits[0];
    if (h) {
      out[p.key] = h.n;
      taken.push(h.at);
    }
  }
  // Sugars: "Total Sugars 12g", old labels "Sugars 12g", never "Added Sugars" or "Sugar Alcohols".
  const sugars = all(text, 'total sugars|sugars|azucares totales|azucares', 'g').filter((h) => !/(added|incl\.?|includes|anadidos|added)\s*$/.test(h.before) && !/^\s*alcohol/.test(text.slice(h.at + 6, h.at + 16)));
  if (sugars[0]) out.sugars = sugars[0].n;
  // Added sugars: "Incl. 2g Added Sugars", "Includes 2 g Added Sugars", "Added Sugars 2g", "Incluye 2 g de azúcares añadidos".
  const add = new RegExp(String.raw`\b(?:incl\.?|includes|incluye)\s*${NUM}\s*g\s*(?:de\s*)?(?:added sugars?|azucares (?:anadidos|agregados))`).exec(text) ?? new RegExp(String.raw`\b(?:added sugars?|azucares (?:anadidos|agregados))\s*[:.]?\s*${NUM}\s*g\b`).exec(text);
  if (add) out.addedSugars = toNum(add[1]);
  // Calories: the first "Calories 100" (not "Calories from Fat 10").
  const cal = new RegExp(String.raw`\b(?:calories|calorias)\s*[:.]?\s*(\d{1,4})\b`).exec(text);
  if (cal) out.calories = toNum(cal[1]);
  // Servings: "2 servings per container", "Servings Per Container about 2", "about 3.5 servings per container".
  const per1 = /(about|approx\.?|abt\.?|aprox\.?|alrededor de|varies)?\s*(\d+(?:[.,]\d+)?)\s*(?:servings?|porciones|raciones) (?:per|por) (?:container|package|can|bag|box|envase|paquete|lata)/.exec(text);
  const per2 = /(?:servings?|porciones|raciones) (?:per|por) (?:container|package|can|bag|box|envase|paquete|lata)\s*[:.]?\s*(about|approx\.?|abt\.?|aprox\.?|alrededor de)?\s*(\d+(?:[.,]\d+)?)/.exec(text);
  const per = per1 ?? per2;
  if (per) {
    out.servings = toNum(per[2]);
    if (per[1]) out.servingsAbout = true;
  }
  // Serving size: "Serving size 2 oz (56g)", "Tamaño por porción 1/4 taza (56 g)".
  const size = /(?:serving size|serv\.? size|tamano (?:por|de la) porcion|porcion)\s*[:.]?\s*([^\n]{1,40}?)\s*\(?\s*(\d+(?:[.,]\d+)?)\s*(g|ml)\s*\)?/.exec(text);
  if (size) {
    out.serving = `${size[1].trim()} (${size[2]}${size[3]})`.replace(/^\(/, '').trim();
    if (size[3] === 'g') out.servingG = toNum(size[2]);
    else out.servingMl = toNum(size[2]);
  }
  // Ingredients, up to the allergen line or the maker's address.
  const ing = /\b(?:ingredients|ingredientes)\s*[:.]\s*([\s\S]+?)(?=\b(?:contains|contiene|may contain|puede contener|distributed|manufactured|made by|packed|elaborado|distribuido|product of|producto de)\b|$)/.exec(text);
  if (ing) out.ingredients = ing[1].replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
  const con = /\b(?:contains|contiene)\s*:\s*([^\n]+?)(?:\.|$)/.exec(text) ?? /(?:^|\n|\.\s)(?:contains|contiene)\s+((?!less\b|menos\b)[a-z ,&]+?)(?:\.|$)/.exec(text);
  if (con) out.contains = con[1].trim();
  const claims = text.match(/\b(no sugar added|no added sugar|sugar free|sugar-free|zero sugar|0g sugar|keto|keto friendly|low carb|diabetic friendly|sin azucar anadida|sin azucar|cero azucar|no salt added|low sodium|reduced sodium|sin sal)\b/g);
  if (claims) out.claims = [...new Set(claims)];
  return out;
}

/** How many panel numbers were read: 3 or more (or "nutrition facts" with 2) means the code can answer alone. */
export const panelCount = (l: FoodLabel) => NUMBER_KEYS.filter((k) => typeof l[k] === 'number').length;
export const looksLikePanel = (raw: string, l: FoodLabel = parseLabelText(raw)) => panelCount(l) >= 3 || (/nutrition facts|informacion nutricional|datos de nutricion/.test(fold(raw)) && panelCount(l) >= 2);

/** The AI's reading (snap JSON data.food), numbers cleaned. */
export function labelFromAI(x: unknown): FoodLabel {
  if (!x || typeof x !== 'object') return {};
  const o = x as Record<string, unknown>;
  const out: FoodLabel = {};
  for (const k of NUMBER_KEYS) {
    const n = toNum(o[k] == null ? undefined : String(o[k]).replace(/[^\d.,<a-z ]/gi, ''));
    if (n != null) out[k] = n;
  }
  for (const k of ['name', 'brand', 'serving', 'ingredients', 'contains'] as const) if (typeof o[k] === 'string' && (o[k] as string).trim()) out[k] = (o[k] as string).trim();
  for (const k of ['servingG', 'servingMl', 'servings'] as const) {
    const n = toNum(o[k] == null ? undefined : String(o[k]));
    if (n != null) out[k] = n;
  }
  if (o.servingsAbout === true) out.servingsAbout = true;
  if (o.frontOnly === true) out.frontOnly = true;
  if (Array.isArray(o.claims)) out.claims = o.claims.filter((c): c is string => typeof c === 'string').map(fold);
  return out;
}

/** The code's reading wins; the AI fills what the code didn't read. */
export function mergeLabel(code: FoodLabel, ai: FoodLabel): FoodLabel {
  const out: FoodLabel = { ...ai };
  for (const [k, v] of Object.entries(code)) if (v != null && v !== '') (out as Record<string, unknown>)[k] = v;
  if (panelCount(out) > 0) delete out.frontOnly;
  return out;
}

/**
 * Numbers typed in the chat: "tuna, sodium 230 mg, carbs 7 g, is this ok for me?". Needs a unit (mg or g), so a lab
 * value ("my potassium is 5.2", "sodium 135 mmol/L", "sugar 180 mg/dL") is never read as food.
 */
export function labelFromWords(text: string): FoodLabel | null {
  const t = fold(text);
  if (/\b(mmol|mg\/dl|mg dl|meq|blood|level|lab|test|my (sodium|potassium|sugar|glucose|cholesterol) (is|was))\b/.test(t)) return null;
  const words: Partial<Record<NumKey, string>> = {
    sodium: 'sodium|salt|sodio|sal', carbs: 'total carbs?|carbs?|carbohydrates?|carbohidratos?|kabonidrat', sugars: 'sugars?|azucar(?:es)?|sik', addedSugars: 'added sugars?|azucar anadida',
    fiber: 'fiber|fibra|fib', protein: 'protein|proteina|pwoteyin', satFat: 'saturated fat|sat fat|grasa saturada', fat: 'fat|grasa|grès', potassium: 'potassium|potasio|potasyòm', cholesterol: 'cholesterol|colesterol', calories: 'calories|calorias|kalori',
  };
  const out: FoodLabel = {};
  for (const [k, w] of Object.entries(words) as [NumKey, string][]) {
    const re = k === 'calories' ? new RegExp(String.raw`\b(?:${w})\s*[:=]?\s*(\d+(?:[.,]\d+)?)\b|(\d+(?:[.,]\d+)?)\s*(?:${w})\b`) : new RegExp(String.raw`\b(?:${w})\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(mg|g|grams?|gramos?)\b|(\d+(?:[.,]\d+)?)\s*(mg|g|grams?|gramos?)\s*(?:of\s*|de\s*)?(?:${w})\b`);
    const m = re.exec(t);
    if (!m) continue;
    const n = toNum(m[1] ?? m[3] ?? m[2]);
    if (n == null) continue;
    if (k === 'sugars' && /\badded\b/.test(t.slice(Math.max(0, m.index - 7), m.index))) continue;
    const unit = (m[2] ?? m[4] ?? '').startsWith('mg') ? 'mg' : 'g';
    out[k] = k === 'sodium' || k === 'potassium' || k === 'cholesterol' ? (unit === 'g' ? n * 1000 : n) : unit === 'mg' ? n / 1000 : n;
  }
  const key = ['sodium', 'carbs', 'sugars', 'addedSugars', 'satFat', 'potassium', 'fat', 'protein', 'fiber'].filter((k) => typeof out[k as NumKey] === 'number');
  if (!key.length) return null;
  const sv = /(\d+(?:[.,]\d+)?)\s*(?:servings?|porciones|posyon)\b/.exec(t);
  if (sv) out.servings = toNum(sv[1]);
  const name = t.split(/[,:;]|\b(?:has|with|tiene|con|sodium|salt|carbs?|sugars?|protein|fat|is|it)\b/)[0].replace(/^(i (have|bought|got|ate|want)|this is|a|an|the|some|my)\s+/, '').trim();
  if (name && name.length <= 40 && !/\d/.test(name) && !/^(is|are|can|should|what|how)$/.test(name)) out.name = name;
  return out;
}
/** A chat message that is a food label (2 numbers, or one number and a "can I eat" / "is this ok" word). */
export function isLabelQuestion(text: string): boolean {
  const l = labelFromWords(text);
  if (!l) return false;
  const n = panelCount(l);
  return n >= 2 || (n === 1 && /\b(ok|okay|good|bad|eat|have|buy|for me|puedo|bueno|comer|mwen ka|bon)\b/.test(fold(text)));
}

/* ============================== the person ============================== */

export type FoodReading = { t: number; kind: 'bp' | 'glucose'; sys?: number; dia?: number; mgdl?: number; id?: string };
export type FoodFact = { id?: string; text: string; tags?: string | null; happened_on?: string | null; created_at?: number };
export type FoodPerson = {
  conditions: SugarCondition[];
  meds: string[];
  /** Saved allergies and sensitivities, their words. */
  allergies: string[];
  age?: number;
  sex?: 'F' | 'M';
  labs: SugarLab[];
  readings: FoodReading[];
  /** Loose facts and other saved text (way of eating, "I avoid seed oils", a carb goal or insulin ratio, meals eaten). */
  facts: FoodFact[];
  /** Other saved text that may hold a carb ratio (medicine directions, memory facts). */
  notes?: string[];
  today: string;
  now: number;
};
export const NO_ONE = (today: string, now = Date.parse(`${today}T12:00:00`)): FoodPerson => ({ conditions: [], meds: [], allergies: [], labs: [], readings: [], facts: [], today, now });

const tagsOf = (raw: string | null | undefined): string[] => {
  try {
    const v = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};

/** "High blood pressure" → "high blood pressure" inside a sentence; "CKD" stays. */
const lowFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
type Flag = keyof typeof D.COND | 'sugar' | 'bpReading' | 'child' | 'eGFRlow';
/** What matters for food, from their record. */
export function flagsOf(p: FoodPerson): { on: Set<Flag>; names: Partial<Record<Flag, string>>; sugarWhy: ReturnType<typeof sugarWhy> } {
  const on = new Set<Flag>();
  const names: Partial<Record<Flag, string>> = {};
  for (const c of p.conditions) {
    if ((c.category ?? 'condition') !== 'condition' && (c.category ?? 'condition') !== 'about') continue;
    if (c.clinical_status === 'resolved') continue;
    const l = fold(c.label);
    for (const k of Object.keys(D.COND) as (keyof typeof D.COND)[]) {
      const code = D.COND_CODE[k];
      if (D.COND[k].test(l) || (c.code && code?.test(c.code))) {
        if (k === 'bp' && /\blow blood pressure|presion baja\b/.test(l)) continue;
        on.add(k);
        names[k] ??= lowFirst(c.label);
      }
    }
  }
  const why = sugarWhy({ conditions: p.conditions, labs: p.labs, meds: p.meds, today: p.today });
  if (why) {
    on.add('sugar');
    names.sugar = why.kind === 'condition' ? lowFirst(why.name) : why.kind === 'lab' ? `${why.test} ${why.value}` : why.med;
  }
  const bp = p.readings.filter((r) => r.kind === 'bp' && r.sys && r.dia && p.now - r.t <= 90 * 86_400_000).sort((a, b) => b.t - a.t)[0];
  if (bp && (bp.sys! >= 130 || bp.dia! >= 80)) {
    on.add('bpReading');
    names.bpReading = `${bp.sys}/${bp.dia}`;
  }
  const egfr = p.labs.filter((l) => /egfr|gfr/i.test(`${l.test_key} ${l.name ?? ''}`) && typeof l.value === 'number').sort((a, b) => ((b.observed_on ?? '') > (a.observed_on ?? '') ? 1 : -1))[0];
  if (egfr && egfr.value! < 60) {
    on.add('eGFRlow');
    on.add('kidney');
    names.kidney ??= `eGFR ${egfr.value}`;
  }
  if (p.age != null && p.age < 18) on.add('child');
  for (const a of p.allergies) if (/\b(celiac|gluten)\b/.test(fold(a))) on.add('celiac');
  if (p.meds.some((m) => D.MEDS.statin.test(fold(m)))) on.add('chol');
  return { on, names, sugarWhy: why };
}

/** "Carb ratio 1:10", "insulin to carb ratio 1 unit per 12 g", "1 unit for every 15 grams of carbs" — only if saved. */
export function savedCarbRatio(texts: readonly string[]): number | null {
  for (const raw of texts) {
    const s = fold(raw);
    if (!/\b(ratio|carb|carbs|carbohydrate|carbohidratos?|kabonidrat)\b/.test(s) || !/\b(insulin|ratio|unit|units|unidad|inite)\b/.test(s)) continue;
    const m = /\b1\s*[:/]\s*(\d{1,2})\b/.exec(s) ?? /\b1 (?:unit|unidad|inite)s? (?:per|for|for every|por cada|por|pou chak|pou) (\d{1,2})\s*(?:g|grams?|gramos?)\b/.exec(s);
    const n = m ? Number(m[1]) : NaN;
    if (n >= 3 && n <= 50) return n;
  }
  return null;
}
/** A saved carb goal per meal ("carb goal 45 g per meal", "45 grams of carbs a meal"). */
export function savedCarbGoal(texts: readonly string[]): number | null {
  for (const raw of texts) {
    const s = fold(raw);
    const m = /\b(?:carb(?:s|ohydrate)? (?:goal|target|budget)|meta de carbohidratos)\D{0,12}(\d{2,3})\s*(?:g|grams?|gramos?)?/.exec(s) ?? /\b(\d{2,3})\s*(?:g|grams?|gramos?) (?:of )?carbs? (?:per|a|each) meal\b/.exec(s);
    const n = m ? Number(m[1]) : NaN;
    if (n >= 10 && n <= 120) return n;
  }
  return null;
}
export const avoidsSeedOils = (facts: readonly FoodFact[]) => facts.some((f) => tagsOf(f.tags).includes(D.NO_SEED_OIL_TAG) || /\b(avoid|no|limit|evito|sin)\b.*\bseed oils?\b|\baceites de semillas\b/.test(fold(f.text)));

/* ============================== meals and blood sugar ============================== */

export type Meal = { id?: string; t: number; name: string; carbs?: number; net?: number; sodium?: number; servings: number };
/** The meals eaten (food:ate facts) from their tags. */
export function mealsFromFacts(facts: readonly FoodFact[]): Meal[] {
  const out: Meal[] = [];
  for (const f of facts) {
    const tags = tagsOf(f.tags);
    if (!tags.includes('food:ate')) continue;
    const v = (k: string) => {
      const x = tags.find((s) => s.startsWith(`${k}=`));
      const n = x ? Number(x.slice(k.length + 1)) : NaN;
      return Number.isFinite(n) ? n : undefined;
    };
    const name = tags.find((s) => s.startsWith('name='))?.slice(5) ?? f.text;
    const t = v('t') ?? f.created_at;
    if (!t) continue;
    out.push({ id: f.id, t, name, carbs: v('carb'), net: v('net'), sodium: v('na'), servings: v('sv') ?? 1 });
  }
  return out.sort((a, b) => a.t - b.t);
}

export type MealPair = { meal: Meal; readingId?: string; after: number; before?: number; rise?: number; minutes: number };
const MIN = 60_000;
/**
 * Each meal with the blood sugar reading 1–3 hours after it (the first one), and the last reading in the hour before it
 * when there is one, so the rise can be worked out. A reading is used for one meal only.
 */
export function pairMeals(meals: readonly Meal[], readings: readonly FoodReading[]): MealPair[] {
  const glu = readings.filter((r) => r.kind === 'glucose' && typeof r.mgdl === 'number').sort((a, b) => a.t - b.t);
  const used = new Set<FoodReading>();
  const out: MealPair[] = [];
  for (const m of [...meals].sort((a, b) => a.t - b.t)) {
    const after = glu.find((r) => !used.has(r) && r.t - m.t >= 60 * MIN && r.t - m.t <= 180 * MIN);
    if (!after) continue;
    used.add(after);
    const before = [...glu].reverse().find((r) => r.t <= m.t && m.t - r.t <= 60 * MIN);
    out.push({ meal: m, readingId: after.id, after: after.mgdl!, before: before?.mgdl, rise: before ? after.mgdl! - before.mgdl! : undefined, minutes: Math.round((after.t - m.t) / MIN) });
  }
  return out;
}
const band = (net: number | undefined) => (net == null ? null : net < 15 ? 'low' : net <= 45 ? 'mid' : 'high');
/**
 * Their own pattern after foods like this one (same name, or the same carb band): at least 3 meals with a reading before
 * and after. The average rise, rounded to 5. A pattern from their data, not a rule.
 */
export function mealPattern(pairs: readonly MealPair[], food: { name?: string; net?: number }): { n: number; rise: number; same: boolean } | null {
  const withRise = pairs.filter((p) => typeof p.rise === 'number');
  const name = food.name ? fold(food.name) : '';
  const same = name ? withRise.filter((p) => fold(p.meal.name) === name) : [];
  const b = band(food.net);
  const like = same.length >= 3 ? same : b ? withRise.filter((p) => band(p.meal.net ?? p.meal.carbs) === b) : [];
  if (like.length < 3) return null;
  const avg = like.reduce((s, p) => s + p.rise!, 0) / like.length;
  return { n: like.length, rise: Math.round(avg / 5) * 5, same: same.length >= 3 };
}

/* ============================== the check ============================== */

export type FoodBar = { label: string; value: number; note?: string };
/** The bottom line, shown first (owner, Dec 2026: "a blob of information and nothing actionable"). */
export type VerdictLevel = 'good' | 'small' | 'skip';
export type BottomLine = { level: VerdictLevel; head: string; why: string; doThis: string };
export type FoodAnalysis = {
  status: 'ok' | 'front' | 'empty' | 'misread';
  title: string;
  /** Good choice / OK in a small amount / Skip this one, one line why (their numbers), one "Do this". */
  top?: BottomLine;
  /** Red-edged card first: their allergy, a medicine that mixes with this food, PKU, sulfites with asthma. */
  alerts: string[];
  verdict: string;
  /** Bars: share of THEIR daily limit, one serving (and the whole container for sodium and carbs). */
  bars: FoodBar[];
  barsTitle: string;
  barsNote: string;
  /** The diabetes view, deepest (only when sugar matters for them). */
  diabetes: string[];
  /** A meal budget bar for carbs (diabetes). */
  carbBar?: { title: string; bars: FoodBar[]; note: string };
  details: string[];
  /** What's in it: seed oils and additives, plain facts. */
  inside: string[];
  better: string[];
  links: { label: string; route: string }[];
  /** No conditions saved: one line inviting them to add them. */
  invite?: string;
  /** The numbers and findings in English, for the AI and the graph. */
  facts: string;
  /** For "I ate this". */
  perServing: { carbs?: number; net?: number; sodium?: number };
  servings?: number;
  seedOils: string[];
};

const fmtN = (n: number) => {
  const r = Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10;
  const [i, d] = String(r).split('.');
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (d ? `.${d}` : '');
};
const pct = (v: number, of: number) => Math.round((v / of) * 100);

/** Net carbs: total minus fiber and sugar alcohols (erythritol counts as none, the others about half). */
export function netCarbs(l: FoodLabel): number | undefined {
  if (l.carbs == null) return undefined;
  const ing = fold(l.ingredients ?? '');
  const sa = l.sugarAlcohols ?? 0;
  const onlyErythritol = /\berythritol|eritritol\b/.test(ing) && !/\b(xylitol|sorbitol|maltitol|mannitol|isomalt|lactitol|xilitol)\b/.test(ing);
  const n = l.carbs - (l.fiber ?? 0) - (onlyErythritol ? sa : sa / 2);
  return Math.max(0, Math.round(n * 10) / 10);
}

/** Ingredients split at top-level commas (not inside brackets), first = most. */
export function ingredientList(ing: string | undefined): string[] {
  if (!ing) return [];
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of ing) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    if ((ch === ',' || ch === ';') && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.map((s) => s.replace(/[.\s]+$/, ''));
}

const REFINED = /\b(enriched (wheat )?flour|bleached flour|white flour|wheat flour|maltodextrin|rice flour|potato starch|corn ?starch|modified (food |corn )?starch|tapioca starch|dextrose|glucose syrup|corn syrup|white rice|puffed rice|harina de trigo|harina refinada|almidon|maltodextrina|dextrosa)\b/;
const LIQUID = /\b(juice|soda|cola|lemonade|sweet tea|iced tea|sports drink|energy drink|punch|nectar|drink|jugo|refresco|bebida|limonada|nectar|ji)\b/;
const ALLERGEN_NAMES: D.Allergen[] = ['milk', 'egg', 'fish', 'shellfish', 'treenuts', 'peanuts', 'wheat', 'soy', 'sesame', 'gluten'];

/** Which major allergens are in the product (the ingredients and the Contains line), and which only "may" be. */
export function allergensIn(l: FoodLabel): { has: D.Allergen[]; may: D.Allergen[] } {
  const raw = fold(`${l.name ?? ''} ; ${l.ingredients ?? ''} ; ${l.contains ?? ''}`);
  const mayPart = /\b(may contain|processed in a facility|made in a facility|manufactured (in|on)|shared equipment|puede contener)\b[^.;]*/.exec(raw)?.[0] ?? '';
  const main = raw.replace(mayPart, ' ');
  const clean = (s: string) =>
    s
      .replace(/\b(peanut|almond|cashew|nut|cocoa|shea|apple|seed|soy|sunflower) butter\b/g, ' ')
      .replace(/\b(coconut|almond|soy|oat|rice|cashew) milk\b/g, ' ')
      .replace(/\b(rice|almond|corn|coconut|potato|tapioca|oat|chickpea|cassava|soy|bean|banana) flour\b/g, ' ')
      .replace(/\b(soybean|soy|soya) oil\b/g, ' ')
      .replace(/\b(fish|cod liver) oil\b/g, ' fish ');
  const test = (s: string) => ALLERGEN_NAMES.filter((a) => D.ALLERGEN_IN_LABEL[a].test(clean(s)));
  const has = test(main);
  // Oats are gluten-free only when labeled so; barley malt and malt vinegar count.
  const may = test(mayPart).filter((a) => !has.includes(a));
  return { has, may };
}

/** Their saved allergies matched to the allergens. */
export function allergyHits(l: FoodLabel, allergies: readonly string[], celiac: boolean): { allergen: D.Allergen; saved: string; may: boolean }[] {
  const { has, may } = allergensIn(l);
  const out: { allergen: D.Allergen; saved: string; may: boolean }[] = [];
  const mine = allergies.map((a) => ({ saved: a, is: D.ALLERGY_SAVED.filter((x) => x.re.test(fold(a))).flatMap((x) => x.is) }));
  if (celiac) mine.push({ saved: 'celiac disease', is: ['gluten'] });
  for (const m of mine)
    for (const a of m.is) {
      if (out.some((o) => o.allergen === a)) continue;
      if (has.includes(a)) out.push({ allergen: a, saved: m.saved, may: false });
      else if (may.includes(a)) out.push({ allergen: a, saved: m.saved, may: true });
    }
  // Wheat and gluten say the same thing for a celiac person: keep the gluten one.
  return out.filter((o) => !(o.allergen === 'wheat' && out.some((x) => x.allergen === 'gluten')));
}

/** Seed oils named in the ingredients. */
export const seedOilsIn = (l: FoodLabel) => D.SEED_OILS.filter((s) => s.re.test(fold(l.ingredients ?? ''))).map((s) => s.key);

function impossible(l: FoodLabel): string | null {
  for (const [k, max] of Object.entries(D.IMPOSSIBLE) as [keyof typeof D.IMPOSSIBLE, number][]) {
    const v = l[k as NumKey];
    if (typeof v === 'number' && v > max) return `${k} ${fmtN(v)}`;
  }
  if (l.satFat != null && l.fat != null && l.satFat > l.fat + 0.5) return `saturated fat ${l.satFat} g > total fat ${l.fat} g`;
  if (l.sugars != null && l.carbs != null && l.sugars > l.carbs + 0.5) return `sugars ${l.sugars} g > carbs ${l.carbs} g`;
  if (l.addedSugars != null && l.sugars != null && l.addedSugars > l.sugars + 0.5) return `added sugars ${l.addedSugars} g > sugars ${l.sugars} g`;
  if (l.fiber != null && l.carbs != null && l.fiber > l.carbs + 0.5) return `fiber ${l.fiber} g > carbs ${l.carbs} g`;
  return null;
}

/* ---------- the bottom line and amounts people think in ---------- */

type Reason = { level: VerdictLevel | 'note'; why: string; do: string; carb?: boolean };
/** "7 g carbs fits…" → "7 g carbs fits….": first letter up, a full stop at the end. */
const sentence = (s: string) => {
  const x = s.trim();
  return x ? x[0].toUpperCase() + x.slice(1) + (/[.!?]$/.test(x) ? '' : '.') : x;
};

/** What kind of package, from the name, the serving line ("about 15 chips") and the ingredients. */
export type ProductType = 'bag' | 'container' | 'plate' | 'unknown';
const BAGGY = /\b(chips?|crisps|snacks?|crackers?|pretzels?|popcorn|nuts|almonds|peanuts|cashews|pistachios|trail mix|candy|candies|gumm(?:y|ies)|cookies?|jerky|puffs|pork rinds|tortilla chips|papitas|galletas|dulces|nueces|mani|cacahuates|chicharrones)\b/;
const CONTAINERY = /\b(can|canned|tuna|soup|beans|box|cereal|bottle|juice|soda|drink|milk|carton|jar|yogurt|lata|caja|botella|jugo|leche|sopa|frijoles|atun|yogur|frasco)\b/;
export function productType(l: FoodLabel, plate?: boolean): ProductType {
  if (plate) return 'plate';
  const s = fold(`${l.name ?? ''} ${l.brand ?? ''} ${l.serving ?? ''}`);
  if (BAGGY.test(s)) return 'bag';
  if (CONTAINERY.test(s) || l.servingMl != null || LIQUID.test(s)) return 'container';
  return 'unknown';
}
type Holder = 'bag' | 'can' | 'bottle' | 'box' | 'pack' | 'plate';
function containerOf(l: FoodLabel, kind: ProductType): Holder {
  if (kind === 'plate') return 'plate';
  if (kind === 'bag') return 'bag';
  const s = fold(`${l.name ?? ''} ${l.brand ?? ''} ${l.serving ?? ''} ${l.ingredients ?? ''}`.slice(0, 200));
  if (/\b(can|canned|tuna|soup|beans|lata|atun|sopa|frijoles)\b/.test(s)) return 'can';
  if (l.servingMl != null || /\b(bottle|juice|soda|drink|botella|jugo|refresco)\b/.test(s)) return 'bottle';
  if (/\b(box|cereal|crackers?|caja)\b/.test(s)) return 'box';
  return 'pack';
}
const WHOLE_KEY: Record<Holder, MessageKey> = { bag: 'food.wholeBag', can: 'food.wholeCan', bottle: 'food.wholeBottle', box: 'food.wholeBox', pack: 'food.wholePack', plate: 'food.wholePlate' };
const HALF_KEY: Record<Holder, MessageKey> = { bag: 'food.halfBag', can: 'food.halfCan', bottle: 'food.halfBottle', box: 'food.halfBox', pack: 'food.halfPack', plate: 'food.halfPlate' };

/** One "I ate this" button: words people think in, and how many servings that is (fractions are fine). */
export type Amount = { id: string; key: MessageKey; servings: number };
/**
 * The amounts to offer, by kind of package (owner: "I'm not gonna count the number of chips I had"). Bags: a few, a
 * handful, half the bag, the whole bag. Cans, boxes, bottles: a little, about half, all of it. A plate: a few bites, half,
 * all of it. "Half the bag" only when the bag holds more than one serving; no two buttons the same amount.
 */
export function amountsFor(l: FoodLabel, kind: ProductType = productType(l)): Amount[] {
  const S = l.servings && l.servings > 0 ? l.servings : undefined;
  const round = (n: number) => Math.round(n * 100) / 100;
  let xs: Amount[];
  if (kind === 'bag')
    xs = [
      { id: 'few', key: 'food.amtFew', servings: 0.5 },
      { id: 'handful', key: 'food.amtHandful', servings: 1 },
      ...(S && S > 1 ? [{ id: 'halfbag', key: 'food.amtHalfBag' as MessageKey, servings: round(S / 2) }] : []),
      ...(S ? [{ id: 'all', key: 'food.amtWholeBag' as MessageKey, servings: S }] : []),
    ];
  else if (kind === 'container')
    xs = [
      { id: 'little', key: 'food.amtLittle', servings: 0.5 },
      ...(S && S > 1 ? [{ id: 'half', key: 'food.amtAboutHalf' as MessageKey, servings: round(S / 2) }] : []),
      { id: 'all', key: 'food.amtAll', servings: S ?? 1 },
    ];
  else if (kind === 'plate')
    xs = [
      { id: 'bites', key: 'food.amtBites', servings: 0.25 },
      { id: 'half', key: 'food.amtHalf', servings: 0.5 },
      { id: 'all', key: 'food.amtAll', servings: 1 },
    ];
  else
    xs = [
      { id: 'little', key: 'food.amtLittle', servings: 0.5 },
      { id: 'one', key: 'food.amtOne', servings: 1 },
      ...(S && S > 1 ? [{ id: 'all', key: 'food.amtAll' as MessageKey, servings: S }] : []),
    ];
  // A one-serving bag: "A handful" would be the same as "The whole bag".
  return xs.filter((x) => !(x.id === 'handful' && S != null && S <= 1));
}
/** Carbs (and net carbs) for an amount, rounded, for the button. */
export function amountCarbs(l: FoodLabel, servings: number): { carbs?: number; net?: number } {
  const r = (v: number | undefined) => (v == null ? undefined : Math.round(v * servings));
  return { carbs: r(l.carbs), net: r(netCarbs(l)) };
}

/**
 * The whole check, in code, for this person. `t` gives the words in their language. Pure. `plate`: a plate photo with
 * the AI's rough carbs as one "serving" (judged against a meal, never a snack).
 */
export function analyzeFood(l: FoodLabel, p: FoodPerson, t: T, opts: { plate?: boolean } = {}): FoodAnalysis {
  const { on, names } = flagsOf(p);
  const name = l.name || t('food.thisFood');
  const title = [l.brand, l.name].filter(Boolean).join(' ') || t('food.labelTitle');
  const empty: FoodAnalysis = { status: 'empty', title, alerts: [], verdict: '', bars: [], barsTitle: '', barsNote: '', diabetes: [], details: [], inside: [], better: [], links: [], facts: '', perServing: {}, servings: l.servings, seedOils: [] };
  const count = panelCount(l);
  const text = fold(`${l.name ?? ''} ${l.brand ?? ''} ; ${l.ingredients ?? ''} ; ${l.contains ?? ''}`);
  const sv = l.servings && l.servings > 1 ? l.servings : undefined;
  const whole = (v: number) => (sv ? Math.round(v * sv * 10) / 10 : v);
  const svWords = sv ? t('food.servingsN', { n: fmtN(sv), about: l.servingsAbout ? t('food.about') : '' }).replace(/\s+/g, ' ').trim() : '';
  const alerts: string[] = [];
  const details: string[] = [];
  const diabetes: string[] = [];
  const inside: string[] = [];
  const better: string[] = [];
  const links: { label: string; route: string }[] = [];
  const verdicts: string[] = [];
  const facts: string[] = [];
  // The bottom line is built from these, worst first (see bottomLine below).
  const reasons: Reason[] = [];
  const because = (level: Reason['level'], w: string, d: string, carb?: boolean) => reasons.push({ level, why: w, do: d, ...(carb ? { carb } : {}) });
  // Their saved eating plan (Diabetes page, lib/diabetes-plan.ts): carb goals, net or total, eating hours.
  const plan = planFromFacts(p.facts);
  const kind = productType(l, opts.plate);
  const wholeWords = t(WHOLE_KEY[containerOf(l, kind)]);
  const halfWords = t(HALF_KEY[containerOf(l, kind)]);
  const mixes: { key: MessageKey; med: string }[] = [];
  const hits = allergyHits(l, p.allergies, on.has('celiac'));

  // ---- Allergies first (even from a front-only photo or the ingredients alone).
  for (const h of hits) {
    const allergen = t(`food.al_${h.allergen}` as MessageKey);
    alerts.push(t(h.may ? 'food.allergyMay' : 'food.allergyHas', { allergen, saved: h.saved }));
    because('skip', t(h.may ? 'food.wAllergyMay' : 'food.wAllergy', { allergen }), t(h.may ? 'food.doAllergyMay' : 'food.doAllergy', { allergen }));
  }

  // ---- Medicines that mix with this food (their own medicine names).
  const meds = p.meds.map((m) => ({ m, f: fold(m) }));
  const medHit = (re: RegExp) => meds.filter((x) => re.test(x.f)).map((x) => x.m.trim());
  let interaction = false;
  const mix = (foodRe: RegExp, medRe: RegExp, key: MessageKey) => {
    if (!foodRe.test(text)) return;
    const mine = medHit(medRe);
    if (!mine.length) return;
    alerts.push(t(key, { med: mine.join(', ') }));
    mixes.push({ key, med: mine.join(', ') });
    interaction = true;
  };
  mix(D.GRAPEFRUIT, D.MEDS.grapefruit, 'food.mixGrapefruit');
  mix(D.VITAMIN_K, D.MEDS.warfarin, 'food.mixVitaminK');
  mix(D.TYRAMINE, D.MEDS.maoi, 'food.mixTyramine');
  mix(D.LICORICE, D.MEDS.licorice, 'food.mixLicorice');
  const alcohol = D.ALCOHOL.test(text.replace(/\b(sugar alcohols?|alcohol[- ]free|non-?alcoholic|sin alcohol)\b/g, ' '));
  if (alcohol) {
    mix(/./, D.MEDS.alcoholNo, 'food.mixAlcoholNo');
    if (!medHit(D.MEDS.alcoholNo).length) mix(/./, D.MEDS.alcoholCare, 'food.mixAlcoholCare');
  }
  const kSalt = D.POTASSIUM_SALT.test(text);
  const kUp = medHit(D.MEDS.potassiumUp);
  if (kSalt && (kUp.length || on.has('kidney'))) {
    alerts.push(t(kUp.length ? 'food.mixKSaltMed' : 'food.mixKSaltKidney', { med: kUp.join(', ') }));
    mixes.push({ key: 'food.mixKSaltMed', med: kUp.join(', ') || (names.kidney ?? '') });
    interaction = true;
  }
  const pku = on.has('pku') && D.ADDITIVES.find((a) => a.id === 'aspartame')!.re.test(text);
  if (pku) {
    alerts.push(t('food.pkuAlert'));
    because('skip', t('food.wPku'), t('food.doPku'));
  }
  const sulfiteRe = D.ADDITIVES.find((a) => a.id === 'sulfite')!.re;
  const sulfitePersonal = sulfiteRe.test(text) && (on.has('asthma') || p.allergies.some((a) => D.ADDITIVE_ALLERGY.sulfite!.test(fold(a))));
  if (sulfitePersonal) {
    alerts.push(t('food.sulfiteAlert', { why: on.has('asthma') ? t('food.whyAsthma') : t('food.whySulfite') }));
    because('skip', t('food.wSulfite'), t('food.doSulfite'));
  }

  // Medicines that mix with this food (even from a front-only photo): a strong one is "Skip this one"; vitamin K (keep it steady) and alcohol with care are "a small amount".
  for (const m of mixes) {
    if (m.key === 'food.mixVitaminK') because('small', t('food.wMixK', { med: m.med }), t('food.doMixK'));
    else if (m.key === 'food.mixAlcoholCare') because('small', t('food.wMixAlc', { med: m.med }), t('food.doMix'));
    else because('skip', t('food.wMix', { med: m.med }), t('food.doMix'));
  }

  // ---- Not a panel: say so plainly (allergy and medicine alerts above still stand).
  if (count === 0) {
    const status = l.frontOnly ? 'front' : 'empty';
    // No numbers, but an allergy, a medicine mix, PKU or sulfites is still a decisive "Skip this one".
    const top = reasons.length ? bottomLine(on.size > 0) : undefined;
    return { ...empty, status, top, alerts, verdict: t(status === 'front' ? 'food.frontOnly' : 'food.noNumbers'), inside: insideFor(l, p, on, t, text), facts: `No Nutrition Facts numbers were read${l.frontOnly ? ' (front of the package only)' : ''}.` };
  }
  const bad = impossible(l);
  if (bad) return { ...empty, status: 'misread', top: reasons.length ? bottomLine(on.size > 0) : undefined, alerts, verdict: t('food.misread', { what: bad }), facts: `The numbers look misread (${bad}).` };

  // ---- Sodium.
  const lowNa = on.has('bp') || on.has('hf') || on.has('kidney') || on.has('bpReading');
  const naLimit = lowNa ? D.SODIUM_LOW_LIMIT : D.DV.sodium;
  const naWhy = on.has('bp') ? names.bp : on.has('hf') ? names.hf : on.has('kidney') ? names.kidney : on.has('bpReading') ? t('food.bpReading', { bp: names.bpReading! }) : '';
  const bars: FoodBar[] = [];
  if (l.sodium != null) {
    const dv = pct(l.sodium, D.DV.sodium);
    const mine = pct(l.sodium, naLimit);
    const level = dv >= D.HIGH_PCT ? 'High' : dv <= D.LOW_PCT ? 'Low' : 'Mid';
    bars.push({ label: t('food.barSodium', { mg: fmtN(l.sodium), limit: fmtN(naLimit) }), value: mine });
    if (sv) bars.push({ label: t('food.barSodiumAll', { mg: fmtN(whole(l.sodium)), sv: svWords }), value: pct(whole(l.sodium), naLimit) });
    const allLine = sv ? t('food.sodiumAll', { sv: svWords, mg: fmtN(whole(l.sodium)), pct: pct(whole(l.sodium), naLimit) }) : '';
    details.push(t(`food.sodium${level}` as MessageKey, { mg: fmtN(l.sodium), dv, pct: mine, limit: fmtN(naLimit) }) + (allLine ? ` ${allLine}` : ''));
    if (lowNa) {
      verdicts.push(t('food.vSodium', { why: naWhy ?? '', pct: mine, limit: fmtN(naLimit), all: sv ? t('food.vSodiumAll', { sv: svWords, pct: pct(whole(l.sodium), naLimit) }) : '' }).replace(/\s+([.;])/g, '$1') + ' ' + t(`food.vSodiumAdvice${level}` as MessageKey));
    }
    const wholePct = sv ? pct(whole(l.sodium), naLimit) : 0;
    const wholeDv = sv ? pct(whole(l.sodium), D.DV.sodium) : 0;
    const canned = /\b(canned|can|beans|tuna|soup|vegetables|corn|peas|frijoles|atun|lata|sopa)\b/.test(text);
    const naDo = t(canned ? 'food.doNaCan' : 'food.doNa');
    const naHalf = sv ? t('food.doNaHalf', { half: halfWords }) : naDo;
    if (lowNa) {
      if (mine >= 40) because('skip', t('food.wNa', { pct: mine, limit: fmtN(naLimit) }), naDo);
      else if (mine >= 20) because('small', t('food.wNa', { pct: mine, limit: fmtN(naLimit) }), naHalf);
      else if (sv && wholePct >= 30) because('note', t('food.wNaWhole', { whole: wholeWords, pct: wholePct, limit: fmtN(naLimit) }), naHalf);
      else if (mine <= 5) because('good', t('food.wNaLow', { mg: fmtN(l.sodium) }), t('food.doNothing'));
    } else if (dv >= 40) because('small', t('food.wNaDv', { pct: dv }), naHalf);
    else if (sv && wholeDv >= 15) because('note', t('food.wNaWholeDv', { whole: wholeWords, pct: wholeDv }), naHalf);
    else if (dv >= 15) because('note', t('food.wNaDv', { pct: dv }), naDo);
    if (dv >= 10) better.push(t('food.betterSodium'));
    if (dv >= 10 && /\b(canned|can|beans|tuna|vegetables|corn|peas|frijoles|atun|lata)\b/.test(text)) better.push(t('food.betterRinse'));
    const hidden = [...new Set((fold(l.ingredients ?? '').match(D.HIDDEN_SODIUM) ?? []).filter((w) => !/^(salt|sal|sea salt)$/.test(w)))].slice(0, 4);
    if (hidden.length && dv >= 5) details.push(t('food.hiddenSodium', { list: hidden.join(', ') }));
    facts.push(`Sodium ${l.sodium} mg per serving (${dv}% of 2,300 mg; ${mine}% of their ${naLimit} mg limit${sv ? `; whole container ${whole(l.sodium)} mg = ${pct(whole(l.sodium), naLimit)}%` : ''}).`);
  }

  // ---- Carbs and sugar (everyone gets the basics; diabetes gets the deep view below).
  const net = netCarbs(l);
  // A saved eating plan counts as "sugar matters" too (they set it on the Diabetes page).
  const sugarOn = on.has('sugar') || !!plan;
  if (plan && !names.sugar) names.sugar = t('food.yourPlan');
  // The carbs they count: total when their plan says total, else net (total minus fiber and part of sugar alcohols).
  const counted = l.carbs == null ? undefined : plan && !plan.net ? l.carbs : (net ?? l.carbs);
  const unit = t(plan ? (plan.net ? 'food.uNet' : 'food.uCarbs') : net != null && net !== l.carbs ? 'food.uNet' : 'food.uCarbs');
  const way0 = wayFromFacts(p.facts);
  const style: EatingStyle = plan?.style ?? (way0 === 'keto' ? 'keto' : way0 === 'lowcarb' ? 'lowcarb' : 'standard');
  const isSnack = kind === 'bag' || (kind !== 'plate' && /\b(bar|snack|cookie|candy|merienda|galleta)\b/.test(text));
  const oldGoal = savedCarbGoal([...p.facts.map((f) => f.text), ...(p.notes ?? [])]);
  const planMeal = plan ? (plan.perMeal ?? STYLE_DEFAULTS[plan.style].perMeal) : undefined;
  const planSnack = plan ? (plan.perSnack ?? STYLE_DEFAULTS[plan.style].perSnack) : undefined;
  /** Their own carb limit for this food: the plan (snack or meal), else an older saved goal; null = none saved. */
  const limitMine: { g: number; snack: boolean } | null = isSnack && planSnack != null ? { g: planSnack, snack: true } : planMeal != null ? { g: planMeal, snack: false } : oldGoal ? { g: oldGoal, snack: false } : null;
  const limitGen = { g: (isSnack ? STYLE_DEFAULTS[style].perSnack : STYLE_DEFAULTS[style].perMeal) ?? (isSnack ? 15 : 45), snack: isSnack };
  const fasting = inEatingWindow(plan, new Date(p.now)) === false;
  if (l.carbs != null) {
    facts.push(`Carbs ${l.carbs} g per serving, fiber ${l.fiber ?? '?'} g, net about ${net} g${sv ? `; whole container ${whole(l.carbs)} g carbs` : ''}.`);
    if (!sugarOn) details.push((l.fiber == null ? t('food.carbsNoFiber', { carbs: fmtN(l.carbs) }) : t('food.carbsBasic', { carbs: fmtN(l.carbs), fiber: fmtN(l.fiber), net: fmtN(net ?? l.carbs) })) + (sv ? ` ${t('food.carbsAll', { sv: svWords, carbs: fmtN(whole(l.carbs)) })}` : ''));
  }
  const aha = p.sex === 'M' ? D.ADDED_SUGAR_AHA.M : D.ADDED_SUGAR_AHA.F;
  if (l.addedSugars != null) {
    if (l.addedSugars > 0) bars.push({ label: t('food.barAdded', { g: fmtN(l.addedSugars), limit: aha }), value: pct(l.addedSugars, aha) });
    if (!sugarOn) details.push(t(l.addedSugars === 0 ? 'food.addedNone' : 'food.added', { g: fmtN(l.addedSugars), pct: pct(l.addedSugars, aha), limit: aha }));
    facts.push(`Added sugars ${l.addedSugars} g (${pct(l.addedSugars, aha)}% of the AHA ${aha} g a day).`);
  }
  const sugarNames = [...new Set((fold(l.ingredients ?? '').match(D.ADDED_SUGAR_NAMES) ?? []).map((s) => s.trim()))].slice(0, 6);
  if (sugarNames.length && !sugarOn) details.push(t('food.sugarNames', { list: sugarNames.join(', ') }));

  if (sugarOn) diabetesView();
  if (sugarOn && counted != null) carbReasons();
  if (fasting) fastingCheck();
  if (!sugarOn && l.addedSugars != null && l.addedSugars >= aha / 2)
    because(l.addedSugars >= aha ? 'skip' : 'small', t('food.wAdded', { g: fmtN(l.addedSugars), pct: pct(l.addedSugars, aha), limit: aha }), t(l.addedSugars >= aha ? 'food.doAddedSkip' : 'food.doAdded'));

  // ---- Saturated fat, trans fat, cholesterol.
  const heartOn = on.has('chol') || on.has('heart');
  const satLimit = heartOn ? D.SAT_FAT_HEART : D.DV.satFat;
  if (l.satFat != null) {
    const dv = pct(l.satFat, D.DV.satFat);
    if (l.satFat > 0 || heartOn) bars.push({ label: t('food.barSatFat', { g: fmtN(l.satFat), limit: satLimit }), value: pct(l.satFat, satLimit) });
    if (heartOn || dv >= D.HIGH_PCT) details.push(t(heartOn ? 'food.satFatHeart' : 'food.satFat', { g: fmtN(l.satFat), pct: pct(l.satFat, satLimit), limit: satLimit, dv }));
    if (heartOn && dv >= D.HIGH_PCT) {
      verdicts.push(t('food.vSatFat', { why: names.chol ?? names.heart ?? '', g: fmtN(l.satFat), pct: pct(l.satFat, satLimit), limit: satLimit }));
      better.push(t('food.betterSatFat'));
      because('small', t('food.wSat', { g: fmtN(l.satFat), pct: pct(l.satFat, satLimit), limit: satLimit }), t('food.doSat'));
    }
    facts.push(`Saturated fat ${l.satFat} g (${pct(l.satFat, satLimit)}% of ${satLimit} g).`);
  }
  if ((l.transFat ?? 0) > 0) details.push(t('food.transFat', { g: fmtN(l.transFat!) }));
  if (l.cholesterol != null && heartOn && l.cholesterol >= 60) details.push(t('food.cholesterolMg', { mg: fmtN(l.cholesterol) }));

  // ---- Kidney: potassium and phosphorus.
  const kidney = on.has('kidney');
  if (l.potassium != null) {
    const dv = pct(l.potassium, D.DV.potassium);
    if (kidney || kUp.length) {
      bars.push({ label: t('food.barPotassium', { mg: fmtN(l.potassium) }), value: dv });
      details.push(t(dv >= D.HIGH_PCT ? 'food.potassiumHigh' : 'food.potassium', { mg: fmtN(l.potassium), dv, why: kidney ? names.kidney ?? '' : kUp.join(', ') }));
      if (dv >= D.HIGH_PCT && !kSalt) because('small', t('food.wPotassium', { mg: fmtN(l.potassium) }), t('food.doPotassium'));
      if (dv >= D.HIGH_PCT && kUp.length && !kSalt) {
        alerts.push(t('food.mixPotassiumHigh', { med: kUp.join(', '), mg: fmtN(l.potassium) }));
        interaction = true;
      }
    }
    facts.push(`Potassium ${l.potassium} mg (${dv}% DV).`);
  }
  if (kidney) {
    const ph = [...new Set(fold(l.ingredients ?? '').match(D.PHOSPHATE) ?? [])];
    if (l.phosphorus != null) bars.push({ label: t('food.barPhosphorus', { mg: fmtN(l.phosphorus) }), value: pct(l.phosphorus, D.DV.phosphorus) });
    if (ph.length) {
      details.push(t('food.phosphate', { list: ph.slice(0, 3).join(', ') }));
      better.push(t('food.betterPhosphate'));
    } else if (l.phosphorus != null) details.push(t('food.phosphorus', { mg: fmtN(l.phosphorus), dv: pct(l.phosphorus, D.DV.phosphorus) }));
    if (!(l.sodium != null) && !ph.length) details.push(t('food.kidneyAsk'));
  }

  // ---- Fish: the good part with their numbers; mercury when pregnant, breastfeeding, trying, or a child.
  if (D.FISH.fishy.test(text) || D.FISH.avoid.test(text)) {
    const good = [l.protein != null ? t('food.fishProtein', { g: fmtN(l.protein) }) : '', t('food.fishOmega'), l.carbs != null && l.carbs <= 10 ? t('food.fishCarbs', { g: fmtN(l.carbs) }) : ''].filter(Boolean).join(', ');
    details.push(t('food.fishGood', { list: good }));
    const careful = on.has('preg') || on.has('child');
    const who = on.has('preg') ? t('food.whoPreg') : t('food.whoChild');
    if (D.FISH.avoid.test(text)) {
      (careful ? alerts : details).push(t('food.mercuryAvoid', { who: careful ? who : t('food.whoAnyone') }));
      if (careful) because('skip', t('food.wMercury'), t('food.doMercury'));
    } else if (careful && D.FISH.good.test(text)) {
      details.push(t('food.mercuryGood', { who }));
      because('small', t('food.wMercuryWeek'), t('food.doMercuryWeek'));
      verdicts.push(t('food.vMercuryGood', { who }));
      better.push(t('food.betterLightTuna'));
    } else if (careful && D.FISH.tuna.test(text) && !D.FISH.best.test(text)) details.push(t('food.mercuryTunaUnsure', { who }));
    else if (careful) details.push(t('food.mercuryBest', { who }));
  }

  if (l.carbs != null || l.sodium != null) details.unshift(t('food.checkServing', { serving: l.serving ? ` (${l.serving})` : '' }));

  // ---- Other ingredient notes.
  if ((l.fiber ?? 0) >= 3) details.push(t('food.fiberPlus', { g: fmtN(l.fiber!) }));
  if (D.CAFFEINE.test(text)) details.push(t(on.has('preg') ? 'food.caffeinePreg' : 'food.caffeine'));
  if (l.protein != null && !D.FISH.fishy.test(text) && l.protein >= 10) details.push(t('food.proteinGood', { g: fmtN(l.protein) }));

  // ---- What's in it: seed oils and additives.
  inside.push(...insideFor(l, p, on, t, text));
  const seeds = seedOilsIn(l);
  if (seeds.length && (avoidsSeedOils(p.facts) || wayFromFacts(p.facts) === 'mediterranean')) better.push(t('food.betterOil'));

  // A second line about sodium when something else led the verdict (diabetes, cholesterol) and it is 10% DV or more.
  if (!lowNa && l.sodium != null && pct(l.sodium, D.DV.sodium) >= 10 && verdicts.length)
    verdicts.push(t('food.vSodiumWatch', { dv: pct(l.sodium, D.DV.sodium), all: sv ? t('food.vSodiumWatchAll', { pct: pct(whole(l.sodium), D.DV.sodium) }) : '' }).replace(/\s+\./, '.'));

  // ---- The verdict: allergy first, then what matters most for them, else the plain numbers.
  const anyCondition = on.size > 0;
  let verdict: string;
  const hasAllergy = alerts.length && hits.some((h) => !h.may);
  if (hasAllergy) verdict = t('food.vAllergy');
  else if (verdicts.length) verdict = verdicts.slice(0, 2).join(' ');
  else if (anyCondition) verdict = t('food.vFitsYou', { list: plainNumbers() });
  else verdict = t('food.vPlain', { list: plainNumbers() });
  if (interaction && !hasAllergy) verdict = `${verdict} ${t('food.vInteraction')}`;

  if (sugarOn || (l.addedSugars ?? 0) >= 10) links.push({ label: t('food.linkSugar'), route: '/tools/sugar-foods' });
  if (interaction) links.push({ label: t('food.linkMeds'), route: '/tools/interactions' });

  const top = bottomLine(anyCondition);
  return {
    status: 'ok',
    title,
    top,
    alerts,
    verdict,
    bars,
    barsTitle: t('food.barsTitle'),
    barsNote: lowNa ? t('food.barsNoteLowNa', { limit: fmtN(naLimit) }) : t('food.barsNote'),
    diabetes,
    carbBar: carbBar(),
    details,
    inside,
    better: [...new Set(better)].slice(0, 3),
    links,
    invite: anyCondition || p.meds.length || p.allergies.length ? undefined : t('food.invite'),
    facts: [
      `Food: ${title}${l.serving ? `, serving ${l.serving}` : ''}${sv ? `, ${sv} servings per container` : ''}.`,
      ...facts,
      plan ? `Their saved eating plan: ${plan.style}${planMeal != null ? `, ${planMeal} g per meal` : ''}${planSnack != null ? `, ${planSnack} g per snack` : ''}${plan.perDay != null ? `, ${plan.perDay} g per day` : ''}${plan.net ? ' (net carbs)' : ''}${plan.windowStart ? `, eating hours ${clockText(plan.windowStart)}–${clockText(plan.windowEnd!)}` : ''}.` : '',
      `Bottom line the app showed first: ${top.head}. ${top.why} Do this: ${top.doThis}`,
      `Verdict the app gave: ${verdict}`,
      ...alerts.map((a) => `Alert: ${a}`),
    ]
      .filter(Boolean)
      .join(' '),
    perServing: { carbs: l.carbs, net: sugarOn ? (counted ?? net) : net, sodium: l.sodium },
    servings: l.servings,
    seedOils: seeds,
  };

  /* ---------- helpers that read the variables above ---------- */

  /** Worst reason first: Skip this one > OK in a small amount > a note > good. A note keeps "Good choice" but adds "but …". */
  function bottomLine(anyCondition: boolean): BottomLine {
    const rank = { skip: 3, small: 2, note: 1, good: 0 } as const;
    const rs = [...reasons].sort((a, b) => rank[b.level] - rank[a.level]);
    const first = rs[0];
    const pos = rs.find((r) => r.level === 'good');
    const level: VerdictLevel = first?.level === 'skip' || first?.level === 'small' ? first.level : 'good';
    let w: string;
    let d: string;
    if (!first) {
      w = t(anyCondition ? 'food.wNothing' : 'food.wNothingPlain', { list: plainNumbers() });
      d = t('food.doNothing');
    } else if (first.level === 'skip' || first.level === 'good' || (!pos && first.level === 'small')) {
      w = first.why;
      d = first.do;
    } else {
      // "7 g carbs fits your 30 g meal goal, but the whole can is 20% of your daily salt."
      w = t('food.topBut', { a: pos ? pos.why : t('food.wServingOk'), b: first.why });
      d = first.do;
    }
    // A "skip" for carbs or fasting must never stop someone treating a low (juice is the treatment).
    const lowFirst = level === 'skip' && first?.carb ? ` ${t('food.lowFirst')}` : '';
    return { level, head: t(level === 'good' ? 'food.topGood' : level === 'small' ? 'food.topSmall' : 'food.topSkip'), why: sentence(w), doThis: sentence(d) + lowFirst };
  }

  /** Carbs against their own plan (or a common goal), keto's 10 g line, and what is left of their day. */
  function carbReasons() {
    const c = counted!;
    const lim = limitMine ?? limitGen;
    const mine = !!limitMine;
    const per = t(lim.snack ? 'food.perSnack' : 'food.perMeal');
    const v = { c: fmtN(c), unit, g: lim.g, per, pct: lim.g > 0 ? pct(c, lim.g) : 100, half: fmtN(Math.round(c * 5) / 10) };
    const r = lim.g > 0 ? c / lim.g : c > 0 ? 99 : 0;
    if (style === 'keto' && c > 10) because('skip', t('food.wKeto', v), t('food.doKeto'), true);
    else if (r <= 0.6) because('good', t(mine ? 'food.wCarbsFit' : 'food.wCarbsFitGen', v), t('food.doCarbsGood', v));
    else if (r <= 1.2) because('small', t(mine ? 'food.wCarbsMost' : 'food.wCarbsMostGen', v), t('food.doCarbsSmall', v));
    else because('skip', t(mine ? 'food.wCarbsOver' : 'food.wCarbsOverGen', v), t('food.doCarbsSkip', v), true);
    if (plan?.perDay != null) {
      const tot = dayTotals(p.facts, p.today);
      const eaten = plan.net ? tot.net : tot.carbs;
      const left = plan.perDay - eaten;
      if (left <= 0) because('skip', t('food.wDayDone', { eaten, day: plan.perDay, unit }), t('food.doDayDone'), true);
      else if (left - c < 0) because('small', t('food.wDayOver', { over: fmtN(c - left), day: plan.perDay }), t('food.doDayOver'));
    }
  }

  /** Outside their eating hours: anything with calories or carbs breaks the fast; water, black coffee, plain tea don't. */
  function fastingCheck() {
    const from = clockText(plan!.windowStart!);
    const to = clockText(plan!.windowEnd!);
    const energy = (l.calories ?? 0) > 0 || (l.carbs ?? 0) > 0 || (l.protein ?? 0) > 0 || (l.fat ?? 0) > 0;
    const what = [l.carbs != null && l.carbs > 0 ? `${fmtN(counted ?? l.carbs)} g ${unit}` : '', l.calories ? t('food.nCal', { n: l.calories }) : ''].filter(Boolean).join(', ');
    const line = energy ? t('food.dFast', { from, to, what: what || t('food.someCal') }) : t('food.dFastOk', { from, to });
    (sugarOn ? diabetes : details).unshift(line);
    if (energy) because('skip', t('food.wFast', { from, to }), t('food.doFast', { from }), true);
  }

  function plainNumbers(): string {
    return [
      l.sodium != null ? t('food.pnSodium', { mg: fmtN(l.sodium), dv: pct(l.sodium, D.DV.sodium) }) : '',
      l.carbs != null ? t('food.pnCarbs', { g: fmtN(l.carbs) }) : '',
      l.addedSugars != null ? t('food.pnAdded', { g: fmtN(l.addedSugars) }) : '',
      l.protein != null ? t('food.pnProtein', { g: fmtN(l.protein) }) : '',
    ]
      .filter(Boolean)
      .join(', ');
  }

  function carbBar(): FoodAnalysis['carbBar'] {
    if (!sugarOn || net == null) return undefined;
    // Their saved plan first (meal or snack, net or total carbs), then an older saved goal, then their way of eating.
    if (plan && limitMine && limitMine.g > 0) {
      const c = counted ?? net;
      const what = t(limitMine.snack ? 'food.budgetPlanSnack' : 'food.budgetPlanMeal', { g: limitMine.g, unit });
      const bars: FoodBar[] = [{ label: t(plan.net ? 'food.barNetOne' : 'food.barCarbOne', { g: fmtN(c) }), value: pct(c, limitMine.g) }];
      if (sv) bars.push({ label: t('food.barNetAll', { g: fmtN(whole(c)), sv: svWords }), value: pct(whole(c), limitMine.g) });
      return { title: t('food.carbBarTitle', { what }), bars, note: t('food.budgetNotePlan') };
    }
    const way = wayFromFacts(p.facts);
    const goal = oldGoal;
    const keto = way === 'keto';
    const budget = goal ?? (keto ? D.KETO_CARBS[0] : way === 'lowcarb' ? 30 : 45);
    const what = goal ? t('food.budgetGoal', { g: goal }) : keto ? t('food.budgetKeto') : way === 'lowcarb' ? t('food.budgetLowcarb') : t('food.budgetGeneral');
    const bars: FoodBar[] = [{ label: t('food.barNetOne', { g: fmtN(net) }), value: pct(net, budget) }];
    if (sv) bars.push({ label: t('food.barNetAll', { g: fmtN(whole(net)), sv: svWords }), value: pct(whole(net), budget) });
    return { title: t('food.carbBarTitle', { what }), bars, note: goal ? t('food.budgetNoteGoal') : t('food.budgetNote') };
  }

  function diabetesView() {
    const why = names.sugar ?? '';
    const ing = ingredientList(l.ingredients);
    const ingF = ing.map(fold);
    const way = wayFromFacts(p.facts);
    const keto = way === 'keto';
    const goal = oldGoal;
    // 1. Carbs first: per serving and per container, net, added, sugar alcohols.
    if (l.carbs != null) {
      const n = net ?? l.carbs;
      const level = n <= 10 ? 'Low' : n <= 30 ? 'Mid' : 'High';
      verdicts.unshift(
        t('food.vCarbs', { why, carbs: fmtN(l.carbs), all: sv ? t('food.vCarbsAll', { carbs: fmtN(whole(l.carbs)) }) : '' }).replace(/\s+([,.;])/g, '$1') + (plan ? '' : ' ' + t(`food.vCarbs${level}` as MessageKey)),
      );
      diabetes.push(l.fiber == null && !l.sugarAlcohols ? t('food.dCarbsNoFiber', { carbs: fmtN(l.carbs) }) : t('food.dCarbs', { carbs: fmtN(l.carbs), fiber: fmtN(l.fiber ?? 0), net: fmtN(n) }));
      if (sv) diabetes.push(t('food.dCarbsAll', { sv: svWords, carbs: fmtN(whole(l.carbs)), net: fmtN(whole(n)) }));
      if ((l.sugarAlcohols ?? 0) > 0) diabetes.push(t('food.dSugarAlcohol', { g: fmtN(l.sugarAlcohols!) }));
      // 2. The meal frame: their saved plan, their own number, their way of eating, or the general range.
      if (plan && limitMine) {
        const c = counted ?? n;
        diabetes.push(t(limitMine.snack ? 'food.dFramePlanSnack' : 'food.dFramePlanMeal', { g: limitMine.g, unit, c: fmtN(c), pct: limitMine.g > 0 ? pct(c, limitMine.g) : 100 }));
        if (plan.perDay != null) {
          const tot = dayTotals(p.facts, p.today);
          const eaten = plan.net ? tot.net : tot.carbs;
          diabetes.push(t('food.dDay', { x: fmtN(c), y: plan.perDay, z: fmtN(Math.max(0, plan.perDay - eaten - c)), eaten }));
        }
      } else if (goal) diabetes.push(t('food.dFrameGoal', { g: goal, pct: pct(n, goal) }));
      else if (keto) diabetes.push(t('food.dFrameKeto', { net: fmtN(n), pct: pct(n, D.KETO_CARBS[0]) }));
      else if (way === 'lowcarb') diabetes.push(t('food.dFrameLowcarb', { net: fmtN(n) }));
      else diabetes.push(t('food.dFrame', { net: fmtN(n) }));
    }
    if (l.addedSugars != null) diabetes.push(t(l.addedSugars === 0 ? 'food.addedNone' : 'food.added', { g: fmtN(l.addedSugars), pct: pct(l.addedSugars, aha), limit: aha }));
    if (sugarNames.length) diabetes.push(t('food.sugarNames', { list: sugarNames.join(', ') }));
    // 4. What slows the rise and what speeds it.
    const slow = [(l.fiber ?? 0) >= 3 ? t('food.slowFiber', { g: fmtN(l.fiber!) }) : '', (l.protein ?? 0) >= 5 ? t('food.slowProtein', { g: fmtN(l.protein!) }) : '', (l.fat ?? 0) >= 5 ? t('food.slowFat', { g: fmtN(l.fat!) }) : ''].filter(Boolean);
    if (slow.length) diabetes.push(t('food.dSlow', { list: slow.join(', ') }));
    const liquid = (LIQUID.test(text) || l.servingMl != null) && (l.sugars ?? l.carbs ?? 0) >= 10;
    if (liquid) diabetes.push(t('food.dLiquid'));
    const fast = ingF.map((s, i) => ({ s, i })).filter((x) => REFINED.test(x.s)).slice(0, 3);
    if (fast.length) diabetes.push(t('food.dRefined', { list: fast.map((x) => t('food.ingAt', { name: ing[x.i].replace(/\s*\(.*$/, ''), n: x.i + 1, of: ing.length })).join('; ') }));
    // Label claims checked against the numbers.
    const claims = (l.claims ?? []).map(fold);
    const n = net ?? l.carbs;
    if (n != null) {
      if (claims.some((c) => /no (added )?sugar|sugar added|sin azucar anadida/.test(c)) && n >= 15) diabetes.push(t('food.claimNoSugar', { carbs: fmtN(l.carbs ?? n) }));
      else if (claims.some((c) => /sugar[ -]free|zero sugar|0g sugar|sin azucar|cero azucar/.test(c)) && n >= 10) diabetes.push(t('food.claimSugarFree', { carbs: fmtN(l.carbs ?? n) }));
      if (claims.some((c) => /\bketo\b|low carb/.test(c)) && n > 10) diabetes.push(t('food.claimKeto', { net: fmtN(n) }));
    }
    // 3. Their own data: A1c and trend, the last week's readings, their medicines.
    const a1cs = p.labs.filter((x) => /a1c/i.test(`${x.test_key} ${x.name ?? ''}`) && typeof x.value === 'number' && x.observed_on).sort((a, b) => (b.observed_on! > a.observed_on! ? 1 : -1));
    if (a1cs[0]) {
      const prev = a1cs[1];
      const trend = prev ? (a1cs[0].value! < prev.value! ? t('food.trendDown', { prev: prev.value! }) : a1cs[0].value! > prev.value! ? t('food.trendUp', { prev: prev.value! }) : t('food.trendSame')) : '';
      diabetes.push(t('food.dA1c', { v: a1cs[0].value!, on: a1cs[0].observed_on!.slice(0, 10), trend }).replace(/\s+\./, '.'));
    }
    const week = p.readings.filter((r) => r.kind === 'glucose' && r.mgdl && p.now - r.t <= 7 * 86_400_000);
    if (week.length) {
      const lows = week.filter((r) => r.mgdl! < 70).length;
      const highs = week.filter((r) => r.mgdl! >= 180).length;
      diabetes.push(t('food.dWeek', { n: week.length, lo: Math.min(...week.map((r) => r.mgdl!)), hi: Math.max(...week.map((r) => r.mgdl!)) }));
      if (lows) diabetes.push(t('food.dWeekLow', { n: lows }));
      if (highs) diabetes.push(t('food.dWeekHigh', { n: highs }));
    }
    // Their own after-meal pattern (pairs of "I ate this" and a reading 1–3 hours later).
    const pat = mealPattern(pairMeals(mealsFromFacts(p.facts), p.readings), { name: l.name, net: net ?? l.carbs });
    if (pat) diabetes.push(t(pat.rise >= 0 ? 'food.dPatternUp' : 'food.dPatternDown', { n: pat.n, rise: Math.abs(pat.rise), like: pat.same ? t('food.likeSame') : t('food.likeBand') }));
    // Medicines: insulin counts, a saved ratio only, lows, SGLT2.
    const kinds = p.meds.map((m) => ({ m: m.trim(), k: sugarMedKind(m) }));
    const insulin = kinds.find((x) => x.k === 'insulin');
    const su = kinds.find((x) => x.k === 'sulfonylurea');
    if (insulin && l.carbs != null) {
      diabetes.push(t('food.dInsulinCount', { med: insulin.m, g: fmtN(net ?? l.carbs), all: sv ? t('food.dInsulinAll', { g: fmtN(whole(net ?? l.carbs)) }) : '' }).replace(/\s+\./, '.'));
      const ratio = savedCarbRatio([...p.facts.map((f) => f.text), ...(p.notes ?? [])]);
      if (ratio) {
        const units = Math.round(((net ?? l.carbs) / ratio) * 2) / 2;
        diabetes.push(t('food.dRatio', { r: ratio, u: fmtN(units), g: fmtN(net ?? l.carbs) }));
      }
    }
    if (insulin || su) {
      const med = (insulin ?? su)!.m;
      const juiceFix = LIQUID.test(text) && (l.sugars ?? 0) >= 10 && !/\b(diet|zero|sugar free|light)\b/.test(text);
      if (juiceFix) {
        const per = l.servingMl ?? 240;
        const ml15 = Math.round((15 / (l.sugars ?? l.carbs ?? 15)) * per / 10) * 10;
        diabetes.push(t('food.dLowFix', { med, ml: ml15, oz: Math.round((ml15 / 29.6) * 2) / 2 }));
      } else diabetes.push(t('food.dLowRisk', { med }));
    }
    // SGLT2: ketoacidosis even with normal sugar, with the warning signs (sugar.ketoSglt2 names them).
    for (const c of ketoCautions(p.meds)) if (c.kind === 'sglt2') diabetes.push(t('sugar.ketoSglt2', { med: c.med }));
    if (kinds.some((x) => x.k)) diabetes.push(t('food.dNoChange'));
    if (!limitMine) diabetes.push(t('food.dAskNumber'));
    if ((net ?? 0) > 30) better.push(t('food.betterCarbs'));
  }
}

/** "What's in it": seed oils and additives, each a plain fact, personal ones first. */
function insideFor(l: FoodLabel, p: FoodPerson, on: Set<Flag>, t: T, text: string): string[] {
  const out: { line: string; mine: boolean }[] = [];
  const seeds = seedOilsIn(l);
  if (seeds.length) {
    const list = seeds.map((k) => t(`food.oil_${k}` as MessageKey)).join(', ');
    const pref = avoidsSeedOils(p.facts);
    const way = wayFromFacts(p.facts);
    out.push({ line: t(pref ? 'food.seedMine' : 'food.seed', { list }) + (way === 'mediterranean' ? ` ${t('food.seedMed')}` : way === 'keto' ? ` ${t('food.seedKeto')}` : ''), mine: pref || way === 'mediterranean' || way === 'keto' });
  }
  const child = on.has('child');
  const allergy = (id: D.AdditiveId) => {
    const re = D.ADDITIVE_ALLERGY[id];
    return !!re && p.allergies.some((a) => re.test(fold(a)));
  };
  const seen = new Set<D.AdditiveId>();
  for (const a of D.ADDITIVES) {
    if (!a.re.test(text) || seen.has(a.id)) continue;
    seen.add(a.id);
    // Already said at the top as an alert.
    if (a.id === 'aspartame' && on.has('pku')) continue;
    if (a.id === 'sulfite' && (on.has('asthma') || allergy('sulfite'))) continue;
    let line = t(`food.add_${a.id}` as MessageKey);
    let mine = false;
    if (a.id === 'benzoate' && D.VITAMIN_C.test(text)) line += ` ${t('food.add_benzoateC')}`;
    if ((a.id === 'red40' || a.id === 'yellow5' || a.id === 'yellow6' || a.id === 'red3') && (child || on.has('adhd'))) {
      line += ` ${t('food.dyeMine', { why: on.has('adhd') ? t('food.whyAdhd') : t('food.whyChild') })}`;
      mine = true;
    }
    if (a.id === 'yellow5' && allergy('yellow5')) {
      line += ` ${t('food.yellow5Aspirin')}`;
      mine = true;
    }
    if (a.id === 'carrageenan' && on.has('gut')) {
      line += ` ${t('food.carrageenanMine')}`;
      mine = true;
    }
    if (a.id === 'msg' && allergy('msg')) mine = true;
    if (a.id === 'nitrite' && (on.has('heart') || on.has('bp'))) mine = true;
    out.push({ line, mine });
  }
  return out.sort((a, b) => Number(b.mine) - Number(a.mine)).map((x) => (x.mine ? `${t('food.forYou')} ${x.line}` : x.line));
}

/* ============================== the answer as text (chat) ============================== */

/** The ```chart block the chat draws (charts.tsx CostBars), with a 100% "whole day" bar so the scale is honest. */
export function barsBlock(a: FoodAnalysis, t: T): string {
  if (!a.bars.length) return '';
  const bars = [...a.bars, { label: t('food.barWholeDay'), value: 100 }];
  return '```chart\n' + JSON.stringify({ title: a.barsTitle, unit: '%', bars, note: a.barsNote }) + '\n```';
}
export function carbBlock(a: FoodAnalysis): string {
  if (!a.carbBar) return '';
  return '```chart\n' + JSON.stringify({ title: a.carbBar.title, unit: '%', bars: [...a.carbBar.bars, { label: '100%', value: 100 }], note: a.carbBar.note }) + '\n```';
}
/** The mark for a verdict level, so it is never color alone. */
export const VERDICT_MARK: Record<VerdictLevel, string> = { good: '✅', small: '🟡', skip: '⛔' };
/** The bottom line as markdown: the verdict, one line why, one "Do this". */
export function topText(top: BottomLine, t: T): string {
  return `${VERDICT_MARK[top.level]} **${top.head}**\n\n${top.why}\n\n**${t('food.doLabel')}:** ${top.doThis}`;
}
/** The whole answer as markdown: the bottom line first, alerts, then the details (verdict, bars, diabetes view, details, what's in it, better choices). */
export function foodAnswer(a: FoodAnalysis, t: T): string {
  const list = (title: string, xs: string[]) => (xs.length ? `**${title}**\n${xs.map((x) => `- ${x}`).join('\n')}` : '');
  return [
    a.top ? topText(a.top, t) : '',
    a.alerts.map((x) => `⚠️ **${x}**`).join('\n\n'),
    a.top ? `**${t('food.seeDetails')}**` : '',
    a.top ? a.verdict : `**${a.verdict}**`,
    barsBlock(a, t),
    a.diabetes.length ? list(t('food.diabetesTitle'), a.diabetes) : '',
    carbBlock(a),
    list(t('food.detailsTitle'), a.details),
    list(t('food.insideTitle'), a.inside),
    list(t('food.betterTitle'), a.better),
    a.invite ?? '',
    t('food.notAdvice'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** The instruction for the AI's few sentences on top: the code's findings are the facts. */
export function aiPrompt(a: FoodAnalysis, lang: string): string {
  return `The app already checked this food label against the person's record, in code. These are the facts; never contradict them or change a number:\n${a.facts}\n\nWrite 2 or 3 short sentences in ${lang} that add something useful for this person (a practical tip for the store or the meal, or how it fits their day). The app already shows the bottom line at the top${a.top ? ` ("${a.top.head}")` : ''}: never contradict it and do not repeat it. Do not repeat every number. No diagnosis, never say "safe" or "unsafe", never say to stop or change a medicine (say "ask your pharmacist or doctor"). No fear words.`;
}

/* ============================== a plate photo ============================== */

/** The lines the AI starts a plate answer with, so the app can show the bottom line first. Labels stay in English. */
export const PLATE_TOP_ASK = 'Start your answer with exactly these three lines, labels in English, the rest in their language:\nVERDICT: good | small | skip   (good = good choice, small = OK in a small amount, skip = skip this one)\nWHY: one short line, with a number if you can (like the rough carbs)\nDO: one concrete thing to do now (like "Eat the chicken and salad first, and leave half the rice")\nThen a blank line and the details.';

/** Split the AI's plate answer into the bottom line and the rest. Works while it streams (half lines are hidden). */
export function splitAiTop(text: string, t: T): { top?: BottomLine; rest: string } {
  const lines = text.replace(/\r/g, '').split('\n');
  let level: VerdictLevel | undefined;
  let w = '';
  let d = '';
  const rest: string[] = [];
  for (const [i, raw] of lines.entries()) {
    const m = /^\s*\**\s*(VERDICT|WHY|DO)\s*\**\s*[:：]\s*\**\s*(.*)$/i.exec(raw);
    if (!m) {
      // The last line while streaming might be "VERD…": hide it until it is whole.
      if (i === lines.length - 1 && /^\s*\**\s*(V|VE|VER|VERD|VERDI|VERDIC|VERDICT|W|WH|WHY|D|DO)\s*$/i.test(raw)) continue;
      rest.push(raw);
      continue;
    }
    const v = m[2].replace(/\*+$/, '').trim();
    const k = m[1].toUpperCase();
    if (k === 'VERDICT') {
      const f = fold(v);
      level = /^skip|\bskip\b|evite|evitar|sote/.test(f) ? 'skip' : /^small|\bsmall\b|\bok\b|poco|ti kras/.test(f) ? 'small' : /^good|\bgood\b|buena|bon/.test(f) ? 'good' : level;
    } else if (k === 'WHY') w = v;
    else d = v;
  }
  const out = rest.join('\n').replace(/^\s+/, '');
  if (!level) return { rest: out };
  return { top: { level, head: t(level === 'good' ? 'food.topGood' : level === 'small' ? 'food.topSmall' : 'food.topSkip'), why: w ? sentence(w) : '', doThis: d ? sentence(d) : '' }, rest: out };
}

const LEVEL_RANK: Record<VerdictLevel, number> = { good: 0, small: 1, skip: 2 };
/**
 * The worse of two bottom lines (a plate: the code's from the carbs, the AI's from what it sees, like an allergen or a
 * medicine mix). "Good choice" from the carbs can never hide the AI's "Skip this one".
 */
export function worseTop(a: BottomLine | null | undefined, b: BottomLine | null | undefined): BottomLine | undefined {
  if (!a) return b ?? undefined;
  if (!b) return a;
  return LEVEL_RANK[b.level] > LEVEL_RANK[a.level] ? b : a;
}

/**
 * A plate photo for someone whose carbs matter (diabetes, or a saved eating plan) or who is fasting: the bottom line in
 * code from the AI's rough carbs, judged against a meal. Null when the code has nothing decisive to add (then the AI's
 * VERDICT line is used).
 */
export function plateTop(name: string, estCarbs: number | undefined, p: FoodPerson, t: T): BottomLine | null {
  const plan = planFromFacts(p.facts);
  const matters = flagsOf(p).on.has('sugar') || !!plan;
  const fasting = inEatingWindow(plan, new Date(p.now)) === false;
  if (!fasting && (!matters || estCarbs == null)) return null;
  const l: FoodLabel = { name, carbs: estCarbs, servings: 1 };
  if (fasting && estCarbs == null) l.calories = 1;
  return analyzeFood(l, p, t, { plate: true }).top ?? null;
}

/* ============================== the graph (lazy database) ============================== */

const label1 = (l: FoodLabel, a: FoodAnalysis) =>
  [l.sodium != null ? `sodium ${l.sodium} mg` : '', l.carbs != null ? `carbs ${l.carbs} g` : '', l.fiber != null ? `fiber ${l.fiber} g` : '', l.addedSugars != null ? `added sugars ${l.addedSugars} g` : '', l.satFat != null ? `saturated fat ${l.satFat} g` : '', l.protein != null ? `protein ${l.protein} g` : '', l.potassium != null ? `potassium ${l.potassium} mg` : '']
    .filter(Boolean)
    .join(', ') + (a.servings ? `; ${a.servings} servings per container` : '');

async function repoOrThrow() {
  const { dbAvailable } = await import('@/lib/db');
  if (!dbAvailable) throw Object.assign(new Error('no health record on this device'), { code: 'norecord' });
  return import('@/lib/repo');
}
const refresh = async () => {
  try {
    const { refreshYou } = await import('@/lib/you');
    refreshYou();
  } catch {}
};

/** The scanned product, as a loose fact (food:label). Same product again: the same record. */
export async function saveFoodScan(pid: string, l: FoodLabel, a: FoodAnalysis, today: string, source: 'photo' | 'chat' = 'photo'): Promise<string> {
  const repo = await repoOrThrow();
  const row = await repo.looseFacts.add(pid, {
    text: `Looked at a food label: ${a.title}${l.serving ? ` (serving ${l.serving})` : ''}. Per serving: ${label1(l, a)}.`,
    category: 'lifestyle',
    tags: JSON.stringify(['food:label', ...(l.name ? [`name=${l.name.slice(0, 60)}`] : [])]),
    happened_on: today,
    source_label: source === 'photo' ? 'Magic Snap' : 'Chat',
    source,
    status: 'confirmed',
  } as never);
  void refresh();
  return (row as { id?: string } | null)?.id ?? '';
}

/** How much they ate: servings (fractions are fine: 0.5 is "a few", 0.25 "a few bites"), or 'all' of the container. */
export type Portion = number | 'all';
export const portionServings = (p: Portion, servings?: number) => (p === 'all' ? (servings && servings > 0 ? servings : 1) : p > 0 ? p : 1);

/** "I ate this": a loose fact (food:ate) with the time and the numbers as tags, so a day can be summed and a later sugar reading linked. */
export async function saveAte(pid: string, l: FoodLabel, a: Pick<FoodAnalysis, 'title'>, portion: Portion, at: number, today: string, what?: string): Promise<{ id: string; servings: number; linked: number }> {
  const repo = await repoOrThrow();
  const sv = portionServings(portion, l.servings);
  const x = (v: number | undefined) => (v == null ? undefined : Math.round(v * sv * 10) / 10);
  const carbs = x(l.carbs);
  const net = x(netCarbs(l));
  const na = x(l.sodium);
  const time = new Date(at).toTimeString().slice(0, 5);
  const row = await repo.looseFacts.add(pid, {
    text: `Ate ${what ? `${what.toLowerCase()} (${sv} serving${sv === 1 ? '' : 's'})` : portion === 'all' ? 'the whole container' : `${sv} serving${sv === 1 ? '' : 's'}`} of ${a.title} at ${time}: ${[carbs != null ? `carbs ${carbs} g` : '', net != null ? `net carbs ${net} g` : '', na != null ? `sodium ${na} mg` : ''].filter(Boolean).join(', ')}.`,
    category: 'lifestyle',
    tags: JSON.stringify(['food:ate', `t=${at}`, `sv=${sv}`, `name=${(l.name ?? a.title).slice(0, 60)}`, ...(carbs != null ? [`carb=${carbs}`] : []), ...(net != null ? [`net=${net}`] : []), ...(na != null ? [`na=${na}`] : [])]),
    happened_on: today,
    source_label: 'I ate this',
    source: 'typed',
    status: 'confirmed',
  } as never);
  const linked = await linkMealsToReadings(pid).catch(() => 0);
  void refresh();
  return { id: (row as { id?: string } | null)?.id ?? '', servings: sv, linked };
}

/** Today's totals from "I ate this" records. */
export function dayTotals(facts: readonly FoodFact[], day: string): { carbs: number; net: number; sodium: number; meals: number } {
  const meals = mealsFromFacts(facts).filter((m) => {
    const d = new Date(m.t);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return iso === day;
  });
  return { carbs: Math.round(meals.reduce((s, m) => s + (m.carbs ?? 0), 0)), net: Math.round(meals.reduce((s, m) => s + (m.net ?? m.carbs ?? 0), 0)), sodium: Math.round(meals.reduce((s, m) => s + (m.sodium ?? 0), 0)), meals: meals.length };
}

/** Link each meal to the sugar reading 1–3 hours after it in the graph ('mentions'), once. Returns how many were new. */
export async function linkMealsToReadings(pid: string): Promise<number> {
  const repo = await repoOrThrow();
  const [facts, vitals] = await Promise.all([repo.looseFacts.list(pid), repo.vitals.list(pid)]);
  const readings: FoodReading[] = vitals
    .filter((v) => v.name === 'Blood sugar' && v.measured_at && Number.isFinite(Number(v.value_text)))
    .map((v) => ({ t: v.measured_at!, kind: 'glucose', mgdl: Number(v.value_text), id: v.id }));
  const pairs = pairMeals(mealsFromFacts(facts), readings).filter((x) => x.meal.id && x.readingId);
  if (!pairs.length) return 0;
  const { query } = await import('@/lib/db');
  const { addLink } = await import('@/lib/graph/store');
  let n = 0;
  for (const x of pairs) {
    const a = `loose_facts:${x.meal.id}`;
    const b = `vitals:${x.readingId}`;
    const have = await query<{ id: string }>('SELECT id FROM graph_links WHERE person_id = ? AND a_ref = ? AND b_ref = ? AND deleted_at IS NULL', pid, a, b).catch(() => []);
    if (have.length) continue;
    if (await addLink(pid, a, 'mentions', b, 'builder', { confidence: 0.9 })) n++;
  }
  return n;
}

/** "I avoid seed oils": a preference fact (eat:noseedoil), or cleared with false. */
export async function saveSeedOilChoice(pid: string, avoid: boolean): Promise<void> {
  const repo = await repoOrThrow();
  for (const r of await repo.looseFacts.list(pid)) if (tagsOf(r.tags).includes(D.NO_SEED_OIL_TAG)) await repo.looseFacts.remove(r.id);
  if (avoid) await repo.looseFacts.add(pid, { text: D.NO_SEED_OIL_TEXT, category: 'preference', tags: JSON.stringify([D.NO_SEED_OIL_TAG]), happened_on: null, source_label: null, source: 'typed', status: 'confirmed' } as never);
  void refresh();
}

/** Everything the check reads, from their record. On web (no database) only the readings. */
export async function loadFoodPerson(pid: string, today: string): Promise<FoodPerson> {
  const base = NO_ONE(today, Date.now());
  const { loadReadings } = await import('@/lib/readings');
  const readings: FoodReading[] = (await loadReadings(pid).catch(() => [])).map((r) => ({ t: r.t, kind: r.kind, sys: r.sys, dia: r.dia, mgdl: r.mgdl }));
  const { dbAvailable } = await import('@/lib/db');
  if (!dbAvailable) return { ...base, readings };
  const repo = await import('@/lib/repo');
  const [conditions, medRows, labs, facts, allergies, person, memory] = await Promise.all([
    repo.conditions.list(pid),
    repo.medications.list(pid),
    repo.labResults.list(pid),
    repo.looseFacts.list(pid),
    repo.allergies.list(pid),
    repo.people.get(pid).catch(() => null),
    repo.facts.list(pid).catch(() => []),
  ]);
  const live = medRows.filter((m) => !m.stopped_on);
  const year = Number(today.slice(0, 4));
  const by = person?.birth_date ? Number(String(person.birth_date).slice(0, 4)) : person?.birth_year;
  return {
    ...base,
    conditions,
    meds: live.map((m) => m.display || m.raw_text || '').filter(Boolean),
    allergies: allergies.map((a) => a.substance).filter(Boolean),
    labs,
    readings,
    facts,
    notes: [...live.map((m) => `${m.display || m.raw_text} ${(m as { dose_text?: string | null }).dose_text ?? ''}`), ...(memory as { text: string }[]).map((f) => f.text)],
    age: by ? year - by : undefined,
    sex: person?.sex === 'F' || person?.sex === 'M' ? person.sex : undefined,
  };
}

export { WAYS, WAY_TEXT, type Way };
