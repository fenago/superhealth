/**
 * Lab report PHOTOS and PDFs, measured: synthetic pages (training/lab-reports: Quest-style, Labcorp-style and a
 * direct-to-consumer seller in Quest format, "SYNTHETIC - NOT A REAL PERSON" on each) photographed with camera
 * faults (scan, mild, moderate, hard: tilt, crumple, shadow, low light, blur, JPEG), read by Apple Vision with the
 * app's own settings (ocr.swift = LabOcrModule), then the app's no-AI path: ocrText → readLabRules.
 * Scored per layout and per camera level against what the page printed. Floors stop it getting worse.
 * Run: bun scripts/lab-photo-bench-selftest.ts [--misses]
 */
import { ocrText, type OcrBox } from '@/lib/ocr-layout';
import { emptyScore, metrics, scoreCase, type Rec, type Score, type Want } from './reader-testset/score';

declare const process: { argv: string[]; exit(code: number): never };
declare const require: (id: string) => unknown;
declare const __dirname: string;
const { gunzipSync } = require('node:zlib') as { gunzipSync: (b: Uint8Array) => { toString(): string } };
const { readFileSync } = require('node:fs') as { readFileSync: (p: string) => Uint8Array };
type BunMock = { mock: { module: (id: string, f: () => unknown) => void } };
const { mock } = require('bun:test') as BunMock;
mock.module('@/lib/store', () => ({ default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} } }));
mock.module('@/lib/ai', () => ({ aiState: () => ({}), aiReady: () => false, usingCloud: () => false, parseJSON: () => null, runAI: async () => '' }));
const { readLabRules } = require('@/lib/reader/labs') as typeof import('@/lib/reader/labs');
type Row = { name: string; value: string; unit: string; range: string; flag: string; alt: string[] };
type Case = { id: string; layout: string; level: string; collected: string; boxes: [string, number, number, number, number][][]; rows: Row[] };
const T = JSON.parse(gunzipSync(readFileSync(`${__dirname}/lab-photo-testset/cases.json.gz`)).toString()) as { cases: Case[] };

const by = new Map<string, Score>();
const get = (k: string) => (by.has(k) ? by.get(k)! : (by.set(k, emptyScore()), by.get(k)!));
let exactLayouts = 0;
let dated = 0;
const t0 = performance.now();
for (const c of T.cases) {
  const pages: OcrBox[][] = c.boxes.map((p) => p.map(([text, x, y, w, h]) => ({ text, x, y, w, h })));
  const read = readLabRules(ocrText(pages));
  if (read.exact) exactLayouts++;
  if (read.rows.some((r) => read.dates[r.id] === c.collected)) dated++;
  const got: Rec[] = read.rows.map((r) => ({ kind: 'lab', name: r.name, fields: { value: r.value, unit: r.unit, range: r.range, flag: r.flag } }));
  // Value and flag are what matter most; unit and range are scored too.
  const want: Want[] = c.rows.map((r) => ({ kind: 'lab', name: r.name, aliases: r.alt, fields: { value: r.value, unit: r.unit, range: r.range, flag: r.flag } }));
  for (const k of ['all', `layout:${c.layout}`, `level:${c.level}`]) scoreCase(get(k), c.id, got, want);
}
const ms = (performance.now() - t0) / T.cases.length;
const pct = (x: number) => Math.round(100 * x);
const line = (k: string) => {
  const s = by.get(k)!;
  const m = metrics(s);
  return `${k.padEnd(16)} ${String(s.cases).padStart(4)} cases  recall ${pct(m.recall)}%  precision ${pct(m.precision)}%  all-fields-right ${pct(m.value)}%`;
};
console.log([...by.keys()].sort().map(line).join('\n'));
console.log(`exact layout found on ${pct(exactLayouts / T.cases.length)}% of pages; collection date right on ${pct(dated / T.cases.length)}%; ${ms.toFixed(1)} ms a page`);
if (process.argv.includes('--misses')) {
  const lv = process.argv[process.argv.indexOf('--misses') + 1];
  const miss = by.get(lv && !lv.startsWith('-') ? lv : 'all')!.misses;
  const counts = new Map<string, number>();
  for (const m of miss) counts.set(`${m.what} ${m.name}${m.detail ? ` (${m.detail.replace(/\d+(\.\d+)?/g, '#')})` : ''}`, (counts.get(`${m.what} ${m.name}${m.detail ? ` (${m.detail.replace(/\d+(\.\d+)?/g, '#')})` : ''}`) ?? 0) + 1);
  console.log([...counts].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([k, n]) => `${n}  ${k}`).join('\n'));
}

// Floors (set from the first measured run after the reader fixes; raise as the readers improve).
const FLOOR: Record<string, { recall: number; precision: number; value: number }> = {
  // Measured 2026-12-15 after the reader fixes: all 68/94/90, scan 98/99/98, pdf 90/99/99, mild 95/98/96,
  // moderate 53/87/73, hard 16/61/31. Floors sit a few points under so OCR noise can't flip them.
  all: { recall: 0.65, precision: 0.92, value: 0.87 },
  'level:scan': { recall: 0.95, precision: 0.97, value: 0.95 },
  'level:pdf': { recall: 0.87, precision: 0.96, value: 0.95 },
  'level:mild': { recall: 0.92, precision: 0.95, value: 0.93 },
  'level:moderate': { recall: 0.5, precision: 0.83, value: 0.68 },
  'level:hard': { recall: 0.12, precision: 0.5, value: 0.25 },
  'layout:quest': { recall: 0.64, precision: 0.92, value: 0.9 },
  'layout:labcorp': { recall: 0.66, precision: 0.88, value: 0.78 },
  'layout:seller': { recall: 0.66, precision: 0.93, value: 0.9 },
};
let fails = 0;
for (const [k, f] of Object.entries(FLOOR)) {
  const m = metrics(by.get(k)!);
  for (const x of ['recall', 'precision', 'value'] as const)
    if (m[x] + 1e-9 < f[x]) {
      fails++;
      console.error(`✗ ${k} ${x} ${pct(m[x])}% under floor ${pct(f[x])}%`);
    }
}
console.log(`lab-photo-bench: ${Object.keys(FLOOR).length * 3 - fails} passed, ${fails} failed`);
if (fails) process.exit(1);
