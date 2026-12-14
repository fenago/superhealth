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
import { matchTest } from '@/data/lab-catalog';
import { RANGES, readPrinted, roundTo, toCanonical, type RangeKey } from '@/data/ranges';
import { norm } from '@/lib/repo/schema';
import { ANY_INPUT_LANGUAGE } from '@/lib/ai-language';

/** One result as the AI copied it (all strings, exactly as printed). */
export type RawResult = {
  panel?: string;
  name?: string;
  value?: string | number;
  unit?: string;
  low?: string | number;
  high?: string | number;
  range?: string;
  flag?: string;
  previous?: string | number;
  previous_date?: string;
  note?: string;
};
export type RawReport = {
  collected?: string;
  lab?: string;
  doctor?: string;
  specimen_id?: string;
  account_number?: string;
  doctor_npi?: string;
  results?: RawResult[];
};

/** One editable row on the review screen. Strings so the fields stay editable. */
export type ReviewRow = {
  id: string;
  panel: string;
  name: string;
  value: string;
  unit: string;
  range: string;
  flag: string;
  /** The previous result printed on the same report, with its date (YYYY-MM-DD or as printed). */
  prev?: string;
  prevDate?: string;
  /** The previous result had a different reference interval (the "*" mark); prevRange is that interval. */
  prevStar?: boolean;
  prevRange?: string;
  /** The lab's interpretive note under the test (A1c bands, method notes…). */
  note?: string;
  /** Worked out from other results (no performing-lab code on the row): eGFR, LDL calc, ratios. */
  calculated?: boolean;
  /** Performing-lab code printed with the row ("01"). */
  labCode?: string;
  /** The flag word as printed ("High", "Low"). */
  flagText?: string;
  /** The specimen the report names for this test: blood, serum/plasma, urine… */
  specimen?: string;
  /** Drug monitoring: the lab's check against the prescribed list. */
  consistency?: 'consistent' | 'inconsistent';
  /** The reader knows this is a sensitive test (drug screen), whatever the catalog says. */
  sensitive?: boolean;
};

export type PerformingLab = { code: string; name: string; address: string; director: string; phone: string };
export type ReportProvider = { name: string; practice: string; address: string; phone: string; npi: string };
/** Everything else printed on a report. Kept only on this phone (encrypted database). */
export type ReportDetails = {
  labCompany?: string;
  specimenId?: string;
  controlId?: string;
  altControlId?: string;
  accountNumber?: string;
  labPatientId?: string;
  /** "YYYY-MM-DD HH:MM Local/ET" when a time is printed, else "YYYY-MM-DD". */
  collectedAt?: string;
  receivedAt?: string;
  enteredAt?: string;
  reportedAt?: string;
  fasting?: string;
  orderedItems?: string[];
  status?: 'final' | 'preliminary' | 'corrected';
  performingLabs?: PerformingLab[];
  provider?: ReportProvider;
  sourcePages?: number;
  /** The layout the phone read: labcorp | labcorp_table | quest | sonora | mayo | mychart. */
  format?: string;
  /** Who sold the test when another lab ran it (Jason Health, Ulta Lab Tests, Walk-In Lab…). */
  seller?: string;
  /** Requisition / order / lab reference number. */
  orderNumber?: string;
  comments?: string;
};
/** The patient block printed on the report. Never saved on its own: offered as "Add to your profile?". */
export type PatientDetails = { name?: string; dob?: string; address?: string; phone?: string; sex?: string };
export type ReviewMeta = { collected: string; lab: string; doctor: string; details?: ReportDetails; patient?: PatientDetails };

