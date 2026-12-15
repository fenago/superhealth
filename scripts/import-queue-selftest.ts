/**
 * The bulk import queue (src/lib/import): order, resume after a crash mid-file, stop (one and all),
 * duplicate skip, mixed PDF page routing (text pages read directly, empty ones OCR'd), progress events,
 * failure reasons, parts for very long files, and page numbers surviving into the knowledge base.
 * Fake SQL (bun:sqlite) and fake readers; made-up text only. Run: bun scripts/import-queue-selftest.ts
 */
import { chunk } from '@/lib/kb/chunk';
import { IMPORT_LIMITS, type ImportLimits } from '@/lib/import/limits';
import { importKind, looksHealth } from '@/lib/import/detect';
import type { PdfDoc, Readers } from '@/lib/import/readers';
import { ImportRunner, type AddItem, type ImportSnapshot, type RunnerDeps, type SaveDocInput, type SavePart } from '@/lib/import/runner';
import { getJob, listJobs, parseResult, type ImportKind } from '@/lib/import/store';
import { bunSql } from './kb/bun-sql';

declare const process: { exit(code: number): never };
let pass = 0,
  fail = 0;
const ok = (c: boolean, name: string) => (c ? pass++ : (fail++, console.log('✗', name)));
const tick = () => new Promise((r) => setTimeout(r, 0));
async function until(f: () => Promise<boolean> | boolean, n = 2000) {
  for (let i = 0; i < n; i++) {
    if (await f()) return true;
    await tick();
  }
  return false;
}

/* ---------------- fake files ---------------- */

const line = (p: number, extra = '') => `Patient visit note page ${p}. Blood test result glucose 101 mg/dL. ${extra}`;
type FakePdf = { pages: string[]; encrypted?: boolean; broken?: boolean };
const PDFS = new Map<string, FakePdf>();
const TEXTS = new Map<string, string>();
const BYTES = new Map<string, Uint8Array>();
const enc = new TextEncoder();

type Log = { text: string[]; ocr: string[]; photo: string[]; calls: string[] };
function fakeReaders(log: Log, opts: { ocr?: boolean; gone?: Set<string> } = {}): Readers {
  const state = new WeakMap<PdfDoc, FakePdf & { file: string }>();
  return {
    pdfOpen(bytes) {
      const file = new TextDecoder().decode(bytes);
      const p = PDFS.get(file);
      if (!p || p.broken) throw new Error('not a pdf');
      const doc: PdfDoc = { pageCount: p.pages.length, hasText: p.pages.some(Boolean), encrypted: !!p.encrypted };
      state.set(doc, { ...p, file });
      return doc;
    },
    pdfPageText(doc, i) {
      const p = state.get(doc)!;
      log.text.push(`${p.file}#${i}`);
      return p.pages[i];
    },
    pageNeedsOcr: (t) => (t.match(/[A-Za-z0-9]/g) ?? []).length < 20,
    pdfPageCount: async (file) => PDFS.get(file)?.pages.length ?? null,
    docxText: (bytes) => new TextDecoder().decode(bytes),
    ocrAvailable: () => opts.ocr !== false,
    async ocrPdfPages(file, from, to) {
      if (opts.ocr === false) return null;
      log.calls.push(`${file}#${from}-${to}`);
      const out: string[] = [];
      for (let i = from; i < to; i++) {
        log.ocr.push(`${file}#${i}`);
        out.push(`Scanned page ${i + 1} lab result hemoglobin 13.5 g/dL reference range 12 to 16`);
      }
      return out;
    },
    async ocrImage(file) {
      log.photo.push(file);
      return opts.ocr === false ? null : 'Pharmacy label: metformin 500 mg tablet, take one twice a day';
    },
    async readTextPiece(file, offset, length) {
      const s = TEXTS.get(file) ?? '';
      let end = Math.min(s.length, offset + length);
      if (end < s.length) {
        const nl = s.lastIndexOf('\n', end - 1);
        if (nl >= offset) end = nl + 1;
      }
      return { text: s.slice(offset, end), next: end, end: end >= s.length };
    },
    async readBytes(file) {
      return BYTES.get(file) ?? enc.encode(TEXTS.get(file) ?? file);
    },
    exists: (file) => !opts.gone?.has(file),
  };
}

