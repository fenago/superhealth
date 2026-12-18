/**
 * Deterministic reader for Labcorp patient reports (the PDF's text layer, from doc-text.ts pdfText).
 * Runs before any AI: when it finds the report's rows, nothing is guessed and nothing leaves the phone.
 * The AI path (lab-import.ts) stays for photos, other labs, and as a top-up when this finds too little.
 *
 * Layout it reads (pdfText output of a Labcorp "Patient Report"):
 * - Header on every page: "NAME DOB: mm/dd/yyyy Patient Report", "Patient ID: … Age: … Account Number: …",
 *   "Specimen ID: … Sex: … Ordering Physician: …", and on page 1 "Date Collected … Date Received …
 *   Date Reported … Fasting: …" and "Ordered Items: …; …".
 * - Per panel: the panel name, then "Test Current Result and Flag Previous Result and Date Units
 *   Reference Interval". A measured test is three lines: name, the performing-lab code ("01"), then
 *   "value [High|Low] [previous[*] mm/dd/yyyy] [units] [range]". A calculated test (eGFR, LDL calc,
 *   ratios) has no lab code and is one line: "name value … range".
 * - "* Previous Reference Intervals: (Glucose: 65-99 mg/dL), (…)" footnotes; interpretive notes under
 *   a test (A1c bands, ACR categories, method notes); "Panel (Cont.)" after a page break.
 * - Page footers ("… Final Report Page 1 of 3", copyright, confidentiality lines) are skipped up to
 *   the next page header.
 * - Last page: Performing Labs, Patient Details, Physician Details (practice, address, phone,
 *   account, NPI) and Specimen Details (IDs and collected/received/entered/reported times).
 *
 * Quest Diagnostics reports use a different table ("In Range | Out Of Range | Reference Range | Lab")
 * and are left to the AI path.
 */
import { norm } from '@/lib/repo/schema';
import { rowId, toISODate, type PatientDetails, type PerformingLab, type ReportDetails, type ReportProvider, type ReviewMeta, type ReviewRow } from '@/lib/lab-import';
import { sellerOf } from '@/lib/lab-parse-common';

export type ParsedReport = {
  meta: ReviewMeta;
  rows: ReviewRow[];
  /** 0..1. Below 1 the caller also asks the AI and merges. */
  confidence: number;
  /** Lines in the results area that were neither a row, a heading nor a note (for diagnostics). */
  unparsed: number;
};

/** Fewer rows than this and the AI is asked too. */
export const MIN_ROWS = 5;

const TEST_HEADER = /^Test\s+Current Result and Flag/i;
const PAGE_FOOT = /\bPage\s+\d+\s+of\s+\d+\s*$/i;
const PAGE_HEAD = /\bDOB:\s*\d{1,2}\/\d{1,2}\/\d{4}.*Patient Report\s*$/i;
const RUN_HEAD = [/^Patient ID:.*\b(Age|Account Number):/i, /^Specimen ID:.*\b(Sex|Ordering Physician):/i, /^Date Collected:\s*\d/i];
const NOTE_END = /^(Disclaimer\b|The Previous Result is|Previous Result$|Icon Legend|Out of Reference Range)/i;
const DATE = /^\d{1,2}\/\d{1,2}\/\d{4}$/;
const FLAG_WORD = /^(Critical High|Critical Low|High|Low|Abnormal|Critical|Alert)\b/i;
const QUAL =
  /^(Not Detected|None Seen|Non[- ]?Reactive|Negative|Positive|Detected|Reactive|Equivocal|Indeterminate|Clear|Cloudy|Hazy|Turbid|Yellow|Amber|Straw|Colorless|Trace|Few|Moderate|Many|Normal|Abnormal|Pending|See (?:below|note)|AB|A|B|O)\b/i;
