/**
 * Skin and wound timeline (tools/skin.tsx): the rules that turn a spot's photo history into calm
 * next steps. Pure, tested by scripts/sensor-camera-selftest.ts.
 *
 * The AI only compares two photos and answers with fixed words (larger / smaller / more red / edges
 * less clear…). It never names a condition, and it never writes free text that is shown. These rules
 * then decide:
 * - urgent: red streaks, spreading redness, a fever with a wound, pus with pain getting worse, any
 *           animal or human bite, or a foot wound in someone with diabetes → "Get care today", 911 if very sick
 * - soon:   it keeps growing (a mole: any size change), changes color or shape, bleeds, or a wound shows no improvement after
 *           2 weeks → "Show a doctor soon": a video visit with a skin doctor
 * - healing: a wound or rash whose last photo looks smaller
 * - watch:  keep taking photos
 *
 * NEEDS CLINICIAN REVIEW: triggers and retake intervals were written by an engineer from common
 * patient-education advice (ABCDE for moles, wound warning signs). A clinician should confirm them.
 */
export type SpotKind = 'wound' | 'mole' | 'rash' | 'other';
export const SPOT_KINDS: SpotKind[] = ['wound', 'mole', 'rash', 'other'];

export type SizeWord = 'larger' | 'smaller' | 'same' | 'unclear';
export type ColorWord = 'more_red' | 'less_red' | 'darker' | 'lighter' | 'changed' | 'same' | 'unclear';
export type EdgeWord = 'less_clear' | 'clearer' | 'same' | 'unclear';
export type ShapeWord = 'changed' | 'same' | 'unclear';
export type Compare = { size: SizeWord; color: ColorWord; edges: EdgeWord; shape: ShapeWord };

/** One photo and what the person said about it (all optional). `compare` is with the photo before. */
export type PhotoCheck = {
  at: number;
  compare?: Compare | null;
  bled?: boolean;
  fever?: boolean;
  streaks?: boolean;
  spreading?: boolean;
  /** Pus (thick yellow or green fluid) is coming out. */
  pus?: boolean;
  /** The pain is getting worse. */
  painWorse?: boolean;
  /** It started as a bite (animal or human). */
  bite?: boolean;
};

/** About the spot and the person, not one photo: a spot on the foot, and diabetes from the profile. */
export type SpotContext = { foot?: boolean; diabetes?: boolean };

export type SkinLevel = 'urgent' | 'soon' | 'healing' | 'watch';
export type SkinReason = 'streaks' | 'spreadFever' | 'spreading' | 'woundFever' | 'pusPain' | 'bite' | 'diabeticFoot' | 'growing' | 'color' | 'shape' | 'bleeds' | 'noImprove' | 'smaller';
export type SkinAdvice = { level: SkinLevel; reasons: SkinReason[] };

const DAY = 86_400_000;

const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => {
  const s = String(v ?? '')
    .toLowerCase()
    .trim()
    .replace(/[\s-]+/g, '_');
  return (ok as readonly string[]).includes(s) ? (s as T) : d;
};

/** The AI's JSON, cleaned to the fixed words. Anything else becomes "unclear". */
export function normalizeCompare(j: unknown): Compare | null {
  if (!j || typeof j !== 'object') return null;
  const o = j as Record<string, unknown>;
  return {
    size: pick(o.size, ['larger', 'smaller', 'same', 'unclear'] as const, 'unclear'),
    color: pick(o.color, ['more_red', 'less_red', 'darker', 'lighter', 'changed', 'same', 'unclear'] as const, 'unclear'),
    edges: pick(o.edges, ['less_clear', 'clearer', 'same', 'unclear'] as const, 'unclear'),
    shape: pick(o.shape, ['changed', 'same', 'unclear'] as const, 'unclear'),
  };
}

