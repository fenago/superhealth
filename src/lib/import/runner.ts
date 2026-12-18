/**
 * The bulk import runner: one file at a time, page by page, at low priority.
 *
 * - Between pages it yields to the UI, and while Ask (or anything using the AI) is busy it waits, so an
 *   import never slows an answer.
 * - Every page is written to import_pages as it is read, so after the app closes the file picks up at
 *   the next page (status stays 'reading' / 'reading_pages' / 'saving' in the database).
 * - PDFs: pages with a text layer are read directly; pages with none are read with OCR afterwards (a
 *   mixed PDF reads only its scanned pages as pictures), up to the per-file limit.
 * - Each file becomes ONE document (a very long one keeps its words in parts inside it), with '\f'
 *   between pages so the knowledge base knows each passage's page. Lab reports are saved and offered to the lab reader.
 * - Stop: one file or all, at the next page. Nothing of a stopped file is saved.
 * - Progress: subscribe() gets a fresh snapshot after each page (at most every 150 ms).
 *
 * Pure: every outside thing (database, readers, saving, the AI's busy flag, timers) is passed in, so
 * scripts/import-queue-selftest.ts runs it with fakes.
 */
import { IMPORT_LIMITS, type ImportLimits } from './limits';
import { looksHealth, wordChars } from './detect';
import type { Readers } from './readers';
import {
  addJob,
  dropPages,
  ensureImportTables,
  FINISHED,
  getJob,
  isActive,
  listJobs,
  nextJob,
  pageCount,
  pageStats,
  pageTexts,
  parseResult,
  putPage,
  scanPages,
  updateJob,
  type ImportError,
  type ImportJob,
  type ImportKind,
  type ImportResult,
  type Sql,
} from './store';

/** A piece of a long file's words, at most docChars long, with the pages it covers (PDFs). */
export type SavePart = { text: string; pageFrom: number | null; pageTo: number | null };
export type SaveDocInput = {
  personId: string;
  /** The file's words in order, one part at a time; joined they are the whole text. */
  parts: AsyncIterable<SavePart>;
  title: string;
  subkind: 'pdf' | 'lab_report' | 'other';
  mime: string | null;
  pageCount: number | null;
  sensitive: boolean;
};

export type RunnerDeps = {
  sql: Sql;
  readers: Readers;
  limits?: ImportLimits;
  now: () => number;
  /** ONE documents row for the file, the way pasted and picked files are saved (same words twice → the first one); long words kept in parts. */
  saveDocument: (d: SaveDocInput) => Promise<{ id: string; existed: boolean }>;
  /** A hospital record file (FHIR): records as suggestions. */
  importRecords: (personId: string, json: unknown) => Promise<{ added: number; known: number }>;
  /** Keep a photo as a document (with the private flag). Returns its document id. */
  keepPhoto: (personId: string, uri: string, label: string, sensitive: boolean) => Promise<string | null>;
  /** Put a photo's words on its document. */
  setDocText: (docId: string, text: string) => Promise<void>;
  /** The text is a lab report in a layout the lab reader knows. */
  isLab: (text: string) => boolean;
  /** A line names something private (HIV, pregnancy, drug screen…). */
  isSensitive: (line: string) => boolean;
  /** Someone is using or waiting for the AI: wait. */
  isBusy?: () => boolean;
  pause: (ms: number) => Promise<void>;
  deleteFile?: (uri: string) => void;
  /** The queue went idle after saving documents for these people: rebuild their knowledge base once. */
  /** The queue started reading (hold knowledge-base rebuilds until onIdle). */
  onStart?: () => void;
  /** The queue went quiet; always called once after onStart, with the people whose records changed. */
  onIdle?: (personIds: string[]) => void;
};

export type LiveProgress = { jobId: string; phase: 'text' | 'ocr' | 'save'; page: number; total: number };
export type ImportSnapshot = {
  jobs: ImportJob[];
  running: boolean;
  live: LiveProgress | null;
  /** Waiting because someone is using Ask (or other AI work). */
  paused: boolean;
  /** Files were read since the app opened (Home keeps its line, saying "done", until the list is cleared). */
  ranThisSession: boolean;
  total: number;
  finished: number;
  failed: number;
};