/** What the fake saved: the document's details, its parts and their whole text joined. */
type Saved = Omit<SaveDocInput, 'parts'> & { text: string; parts: SavePart[] };
type Harness = { r: ImportRunner; saved: Saved[]; log: Log; idle: string[][]; deleted: string[]; deps: RunnerDeps; records: unknown[] };
function harness(sql = bunSql(), o: { ocr?: boolean; limits?: Partial<ImportLimits>; pause?: RunnerDeps['pause']; busy?: () => boolean; gone?: Set<string> } = {}): Harness {
  const log: Log = { text: [], ocr: [], photo: [], calls: [] };
  const saved: Saved[] = [];
  const idle: string[][] = [];
  const deleted: string[] = [];
  const records: unknown[] = [];
  const byText = new Map<string, string>();
  let clock = 1_000_000;
  const deps: RunnerDeps = {
    sql,
    readers: fakeReaders(log, { ocr: o.ocr, gone: o.gone }),
    limits: { ...IMPORT_LIMITS, ...o.limits },
    now: () => ++clock,
    async saveDocument(d) {
      const parts: SavePart[] = [];
      for await (const p of d.parts) parts.push(p);
      const text = parts.map((p) => p.text).join('');
      const hit = byText.get(text);
      if (hit) return { id: hit, existed: true };
      const id = `doc${saved.length + 1}`;
      byText.set(text, id);
      const { parts: _drop, ...rest } = d;
      void _drop;
      saved.push({ ...rest, text, parts });
      return { id, existed: false };
    },
    async importRecords(_p, json) {
      records.push(json);
      const j = json as { resourceType?: string; entry?: unknown[] };
      return j.resourceType === 'Bundle' ? { added: j.entry?.length ?? 0, known: 0 } : { added: 0, known: 0 };
    },
    keepPhoto: async (_p, uri) => `photo:${uri}`,
    setDocText: async () => {},
    isLab: (t) => t.includes('LABCORP'),
    isSensitive: (l) => /\bHIV\b/.test(l),
    isBusy: o.busy,
    pause: o.pause ?? (() => Promise.resolve()),
    deleteFile: (u) => void deleted.push(u),
    onIdle: (p) => void idle.push(p),
  };
  return { r: new ImportRunner(deps), saved, log, idle, deleted, deps, records };
}

let nid = 0;
const item = (name: string, kind: ImportKind, extra: Partial<AddItem> = {}): AddItem => ({ id: `j${++nid}`, name, mime: null, bytes: 1000, hash: `h-${name}`, file: name, kind, ...extra });
const P = 'person-a';

/* ---------------- detect ---------------- */
ok(importKind('scan.PDF') === 'pdf' && importKind('x', null, new Uint8Array([0x25, 0x50, 0x44, 0x46])) === 'pdf', 'PDF by name or by its first bytes');
ok(importKind('a.docx') === 'docx' && importKind('a.doc') === 'doc' && importKind('IMG_1.HEIC') === 'photo' && importKind('record.json') === 'json' && importKind('notes.txt') === 'text', 'Word, old Word, photo, JSON, text');
ok(looksHealth('Resultado de laboratorio: glucosa') && looksHealth('Rezilta tès san') && !looksHealth('Wedding invitation: dinner and dancing at 7'), 'health words in English, Spanish, Creole; a party invitation has none');

