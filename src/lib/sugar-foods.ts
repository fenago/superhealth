/**
 * Food for high blood sugar (owner, Dec 2026): who it is for, the keto caution for their own medicine, the chat's
 * answer without the AI, and the way of eating they are trying, saved to the graph.
 *
 * - For whom: a sugar condition on their list (diabetes, prediabetes, high blood sugar), a recent A1c of 5.7 or more
 *   or a high glucose result, or a diabetes medicine. Otherwise it only shows when they ask or open it.
 * - Keto: insulin and the sulfonylureas can drop sugar too low with very few carbs; the SGLT2 medicines can cause
 *   ketoacidosis even with normal sugar. Their own medicine is named first. Never "stop" or "change" a medicine.
 * - The way they try (Mediterranean, plate, lower-carb, keto) is one loose fact, category preference, tag eat:way:
 *   in the graph, never kv (AGENTS.md). Picking again replaces it.
 *
 * Pure except the two storage functions, which load the database lazily (scripts/sugar-foods-selftest.ts).
 * Words: i18n/sugar.ts. Data: data/sugar-foods.ts.
 */
import type { MessageKey, Vars } from '@/i18n';
import { KETO_MEDS, OTHER_SUGAR_MEDS, PLATE, WAY_TEXT, WAYS, type Way } from '@/data/sugar-foods';

type T = (key: MessageKey, vars?: Vars) => string;

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/* ---------------- medicines ---------------- */

export type KetoFamily = (typeof KETO_MEDS)[number]['family'];
const FAMILY = new Map<string, KetoFamily>(KETO_MEDS.flatMap((f) => f.names.map((n) => [n, f.family] as const)));
const OTHER = new Set(OTHER_SUGAR_MEDS);

/** The keto family of a saved medicine ("Jardiance 10 mg" → sglt2), 'other' for another diabetes medicine, else null. */
export function sugarMedKind(name: string): KetoFamily | 'other' | null {
  const words = fold(name).split(' ');
  for (const w of words) {
    const f = FAMILY.get(w);
    if (f) return f;
  }
  return words.some((w) => OTHER.has(w)) ? 'other' : null;
}

export type KetoCaution = { kind: 'low' | 'sglt2'; med: string };
/** The keto cautions for their own medicines: one per medicine, the SGLT2 ones (most serious) first. */
export function ketoCautions(meds: readonly string[]): KetoCaution[] {
  const out: KetoCaution[] = [];
  for (const m of meds) {
    const k = sugarMedKind(m);
    if (k === 'sglt2') out.push({ kind: 'sglt2', med: m.trim() });
    else if (k === 'insulin' || k === 'sulfonylurea') out.push({ kind: 'low', med: m.trim() });
  }
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'sglt2' ? -1 : 1));
}

/** Keto and lower-carb ask "Have you talked with your doctor?" before saving when a medicine needs it, or none are saved. */
export const needsDoctorAsk = (way: Way, meds: readonly string[]) => (way === 'keto' || way === 'lowcarb') && (!meds.length || ketoCautions(meds).length > 0);

/* ---------------- who it is for ---------------- */

const SUGAR_CONDITION = /\b(diabet\w*|prediabet\w*|pre diabet\w*|high (blood )?sugar|blood sugar|hyperglyc\w*|insulin resistan\w*|t2dm|t1dm|dm2|azucar alta|dyabet\w*|predyabet\w*|sik wo)\b/;
/** A condition about blood sugar: by its words or its code (form c_sugar, ICD-10 E08–E13 and R73). */
export function isSugarCondition(label: string, code?: string | null): boolean {
  if (/insipidus/i.test(label)) return false;
  if (code && /^(c_sugar|e0[89]|e1[0-3]|r73)/i.test(code.trim())) return true;
  return SUGAR_CONDITION.test(fold(label));
}

export const HIGH_A1C = 5.7;
export const HIGH_FASTING_GLUCOSE = 100;
/** A glucose not marked fasting may be after a meal: only 140 or more, or the lab's own high flag, counts. */
export const HIGH_RANDOM_GLUCOSE = 140;
const isA1c = (key: string, name?: string | null) => /a1c/i.test(key) || /a1c/i.test(name ?? '');
const isGlucose = (key: string, name?: string | null) => /^(glu|glucose)$/i.test(key) || /^(fasting )?(blood )?(glucose|sugar)\b/i.test(name ?? '');