/** The short descriptive phrases to show for one comparison (i18n keys under skin.w_*). */
export function compareWords(c: Compare | null | undefined, kind: SpotKind): string[] {
  if (!c) return [];
  const out: string[] = [];
  if (c.size === 'larger') out.push('w_larger');
  if (c.size === 'smaller') out.push(kind === 'wound' || kind === 'rash' ? 'w_healingSmaller' : 'w_smaller');
  if (c.color === 'more_red') out.push('w_moreRed');
  if (c.color === 'less_red') out.push('w_lessRed');
  if (c.color === 'darker') out.push('w_darker');
  if (c.color === 'lighter') out.push('w_lighter');
  if (c.color === 'changed') out.push('w_colorChanged');
  if (c.edges === 'less_clear') out.push('w_edgesLess');
  if (c.edges === 'clearer') out.push('w_edgesClearer');
  if (c.shape === 'changed') out.push('w_shapeChanged');
  if (!out.length) out.push(c.size === 'same' && c.color === 'same' ? 'w_same' : 'w_unclear');
  return out;
}

/** What to do next, from every photo of one spot (oldest first). */
export function skinAdvice(kind: SpotKind, checks: PhotoCheck[], now = Date.now(), ctx: SpotContext = {}): SkinAdvice {
  const list = [...checks].sort((a, b) => a.at - b.at);
  const last = list.at(-1);
  if (!last) return { level: 'watch', reasons: [] };
  const urgent: SkinReason[] = [];
  const woundLike = kind === 'wound' || !!last.bite;
  if (last.streaks) urgent.push('streaks');
  // Spreading redness is enough on its own; with a fever it says both.
  if (last.spreading) urgent.push(last.fever ? 'spreadFever' : 'spreading');
  if (last.fever && woundLike && !last.spreading) urgent.push('woundFever');
  if (last.pus && last.painWorse) urgent.push('pusPain');
  if (last.bite) urgent.push('bite');
  if (kind === 'wound' && ctx.foot && ctx.diabetes) urgent.push('diabeticFoot');
  if (urgent.length) return { level: 'urgent', reasons: urgent };

  const soon: SkinReason[] = [];
  const cmp = list.map((c) => c.compare).filter((c): c is Compare => !!c);
  const lastCmp = cmp.at(-1);
  // Keeps growing: larger in the last two comparisons. A mole whose size changes at all (larger or smaller) counts.
  const grew = (c?: Compare) => c?.size === 'larger';
  if ((grew(cmp.at(-1)) && grew(cmp.at(-2))) || (kind === 'mole' && (grew(lastCmp) || lastCmp?.size === 'smaller'))) soon.push('growing');
  // Color change. For wounds and rashes, getting less red or lighter is healing, not a change to worry about.
  if (lastCmp) {
    const worry: ColorWord[] = kind === 'mole' ? ['more_red', 'darker', 'lighter', 'changed'] : ['darker', 'changed'];
    if (worry.includes(lastCmp.color)) soon.push('color');
    if (lastCmp.shape === 'changed' || lastCmp.edges === 'less_clear') soon.push('shape');
  }
  if (last.bled) soon.push('bleeds');
  // A wound with no improvement after 2 weeks: no "smaller" in the last 7 days of photos.
  const first = list[0];
  if (kind === 'wound' && now - first.at >= 14 * DAY) {
    const recent = list.filter((c) => c.at >= now - 7 * DAY && c.compare);
    if (!recent.some((c) => c.compare?.size === 'smaller')) soon.push('noImprove');
  }
  if (soon.length) return { level: 'soon', reasons: soon };
  // Only a wound or rash heals; a smaller mole was already sent to "soon" above.
  if (lastCmp?.size === 'smaller' && (kind === 'wound' || kind === 'rash')) return { level: 'healing', reasons: ['smaller'] };
  return { level: 'watch', reasons: [] };
}

/** Days between photos: every 3 days for a wound or rash, monthly for a mole, weekly otherwise. */
export const RETAKE_DAYS: Record<SpotKind, number> = { wound: 3, rash: 3, mole: 30, other: 7 };

/** When the next photo is due (ms). */
export const nextRetake = (kind: SpotKind, lastAt: number) => lastAt + RETAKE_DAYS[kind] * DAY;
