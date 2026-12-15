/**
 * Pill-bottle labels, read twice: the label rules (snap-parse.ts parseLabelText on the text the phone
 * read off the photo, no AI) and the AI (the photo, or the label's text), checked against each other
 * (crosscheck.ts). tools/cabinet.tsx uses it after the AI reads the photos: every AI field is checked
 * against the label's text, a value the two disagree on is marked for the person to check, and the
 * rules' value is kept. Pure apart from the `ask` it is given; measured by scripts/reader-bench-selftest.ts.
 */
import { crossCheck, firstJSON, type CrossSpec } from '@/lib/reader/crosscheck';
import { nameIn, numbersOnSource, wordsOnSource } from '@/lib/reader/ground';
import type { AskAI, CrossResult, ReaderItem } from '@/lib/reader/types';
import { normalizeBottles, parseDate, parseLabelText, type Bottle } from '@/lib/snap-parse';

export const BOTTLE_SYSTEM = 'You read pharmacy labels into JSON. JSON only.';

/** The label's text in place of the photo, in the same JSON shape as tools/cabinet.tsx's photo prompt. */
export const bottleTextPrompt = (text: string) => `Below is the text read off a pharmacy pill-bottle label.
Reply with ONLY a JSON object, no other text:
{"bottles":[{"drug": medicine name as printed, "strength": like "20 mg", "directions": the directions word for word,
 "rx_number": the Rx number, "pharmacy": pharmacy name, "prescriber": the doctor's name,
 "filled": fill date as YYYY-MM-DD, "expires": the "discard after" or expiration date as YYYY-MM-DD or MM/YYYY,
 "quantity": number of pills, "text": every word on that label, line by line}]}
Use null for anything you cannot read. Do not guess a name you cannot read.
Label text:
"""
${text}
"""`;

/** Every date written on the text, as YYYY-MM-DD (a month-only date as its last day). */
export function datesOn(text: string): Set<string> {
  const out = new Set<string>();
  const res = [/\b\d{4}-\d{1,2}-\d{1,2}\b/g, /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g, /\b[a-z]{3,9}\.?\s+\d{1,2},?\s+\d{4}\b/gi, /\b\d{1,2}[/.-]\d{2,4}\b/g, /\b[a-z]{3,9}\.?\s+\d{4}\b/gi];
  for (const re of res) for (const m of String(text ?? '').matchAll(re)) {
    const d = parseDate(m[0]);
    if (d) out.add(d);
  }
  return out;
}
const dateOnSource = (v: string, _q: string, source: string) => datesOn(source).has(v);
/** The doctor's last name is on the label. */
const prescriberOnSource = (v: string, _q: string, source: string) => {
  const last = v.replace(/^dr\.?\s+/i, '').trim().split(/\s+/).pop() ?? '';
  return last.length < 2 || nameIn(last, source);
};
/** The pharmacy's first word is on the label ("CVS", "Walgreens"). */
const pharmacyOnSource = (v: string, _q: string, source: string) => nameIn(v.split(/\s+/)[0] ?? v, source);

export const BOTTLE_SPEC: CrossSpec = {
  ground: {
    keyFields: ['strength'],
    fieldChecks: { rx: numbersOnSource, quantity: numbersOnSource, filled: dateOnSource, expires: dateOnSource, prescriber: prescriberOnSource, pharmacy: pharmacyOnSource, directions: wordsOnSource },
    span: 2,
  },
  compare: ['strength', 'rx', 'quantity', 'filled', 'expires'],
  // The AI may fill what the label rules missed, only with words that are on the label.
  fill: ['strength', 'directions', 'rx', 'quantity', 'prescriber', 'filled', 'expires', 'pharmacy'],
  sameKey: (it) => it.name.toLowerCase().split(/[^a-z]+/).filter(Boolean)[0] ?? '',
};

export const bottleItem = (b: Bottle, by: ReaderItem['by'], ref?: string): ReaderItem => ({
  kind: 'bottle',
  name: b.drug,
  fields: {
    strength: b.strength ?? '',
    directions: b.directions ?? '',
    rx: b.rxNumber ?? '',
    quantity: b.quantity == null ? '' : String(b.quantity),
    prescriber: b.prescriber ?? '',
    filled: b.filled ?? '',
    expires: b.expires ?? '',
    pharmacy: b.pharmacy ?? '',
  },
  quote: '',
  confidence: by === 'rules' ? 0.85 : 0.6,
  by,
  ref,
});

export const itemBottle = (it: ReaderItem): Bottle => {
  const f = it.fields;
  const q = Number(f.quantity);
  return {
    drug: it.name,
    ...(f.strength ? { strength: f.strength } : {}),
    ...(f.directions ? { directions: f.directions } : {}),
    ...(f.rx ? { rxNumber: f.rx } : {}),
    ...(f.pharmacy ? { pharmacy: f.pharmacy } : {}),
    ...(f.prescriber ? { prescriber: f.prescriber } : {}),
    ...(f.filled ? { filled: f.filled } : {}),
    ...(f.expires ? { expires: f.expires } : {}),
    ...(f.quantity && Number.isFinite(q) ? { quantity: q } : {}),
  };
};

/** A checked bottle: the merged fields, plus what to check and who found it. */
export type CheckedBottle = Bottle & { by: ReaderItem['by']; status: NonNullable<ReaderItem['status']>; ai?: Record<string, string>; confidence: number };

/**
 * One label's text (or several labels in one photo's text) read by the rules, checked against the
 * AI's bottles. The label rules read one bottle; with more than one Rx number on the text they are not
 * trusted to tell the bottles apart, so the AI's bottles are only grounded on the text.
 */
export function crossCheckBottles(text: string, ai: Bottle[]): { bottles: CheckedBottle[]; result: CrossResult } {
  const rxCount = (String(text ?? '').match(/\bRx\s*(?:#|no\.?|number|num)?\s*[:#]?\s*[A-Z]?\d[\d-]{4,}/gi) ?? []).length;
  const rule = rxCount <= 1 ? parseLabelText(text) : null;
  const result = crossCheck(text, rule ? [bottleItem(rule, 'rules')] : [], ai.map((b, i) => bottleItem(b, 'ai', `ai${i}`)), (k) => (k === 'bottle' ? BOTTLE_SPEC : null));
  const bottles = result.items.map((it) => ({ ...itemBottle(it), by: it.by, status: it.status ?? 'ok', confidence: it.confidence, ...(it.ai ? { ai: it.ai } : {}) }));
  return { bottles, result };
}

/** The AI's read of one label's text (the bench; the app sends the photo). */
export async function readBottleAI(text: string, ask: AskAI, signal?: AbortSignal): Promise<Bottle[]> {
  const out = await ask(BOTTLE_SYSTEM, bottleTextPrompt(text), signal).catch(() => '');
  return normalizeBottles(firstJSON(out));
}
