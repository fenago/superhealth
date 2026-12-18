/**
 * Two readers that check each other (graph-core.md 0b). The rules (no AI) and the AI read the same
 * source; this merges what they found. Pure; tested by scripts/reader-check-selftest.ts and measured
 * by scripts/reader-bench-selftest.ts.
 *
 *   both found it, same values   → by 'both', high confidence
 *   only the rules found it      → kept as read (the rules are exact on what they read)
 *   only the AI found it         → kept only if its words are on the source (ground.ts), offered as a
 *                                  suggestion to confirm ("possibly missed"); otherwise dropped and counted
 *   both found it, values differ → the rules' value is kept and marked for review, with the AI's shown
 *
 * Nothing the rules read is ever overwritten. The AI may fill a field the rules left empty, only when
 * that value is on the source too; such fields are listed in `filled`.
 */
import { fold, groundItem, locate, sameValue, type GroundSpec } from '@/lib/reader/ground';
import type { CrossCounts, CrossResult, Dropped, ReaderItem } from '@/lib/reader/types';

export type CrossSpec = {
  /** What must be on the source for an AI item to count. */
  ground: GroundSpec;
  /** Fields compared between the readers: a difference marks the item for review. */
  compare: string[];
  /** Fields the AI may fill where the rules left them empty (checked against the source). */
  fill?: string[];
  /** The same thing under another name ("HbA1c" = "Hemoglobin A1c"); default: the name, folded. */
  sameKey?: (item: ReaderItem) => string;
};

export const CONFIDENCE = { both: 0.95, rules: 0.85, ai: 0.6, review: 0.5 } as const;

const plainName = (s: string) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%+]+/g, ' ')
    .trim();

/** Edit distance between two short strings. */
function lev(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** Two spellings of one name, as a scan garbles them: at most a quarter of the letters differ (OCR swaps free). */
export function closeName(a: string, b: string): boolean {
  const x = fold(a).t;
  const y = fold(b).t;
  if (x.length < 4 || y.length < 4) return false;
  return lev(x, y) <= Math.max(1, Math.floor(Math.max(x.length, y.length) / 4));
}

/** Merge the rules' items and the AI's items read from the same source. `specFor` gives the rules per kind. */
export function crossCheck(source: string, rules: ReaderItem[], ai: ReaderItem[], specFor: (kind: ReaderItem['kind']) => CrossSpec | null): CrossResult {
  const counts: CrossCounts = { agree: 0, rulesOnly: 0, aiOnly: 0, disagree: 0, hallucinated: 0, fieldsDropped: 0 };
  const dropped: Dropped[] = [];

  // 1. Ground every AI item on the source. Kinds with no spec (loose facts) pass through as suggestions.
  const grounded: ReaderItem[] = [];
  const seen = new Set<string>();
  for (const it of ai) {
    const spec = specFor(it.kind);
    const keyFor = (x: ReaderItem) => `${x.kind}|${spec?.sameKey?.(x) ?? plainName(x.name)}|${(spec?.compare ?? []).map((f) => x.fields[f] ?? '').join('|')}`;
    if (seen.has(keyFor(it))) continue; // the AI said the same thing twice
    seen.add(keyFor(it));
    if (!spec) {
      grounded.push(it);
      continue;
    }
    const g = groundItem(source, it, spec.ground);
    if ('reason' in g) {
      dropped.push(g);
      counts.hallucinated++;
      continue;
    }
    counts.fieldsDropped += g.fieldsDropped;
    grounded.push(g.item);
  }

  // 2. Pair the AI's items with the rules' (one to one): same name and values, then same thing, then same name.
  const pairOf = new Map<number, number>(); // rules index → grounded AI index
  const taken = new Set<number>();
  const passes: ((r: ReaderItem, a: ReaderItem, spec: CrossSpec | null) => boolean)[] = [
    (r, a, spec) => plainName(r.name) === plainName(a.name) && (spec?.compare ?? []).every((f) => !r.fields[f] || !a.fields[f] || sameValue(f, r.fields[f], a.fields[f])),
    (r, a, spec) => !!spec?.sameKey && spec.sameKey(r) === spec.sameKey(a) && (spec.compare ?? []).every((f) => !r.fields[f] || !a.fields[f] || sameValue(f, r.fields[f], a.fields[f])),
    (r, a) => plainName(r.name) === plainName(a.name),
    (r, a, spec) => !!spec?.sameKey && spec.sameKey(r) === spec.sameKey(a),
    // A name a scan garbled ("Metf0rmin" / "Metformin"): close spelling, and no value that disagrees.
    (r, a, spec) => closeName(r.name, a.name) && (spec?.compare ?? []).every((f) => !r.fields[f] || !a.fields[f] || sameValue(f, r.fields[f], a.fields[f])),
  ];
  const FUZZY_PASS = passes.length - 1;
  const fuzzyPaired = new Set<number>();
  passes.forEach((pass, p) =>
    rules.forEach((r, ri) => {
      if (pairOf.has(ri)) return;
      const spec = specFor(r.kind);
      const ai = grounded.findIndex((a, k) => !taken.has(k) && a.kind === r.kind && pass(r, a, spec));
      if (ai < 0) return;
      pairOf.set(ri, ai);
      taken.add(ai);
      if (p === FUZZY_PASS) fuzzyPaired.add(ri);
    }),
  );

  // 3. Merge.
  const items: ReaderItem[] = [];
  rules.forEach((r, ri) => {
    const spec = specFor(r.kind);
    // Every rules item carries where it came from too (when its words can be found).
    const at = r.quote ? null : spec ? locate(source, r, spec.ground) : null;
    const ai = pairOf.has(ri) ? grounded[pairOf.get(ri)!] : null;
    const base: ReaderItem = { ...r, quote: r.quote || at?.quote || ai?.quote || '', where: r.where ?? at?.where ?? ai?.where, by: 'rules', status: 'ok', confidence: CONFIDENCE.rules };
    if (!ai) {
      counts.rulesOnly++;
      items.push(base);
      return;
    }
    if (ai.ref) base.pairRef = ai.ref;
    const diff: Record<string, string> = {};
    for (const f of spec?.compare ?? []) {
      const a = ai.fields[f] ?? '';
      const b = r.fields[f] ?? '';
      if (a && b && !sameValue(f, b, a)) diff[f] = a;
    }
    // Paired only by a close spelling: the AI's spelling is shown for the person to choose.
    if (fuzzyPaired.has(ri) && plainName(ai.name) !== plainName(r.name)) diff.name = ai.name;
    const fields = { ...r.fields };
    const filled: string[] = [];
    for (const f of spec?.fill ?? []) {
      if (!fields[f] && ai.fields[f]) {
        fields[f] = ai.fields[f];
        filled.push(f);
      }
    }
    if (Object.keys(diff).length) {
      counts.disagree++;
      items.push({ ...base, fields, by: 'both', status: 'review', ai: diff, confidence: CONFIDENCE.review, ...(filled.length ? { filled } : {}) });
    } else {
      counts.agree++;
      items.push({ ...base, fields, by: 'both', status: 'ok', confidence: CONFIDENCE.both, ...(filled.length ? { filled } : {}) });
    }
  });
  grounded.forEach((a, k) => {
    if (taken.has(k)) return;
    counts.aiOnly++;
    items.push({ ...a, by: 'ai', status: 'suggested', confidence: CONFIDENCE.ai });
  });
  return { items, dropped, counts };
}

/** The first JSON object in a model's reply (models add words or code fences around it), or null. */
export function firstJSON<T>(text: string): T | null {
  const m = String(text ?? '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]) as T;
  } catch {
    return null;
  }
}
