/**
 * The grounding check: an AI item is kept only when its words are on the source and its key value
 * (the number, the name) is in those words. Code, not AI. Pure; tested by scripts/reader-check-selftest.ts.
 *
 * Matching is forgiving the way a scan or photo needs: case, accents, spaces and punctuation are
 * ignored, and the usual text-recognition swaps (O/0, l/I/|/1, S/5, "rn"/m) count as the same. A quote
 * may differ by a few characters (about 15%). Numbers are compared as numbers ("7.40" = "7.4",
 * "1,200" = "1200") and must stand alone ("7.4" is not found inside "17.4").
 */
import { fixOcrDigits } from '@/lib/reader/ocr-fix';
import type { Dropped, ReaderItem, Where } from '@/lib/reader/types';
import { findQuote, fold, nameIn as coreNameIn, valueIn, valueNumbers, eqNum } from '@/lib/pocket-graph/ground';

// The generic part (folding, fuzzy search, quotes, numbers, names) lives in pocket-graph (graph-db-v3.md §7b).
export { fold, fuzzyFind, findQuote, numbersIn, valueNumbers, valueIn } from '@/lib/pocket-graph/ground';

/** Words that never tell one test or medicine from another. */
const STOP = new Set(['test', 'tests', 'level', 'levels', 'total', 'serum', 'blood', 'panel', 'result', 'results', 'the', 'my', 'mi', 'and', 'with', 'tab', 'tabs', 'tablet', 'tablets', 'oral', 'cap', 'caps', 'hcl']);

/**
 * Is a name (test, medicine, allergy) on the text? Short names as whole words; longer ones forgiving
 * OCR slips; several words when at least half of the telling words are there (or one long one).
 * `same` lets a reader add its own synonyms (a lab test's other names).
 */
export const nameIn = (name: string, text: string, same?: (name: string, text: string) => boolean): boolean => coreNameIn(name, text, same, STOP);

