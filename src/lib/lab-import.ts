/**
 * Lab report import: read EVERY result from photos, screenshots, a PDF or a Word file.
 *
 * Flow (tools/lab-photo.tsx): pick → text (doc-text.ts, on the phone) or page images → the AI
 * (runAI: Gemma on the phone first, then the person's own Google key, then their own Anthropic key;
 * never a server) fills a strict JSON shape → code cleans it up here → the person reviews and edits
 * every row → lab-store.ts saves it.
 *
 * The AI only copies what is printed. Code does everything else: dates, numbers, ranges and unit
 * conversion (ranges.ts), so a misread can be fixed on the review screen and nothing is guessed.
 */
import { RANGES, readPrinted, roundTo, toCanonical, type RangeKey } from '@/data/ranges';
import { norm } from '@/lib/repo/schema';

/** One result as the AI copied it (all strings, exactly as printed). */
export type RawResult = { panel?: string; name?: string; value?: string | number; unit?: string; low?: string | number; high?: string | number; range?: string; flag?: string };
export type RawReport = { collected?: string; lab?: string; doctor?: string; results?: RawResult[] };

/** One editable row on the review screen. Strings so the fields stay editable. */
export type ReviewRow = { id: string; panel: string; name: string; value: string; unit: string; range: string; flag: string };
export type ReviewMeta = { collected: string; lab: string; doctor: string };

export const EXTRACT_PROMPT = `You are reading a medical lab report. Copy out EVERY test result on it, one item per result line.
Do not skip any result: include normal ones, results that are words (like "Negative" or "Clear"), and every line of every panel (for example every line of a CBC or metabolic panel).
Reply with ONLY one JSON object in exactly this shape, and nothing else:
{"collected": "date the sample was collected, as printed", "lab": "lab company name", "doctor": "ordering doctor's name",
 "results": [{"panel": "panel or section heading the result is under", "name": "test name exactly as printed", "value": "result exactly as printed", "unit": "unit exactly as printed", "range": "reference range or interval exactly as printed", "flag": "H, L or A if printed next to the result, else empty"}]}
Rules:
- Copy numbers, units and ranges exactly as printed. Never convert units. Never round.
- Use "" for anything that is not printed. Never guess a number you cannot read.
- If several dates are printed, "collected" is the collection date (not the reported or printed date).
- Do not copy the patient's name, birth date, address, phone, or any ID or account number.`;

/** For a page that continues an earlier one: same shape, results only. */
export const extractPrompt = (part: number, total: number) =>
  total > 1 ? `${EXTRACT_PROMPT}\nThis is part ${part} of ${total} of the same report. If the date, lab or doctor are not on this part, use "".` : EXTRACT_PROMPT;

const s = (x: unknown) => (x == null ? '' : String(x)).replace(/\s+/g, ' ').trim();
let seq = 0;
export const rowId = () => `r${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Merge the AI's answers for each page or text chunk into one report for review. Exact repeats are dropped. */
export function mergeReports(parts: (RawReport | null)[]): { meta: ReviewMeta; rows: ReviewRow[] } {
  const meta: ReviewMeta = { collected: '', lab: '', doctor: '' };
  const rows: ReviewRow[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    if (!p) continue;
    if (!meta.collected && s(p.collected)) meta.collected = toISODate(s(p.collected)) ?? s(p.collected);
    if (!meta.lab && s(p.lab)) meta.lab = s(p.lab);
    if (!meta.doctor && s(p.doctor)) meta.doctor = s(p.doctor);
    let panel = '';
    for (const r of Array.isArray(p.results) ? p.results : []) {
      if (!r || typeof r !== 'object') continue;
      const name = s(r.name);
      let value = s(r.value);
      if (!name || !value) continue;
      panel = s(r.panel) || panel;
      // Flags sometimes come glued to the value ("5.6 H").
      let flag = normFlag(s(r.flag));
      const glued = /^(.*\d)\s*(H|L|HH|LL|High|Low|A|Abnormal)$/i.exec(value);
      if (glued) {
        value = glued[1].trim();
        flag = flag || normFlag(glued[2]);
      }
      const range = s(r.range) || (s(r.low) || s(r.high) ? `${s(r.low)}-${s(r.high)}` : '');
      const key = `${norm(name)}|${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ id: rowId(), panel, name, value, unit: s(r.unit), range, flag });
    }
  }
  return { meta, rows };
}