export type SugarCondition = { label: string; code?: string | null; category?: string | null; clinical_status?: string | null };
export type SugarLab = { test_key: string; name?: string | null; value: number | null; unit?: string | null; observed_on: string | null; flag?: string | null };
export type SugarWhy = { kind: 'condition'; name: string } | { kind: 'lab'; test: string; value: string } | { kind: 'med'; med: string };

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / 86_400_000);

/**
 * Why the guide is for this person, or null (then it shows only when they ask). A condition comes first, then a
 * high A1c or glucose in the last two years (the newest of each test), then a diabetes medicine.
 */
export function sugarWhy(x: { conditions: readonly SugarCondition[]; labs: readonly SugarLab[]; meds: readonly string[]; today: string }): SugarWhy | null {
  const cond = x.conditions.find((c) => (c.category ?? 'condition') === 'condition' && c.clinical_status !== 'resolved' && isSugarCondition(c.label, c.code));
  if (cond) return { kind: 'condition', name: cond.label };
  const newest = (match: (l: SugarLab) => boolean) =>
    x.labs.filter((l) => match(l) && typeof l.value === 'number' && l.observed_on && /^\d{4}-\d{2}-\d{2}/.test(l.observed_on)).sort((a, b) => (b.observed_on! > a.observed_on! ? 1 : -1))[0];
  const recent = (l: SugarLab | undefined) => !!l && daysBetween(l.observed_on!.slice(0, 10), x.today) <= 730;
  const a1c = newest((l) => isA1c(l.test_key, l.name));
  if (recent(a1c) && a1c!.value! >= HIGH_A1C) return { kind: 'lab', test: 'A1c', value: `${a1c!.value}%` };
  const glu = newest((l) => isGlucose(l.test_key, l.name) && !/mmol/i.test(l.unit ?? ''));
  const fasting = /fasting|ayunas|ajen/i.test(`${glu?.name ?? ''} ${glu?.test_key ?? ''}`);
  if (recent(glu) && (glu!.value! >= (fasting ? HIGH_FASTING_GLUCOSE : HIGH_RANDOM_GLUCOSE) || /^h/i.test(glu!.flag ?? ''))) return { kind: 'lab', test: 'glucose', value: `${glu!.value} ${glu!.unit || 'mg/dL'}` };
  const med = x.meds.find((m) => sugarMedKind(m));
  return med ? { kind: 'med', med: med.trim() } : null;
}

/** The "For you" line for a reason. */
export function whyLine(w: SugarWhy, t: T): string {
  if (w.kind === 'condition') return t('sugar.forYouCondition', { name: w.name });
  if (w.kind === 'lab') return t('sugar.forYouLab', { test: w.test, value: w.value });
  return t('sugar.forYouMed', { med: w.med });
}

/* ---------------- the chat ---------------- */

const SUGAR_WORD = /\b(high (blood )?sugar|blood sugar|sugar|sugars|diabet\w*|prediabet\w*|a1c|glucose|azucar|glucosa|sik|dyabet\w*|predyabet\w*)\b/;
const FOOD_WORD = /\b(eat|eating|food|foods|snack|snacks|diet|meal|meals|carb|carbs|carbohydrates?|breakfast|lunch|dinner|comer|comida|comidas|dieta|merienda|meriendas|desayuno|cena|carbohidratos?|manje|goute|rejim|kabonidrat)\b/;
/** Named eating ways and snacks. "Quest" alone is the lab company, so only Quest chips or bars count. */
const NAMED = /\b(keto|ketogenic|cetogenica|quest (protein )?(bars?|chips|snacks?)|barras? quest|chips quest|ba quest|mediterranean|mediterranea|mediteraneyen|low carb|lower carb|plate method|zero sugar|sugar free|sin azucar|san sik)\b/;
/** About a medicine, a test or a price: those have their own answers. */
const NOT_FOOD = /\b(pills?|medicines?|medication|meds|metformin|dose|tablets?|pastillas?|medicinas?|grenn|medikaman|test|tests|lab|labs|blood draw|fasting for|ayunas|tes|price|cost|costs|cuesta|precio|pri)\b/;

