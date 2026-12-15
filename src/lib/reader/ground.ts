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

/* ------------------------------ folding: text → comparable text ------------------------------ */

const ONE: Record<string, string> = { o: '0', l: '1', i: '1', '|': '1', '!': '1', s: '5' };

/** Fold text for comparing, keeping a map from each folded character back to its offset in `s`. */
export function fold(s: string): { t: string; map: number[] } {
  const src = String(s ?? '');
  let t = '';
  const map: number[] = [];
  for (let i = 0; i < src.length; i++) {
    let ch = src[i].toLowerCase();
    // Accents off ("é" → "e") without losing the offset.
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
    ch = base.length === 1 ? base : ch;
    if (ch === 'r' && src[i + 1]?.toLowerCase() === 'n') {
      t += 'm';
      map.push(i);
      i++;
      continue;
    }
    if (/[a-z0-9]/.test(ch)) {
      t += ONE[ch] ?? ch;
      map.push(i);
    } else if (ch === '.' || ch === '%' || ch === '<' || ch === '>' || ch === '/') {
      t += ch;
      map.push(i);
    }
    // Everything else (spaces, commas, colons, dashes, brackets) is left out: OCR adds and drops them freely.
  }
  return { t, map };
}

/* ------------------------------ approximate search ------------------------------ */

/**
 * Where `needle` best fits inside `hay` with at most `maxErr` edits (Sellers' algorithm), or null.
 * Returns [start, end) in hay's own offsets.
 */
export function fuzzyFind(hay: string, needle: string, maxErr: number): { start: number; end: number; errors: number } | null {
  const m = needle.length;
  const n = hay.length;
  if (!m) return null;
  const exact = hay.indexOf(needle);
  if (exact >= 0) return { start: exact, end: exact + m, errors: 0 };
  if (maxErr <= 0 || n === 0) return null;
  // prev[j] = edits to match needle[0..i) ending at hay[j); startPrev[j] = where that match starts.
  let prev = new Int32Array(n + 1);
  let cur = new Int32Array(n + 1);
  let sPrev = new Int32Array(n + 1);
  let sCur = new Int32Array(n + 1);
  for (let j = 0; j <= n; j++) {
    prev[j] = 0;
    sPrev[j] = j;
  }
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    sCur[0] = 0;
    let rowMin = cur[0];
    const c = needle.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const sub = prev[j - 1] + (hay.charCodeAt(j - 1) === c ? 0 : 1);
      const del = prev[j] + 1; // needle char not in hay
      const ins = cur[j - 1] + 1; // extra hay char
      let v = sub;
      let s = sPrev[j - 1];
      if (del < v) {
        v = del;
        s = sPrev[j];
      }
      if (ins < v) {
        v = ins;
        s = sCur[j - 1];
      }
      cur[j] = v;
      sCur[j] = s;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > maxErr) return null;
    [prev, cur] = [cur, prev];
    [sPrev, sCur] = [sCur, sPrev];
  }
  let best = -1;
  for (let j = 1; j <= n; j++) if (prev[j] <= maxErr && (best < 0 || prev[j] < prev[best])) best = j;
  return best < 0 ? null : { start: sPrev[best], end: best, errors: prev[best] };
}

/** The quote's place in the source (offsets into `source`), forgiving OCR slips. null when it isn't there. */
export function findQuote(source: string, quote: string, rate = 0.15): { start: number; end: number; errors: number } | null {
  const q = fold(quote).t.slice(0, 240);
  if (q.length < 3) return null;
  const s = fold(source);
  const hit = fuzzyFind(s.t, q, Math.floor(q.length * rate));
  if (!hit) return null;
  return { start: s.map[hit.start] ?? 0, end: (s.map[hit.end - 1] ?? s.map[s.map.length - 1] ?? 0) + 1, errors: hit.errors };
}

/* ------------------------------ values and names ------------------------------ */

const OCR_DIGIT: Record<string, string> = { O: '0', o: '0', I: '1', l: '1', '|': '1' };