export const EXTRACT_PROMPT = `You are reading a medical lab report. Copy out EVERY test result on it, one item per result line.
Do not skip any result: include normal ones, results that are words (like "Negative" or "Clear"), and every line of every panel (for example every line of a CBC or metabolic panel).
${ANY_INPUT_LANGUAGE}
Reply with ONLY one JSON object in exactly this shape, and nothing else:
{"collected": "date the sample was collected, as printed", "lab": "lab company name", "doctor": "ordering doctor's name",
 "specimen_id": "specimen or accession ID as printed", "account_number": "account number as printed", "doctor_npi": "ordering doctor's NPI as printed",
 "results": [{"panel": "panel or section heading the result is under", "name": "test name exactly as printed", "value": "result exactly as printed", "unit": "unit exactly as printed", "range": "reference range or interval exactly as printed", "flag": "H, L or A if printed next to the result, else empty", "previous": "previous result if the report prints one, else empty", "previous_date": "date of that previous result, else empty", "note": "the lab's note printed under this test, else empty"}]}
Rules:
- Copy numbers, units and ranges exactly as printed. Never convert units. Never round.
- Use "" for anything that is not printed. Never guess a number you cannot read.
- If several dates are printed, "collected" is the collection date (not the reported or printed date).
- Copy IDs (specimen ID, account number, NPI) exactly as printed: they stay on this phone. Do not copy the patient's home address or phone.`;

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
      const prev = s(r.previous);
      const prevDate = s(r.previous_date);
      rows.push({
        id: rowId(),
        panel,
        name,
        value,
        unit: s(r.unit),
        range,
        flag,
        ...(prev && prevDate ? { prev: prev.replace(/\*$/, ''), prevStar: prev.endsWith('*'), prevDate: toISODate(prevDate) ?? prevDate } : {}),
        ...(s(r.note) ? { note: s(r.note).slice(0, 1000) } : {}),
      });
    }
    const d: ReportDetails = meta.details ?? {};
    if (!d.specimenId && s(p.specimen_id)) d.specimenId = s(p.specimen_id).slice(0, 40);
    if (!d.accountNumber && s(p.account_number)) d.accountNumber = s(p.account_number).slice(0, 40);
    if (s(p.doctor_npi) && /^\d{10}$/.test(s(p.doctor_npi)) && !d.provider?.npi)
      d.provider = { name: meta.doctor || s(p.doctor), practice: '', address: '', phone: '', ...d.provider, npi: s(p.doctor_npi) };
    if (Object.keys(d).length) meta.details = d;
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
  // Quest and Sonora print "< OR = 4.0" and "> or = 20.0"; MyChart prints "135 to 145".
  const t = r
    .replace(/,(?=\d{3}\b)/g, '')
    .replace(/[–—]/g, '-')
    .replace(/<\s?or\s?=\s?/i, '<=')
    .replace(/>\s?or\s?=\s?/i, '>=')
    .replace(/(\d)\s+to\s+(-?\d)/i, '$1-$2');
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
  prev_ref_text: string | null;
  lab_note: string | null;
  calculated: number;
  performing_lab_code: string | null;
  flag_text: string | null;
  catalog_id: string | null;
  specimen: string | null;
  consistency: string | null;
  /** 1 when the reader marked it sensitive (drug monitoring); the catalog can mark more on save. */
  reader_sensitive?: number;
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
    prev_ref_text: r.prevStar && r.prevRange ? r.prevRange.trim().slice(0, 80) : null,
    lab_note: r.note?.trim().slice(0, 2000) || null,
    calculated: r.calculated ? 1 : 0,
    performing_lab_code: r.labCode?.trim().slice(0, 8) || null,
    flag_text: r.flagText?.trim().slice(0, 30) || null,
    catalog_id: null,
    specimen: r.specimen?.trim().slice(0, 30) || null,
    consistency: r.consistency ?? null,
    ...(r.sensitive ? { reader_sensitive: 1 } : {}),
  };
  // The catalog (data/lab-catalog.ts) knows the test; a urine, stool or swab test never takes a blood test's id.
  const cat = matchTest(name, { panel: r.panel });
  base.catalog_id = cat?.id ?? null;
  const k = cat && cat.specimen !== 'blood' ? null : (engineKey(name) ?? cat?.engine ?? null);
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
    // Report header labels (Quest's boxes, Sonora's, MyChart's).
    if (/\b(gender|sex|age|requisition|lab ref|client|collected|received|reported|fasting|resulted|tests ordered)\b\s*[:#]|\border #/i.test(l)) continue;
    // Lab addresses and directors, ZIP codes, prescribed-drug lists, "FINAL Report" running heads.
    if (/laboratory director|\bclia\b|\bdir:|prescribed drug|final report|^route \d|\b\d+ \w+ st|\bM-F\b|\b[A-Z]{2},? \d{5}(-\d{4})?\b|^reference (range|interval)s?:/i.test(l)) continue;
    const nl = norm(l);
    if (names.some((n) => n.length >= 2 && nl.includes(n))) continue;
    // The values line of a row we read (its name was on the line above), or a line of a lab note we kept.
    if (rows.some((r) => r.range && l.startsWith(r.range) && (!r.unit || l.includes(r.unit)))) continue;
    if (rows.some((r) => r.value && l.startsWith(r.value) && ((r.range && l.includes(r.range)) || (r.unit && l.includes(r.unit))))) continue;
    if (rows.some((r) => r.note?.includes(l))) continue;
    if (out.includes(l)) continue;
    out.push(l);
    if (out.length >= 20) break;
  }
  return out;
}