// Word ranges too: "Negative/Trace", "None seen/Few", "Yellow", "Clear" (urinalysis).
const WORD_RANGE = 'Not Estab\\.?|Negative|Not Detected|None seen|Yellow|Clear|Normal|Non[- ]?Reactive|Absent';
const RANGE_END = new RegExp(`(?:^|\\s)((?:${WORD_RANGE})(?:\\/(?:Trace|Few|Rare|Small|Negative))?|[<>]=?\\s?-?\\d[\\d.,]*|-?\\d[\\d.,]*\\s?-\\s?-?\\d[\\d.,]*)$`, 'i');
const NUMERIC = /^[<>]=?\s?-?\d[\d.,]*$|^-?\d[\d.,]*$/;

/** True when the text looks like a Labcorp patient report this reader understands. */
export function isLabcorp(text: string): boolean {
  if (!/Current Result and Flag/i.test(text)) return false;
  // The name, or (a photo cut off above the logo) the rest of the table header.
  return /Laboratory Corporation of America|\bLabcorp\b/i.test(text) || (/Previous Result and Date/i.test(text) && /Reference Interval/i.test(text));
}

type ValueParts = { value: string; flagText: string; prev: string; prevStar: boolean; prevDate: string; unit: string; range: string };

/** "5.7 High 6.1* 10/16/2020 x10E3/uL 3.4-10.8" → its parts. null when it isn't a value line. */
export function parseValueLine(line: string, strict = false): ValueParts | null {
  let rest = line.trim().replace(/\s+/g, ' ');
  if (!rest) return null;
  let value = '';
  // Also urine counts: "3+", "1+", "3-10".
  const num = /^([<>]=?\s?-?\d[\d.,]*|\d{1,3}-\d{1,3}|\d\+|-?\d[\d.,]*)(?=\s|$)/.exec(rest);
  if (num) value = num[1];
  else if (!strict) {
    const q = QUAL.exec(rest);
    if (!q) return null;
    value = q[1];
  } else return null;
  rest = rest.slice(value.length).trim();
  let range = '';
  // The range sits at the end; a lone qualitative value ("Negative") is not also its own range.
  const r = rest ? RANGE_END.exec(rest) : null;
  if (r) {
    range = r[1].trim();
    rest = rest.slice(0, r.index).trim();
  }
  let flagText = '';
  const f = FLAG_WORD.exec(rest);
  if (f) {
    flagText = f[1];
    rest = rest.slice(f[0].length).trim();
  }
  let prev = '';
  let prevStar = false;
  let prevDate = '';
  const toks = rest ? rest.split(' ') : [];
  const di = toks.findIndex((x) => DATE.test(x));
  if (di >= 1) {
    const pv = toks.slice(0, di).filter((x) => !FLAG_WORD.test(x));
    if (pv.length > 3) return null;
    prev = pv.join(' ');
    if (prev.endsWith('*')) {
      prevStar = true;
      prev = prev.slice(0, -1).trim();
    }
    prevDate = toks[di];
    rest = toks.slice(di + 1).join(' ');
  } else if (di === 0) return null;
  const unit = rest.trim();
  if (unit) {
    if (unit.length > 24 || unit.split(' ').length > 3) return null;
    if (NUMERIC.test(unit) || DATE.test(unit)) return null;
    if (!/[a-z%µ]/i.test(unit) || !/^[\w%µ/.^*()-]+(?: [\w%µ/.^*()-]+){0,2}$/.test(unit)) return null;
  }
  return { value, flagText, prev, prevStar, prevDate, unit, range };
}