/* Safety first (clinical-safety review): a low sugar now, or being sick with diabetes, on keto or an SGLT2 medicine,
   is answered with what to do and a 911 button before any food advice (chat.ts runs this first). */
const LOW_NOW = [
  /\b(have|having|had|got|get|getting|feel|feeling|it s|its|for a) (a )?(low blood sugar|low sugar|low glucose)\b/,
  /\blow blood sugar\b(?! (snacks?|foods?|diet|drinks?|options?|bars?|chips|cereal|yogurt|recipes?|desserts?|fruits?|meals?|bread))/,
  /\b(sugar|glucose|azucar|glucosa|sik)( mwen| is| was| went| got| feels| dropped| esta| me| se)*( so| too| very| really| muy| tro)? (low|baja|bajo|ba)\b/,
  /\b(sugar|glucose)( is| was)? (dropped|dropping|crashing|crashed)\b/,
  /\b(hypo|hypoglyc\w*|hipoglucemi\w*|ipoglisemi\w*|bajon de azucar|baja de azucar|sik (mwen )?desann|sik ba)\b/,
];
const LOW_FEEL = /\b(shaky|shaking|sweaty|sweating|dizzy|lightheaded|tembl\w*|sudor\w*|sudando|mareado|mareada|tranble|ap swe|tet vire|tet mwen vire)\b/;
const SICK = /\b(vomit\w*|throwing up|threw up|throw up|keep throwing|nause\w*|naus\w*|(belly|stomach|abdominal|tummy) (pain|hurts?|aches?|cramps?)|(belly|stomach|tummy) (really |very )?hurts|my (belly|stomach|tummy) hurts|breathing (fast|hard|heavy)|(fast|hard|heavy) breathing|hard to breathe|can t breathe|ketones?|confused|dolor de (barriga|estomago|panza|vientre)|me duele (la barriga|el estomago|la panza)|respir\w* (rapido|dificil|fuerte)|vomi|ke plen|vant (mwen )?(ap )?fe (m )?mal|respire (vit|difisil|rapid|fo))\b/;
const SGLT2_NAMES = new RegExp(`\\b(${(KETO_MEDS.find((f) => f.family === 'sglt2')?.names ?? []).join('|')})\\b`);

export type SugarSafety = 'low' | 'sick';
/** A low sugar now ("my sugar is low and I feel shaky"), or sick with diabetes, keto or an SGLT2 medicine. Else null. */
export function sugarSafety(text: string): SugarSafety | null {
  const t = fold(text);
  if (!t) return null;
  const sugar = SUGAR_WORD.test(t);
  if (SICK.test(t) && (sugar || /\b(keto|ketogenic|cetogenica|low carb)\b/.test(t) || SGLT2_NAMES.test(t))) return 'sick';
  // A sugar number of 70 or more is not low, whatever they feel (answer-notes.ts isLowSugar handles numbers under 70).
  const n = /\b(sugar|glucose|azucar|glucosa|sik)\b[^0-9]{0,24}(\d{2,3})\b/.exec(t);
  if (n && Number(n[2]) >= 70) return null;
  if (LOW_NOW.some((re) => re.test(t)) || (LOW_FEEL.test(t) && sugar)) return 'low';
  return null;
}

/** "What can I eat with high sugar?", "is keto good for diabetes?", "are Quest bars ok?" in en/es/ht. Never with a number. */
export function isSugarFoodQuestion(text: string): boolean {
  const t = fold(text);
  if (!t || /\d/.test(t) || sugarSafety(text)) return false;
  if (NAMED.test(t)) return !/\b(quest diagnostics|quest lab)\b/.test(t);
  return SUGAR_WORD.test(t) && FOOD_WORD.test(t) && !NOT_FOOD.test(t);
}

