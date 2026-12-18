/**
 * Measure on-phone document reading at scale, with SYNTHETIC files only (scripts/doc-scale/gen.ts).
 *
 *   bun scripts/doc-scale/measure.ts            # make the files if missing, measure each in its own process, print a table
 *   bun scripts/doc-scale/measure.ts gen        # only make the files
 *   bun scripts/doc-scale/measure.ts one <file> # measure one file (JSON)
 *
 * Files go to $DOC_SCALE_DIR (default: <tmp>/doc-scale). They are big: never commit them.
 * Numbers are bun (JavaScriptCore JIT) on a Mac. Hermes on a phone has no JIT: expect 3-10x slower.
 */
import { pdfOpen, pdfPageNeedsOcr, pdfPageText, splitUtf8Lines } from '../../src/lib/doc-text';
import { makePdf, writeBigText, type PdfOptions } from './gen';

/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('node:fs') as {
  closeSync(fd: number): void;
  existsSync(p: string): boolean;
  mkdirSync(p: string, o: { recursive: boolean }): void;
  openSync(p: string, flags: string): number;
  readFileSync(p: string): Uint8Array;
  readSync(fd: number, b: Uint8Array, off: number, len: number, pos: null): number;
  statSync(p: string): { size: number };
  writeFileSync(p: string, b: Uint8Array): void;
};
const { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } = fs;
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as { join(...p: string[]): string };
declare const process: { argv: string[]; env: Record<string, string | undefined>; memoryUsage(): { rss: number; heapUsed: number } };
declare const Bun: { spawnSync(cmd: string[], o: { stderr: 'inherit' }): { stdout: { toString(): string } }; gc(full: boolean): void };
const SELF = (import.meta as unknown as { path: string }).path;

const DIR = process.env.DOC_SCALE_DIR ?? join(tmpdir(), 'doc-scale');

const PDFS: Record<string, PdfOptions> = {
  'lab-10.pdf': { pages: 10 },
  'lab-100.pdf': { pages: 100 },
  'lab-500.pdf': { pages: 500 },
  'lab-1000.pdf': { pages: 1000 },
  'note-500-objstm.pdf': { pages: 500, style: 'note', objStm: true },
  'scan-20.pdf': { pages: 20, imageEvery: 1 },
  'scan-200.pdf': { pages: 200, imageEvery: 1 },
  'mixed-100.pdf': { pages: 100, imageEvery: 3 },
  'scan-noisy-100.pdf': { pages: 100, imageEvery: 1, scanNoise: true },
};
const TXTS: Record<string, number> = { 'notes-20mb.txt': 20 << 20, 'notes-100mb.txt': 100 << 20 };

const gc = () => Bun.gc(true);
const mb = (n: number) => Math.round((n / 1048576) * 10) / 10;

function gen() {
  mkdirSync(DIR, { recursive: true });
  for (const [name, o] of Object.entries(PDFS)) {
    const p = join(DIR, name);
    if (!existsSync(p)) writeFileSync(p, makePdf(o));
  }
  for (const [name, size] of Object.entries(TXTS)) {
    const p = join(DIR, name);
    if (!existsSync(p)) writeBigText(p, size);
  }
}

function one(path: string) {
  gc();
  const base = process.memoryUsage();
  let peakRss = base.rss;
  let peakHeap = base.heapUsed;
  const sample = () => {
    const m = process.memoryUsage();
    peakRss = Math.max(peakRss, m.rss);
    peakHeap = Math.max(peakHeap, m.heapUsed);
  };
  const size = statSync(path).size;
  const t0 = performance.now();
  if (path.endsWith('.txt')) {
    // Like FileHandle.readBytes(1 MB) in a loop on the phone.
    const fd = openSync(path, 'r');
    const buf = new Uint8Array(1 << 20);
    let carry: Uint8Array | undefined;
    let chars = 0;
    let lines = 0;
    let pieces = 0;
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      const r = splitUtf8Lines(buf.subarray(0, n), carry, n === 0);
      carry = r.carry;
      chars += r.text.length;
      for (let i = r.text.indexOf('\n'); i >= 0; i = r.text.indexOf('\n', i + 1)) lines++;
      pieces++;
      if (pieces % 8 === 0) sample();
      if (!n) break;
    }
    closeSync(fd);
    sample();
    const ms = performance.now() - t0;
    return { file: path, kind: 'txt', sizeMB: mb(size), totalMs: Math.round(ms), mbPerSec: Math.round(mb(size) / (ms / 1000)), chars, lines, peakRssMB: mb(peakRss - base.rss), peakHeapMB: mb(peakHeap - base.heapUsed) };
  }
  const bytes = readFileSync(path); // a Buffer is a Uint8Array: no copy
  const tRead = performance.now();
  sample();
  const doc = pdfOpen(bytes);
  const tOpen = performance.now();
  sample();
  const per: number[] = [];
  let chars = 0;
  let empty = 0;
  for (let i = 0; i < doc.pageCount; i++) {
    const a = performance.now();
    const t = pdfPageText(doc, i);
    per.push(performance.now() - a);
    chars += t.length;
    if (pdfPageNeedsOcr(t)) empty++;
    if (i % 10 === 0) sample();
  }
  sample();
  const tEnd = performance.now();
  gc();
  const retainedHeapMB = mb(process.memoryUsage().heapUsed - base.heapUsed); // with the doc still open
  if (doc.pageCount < 0) console.log(doc); // keep doc alive through the gc above
  const sorted = [...per].sort((x, y) => x - y);
  const q = (f: number) => Math.round((sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))] ?? 0) * 100) / 100;
  return {
    file: path,
    kind: 'pdf',
    sizeMB: mb(size),
    pages: doc.pageCount,
    hasText: doc.hasText,
    readMs: Math.round(tRead - t0),
    openMs: Math.round(tOpen - tRead),
    pageMsMedian: q(0.5),
    pageMsP95: q(0.95),
    pageMsMax: q(1),
    pagesMs: Math.round(tEnd - tOpen),
    totalMs: Math.round(tEnd - t0),
    chars,
    needOcr: empty,
    peakRssMB: mb(peakRss - base.rss),
    peakHeapMB: mb(peakHeap - base.heapUsed),
    retainedHeapMB,
  };
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'gen') gen();
else if (cmd === 'one') console.log(JSON.stringify(one(arg)));
else {
  gen();
  const rows: Record<string, unknown>[] = [];
  for (const name of [...Object.keys(PDFS), ...Object.keys(TXTS)]) {
    const r = Bun.spawnSync(['bun', SELF, 'one', join(DIR, name)], { stderr: 'inherit' });
    const row = JSON.parse(r.stdout.toString()) as Record<string, unknown>;
    row.file = name;
    rows.push(row);
  }
  console.table(rows);
}
