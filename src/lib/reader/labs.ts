/**
 * Lab reports, read twice: the layout readers (lab-parse*.ts, no AI, exact) and the AI (lab-import.ts's
 * prompt on the same text), checked against each other (crosscheck.ts). Used by tools/lab-photo.tsx:
 * the rules' rows show at once; the AI check runs after, in the background, and only adds "possibly
 * missed" rows and "check this value" marks. Pure apart from the `ask` it is given; measured by
 * scripts/reader-bench-selftest.ts.
 */
import { chunkText } from '@/lib/doc-text';
import { extractPrompt, mergeReports, normFlag, rowId, toISODate, type RawReport, type ReviewMeta, type ReviewRow } from '@/lib/lab-import';
import { matchLabName } from '@/lib/lab-name';
import { parseLabReports } from '@/lib/lab-parse';
import { crossCheck, firstJSON, type CrossSpec } from '@/lib/reader/crosscheck';
import { numbersOnRow } from '@/lib/reader/ground';
import { fixOcrDigits } from '@/lib/reader/ocr-fix';
import { flagOf, splitNameValue } from '@/lib/lab-parse-common';
import type { AskAI, CrossResult, ReaderItem } from '@/lib/reader/types';
import { labRowsByRules } from '@/lib/said-rules';
import { isSensitiveName } from '@/lib/sensitive';

/** The same system line tools/lab-photo.tsx uses. */
export const LAB_SYSTEM = 'You copy data from medical lab reports into JSON, exactly as printed. You never interpret, convert or guess.';

/** The text prompt for one piece of a report (the same words the app sends with a file's text). */
export const labTextPrompt = (chunk: string, part: number, total: number) => `${extractPrompt(part, total)}\n\nThe report's text (columns may be run together):\n"""\n${chunk}\n"""`;

/** A test's other names: "colesterol" or "HbA1c" on the page = "Cholesterol" or "Hemoglobin A1c" from the AI. */
export function sameLabName(name: string, text: string): boolean {
  const key = matchLabName(name);
  if (!key) return false;
  const words = text
    .toLowerCase()
    .split(/[^a-z0-9áéíóúñ()-]+/)
    .filter(Boolean)
    .slice(0, 80);
  for (let i = 0; i < words.length; i++)
    for (let n = 1; n <= 3 && i + n <= words.length; n++) if (matchLabName(words.slice(i, i + n).join(' ')) === key) return true;
  return false;
}

/** A flag the AI gives must be printed on the row (H, High, L, Low, A, Abnormal, or the * marks). */
const flagOnRow = (v: string, quote: string) => {
  const f = normFlag(v);
  const re = f === 'H' ? /(^|[^a-z])(h|hh|hi|high)([^a-z]|$)/i : f === 'L' ? /(^|[^a-z])(l|ll|lo|low)([^a-z]|$)/i : f === 'A' ? /(^|[^a-z])(a|abn|abnormal)([^a-z]|$)|\*/i : null;
  return re ? re.test(quote) : true;
};

export const LAB_SPEC: CrossSpec = {
  ground: { keyFields: ['value'], fieldChecks: { range: numbersOnRow, flag: flagOnRow }, sameName: sameLabName, span: 3 },
  compare: ['value'],
  // The rules read exact layouts: the AI never changes or fills a field they read.
  fill: [],
  sameKey: (it) => matchLabName(it.name) ?? it.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
};

export const rowItem = (r: ReviewRow, by: ReaderItem['by'], date = ''): ReaderItem => ({
  kind: 'lab',
  name: r.name,
  // A number the AI copied with a scan's slip ("l12") is read as the number it is.
  fields: { value: fixOcrDigits(r.value), unit: r.unit, range: fixOcrDigits(r.range), flag: r.flag, ...(date ? { date } : {}) },
  quote: '',
  confidence: by === 'rules' ? 0.85 : 0.6,
  by,
  ref: r.id,
});

export const itemRow = (it: ReaderItem, panel = ''): ReviewRow => ({
  id: rowId(),
  panel,
  name: it.name,
  value: it.fields.value ?? '',
  unit: it.fields.unit ?? '',
  range: it.fields.range ?? '',
  flag: it.fields.flag ?? '',
});

/**
 * The no-AI read of a lab report's text: a known layout (exact), else rows printed the way portals and
 * screenshots print them ("LDL Cholesterol 138 mg/dL (0-99) H"). Each row keeps its report's date.
 */
