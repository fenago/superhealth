/**
 * SYNTHETIC test documents for measuring on-phone reading at scale (doc-text.ts, ocr.ts).
 * Everything here is made up: no real people, no real results. Never put real health data here.
 *
 * - textPdf: a lab-report-like or note-like PDF with compressed content streams and a two-byte CID
 *   font that only reads through its ToUnicode map (like Chrome/Skia, Word and lab portal exports),
 *   plus a plain Helvetica header font. Optionally packs page and font dicts in an object stream
 *   with an xref stream (PDF 1.5, like newer exports).
 * - Image pages (scanned): a page of text drawn into a grayscale picture with a 5x7 dot font, so
 *   the page has no text layer at all. `imageEvery` makes a mixed PDF.
 * - writeBigText: a large .txt of lab and note lines with multi-byte characters (µ, ³, é, ≥, 中).
 */
import { zlibSync } from 'fflate';

/* eslint-disable @typescript-eslint/no-require-imports */
const { closeSync, openSync, writeSync } = require('node:fs') as {
  openSync(p: string, flags: string): number;
  writeSync(fd: number, b: Uint8Array): number;
  closeSync(fd: number): void;
};

/* ------------------------------ deterministic random ------------------------------ */

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TESTS: [string, string, number, number, string][] = [
  ['Glucose', 'mg/dL', 65, 99, 'MG'],
  ['Hemoglobin A1c', '%', 4.8, 5.6, 'MG'],
  ['BUN', 'mg/dL', 6, 24, 'MG'],
  ['Creatinine', 'mg/dL', 0.57, 1.0, 'MG'],
  ['eGFR', 'mL/min/1.73', 59, 120, 'MG'],
  ['Sodium', 'mmol/L', 134, 144, 'MG'],
  ['Potassium', 'mmol/L', 3.5, 5.2, 'MG'],
  ['Calcium', 'mg/dL', 8.7, 10.2, 'MG'],
  ['Cholesterol, Total', 'mg/dL', 100, 199, 'MG'],
  ['Triglycerides', 'mg/dL', 0, 149, 'MG'],
  ['HDL Cholesterol', 'mg/dL', 39, 90, 'MG'],
  ['LDL Chol Calc (NIH)', 'mg/dL', 0, 99, 'MG'],
  ['WBC', 'x10³/µL', 3.4, 10.8, 'BN'],
  ['RBC', 'x10E6/uL', 3.77, 5.28, 'BN'],
  ['Hemoglobin', 'g/dL', 11.1, 15.9, 'BN'],
  ['Hematocrit', '%', 34, 46.6, 'BN'],
  ['Platelets', 'x10E3/uL', 150, 450, 'BN'],
  ['TSH', 'µIU/mL', 0.45, 4.5, 'MG'],
  ['Vitamin D, 25-Hydroxy', 'ng/mL', 30, 100, 'MG'],
  ['Ferritin', 'ng/mL', 15, 150, 'MG'],
  ['ALT (SGPT)', 'IU/L', 0, 32, 'MG'],
  ['AST (SGOT)', 'IU/L', 0, 40, 'MG'],
  ['Alkaline Phosphatase', 'IU/L', 44, 121, 'MG'],
  ['Albumin', 'g/dL', 3.8, 4.9, 'MG'],
];

const NOTE_WORDS =
  'patient reports feeling better since last visit sleep is improved appetite normal no fever no chest pain mild fatigue in the afternoon walking twenty minutes most days blood pressure checked at home readings mostly in range continue current plan recheck labs in three months diet reviewed fewer sugary drinks more vegetables follow up with primary care discussed medicine costs generic option available at lower price café visit noted'.split(
    ' ',
  );

const fmt = (v: number) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));

export type Line = { y: number; cells: { x: number; text: string; font: 'H' | 'C'; size: number }[] };

