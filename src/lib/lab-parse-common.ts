/**
 * Pieces shared by the on-phone lab report readers (lab-parse-*.ts). Pure functions, no React Native.
 *
 * Layouts were studied from public SAMPLE reports (Quest, Labcorp, Sonora Quest, Mayo Clinic
 * Laboratories, Epic MyChart printouts). The test fixtures are made up; no real report is kept.
 */
import { rowId, type ReviewRow } from '@/lib/lab-import';

/** A result that is a word, not a number ("Negative", "None seen", "3+", "Clear"). */
export const QUAL_WORDS =
  'Not Detected|None Seen|Non[- ]?Reactive|Nonreactive|Negative|Positive|Detected|Reactive|Equivocal|Indeterminate|Inconclusive|Borderline|Clear|Cloudy|Hazy|Turbid|Slightly Cloudy|Yellow|Dark Yellow|Light Yellow|Amber|Straw|Colorless|Red|Orange|Brown|Trace|Small|Moderate|Large|Few|Rare|Many|Occasional|Present|Absent|Normal|Abnormal|Pending|Final report|See (?:below|note|comment)\\*?:?|Not (?:Estab\\.?|Established|Applicable|Performed|Given)|Granular casts|Hyaline casts|Triple Phosphate|Calcium Oxalate|Uric Acid|Amorphous|No growth[^.]*|A|B|AB|O|Rh Positive|Rh Negative';
export const QUAL_RE = new RegExp(`^(?:${QUAL_WORDS})$`, 'i');
const NUM = '[<>]=?\\s?-?\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?|-?\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?';
/** A number, "<0.5", "3+", ">30", or a count range as a result ("3-10"). */
export const NUM_VALUE_RE = new RegExp(`^(?:${NUM})(?:\\s?-\\s?\\d+(?:\\.\\d+)?)?\\+?$|^\\d\\+$`);

/** Flags printed next to a value, as a letter or a word. */
const FLAG_WORD = /^(Critical High|Critical Low|High|Low|Abnormal|Critical|Alert)$/i;

export function flagOf(letter: string): string {
  const f = letter.toUpperCase();
  if (/^(H|HH|CH|HIGH|CRITICAL HIGH)$/.test(f)) return 'H';
  if (/^(L|LL|CL|LOW|CRITICAL LOW)$/.test(f)) return 'L';
  if (f) return 'A';
  return '';
}

/** A reference range as printed: "3.8-10.8", "< OR = 4.0", "> or = 20.0", "135 to 145", "Negative/Trace". */
export const RANGE_HEAD = new RegExp(
  `^(?:(?:[<>]=?|<\\s?or\\s?=|>\\s?or\\s?=|less than|greater than)\\s*-?\\d[\\d,]*(?:\\.\\d+)?|-?\\d[\\d,]*(?:\\.\\d+)?\\s?(?:-|to|–)\\s?-?\\d[\\d,]*(?:\\.\\d+)?|(?:${QUAL_WORDS})(?:\\s?\\/\\s?(?:${QUAL_WORDS}))?)`,
  'i',
);

/** "4.20-5.80 Million/uL" → range "4.20-5.80", unit "Million/uL"; "0.2-1.0 / mg/dL" too. */
export function splitRangeUnit(s: string): { range: string; unit: string } {
  let t = s.trim().replace(/\s+/g, ' ');
  if (!t) return { range: '', unit: '' };
  // "0 - 5 / /hpf" and "0.2-1.0 / mg/dL" (Labcorp's table): the unit follows " / ".
  const slash = / \/ (\S.*)$/.exec(t);
  if (slash) {
    const range = t.slice(0, slash.index).trim();
    return { range, unit: slash[1].trim() };
  }
  const m = RANGE_HEAD.exec(t);
  if (!m) {
    // Only a unit ("%", "cells/uL") with no range.
    return isUnit(t) ? { range: '', unit: t } : { range: t, unit: '' };
  }
  const range = m[0].trim();
  t = t.slice(m[0].length).trim();
  return { range, unit: t };
}

/** Normalize a range for parseRange: "< OR = 4.0" → "<=4.0", "135 to 145" → "135-145". Keep the printed text elsewhere. */
export function rangeForMath(r: string): string {
  return r
    .replace(/<\s?or\s?=\s?/i, '<=')
    .replace(/>\s?or\s?=\s?/i, '>=')
    .replace(/(\d)\s?to\s?(-?\d)/i, '$1-$2')
    .replace(/[–—]/g, '-');
}

/** A unit as printed: "mg/dL", "%", "x10E3/uL", "Thousand/uL", "x10(9)/L", "/hpf". Not a word like "SEROLOGY". */
export function isUnit(u: string): boolean {
  const t = u.trim();
  // Quest prints A1c as "% of total Hgb" (4 words, so the word count below would refuse it).
  if (/^% of total Hgb$/i.test(t)) return true;
  if (!t || t.length > 22 || t.split(' ').length > 3) return false;
  if (/^(%|fL|pg|mm\/hr|mmHg|sec|seconds|ratio|index|titer|copies\/mL|IU|U|mEq\/L|mOsm\/kg)$/i.test(t)) return true;
  if (!/^[\w%µ/.^*()×+-]+(?: [\w%µ/.^*()×+-]+){0,2}$/.test(t)) return false;
  if (/[/%µ^]|\(\d+\)/.test(t)) return true;
  // A plain word: only a lower-case unit ("cells", "mg"), never an upper-case word from a name.
  return /^[a-zµ]+$/.test(t) && t.length <= 8;
}