export function readLabRules(text: string): { rows: ReviewRow[]; dates: Record<string, string>; meta: ReviewMeta | null; exact: boolean } {
  // A scan's number slips ("l3l", "1.O2") undone, when that reads more of the report.
  const plain = parseLabReports(text);
  const fixed = fixOcrDigits(text) === text ? plain : parseLabReports(fixOcrDigits(text));
  const count = (rs: typeof plain) => rs.reduce((n, r) => n + r.report.rows.length, 0);
  const reports = count(fixed) > count(plain) ? fixed : plain;
  if (reports.length) {
    const dates: Record<string, string> = {};
    const rows = reports.flatMap((r) => r.report.rows.map((row) => ((dates[row.id] = r.report.meta.collected), row)));
    return { rows, dates, meta: reports[0].report.meta, exact: reports.every((r) => r.report.confidence >= 1) };
  }
  const rows = genericLabRows(text);
  const collected = collectedDate(text);
  return { rows, dates: Object.fromEntries(rows.map((r) => [r.id, collected])), meta: rows.length ? { collected, lab: '', doctor: '' } : null, exact: false };
}

/** The collection date of a report in a layout no reader knows: the date on a "collected" line, else the first date. */
export function collectedDate(text: string): string {
  const lines = text.split('\n');
  const DATE = /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b|\b[A-Z][a-z]{2,8}\.? \d{1,2},? \d{4}\b/;
  const line = lines.find((l) => /collect|drawn|date of service|specimen date/i.test(l) && DATE.test(l)) ?? lines.find((l) => DATE.test(l) && !/\b(dob|birth)\b/i.test(l));
  const m = line ? DATE.exec(line.replace(/^.*?(collect\w*|drawn|date of service|specimen date)\s*:?/i, '')) ?? DATE.exec(line) : null;
  return m ? (toISODate(m[0]) ?? '') : '';
}

/** Rows a layout reader doesn't know, read line by line ("TSH 2.1 mIU/L (0.45-4.5)"). */
export function genericLabRows(text: string): ReviewRow[] {
  const rows: ReviewRow[] = [];
  const seen = new Set<string>();
  const add = (r: Omit<ReviewRow, 'id' | 'panel'>) => {
    const k = `${r.name.toLowerCase()}|${r.value}`;
    if (seen.has(k) || !r.name.trim() || !r.value.trim()) return;
    seen.add(k);
    rows.push({ id: rowId(), panel: '', ...r });
  };
  // A line may hold several results: a two-column page (a wide gap) or a note ("Na 138 (135-145) | K 3.2 L").
  const cells = fixOcrDigits(text)
    .split('\n')
    .flatMap((l) =>
      l.split(/\s{3,}|\t|\s\|\s/).reduce<string[]>((out, part) => {
        // A new cell only where a new result starts ("TSH 1.9 …") after one that had a number; else a column of the same row.
        const starts = /^[A-Za-z][A-Za-z0-9 ,()'./-]*?\s[<>]?\d/.test(part.trim());
        if (out.length && !(starts && /\d/.test(out[out.length - 1]))) out[out.length - 1] += `   ${part}`;
        else out.push(part);
        return out;
      }, []),
    )
    .map((c) => c.replace(/\(([^()]*\d[^()]*)\)/g, ' $1 '));
  for (const raw of cells) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (line.length < 4 || line.length > 140 || !/\d/.test(line) || /^(page|date|dob|collected|received|reported|patient|phone|fax|account|specimen)\b/i.test(line)) continue;
    // "NAME VALUE [FLAG] UNIT RANGE [FLAG]" (lab-parse-common.ts), with a unit or a range so it is a result.
    const sv = splitNameValue(line);
    if (sv && (sv.tail.unit || sv.tail.range) && sv.name.length <= 60 && !/\d\s+\S*(\/|%|mg|mmol)/i.test(sv.name)) {
      add({ name: sv.name.replace(/[\s,:.]+$/, ''), value: sv.value, unit: sv.tail.unit, range: sv.tail.range, flag: sv.tail.flag ? flagOf(sv.tail.flag) : '' });
      continue;
    }
    // "LDL Cholesterol 138 mg/dL (0-99) H" (said-rules.ts).
    for (const f of labRowsByRules(line).found) add({ name: f.name, value: f.value ?? '', unit: f.detail ?? '', range: f.range ?? '', flag: f.flag ? normFlag(f.flag) : '' });
  }
  return rows;
}