export type AddItem = { name: string; mime: string | null; bytes: number; hash: string | null; file: string | null; kind: ImportKind; id: string };
export type AddResult = { jobs: ImportJob[]; over: number; duplicates: number };

const STOP = Symbol('stop');
class Fail extends Error {
  constructor(
    public code: ImportError,
    public detail?: string,
  ) {
    super(code);
  }
}

export class ImportRunner {
  private d: RunnerDeps;
  private L: ImportLimits;
  private loop: Promise<void> | null = null;
  private again = false;
  private stopIds = new Set<string>();
  private current: string | null = null;
  private live: LiveProgress | null = null;
  private paused = false;
  private ranThisSession = false;
  private touched = new Set<string>();
  private listeners = new Set<(s: ImportSnapshot) => void>();
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private lastEmit = 0;

  constructor(deps: RunnerDeps) {
    this.d = deps;
    this.L = deps.limits ?? IMPORT_LIMITS;
  }

  get running() {
    return !!this.loop;
  }

  /* ---------------- adding ---------------- */

  /** Add picked files (already copied and hashed). Over the batch limit, the rest are not added. */
  async add(personId: string, batchId: string, items: AddItem[]): Promise<AddResult> {
    const { sql } = this.d;
    await ensureImportTables(sql);
    const take = items.slice(0, this.L.filesPerBatch);
    const jobs: ImportJob[] = [];
    let duplicates = 0;
    const at = this.d.now();
    for (let i = 0; i < take.length; i++) {
      const it = take[i];
      const fail = this.tooBig(it) ?? (it.kind === 'doc' ? { error: 'old_word' as const } : it.kind === 'other' ? { error: 'unreadable' as const } : undefined);
      const j = await addJob(sql, { id: it.id, personId, batchId, seq: i, name: it.name, kind: it.kind, mime: it.mime, bytes: it.bytes, hash: it.hash, file: it.file }, at, fail);
      if (j.status === 'duplicate') duplicates++;
      // Not read: its kept copy is not needed.
      if ((j.status === 'duplicate' || j.status === 'failed') && it.file) this.deleteFile(it.file);
      jobs.push(j);
    }
    for (const it of items.slice(this.L.filesPerBatch)) if (it.file) this.deleteFile(it.file);
    this.emit(true);
    void this.start();
    return { jobs, over: Math.max(0, items.length - take.length), duplicates };
  }

  private tooBig(it: AddItem): { error: ImportError; detail: string } | undefined {
    const max =
      it.kind === 'pdf' ? this.L.pdfBytes : it.kind === 'docx' ? this.L.docxBytes : it.kind === 'photo' ? this.L.photoBytes : it.kind === 'text' || it.kind === 'json' ? this.L.textFileBytes : Infinity;
    return it.bytes > max ? { error: 'too_big', detail: String(max) } : undefined;
  }

  /* ---------------- running ---------------- */

  /** Work through the queue (also resumes files that were mid-way when the app closed). */
  start(): Promise<void> {
    if (this.loop) {
      this.again = true;
      return this.loop;
    }
    this.d.onStart?.();
    this.loop = (async () => {
      try {
        await ensureImportTables(this.d.sql);
        do {
          this.again = false;
          for (;;) {
            const j = await nextJob(this.d.sql);
            if (!j) break;
            this.ranThisSession = true;
            await this.runJob(j);
          }
        } while (this.again);
      } finally {
        this.loop = null;
        this.current = null;
        this.live = null;
        this.stopIds.clear();
        const people = [...this.touched];
        this.touched.clear();
        this.d.onIdle?.(people);
        this.emit(true);
      }
    })();
    return this.loop;
  }

  /** Stop one file (at its next page, if it is being read now). */
  async stop(jobId: string) {
    const { sql } = this.d;
    await ensureImportTables(sql);
    if (this.current === jobId) this.stopIds.add(jobId);
    else {
      const j = await getJob(sql, jobId);
      if (j && isActive(j.status)) {
        await updateJob(sql, jobId, { status: 'stopped' }, this.d.now());
        await dropPages(sql, jobId);
      }
    }
    this.emit(true);
  }

