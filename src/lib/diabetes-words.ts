/**
 * The chat's words for the Diabetes page (lib/diabetes.ts): "open my diabetes page" and a carb goal typed in. Pure
 * and light (app-features.ts reads it for every message). Checked by scripts/diabetes-selftest.ts.
 */
import type { DiabetesPlan } from '@/lib/diabetes-plan';
import { sugarMedKind } from '@/lib/sugar-foods';

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export type DiabetesMedFamily = 'insulin' | 'glp1' | 'sglt2' | 'sulfonylurea' | 'dpp4' | 'metformin';
/** Once a week: semaglutide shots (Ozempic, Wegovy), tirzepatide, dulaglutide, extended exenatide. */
const GLP1_WEEKLY = ['ozempic', 'wegovy', 'semaglutide', 'tirzepatide', 'mounjaro', 'zepbound', 'dulaglutide', 'trulicity', 'bydureon'];
/** Every day: semaglutide pills (Rybelsus), liraglutide, exenatide twice a day, lixisenatide. */
const GLP1_DAILY = ['rybelsus', 'liraglutide', 'victoza', 'saxenda', 'exenatide', 'byetta', 'lixisenatide', 'adlyxin', 'orforglipron'];
const DPP4 = ['sitagliptin', 'januvia', 'janumet', 'linagliptin', 'tradjenta', 'jentadueto', 'saxagliptin', 'onglyza', 'kombiglyze', 'alogliptin', 'nesina', 'kazano'];
const METFORMIN = ['metformin', 'glucophage', 'glumetza', 'fortamet', 'riomet'];

/** A diabetes medicine's family, and whether it is usually taken once a week. Null for anything else. */
export function diabetesMed(name: string): { family: DiabetesMedFamily; weekly: boolean } | null {
  const k = sugarMedKind(name);
  if (k === 'insulin' || k === 'sglt2' || k === 'sulfonylurea') return { family: k, weekly: false };
  const words = fold(name).split(' ');
  const has = (list: string[]) => words.some((w) => list.includes(w));
  // Semaglutide as a pill (Rybelsus, the Wegovy pill) is daily; only the Bydureon pen stays weekly with exenatide.
  const pill = words.some((w) => /^(oral|tablets?|pills?)$/.test(w));
  if ((has(GLP1_DAILY) && !words.includes('bydureon')) || (pill && (words.includes('semaglutide') || words.includes('wegovy')))) return { family: 'glp1', weekly: false };
  if (has(GLP1_WEEKLY)) return { family: 'glp1', weekly: true };
  if (has(DPP4)) return { family: 'dpp4', weekly: false };
  if (has(METFORMIN)) return { family: 'metformin', weekly: false };
  return null;
}

/** "Open my diabetes page", "set my carbs", "carb goal", "remind me to take my insulin" in en/es/ht. */
export function isDiabetesPageAsk(text: string): boolean {
  const t = fold(text);
  if (!t) return false;
  if (/^(open |show |go to |abrir |abre |louvri )?(my |mi |paj )?(diabetes|dyabet)( page| center| centre)?( mwen)?$/.test(t)) return true;
  if (/\b(diabetes (page|center|centre|plan)|carb (goal|goals|limit|limits|budget)|set (my )?carbs?|my carbs? (goal|limit))\b/.test(t)) return true;
  if (/\bremind me to (take|use|do) (my )?(insulin|ozempic|wegovy|mounjaro|zepbound|trulicity|victoza|rybelsus|metformin|jardiance|farxiga|glp ?1|shot|injection)\b/.test(t)) return true;
  if (/\b(pagina de (la )?diabetes|meta de carbohidratos|limite de carbohidratos|recuerdame (tomar|ponerme) (la |mi )?(insulina|ozempic)|paj dyabet|objektif kabonidrat|fe m sonje pran ensilin)\b/.test(t)) return true;
  return false;
}

/**
 * A carb goal typed in the chat: "set my carb goal to 30 g a day", "45 carbs per meal", "meta de 30 gramos al día".
 * Needs a carb word and a number with day, meal or snack. Null otherwise.
 */
export function carbGoalSaid(text: string): Partial<DiabetesPlan> | null {
  const t = fold(text);
  if (!/\b(carbs?|carbohydrates?|carbohidratos?|kabonidrat|carb goal)\b/.test(t)) return null;
  if (!/\b(goal|limit|set|want|keep|only|budget|meta|limite|quiero|objektif|vle|mete)\b/.test(t)) return null;
  const out: Partial<DiabetesPlan> = {};
  const re = /\b(\d{1,3})\s*(?:g|grams?|gramos?|gram|carbs?|net carbs?|carbohidratos?|kabonidrat)?\s*(?:of carbs?\s*)?(?:a|an|per|each|every|por|al|cada|pa|chak|nan)?\s*(?:la\s*)?(day|daily|dia|jou|meal|meals|comida|comidas|repa|snack|snacks|merienda|goute)\b/g;
  for (const m of t.matchAll(re)) {
    const n = Number(m[1]);
    const w = m[2];
    if (/^(day|daily|dia|jou)$/.test(w)) out.perDay = n;
    else if (/^(meal|meals|comida|comidas|repa)$/.test(w)) out.perMeal = n;
    else out.perSnack = n;
  }
  if (out.perDay == null && out.perMeal == null && out.perSnack == null) return null;
  if (/\bnet\b|\bnetos?\b/.test(t)) out.net = true;
  const ok = (n: number | undefined, hi: number) => n == null || (n >= 0 && n <= hi);
  return ok(out.perDay, 600) && ok(out.perMeal, 200) && ok(out.perSnack, 100) ? out : null;
}

export type ReminderLite = { title: string; ref?: string };
/** The diabetes medicines that have no reminder yet (by the reminder's link, or one named for that medicine). */
export function medsWithoutReminder(meds: readonly { id: string; name: string }[], reminders: readonly ReminderLite[]): { id: string; name: string }[] {
  return meds.filter((m) => {
    if (!diabetesMed(m.name)) return false;
    const first = fold(m.name).split(' ')[0];
    return !reminders.some((r) => r.ref === `med:${m.id}` || (!!first && fold(r.title).split(' ').includes(first)));
  });
}

/** "Set up your diabetes page" on Home: they have diabetes or prediabetes, and no plan yet or a diabetes medicine with no reminder. */
export function needsSetup(x: { has: boolean; planSaved: boolean; medsNoReminder: number }): boolean {
  return x.has && (!x.planSaved || x.medsNoReminder > 0);
}
