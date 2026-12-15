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
 * Synthetic data only.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import { BOTTLE_CASES } from './reader-testset/bottles';
import { FHIR_CASES } from './reader-testset/fhir';
import { HEALTH_CASES } from './reader-testset/health';
import { LAB_CASES, type Layout } from './reader-testset/lab-reports';
import { localModel, type LocalModel } from './reader-testset/local-model';
import { SAID_CASES } from './reader-testset/said';
import { emptyScore, metrics, scoreCase, type Rec, type Score } from './reader-testset/score';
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
const { extractPrompt, mergeReports } = require('@/lib/lab-import') as typeof import('@/lib/lab-import');
type ReviewRow = import('@/lib/lab-import').ReviewRow;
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
};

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
  const ruleCards = [...cards];

  /* ---------- AI readers, on a model on this computer ---------- */
  const lm = await localModel();
  let aiNote = '';
  if ('skip' in lm) aiNote = `AI readers: skipped (${lm.skip})`;
  else {
    ai = lm;
    aiNote = `AI readers: ${lm.model} at ${lm.url}`;
    // Lab reports as text (tools/lab-photo.tsx sends the same prompt with the file's text).
    const LAB_SYSTEM = 'You copy lab results into JSON exactly as printed. You reply with JSON only.';
    for (const k of LAB_CASES) {
      const chunks = chunkText(k.text, 4000);
      const answers = [];
      for (let i = 0; i < chunks.length; i++) {
        const out = await lm.ask(LAB_SYSTEM, `${extractPrompt(i + 1, chunks.length)}\n\nThe report's text (columns may be run together):\n"""\n${chunks[i]}\n"""`).catch(() => '');
        const m = out.match(/\{[\s\S]*\}/);
        try {
          answers.push(m ? JSON.parse(m[0]) : null);
        } catch {
          answers.push(null);
        }
      }
      const merged = mergeReports(answers);
      scoreCase(card('lab-import (AI, lab report text)').score, k.id, labRecs(merged.rows, merged.meta.collected), k.want);
    }
    // Pill bottles: the label's text in place of the photo, same JSON shape as tools/cabinet.tsx.
    const BOTTLE_PROMPT = (text: string) => `Below is the text read off a pharmacy pill-bottle label.
Reply with ONLY a JSON object, no other text:
{"bottles":[{"drug": medicine name as printed, "strength": like "20 mg", "directions": the directions word for word,
 "rx_number": the Rx number, "pharmacy": pharmacy name, "prescriber": the doctor's name,
 "filled": fill date as YYYY-MM-DD, "expires": the "discard after" or expiration date as YYYY-MM-DD or MM/YYYY,
 "quantity": number of pills, "text": every word on that label, line by line}]}
Use null for anything you cannot read. Do not guess a name you cannot read.
Label text:
"""
${text}
"""`;
    for (const k of BOTTLE_CASES) {
      const out = await lm.ask('You read pharmacy labels into JSON. JSON only.', BOTTLE_PROMPT(k.text)).catch(() => '');
      const m = out.match(/\{[\s\S]*\}/);
      let j: unknown = null;
      try {
        j = m ? JSON.parse(m[0]) : null;
      } catch {
        j = null;
      }
      scoreCase(card('snap-parse (AI, pill bottle text)').score, k.id, bottleRecs(normalizeBottles(j)), k.want);
    }
    // Said and pasted text: the app's own extractFacts, with the local model as its AI.
    for (const k of SAID_CASES) {
      const r = await extractFacts(k.text).catch(() => ({ items: [] as Found[] }));
      scoreCase(card('extract (AI, said or pasted text)').score, k.id, foundRecs(r.items), k.want);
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
  const misses = cards.flatMap((c) => [...c.score.misses.map((x) => `  [${c.reader}] ${x.what.toUpperCase()} ${x.name} (${x.kase})${x.detail ? `: ${x.detail}` : ''}`), ...c.meta.misses.map((x) => `  [${c.reader}] META ${x}`)]);
  if (misses.length) console.log(`\nMisses (${misses.length}):\n${misses.join('\n')}`);
  if (failures.length) {
    console.error(`\n✗ Reader bench: below the floor\n  ${failures.join('\n  ')}`);
    process.exit(1);
  }
  console.log('\n✓ Reader bench: every no-AI reader at or above its floor');
}

main().catch((e) => {
  console.error('✗ Reader bench crashed', e);
  process.exit(1);
});
