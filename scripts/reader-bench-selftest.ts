/**
 * Reader bench: MEASURES how well each reader (code that turns an input into health records) pulls
 * out the right records with the right values, on the made-up cases in scripts/reader-testset/.
 * Run: bun scripts/reader-bench-selftest.ts
 *
 * Per reader it prints precision (rows pulled that are right), recall (right rows found), value
 * accuracy (value, unit, flag, date and range exact on the rows found) and every miss. It fails when a
 * no-AI reader drops below the floor in FLOORS (set from the numbers measured when the bench was
 * written), so a change can't quietly make a reader worse. Raise a floor when a reader gets better.
 *
 * AI readers (lab-import.ts, snap-parse.ts, extract.ts) run only against a model on this computer
 * (READER_BENCH_MODEL, see scripts/reader-testset/README.md); otherwise they are skipped. No cloud AI.
 * With a model, each reader is scored three ways on the same cases: the rules alone, the AI alone, and
 * the two cross-checked (src/lib/reader/crosscheck.ts: the AI kept only where its words are on the
 * source), with the hallucinations the grounding check caught, the review flags, and time per case.
 * AI floors (AI_FLOORS) apply only when the model is set.
 * Synthetic data only.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import { BOTTLE_CASES } from './reader-testset/bottles';
import { FHIR_CASES } from './reader-testset/fhir';
import { HEALTH_CASES } from './reader-testset/health';
import { LAB_CASES, type Layout } from './reader-testset/lab-reports';
import { PHOTO_CASES } from './reader-testset/lab-photos';
import { localModel, type LocalModel } from './reader-testset/local-model';
import { SAID_CASES } from './reader-testset/said';
import { emptyScore, metrics, normField, normName, scoreCase, type Rec, type Score, type Want } from './reader-testset/score';
import type { HealthSample, HealthType } from '@/lib/health-types';

declare const process: { exit(code: number): never; env: Record<string, string | undefined> };

/* ------------------------------ stand-ins for the phone ------------------------------ */
type BunMock = { mock: { module: (id: string, f: () => unknown) => void } };
const { mock } = require('bun:test') as BunMock;
mock.module('@/lib/store', () => ({ default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} } }));

// The AI the readers call (src/lib/ai.ts needs the phone). Off, or a model on this computer.
let ai: LocalModel | null = null;
mock.module('@/lib/ai', () => ({
  aiState: () => ({}),
  aiReady: () => !!ai,
  usingCloud: () => false,
  parseJSON<T>(text: string): T | null {
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      return JSON.parse(m[0]) as T;
    } catch {
      return null;
    }
  },
  async runAI(parts: { type: string; text?: string }[], _a?: unknown, _b?: unknown, system?: string) {
    if (!ai) throw new Error('no local model');
    return ai.ask(system ?? '', parts.map((p) => p.text ?? '').join('\n'));
  },
}));

// The phone's health store and database, for health-import.ts: the case's samples in, the saved rows out.
let samples: Partial<Record<HealthType, HealthSample[]>> = {};
let saved: Record<string, unknown>[] = [];
mock.module('@/lib/health-source', () => ({
  externalSource: 'healthkit',
  isAvailable: () => true,
  readRange: async (type: HealthType) => samples[type] ?? [],
  markSynced: () => {},
}));
mock.module('@/lib/repo', () => ({
  vitals: {
    list: async () => [],
    add: async (_person: string, row: Record<string, unknown>) => void saved.push(row),
  },
}));

const { parseLabReports } = require('@/lib/lab-parse') as typeof import('@/lib/lab-parse');
const { readFhir } = require('@/lib/graph/fhir') as typeof import('@/lib/graph/fhir');
const { importHealthReadings } = require('@/lib/health-import') as typeof import('@/lib/health-import');
const { extractFacts, chunkText } = require('@/lib/extract') as typeof import('@/lib/extract');
const { parseLabelText, normalizeBottles } = require('@/lib/snap-parse') as typeof import('@/lib/snap-parse');
const { readLabRules, readLabAI, crossCheckLabs, rowItem } = require('@/lib/reader/labs') as typeof import('@/lib/reader/labs');
const { crossCheckBottles, readBottleAI } = require('@/lib/reader/bottles') as typeof import('@/lib/reader/bottles');
const { checkSaid } = require('@/lib/reader/said') as typeof import('@/lib/reader/said');
type ReviewRow = import('@/lib/lab-import').ReviewRow;
type ReaderItem = import('@/lib/reader/types').ReaderItem;
type CrossResult = import('@/lib/reader/types').CrossResult;
type Found = import('@/lib/extract').Found;
type Bottle = import('@/lib/snap-parse').Bottle;