export type Tail = { flag: string; range: string; unit: string; consistency?: 'consistent' | 'inconsistent'; lab: string };

/**
 * What follows a value: "[H] 4.20-5.80 Million/uL [AT]", "<250 ng/mL INCONSISTENT SL", "mmol/L 135 - 145 mmol/L High",
 * "Reference Value 11.6–15.0". null when it doesn't look like a result's tail.
 */
export function parseTail(rest: string, labCodes?: Set<string>): Tail | null {
  let toks = rest.trim().replace(/\s+/g, ' ').replace(/(\d)-\s(\d)/g, '$1-$2').split(' ').filter(Boolean);
  const out: Tail = { flag: '', range: '', unit: '', lab: '' };
  const last = () => toks[toks.length - 1] ?? '';
  if (toks.length && (labCodes ? labCodes.has(last()) : /^[A-Z]{2,4}$/.test(last())) && !/^(NEG|POS|HIGH|LOW|TNP)$/.test(last()) && !QUAL_RE.test(last())) out.lab = toks.pop()!;
  if (/^(CONSISTENT|INCONSISTENT)$/i.test(last())) out.consistency = toks.pop()!.toLowerCase() as 'consistent' | 'inconsistent';
  // Flag at the end (MyChart: "High", "(H)"), or right after the value (Quest, Sonora: "H").
  const fe = /^\(?(HH|LL|H|L|A|AA|C|CH|CL|High|Low|Abnormal|Critical|Critical High|Critical Low)\)?$/i;
  if (toks.length && fe.test(last()) && !(toks.length >= 2 && /^Critical$/i.test(toks[toks.length - 2]))) out.flag = toks.pop()!.replace(/[()]/g, '');
  else if (toks.length >= 2 && /^Critical$/i.test(toks[toks.length - 2]) && /^(High|Low)$/i.test(last())) out.flag = toks.splice(-2).join(' ');
  if (toks.length && /^\(?(HH|LL|H|L|A|AA|C|CH|CL)\)?$/.test(toks[0])) {
    if (out.flag) return null;
    out.flag = toks.shift()!.replace(/[()]/g, '');
  }
  let t = toks.join(' ').replace(/^(?:Reference Value|Standard Range|Normal Range|Ref Range|Reference Range)\s*:?\s*/i, '');
  // MyChart and Mayo: the value's own unit comes first ("mmol/L 135 - 145 mmol/L", "g/dL Reference Value 11.6–15.0").
  const lead = /^(\S+(?: 10\(\d+\)\/L)?)\s+(.*)$/.exec(t);
  if (lead && isUnit(lead[1]) && !RANGE_HEAD.test(t)) {
    const r = splitRangeUnit(lead[2].replace(/^(?:Reference Value|Standard Range|Normal Range|Reference Range)\s*:?\s*/i, ''));
    if ((r.range && RANGE_HEAD.test(r.range)) || (!r.range && !r.unit)) {
      out.unit = lead[1];
      out.range = r.range;
      if (r.unit && !isUnit(r.unit)) return null;
      return out;
    }
  }
  if (!t) return out;
  const r = splitRangeUnit(t);
  if (r.unit && !isUnit(r.unit)) return null;
  if (!r.range && !r.unit) return null;
  if (r.range && !RANGE_HEAD.test(r.range)) return null;
  out.range = r.range;
  out.unit = r.unit;
  return out;
}

/**
 * Split "NAME VALUE TAIL" at the right place: the shortest name after which the rest is a value and
 * a tail that parseTail accepts. Works for "WBC Esterase Negative Negative", "SARS CoV 2 AB IGG
 * NEGATIVE" (the "2" is part of the name) and "Specific Gravity 1.016 1.005-1.030".
 */
export function splitNameValue(line: string, labCodes?: Set<string>): { name: string; value: string; tail: Tail } | null {
  const toks = line.trim().replace(/\s+/g, ' ').split(' ');
  for (let k = 1; k < toks.length && k <= 10; k++) {
    const name = toks.slice(0, k).join(' ');
    if (!/[a-z]{2}/i.test(name) || /[:;]$/.test(name)) continue;
    let i = k;
    let flagBefore = '';
    // Labcorp's table puts the flag word before the value ("RBC Abnormal 3-10 0 - 2 / /hpf").
    if (FLAG_WORD.test(toks[i] ?? '') && i + 1 < toks.length) {
      flagBefore = toks[i];
      i++;
    }
    const v = valueAt(toks, i);
    if (!v) continue;
    const tail = parseTail(toks.slice(i + v.n).join(' '), labCodes);
    if (!tail) continue;
    if (flagBefore) tail.flag = tail.flag || flagBefore;
    return { name, value: v.value, tail };
  }
  return null;
}