export function normFlag(f: string): string {
  const x = f.trim().toUpperCase();
  if (!x) return '';
  if (/^(H|HH|HI|HIGH|\^|>|A?H)$/.test(x) || x.startsWith('HIGH')) return 'H';
  if (/^(L|LL|LO|LOW|v|<)$/i.test(x) || x.startsWith('LOW')) return 'L';
  if (/^(A|ABN|ABNORMAL|\*)$/.test(x)) return 'A';
  return x.slice(0, 4);
}

/** "03/04/2021", "2021-03-04", "Mar 4, 2021", "4 March 2021" → "2021-03-04". US order for a/b/c dates. */
export function toISODate(t: string): string | null {
  const x = t.trim();
  let m = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(x);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(x);
  if (m) {
    let y = +m[3];
    if (y < 100) y += y > 50 ? 1900 : 2000;
    return iso(y, +m[1], +m[2]) ?? iso(y, +m[2], +m[1]);
  }
  const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  m = /([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/i.exec(x);
  if (m && MON.includes(m[1].toLowerCase())) return iso(+m[3], MON.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  m = /(\d{1,2})\s+([a-z]{3})[a-z]*\.?,?\s+(\d{4})/i.exec(x);
  if (m && MON.includes(m[2].toLowerCase())) return iso(+m[3], MON.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  return null;
}
function iso(y: number, mo: number, d: number): string | null {
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return null;
  if (dt.getTime() > Date.now() + 86_400_000) return null;
  return dt.toISOString().slice(0, 10);
}

/** A plain number ("131", "5.9", "1,200"). "<0.5", "Negative" and "5.6 H" are not. */
export function plainNumber(v: string): number | null {
  const t = v.replace(/,(?=\d{3}\b)/g, '').trim();
  if (!/^-?\d+(\.\d+)?$|^-?\.\d+$/.test(t)) return null;
  const n = parseFloat(t);
  return Number.isFinite(n) ? n : null;
}

/** Reference range as printed → low/high. "70-99", "3.5 - 5.2", ">39" (low only), "<100" (high only). */
export function parseRange(r: string): { low: number | null; high: number | null } {
  const t = r.replace(/,(?=\d{3}\b)/g, '').replace(/[–—]/g, '-');
  let m = /(-?\d*\.?\d+)\s*-\s*(-?\d*\.?\d+)/.exec(t);
  if (m) {
    const lo = parseFloat(m[1]);
    const hi = parseFloat(m[2]);
    if (Number.isFinite(lo) && Number.isFinite(hi) && hi > lo) return { low: lo, high: hi };
  }
  m = /(>=?|≥|greater than|above|over)\s*(\d*\.?\d+)/i.exec(t);
  if (m) return { low: parseFloat(m[2]), high: null };
  m = /(<=?|≤|less than|below|under)\s*(\d*\.?\d+)/i.exec(t);
  if (m) return { low: null, high: parseFloat(m[2]) };
  return { low: null, high: null };
}

/**
 * The app's own id for a test the rest of the app understands (engine.js LAB_IDS and ranges.ts),
 * or null. Conservative: ratios, urine tests, non-HDL, free hormones and race-based eGFR are kept
 * as their own tests rather than mistaken for the main one.
 */
export function engineKey(name: string): string | null {
  const n = name.toLowerCase().trim();
  // Older reports print two eGFRs; the one not adjusted for race is the one to keep.
  if (/egfr/.test(n) && /non.?afric|non.?black/.test(n)) return 'egfr';
  if (/urine|urin\b|\bua\b|ratio|non.?hdl|vldl|index|\bfree\b|bioavail|afric|black/.test(n)) return null;
  const RULES: [RegExp, string][] = [
    [/a1c|glycated|glycosylated|glycohemoglobin/, 'a1c'],
    [/\bhdl\b/, 'hdl'],
    [/\bldl\b/, 'ldl'],
    [/triglycer/, 'tg'],
    [/^(cholesterol,? total|total cholesterol|cholesterol)$/, 'chol'],
    [/^glucose\b(?!.*(tolerance|hr|hour|random|post))/, 'glu'],
    [/\begfr\b|glomerular filtration/, 'egfr'],
    [/\btsh\b|thyroid stimulating/, 'tsh'],
    [/vitamin d|25.?(oh|hydroxy)/, 'vitd'],
    [/\bb.?12\b|cobalamin/, 'b12'],
    [/^potassium\b/, 'k'],
    [/^sodium\b/, 'na'],
    [/^(hemoglobin|hgb)\b(?!.*a1c)/, 'hgb'],
    [/apo.?b\b|apolipoprotein b/, 'apob'],
    [/^lp\s*\(?a\)?|lipoprotein\s*\(?a\)?/, 'lpa'],
    [/c.?reactive|\bcrp\b/, 'crp'],
    [/testosterone/, 'tt'],
    [/\bpsa\b|prostate.?specific/, 'psa'],
  ];
  for (const [re, k] of RULES) if (re.test(n)) return k;
  return null;
}

/** Units the app accepts as-is for engine tests that have no row in ranges.ts. */
const PLAIN_UNITS: Record<string, string[]> = {
  apob: ['mg/dl'],
  crp: ['mg/l'],
  tt: ['ng/dl'],
  psa: ['ng/ml'],
};
const unitNorm = (u: string) => u.trim().toLowerCase().replace(/\s+/g, '');

/** A row ready to store: the app's key, the value in the app's unit when it understands the test, and everything as printed. */
export type CleanRow = {
  test_key: string;
  name: string;
  panel: string | null;
  value: number | null;
  value_text: string;
  unit: string | null;
  ref_low: number | null;
  ref_high: number | null;
  ref_text: string | null;
  flag: string | null;
  printed: string | null;
};

export function cleanRow(r: ReviewRow): CleanRow {
  const name = r.name.trim().slice(0, 120);
  const valueText = r.value.trim().slice(0, 80);
  const unit = r.unit.trim().slice(0, 40);
  const num = plainNumber(valueText);
  const range = parseRange(r.range);
  const base: CleanRow = {
    test_key: `x:${norm(name).slice(0, 60) || 'test'}`,
    name,
    panel: r.panel.trim().slice(0, 120) || null,
    value: num,
    value_text: valueText,
    unit: unit || null,
    ref_low: range.low,
    ref_high: range.high,
    ref_text: r.range.trim().slice(0, 80) || null,
    flag: normFlag(r.flag) || null,
    printed: null,
  };
  const k = engineKey(name);
  if (!k || num == null) return base;
  const printed = `${valueText}${unit ? ` ${unit}` : ''}`;
  if (k in RANGES) {
    const rk = k as RangeKey;
    const out = readPrinted(rk, num, unit);
    if ('problem' in out) return base;
    const u = unit.replace(/mg\/dl/i, 'mg/dL').replace(/mmol\/l/i, 'mmol/L');
    const conv = (v: number | null) => {
      if (v == null) return null;
      const c = toCanonical(rk, v, u);
      return c == null ? null : roundTo(c, RANGES[rk].dp + 1);
    };
    const same = !unit || unit === RANGES[rk].unit || conv(1) === 1;
    return {
      ...base,
      test_key: k,
      value: out.value,
      value_text: String(out.value),
      unit: RANGES[rk].unit,
      ref_low: same ? range.low : conv(range.low),
      ref_high: same ? range.high : conv(range.high),
      printed: same ? null : printed,
    };
  }
  if (k === 'lpa') {
    const u = unitNorm(unit);
    if (u.startsWith('nmol')) return { ...base, test_key: k, value_text: String(num), unit: 'nmol/L' };
    if (u.startsWith('mg')) return { ...base, test_key: k, value_text: String(num), unit: 'mg/dL' };
    return base;
  }
  const ok = PLAIN_UNITS[k]?.includes(unitNorm(unit));
  return ok ? { ...base, test_key: k, value_text: String(num) } : base;
}

/** Text lines that look like a result but match no extracted row: shown as "Check these lines" so nothing is silently dropped. */
export function possiblyMissed(text: string, rows: ReviewRow[]): string[] {
  const names = rows.map((r) => norm(r.name)).filter(Boolean);
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const l = line.trim();
    if (l.length < 4 || l.length > 140) continue;
    if (!/[a-z]{2,}/i.test(l) || !/\d/.test(l)) continue;
    // Dates, phone numbers, page numbers, IDs, addresses.
    if (/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|\(\d{3}\)|\d{3}[-.]\d{3}[-.]\d{4}|page \d|\bid\b|account|specimen|dob|npi|suite|street|\bst\b|\bave\b|phone|fax/i.test(l)) continue;
    const nl = norm(l);
    if (names.some((n) => n.length >= 2 && nl.includes(n))) continue;
    out.push(l);
    if (out.length >= 20) break;
  }
  return out;
}