/** The result part of "Casts 01 Present Abnormal /lpf None seen": a word value, a flag, a unit and a range. */
function parseCoded(rest: string): ValueParts | null {
  const m = /^(.+?)\s+(Critical High|Critical Low|High|Low|Abnormal|Critical|Alert)\b\s*(.*)$/i.exec(rest.trim());
  if (!m) {
    const v = parseValueLine(rest);
    if (v) return v;
    // "Triple Phosphate N/A": a word value with no flag.
    const w = /^([A-Za-z][A-Za-z ]{1,30}?)\s+(N\/A|Not Estab\.?)$/i.exec(rest.trim());
    return w ? { value: w[1], flagText: '', prev: '', prevStar: false, prevDate: '', unit: '', range: w[2] } : null;
  }
  const value = m[1].trim();
  if (value.split(' ').length > 3) return null;
  let tail = m[3].trim();
  let range = '';
  const na = /(?:^|\s)(N\/A)$/i.exec(tail);
  const r = na ?? RANGE_END.exec(tail);
  if (r) {
    range = r[1].trim();
    tail = tail.slice(0, r.index).trim();
  }
  if (tail && (tail.split(' ').length > 2 || !/[a-z%/]/i.test(tail))) return null;
  return { value, flagText: m[2], prev: '', prevStar: false, prevDate: '', unit: tail, range };
}

/** "LDL Chol Calc (NIH) 124 High 120 10/16/2020 mg/dL 0-99" (no lab code: a calculated row). */
function parseInline(line: string): { name: string; v: ValueParts } | null {
  const toks = line.trim().split(/\s+/);
  for (let i = 1; i < Math.min(toks.length, 9); i++) {
    if (!/^[<>]?=?\s?-?\d/.test(toks[i])) continue;
    const name = toks.slice(0, i).join(' ');
    if (/[:;,]$/.test(name) || !/[a-z]{2}/i.test(name) || name.length > 60) continue;
    const v = parseValueLine(toks.slice(i).join(' '), true);
    if (v && v.range) return { name, v };
  }
  return null;
}

/** "03/04/2024 1221 Local" → "2024-03-04 12:21 Local"; "03/04/2024" → "2024-03-04". */
function dateTime(t: string): string {
  const m = /(\d{1,2}\/\d{1,2}\/\d{4})(?:\s+(\d{1,2}):?(\d{2}))?(?:\s+([A-Za-z]{2,5}))?/.exec(t);
  if (!m) return t.trim();
  const d = toISODate(m[1]) ?? m[1];
  return m[2] ? `${d} ${m[2].padStart(2, '0')}:${m[3]}${m[4] ? ` ${m[4]}` : ''}` : d;
}

const LABELS = 'DOB|Patient ID|Age|Account Number|Specimen ID|Sex|Ordering Physician|Date Collected|Date Received|Date Reported|Date Entered|Fasting|Control ID|Alternate Control Number|NPI|Phone|Physician ID';
/** The value after "Label:" on a line that may hold several labels. */
function field(line: string, label: string): string {
  const m = new RegExp(`(?:^|\\s)${label}:\\s*(.*?)(?=\\s+(?:${LABELS}):|$)`, 'i').exec(line);
  return m ? m[1].trim() : '';
}
const firstField = (lines: string[], label: string) => {
  for (const l of lines) {
    const v = field(l, label);
    if (v) return v;
  }
  return '';
};

/** Split "(Glucose: 65-99 mg/dL), (Albumin: 3.8-4.9 g/dL)" into name → interval. */
function footnote(text: string, into: Map<string, string>) {
  const body = text.replace(/^\*\s*Previous Reference Intervals?:\s*/i, '').trim();
  for (const piece of body.split(/\)\s*,\s*\(/)) {
    const p = piece.replace(/^\(/, '').replace(/\)\s*[,.]?\s*$/, '');
    const i = p.indexOf(': ');
    if (i > 0) into.set(norm(p.slice(0, i)), p.slice(i + 2).trim());
  }
}