/** Same value, the way a careful person compares: "< 0.5" = "<0.5", "7.40" = "7.4", "High" = "H". */
export function sameValue(field: string, a: string | undefined, b: string | undefined): boolean {
  const norm = (v: string | undefined) =>
    fixOcrDigits(String(v ?? ''))
      .trim()
      .replace(/[–—]/g, '-')
      .replace(/\s+/g, ' ')
      .replace(/\s*([-/<>=])\s*/g, '$1')
      .replace(/,(?=\d{3}\b)/g, '')
      .toLowerCase();
  if (field === 'flag') {
    const f = (v: string | undefined) => {
      const x = norm(v);
      return /^(h|hh|hi|high|critical high|ch|\^)/.test(x) ? 'H' : /^(l|ll|lo|low|critical low|cl)/.test(x) ? 'L' : /^(a|aa|abn|abnormal)/.test(x) ? 'A' : x.toUpperCase();
    };
    return f(a) === f(b);
  }
  const x = norm(a);
  const y = norm(b);
  if (x === y) return true;
  const nx = valueNumbers(x);
  const ny = valueNumbers(y);
  // Numbers equal and nothing else differs but spacing or a trailing zero.
  if (nx.length && nx.length === ny.length && nx.every((v, i) => eqNum(v, ny[i]))) {
    const rest = (s: string) => s.replace(/\d+(?:[.,]\d+)?/g, '#').replace(/[^#a-z%<>/-]/g, '');
    return rest(x) === rest(y);
  }
  return false;
}

/* ------------------------------ grounding an item ------------------------------ */

/** What must be on the source for an item of a kind to count. */
export type GroundSpec = {
  /** The name must be in the quote (default true; a "no allergies" item has no name). */
  needName?: boolean;
  /** Fields whose value must be in the quote (lab value, pill strength). Empty values pass. */
  keyFields?: string[];
  /** Optional fields checked one by one: a value not on the source is dropped from the item (counted). */
  fieldChecks?: Record<string, (value: string, quote: string, source: string) => boolean>;
  /** Extra names for the same thing ("colesterol" = "cholesterol"). */
  sameName?: (name: string, text: string) => boolean;
  /** A whole custom check (for "none" items): true = on the source. */
  custom?: (item: ReaderItem, source: string) => { quote: string; where?: Where } | null;
  /** How many lines a row may span (Labcorp prints the name, a lab code, then the value: 3). */
  span?: number;
};

type Line = { text: string; start: number };
const linesOf = (s: string): Line[] => {
  const out: Line[] = [];
  let at = 0;
  for (const text of s.split('\n')) {
    out.push({ text, start: at });
    at += text.length + 1;
  }
  return out;
};
const lineAt = (s: string, off: number) => s.slice(0, off).split('\n').length;

/** The source lines around [start, end), so a quote cut mid-row still holds the whole row. */
function widen(source: string, start: number, end: number): { text: string; start: number; end: number } {
  const a = source.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  let b = source.indexOf('\n', end);
  if (b < 0) b = source.length;
  return { text: source.slice(a, b), start: a, end: b };
}

/**
 * Find where an item's words are on the source. With a quote: the quote itself (forgiving OCR). Without
 * one, or when the quote isn't there: the smallest run of lines (up to `span`) holding the name and the
 * key values. Returns the quote as it is in the source, or null.
 */
export function locate(source: string, item: ReaderItem, spec: GroundSpec): { quote: string; where: Where } | null {
  const needName = spec.needName !== false;
  const keys = (spec.keyFields ?? []).map((k) => item.fields[k] ?? '').filter(Boolean);
  const holds = (text: string) => (!needName || nameIn(item.name, text, spec.sameName)) && keys.every((v) => valueIn(v, text));
  if (item.quote?.trim()) {
    const q = findQuote(source, item.quote);
    if (q) {
      const w = widen(source, q.start, q.end);
      if (holds(source.slice(q.start, q.end)) || holds(w.text)) return { quote: source.slice(q.start, q.end), where: { start: q.start, end: q.end, line: lineAt(source, q.start) } };
    }
  }
  const lines = linesOf(source);
  const span = Math.max(1, spec.span ?? 3);
  // Cheap filter first: windows holding the key numbers; then the name.
  for (let size = 1; size <= span; size++) {
    for (let i = 0; i + size <= lines.length; i++) {
      const text = lines
        .slice(i, i + size)
        .map((l) => l.text)
        .join('\n');
      if (!text.trim() || !keys.every((v) => valueIn(v, text))) continue;
      if (needName && !nameIn(item.name, text, spec.sameName)) continue;
      // A window that only holds the key in a line we already would take with less: the smallest wins.
      const start = lines[i].start;
      return { quote: text, where: { start, end: start + text.length, line: i + 1 } };
    }
  }
  // A photo read in columns (names in one block, values in the next): the name alone on a line, and its
  // value alone on a line below it. The quote is the run of lines from one to the other.
  const v = keys[0];
  if (needName && v && keys.length === 1) {
    const cell = /^\s*[<>]?\s*[0-9OoIl|.,]+\s*(?:H|L|HH|LL|A|High|Low)?\s*$/i;
    for (let i = 0; i < lines.length; i++) {
      const name = lines[i].text.trim();
      if (!name || name.length > item.name.length + 12 || !nameIn(item.name, name, spec.sameName)) continue;
      for (let j = i + 1; j < Math.min(lines.length, i + 80); j++) {
        const t = lines[j].text;
        if (!(cell.test(t) || (t.trim() && fold(t).t === fold(v).t)) || !valueIn(v, t)) continue;
        const start = lines[i].start;
        const end = lines[j].start + t.length;
        return { quote: source.slice(start, end), where: { start, end, line: i + 1 } };
      }
    }
  }
  return null;
}

/** Ground one AI item: kept (with its quote and where, ungrounded optional fields removed) or dropped. */
export function groundItem(source: string, item: ReaderItem, spec: GroundSpec): { item: ReaderItem; fieldsDropped: number } | Dropped {
  if (spec.custom) {
    const hit = spec.custom(item, source);
    return hit ? { item: { ...item, quote: hit.quote, where: hit.where }, fieldsDropped: 0 } : { item, reason: 'no-quote' };
  }
  const at = locate(source, item, spec);
  if (!at) {
    // Say why: the name is nowhere, or it is there but the value is not.
    const needName = spec.needName !== false;
    const nameThere = !needName || nameIn(item.name, source, spec.sameName);
    return { item, reason: !nameThere ? 'no-name' : (spec.keyFields ?? []).some((k) => item.fields[k] && !valueIn(item.fields[k], source)) ? 'no-value' : 'no-quote' };
  }
  const fields = { ...item.fields };
  let fieldsDropped = 0;
  const around = widen(source, at.where.start, at.where.end).text;
  for (const [k, check] of Object.entries(spec.fieldChecks ?? {})) {
    const v = fields[k];
    if (!v) continue;
    if (!check(v, around, source)) {
      fields[k] = '';
      fieldsDropped++;
    }
  }
  return { item: { ...item, fields, quote: at.quote, where: at.where }, fieldsDropped };
}

/* ------------------------------ field checks readers share ------------------------------ */

/** Every number of the value is in the row's words (a range "70-99", a quantity, an Rx number). */
export const numbersOnRow = (v: string, quote: string) => valueIn(v, quote);
/** Every number of the value is somewhere on the source (a label's Rx number, its quantity). */
export const numbersOnSource = (v: string, _q: string, source: string) => valueIn(v, source);
/** The words are somewhere on the source, forgiving OCR (directions, a pharmacy, a doctor's last name). */
export const wordsOnSource = (v: string, _q: string, source: string) => nameIn(v.replace(/^dr\.?\s+/i, ''), source);