/* ---------------- 1. queue order, saving, page breaks, idle hook ---------------- */
{
  PDFS.set('a.pdf', { pages: [line(1), line(2), line(3)] });
  TEXTS.set('b.txt', 'Doctor visit summary. Blood pressure 120/80.\nTake metformin 500 mg.\n');
  TEXTS.set('c.json', JSON.stringify({ resourceType: 'Bundle', entry: [{}, {}] }));
  const h = harness();
  const order: string[] = [];
  h.r.subscribe((s) => {
    const cur = s.jobs.find((j) => j.status === 'reading');
    if (cur && order[order.length - 1] !== cur.name) order.push(cur.name);
  });
  await h.r.add(P, 'b1', [item('a.pdf', 'pdf'), item('b.txt', 'text'), item('c.json', 'json')]);
  await h.r.start();
  const jobs = await listJobs(h.deps.sql);
  ok(jobs.every((j) => j.status === 'done'), `every file done (${jobs.map((j) => `${j.name}:${j.status}:${j.error}`).join(', ')})`);
  ok(h.log.text.join(',') === 'a.pdf#0,a.pdf#1,a.pdf#2', 'PDF pages read once each, in order');
  ok(h.saved[0]?.text.split('\f').length === 3 && h.saved[0].pageCount === 3 && h.saved[0].subkind === 'pdf', 'one document for the PDF, pages joined with a form feed');
  ok(h.saved[1]?.text.includes('metformin') && h.saved[1].subkind === 'other', 'the text file becomes one document');
  ok(parseResult(jobs[2]).added === 2 && h.saved.length === 2, 'the hospital file adds records, no document');
  ok(h.idle.length === 1 && h.idle[0][0] === P, 'knowledge base rebuilt once, after the queue went idle (not per file)');
  ok(h.deleted.includes('a.pdf') && h.deleted.includes('b.txt'), 'kept copies deleted once saved');
  ok(order.indexOf('a.pdf') <= 0, 'first picked is read first');
}

/* ---------------- 2. duplicate skip ---------------- */
{
  PDFS.set('d.pdf', { pages: [line(1)] });
  const h = harness();
  await h.r.add(P, 'b1', [item('d.pdf', 'pdf', { hash: 'same' })]);
  await h.r.start();
  const res = await h.r.add(P, 'b2', [item('d copy.pdf', 'pdf', { hash: 'same', file: 'd.pdf' })]);
  await h.r.start();
  ok(res.duplicates === 1 && res.jobs[0].status === 'duplicate' && !!res.jobs[0].dup_of, 'same file twice: skipped, and says which one it repeats');
  ok(h.saved.length === 1 && h.log.text.length === 1, 'the duplicate is not read or saved');
  const other = await h.r.add('person-b', 'b3', [item('d.pdf', 'pdf', { hash: 'same' })]);
  ok(other.jobs[0].status === 'queued', 'the same file for another person is not a duplicate');
  await h.r.start();
}

/* ---------------- 3. mixed PDF: text pages direct, empty pages OCR'd; page numbers survive ---------------- */
{
  PDFS.set('mixed.pdf', { pages: [line(1, 'FIRST'), 'Page 2 of 5', line(3, 'THIRD'), '', line(5, 'FIFTH')] });
  const h = harness();
  await h.r.add(P, 'b1', [item('mixed.pdf', 'pdf')]);
  await h.r.start();
  ok(h.log.text.length === 5, 'every page is checked for its own text');
  ok(h.log.ocr.join(',') === 'mixed.pdf#1,mixed.pdf#3', 'only the empty pages (and one with just a stamped page number) go to OCR');
  const doc = h.saved[0]?.text ?? '';
  const pages = doc.split('\f');
  ok(pages.length === 5 && pages[1].includes('Scanned page 2') && pages[2].includes('THIRD'), 'pages stay in order, OCR text in its own page');
  const cs = chunk(doc);
  ok(cs.find((c) => c.text.includes('THIRD'))?.page === 3 && cs.find((c) => c.text.includes('FIFTH'))?.page === 5, 'the knowledge base finds page 3 and page 5');
}

/* ---------------- 4. resume after a crash mid-file ---------------- */
{
  PDFS.set('long.pdf', { pages: Array.from({ length: 20 }, (_, i) => line(i + 1)) });
  const sql = bunSql();
  let calls = 0;
  const crashed = harness(sql, { pause: () => (++calls === 6 ? new Promise<void>(() => {}) : Promise.resolve()) });
  await crashed.r.add(P, 'b1', [item('long.pdf', 'pdf')]);
  void crashed.r.start();
  await until(async () => (await getJob(sql, `j${nid}`))?.pages_done === 6);
  const mid = await getJob(sql, `j${nid}`);
  ok(mid?.status === 'reading' && mid.pages_done === 6, 'mid-file state is in the database (page 6 of 20)');
  // The app restarts: a new runner on the same database.
  const h = harness(sql);
  await h.r.start();
  const j = await getJob(sql, `j${nid}`);
  ok(j?.status === 'done', 'the file finishes after the restart');
  ok(h.log.text[0] === 'long.pdf#6' && h.log.text.length === 14, 'it picks up at page 7, without reading pages 1 to 6 again');
  ok((h.saved[0]?.text.split('\f').length ?? 0) === 20, 'all 20 pages are in the saved document');
}

