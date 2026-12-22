/**
 * The person's diabetes eating plan: carb goals (per day, per meal, per snack), the way of eating, and eating hours.
 * Saved as ONE loose fact in the graph (tag `diabetes:plan`, numbers as tags) so every answer (Magic Snap, chat, the
 * food guide, the Diabetes page) reads the same plan. Changing it replaces that record. Pure core first; the save is
 * at the bottom.
 */
import type { FoodFact } from '@/lib/food-label';

export type EatingStyle = 'standard' | 'lowcarb' | 'keto' | 'custom';
export type DiabetesPlan = {
  style: EatingStyle;
  /** Grams of total carbs. */
  perDay?: number;
  perMeal?: number;
  perSnack?: number;
  /** Eating window, 24h "HH:MM". Both or neither. */
  windowStart?: string;
  windowEnd?: string;
  /** Net carbs (total minus fiber and sugar alcohols) instead of total carbs. */
  net?: boolean;
};

export const PLAN_TAG = 'diabetes:plan';

/** Starting numbers for each style. The person can change every one. */
export const STYLE_DEFAULTS: Record<EatingStyle, Pick<DiabetesPlan, 'perDay' | 'perMeal' | 'perSnack' | 'net'>> = {
  standard: { perDay: 150, perMeal: 45, perSnack: 15, net: false },
  lowcarb: { perDay: 100, perMeal: 30, perSnack: 10, net: false },
  keto: { perDay: 30, perMeal: 10, perSnack: 5, net: true },
  custom: {},
};

const STYLES: EatingStyle[] = ['standard', 'lowcarb', 'keto', 'custom'];
const tagsOf = (raw: string | null | undefined): string[] => {
  try {
    const v = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const grams = (n: unknown, lo: number, hi: number) => (typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n) : undefined);

/** Keep only sane values (grams 0–600 a day, 0–200 a meal, 0–100 a snack; times as HH:MM, both or neither). */
export function cleanPlan(p: Partial<DiabetesPlan>): DiabetesPlan {
  const style = STYLES.includes(p.style as EatingStyle) ? (p.style as EatingStyle) : 'custom';
  const out: DiabetesPlan = { style };
  const d = grams(p.perDay, 0, 600);
  const m = grams(p.perMeal, 0, 200);
  const s = grams(p.perSnack, 0, 100);
  if (d != null) out.perDay = d;
  if (m != null) out.perMeal = m;
  if (s != null) out.perSnack = s;
  if (p.windowStart && p.windowEnd && HHMM.test(p.windowStart) && HHMM.test(p.windowEnd) && p.windowStart !== p.windowEnd) {
    out.windowStart = p.windowStart;
    out.windowEnd = p.windowEnd;
  }
  if (p.net) out.net = true;
  return out;
}

/** The plan as the graph record: a plain sentence (so search and the AI read it) and tags (so code reads it). */
export function planFact(p: DiabetesPlan): { text: string; tags: string[] } {
  const c = cleanPlan(p);
  const unit = c.net ? 'g net carbs' : 'g carbs';
  const parts = [
    c.perDay != null ? `carb goal ${c.perDay} ${unit} per day` : '',
    c.perMeal != null ? `${c.perMeal} ${unit} per meal` : '',
    c.perSnack != null ? `${c.perSnack} ${unit} per snack` : '',
    c.windowStart ? `eating hours ${c.windowStart} to ${c.windowEnd}` : '',
  ].filter(Boolean);
  const style = { standard: 'standard', lowcarb: 'low carb', keto: 'keto', custom: 'my own' }[c.style];
  return {
    text: `Diabetes eating plan (${style}): ${parts.join(', ') || 'no numbers set'}.`,
    tags: [
      PLAN_TAG,
      `style=${c.style}`,
      ...(c.perDay != null ? [`day=${c.perDay}`] : []),
      ...(c.perMeal != null ? [`meal=${c.perMeal}`] : []),
      ...(c.perSnack != null ? [`snack=${c.perSnack}`] : []),
      ...(c.windowStart ? [`from=${c.windowStart}`, `to=${c.windowEnd}`] : []),
      ...(c.net ? ['net=1'] : []),
    ],
  };
}

/** The saved plan from their loose facts (newest wins), or null. */
export function planFromFacts(facts: readonly FoodFact[]): DiabetesPlan | null {
  const rows = facts.filter((f) => tagsOf(f.tags).includes(PLAN_TAG)).sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0));
  if (!rows.length) return null;
  const tags = tagsOf(rows[0].tags);
  const v = (k: string) => tags.find((s) => s.startsWith(`${k}=`))?.slice(k.length + 1);
  const n = (k: string) => {
    const x = Number(v(k));
    return v(k) != null && Number.isFinite(x) ? x : undefined;
  };
  return cleanPlan({ style: v('style') as EatingStyle, perDay: n('day'), perMeal: n('meal'), perSnack: n('snack'), windowStart: v('from'), windowEnd: v('to'), net: v('net') === '1' });
}

/** "20:00" → "8 PM", "07:30" → "7:30 AM" (how people in the US read the clock). */
export function clockText(hhmm: string): string {
  const h = Number(hhmm.slice(0, 2));
  const m = hhmm.slice(3, 5);
  if (!Number.isFinite(h)) return hhmm;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m === '00' ? '' : `:${m}`} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Minutes since midnight for "HH:MM". */
const mins = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
/** Is this time inside the eating hours? Handles windows that cross midnight. No window → null. */
export function inEatingWindow(p: DiabetesPlan | null, at: Date): boolean | null {
  if (!p?.windowStart || !p.windowEnd) return null;
  const t = at.getHours() * 60 + at.getMinutes();
  const a = mins(p.windowStart);
  const b = mins(p.windowEnd);
  return a < b ? t >= a && t < b : t >= a || t < b;
}

/** Save (replace) the plan in the graph. */
export async function saveDiabetesPlan(pid: string, p: Partial<DiabetesPlan>, today: string): Promise<DiabetesPlan> {
  const plan = cleanPlan(p);
  const { text, tags } = planFact(plan);
  const repo = await import('@/lib/repo');
  for (const r of await repo.looseFacts.list(pid)) if (tagsOf(r.tags).includes(PLAN_TAG)) await repo.looseFacts.remove(r.id);
  await repo.looseFacts.add(pid, { text, category: 'preference', tags: JSON.stringify(tags), happened_on: today, source_label: 'Diabetes page', source: 'typed', status: 'confirmed' } as never);
  try {
    const { refreshYou } = await import('@/lib/you');
    refreshYou();
  } catch {}
  return plan;
}