  /** Stop every file that is waiting or being read. */
  async stopAll(personId?: string) {
    const { sql } = this.d;
    await ensureImportTables(sql);
    for (const j of await listJobs(sql, personId)) if (isActive(j.status)) await this.stop(j.id);
  }

  /** Read a stopped or failed file again from the start ("Save it anyway" sets force: no health-words check). */
  async retry(jobId: string, force = false) {
    const { sql } = this.d;
    const j = await getJob(sql, jobId);
    if (!j || isActive(j.status) || j.status === 'duplicate') return false;
    if (!j.file || !this.d.readers.exists(j.file)) {
      await updateJob(sql, jobId, { status: 'failed', error: 'file_gone' }, this.d.now());
      this.emit(true);
      return false;
    }
    await dropPages(sql, jobId);
    await updateJob(sql, jobId, { status: 'queued', error: null, error_detail: null, pages_done: 0, pages_total: 0, scanned_pages: 0, scanned_done: 0, cursor: 0, result: null, force: force ? 1 : j.force, healthy: 0 }, this.d.now());
    this.emit(true);
    void this.start();
    return true;
  }

  /** Take finished files off the list (and delete their kept copies). Older than `olderThanMs` only, when given. */
  async clearFinished(personId?: string, olderThanMs?: number) {
    const { sql } = this.d;
    await ensureImportTables(sql);
    const cutoff = olderThanMs == null ? Infinity : this.d.now() - olderThanMs;
    for (const j of await listJobs(sql, personId)) {
      if (!FINISHED.includes(j.status) || j.updated_at > cutoff) continue;
      if (j.file) this.deleteFile(j.file);
      await updateJob(sql, j.id, { cleared: 1, file: null }, this.d.now());
      await dropPages(sql, j.id);
    }
    this.emit(true);
  }

  /* ---------------- progress ---------------- */

  subscribe(f: (s: ImportSnapshot) => void): () => void {
    this.listeners.add(f);
    void this.snapshot().then(f).catch(() => {});
    return () => this.listeners.delete(f);
  }

  async snapshot(): Promise<ImportSnapshot> {
    const live = this.live;
    const paused = this.paused;
    const running = !!this.loop;
    await ensureImportTables(this.d.sql);
    const jobs = await listJobs(this.d.sql);
    const finished = jobs.filter((j) => FINISHED.includes(j.status)).length;
    return { jobs, running, live, paused, ranThisSession: this.ranThisSession, total: jobs.length, finished, failed: jobs.filter((j) => j.status === 'failed').length };
  }

  private emit(now = false) {
    if (!this.listeners.size) return;
    const send = () => {
      this.emitTimer = null;
      this.lastEmit = Date.now();
      void this.snapshot()
        .then((s) => this.listeners.forEach((f) => f(s)))
        .catch(() => {});
    };
    if (now) {
      if (this.emitTimer) clearTimeout(this.emitTimer);
      return send();
    }
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(send, Math.max(0, 150 - (Date.now() - this.lastEmit)));
  }

  /* ---------------- one file ---------------- */

  private async runJob(j: ImportJob) {
    const { sql } = this.d;
    this.current = j.id;
    try {
      if (!j.file || !this.d.readers.exists(j.file)) throw new Fail('file_gone');
      let result: ImportResult;
      switch (j.kind) {
        case 'pdf':
          result = await this.readPdf(j);
          break;
        case 'docx':
          result = await this.readDocx(j);
          break;
        case 'json':
          result = await this.readJson(j);
          break;
        case 'text':
          result = await this.readText(j);
          break;
        case 'photo':
          result = await this.readPhoto(j);
          break;
        case 'doc':
          throw new Fail('old_word');
        default:
          throw new Fail('unreadable');
      }
      await updateJob(sql, j.id, { status: 'done', result: JSON.stringify(result), error: null }, this.d.now());
      await dropPages(sql, j.id);
      // The kept copy is still needed for a lab report (the lab reader opens it); otherwise it goes.
      if (!result.lab && j.file) {
        this.deleteFile(j.file);
        await updateJob(sql, j.id, { file: null }, this.d.now());
      }
    } catch (e) {
      if (e === STOP) {
        await updateJob(sql, j.id, { status: 'stopped' }, this.d.now());
      } else {
        const f = e instanceof Fail ? e : (e as { code?: string })?.code === 'encrypted' ? new Fail('locked') : new Fail('unreadable', e instanceof Error ? e.message.slice(0, 120) : undefined);
        await updateJob(sql, j.id, { status: 'failed', error: f.code, error_detail: f.detail ?? null }, this.d.now());
      }
      await dropPages(sql, j.id);
    } finally {
      this.stopIds.delete(j.id);
      this.current = null;
      this.live = null;
      this.emit(true);
    }
  }