/* ---------------- 5. resume a big text file read in pieces ---------------- */
{
  const big = Array.from({ length: 200 }, (_, i) => `Line ${i}: blood pressure reading ${100 + i}/80`).join('\n') + '\n';
  TEXTS.set('big.txt', big);
  const sql = bunSql();
  let calls = 0;
  const crashed = harness(sql, { limits: { textPieceBytes: 500 }, pause: () => (++calls === 4 ? new Promise<void>(() => {}) : Promise.resolve()) });
  await crashed.r.add(P, 'b1', [item('big.txt', 'text', { bytes: big.length })]);
  void crashed.r.start();
  await until(async () => (await getJob(sql, `j${nid}`))?.pages_done === 4);
  const h = harness(sql, { limits: { textPieceBytes: 500 } });
  await h.r.start();
  ok(h.saved[0]?.text === big.trim(), 'a big text file read in pieces, resumed mid-way, saves every line exactly once');
}

/* ---------------- 6. stop one, stop all ---------------- */
{
  PDFS.set('s1.pdf', { pages: Array.from({ length: 30 }, (_, i) => line(i + 1)) });
  PDFS.set('s2.pdf', { pages: [line(1)] });
  PDFS.set('s3.pdf', { pages: [line(1)] });
  const h = harness();
  let n = 0;
  h.deps.pause = async () => {
    if (++n === 3) await h.r.stop(first);
  };
  const { jobs } = await h.r.add(P, 'b1', [item('s1.pdf', 'pdf'), item('s2.pdf', 'pdf')]);
  const first = jobs[0].id;
  await h.r.start();
  const a = await getJob(h.deps.sql, first);
  const b = await getJob(h.deps.sql, jobs[1].id);
  ok(a?.status === 'stopped' && h.log.text.filter((x) => x.startsWith('s1')).length === 3, 'Stop ends the file at its next page');
  ok(!h.saved.some((d) => d.title === 's1') && b?.status === 'done', 'nothing of a stopped file is saved; the next file still runs');
  const left = await h.deps.sql.all<{ n: number }>('SELECT count(*) AS n FROM import_pages WHERE job_id = ?', first);
  ok(left[0].n === 0, 'a stopped file leaves no pages behind');

  const h2 = harness();
  let m = 0;
  h2.deps.pause = async () => {
    if (++m === 1) await h2.r.stopAll(P);
  };
  const all = await h2.r.add(P, 'b2', [item('s1.pdf', 'pdf', { hash: 'x1' }), item('s2.pdf', 'pdf', { hash: 'x2' }), item('s3.pdf', 'pdf', { hash: 'x3' })]);
  await h2.r.start();
  const st = await Promise.all(all.jobs.map((j) => getJob(h2.deps.sql, j.id)));
  ok(st.every((j) => j?.status === 'stopped') && !h2.saved.length, 'Stop all stops the one being read and the ones waiting');
  ok(await h2.r.retry(all.jobs[1].id), 'a stopped file can be tried again');
  await h2.r.start();
  ok((await getJob(h2.deps.sql, all.jobs[1].id))?.status === 'done', 'and then it is saved');
}

