/**
 * Skin and wound timeline (tools/skin.tsx): the rules that turn a spot's photo history into calm
 * next steps. Pure, tested by scripts/sensor-camera-selftest.ts.
 *
 * The AI only compares two photos and answers with fixed words (larger / smaller / more red / edges
 * less clear…). It never names a condition, and it never writes free text that is shown. These rules
 * then decide:
 * - urgent: red streaks, or spreading redness with a fever → urgent care now, 911 if very sick
 * - soon:   it keeps growing, changes color or shape, bleeds, or a wound shows no improvement after
 *           2 weeks → "Show a doctor soon": a video visit with a skin doctor
 * - healing: the last photo looks smaller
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
export type PhotoCheck = { at: number; compare?: Compare | null; bled?: boolean; fever?: boolean; streaks?: boolean; spreading?: boolean };

export type SkinLevel = 'urgent' | 'soon' | 'healing' | 'watch';
export type SkinReason = 'streaks' | 'spreadFever' | 'growing' | 'color' | 'shape' | 'bleeds' | 'noImprove' | 'smaller';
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
export function skinAdvice(kind: SpotKind, checks: PhotoCheck[], now = Date.now()): SkinAdvice {
  const list = [...checks].sort((a, b) => a.at - b.at);
  const last = list.at(-1);
  if (!last) return { level: 'watch', reasons: [] };
  const urgent: SkinReason[] = [];
  if (last.streaks) urgent.push('streaks');
  if (last.spreading && last.fever) urgent.push('spreadFever');
  if (urgent.length) return { level: 'urgent', reasons: urgent };

  const soon: SkinReason[] = [];
  const cmp = list.map((c) => c.compare).filter((c): c is Compare => !!c);
  const lastCmp = cmp.at(-1);
  // Keeps growing: larger in the last two comparisons. A mole that grows at all counts.
  const grew = (c?: Compare) => c?.size === 'larger';
  if ((grew(cmp.at(-1)) && grew(cmp.at(-2))) || (kind === 'mole' && grew(lastCmp))) soon.push('growing');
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
  if (lastCmp?.size === 'smaller') return { level: 'healing', reasons: ['smaller'] };
  return { level: 'watch', reasons: [] };
}

/** Days between photos: every 3 days for a wound or rash, monthly for a mole, weekly otherwise. */
export const RETAKE_DAYS: Record<SpotKind, number> = { wound: 3, rash: 3, mole: 30, other: 7 };

/** When the next photo is due (ms). */
export const nextRetake = (kind: SpotKind, lastAt: number) => lastAt + RETAKE_DAYS[kind] * DAY;
