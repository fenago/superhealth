/**
 * On-phone readers (no AI) for the other common lab report layouts:
 *  - Labcorp's table report (Result Name | Flag | Result | Range/Units | Status | Lab), as sellers
 *    such as Walk-In Lab pass it on. Labcorp's own "Patient Report" is lab-parse-labcorp.ts.
 *  - Sonora Quest (TEST | RESULTS | REF RANGE/CUTOFF | UNITS | PL), including drug monitoring
 *    (CONSISTENT / INCONSISTENT with the prescribed list). Drug results are always sensitive.
 *  - Mayo Clinic Laboratories ("Laboratory Service Report": name + lab code, "15.1 g/dL Reference Value 11.6–15.0", flag word).
 *  - Epic MyChart printouts (Component | Your Value | Standard Range | Flag, or "Normal range:" blocks).
 * Pure functions: scripts/lab-parse-selftest.ts checks them with made-up reports in each layout.
 */
import type { ParsedReport } from '@/lib/lab-parse-labcorp';
import type { PerformingLab, ReportDetails, ReviewRow } from '@/lib/lab-import';
import { flagOf, isUnit, labelled, makeRow, parseTail, sellerOf, specimenOf, splitNameValue, stamp, valueLine } from '@/lib/lab-parse-common';

const lines = (text: string) => text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
const clean = (d: ReportDetails) => {
  for (const k of Object.keys(d) as (keyof ReportDetails)[]) if (d[k] === undefined || d[k] === '') delete d[k];
  return d;
};
const done = (meta: ParsedReport['meta'], rows: ReviewRow[], unparsed: number): ParsedReport | null =>
  rows.length ? { meta, rows, confidence: unparsed <= Math.max(3, rows.length) ? 1 : 0.5, unparsed } : null;