  /** Between pages: stop if asked, let the UI draw, and wait while the AI is busy. */
  private async breathe(jobId: string) {
    if (this.stopIds.has(jobId)) throw STOP;
    this.emit();
    await this.d.pause(0);
    if (this.d.isBusy?.()) {
      this.paused = true;
      this.emit(true);
      try {
        while (this.d.isBusy?.()) {
          if (this.stopIds.has(jobId)) throw STOP;
          await this.d.pause(500);
        }
      } finally {
        this.paused = false;
        this.emit(true);
      }
    }
    if (this.stopIds.has(jobId)) throw STOP;
  }

  /** Remember what a page says about the whole file: private words, health words. */
  private async notePage(j: ImportJob, text: string, at: Partial<ImportJob>) {
    const patch: Partial<ImportJob> = { ...at };
    if (!j.sensitive && text && text.split('\n').some((l) => this.d.isSensitive(l))) patch.sensitive = j.sensitive = 1;
    if (!j.healthy && text && looksHealth(text)) patch.healthy = j.healthy = 1;
    await updateJob(this.d.sql, j.id, patch, this.d.now());
  }

  private async readPdf(j: ImportJob): Promise<ImportResult> {
    const { sql, readers } = this.d;
    await updateJob(sql, j.id, { status: j.status === 'queued' ? 'reading' : j.status }, this.d.now());
    let N: number;
    if (j.bytes > this.L.pdfOpenBytes) {
      // Too big to hold in memory: count the pages natively and read every page with OCR.
      const n = await readers.pdfPageCount(j.file!).catch(() => null);
      if (n == null) throw new Fail('too_big', String(this.L.pdfOpenBytes));
      N = n;
      if (!N) throw new Fail('unreadable');
      await updateJob(sql, j.id, { pages_total: N }, this.d.now());
      const have = await pageCount(sql, j.id);
      if (have < N)
        await sql.tx(async () => {
          for (let i = have; i < N; i++) await putPage(sql, j.id, i, 'scan', '');
          await updateJob(sql, j.id, { pages_done: N }, this.d.now());
        });
    } else {
      let doc;
      try {
        doc = readers.pdfOpen(await readers.readBytes(j.file!));
      } catch (e) {
        if ((e as { code?: string })?.code === 'encrypted') throw new Fail('locked');
        throw new Fail('unreadable');
      }
      if (doc.encrypted) throw new Fail('locked');
      N = doc.pageCount;
      if (!N) throw new Fail('unreadable');
      if (N > this.L.textPdfPages) throw new Fail('too_many_pages', String(N));
      await updateJob(sql, j.id, { pages_total: N }, this.d.now());

      // 1. Every page's own text (fast). A page with too little text waits for OCR.
      for (let i = await pageCount(sql, j.id); i < N; i++) {
        this.live = { jobId: j.id, phase: 'text', page: i + 1, total: N };
        let t: string;
        try {
          t = readers.pdfPageText(doc, i);
        } catch (e) {
          if ((e as { code?: string })?.code === 'encrypted') throw new Fail('locked');
          t = '';
        }
        const text = readers.pageNeedsOcr(t) ? '' : t;
        await sql.tx(async () => {
          await putPage(sql, j.id, i, text ? 'text' : 'scan', text);
          await this.notePage(j, text, { pages_done: i + 1, status: 'reading' });
        });
        await this.breathe(j.id);
      }
    }

    // 2. Scanned pages, read as pictures on the phone a few at a time, up to the per-file limit.
    const result: ImportResult = {};
    const st = await pageStats(sql, j.id);
    const scannedTotal = st.scan + st.ocr + st.skipped;
    if (st.scan) {
      const todo = await scanPages(sql, j.id);
      const room = Math.max(0, this.L.scannedPagesPerFile - st.ocr);
      const ocrOn = readers.ocrAvailable();
      const shown = Math.min(scannedTotal, this.L.scannedPagesPerFile);
      await updateJob(sql, j.id, { status: 'reading_pages', scanned_pages: shown }, this.d.now());
      this.emit(true);
      const read = ocrOn ? todo.slice(0, room) : [];
      const left = ocrOn ? todo.slice(room) : todo;
      if (left.length)
        await sql.tx(async () => {
          for (const p of left) await putPage(sql, j.id, p, 'skipped', '');
        });
      let done = st.ocr;
      let ocrGone = !ocrOn;
      for (let k = 0; k < read.length; ) {
        // A run of pages next to each other, at most ocrPagesPerCall.
        let e = k + 1;
        while (e < read.length && e - k < this.L.ocrPagesPerCall && read[e] === read[e - 1] + 1) e++;
        const from = read[k];
        const to = read[e - 1] + 1;
        this.live = { jobId: j.id, phase: 'ocr', page: done + 1, total: shown };
        this.emit();
        const got = await readers.ocrPdfPages(j.file!, from, to, N, this.L.scannedPagesPerFile).catch(() => null);
        done += to - from;
        if (got == null) ocrGone = true;
        await sql.tx(async () => {
          let all = '';
          for (let p = from; p < to; p++) {
            const t = got?.[p - from];
            const text = t && t.trim() ? t.trim() : '';
            all += text + '\n';
            await putPage(sql, j.id, p, got == null ? 'skipped' : 'ocr', text);
          }
          await this.notePage(j, all, { scanned_done: done });
        });
        k = e;
        await this.breathe(j.id);
      }
      const after = await pageStats(sql, j.id);
      if (after.skipped) {
        if (!after.ocr && !(await this.hasText(j.id))) throw new Fail('scanned_no_ocr');
        if (ocrGone) result.noOcrPages = after.skipped;
        else result.ocrCapped = after.skipped;
      }
    }
    return { ...result, ...(await this.save(j, 'pdf')) };
  }

