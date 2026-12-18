/**
 * The bulk import queue, kept in the app's encrypted SQLite so it survives the app closing.
 *
 *   import_jobs   one row per picked file: its state, its progress and, when it fails, the real reason
 *   import_pages  the text of each page read so far, so a 500-page file picks up where it stopped
 *
 * Pure over the small `Sql` interface (the knowledge base's), so the same code runs on the phone and in
 * scripts/import-queue-selftest.ts with bun:sqlite. No health data is ever logged.
 */
import type { Bind, Sql } from '@/lib/kb/store';

export type { Bind, Sql };

export type ImportKind = 'pdf' | 'docx' | 'doc' | 'text' | 'json' | 'photo' | 'other';
export type ImportStatus = 'queued' | 'reading' | 'reading_pages' | 'saving' | 'done' | 'failed' | 'stopped' | 'duplicate';
/** Why a file could not be imported, in a code the screen turns into plain words and a next step. */
export type ImportError =
  | 'scanned_no_ocr' // scanned, and this phone can't read pictures of words
  | 'locked' // a PDF with a password
  | 'too_big' // over the size limit for its kind
  | 'too_many_pages' // over the page limit
  | 'not_health' // no health words at all
  | 'empty' // no words found
  | 'unreadable' // damaged, or not a type we read
  | 'old_word' // .doc (Word 97)
  | 'file_gone' // the kept copy is missing
  | 'save_failed'; // the database said no

export const ACTIVE: ImportStatus[] = ['queued', 'reading', 'reading_pages', 'saving'];
export const FINISHED: ImportStatus[] = ['done', 'failed', 'stopped', 'duplicate'];
export const isActive = (s: ImportStatus) => ACTIVE.includes(s);

/** What a finished file turned into. */
export type ImportResult = {
  /** Saved documents (one, or several parts for a very long file). */
  docIds?: string[];
  /** Same words were already saved: no new document. */
  sameText?: boolean;
  /** Looks like a lab report: offer the lab reader to check and save its results. */
  lab?: boolean;
  /** Hospital record file: records added as suggestions. */
  added?: number;
  known?: number;
  /** Scanned pages left out because of the per-file limit. */
  ocrCapped?: number;
  /** Scanned pages left out because this phone can't read pictures of words (the rest was saved). */
  noOcrPages?: number;
  /** A photo kept, but its words could not be read on this phone. */
  photoNoOcr?: boolean;
};

export type ImportJob = {
  id: string;
  person_id: string;
  batch_id: string;
  seq: number;
  name: string;
  kind: ImportKind;
  mime: string | null;
  bytes: number;
  hash: string | null;
  file: string | null;
  status: ImportStatus;
  pages_total: number;
  pages_done: number;
  scanned_pages: number;
  scanned_done: number;
  cursor: number;
  sensitive: number;
  healthy: number;
  force: number;
  error: ImportError | null;
  error_detail: string | null;
  dup_of: string | null;
  result: string | null;
  cleared: number;
  created_at: number;
  updated_at: number;
};

export const IMPORT_DDL = `
CREATE TABLE IF NOT EXISTS import_jobs (
  id TEXT PRIMARY KEY NOT NULL,
  person_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  mime TEXT,
  bytes INTEGER NOT NULL DEFAULT 0,
  hash TEXT,
  file TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  pages_total INTEGER NOT NULL DEFAULT 0,
  pages_done INTEGER NOT NULL DEFAULT 0,
  scanned_pages INTEGER NOT NULL DEFAULT 0,
  scanned_done INTEGER NOT NULL DEFAULT 0,
  cursor INTEGER NOT NULL DEFAULT 0,
  sensitive INTEGER NOT NULL DEFAULT 0,
  healthy INTEGER NOT NULL DEFAULT 0,
  force INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  error_detail TEXT,
  dup_of TEXT,
  result TEXT,
  cleared INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS import_jobs_queue ON import_jobs (status, created_at, seq);
CREATE INDEX IF NOT EXISTS import_jobs_hash ON import_jobs (person_id, hash);
CREATE TABLE IF NOT EXISTS import_pages (
  job_id TEXT NOT NULL,
  page INTEGER NOT NULL,
  how TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (job_id, page)
);
`;

/** How a page was read: its own text, OCR, waiting for OCR, or left out (no OCR on this phone, or over the limit). */
export type PageHow = 'text' | 'ocr' | 'scan' | 'skipped';

const made = new WeakSet<Sql>();
export async function ensureImportTables(sql: Sql) {
  if (made.has(sql)) return;
  await sql.exec(IMPORT_DDL);
  made.add(sql);
}

const COLS = 'id, person_id, batch_id, seq, name, kind, mime, bytes, hash, file, status, pages_total, pages_done, scanned_pages, scanned_done, cursor, sensitive, healthy, force, error, error_detail, dup_of, result, cleared, created_at, updated_at';

export async function getJob(sql: Sql, id: string): Promise<ImportJob | null> {
  return (await sql.all<ImportJob>(`SELECT ${COLS} FROM import_jobs WHERE id = ?`, id))[0] ?? null;
}

/** Jobs on the Importing list (not cleared), oldest first. */
export async function listJobs(sql: Sql, personId?: string): Promise<ImportJob[]> {
  return personId
    ? sql.all<ImportJob>(`SELECT ${COLS} FROM import_jobs WHERE cleared = 0 AND person_id = ? ORDER BY created_at, seq`, personId)
    : sql.all<ImportJob>(`SELECT ${COLS} FROM import_jobs WHERE cleared = 0 ORDER BY created_at, seq`);
}