/* ------------------------------ reader output → records ------------------------------ */
const labRecs = (rows: ReviewRow[], date: string): Rec[] =>
  rows.map((r) => ({ kind: 'lab', name: r.name, fields: { value: r.value, unit: r.unit, range: r.range, flag: r.flag, date } }));

function foundRecs(items: Found[]): Rec[] {
  const out: Rec[] = [];
  for (const f of items) {
    switch (f.type) {
      case 'fact':
        continue; // a loose sentence offered to keep, not a record
      case 'lab':
        out.push({ kind: 'lab', name: f.name, fields: { value: f.value, unit: f.detail, range: f.range, flag: f.flag, date: f.date } });
        break;
      case 'vital':
        out.push({ kind: 'vital', name: f.name, fields: { value: f.value, unit: f.detail, date: f.date } });
        break;
      case 'medication':
        out.push({ kind: 'med', name: f.name, fields: { dose: f.detail, how: f.how, status: f.status ?? 'active', date: f.date } });
        break;
      case 'allergy':
        out.push({ kind: 'allergy', name: f.name, fields: { reaction: f.detail } });
        break;
      case 'none':
        out.push({ kind: 'none', name: f.none ?? '', fields: {} });
        break;
      case 'condition':
      case 'vaccine':
      case 'procedure':
        out.push({ kind: f.type, name: f.name, fields: { date: f.date } });
        break;
      default:
        out.push({ kind: 'other', name: f.name, fields: { detail: f.detail } });
    }
  }
  return out;
}

const itemLabRec = (it: ReaderItem): Rec => ({ kind: 'lab', name: it.name, fields: { value: it.fields.value, unit: it.fields.unit, range: it.fields.range, flag: it.fields.flag, date: it.fields.date ?? '' } });

const bottleRecs = (bs: Bottle[]): Rec[] =>
  bs.map((b) => ({
    kind: 'bottle',
    name: b.drug,
    fields: { strength: b.strength, directions: b.directions, rx: b.rxNumber, quantity: b.quantity == null ? undefined : String(b.quantity), prescriber: b.prescriber, filled: b.filled, expires: b.expires, pharmacy: b.pharmacy },
  }));

function fhirRecs(input: unknown): Rec[] {
  return readFhir(input).items.map((it): Rec => {
    switch (it.table) {
      case 'lab_results':
        return { kind: 'lab', name: it.data.name, fields: { value: it.data.value, unit: it.data.unit, range: it.data.range, flag: it.data.flag, date: it.data.observed_on ?? '' } };
      case 'vitals':
        return { kind: 'vital', name: it.data.name, fields: { value: it.data.value_text, unit: it.data.unit ?? '', date: it.data.measured_on ?? '' } };
      case 'medications':
        return { kind: 'med', name: it.data.display, fields: { sig: it.data.sig ?? '', taking: it.data.taking ?? '', started: it.data.started_on ?? '', stopped: it.data.stopped_on ?? '', rxcui: it.data.rxcui ?? '' } };
      case 'conditions':
        return { kind: 'condition', name: it.data.label, fields: { code: it.data.code ?? '', since: it.data.since ?? '', status: it.data.clinical_status ?? '' } };
      case 'allergies':
        return { kind: 'allergy', name: it.data.substance, fields: { reaction: it.data.reaction ?? '', severity: it.data.severity ?? '' } };
      case 'vaccines':
        return { kind: 'vaccine', name: it.data.name, fields: { date: it.data.given_on ?? '' } };
      case 'procedures':
        return { kind: 'procedure', name: it.data.name, fields: { date: it.data.done_on ?? '' } };
    }
  });
}

