/**
 * Reads a lab report's text on the phone, with no AI, when its layout is one we know:
 * Labcorp (patient report and table), Quest (also Jason Health, Ulta Lab Tests, Walk-In Lab, Direct
 * Labs, Accesa), Sonora Quest, Mayo Clinic Laboratories and Epic MyChart printouts. null otherwise
 * (the AI reads it). Works on a PDF's own text and on the text the phone reads off a scan (ocr.ts).
 */
import { parseLabcorp, type ParsedReport } from '@/lib/lab-parse-labcorp';
import { parseQuest } from '@/lib/lab-parse-quest';
import { parseLabcorpTable, parseMayo, parseMyChart, parseSonora } from '@/lib/lab-parse-tables';

export type { ParsedReport };

const READERS = [parseLabcorp, parseLabcorpTable, parseSonora, parseQuest, parseMayo, parseMyChart];

export function parseLabReport(text: string): ParsedReport | null {
  let best: ParsedReport | null = null;
  for (const read of READERS) {
    let p: ParsedReport | null = null;
    try {
      p = read(text);
    } catch (e) {
      console.warn('lab reader failed', e);
    }
    if (!p) continue;
    if (p.confidence >= 1 && p.rows.length) return p;
    if (!best || p.rows.length > best.rows.length) best = p;
  }
  return best;
}

/**
 * Some files hold more than one report (two samples, or a new report printed after an old one). Each is
 * read on its own, so each keeps its own date and sample. One report: a list of one (or none).
 */
export function parseLabReports(text: string): { report: ParsedReport; text: string }[] {
  const parts = splitReports(text);
  if (parts.length > 1) {
    const out = parts.map((t) => ({ report: parseLabReport(t), text: t })).filter((x): x is { report: ParsedReport; text: string } => !!x.report?.rows.length);
    if (out.length > 1) return out;
  }
  const one = parseLabReport(text);
  return one ? [{ report: one, text }] : [];
}

/** Labcorp: each report has its own "Ordered Items:" block; a new one starts at the page header above it. */
export function splitReports(text: string): string[] {
  const lines = text.split('\n');
  const starts: number[] = [];
  lines.forEach((l, i) => {
    if (!/^\s*Ordered Items:/i.test(l)) return;
    let s = i;
    for (let k = i - 1; k >= Math.max(0, i - 6); k--) if (/\bDOB:\s*\d{1,2}\/\d{1,2}\/\d{4}.*Patient Report/i.test(lines[k])) s = k;
    starts.push(s);
  });
  if (starts.length < 2) return [text];
  return starts.map((s, n) => lines.slice(n === 0 ? 0 : s, starts[n + 1] ?? lines.length).join('\n'));
}