export type SugarTopic = 'keto' | 'quest' | 'mediterranean' | 'general';
export function sugarTopic(text: string): SugarTopic {
  const t = fold(text);
  if (/\b(keto|ketogenic|cetogenica|low carb|lower carb)\b/.test(t)) return 'keto';
  if (/\bquest\b|\b(sugar free|zero sugar|sin azucar|san sik|snacks?|merienda|goute)\b/.test(t)) return 'quest';
  if (/\b(mediterranean|mediterranea|mediteraneyen)\b/.test(t)) return 'mediterranean';
  return 'general';
}

/** The ```chart block the chat draws as bars (components/charts.tsx CostBars): the plate split. */
export const plateBlock = (t: T) =>
  '```chart\n' + JSON.stringify({ title: t('sugar.plateTitle'), unit: '%', bars: PLATE.map((p) => ({ label: t(`sugar.${p.key}` as MessageKey), value: p.pct })), note: t('sugar.plateSource') }) + '\n```';

/** The short answer from the guide, with their own medicine's keto caution first. No AI. */
export function sugarAnswer(text: string, meds: readonly string[], t: T): string {
  const topic = sugarTopic(text);
  const cautions = ketoCautions(meds);
  const mine = cautions.map((c) => t(c.kind === 'sglt2' ? 'sugar.ketoSglt2' : 'sugar.ketoLow', { med: c.med }));
  const parts =
    topic === 'keto'
      ? [...mine, t('sugar.chatKeto'), t('sugar.chatMed'), t('sugar.chatIntro'), plateBlock(t)]
      : topic === 'quest'
        ? [t('sugar.chatQuest'), t('sugar.chatSwaps')]
        : topic === 'mediterranean'
          ? [t('sugar.chatMed'), t('sugar.chatIntro'), plateBlock(t)]
          : [t('sugar.chatIntro'), plateBlock(t), t('sugar.chatSwaps')];
  return [...parts, mine.length ? t('sugar.noChange') : '', t('sugar.chatDoctor')].filter(Boolean).join('\n\n');
}

/* ---------------- the way they are trying (graph: loose_facts, eat:way) ---------------- */

export const WAY_TAG = 'eat:way';
const tagsOf = (raw: string | null | undefined): string[] => {
  try {
    const v = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
/** The way saved in their facts, or null. */
export function wayFromFacts(facts: readonly { text: string; tags?: string | null }[]): Way | null {
  const f = facts.find((x) => tagsOf(x.tags).includes(WAY_TAG));
  return f ? (WAYS.find((w) => WAY_TEXT[w] === f.text) ?? null) : null;
}

/** What the screen needs, read from their record. Nothing on web (no database). */
export async function loadSugarFoods(pid: string, today: string): Promise<{ why: SugarWhy | null; meds: string[]; way: Way | null }> {
  const { dbAvailable } = await import('@/lib/db');
  if (!dbAvailable) return { why: null, meds: [], way: null };
  const repo = await import('@/lib/repo');
  const [conditions, medRows, labs, facts] = await Promise.all([repo.conditions.list(pid), repo.medications.list(pid), repo.labResults.list(pid), repo.looseFacts.list(pid)]);
  const meds = medRows.filter((m) => !m.stopped_on).map((m) => m.display || m.raw_text || '').filter(Boolean);
  return { why: sugarWhy({ conditions, labs, meds, today }), meds, way: wayFromFacts(facts) };
}

/** Save the way they are trying (replaces the one before), or clear it with null. */
export async function saveWay(pid: string, way: Way | null): Promise<void> {
  const { dbAvailable } = await import('@/lib/db');
  if (!dbAvailable) throw Object.assign(new Error('no health record on this device'), { code: 'norecord' });
  const repo = await import('@/lib/repo');
  for (const r of await repo.looseFacts.list(pid)) if (tagsOf(r.tags).includes(WAY_TAG)) await repo.looseFacts.remove(r.id);
  if (way)
    await repo.looseFacts.add(pid, { text: WAY_TEXT[way], category: 'preference', tags: JSON.stringify([WAY_TAG]), happened_on: null, source_label: null, source: 'typed', status: 'confirmed' } as never);
  try {
    const { refreshYou } = await import('@/lib/you');
    refreshYou();
  } catch {}
}
