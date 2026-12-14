/**
 * Body basics for each person: height, weight (with dates, so it shows change over time), waist,
 * smoking, alcohol and exercise. These shape lab ranges, medicine doses the pharmacist checks,
 * screening advice and every AI answer (ai-profile.ts adds the line). Saved on this phone only.
 *
 * The math and the profile line are pure (checked by scripts/care-selftest.ts with bun); storage is
 * loaded lazily.
 */
export type Smoke = 'never' | 'former' | 'current';
export type Drink = 'none' | 'some' | 'most';
export type WeightEntry = { at: number; lb: number };
export type Body = {
  /** Height in inches. */
  heightIn?: number;
  weights?: WeightEntry[];
  /** Waist in inches. */
  waistIn?: number;
  smoke?: Smoke;
  drink?: Drink;
  /** Days a week with 30 minutes of movement. */
  activeDays?: number;
  updated?: number;
};

export const inToCm = (i: number) => Math.round(i * 2.54);
export const lbToKg = (lb: number) => Math.round(lb * 0.4536 * 10) / 10;
export const ftIn = (i: number) => `${Math.floor(i / 12)} ft ${Math.round(i % 12)} in`;

/** "5'10", "5 ft 10", "70 in", "178 cm" → inches. */
export function parseHeight(s: string): number | undefined {
  // iPhone keyboards type curly quotes (5’10”).
  const t = s.trim().toLowerCase().replace(/[’‘′`]/g, "'").replace(/[”“″]/g, '"');
  let m = /^(\d)\s*(?:'|ft|feet|pies?)\s*(\d{1,2}(?:\.\d)?)?\s*(?:"|in|inches|pulgadas)?$/.exec(t);
  if (m) return Number(m[1]) * 12 + Number(m[2] ?? 0);
  m = /^(\d{2,3}(?:\.\d)?)\s*cm$/.exec(t);
  if (m) return Math.round((Number(m[1]) / 2.54) * 10) / 10;
  m = /^(\d{2}(?:\.\d)?)\s*(?:in|inches|")?$/.exec(t);
  if (m && Number(m[1]) >= 30 && Number(m[1]) <= 96) return Number(m[1]);
  return undefined;
}
/** "180", "180 lb", "82 kg" → pounds. */
export function parseWeight(s: string): number | undefined {
  const m = /^(\d{2,3}(?:\.\d)?)\s*(lb|lbs|pounds|libras|kg|kilos?)?$/i.exec(s.trim());
  if (!m) return undefined;
  const n = Number(m[1]);
  const lb = /^k/i.test(m[2] ?? '') ? Math.round(n / 0.4536) : n;
  return lb >= 20 && lb <= 900 ? lb : undefined;
}

export const latestWeight = (b: Body): WeightEntry | undefined => [...(b.weights ?? [])].sort((a, c) => c.at - a.at)[0];

/** Body mass index from height and the latest weight, one decimal. */
export function bmi(b: Body): number | undefined {
  const w = latestWeight(b);
  if (!b.heightIn || !w) return undefined;
  return Math.round(((703 * w.lb) / (b.heightIn * b.heightIn)) * 10) / 10;
}

/** Change since the first saved weight: "-6 lb since Mar 2026". */
export function weightChange(b: Body): { lb: number; since: number } | undefined {
  const ws = [...(b.weights ?? [])].sort((a, c) => a.at - c.at);
  if (ws.length < 2) return undefined;
  return { lb: Math.round((ws[ws.length - 1].lb - ws[0].lb) * 10) / 10, since: ws[0].at };
}

const SMOKE: Record<Smoke, string> = { never: 'never smoked', former: 'used to smoke', current: 'smokes now' };
const DRINK: Record<Drink, string> = { none: 'no alcohol', some: 'some alcohol', most: 'alcohol most days' };
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

/** One line for the AI profile, or '' when nothing is saved. */
export function bodyLine(b: Body | null | undefined): string {
  if (!b) return '';
  const w = latestWeight(b);
  const ch = weightChange(b);
  const bits = [
    b.heightIn ? `height ${ftIn(b.heightIn)} (${inToCm(b.heightIn)} cm)` : '',
    w ? `weight ${w.lb} lb (${lbToKg(w.lb)} kg) on ${day(w.at)}` : '',
    ch && ch.lb ? `${ch.lb > 0 ? '+' : ''}${ch.lb} lb since ${day(ch.since)}` : '',
    bmi(b) ? `BMI ${bmi(b)}` : '',
    b.waistIn ? `waist ${b.waistIn} in` : '',
    b.smoke ? SMOKE[b.smoke] : '',
    b.drink ? DRINK[b.drink] : '',
    b.activeDays !== undefined ? `active ${b.activeDays} days a week` : '',
  ].filter(Boolean);
  return bits.length ? `Body: ${bits.join('; ')}` : '';
}

/** Add today's weight (replaces one saved the same day). */
export function withWeight(b: Body, lb: number, at = Date.now()): Body {
  const d = day(at);
  const rest = (b.weights ?? []).filter((x) => day(x.at) !== d);
  return { ...b, weights: [...rest, { at, lb }].sort((a, c) => a.at - c.at).slice(-200), updated: at };
}

/* ---------------- storage (per person, on this phone) ---------------- */

const key = (pid: string) => `hsl-body-${pid}`;
const store = async () => (await import('@/lib/store')).default;

export async function loadBody(pid: string): Promise<Body> {
  try {
    return JSON.parse((await (await store()).getItem(key(pid))) ?? '{}') as Body;
  } catch {
    return {};
  }
}
export async function saveBody(pid: string, b: Body) {
  await (await store()).setItem(key(pid), JSON.stringify({ ...b, updated: Date.now() }));
  try {
    const { refreshYou } = await import('@/lib/you');
    refreshYou();
  } catch {}
}