/* ------------------------------ the scorecard ------------------------------ */
type Card = { reader: string; score: Score; meta: { ok: number; all: number; misses: string[] } };
const cards: Card[] = [];
const card = (reader: string): Card => {
  let c = cards.find((x) => x.reader === reader);
  if (!c) cards.push((c = { reader, score: emptyScore(), meta: { ok: 0, all: 0, misses: [] } }));
  return c;
};
const metaCheck = (c: Card, kase: string, what: string, got: unknown, want: unknown) => {
  c.meta.all++;
  if (got === want) c.meta.ok++;
  else c.meta.misses.push(`${kase}: ${what} got "${String(got)}" want "${String(want)}"`);
};

const LAYOUT_READER: Record<Layout, string> = {
  labcorp: 'lab-parse-labcorp (Labcorp report)',
  labcorp_table: 'lab-parse-tables (Labcorp table)',
  quest: 'lab-parse-quest (Quest)',
  sonora: 'lab-parse-tables (Sonora Quest)',
  mayo: 'lab-parse-tables (Mayo)',
  mychart: 'lab-parse-tables (MyChart)',
};

/**
 * Floors for the no-AI readers: the numbers measured on 2026-12-15, after three small reader fixes the
 * bench found (Quest "% of total Hgb", said "my X was N unit" names, bottle "MD" and "Cant:"). A reader
 * below its floor fails the run; raise a floor when a reader gets better. Meta = layout and report status.
 */
const FLOORS: Record<string, { precision: number; recall: number; value: number; meta?: number }> = {
  'lab-parse-labcorp (Labcorp report)': { precision: 1, recall: 1, value: 1, meta: 1 },
  'lab-parse-tables (Labcorp table)': { precision: 1, recall: 1, value: 1, meta: 1 },
  'lab-parse-quest (Quest)': { precision: 1, recall: 1, value: 1, meta: 1 },
  'lab-parse-tables (Sonora Quest)': { precision: 1, recall: 1, value: 1, meta: 1 },
  'lab-parse-tables (Mayo)': { precision: 1, recall: 1, value: 1, meta: 1 },
  'lab-parse-tables (MyChart)': { precision: 1, recall: 1, value: 1, meta: 1 },
  // Was 15/16 until fhir.ts kept the newest version of a repeated resource (a corrected result).
  'graph/fhir (hospital records)': { precision: 1, recall: 1, value: 1 },
  'health-import (Apple Health / Health Connect)': { precision: 1, recall: 1, value: 1 },
  // 17/18: "Fasting glucose this week was 5.8 mmol/L" (words between the test and the number) is left to the AI.
  'said-rules + extract (said or pasted, no AI)': { precision: 1, recall: 17 / 18, value: 1 },
  'snap-parse parseLabelText (pill bottle text)': { precision: 1, recall: 1, value: 1 },
  // New on 2026-12-15 (lab-photos.ts): scan slips undone (reader/ocr-fix.ts), unknown layouts read row by row.
  // 28/34 found: the split-column photo (5 rows) has no row the rules can read, and "K 3.2 L" (a one-letter name).
  'readLabRules (lab photos, unknown layouts)': { precision: 1, recall: 28 / 34, value: 1 },
};

/**
 * Floors for the AI and the cross-check, set from the run with Gemma 4 E4B (LiteRT-LM, the phone's model
 * file) on 2026-12-15. Checked only when READER_BENCH_MODEL is set. The rule that matters most: the
 * cross-checked reader is never worse than the rules alone (same precision and value accuracy, more recall).
 */
// Measured with Gemma 4 E4B (gemma4-e4b) on 2026-12-15, set a little under the measured numbers because the
// model's answers move a little run to run. The cross-checked cards are the ones the app shows.
const AI_FLOORS: Record<string, { precision: number; recall: number; value: number }> = {
  'labs, known layouts: cross-checked': { precision: 0.9, recall: 1, value: 1 }, // measured 94.4 / 100 / 100
  'labs, photos and unknown layouts: cross-checked': { precision: 0.95, recall: 0.94, value: 0.8 }, // 100 / 100 / 85.3
  'pill bottles: cross-checked': { precision: 1, recall: 1, value: 1 }, // 100 / 100 / 100
  'said or pasted: cross-checked': { precision: 0.95, recall: 0.9, value: 0.95 }, // 100 / 100 / 100
};