/** The numbers standing alone in a text, OCR swaps undone ("l3l" → 131, "7,4" → 7.4, "1,200" → 1200). */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  const re = /[0-9OoIl|]*[0-9][0-9OoIl|.,]*/g;
  for (const m of String(text ?? '').matchAll(re)) {
    const at = m.index ?? 0;
    const before = text[at - 1] ?? ' ';
    const after = text[at + m[0].length] ?? ' ';
    // Part of a word or code ("A1c", "B12", "x10E3"): not a value on its own.
    if (/[A-Za-z]/.test(before) && !/[OoIl|]/.test(m[0][0])) continue;
    if (/[A-Za-z]/.test(after) && !/^[a-z]?\/|^%/i.test(text.slice(at + m[0].length)) && !/^(mg|mcg|ml|mmol|g|iu|u|ng|pg|k|x|h|l|hi|lo|high|low|units?|tabs?|caps?)\b/i.test(text.slice(at + m[0].length))) continue;
    let t = m[0].replace(/[OoIl|]/g, (c) => OCR_DIGIT[c] ?? c);
    if (!/^\d/.test(t)) t = t.replace(/^[^\d]+/, '');
    t = t.replace(/,(?=\d{3}(?!\d))/g, '').replace(/,/g, '.').replace(/\.+$/, '');
    // "7.4.1" or similar: take the part that reads as a number.
    const n = parseFloat(t);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

/** The main numbers of a value ("<0.5" → [0.5], "142/91" → [142, 91], "Negative" → []). */
export function valueNumbers(v: string): number[] {
  return [...fixOcrDigits(String(v ?? '')).replace(/,(?=\d{3}\b)/g, '').matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => parseFloat(m[0].replace(',', '.'))).filter(Number.isFinite);
}

const eqNum = (a: number, b: number) => Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(a));

/** Is the value on the text? Numbers as numbers; words ("Negative", "Clear") folded. */
export function valueIn(value: string, text: string): boolean {
  const v = String(value ?? '').trim();
  if (!v) return true;
  const nums = valueNumbers(v);
  if (nums.length) {
    const have = numbersIn(text);
    return nums.every((n) => have.some((h) => eqNum(h, n)));
  }
  const w = fold(v).t;
  if (w.length < 2) return true;
  return fold(text).t.includes(w);
}

const STOP = new Set(['test', 'tests', 'level', 'levels', 'total', 'serum', 'blood', 'panel', 'result', 'results', 'the', 'my', 'mi', 'and', 'with', 'tab', 'tabs', 'tablet', 'tablets', 'oral', 'cap', 'caps', 'hcl']);

/**
 * Is a name (test, medicine, allergy) on the text? Short names as whole words; longer ones forgiving
 * OCR slips; several words when at least half of the telling words are there (or one long one).
 * `same` lets a reader add its own synonyms (a lab test's other names).
 */
export function nameIn(name: string, text: string, same?: (name: string, text: string) => boolean): boolean {
  const n = String(name ?? '').trim();
  if (!n) return false;
  const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const fn = fold(n).t;
  const ft = fold(text).t;
  if (fn.length <= 3) {
    const word = plain(n).replace(/[^a-z0-9]+/g, ' ').trim();
    if (word && new RegExp(`(^|[^a-z0-9])${word.replace(/\s+/g, '[^a-z0-9]*')}([^a-z0-9]|$)`).test(plain(text))) return true;
  } else {
    if (ft.includes(fn)) return true;
    if (fuzzyFind(ft, fn, Math.floor(fn.length * 0.2))) return true;
  }
  const words = plain(n)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));
  if (words.length) {
    const hit = words.filter((w) => {
      const fw = fold(w).t;
      return fw.length >= 6 ? !!fuzzyFind(ft, fw, 1) : new RegExp(`(^|[^a-z0-9])${w}`).test(plain(text)) || (fw.length >= 4 && ft.includes(fw));
    });
    if (hit.some((w) => w.length >= 6) || hit.length * 2 >= words.length) return true;
  }
  return !!same?.(n, text);
}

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