/* ---------------- 7. progress events and pausing for Ask ---------------- */
{
  PDFS.set('p.pdf', { pages: [line(1), '', line(3), ''] });
  let busy = 3;
  const h = harness(bunSql(), { busy: () => busy-- > 0 && busy < 2 });
  const snaps: ImportSnapshot[] = [];
  h.r.subscribe((s) => snaps.push(JSON.parse(JSON.stringify(s))));
  await h.r.add(P, 'b1', [item('p.pdf', 'pdf'), item('q.txt', 'text')]);
  TEXTS.set('q.txt', 'Clinic visit. Doctor said rest.\n');
  await h.r.start();
  await until(() => snaps.some((s) => !s.running && s.finished === 2));
  const pages = snaps.map((s) => s.jobs[0]?.pages_done ?? 0);
  ok(pages.some((p) => p > 0 && p < 4) && pages[pages.length - 1] === 4, 'progress goes up page by page ("Reading page 2 of 4")');
  ok(snaps.some((s) => s.jobs[0]?.status === 'reading_pages' && s.jobs[0].scanned_pages === 2), 'scanned pages are counted ("scanned page 1 of 2")');
  ok(snaps.some((s) => s.paused), 'it pauses while Ask is busy, and says so');
  ok(snaps.some((s) => s.finished === 1 && s.total === 2), '"1 of 2 files done" is reported');
  ok(snaps[snaps.length - 1].finished === 2 && !snaps[snaps.length - 1].running, 'and then all done');
}

/* ---------------- 8. failure reasons ---------------- */
{
  PDFS.set('locked.pdf', { pages: [line(1)], encrypted: true });
  PDFS.set('huge.pdf', { pages: Array.from({ length: 12 }, (_, i) => line(i)) });
  PDFS.set('scan.pdf', { pages: ['', '', ''] });
  PDFS.set('broken.pdf', { pages: [], broken: true });
  TEXTS.set('party.txt', 'Wedding invitation. Dinner and dancing at seven. Please reply by June.\n');
  TEXTS.set('blank.docx', '');
  const h = harness(bunSql(), { ocr: false, limits: { textPdfPages: 10, textFileBytes: 5000 }, gone: new Set(['gone.pdf']) });
  const { jobs } = await h.r.add(P, 'b1', [
    item('locked.pdf', 'pdf'),
    item('huge.pdf', 'pdf'),
    item('scan.pdf', 'pdf'),
    item('broken.pdf', 'pdf'),
    item('party.txt', 'text'),
    item('blank.docx', 'docx'),
    item('old.doc', 'doc'),
    item('giant.txt', 'text', { bytes: 9000 }),
    item('gone.pdf', 'pdf'),
    item('mystery.bin', 'other'),
  ]);
  await h.r.start();
  const err = async (i: number) => {
    const j = await getJob(h.deps.sql, jobs[i].id);
    return `${j?.status}:${j?.error}`;
  };
  ok((await err(0)) === 'failed:locked', 'a PDF with a password: "locked"');
  const huge = await getJob(h.deps.sql, jobs[1].id);
  ok(huge?.error === 'too_many_pages' && huge.error_detail === '12', 'over the page limit: "too_many_pages" with the count');
  ok((await err(2)) === 'failed:scanned_no_ocr', 'scanned, and this phone can\'t read pictures: "scanned_no_ocr"');
  ok((await err(3)) === 'failed:unreadable', 'a damaged file: "unreadable"');
  ok((await err(4)) === 'failed:not_health', 'no health words: "not_health"');
  ok((await err(5)) === 'failed:empty', 'no words at all: "empty"');
  ok((await err(6)) === 'failed:old_word', 'old Word .doc: "old_word"');
  const giant = await getJob(h.deps.sql, jobs[7].id);
  ok(giant?.error === 'too_big' && giant.error_detail === '5000' && !h.log.text.some((x) => x.startsWith('giant')), 'over the size limit: "too_big", never read');
  ok((await err(8)) === 'failed:file_gone', 'the copy is gone: "file_gone"');
  ok((await err(9)) === 'failed:unreadable', 'a kind we don\'t read: "unreadable"');
  ok(await h.r.retry(jobs[4].id, true), 'Save it anyway');
  await h.r.start();
  ok((await err(4)) === 'done:null' && h.saved.some((d) => d.title === 'party'), 'saves a file without health words when the person says so');
}