/** The next job to work on: one already started (it resumes at pages_done), else the oldest waiting. */
export async function nextJob(sql: Sql): Promise<ImportJob | null> {
  const rows = await sql.all<ImportJob>(
    `SELECT ${COLS} FROM import_jobs WHERE status IN ('reading','reading_pages','saving','queued')
     ORDER BY CASE status WHEN 'queued' THEN 1 ELSE 0 END, created_at, seq LIMIT 1`,
  );
  return rows[0] ?? null;
}

export async function updateJob(sql: Sql, id: string, patch: Partial<Omit<ImportJob, 'id'>>, at: number) {
  const keys = Object.keys(patch) as (keyof typeof patch)[];
  if (!keys.length) return;
  await sql.run(`UPDATE import_jobs SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map((k) => (patch[k] ?? null) as Bind), at, id);
}

export type NewJob = { id: string; personId: string; batchId: string; seq: number; name: string; kind: ImportKind; mime: string | null; bytes: number; hash: string | null; file: string | null };

/**
 * Add one file. The same file (same bytes) already added for this person, and not stopped or failed,
 * is not read again: it gets status 'duplicate' with dup_of set to the first one.
 */
export async function addJob(sql: Sql, j: NewJob, at: number, failNow?: { error: ImportError; detail?: string }): Promise<ImportJob> {
  let dup: ImportJob | null = null;
  if (j.hash && !failNow) {
    dup =
      (
        await sql.all<ImportJob>(
          `SELECT ${COLS} FROM import_jobs WHERE person_id = ? AND hash = ? AND status IN ('queued','reading','reading_pages','saving','done','duplicate') ORDER BY created_at LIMIT 1`,
          j.personId,
          j.hash,
        )
      )[0] ?? null;
  }
  const status: ImportStatus = failNow ? 'failed' : dup ? 'duplicate' : 'queued';
  await sql.run(
    `INSERT INTO import_jobs (id, person_id, batch_id, seq, name, kind, mime, bytes, hash, file, status, error, error_detail, dup_of, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    j.id,
    j.personId,
    j.batchId,
    j.seq,
    j.name.slice(0, 200),
    j.kind,
    j.mime,
    j.bytes,
    j.hash,
    dup || failNow ? null : j.file,
    status,
    failNow?.error ?? null,
    failNow?.detail ?? null,
    dup ? (dup.dup_of ?? dup.id) : null,
    at,
    at,
  );
  return (await getJob(sql, j.id))!;
}

/* ---------------- pages ---------------- */

export async function putPage(sql: Sql, jobId: string, page: number, how: PageHow, text: string) {
  await sql.run('INSERT OR REPLACE INTO import_pages (job_id, page, how, text) VALUES (?, ?, ?, ?)', jobId, page, how, text);
}
export async function pageCount(sql: Sql, jobId: string): Promise<number> {
  return (await sql.all<{ n: number }>('SELECT count(*) AS n FROM import_pages WHERE job_id = ?', jobId))[0]?.n ?? 0;
}
/** Pages still waiting for OCR, in order. */
export async function scanPages(sql: Sql, jobId: string): Promise<number[]> {
  return (await sql.all<{ page: number }>("SELECT page FROM import_pages WHERE job_id = ? AND how = 'scan' ORDER BY page", jobId)).map((r) => r.page);
}
export async function pageStats(sql: Sql, jobId: string): Promise<{ done: number; scan: number; ocr: number; skipped: number; total: number }> {
  const rows = await sql.all<{ how: PageHow; n: number }>('SELECT how, count(*) AS n FROM import_pages WHERE job_id = ? GROUP BY how', jobId);
  const n = (h: PageHow) => rows.find((r) => r.how === h)?.n ?? 0;
  return { done: n('text') + n('ocr') + n('skipped'), scan: n('scan'), ocr: n('ocr'), skipped: n('skipped'), total: rows.reduce((s, r) => s + r.n, 0) };
}
/** Page texts in order, a few at a time (a 2,000-page file is never one query result). */
export async function* pageTexts(sql: Sql, jobId: string, batch = 100, after = -1): AsyncGenerator<{ page: number; how: PageHow; text: string }> {
  let from = after;
  for (;;) {
    const rows = await sql.all<{ page: number; how: PageHow; text: string }>('SELECT page, how, text FROM import_pages WHERE job_id = ? AND page > ? ORDER BY page LIMIT ?', jobId, from, batch);
    if (!rows.length) return;
    for (const r of rows) yield r;
    from = rows[rows.length - 1].page;
  }
}
export async function dropPages(sql: Sql, jobId: string) {
  await sql.run('DELETE FROM import_pages WHERE job_id = ?', jobId);
}

/** Every job's kept-copy file names, to delete files no job points at any more. */
export async function keptFiles(sql: Sql): Promise<Set<string>> {
  return new Set((await sql.all<{ file: string }>('SELECT file FROM import_jobs WHERE file IS NOT NULL')).map((r) => r.file));
}

export const parseResult = (j: Pick<ImportJob, 'result'>): ImportResult => {
  try {
    return j.result ? (JSON.parse(j.result) as ImportResult) : {};
  } catch {
    return {};
  }
};
