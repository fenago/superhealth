/**
 * Reads a Quest Diagnostics patient report on the phone (no AI). The same report comes from
 * Jason Health, Ulta Lab Tests, Walk-In Lab, Direct Labs and Accesa Labs, which sell Quest tests.
 *
 * Quest's table: Test Name | In Range | Out Of Range | Reference Range | Lab. A normal value sits in
 * "In Range"; an abnormal one in "Out Of Range" with H/L after it. Units are inside the range column
 * ("4.20-5.80 Million/uL"). The PDF's text (or OCR of a scan) gives either one line per row
 * ("LEAD (VENOUS) 17.7 H <3.5 mcg/dL AT") or the name on its own line with the values on the next.
 * Panel names ("CBC (INCLUDES DIFF/PLT)") and long notes sit between rows.
 */
import type { ParsedReport } from '@/lib/lab-parse-labcorp';
import type { PerformingLab, ReportDetails, ReviewRow } from '@/lib/lab-import';
import { toISODate } from '@/lib/lab-import';
import { flagOf, labelled, makeRow, parseTail, sellerOf, specimenOf, splitNameValue, stamp, valueLine, type Tail } from '@/lib/lab-parse-common';

const HEADER = /(?:^|\s)(?:Test\s*)?Name\s+In Range\s+Out Of Range/i;

export function isQuest(text: string): boolean {
  if (!/In Range/i.test(text) || !/Out Of Range/i.test(text)) return false;
  // The name, or (a photo cut off above the logo, a seller's Quest-format report) the table header itself.
  return /Quest\s*Diagnostics|\bQuest\b/i.test(text) || (HEADER.test(text) && /Reference Range/i.test(text));
}

// Lines that are page furniture, not results.
const FURNITURE = [
  /^Report Status\b/i,
  /^\)?\s*Quest\b/i,
  /^Diagnostic/i,
  /^Patient Information|^Specimen\s*(Information)?$|^Client Information/i,
  /^(DOB|AGE|Gender|Phone|Patient ID|Health ID|Specimen|Requisition|Lab\s*Ref|Collected|Received|Reported|Client #|Fasting)\b.*:/i,
  /^CLIENT SER\s?VICES/i,
  /^Quest, Quest Diagnostics, the associated logo/i,
  /^PAGE \d+ OF \d+/i,
  /^Test\s*$|^Name In Range/i,
  /^Lab$/i,
  /^(SAMPLE|Sample) (PATIENT|Report|LAB)/i,
  /^Information$/i,
];
const END = /^(PERFORMING(\s*SITE:?)?|Endnote \d|SPECIMEN:)\s*$/i;

/** A test name line: mostly capitals, short, not a sentence. */
function nameLike(l: string): boolean {
  if (l.length > 70 || l.length < 2) return false;
  if (/[.?!]$/.test(l) && !/\b(VIT|TOT|ABS|CALC|INC)\.$/i.test(l)) return false;
  const letters = l.replace(/[^A-Za-z]/g, '');
  if (letters.length < 2) return false;
  const upper = letters.replace(/[^A-Z]/g, '').length / letters.length;
  return upper >= 0.7;
}