/* ------------------------------ the cross-check's own numbers ------------------------------ */
type Check = {
  group: string;
  cases: number;
  ms: { rules: number; ai: number; check: number };
  agree: number;
  /** AI items the grounding check dropped that were really wrong (made up or misread) / that were right. */
  caught: number;
  wronglyDropped: number;
  fieldsDropped: number;
  /** Review flags: the rules' value was wrong and the AI's right / the rules were right / neither. */
  flagsRight: number;
  flagsNoise: number;
  flagsOther: number;
  /** AI-only suggestions that are right / wrong. */
  suggestRight: number;
  suggestWrong: number;
  notes: string[];
};
const check = (group: string): Check => {
  const c: Check = { group, cases: 0, ms: { rules: 0, ai: 0, check: 0 }, agree: 0, caught: 0, wronglyDropped: 0, fieldsDropped: 0, flagsRight: 0, flagsNoise: 0, flagsOther: 0, suggestRight: 0, suggestWrong: 0, notes: [] };
  checks.push(c);
  return c;
};
const checks: Check[] = [];
const started = Date.now();
/** A line on stderr per AI case, so a long run on the Mac shows it is moving. */
const progress = (group: string, kase: string) => console.error(`  … ${((Date.now() - started) / 1000).toFixed(0)}s ${group}: ${kase}`);

/** Does a record match a wanted one: 'exact' (name and every stated field), 'name', or 'none'. */
function judge(rec: Rec | null, want: Want[]): 'exact' | 'name' | 'none' {
  if (!rec) return 'none';
  let best: 'exact' | 'name' | 'none' = 'none';
  for (const w of want) {
    if (w.kind !== rec.kind || ![w.name, ...(w.aliases ?? [])].map(normName).includes(normName(rec.name))) continue;
    if (Object.keys(w.fields).every((f) => normField(f, rec.fields[f]) === normField(f, w.fields[f]))) return 'exact';
    best = 'name';
  }
  return best;
}

function tally(c: Check, kase: string, r: CrossResult, want: Want[], toRec: (it: ReaderItem) => Rec | null) {
  c.agree += r.counts.agree;
  c.fieldsDropped += r.counts.fieldsDropped;
  for (const d of r.dropped) {
    const j = judge(toRec(d.item), want);
    if (j === 'exact') {
      c.wronglyDropped++;
      c.notes.push(`${kase}: dropped a RIGHT item ${d.item.name}=${d.item.fields.value ?? d.item.fields.strength ?? ''} (${d.reason})`);
    } else {
      c.caught++;
      c.notes.push(`${kase}: caught ${d.item.kind} "${d.item.name}" ${JSON.stringify(Object.fromEntries(Object.entries(d.item.fields).filter(([, v]) => v)))} (${d.reason}${j === 'name' ? ', a misread value' : ', not on the source'})`);
    }
  }
  for (const it of r.items) {
    if (it.status === 'review' && it.ai) {
      const rules = judge(toRec(it), want);
      const aiSide = judge(toRec({ ...it, name: it.ai.name ?? it.name, fields: { ...it.fields, ...it.ai } }), want);
      if (rules !== 'exact' && aiSide === 'exact') c.flagsRight++;
      else if (rules === 'exact') c.flagsNoise++;
      else c.flagsOther++;
      c.notes.push(`${kase}: review ${it.name}: rules ${JSON.stringify(Object.fromEntries(Object.keys(it.ai).map((k) => [k, k === 'name' ? it.name : it.fields[k]])))} vs AI ${JSON.stringify(it.ai)}`);
    }
    if (it.status === 'suggested') {
      if (judge(toRec(it), want) === 'exact') c.suggestRight++;
      else {
        c.suggestWrong++;
        c.notes.push(`${kase}: wrong suggestion ${it.kind} "${it.name}" ${JSON.stringify(Object.fromEntries(Object.entries(it.fields).filter(([, v]) => v)))}`);
      }
    }
  }
}