/**
 * The previous result printed on a report, as its own row for its own date (so one report gives a
 * two-point trend). Uses the previous reference interval when the report marks it with "*".
 * null when there is no previous value or its date can't be read.
 */
export function previousRow(r: ReviewRow): { row: ReviewRow; date: string } | null {
  if (!r.prev?.trim() || !r.prevDate) return null;
  const date = toISODate(r.prevDate);
  if (!date) return null;
  const row: ReviewRow = {
    id: rowId(),
    panel: r.panel,
    name: r.name,
    value: r.prev.trim(),
    unit: r.unit,
    range: r.prevStar && r.prevRange ? r.prevRange : r.range,
    flag: '',
    calculated: r.calculated,
    labCode: r.labCode,
  };
  return { row, date };
}

/**
 * Combine the deterministic parser's rows with the AI's: the parser's rows win (they are exact), the
 * AI adds only tests the parser did not find, and fills header fields the parser left empty.
 */
export function mergeParsed(parsed: { meta: ReviewMeta; rows: ReviewRow[] }, ai: { meta: ReviewMeta; rows: ReviewRow[] }) {
  const have = new Set(parsed.rows.map((r) => norm(r.name)));
  const meta: ReviewMeta = {
    ...parsed.meta,
    collected: parsed.meta.collected || ai.meta.collected,
    lab: parsed.meta.lab || ai.meta.lab,
    doctor: parsed.meta.doctor || ai.meta.doctor,
    details: { ...ai.meta.details, ...parsed.meta.details },
  };
  return { meta, rows: [...parsed.rows, ...ai.rows.filter((r) => !have.has(norm(r.name)))] };
}

/** "O Positive", "O+", "AB neg" from ABO / Rh rows (or a single "Blood Type" row) → "O+". null when not on the report. */
export function bloodTypeOf(rows: Pick<ReviewRow, 'name' | 'value'>[]): string | null {
  const find = (re: RegExp) => rows.find((r) => re.test(r.name))?.value.trim() ?? '';
  const one = find(/^blood\s*type\b|abo\s*(and|&)\s*rh|abo\/rh/i);
  const abo = find(/\babo\b(?!.*rh)/i) || (one.match(/^(AB|A|B|O)\b/i)?.[1] ?? '');
  const rh = find(/\brh\b(?!.*abo)/i) || one;
  const g = /^(AB|A|B|O)\b/i.exec(abo)?.[1]?.toUpperCase();
  if (!g) return null;
  const sign = /neg|−|-\s*$|\(-\)/i.test(rh) && !/pos/i.test(rh) ? '-' : /pos|\+/i.test(rh) ? '+' : '';
  return sign ? `${g}${sign}` : null;
}