/** The value starting at toks[i]: one number, or a word result of up to three words ("None seen", "Not Detected"). */
export function valueAt(toks: string[], i: number): { value: string; n: number } | null {
  for (const n of [3, 2, 1]) {
    if (i + n > toks.length) continue;
    const v = toks.slice(i, i + n).join(' ');
    if (QUAL_RE.test(v) || (n === 1 && NUM_VALUE_RE.test(v))) {
      // A lone letter blood type ("A", "O") only when nothing else follows.
      if (/^(A|B|O|AB)$/i.test(v) && i + n < toks.length) continue;
      return { value: v, n };
    }
  }
  return null;
}

/** "VALUE TAIL" on its own line (the name was on the line above). */
export function valueLine(line: string, labCodes?: Set<string>): ({ value: string } & Tail) | null {
  const toks = line.trim().replace(/\s+/g, ' ').split(' ');
  const v = valueAt(toks, 0);
  if (!v) return null;
  let tail = parseTail(toks.slice(v.n).join(' '), labCodes);
  // A unit the scan garbled ("7.5-12.5 fIęî"): keep the value and range, drop the unit.
  if (!tail && toks.length - v.n >= 2) {
    const t2 = parseTail(toks.slice(v.n, -1).join(' '), labCodes);
    if (t2?.range && !t2.unit) tail = t2;
  }
  return tail ? { value: v.value, ...tail } : null;
}

/** Sellers that order tests at a big lab and pass on its report (the lab still runs the test). */
const SELLERS: [RegExp, string][] = [
  [/\bjason\s*health\b|jasonhealth\.com/i, 'Jason Health'],
  [/\bulta\s*lab\s*tests\b|ultalabtests/i, 'Ulta Lab Tests'],
  [/\bwalk-?in\s*lab\b/i, 'Walk-In Lab'],
  [/\bdirect\s*labs\b/i, 'Direct Labs'],
  [/\baccesa\s*labs\b/i, 'Accesa Labs'],
  [/\bany\s*lab\s*test\s*now\b/i, 'Any Lab Test Now'],
  [/\bpersonalabs\b/i, 'Personalabs'],
  [/\brequest\s*a\s*test\b/i, 'Request A Test'],
  [/\bquest\s*health\b|questhealth\.com/i, 'Quest (questhealth.com)'],
  [/\blabcorp\s*on\s*demand\b|ondemand\.labcorp/i, 'Labcorp OnDemand'],
  [/\bfunction\s*health\b/i, 'Function Health'],
  [/\beverlywell\b/i, 'Everlywell'],
  [/\bletsgetchecked\b/i, 'LetsGetChecked'],
];
export function sellerOf(text: string): string | undefined {
  return SELLERS.find(([re]) => re.test(text))?.[1];
}

/** The specimen a test name says ("Sodium, Ser/Plas", "PDM Profile, Ur", "CBC, B" on Mayo). */
export function specimenOf(name: string, panel = ''): string | undefined {
  const s = `${name} ${panel}`;
  if (/\b(urine|urinalysis|ur)\b|,\s*u$/i.test(s)) return 'urine';
  if (/\b(ser\/plas|serum|plasma|ser|plas|s)\b$|,\s*(s|p|ser|plas)$/i.test(name)) return 'serum/plasma';
  if (/\b(blood|whole blood|venous)\b|,\s*b$/i.test(s)) return 'blood';
  if (/\b(csf|spinal fluid)\b/i.test(s)) return 'csf';
  if (/\b(stool|fecal|feces)\b/i.test(s)) return 'stool';
  if (/\b(swab|nasopharyngeal|throat)\b/i.test(s)) return 'swab';
  if (/\b(saliva)\b/i.test(s)) return 'saliva';
  return undefined;
}

export function makeRow(p: Partial<ReviewRow> & { name: string; value: string }): ReviewRow {
  return { id: rowId(), panel: '', unit: '', range: '', flag: '', ...p };
}

/** "09/23/2022 / 12:06 EDT" or "04/27/2021 09:00 AM" → "2022-09-23 12:06 EDT"; date only → "2022-09-23". */
export function stamp(s: string): string | undefined {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s*\/?\s*(\d{1,2}):(\d{2})\s*(AM|PM)?\s*([A-Z]{2,4})?)?/i.exec(s);
  if (!m) return undefined;
  let y = +m[3];
  if (y < 100) y += y > 50 ? 1900 : 2000;
  const d = `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  if (!m[4]) return d;
  let h = +m[4];
  if (m[6]?.toUpperCase() === 'PM' && h < 12) h += 12;
  if (m[6]?.toUpperCase() === 'AM' && h === 12) h = 0;
  return `${d} ${String(h).padStart(2, '0')}:${m[5]}${m[7] ? ` ${m[7].toUpperCase()}` : ''}`;
}

/** The value printed after "Label:" on any line, or ''. */
export function labelled(lines: string[], label: string): string {
  const re = new RegExp(`${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:?\\s*(.*)$`, 'i');
  for (const l of lines) {
    const m = re.exec(l);
    if (m && m[1].trim()) return m[1].trim();
  }
  return '';
}