  private async hasText(jobId: string) {
    const r = await this.d.sql.all<{ n: number }>("SELECT count(*) AS n FROM import_pages WHERE job_id = ? AND how = 'text'", jobId);
    return (r[0]?.n ?? 0) > 0;
  }

  private async readDocx(j: ImportJob): Promise<ImportResult> {
    const { sql, readers } = this.d;
    await updateJob(sql, j.id, { status: 'reading', pages_total: 1 }, this.d.now());
    if (!(await pageCount(sql, j.id))) {
      let text: string;
      try {
        text = readers.docxText(await readers.readBytes(j.file!));
      } catch {
        throw new Fail('unreadable');
      }
      await sql.tx(async () => {
        await putPage(sql, j.id, 0, 'text', text);
        await this.notePage(j, text, { pages_done: 1 });
      });
      await this.breathe(j.id);
    }
    return this.save(j, 'text');
  }

  private async readJson(j: ImportJob): Promise<ImportResult> {
    const { sql, readers } = this.d;
    if (j.bytes <= this.L.jsonParseBytes && !(await pageCount(sql, j.id))) {
      await updateJob(sql, j.id, { status: 'reading', pages_total: 1 }, this.d.now());
      let json: unknown = undefined;
      try {
        json = JSON.parse(new TextDecoder('utf-8').decode(await readers.readBytes(j.file!)));
      } catch {}
      if (json !== undefined) {
        await this.breathe(j.id);
        await updateJob(sql, j.id, { status: 'saving' }, this.d.now());
        const r = await this.d.importRecords(j.person_id, json).catch(() => null);
        if (r && r.added + r.known > 0) {
          await updateJob(sql, j.id, { pages_done: 1 }, this.d.now());
          if (r.added) this.touched.add(j.person_id);
          return { added: r.added, known: r.known };
        }
      }
    }
    // Not a hospital record file: keep it as words.
    return this.readText(j);
  }