export function parseQuest(text: string): ParsedReport | null {
  if (!isQuest(text)) return null;
  const all = text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  // The company only when printed: the header alone says the layout, not who ran the test.
  const details: ReportDetails = { labCompany: /Quest\s*Diagnostics|\bQuest\b/i.test(text) ? 'Quest Diagnostics' : '', format: 'quest' };
  const seller = sellerOf(text);
  if (seller) details.seller = seller;
  const collected = labelled(all, 'Collected');
  details.collectedAt = stamp(collected);
  details.receivedAt = stamp(labelled(all, 'Received'));
  details.reportedAt = stamp(labelled(all, 'Reported'));
  const ref = labelled(all, 'Lab Ref #') || labelled(all, 'Ref #');
  if (/\d/.test(ref)) details.orderNumber = ref.split(' ')[0];
  const spec = labelled(all, 'Specimen:');
  const specId = spec.split(' ')[0];
  if (/\d/.test(specId)) details.specimenId = specId;
  const fasting = /FASTING:\s*(YES|NO|Y|N)\b/i.exec(text) ?? /Fasting:\s*(Y|N|YES|NO)\b/i.exec(text);
  if (fasting) details.fasting = /^Y/i.test(fasting[1]) ? 'Yes' : 'No';
  const status = /Report Status:?\s*(Final|Preliminary|Corrected|Amended)/i.exec(text);
  if (status) details.status = status[1].toLowerCase() === 'final' ? 'final' : status[1].toLowerCase() === 'preliminary' ? 'preliminary' : 'corrected';
  const pages = [...text.matchAll(/PAGE\s+\d+\s+OF\s+(\d+)/gi)].map((m) => +m[1]);
  if (pages.length) details.sourcePages = Math.max(...pages);
  // Performing sites: "TCV QUEST DIAGNOSTICS NSDB TESTING, 1201 ... Laboratory Director: X, CLIA: 11D..."
  const labs: PerformingLab[] = [];
  const siteText = all.join(' ');
  for (const m of siteText.matchAll(/\b([A-Z]{2,4}) (QUEST DIAGNOSTICS[^,]*),\s*(.+?)\s*Laboratory Director:\s*([^,]+)/g))
    if (!labs.some((l) => l.code === m[1])) labs.push({ code: m[1], name: m[2].trim(), address: m[3].trim(), director: m[4].trim(), phone: '' });
  if (labs.length) details.performingLabs = labs;
  // "ORDERING PHYSICIAN: PATEL, ANITA" (or "Ordering Provider"), and the practice and address on the next line.
  const ordering = all.findIndex((l) => /^ORDERING (PHYSICIAN|PROVIDER|CLINICIAN)\s*:/i.test(l));
  let doctor = '';
  if (ordering >= 0) {
    doctor = all[ordering].replace(/^[^:]+:\s*/, '').replace(/\s+NPI\b.*$/i, '').trim();
    const next = all[ordering + 1] ?? '';
    const [practice, ...rest] = /^Test Name\b/i.test(next) || !/,/.test(next) ? [''] : next.split(/,\s*/);
    const npi = /\bNPI:?\s*(\d{10})\b/i.exec(all[ordering])?.[1] ?? '';
    if (doctor) details.provider = { name: doctor, practice: practice ?? '', address: rest.join(', '), phone: '', npi };
  }
  const comments = /COMMENTS:[ \t]*(.+)/i.exec(text)?.[1]?.trim();
  if (comments && !/^FASTING:/i.test(comments)) details.comments = comments.slice(0, 300);

  /* ------------------------------ results ------------------------------ */
  // A scan's text keeps each line's indent (ocr-layout.ts): a test sits to the right of its panel heading.
  const raw = text.split('\n').filter((l) => l.trim());
  const indentOf = (l: string) => /^ */.exec(l)![0].length;
  const codes = labs.length ? new Set(labs.map((l) => l.code)) : undefined;
  const rows: ReviewRow[] = [];
  let panel = '';
  let panelIndent = -1;
  let pending: { text: string; indent: number }[] = [];
  let last: ReviewRow | null = null;
  let unparsed = 0;
  let inTable = false;
  let panelFresh = false;
  const setPanel = (p: { text: string; indent: number }[]) => {
    panelFresh = true;
    // A heading line can end with the performing lab's code ("SARS CoV 2 SEROLOGY TXC").
    panel = p.map((x) => x.text.replace(/\s+([A-Z]{2,4})$/, (m, c) => (codes?.has(c) ? '' : m))).join(' ');
    panelIndent = p[0]?.indent ?? -1;
  };
  const add = (name: string, indent: number, v: { value: string } & Tail) => {
    // A test at (or left of) the heading's indent is not inside that panel.
    if (panel && panelIndent > 0 && indent > 0 && indent <= panelIndent) panel = '';
    // No indents (a PDF's own text): a panel's tests run together, and the lab's note closes it.
    if (panel && indent === 0 && last && (last as ReviewRow).note && (last as ReviewRow).panel === panel && !panelFresh) panel = '';
    panelFresh = false;
    const row = makeRow({ panel, name, value: v.value, flag: flagOf(v.flag), range: v.range, unit: v.unit });
    if (v.flag) row.flagText = v.flag;
    if (v.lab) row.labCode = v.lab;
    const sp = specimenOf(name, panel);
    if (sp) row.specimen = sp;
    rows.push(row);
    last = row;
  };
  for (const rl of raw) {
    const l = rl.replace(/\s+/g, ' ').trim();
    const indent = indentOf(rl);
    if (HEADER.test(l)) {
      inTable = true;
      pending = [];
      continue;
    }
    if (!inTable) continue;
    if (END.test(l)) {
      inTable = false;
      pending = [];
      last = null;
      continue;
    }
    if (FURNITURE.some((re) => re.test(l))) continue;
    // "REFERENCE RANGE: NEGATIVE" under a word result.
    const rr = /^REFERENCE RANGE:\s*(.+)$/i.exec(l);
    if (rr && last) {
      (last as ReviewRow).range = rr[1].trim();
      continue;
    }
    // The values for the name(s) just above.
    const v = pending.length ? valueLine(l, codes) : null;
    if (v) {
      // Several name lines: a panel heading, then the test (or one name broken over two lines).
      const p = [...pending];
      let name = p.pop()!;
      const prev = p[p.length - 1];
      if (prev && (prev.text.length <= 12 || /,$/.test(prev.text)) && Math.abs(prev.indent - name.indent) <= 3) name = { text: `${p.pop()!.text} ${name.text}`, indent: prev.indent };
      if (p.length) setPanel(p);
      add(name.text, name.indent, v);
      pending = [];
      continue;
    }
    // The range on its own line, under a value that had none ("85" / "15-500 cells/uL").
    if (last && !pending.length && !(last as ReviewRow).range && !(last as ReviewRow).unit) {
      const r = parseTail(l, codes);
      if (r && r.range && /^[<>\d]/.test(r.range) && !r.flag) {
        (last as ReviewRow).range = r.range;
        (last as ReviewRow).unit = r.unit;
        if (r.lab) (last as ReviewRow).labCode = r.lab;
        continue;
      }
    }
    // One line: name and values together.
    if (nameLike(l.split(' ').slice(0, 2).join(' '))) {
      const sv = splitNameValue(l, codes);
      if (sv && nameLike(sv.name)) {
        if (pending.length) setPanel(pending);
        add(sv.name, indent, { value: sv.value, ...sv.tail });
        pending = [];
        continue;
      }
    }
    if (nameLike(l) && !/:$/.test(l)) {
      // A new name: the earlier lone names were a panel heading.
      pending.push({ text: l, indent });
      if (pending.length > 3) pending = pending.slice(-3);
      continue;
    }
    // Anything else under a result is the lab's note.
    if (last && !pending.length) {
      const row = last as ReviewRow;
      row.note = row.note ? `${row.note}\n${l}` : l;
      continue;
    }
    if (pending.length) {
      // A name followed by a note: it was a heading after all.
      setPanel(pending);
      pending = [];
      continue;
    }
    unparsed++;
  }
  const meta = {
    collected: toISODate(collected) ?? '',
    lab: 'Quest Diagnostics',
    doctor,
    details,
  };
  for (const k of Object.keys(details) as (keyof ReportDetails)[]) if (details[k] === undefined) delete details[k];
  return { meta, rows, confidence: rows.length && unparsed <= Math.max(3, rows.length) ? 1 : 0.5, unparsed };
}