/** Parse a Labcorp report's text. null when it isn't one. */
export function parseLabcorp(text: string): ParsedReport | null {
  if (!isLabcorp(text)) return null;
  const all = text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);

  /* ------------------------------ header (page 1) ------------------------------ */
  const details: ReportDetails = { labCompany: /Laboratory Corporation of America|\bLabcorp\b/i.test(text) ? 'Labcorp' : '', format: 'labcorp' };
  const seller = sellerOf(text);
  if (seller) details.seller = seller;
  const patient: PatientDetails = {};
  const head = all.slice(0, 12);
  const h1 = head.find((l) => PAGE_HEAD.test(l));
  if (h1) {
    patient.name = h1.replace(/\s*DOB:.*$/i, '').trim() || undefined;
    patient.dob = toISODate(field(h1, 'DOB')) ?? undefined;
  }
  details.labPatientId = firstField(head, 'Patient ID') || undefined;
  details.accountNumber = firstField(head, 'Account Number') || undefined;
  details.specimenId = firstField(head, 'Specimen ID') || undefined;
  patient.sex = firstField(head, 'Sex') || undefined;
  const doctor = firstField(head, 'Ordering Physician');
  const collected = toISODate(firstField(head, 'Date Collected')) ?? '';
  details.collectedAt = collected || undefined;
  const rec = firstField(head, 'Date Received');
  const rep = firstField(head, 'Date Reported');
  if (rec) details.receivedAt = dateTime(rec);
  if (rep) details.reportedAt = dateTime(rep);
  details.fasting = firstField(head, 'Fasting') || undefined;
  const oi = all.findIndex((l) => /^Ordered Items:/i.test(l));
  if (oi >= 0) {
    let s = all[oi].replace(/^Ordered Items:\s*/i, '');
    for (let k = oi + 1; k < all.length && !/^(Date Collected:|General Comments|Clinical Info)/i.test(all[k]) && !TEST_HEADER.test(all[k + 1] ?? '') && k < oi + 6; k++) s += ` ${all[k]}`;
    details.orderedItems = s
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean);
  }
  if (/\bCorrected Report\b/i.test(text)) details.status = 'corrected';
  else if (/\bPreliminary Report\b/i.test(text)) details.status = 'preliminary';
  else if (/\bFinal Report\b/i.test(text)) details.status = 'final';
  const pages = [...text.matchAll(/\bPage\s+\d+\s+of\s+(\d+)/gi)].map((m) => +m[1]);
  if (pages.length) details.sourcePages = Math.max(...pages);

  /* ------------------------------ results area ------------------------------ */
  const endAt = all.findIndex((l) => /^Performing Labs\b/i.test(l));
  const startAt = all.findIndex((l, i) => i > (oi >= 0 ? oi : 0) && /^Date Collected:\s*\d/i.test(l) && !/Date Received/i.test(l));
  const area: string[] = [];
  let inFooter = false;
  for (let i = startAt >= 0 ? startAt : 0; i < (endAt >= 0 ? endAt : all.length); i++) {
    const l = all[i];
    if (PAGE_HEAD.test(l)) {
      inFooter = false;
      continue;
    }
    if (PAGE_FOOT.test(l)) {
      inFooter = true;
      continue;
    }
    if (inFooter || RUN_HEAD.some((re) => re.test(l))) continue;
    // "• Protein": Labcorp marks out-of-range rows with a bullet.
    area.push(l.replace(/^[•·]\s*/, ''));
  }

  const rows: ReviewRow[] = [];
  const prevRanges = new Map<string, string>();
  let panel = '';
  let last: ReviewRow | null = null;
  let unparsed = 0;
  let inFoot = false;
  const add = (name: string, v: ValueParts, code: string, calculated = !code) => {
    const flag = /high/i.test(v.flagText) ? 'H' : /low/i.test(v.flagText) ? 'L' : v.flagText ? 'A' : '';
    const row: ReviewRow = {
      id: rowId(),
      panel,
      name,
      value: v.value,
      unit: v.unit,
      range: v.range,
      flag,
      ...(v.flagText ? { flagText: v.flagText } : {}),
      ...(v.prev && v.prevDate ? { prev: v.prev, prevDate: toISODate(v.prevDate) ?? v.prevDate, prevStar: v.prevStar } : {}),
      ...(code ? { labCode: code } : calculated ? { calculated: true } : {}),
    };
    rows.push(row);
    last = row;
  };
  for (let i = 0; i < area.length; i++) {
    const l = area[i];
    if (TEST_HEADER.test(l)) {
      last = null;
      inFoot = false;
      continue;
    }
    if (TEST_HEADER.test(area[i + 1] ?? '')) {
      panel = l;
      last = null;
      inFoot = false;
      i++;
      continue;
    }
    const cont = /^(.*?)\s*\(Cont\.?\)$/i.exec(l);
    if (cont) {
      panel = cont[1].trim() || panel;
      continue;
    }
    if (/^\*\s*Previous Reference Intervals?:/i.test(l)) {
      footnote(l, prevRanges);
      inFoot = true;
      last = null;
      continue;
    }
    if (inFoot && /^\(.*:.*\)/.test(l)) {
      footnote(l, prevRanges);
      continue;
    }
    inFoot = false;
    if (NOTE_END.test(l)) {
      last = null;
      continue;
    }
    // Measured test: name, lab code, values.
    if (/^\d{2}$/.test(area[i + 1] ?? '') && !/[:]$/.test(l) && /[a-z]/i.test(l)) {
      const v = parseValueLine(area[i + 2] ?? '');
      if (v) {
        add(l, v, area[i + 1]);
        i += 2;
        continue;
      }
    }
    // A scanned report read by OCR can miss the small lab code: a name, then a line that is clearly values.
    if (!/^\d{2}$/.test(area[i + 1] ?? '') && !/[:]$/.test(l) && !/\s\d{2}$/.test(l) && /^[A-Za-z]/.test(l) && l.split(' ').length <= 6 && !parseInline(l)) {
      const v = parseValueLine(area[i + 1] ?? '', true);
      if (v) {
        add(l, v, '', false);
        i += 1;
        continue;
      }
    }
    // Name, lab code and result on one line: "Appearance 01 Hazy Abnormal Clear".
    const coded = /^([A-Za-z][^:]*?[A-Za-z)])\s+(\d{2})\s+(\S.*)$/.exec(l);
    if (coded) {
      const v = parseCoded(coded[3]);
      if (v) {
        add(coded[1], v, coded[2]);
        continue;
      }
    }
    // Name and lab code on one line, result on the next: "RBC 01" / "3-10 Abnormal /hpf 0-2".
    const named = /^([A-Za-z][^:]*?[A-Za-z)])\s+(\d{2})$/.exec(l);
    if (named) {
      const v = parseValueLine(area[i + 1] ?? '');
      if (v && !TEST_HEADER.test(area[i + 1] ?? '')) {
        add(named[1], v, named[2]);
        i += 1;
        continue;
      }
    }
    // Calculated test on one line.
    const inl = parseInline(l);
    if (inl) {
      add(inl.name, inl.v, '');
      continue;
    }
    if (/^\d{2}$/.test(l)) continue;
    const cur = last as ReviewRow | null;
    if (cur) {
      cur.note = cur.note ? `${cur.note}\n${l}` : l;
      continue;
    }
    unparsed++;
  }
  // Previous intervals from the footnote, for rows whose previous value carries "*".
  for (const r of rows) if (r.prevStar) r.prevRange = prevRanges.get(norm(r.name)) ?? r.prevRange;

  /* ------------------------------ last page ------------------------------ */
  const tail = endAt >= 0 ? all.slice(endAt) : [];
  const section = (title: RegExp) => {
    const a = tail.findIndex((l) => title.test(l));
    if (a < 0) return [];
    const out: string[] = [];
    for (let k = a + 1; k < tail.length; k++) {
      if (/^(Performing Labs|Patient Details|Physician Details|Specimen Details)\b/i.test(tail[k]) || PAGE_FOOT.test(tail[k])) break;
      out.push(tail[k]);
    }
    return out;
  };
  const labs: PerformingLab[] = [];
  for (const l of section(/^Performing Labs\b/i)) {
    const m = /^(\d{2}):\s*(.*)$/.exec(l);
    if (m) {
      const [body, dir] = m[2].split(/\s+Dir:\s*/i);
      const parts = body.split(',').map((x) => x.trim());
      labs.push({ code: m[1], name: parts[0].replace(/^[A-Z]{2,4}\s+-\s+/, ''), address: parts.slice(1).join(', '), director: (dir ?? '').trim(), phone: '' });
    } else if (labs.length) {
      const phones = [...l.matchAll(/([A-Za-z]+):\s*(\(?\d{3}\)?[-.\s]?\d{3}[-.]\d{4})/g)].map((p) => `${p[1]}: ${p[2]}`);
      if (phones.length) labs[labs.length - 1].phone = [labs[labs.length - 1].phone, ...phones].filter(Boolean).join(' · ');
    }
  }
  if (labs.length) details.performingLabs = labs;

  const pd = section(/^Patient Details\b/i);
  if (pd.length) {
    const pi = pd.findIndex((l) => /^Phone:/i.test(l));
    const addr = pd.slice(1, pi > 0 ? pi : Math.min(pd.length, 3)).filter((l) => !/^\w[\w ]*:/.test(l));
    if (addr.length) patient.address = addr.join(' ').replace(/,\s*$/, '').replace(/\s*,\s*,/g, ',');
    patient.phone = firstField(pd, 'Phone') || patient.phone;
    const dob = pd.map((l) => /^Date of Birth:\s*(.*)$/i.exec(l)?.[1]).find(Boolean);
    if (dob) patient.dob = toISODate(dob) ?? patient.dob;
    patient.name = patient.name || pd[0];
    details.labPatientId = details.labPatientId || firstField(pd, 'Patient ID') || undefined;
  }

  const ph = section(/^Physician Details\b/i);
  let provider: ReportProvider | undefined;
  if (ph.length) {
    const pi = ph.findIndex((l) => /^Phone:/i.test(l));
    const body = ph.slice(0, pi > 0 ? pi : ph.length).filter((l) => !/^[A-Za-z ]+:/.test(l));
    const name = body[0] ?? doctor;
    const practice = body[1] && !/^\d/.test(body[1]) ? body[1] : '';
    const address = body
      .slice(practice ? 2 : 1)
      .join(' ')
      .replace(/,\s*$/, '');
    const npi = (firstField(ph, 'NPI').match(/\d{10}/) ?? [''])[0];
    provider = { name, practice, address, phone: firstField(ph, 'Phone'), npi };
    details.accountNumber = details.accountNumber || firstField(ph, 'Account Number') || undefined;
  } else if (doctor) provider = { name: doctor, practice: '', address: '', phone: '', npi: '' };
  if (provider) details.provider = provider;

  const sd = section(/^Specimen Details\b/i);
  if (sd.length) {
    details.specimenId = firstField(sd, 'Specimen ID') || details.specimenId;
    details.controlId = firstField(sd, 'Control ID') || undefined;
    details.altControlId = firstField(sd, 'Alternate Control Number') || undefined;
    const at = (label: string) => {
      const v = firstField(sd, label);
      return v ? dateTime(v) : undefined;
    };
    details.collectedAt = at('Date Collected') ?? details.collectedAt;
    details.receivedAt = at('Date Received') ?? details.receivedAt;
    details.enteredAt = at('Date Entered');
    details.reportedAt = at('Date Reported') ?? details.reportedAt;
  }

  // An empty field reads the next label instead ("Patient ID: Age: 46" on a scan): drop it.
  for (const k of Object.keys(details) as (keyof ReportDetails)[]) {
    const v = details[k];
    if (v === undefined || (typeof v === 'string' && /^[A-Za-z][A-Za-z ]{1,30}:/.test(v))) delete details[k];
  }
  for (const k of Object.keys(patient) as (keyof PatientDetails)[]) if (!patient[k]) delete patient[k];
  const confidence = rows.length >= MIN_ROWS && collected ? 1 : Math.min(0.99, rows.length / MIN_ROWS);
  return {
    meta: { collected, lab: 'Labcorp', doctor: provider?.name || doctor, details, patient },
    rows,
    confidence,
    unparsed,
  };
}