/* ---------------- 9. OCR limit, phone without OCR on a mixed PDF, parts, lab, private, photos ---------------- */
{
  PDFS.set('cap.pdf', { pages: [line(1), '', '', '', '', ''] });
  const h = harness(bunSql(), { limits: { scannedPagesPerFile: 3 } });
  await h.r.add(P, 'b1', [item('cap.pdf', 'pdf')]);
  await h.r.start();
  const j = (await listJobs(h.deps.sql))[0];
  ok(h.log.ocr.length === 3 && parseResult(j).ocrCapped === 2, 'scanned pages over the limit are left out, and counted');
  ok((h.saved[0]?.text.split('\f').length ?? 0) === 6, 'left-out pages keep their place, so page numbers still match');

  PDFS.set('half.pdf', { pages: [line(1), '', line(3)] });
  const h2 = harness(bunSql(), { ocr: false });
  await h2.r.add(P, 'b1', [item('half.pdf', 'pdf')]);
  await h2.r.start();
  ok(parseResult((await listJobs(h2.deps.sql))[0]).noOcrPages === 1 && h2.saved.length === 1, 'no OCR on this phone: the text pages are saved, the scanned one counted');

  PDFS.set('parts.pdf', { pages: Array.from({ length: 10 }, (_, i) => line(i + 1, `P${i + 1}`)) });
  const h3 = harness(bunSql(), { limits: { docChars: 300 } });
  await h3.r.add(P, 'b1', [item('parts.pdf', 'pdf')]);
  await h3.r.start();
  const pj3 = (await listJobs(h3.deps.sql))[0];
  const doc3 = h3.saved[0];
  ok(h3.saved.length === 1 && doc3.title === 'parts' && parseResult(pj3).docIds?.length === 1, 'a very long file is saved as ONE document (no "(1/N)" titles)');
  ok(doc3.parts.length > 1 && doc3.parts.every((p) => p.text.length <= 300), 'its words are handed over in parts of at most docChars');
  ok(doc3.pageCount === 10 && doc3.parts[0].pageFrom === 1 && doc3.parts[doc3.parts.length - 1].pageTo === 10, 'parts know their pages; the document has all 10');
  const whole = chunk(doc3.text);
  ok([1, 5, 10].every((n) => whole.some((c) => c.text.includes(`P${n}`) && c.page === n)), 'joined, the parts keep every real page number for the knowledge base');
  ok(doc3.text.split('\f').length === 10 && doc3.text === doc3.text.trim(), 'the joined parts are exactly the whole text (pages split by a form feed, trimmed)');
  // A part never splits a passage's page numbering: each part's pages follow the last.
  ok(doc3.parts.every((p, i) => i === 0 || (p.pageFrom ?? 0) >= (doc3.parts[i - 1].pageTo ?? 0)), 'part pages go in order');

  // A long plain text file: one document; one giant page (a .docx) is cut too.
  TEXTS.set('long.txt', Array.from({ length: 40 }, (_, i) => `Visit ${i + 1}: blood pressure 120/80, glucose 99 mg/dL.`).join('\n') + '\n');
  BYTES.set('big.docx', enc.encode('Lab result hemoglobin 13.5 g/dL. '.repeat(40)));
  const h3b = harness(bunSql(), { limits: { docChars: 250, textPieceBytes: 300 } });
  await h3b.r.add(P, 'b1', [item('long.txt', 'text', { bytes: TEXTS.get('long.txt')!.length }), item('big.docx', 'docx')]);
  await h3b.r.start();
  const lt = h3b.saved.find((d) => d.title === 'long');
  const bd = h3b.saved.find((d) => d.title === 'big');
  ok(h3b.saved.length === 2 && !!lt && lt.parts.length > 1 && lt.text === TEXTS.get('long.txt')!.trim(), 'a long text file: one document, its parts join to the whole file');
  ok(!!lt && lt.parts.slice(0, -1).every((p) => p.text.endsWith('\n')), 'parts are cut at line ends');
  ok(!!bd && bd.parts.length > 1 && bd.parts.every((p) => p.text.length <= 250), 'one giant page (a Word file) is cut into parts too, nothing lost');
  const h3c = harness(bunSql(), { limits: { docChars: 250, textPieceBytes: 300 } });
  await h3c.r.add(P, 'b1', [item('long.txt', 'text', { bytes: TEXTS.get('long.txt')!.length, hash: 'other-hash' })]);
  await h3c.r.start();
  ok(h3c.saved.length === 1 && h3c.saved[0].parts.length === lt?.parts.length, 'the same file cut the same way every time (so the same file twice is one document)');
  const h3d = harness(bunSql(), { limits: { docMaxChars: 500 } });
  const { jobs: abs } = await h3d.r.add(P, 'b1', [item('long.txt', 'text', { bytes: TEXTS.get('long.txt')!.length, hash: 'abs' })]);
  await h3d.r.start();
  const aj = await getJob(h3d.deps.sql, abs[0].id);
  ok(aj?.error === 'too_big' && aj.error_detail === '500' && !h3d.saved.length, 'over the total limit: "too_big", nothing saved');

  PDFS.set('lab.pdf', { pages: [line(1, 'LABCORP'), line(2, 'HIV screen negative')] });
  const h4 = harness();
  await h4.r.add(P, 'b1', [item('lab.pdf', 'pdf')]);
  await h4.r.start();
  const lj = (await listJobs(h4.deps.sql))[0];
  ok(parseResult(lj).lab === true && h4.saved[0]?.subkind === 'lab_report' && lj.file === 'lab.pdf' && !h4.deleted.includes('lab.pdf'), 'a lab report is saved and its file kept for the lab reader');
  ok(h4.saved[0]?.sensitive === true, 'a private test on any page makes the document private');

  const h5 = harness();
  await h5.r.add(P, 'b1', [item('IMG_1.jpg', 'photo')]);
  await h5.r.start();
  const pj = (await listJobs(h5.deps.sql))[0];
  ok(pj.status === 'done' && parseResult(pj).docIds?.[0] === 'photo:IMG_1.jpg' && h5.log.photo.length === 1, 'a photo is kept and its words read');
  const h6 = harness(bunSql(), { ocr: false });
  await h6.r.add(P, 'b1', [item('IMG_2.jpg', 'photo')]);
  await h6.r.start();
  ok(parseResult((await listJobs(h6.deps.sql))[0]).photoNoOcr === true, 'a photo on a phone without OCR is kept, and says its words weren\'t read');
}