  private async readText(j: ImportJob): Promise<ImportResult> {
    const { sql, readers } = this.d;
    const piece = this.L.textPieceBytes;
    const total = Math.max(1, Math.ceil(j.bytes / piece));
    await updateJob(sql, j.id, { status: 'reading', pages_total: total }, this.d.now());
    let page = await pageCount(sql, j.id);
    let offset = page ? j.cursor : 0;
    for (;;) {
      this.live = { jobId: j.id, phase: 'text', page: Math.min(page + 1, total), total };
      const r = await readers.readTextPiece(j.file!, offset, piece);
      const moved = r.next > offset;
      await sql.tx(async () => {
        if (r.text) await putPage(sql, j.id, page, 'text', r.text);
        await this.notePage(j, r.text, { cursor: r.next, pages_done: Math.min(page + 1, total), pages_total: Math.max(total, page + 1) });
      });
      if (r.text) page++;
      offset = r.next;
      if (r.end || !moved) break;
      await this.breathe(j.id);
    }
    return this.save(j, 'text');
  }

  private async readPhoto(j: ImportJob): Promise<ImportResult> {
    const { sql, readers } = this.d;
    await updateJob(sql, j.id, { status: 'reading', pages_total: 1 }, this.d.now());
    this.live = { jobId: j.id, phase: 'ocr', page: 1, total: 1 };
    const text = (await readers.ocrImage(j.file!).catch(() => null))?.trim() ?? null;
    await this.breathe(j.id);
    await updateJob(sql, j.id, { status: 'saving', pages_done: 1 }, this.d.now());
    const sensitive = this.d.isSensitive(j.name) || (!!text && text.split('\n').some((l) => this.d.isSensitive(l)));
    const label = j.name.replace(/\.[a-z0-9]{2,5}$/i, '');
    const id = await this.d.keepPhoto(j.person_id, j.file!, label, sensitive).catch(() => null);
    if (!id) throw new Fail('save_failed');
    this.touched.add(j.person_id);
    if (text == null) return { docIds: [id], photoNoOcr: true };
    if (wordChars(text) >= 20) await this.d.setDocText(id, text).catch(() => {});
    return { docIds: [id] };
  }

  /**
   * Save the pages as ONE document. PDF pages are joined with a form feed, so the knowledge base's
   * passages keep their page numbers. A long file's words are handed over in parts of at most
   * docChars (read from import_pages a few pages at a time, never all at once); joined, the parts are
   * the whole text. Over docMaxChars in all, the file is refused as too big.
   */
  private async save(j: ImportJob, join: 'pdf' | 'text'): Promise<ImportResult> {
    const { sql } = this.d;
    await updateJob(sql, j.id, { status: 'saving' }, this.d.now());
    this.live = { jobId: j.id, phase: 'save', page: 0, total: 0 };
    this.emit(true);
    // Sizes only, from page lengths.
    const lens = await sql.all<{ page: number; n: number; w: number }>(
      "SELECT page, length(text) AS n, CASE WHEN length(trim(text)) > 0 THEN 1 ELSE 0 END AS w FROM import_pages WHERE job_id = ? ORDER BY page",
      j.id,
    );
    if (!lens.some((r) => r.w)) throw new Fail('empty');
    const cur = await getJob(sql, j.id);
    if (!cur?.healthy && !cur?.force) throw new Fail('not_health');
    const chars = lens.reduce((a, r) => a + r.n + 2, 0);
    if (chars > this.L.docMaxChars) throw new Fail('too_big', String(this.L.docMaxChars));
    const sensitive = !!cur.sensitive || this.d.isSensitive(j.name);
    const title = j.name.replace(/\.[a-z0-9]{2,5}$/i, '');
    const N = lens.length ? lens[lens.length - 1].page + 1 : 0;
    // A lab report is short: look at it whole when it fits in one part.
    let lab = false;
    if (chars <= this.L.docChars) {
      let head = '';
      for await (const p of this.pieces(j.id, join, 50)) head += p.text;
      lab = this.d.isLab(head.trim().slice(0, 200_000));
    }
    let r: { id: string; existed: boolean };
    try {
      r = await this.d.saveDocument({
        personId: j.person_id,
        parts: this.parts(j.id, join, N),
        title,
        subkind: lab ? 'lab_report' : j.kind === 'pdf' ? 'pdf' : 'other',
        mime: j.mime,
        pageCount: join === 'pdf' ? N : null,
        sensitive,
      });
    } catch (e) {
      if (e instanceof Fail) throw e;
      throw new Fail('save_failed', e instanceof Error ? e.message.slice(0, 120) : undefined);
    }
    if (!r.existed) this.touched.add(j.person_id);
    const out: ImportResult = { docIds: [r.id] };
    if (r.existed) out.sameText = true;
    if (lab) out.lab = true;
    return out;
  }

