/**
 * Checks for reading big documents on the phone (src/lib/doc-text.ts): page-by-page PDF reading,
 * mixed text/scanned PDFs, and cutting big text files into whole lines without breaking a character.
 * Run: bun scripts/doc-scale-selftest.ts   (about a second)
 *
 * All PDFs are SYNTHETIC, made by scripts/doc-scale/gen.ts: made-up names and values, never real data.
 * Timing floors are bun on a Mac with plenty of headroom (measured ~1 ms a page); they catch a
 * slow-down that would be 3-10x worse in Hermes on a phone, not small noise.
 */
import { DocTextError, pdfOpen, pdfPageNeedsOcr, pdfPageText, pdfText, splitUtf8Lines, utf8Boundary } from '../src/lib/doc-text';
import { makePdf, rng } from './doc-scale/gen';

declare const process: { exit(code: number): never };

let failed = 0;
let passed = 0;
function check(name: string, ok: unknown, detail?: unknown) {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}`, detail ?? '');
  }
}
const throwsCode = (f: () => unknown, code: string) => {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof DocTextError && e.code === code;
  }
};
const fnv = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
};
const pages = (bytes: Uint8Array) => {
  const doc = pdfOpen(bytes);
  return Array.from({ length: doc.pageCount }, (_, i) => pdfPageText(doc, i));
};

// ---------------------------------------------------------------- page by page = whole file (and = the old reader)
// Golden hashes: pdfText output of the reader before page-by-page reading (commit 75e0fbb) on the same files.
const GOLDEN: [string, Parameters<typeof makePdf>[0], number, string][] = [
  ['200-page lab report', { pages: 200 }, 556537, 'f1956081'],
  ['60-page notes, object streams + xref stream', { pages: 60, style: 'note', objStm: true }, 282799, '1b6c5c6'],
  ['30-page mixed (every 3rd page scanned)', { pages: 30, imageEvery: 3 }, 55520, '5bbb0da4'],
];
let big: Uint8Array | null = null;
for (const [name, opts, len, hash] of GOLDEN) {
  const bytes = makePdf(opts);
  if (opts.pages === 200) big = bytes;
  const whole = pdfText(bytes);
  const paged = pages(bytes);
  check(`${name}: page count`, paged.length === opts.pages, paged.length);
  check(`${name}: pages joined = pdfText`, paged.filter(Boolean).join('\n') === whole);
  check(`${name}: same as the old reader`, whole.length === len && fnv(whole) === hash, { len: whole.length, hash: fnv(whole) });
}

// ---------------------------------------------------------------- mixed and scanned
{
  const bytes = makePdf({ pages: 30, imageEvery: 3 });
  const doc = pdfOpen(bytes);
  const texts = Array.from({ length: doc.pageCount }, (_, i) => pdfPageText(doc, i));
  const empty = texts.map((t, i) => (t === '' ? i : -1)).filter((i) => i >= 0);
  const want = Array.from({ length: 10 }, (_, k) => 3 * k + 2);
  check('mixed: scanned pages come back empty', JSON.stringify(empty) === JSON.stringify(want), empty);
  check('mixed: those pages need OCR, the others do not', texts.every((t, i) => pdfPageNeedsOcr(t) === want.includes(i)));
  check('mixed: hasText', doc.hasText && !doc.encrypted);
  check('mixed: a text page reads', /Sample Lab Services/.test(texts[0]) && /Reference Interval/.test(texts[0]));
}
{
  const bytes = makePdf({ pages: 4, imageEvery: 1 });
  const doc = pdfOpen(bytes);
  check('scanned: 4 pages, no text layer', doc.pageCount === 4 && !doc.hasText);
  check('scanned: every page empty', [0, 1, 2, 3].every((i) => pdfPageText(doc, i) === ''));
  check('scanned: pdfText still says no-text', throwsCode(() => pdfText(bytes), 'no-text'));
}
check('a page number alone needs OCR', pdfPageNeedsOcr('Page 3 of 12') && !pdfPageNeedsOcr('Glucose 01 105 High 65-99 mg/dL'));

// ---------------------------------------------------------------- errors
{
  const ok = makePdf({ pages: 2 });
  const s = new TextDecoder('latin1').decode(ok).replace('trailer\n<< /Size', 'trailer\n<< /Encrypt 99 0 R /Size');
  const locked = Uint8Array.from(s, (c) => c.charCodeAt(0));
  const doc = pdfOpen(locked);
  check('encrypted: pdfOpen says so, does not throw', doc.encrypted && !doc.hasText);
  check('encrypted: pdfPageText throws encrypted', throwsCode(() => pdfPageText(doc, 0), 'encrypted'));
  check('encrypted: pdfText throws encrypted', throwsCode(() => pdfText(locked), 'encrypted'));
  check('not a PDF: unreadable', throwsCode(() => pdfOpen(new TextEncoder().encode('hello, not a pdf')), 'unreadable'));
  const d2 = pdfOpen(ok);
  let range = false;
  try {
    pdfPageText(d2, 2);
  } catch (e) {
    range = e instanceof RangeError;
  }
  check('page index out of range: RangeError', range);
}

// ---------------------------------------------------------------- speed floors
if (big) {
  const t0 = performance.now();
  const doc = pdfOpen(big);
  const tOpen = performance.now() - t0;
  const per: number[] = [];
  for (let i = 0; i < doc.pageCount; i++) {
    const a = performance.now();
    pdfPageText(doc, i);
    per.push(performance.now() - a);
  }
  per.sort((a, b) => a - b);
  const median = per[per.length >> 1];
  const max = per[per.length - 1];
  check('200 pages: pdfOpen under 150 ms', tOpen < 150, tOpen.toFixed(1));
  check('per page: median under 5 ms', median < 5, median.toFixed(2));
  check('per page: slowest under 40 ms', max < 40, max.toFixed(2));
}
{
  // One very dense page (48,000 text runs, ~1.9 MB of text): layout must stay linear in its length.
  // Measured: ~240 ms now; the earlier reader took ~1,150 ms (it rescanned the page text on each space).
  let content = 'BT /F1 9 Tf\n';
  for (let i = 0; i < 48000; i++) content += `1 0 0 1 40 ${700 - (i % 60) * 10} Tm (Run ${i} glucose 105 mg/dL range 65-99) Tj\n`;
  content += 'ET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  const src = '%PDF-1.4\n' + objs.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('') + 'trailer\n<< /Root 1 0 R >>\n%%EOF\n';
  const bytes = Uint8Array.from(src, (c) => c.charCodeAt(0));
  const t0 = performance.now();
  const doc = pdfOpen(bytes);
  const t = pdfPageText(doc, 0);
  const ms = performance.now() - t0;
  check('dense page: all runs read', t.includes('Run 0 glucose') && t.includes('Run 47999 glucose'));
  check('dense page: under 600 ms', ms < 600, ms.toFixed(1));
}

// ---------------------------------------------------------------- big text files: whole lines, whole characters
{
  const r = rng(7);
  const bits = ['Glucose 105 mg/dL', 'WBC 6.1 x10³/µL', 'café ≥ 7.0', '中文注释', 'emoji 🩸💊', 'tab\there', 'plain line', ''];
  let text = '';
  for (let i = 0; i < 4000; i++) text += bits[Math.floor(r() * bits.length)] + (r() < 0.1 ? '\r\n' : '\n');
  text += 'last line without an end 🩺';
  const all = new TextEncoder().encode('﻿' + text);
  // Feed it in odd-sized pieces (1 to 37 bytes) so cuts land inside every kind of character.
  const out: string[] = [];
  let carry: Uint8Array | undefined;
  let at = 0;
  let wholeLines = true;
  while (at <= all.length) {
    const n = Math.min(all.length - at, 1 + Math.floor(r() * 37));
    const piece = all.subarray(at, at + n);
    at += n;
    const res = splitUtf8Lines(piece, carry, n === 0);
    carry = res.carry;
    if (res.text && n !== 0 && !res.text.endsWith('\n')) wholeLines = false;
    out.push(res.text);
    if (n === 0) break;
  }
  const joined = out.join('');
  check('utf-8: pieces join back to the file (BOM dropped)', joined === text, { got: joined.length, want: text.length });
  check('utf-8: no broken characters', !joined.includes('�'));
  check('utf-8: every piece but the last ends at a line end', wholeLines);

  // No line ends at all: cut at a character boundary once the carry passes maxCarry.
  const noNl = new TextEncoder().encode('µ³中🩸'.repeat(500));
  let c2: Uint8Array | undefined;
  let s2 = '';
  for (let i = 0; i < noNl.length; i += 100) {
    const res = splitUtf8Lines(noNl.subarray(i, i + 100), c2, false, 256);
    c2 = res.carry;
    s2 += res.text;
    if (c2.length > 256 + 100) break;
  }
  s2 += splitUtf8Lines(new Uint8Array(0), c2, true).text;
  check('utf-8: one endless line is cut between characters', s2 === 'µ³中🩸'.repeat(500) && !s2.includes('�'));

  const emoji = new TextEncoder().encode('a🩸'); // 1 + 4 bytes
  check('utf8Boundary: inside a 4-byte character steps back', [2, 3, 4].every((e) => utf8Boundary(emoji, e) === 1));
  check('utf8Boundary: at character ends stays', utf8Boundary(emoji, 1) === 1 && utf8Boundary(emoji, 5) === 5 && utf8Boundary(emoji, 0) === 0);
}

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