/* ---------------- 9b. OCR a few pages per call; a very big PDF is never read into memory ---------------- */
{
  PDFS.set('scan10.pdf', { pages: Array.from({ length: 10 }, () => '') });
  const h = harness();
  await h.r.add(P, 'b1', [item('scan10.pdf', 'pdf')]);
  await h.r.start();
  ok(h.log.calls.join(',') === 'scan10.pdf#0-4,scan10.pdf#4-8,scan10.pdf#8-10' && h.log.ocr.length === 10, 'scanned pages are read 4 at a time');
  PDFS.set('giant.pdf', { pages: Array.from({ length: 6 }, (_, i) => line(i + 1)) });
  const h2 = harness(bunSql(), { limits: { pdfOpenBytes: 100 } });
  await h2.r.add(P, 'b1', [item('giant.pdf', 'pdf', { bytes: 5000 })]);
  await h2.r.start();
  ok(!h2.log.text.length && h2.log.ocr.length === 6 && h2.saved.length === 1, 'a PDF over the memory limit: pages counted natively and read with OCR only');
}

/* ---------------- 10. JSON that isn't a hospital file, batch limit, clear ---------------- */
{
  TEXTS.set('notes.json', JSON.stringify({ note: 'Doctor visit: blood pressure 130/85, refill lisinopril' }));
  const h = harness(bunSql(), { limits: { filesPerBatch: 2 } });
  const r = await h.r.add(P, 'b1', [item('notes.json', 'json'), item('x1.txt', 'text'), item('x2.txt', 'text', { file: 'x2.txt' })]);
  TEXTS.set('x1.txt', 'Pharmacy receipt: metformin 500 mg, 60 tablets\n');
  await h.r.start();
  ok(r.over === 1 && r.jobs.length === 2 && h.deleted.includes('x2.txt'), 'over the batch limit: the rest are not added, and their copies removed');
  ok(h.saved.some((d) => d.title === 'notes' && d.text.includes('lisinopril')), 'a JSON file that isn\'t a hospital record is kept as words');
  await h.r.clearFinished(P);
  ok((await listJobs(h.deps.sql)).length === 0, 'Clear finished empties the list');
}

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