const status = (text: string): ReportDetails['status'] => {
  const m = /(?:Report|Result) Status:?\s*(Final|Preliminary|Corrected|Amended)/i.exec(text)?.[1]?.toLowerCase();
  return m === 'final' ? 'final' : m === 'preliminary' ? 'preliminary' : m ? 'corrected' : undefined;
};
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "07 May 2018 15:00" or "Mar 3, 2024 8:15 AM" → "2018-05-07 15:00". */
function wordDate(s: string): string | undefined {
  let m = /(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})(?: (\d{1,2}):(\d{2}))?/.exec(s);
  let y: number, mo: number, d: number;
  let time = '';
  if (m && MONTHS.includes(m[2].toLowerCase())) {
    [y, mo, d] = [+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]];
    if (m[4]) time = ` ${m[4].padStart(2, '0')}:${m[5]}`;
  } else {
    m = /([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})(?:,? (\d{1,2}):(\d{2}) ?(AM|PM)?)?/i.exec(s);
    if (!m || !MONTHS.includes(m[1].toLowerCase())) return stamp(s);
    [y, mo, d] = [+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]];
    if (m[4]) {
      let h = +m[4];
      if (m[6]?.toUpperCase() === 'PM' && h < 12) h += 12;
      if (m[6]?.toUpperCase() === 'AM' && h === 12) h = 0;
      time = ` ${String(h).padStart(2, '0')}:${m[5]}`;
    }
  }
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}${time}`;
}
const day = (s?: string) => (s ? s.slice(0, 10) : '');

/* =============================== Labcorp table =============================== */

export function isLabcorpTable(text: string): boolean {
  return /\bLabcorp\b|Laboratory Corporation of America/i.test(text) && /Result Name/i.test(text) && /Range\s*\/\s*Units/i.test(text);
}

const LC_STATUS = /\s+(Final|Preliminary|Corrected|Amended|Pending)\s+(\d{2})$/i;

export function parseLabcorpTable(text: string): ParsedReport | null {
  if (!isLabcorpTable(text)) return null;
  const all = lines(text);
  const details: ReportDetails = { labCompany: 'Labcorp', format: 'labcorp_table', seller: sellerOf(text), status: status(text) };
  const fasting = /Fasting:\s*(Yes|No)\b/i.exec(text);
  if (fasting) details.fasting = fasting[1];
  const spec = labelled(all, 'Specimen ID');
  if (/\d/.test(spec)) details.specimenId = spec.split(' ')[0];
  const acct = labelled(all, 'Account Number');
  if (/\d/.test(acct)) details.accountNumber = acct.split(' ')[0];
  details.collectedAt = stamp(labelled(all, 'Collection Date/Time'));
  details.receivedAt = stamp(labelled(all, 'Received Date/Time'));
  details.reportedAt = stamp(labelled(all, 'Reported Date/Time'));
  const pages = [...text.matchAll(/Page\s+\d+\s+of\s+(\d+)/gi)].map((m) => +m[1]);
  if (pages.length) details.sourcePages = Math.max(...pages);
  const rows: ReviewRow[] = [];
  let panel = '';
  let last: ReviewRow | null = null;
  let unparsed = 0;
  let inTable = false;
  for (let i = 0; i < all.length; i++) {
    const l = all[i];
    if (/^Result Name\b/i.test(l)) {
      inTable = true;
      continue;
    }
    if (/^(Flag|Result|Range\/Units|Status|Lab)$/i.test(l)) continue;
    if (/^(Labcorp|Patient Name:|END OF REPORT)/i.test(l)) {
      inTable = false;
      last = null;
      continue;
    }
    if (!inTable) continue;
    // "003772 Urinalysis, Complete": a test code and the ordered test (a panel heading).
    const head = /^(\d{6})\s+(.+)$/.exec(l);
    if (head) {
      // "997870 Result": the culture's result, under the culture's heading.
      if (!/^Result$/i.test(head[2])) panel = head[2];
      last = null;
      continue;
    }
    const st = LC_STATUS.exec(l);
    if (!st) {
      if (last) last.note = last.note ? `${last.note}\n${l}` : l;
      else unparsed++;
      continue;
    }
    const body = l.slice(0, st.index).trim();
    const sv = splitNameValue(body, new Set());
    if (!sv) {
      // "Microscopic Examination Final 01": a heading row with no result.
      last = null;
      continue;
    }
    const row = makeRow({ panel, name: sv.name, value: sv.value, range: sv.tail.range, unit: sv.tail.unit, flag: flagOf(sv.tail.flag), labCode: st[2] });
    if (sv.tail.flag) row.flagText = sv.tail.flag;
    if (/^(see below|final report)/i.test(sv.value)) continue;
    const sp = specimenOf(row.name, panel);
    if (sp) row.specimen = sp;
    rows.push(row);
    last = row;
  }
  // A culture's "Result 1" is the note under it ("No growth after 18-24 hours.").
  for (const r of rows) {
    if (/^Result$/i.test(r.name) && /^\d$/.test(r.value) && r.note) {
      r.value = r.note.split('\n')[0];
      r.note = r.note.split('\n').slice(1).join('\n') || undefined;
    }
  }
  return done({ collected: day(details.collectedAt), lab: 'Labcorp', doctor: '', details: clean(details) }, rows, unparsed);
}

/* =============================== Sonora Quest =============================== */

export function isSonora(text: string): boolean {
  return /Sonora Quest/i.test(text) && /TEST\s+RESULTS\s+REF RANGE/i.test(text);
}

export function parseSonora(text: string): ParsedReport | null {
  if (!isSonora(text)) return null;
  const all = lines(text);
  const details: ReportDetails = { labCompany: 'Sonora Quest Laboratories', format: 'sonora', seller: sellerOf(text), status: status(text) ?? (/Report Status FINAL/i.test(text) ? 'final' : undefined) };
  const order = /Order #:\s*([\w-]+)/i.exec(text);
  if (order) details.orderNumber = order[1];
  const acct = /Account:\s*(\d+)/i.exec(text);
  if (acct) details.accountNumber = acct[1];
  details.collectedAt = stamp(/Collected:\s*([\d/]+ [\d:]+ ?(?:AM|PM)?)/i.exec(text)?.[1] ?? '');
  details.receivedAt = stamp(/Received:\s*([\d/]+ [\d:]+ ?(?:AM|PM)?)/i.exec(text)?.[1] ?? '');
  details.reportedAt = stamp(/Reported:\s*([\d/]+ [\d:]+ ?(?:AM|PM)?)/i.exec(text)?.[1] ?? '');
  const pages = [...text.matchAll(/Page\s+\d+\s+of\s+(\d+)/gi)].map((m) => +m[1]);
  if (pages.length) details.sourcePages = Math.max(...pages);
  const doctor = all.find((l) => /^[A-Z][a-z]+(?: [A-Z]\.?)? [A-Z][a-z'-]+, (MD|DO|NP|PA|PA-C|APRN)$/.test(l)) ?? '';
  const drugs = /DRUG MONITORING|TOXICOLOGY|DRUG SCREEN|PDM Profile/i.test(text);
  const prescribed: string[] = [];
  const rows: ReviewRow[] = [];
  let panel = '';
  let unparsed = 0;
  let inTable = false;
  for (let i = 0; i < all.length; i++) {
    let l = all[i];
    if (/^TEST\s+RESULTS\s+REF RANGE/i.test(l)) {
      inTable = true;
      continue;
    }
    if (/^(\*Prescribed Drugs|L=Low, H=High|Report Status|Page \d+ of)/i.test(l)) {
      inTable = false;
      continue;
    }
    if (!inTable) continue;
    const rx = /^Prescribed Drug \d+\s+(.+)$/i.exec(l);
    if (rx) {
      prescribed.push(rx[1]);
      continue;
    }
    let sv = splitNameValue(l);
    // A row broken over two lines ("Amobarbital 800 H <100" / "ng/mL INCONSISTENT SL").
    if ((!sv || !sv.tail.unit) && all[i + 1] && isUnit(all[i + 1].split(' ')[0]) && !/\d/.test(all[i + 1].split(' ')[0])) {
      const joined = splitNameValue(`${l} ${all[i + 1]}`);
      if (joined) {
        sv = joined;
        l = `${l} ${all[++i]}`;
      }
    }
    if (sv) {
      if (/^see comment/i.test(sv.value)) continue;
      const row = makeRow({ panel, name: sv.name, value: sv.value, range: sv.tail.range, unit: sv.tail.unit, flag: flagOf(sv.tail.flag) });
      if (sv.tail.flag) row.flagText = sv.tail.flag;
      if (sv.tail.lab) row.labCode = sv.tail.lab;
      if (sv.tail.consistency) row.consistency = sv.tail.consistency;
      if (drugs) row.sensitive = true;
      const sp = specimenOf(row.name, panel);
      if (sp) row.specimen = sp;
      rows.push(row);
      continue;
    }
    // A heading with no result: the panel ("PDM Profile 4, with Conf and medMATCH, Ur").
    if (/[A-Za-z]{3}/.test(l) && l.length <= 70) panel = l;
    else unparsed++;
  }
  if (prescribed.length) details.comments = `Prescribed drugs listed: ${prescribed.join(', ')}`;
  return done({ collected: day(details.collectedAt), lab: 'Sonora Quest Laboratories', doctor, details: clean(details) }, rows, unparsed);
}

/* =============================== Mayo Clinic Laboratories =============================== */

export function isMayo(text: string): boolean {
  return /Mayo Clinic Laboratories|Laboratory Service Report/i.test(text) && /Reference Value/i.test(text);
}

export function parseMayo(text: string): ParsedReport | null {
  if (!isMayo(text)) return null;
  const all = lines(text);
  const details: ReportDetails = { labCompany: 'Mayo Clinic Laboratories', format: 'mayo', seller: sellerOf(text), status: status(text) };
  const order = /Order Number\s*:?\s*([A-Z0-9]+)/i.exec(text);
  if (order) details.orderNumber = order[1];
  details.collectedAt = wordDate(/Collected\s*:?\s*(.+)/i.exec(text)?.[1] ?? '');
  details.receivedAt = wordDate(/Received\s*:?\s*(\d{1,2} [A-Za-z]{3,} \d{4}(?: \d{1,2}:\d{2})?)/i.exec(text)?.[1] ?? '');
  details.reportedAt = wordDate(/Reported\s*:?\s*(\d{1,2} [A-Za-z]{3,} \d{4}(?: \d{1,2}:\d{2})?)/i.exec(text)?.[1] ?? '');
  // Performing Site Legend: "MCR Mayo Clinic Laboratories - Rochester Main Campus 200 First Street SW, …"
  const labs: PerformingLab[] = [];
  for (const m of text.matchAll(/^([A-Z]{3,4})\s+(Mayo Clinic Laboratories[^\n]*?)\s+(\d+ [^\n]*?\d{5})\s+(.*?)\s+\d{2}D\d{7}\s*$/gm))
    if (!labs.some((x) => x.code === m[1])) labs.push({ code: m[1], name: m[2].trim(), address: m[3].trim(), director: m[4].trim(), phone: '' });
  if (labs.length) details.performingLabs = labs;
  const codes = new Set(['MCR', 'MCJ', 'MCA', ...labs.map((x) => x.code)]);
  const doctor = /Ordering Physician\s*:?\s*([A-Z][A-Za-z'-]+, [A-Z][A-Za-z' -]+?)(?:\s+Report Notes|$)/m.exec(text)?.[1] ?? '';
  const rows: ReviewRow[] = [];
  let panel = '';
  let name = '';
  let lab = '';
  let heldRange = '';
  let last: ReviewRow | null = null;
  let unparsed = 0;
  for (const l of all) {
    if (/^(Patient ID|Order Number|Account Information|Performing Site Legend|Code Laboratory|Received:|Reviewed by)/i.test(l) || /^[A-Z]{3,4} Mayo Clinic Laboratories/.test(l)) {
      name = '';
      continue;
    }
    // "Hemoglobin MCR" (and, in some sections, "Lymphocytes MCR Reference Value 18–42").
    const nm = /^(.+?)\s+([A-Z]{3,4})(?:\s+Reference Value\s+(.+))?$/.exec(l);
    if (nm && codes.has(nm[2]) && /[a-z]/.test(nm[1])) {
      name = nm[1].replace(/^(High|Low|Abnormal)\s+/, '');
      lab = nm[2];
      heldRange = nm[3]?.trim() ?? '';
      // A flag word that ended up in front of the next name belongs to the row above.
      const lead = /^(High|Low|Abnormal|Critical)\s+/.exec(nm[1]);
      if (lead && last && !last.flag) {
        last.flag = flagOf(lead[1]);
        last.flagText = lead[1];
      }
      continue;
    }
    if (name) {
      const v = valueLine(l.replace(/\s+[A-Z]{3,4}(?=\s+Reference Value|$)/, ''), codes) ?? valueLine(l.replace(/^SeeComment\b/i, 'See comment'), codes);
      if (v) {
        const row = makeRow({ panel, name, value: v.value, unit: v.unit, range: v.range || heldRange, flag: flagOf(v.flag), labCode: lab });
        if (v.flag) row.flagText = v.flag;
        const sp = specimenOf(name, panel);
        if (sp) row.specimen = sp;
        rows.push(row);
        last = row;
        name = '';
        continue;
      }
    }
    if (/^(High|Low|Abnormal|Critical High|Critical Low|Critical)$/i.test(l) && last && !last.flag) {
      last.flag = flagOf(l);
      last.flagText = l;
      continue;
    }
    // "CBC with Differential, B": a panel heading (", B" blood, ", S" serum, ", U" urine).
    if (/^[A-Z][\w ()/-]+,\s*[A-Z]{1,2}$/.test(l) || /^[A-Z][A-Za-z ()/-]{3,60}$/.test(l)) {
      panel = l;
      name = '';
      continue;
    }
    if (last) last.note = last.note ? `${last.note}\n${l}` : l;
    else unparsed++;
  }
  return done({ collected: day(details.collectedAt), lab: 'Mayo Clinic Laboratories', doctor: /CLIENT, CLIENT/i.test(doctor) ? '' : doctor, details: clean(details) }, rows, unparsed);
}

/* =============================== Epic MyChart =============================== */

export function isMyChart(text: string): boolean {
  return (/Your Value/i.test(text) && /Standard Range|Normal Range/i.test(text)) || (/MyChart/i.test(text) && /(Normal|Standard) range:/i.test(text));
}

export function parseMyChart(text: string): ParsedReport | null {
  if (!isMyChart(text)) return null;
  const all = lines(text);
  const details: ReportDetails = { format: 'mychart', seller: sellerOf(text), status: status(text) };
  const coll = /Collected(?: on)?:?\s*(.+)/i.exec(text)?.[1] ?? '';
  details.collectedAt = wordDate(coll);
  const res = /Resulted(?: on)?:?\s*(.+)/i.exec(text)?.[1];
  if (res) details.reportedAt = wordDate(res);
  const labName = /(?:Resulting lab|Performing lab|Lab)\s*:\s*(.+)/i.exec(text)?.[1]?.trim() ?? '';
  if (labName) details.labCompany = labName;
  const doctor = /(?:Ordered by|Authorizing provider|Ordering provider)\s*:?\s*(.+)/i.exec(text)?.[1]?.trim() ?? '';
  const rows: ReviewRow[] = [];
  let panel = '';
  let unparsed = 0;
  let inTable = false;
  let pendingName = '';
  let pendingRange = '';
  let expectValue = false;
  for (let i = 0; i < all.length; i++) {
    const l = all[i];
    if (/^Component\b.*Your Value/i.test(l)) {
      inTable = true;
      // The line above the header is the test's name ("BASIC METABOLIC PANEL").
      const prev = all[i - 1] ?? '';
      if (prev && !/:/.test(prev) && prev.length <= 70) panel = prev;
      continue;
    }
    // Block form: "Hemoglobin A1c" / "Normal range: 4.0 - 5.6 %" / "Value" / "6.1 (H)".
    const nr = /^(?:Normal|Standard|Reference) range:?\s*(.+)$/i.exec(l);
    if (nr) {
      pendingName = pendingName || all[i - 1] || '';
      pendingRange = nr[1].trim();
      continue;
    }
    if (/^Value$/i.test(l)) {
      expectValue = true;
      continue;
    }
    if (expectValue && pendingName) {
      const v = valueLine(l);
      if (v) {
        // "4.0 - 5.6 %": the range, and its unit when the value line has none.
        const pr = parseTail(pendingRange);
        const row = makeRow({ panel, name: pendingName, value: v.value, unit: v.unit || pr?.unit || '', range: v.range || pr?.range || pendingRange, flag: flagOf(v.flag) });
        if (v.flag) row.flagText = v.flag;
        const sp = specimenOf(pendingName, panel);
        if (sp) row.specimen = sp;
        rows.push(row);
      } else unparsed++;
      pendingName = '';
      pendingRange = '';
      expectValue = false;
      continue;
    }
    if (!inTable) {
      if (!/:/.test(l) && l.length <= 60 && /[a-z]/i.test(l)) pendingName = l;
      continue;
    }
    if (/^(Collected|Resulted|Specimen|Lab|Ordered|Authorizing|Result date|Narrative|Comment)/i.test(l)) {
      inTable = false;
      continue;
    }
    const sv = splitNameValue(l);
    if (sv) {
      const row = makeRow({ panel, name: sv.name, value: sv.value, unit: sv.tail.unit, range: sv.tail.range, flag: flagOf(sv.tail.flag) });
      if (sv.tail.flag) row.flagText = sv.tail.flag;
      const sp = specimenOf(sv.name, panel);
      if (sp) row.specimen = sp;
      rows.push(row);
    } else unparsed++;
  }
  return done({ collected: day(details.collectedAt), lab: labName, doctor, details: clean(details) }, rows, unparsed);
}