/** One page of made-up content, as positioned lines (top = 760, letter page 612 x 792). */
export function pageLines(style: 'lab' | 'note', pageIndex: number, pageCount: number, seed = 1): Line[] {
  const r = rng(seed * 7919 + pageIndex);
  const lines: Line[] = [];
  let y = 760;
  const head = (text: string, x = 40, size = 9) => lines.push({ y: (y -= 14), cells: [{ x, text, font: 'H', size }] });
  head(`Sample Lab Services          Sample Person ${String(1 + (pageIndex % 997)).padStart(4, '0')}          DOB: 01/01/1970`);
  head(`Specimen ID: ${String(100000 + pageIndex * 37).padStart(9, '0')}   Collected: 03/${String(1 + (pageIndex % 28)).padStart(2, '0')}/2026   Page ${pageIndex + 1} of ${pageCount}`);
  y -= 8;
  if (style === 'lab') {
    lines.push({
      y: (y -= 14),
      cells: ['Test', 'Current Result and Flag', 'Previous Result and Date', 'Units', 'Reference Interval'].map((t, i) => ({ x: [40, 200, 320, 450, 510][i], text: t, font: 'C', size: 8 })),
    });
    while (y > 90) {
      const [name, unit, lo, hi, lab] = TESTS[Math.floor(r() * TESTS.length)];
      const span = hi - lo || 1;
      const v = lo + (r() * 1.4 - 0.2) * span;
      const flag = v > hi ? 'High' : v < lo ? 'Low' : '';
      const prev = lo + r() * span;
      lines.push({
        y: (y -= 13),
        cells: [
          { x: 40, text: `${name}   ${lab === 'MG' ? '01' : '02'}`, font: 'C', size: 9 },
          { x: 200, text: `${fmt(Math.max(0, v))} ${flag}`.trim(), font: 'C', size: 9 },
          { x: 320, text: `${fmt(prev)} 01/1${pageIndex % 10}/2025`, font: 'C', size: 9 },
          { x: 450, text: unit, font: 'C', size: 9 },
          { x: 510, text: lo === 0 ? `0-${fmt(hi)}` : `${fmt(lo)}-${fmt(hi)}`, font: 'C', size: 9 },
        ],
      });
      if (r() < 0.08) lines.push({ y: (y -= 12), cells: [{ x: 60, text: 'Please note: reference interval changed as of 01/01/2026. ≥ 7.0 suggests diabetes.', font: 'C', size: 8 }] });
    }
  } else {
    lines.push({ y: (y -= 16), cells: [{ x: 40, text: `Visit note ${pageIndex + 1}`, font: 'C', size: 12 }] });
    while (y > 80) {
      const n = 12 + Math.floor(r() * 6);
      const words: string[] = [];
      for (let k = 0; k < n; k++) words.push(NOTE_WORDS[Math.floor(r() * NOTE_WORDS.length)]);
      lines.push({ y: (y -= 13), cells: [{ x: 40, text: words.join(' ').replace(/^./, (c) => c.toUpperCase()) + '.', font: 'C', size: 10 }] });
    }
  }
  return lines;
}

/* ----------------------------------- the CID font ----------------------------------- */

// Glyph ids are positions in this list + 3 (like a font subset): without ToUnicode they read as junk.
const EXTRA = 'µ³éñ≥≤–°中';
const CHARSET: string[] = [];
for (let c = 32; c < 127; c++) CHARSET.push(String.fromCharCode(c));
for (const ch of EXTRA) CHARSET.push(ch);
const GID = new Map(CHARSET.map((c, i) => [c, i + 3]));
const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

function toUnicodeCMap(): string {
  const utf16hex = (s: string) => [...s].map((c) => hex4(c.charCodeAt(0))).join('');
  const chars = CHARSET.slice(95).map((c) => `<${hex4(GID.get(c)!)}> <${utf16hex(c)}>`);
  return [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
    '1 beginbfrange',
    `<${hex4(3)}> <${hex4(3 + 94)}> <0020>`,
    'endbfrange',
    `${chars.length} beginbfchar`,
    ...chars,
    'endbfchar',
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  ].join('\n');
}

/** A string in the CID font: a TJ array with small kerning moves inside words and a gap between words. */
function cidShow(text: string, r: () => number): string {
  const parts: string[] = [];
  let run = '';
  for (const ch of text) {
    if (ch === ' ' && r() < 0.3) {
      // A word gap drawn as a move, not a space glyph (common in exported PDFs).
      parts.push(`<${run}>`, '-278');
      run = '';
      continue;
    }
    run += hex4(GID.get(ch) ?? GID.get('?')!);
    if (r() < 0.05) {
      parts.push(`<${run}>`, String(-Math.floor(r() * 30)));
      run = '';
    }
  }
  if (run) parts.push(`<${run}>`);
  return `[${parts.join(' ')}] TJ`;
}