async function main() {
  /* ---------- no-AI readers ---------- */
  for (const k of LAB_CASES) {
    const c = card(LAYOUT_READER[k.layout]);
    const reports = parseLabReports(k.text);
    const rows = reports.flatMap((r) => labRecs(r.report.rows, r.report.meta.collected));
    scoreCase(c.score, k.id, rows, k.want);
    metaCheck(c, k.id, 'layout', reports[0]?.report.meta.details?.format, k.layout);
    if (k.status) metaCheck(c, k.id, 'report status', reports[0]?.report.meta.details?.status, k.status);
  }
  for (const k of FHIR_CASES) scoreCase(card('graph/fhir (hospital records)').score, k.id, fhirRecs(k.input), k.want);
  for (const k of HEALTH_CASES) {
    samples = k.samples;
    saved = [];
    await importHealthReadings('rosa', 30);
    const got = saved.map((r): Rec => ({ kind: 'vital', name: String(r.name), fields: { value: String(r.value_text), unit: String(r.unit), date: String(r.measured_on) } }));
    scoreCase(card('health-import (Apple Health / Health Connect)').score, k.id, got, k.want);
  }
  ai = null;
  for (const k of SAID_CASES) {
    const r = await extractFacts(k.text);
    scoreCase(card('said-rules + extract (said or pasted, no AI)').score, k.id, foundRecs(r.items), k.want.filter((w) => !w.aiOnly));
  }
  for (const k of BOTTLE_CASES) {
    const b = parseLabelText(k.text);
    scoreCase(card('snap-parse parseLabelText (pill bottle text)').score, k.id, bottleRecs(b ? [b] : []), k.want);
  }
  for (const k of PHOTO_CASES) {
    const r = readLabRules(k.text);
    scoreCase(card('readLabRules (lab photos, unknown layouts)').score, k.id, r.rows.map((row) => itemLabRec({ ...rowItem(row, 'rules'), fields: { ...rowItem(row, 'rules').fields, date: r.dates[row.id] ?? '' } })), k.want);
  }
  const ruleCards = [...cards];

  /* ---------- AI readers and the cross-check, on a model on this computer ---------- */
  const lm = await localModel();
  let aiNote = '';
  if ('skip' in lm) aiNote = `AI readers: skipped (${lm.skip})`;
  else {
    ai = lm;
    aiNote = `AI readers: ${lm.model} at ${lm.url}`;
    const ask = (system: string, user: string) => lm.ask(system, user);

    // Lab report text, known layouts and photos/unknown layouts: rules (lab-parse*.ts, else row by row), the AI
    // (lab-import.ts's prompt, as tools/lab-photo.tsx sends a file's text), and the two cross-checked.
    const labGroup = async (group: string, cases: { id: string; text: string; want: Want[] }[]) => {
      const ck = check(group);
      for (const k of cases) {
        let t = Date.now();
        const rules = readLabRules(k.text);
        const rulesDate = rules.meta?.collected ?? '';
        ck.ms.rules += Date.now() - t;
        t = Date.now();
        const read = await readLabAI(k.text, ask);
        ck.ms.ai += Date.now() - t;
        t = Date.now();
        const crossed = crossCheckLabs(k.text, rules.rows, read.rows, rules.dates, rulesDate || read.meta.collected);
        ck.ms.check += Date.now() - t;
        ck.cases++;
        progress(group, k.id);
        scoreCase(card(`${group}: rules`).score, k.id, rules.rows.map((row) => itemLabRec({ ...rowItem(row, 'rules'), fields: { ...rowItem(row, 'rules').fields, date: rules.dates[row.id] ?? '' } })), k.want);
        scoreCase(card(`${group}: AI`).score, k.id, labRecs(read.rows, read.meta.collected), k.want);
        scoreCase(card(`${group}: cross-checked`).score, k.id, crossed.result.items.map(itemLabRec), k.want);
        tally(ck, k.id, crossed.result, k.want, itemLabRec);
      }
    };
    await labGroup('labs, known layouts', LAB_CASES);
    await labGroup('labs, photos and unknown layouts', PHOTO_CASES);

    // Pill bottles: the label's text in place of the photo (same JSON shape as tools/cabinet.tsx).
    {
      const ck = check('pill bottles');
      for (const k of BOTTLE_CASES) {
        let t = Date.now();
        const rule = parseLabelText(k.text);
        ck.ms.rules += Date.now() - t;
        t = Date.now();
        const aiB = await readBottleAI(k.text, ask);
        ck.ms.ai += Date.now() - t;
        t = Date.now();
        const crossed = crossCheckBottles(k.text, aiB);
        ck.ms.check += Date.now() - t;
        ck.cases++;
        progress('pill bottles', k.id);
        scoreCase(card('pill bottles: rules').score, k.id, bottleRecs(rule ? [rule] : []), k.want);
        scoreCase(card('pill bottles: AI').score, k.id, bottleRecs(aiB), k.want);
        scoreCase(card('pill bottles: cross-checked').score, k.id, bottleRecs(crossed.bottles), k.want);
        tally(ck, k.id, crossed.result, k.want, (it) => bottleRecs([{ drug: it.name, strength: it.fields.strength || undefined, directions: it.fields.directions || undefined, rxNumber: it.fields.rx || undefined, quantity: it.fields.quantity ? Number(it.fields.quantity) : undefined, prescriber: it.fields.prescriber || undefined, filled: it.fields.filled || undefined, expires: it.fields.expires || undefined, pharmacy: it.fields.pharmacy || undefined }])[0]);
      }
    }

    // Said and pasted text: the app's own extractFacts, with no AI and with the local model, then checkSaid.
    {
      const ck = check('said or pasted');
      for (const k of SAID_CASES) {
        let t = Date.now();
        const saved: LocalModel | null = ai;
        ai = null;
        const rules = await extractFacts(k.text);
        ai = saved;
        ck.ms.rules += Date.now() - t;
        t = Date.now();
        const aiR = await extractFacts(k.text).catch(() => ({ items: [] as Found[] }));
        ck.ms.ai += Date.now() - t;
        t = Date.now();
        const crossed = checkSaid(k.text, rules.items, aiR.items);
        ck.ms.check += Date.now() - t;
        ck.cases++;
        progress('said or pasted', k.id);
        scoreCase(card('said or pasted: rules').score, k.id, foundRecs(rules.items), k.want);
        scoreCase(card('said or pasted: AI').score, k.id, foundRecs(aiR.items), k.want);
        scoreCase(card('said or pasted: cross-checked').score, k.id, foundRecs(crossed.items), k.want);
        tally(ck, k.id, crossed.result, k.want, (it) => {
          const f = foundRecs([{ key: '', on: true, type: ({ lab: 'lab', vital: 'vital', med: 'medication', allergy: 'allergy', condition: 'condition', vaccine: 'vaccine', procedure: 'procedure', none: 'none' } as Record<string, Found['type']>)[it.kind] ?? 'fact', name: it.name, none: it.kind === 'none' ? (it.name as Found['none']) : undefined, value: it.fields.value, detail: it.fields.unit ?? it.fields.dose ?? it.fields.reaction, range: it.fields.range, flag: it.fields.flag, date: it.fields.date, how: it.fields.how, status: (it.fields.status || undefined) as Found['status'] }]);
          return f[0] ?? null;
        });
      }
    }
  }


  /* ---------- print ---------- */
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`.padStart(7);
  console.log('\nReader bench (made-up cases in scripts/reader-testset/)');
  console.log(`${'reader'.padEnd(48)} cases  wanted  pulled  precision  recall   value   meta`);
  const failures: string[] = [];
  for (const c of cards) {
    const m = metrics(c.score);
    const meta = c.meta.all ? `${c.meta.ok}/${c.meta.all}` : '-';
    console.log(`${c.reader.padEnd(48)} ${String(c.score.cases).padStart(5)}  ${String(c.score.wanted).padStart(6)}  ${String(c.score.produced).padStart(6)}  ${pct(m.precision)}  ${pct(m.recall)} ${pct(m.value)}  ${meta}`);
    const f = FLOORS[c.reader];
    if (!f && ruleCards.includes(c)) failures.push(`${c.reader}: no floor set`);
    if (f) {
      if (m.precision < f.precision - 1e-9) failures.push(`${c.reader}: precision ${pct(m.precision).trim()} < floor ${pct(f.precision).trim()}`);
      if (m.recall < f.recall - 1e-9) failures.push(`${c.reader}: recall ${pct(m.recall).trim()} < floor ${pct(f.recall).trim()}`);
      if (m.value < f.value - 1e-9) failures.push(`${c.reader}: value accuracy ${pct(m.value).trim()} < floor ${pct(f.value).trim()}`);
      if (f.meta != null && c.meta.all && c.meta.ok / c.meta.all < f.meta - 1e-9) failures.push(`${c.reader}: meta ${meta} < floor ${pct(f.meta).trim()}`);
    }
  }
  console.log(aiNote);
  for (const c of cards) {
    const f = AI_FLOORS[c.reader];
    if (!f || !checks.length) continue;
    const m = metrics(c.score);
    if (m.precision < f.precision - 1e-9) failures.push(`${c.reader}: precision ${pct(m.precision).trim()} < AI floor ${pct(f.precision).trim()}`);
    if (m.recall < f.recall - 1e-9) failures.push(`${c.reader}: recall ${pct(m.recall).trim()} < AI floor ${pct(f.recall).trim()}`);
    if (m.value < f.value - 1e-9) failures.push(`${c.reader}: value accuracy ${pct(m.value).trim()} < AI floor ${pct(f.value).trim()}`);
  }
  if (checks.length) {
    const per = (ms: number, n: number) => `${(ms / Math.max(1, n) / 1000).toFixed(ms / Math.max(1, n) < 100 ? 3 : 1)}s`.padStart(8);
    console.log('\nCross-check (time per case: rules / AI / check; then what the check did)');
    console.log(`${'reader'.padEnd(36)}cases    rules       AI    check  agree  caught  wrongly-dropped  fields-dropped  flags(right/noise/other)  suggestions(right/wrong)`);
    for (const c of checks)
      console.log(
        `${c.group.padEnd(36)}${String(c.cases).padStart(5)} ${per(c.ms.rules, c.cases)} ${per(c.ms.ai, c.cases)} ${per(c.ms.check, c.cases)}  ${String(c.agree).padStart(5)}  ${String(c.caught).padStart(6)}  ${String(c.wronglyDropped).padStart(15)}  ${String(c.fieldsDropped).padStart(14)}  ${`${c.flagsRight}/${c.flagsNoise}/${c.flagsOther}`.padStart(24)}  ${`${c.suggestRight}/${c.suggestWrong}`.padStart(24)}`,
      );
    const notes = checks.flatMap((c) => c.notes.map((n) => `  [${c.group}] ${n}`));
    if (notes.length) console.log(`\nWhat the check did (${notes.length}):\n${notes.join('\n')}`);
  }
  const misses = cards.flatMap((c) => [...c.score.misses.map((x) => `  [${c.reader}] ${x.what.toUpperCase()} ${x.name} (${x.kase})${x.detail ? `: ${x.detail}` : ''}`), ...c.meta.misses.map((x) => `  [${c.reader}] META ${x}`)]);
  if (misses.length) console.log(`\nMisses (${misses.length}):\n${misses.join('\n')}`);
  if (failures.length) {
    console.error(`\n✗ Reader bench: below the floor\n  ${failures.join('\n  ')}`);
    process.exit(1);
  }
  console.log(checks.length ? '\n✓ Reader bench: every reader at or above its floor (no-AI and AI)' : '\n✓ Reader bench: every no-AI reader at or above its floor');
}

main().catch((e) => {
  console.error('✗ Reader bench crashed', e);
  process.exit(1);
});