  /** The file's words page by page, as they are joined into the document (no trimming). */
  private async *pieces(jobId: string, join: 'pdf' | 'text', batch: number): AsyncGenerator<{ page: number; text: string }> {
    let first = true;
    for await (const p of pageTexts(this.d.sql, jobId, batch)) {
      if (join === 'pdf') {
        // A page with no words keeps its place with a page line (a bare form feed at the start or end would be trimmed away).
        const body = p.text.trim() ? p.text : `--- Page ${p.page + 1} ---`;
        yield { page: p.page + 1, text: first ? body : '\n\f' + body };
      } else yield { page: p.page + 1, text: p.text };
      first = false;
    }
  }

  /**
   * The whole text in parts of at most docChars, cut at a line end where there is one. The start of
   * the first part and the end of the last are trimmed (as a single saved text is). Pages (PDFs) say
   * where each part starts and ends.
   */
  private async *parts(jobId: string, join: 'pdf' | 'text', total: number): AsyncGenerator<SavePart> {
    const max = Math.max(1, this.L.docChars);
    const pdf = join === 'pdf';
    let buf = '';
    // Where each page starts inside buf.
    let marks: { at: number; page: number }[] = [];
    let held: SavePart | null = null;
    let started = false;
    let done = 0;
    const pageAt = (at: number) => {
      let pg = marks[0]?.page ?? null;
      for (const m of marks) if (m.at <= at) pg = m.page;
      return pg;
    };
    const cut = (n: number): SavePart => {
      const part = { text: buf.slice(0, n), pageFrom: pdf ? pageAt(0) : null, pageTo: pdf ? pageAt(Math.max(0, n - 1)) : null };
      buf = buf.slice(n);
      marks = marks.filter((m) => m.at >= n).map((m) => ({ at: m.at - n, page: m.page }));
      if (pdf && part.pageTo != null && (!marks.length || marks[0].at > 0)) marks.unshift({ at: 0, page: part.pageTo });
      return part;
    };
    for await (const p of this.pieces(jobId, join, pdf ? 50 : 2)) {
      let text = p.text;
      if (!started) {
        text = text.trimStart();
        if (!text) continue;
        started = true;
      }
      marks.push({ at: buf.length, page: p.page });
      buf += text;
      while (buf.length > max) {
        const nl = buf.lastIndexOf('\n', max);
        const part = cut(nl > max / 2 ? nl + 1 : max);
        if (held) yield held;
        held = part;
      }
      done++;
      this.live = { jobId, phase: 'save', page: Math.min(done, total), total };
      this.emit();
    }
    if (buf) {
      const part = cut(buf.length);
      if (held) yield held;
      held = part;
    }
    if (held) {
      held.text = held.text.trimEnd();
      if (held.text) yield held;
    }
  }

  private deleteFile(uri: string) {
    try {
      this.d.deleteFile?.(uri);
    } catch {}
  }
}

export { parseResult };