const pdfLit = (s: string) => '(' + s.replace(/[\\()]/g, (c) => '\\' + c).replace(/[^\x20-\x7e]/g, '?') + ')';

function textContent(lines: Line[], seed: number): string {
  const r = rng(seed);
  const out: string[] = [];
  let i = 0;
  for (const line of lines) {
    // Chrome-like (one BT per run, absolute Tm) for most lines; Word-like (Td moves) for some.
    if (i++ % 5 === 4) {
      out.push('BT', `/F2 ${line.cells[0].size} Tf`, `${line.cells[0].x} ${line.y} Td`);
      let lastX = line.cells[0].x;
      for (const c of line.cells) {
        if (c.x !== lastX) out.push(`${c.x - lastX} 0 Td`);
        lastX = c.x;
        out.push(c.font === 'H' ? `/F1 ${c.size} Tf ${pdfLit(c.text)} Tj` : `/F2 ${c.size} Tf ${cidShow(c.text, r)}`);
      }
      out.push('ET');
    } else
      for (const c of line.cells)
        out.push('BT', `/${c.font === 'H' ? 'F1' : 'F2'} ${c.size} Tf`, `1 0 0 1 ${c.x} ${line.y} Tm`, c.font === 'H' ? `${pdfLit(c.text)} Tj` : cidShow(c.text, r), 'ET');
  }
  return out.join('\n');
}

/* ------------------------------------ dot-font image ------------------------------------ */

// 5x7 capitals, digits and a few marks; each glyph is 7 rows of 5 bits (top row first).
const DOTS: Record<string, number[]> = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 17, 25, 21, 19, 17, 17], O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
  '0': [14, 17, 19, 21, 25, 17, 14], '1': [4, 12, 4, 4, 4, 4, 14], '2': [14, 17, 1, 2, 4, 8, 31], '3': [31, 2, 4, 2, 1, 17, 14],
  '4': [2, 6, 10, 18, 31, 2, 2], '5': [31, 16, 30, 1, 1, 17, 14], '6': [6, 8, 16, 30, 17, 17, 14], '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14], '9': [14, 17, 17, 15, 1, 2, 12],
  '.': [0, 0, 0, 0, 0, 12, 12], ',': [0, 0, 0, 0, 12, 4, 8], ':': [0, 12, 12, 0, 12, 12, 0], '/': [1, 1, 2, 4, 8, 16, 16],
  '-': [0, 0, 0, 31, 0, 0, 0], '%': [24, 25, 2, 4, 8, 19, 3], '(': [2, 4, 8, 8, 8, 4, 2], ')': [8, 4, 2, 2, 2, 4, 8],
};

/** A letter page drawn at 150 dpi (1275 x 1650), 8-bit gray, white paper, black dot-font text. */
export function renderPage(lines: Line[], noiseSeed = 0): { w: number; h: number; gray: Uint8Array } {
  const w = 1275;
  const h = 1650;
  const px = 150 / 72;
  const gray = new Uint8Array(w * h).fill(255);
  for (const line of lines)
    for (const c of line.cells) {
      const dot = Math.max(1, Math.round((c.size / 9) * 3)); // ~9 pt letters = 3 px dots: 21 px tall
      let x0 = Math.round(c.x * px);
      const y0 = Math.round((792 - line.y) * px) - 7 * dot;
      for (const ch of c.text.toUpperCase()) {
        const g = DOTS[ch];
        if (g)
          for (let ry = 0; ry < 7; ry++)
            for (let rx = 0; rx < 5; rx++)
              if (g[ry] & (16 >> rx))
                for (let dy = 0; dy < dot; dy++) {
                  const yy = y0 + ry * dot + dy;
                  if (yy < 0 || yy >= h) continue;
                  const row = yy * w;
                  for (let dx = 0; dx < dot; dx++) {
                    const xx = x0 + rx * dot + dx;
                    if (xx >= 0 && xx < w) gray[row + xx] = 0;
                  }
                }
        x0 += 6 * dot;
      }
    }
  if (noiseSeed) {
    // Paper grain and toner speckle: light gray noise everywhere, a few dark dots.
    const r = rng(noiseSeed);
    for (let i = 0; i < gray.length; i++) {
      const v = r();
      if (gray[i] === 255) gray[i] = v < 0.002 ? 40 : 235 + Math.floor(v * 20);
      else gray[i] = Math.floor(v * 60);
    }
  }
  return { w, h, gray };
}