export type LabAIRead = { rows: ReviewRow[]; meta: ReviewMeta; answered: number; parts: number };

/** The AI's read of a report's text, piece by piece, merged (the same prompt and merge the app uses). */
export async function readLabAI(text: string, ask: AskAI, opts: { signal?: AbortSignal; onPart?: (n: number, total: number) => void } = {}): Promise<LabAIRead> {
  const chunks = chunkText(text, 4000);
  const answers: (RawReport | null)[] = [];
  for (let i = 0; i < chunks.length; i++) {
    if (opts.signal?.aborted) break;
    opts.onPart?.(i + 1, chunks.length);
    const out = await ask(LAB_SYSTEM, labTextPrompt(chunks[i], i + 1, chunks.length), opts.signal).catch(() => '');
    answers.push(firstJSON<RawReport>(out));
  }
  const merged = mergeReports(answers);
  return { ...merged, answered: answers.filter(Boolean).length, parts: chunks.length };
}

export type LabCheck = {
  result: CrossResult;
  /** Rows only the AI found, on the report's text: offered as "possibly missed". */
  suggestions: ReviewRow[];
  /** The rules' rows the AI read differently: row id → the AI's value. */
  review: Record<string, { value: string }>;
  /** Rows both read: the rules row's id → the AI row's id (to keep the AI's panel and notes next to the rules' values). */
  pairs: Record<string, string>;
  /** The AI read nothing (it failed or was stopped): nothing was checked. */
  noAnswer: boolean;
};

/** Merge a rules read and an AI read of the same text. */
export function crossCheckLabs(text: string, rules: ReviewRow[], ai: ReviewRow[], dates: Record<string, string> = {}, aiDate = ''): LabCheck {
  const result = crossCheck(
    text,
    rules.map((r) => rowItem(r, 'rules', dates[r.id])),
    ai.map((r) => rowItem(r, 'ai', aiDate)),
    (k) => (k === 'lab' ? LAB_SPEC : null),
  );
  const panelOf = new Map(ai.map((r) => [r.id, r.panel]));
  const suggestions = result.items.filter((i) => i.status === 'suggested').map((i) => ({ ...itemRow(i, panelOf.get(i.ref ?? '') ?? ''), id: i.ref ?? rowId() }));
  const review: Record<string, { value: string }> = {};
  const pairs: Record<string, string> = {};
  for (const i of result.items) {
    if (i.status === 'review' && i.ref && i.ai?.value) review[i.ref] = { value: i.ai.value };
    if (i.ref && i.pairRef) pairs[i.ref] = i.pairRef;
  }
  return { result, suggestions, review, pairs, noAnswer: false };
}

/**
 * The background AI check of rows the rules already read: ask the AI to read the same text, then
 * cross-check. Never changes a rules row; returns suggestions and review marks only.
 */
export async function checkLabText(
  text: string,
  rules: ReviewRow[],
  ask: AskAI,
  opts: { signal?: AbortSignal; dates?: Record<string, string>; onPart?: (n: number, total: number) => void; cloud?: boolean } = {},
): Promise<LabCheck> {
  // `cloud` here means "hide private tests": the caller passes hideSensitiveFor(usingCloud(...)) (sensitive-cloud.ts),
  // so it is true for the person's own cloud key unless they let it see sensitive results. Then private tests'
  // lines are taken out of what is sent, and their rows are not checked (they stay exactly as the rules read them).
  const sent = opts.cloud ? withoutSensitive(text) : text;
  const checked = opts.cloud ? rules.filter((r) => !isSensitiveName(r.name)) : rules;
  const ai = await readLabAI(sent, ask, opts);
  if (!ai.answered) return { result: crossCheck(text, [], [], () => null), suggestions: [], review: {}, pairs: {}, noAnswer: true };
  const aiRows = opts.cloud ? ai.rows.filter((r) => !isSensitiveName(r.name)) : ai.rows;
  return crossCheckLabs(sent, checked, aiRows, opts.dates, ai.meta.collected);
}

/** The text without any line naming a private test (for a cloud AI). */
export const withoutSensitive = (text: string) =>
  text
    .split('\n')
    .filter((l) => !isSensitiveName(l))
    .join('\n');