/* ------------------------------------- PDF writer ------------------------------------- */

const enc = new TextEncoder();
const latin1Bytes = (s: string) => {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255;
  return b;
};

type PdfObj = { dict: string; stream?: Uint8Array; inObjStm?: boolean };

export type PdfOptions = {
  pages: number;
  style?: 'lab' | 'note';
  /** Every Nth page (1-based: pages N, 2N, ...) is a scanned picture instead of text. 1 = all pictures. */
  imageEvery?: number;
  /** Pack page, font and pages-tree dicts into object streams with an xref stream (PDF 1.5). */
  objStm?: boolean;
  /** Scanner speckle on picture pages, so they compress like real scans (a few hundred KB a page). */
  scanNoise?: boolean;
  seed?: number;
};

export function makePdf(o: PdfOptions): Uint8Array {
  const style = o.style ?? 'lab';
  const seed = o.seed ?? 1;
  const objs: PdfObj[] = []; // object number = index + 1
  const add = (x: PdfObj) => (objs.push(x), objs.length);
  const ref = (n: number) => `${n} 0 R`;

  const catalog = add({ dict: '' });
  const root = add({ dict: '', inObjStm: true });
  const cmap = zlibSync(enc.encode(toUnicodeCMap()));
  const tu = add({ dict: `<< /Length ${cmap.length} /Filter /FlateDecode >>`, stream: cmap });
  const desc = add({ dict: '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /AAAAAA+SampleSans /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 /CIDToGIDMap /Identity >>', inObjStm: true });
  const f2 = add({ dict: `<< /Type /Font /Subtype /Type0 /BaseFont /AAAAAA+SampleSans /Encoding /Identity-H /DescendantFonts [${ref(desc)}] /ToUnicode ${ref(tu)} >>`, inObjStm: true });
  const f1 = add({ dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', inObjStm: true });
  const res = add({ dict: `<< /Font << /F1 ${ref(f1)} /F2 ${ref(f2)} >> /ProcSet [/PDF /Text /ImageB] >>`, inObjStm: true });

  // Pages tree: 50 pages per middle node, like big exports.
  const leaves: number[] = [];
  const mids: { num: number; kids: number[] }[] = [];
  for (let p = 0; p < o.pages; p++) {
    if (p % 50 === 0) mids.push({ num: add({ dict: '', inObjStm: true }), kids: [] });
    const mid = mids[mids.length - 1];
    const lines = pageLines(style, p, o.pages, seed);
    const scanned = o.imageEvery ? (p + 1) % o.imageEvery === 0 : false;
    let content: string;
    let resources = ref(res);
    if (scanned) {
      const img = renderPage(lines, o.scanNoise ? seed * 104729 + p : 0);
      const data = zlibSync(img.gray, { level: 6 });
      const im = add({ dict: `<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${data.length} /Filter /FlateDecode >>`, stream: data });
      resources = `<< /XObject << /Im1 ${ref(im)} >> /ProcSet [/PDF /ImageB] >>`;
      content = 'q 612 0 0 792 0 0 cm /Im1 Do Q';
    } else content = textContent(lines, seed * 31 + p);
    const z = zlibSync(enc.encode(content));
    const c = add({ dict: `<< /Length ${z.length} /Filter /FlateDecode >>`, stream: z });
    const page = add({ dict: `<< /Type /Page /Parent ${ref(mid.num)} /MediaBox [0 0 612 792] /Resources ${resources} /Contents ${ref(c)} >>`, inObjStm: true });
    mid.kids.push(page);
    leaves.push(page);
  }
  for (const m of mids) objs[m.num - 1].dict = `<< /Type /Pages /Parent ${ref(root)} /Kids [${m.kids.map(ref).join(' ')}] /Count ${m.kids.length} >>`;
  objs[root - 1].dict = `<< /Type /Pages /Kids [${mids.map((m) => ref(m.num)).join(' ')}] /Count ${o.pages} >>`;
  objs[catalog - 1].dict = `<< /Type /Catalog /Pages ${ref(root)} >>`;
  const info = add({ dict: '<< /Producer (Super Health synthetic test generator) /Title (Synthetic sample) >>' });

  const chunks: Uint8Array[] = [];
  let size = 0;
  const put = (b: Uint8Array | string) => {
    const u = typeof b === 'string' ? latin1Bytes(b) : b;
    chunks.push(u);
    size += u.length;
  };
  put('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n');

  if (!o.objStm) {
    const offs: number[] = [];
    objs.forEach((x, i) => {
      offs[i] = size;
      put(`${i + 1} 0 obj\n${x.dict}\n`);
      if (x.stream) {
        put('stream\n');
        put(x.stream);
        put('\nendstream\n');
      }
      put('endobj\n');
    });
    const xref = size;
    put(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`);
    put(offs.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join(''));
    put(`trailer\n<< /Size ${objs.length + 1} /Root ${ref(catalog)} /Info ${ref(info)} >>\nstartxref\n${xref}\n%%EOF\n`);
  } else {
    // Dict-only objects go into object streams of up to 100; streams stay top-level.
    const packed = objs.map((x, i) => ({ ...x, num: i + 1 })).filter((x) => x.inObjStm && !x.stream);
    const entries: { type: number; a: number; b: number }[] = [{ type: 0, a: 0, b: 65535 }];
    const total = objs.length + Math.ceil(packed.length / 100) + 1;
    let nextNum = objs.length + 1;
    objs.forEach((x, i) => {
      if (x.inObjStm && !x.stream) return;
      entries[i + 1] = { type: 1, a: size, b: 0 };
      put(`${i + 1} 0 obj\n${x.dict}\n`);
      if (x.stream) {
        put('stream\n');
        put(x.stream);
        put('\nendstream\n');
      }
      put('endobj\n');
    });
    for (let k = 0; k < packed.length; k += 100) {
      const group = packed.slice(k, k + 100);
      const num = nextNum++;
      let head = '';
      let body = '';
      group.forEach((x, j) => {
        head += `${x.num} ${body.length} `;
        body += x.dict + '\n';
        entries[x.num] = { type: 2, a: num, b: j };
      });
      const data = zlibSync(latin1Bytes(head + body));
      entries[num] = { type: 1, a: size, b: 0 };
      put(`${num} 0 obj\n<< /Type /ObjStm /N ${group.length} /First ${head.length} /Length ${data.length} /Filter /FlateDecode >>\nstream\n`);
      put(data);
      put('\nendstream\nendobj\n');
    }
    const xnum = nextNum++;
    entries[xnum] = { type: 1, a: size, b: 0 };
    const rows = new Uint8Array(total * 7);
    for (let n = 0; n < total; n++) {
      const e = entries[n] ?? { type: 0, a: 0, b: 0 };
      rows[n * 7] = e.type;
      rows[n * 7 + 1] = (e.a >>> 24) & 255;
      rows[n * 7 + 2] = (e.a >>> 16) & 255;
      rows[n * 7 + 3] = (e.a >>> 8) & 255;
      rows[n * 7 + 4] = e.a & 255;
      rows[n * 7 + 5] = (e.b >>> 8) & 255;
      rows[n * 7 + 6] = e.b & 255;
    }
    const xz = zlibSync(rows);
    const xoff = size;
    put(`${xnum} 0 obj\n<< /Type /XRef /Size ${total} /W [1 4 2] /Root ${ref(catalog)} /Info ${ref(info)} /Length ${xz.length} /Filter /FlateDecode >>\nstream\n`);
    put(xz);
    put(`\nendstream\nendobj\nstartxref\n${xoff}\n%%EOF\n`);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/* ------------------------------------- big text ------------------------------------- */

/** Write about `bytes` of made-up lab and note lines (UTF-8, some multi-byte characters) to `path`. */
export function writeBigText(path: string, bytes: number, seed = 1): number {
  const r = rng(seed);
  const fd = openSync(path, 'w');
  let written = 0;
  let page = 0;
  try {
    while (written < bytes) {
      const lines = pageLines(r() < 0.6 ? 'lab' : 'note', page++, 9999, seed);
      let s = '';
      for (const l of lines) s += l.cells.map((c) => c.text).join('\t') + (r() < 0.02 ? ' 中文注释 ✓' : '') + '\n';
      const b = enc.encode(s);
      writeSync(fd, b);
      written += b.length;
    }
  } finally {
    closeSync(fd);
  }
  return written;
}
