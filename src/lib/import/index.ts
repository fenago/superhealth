/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Bulk import on the phone: the runner (runner.ts) wired to the app's encrypted database, the file
 * system (expo-file-system v58 File API), the readers (readers.ts) and the existing save paths.
 *
 * - enqueueFiles: copies each picked file out of the cache (the system may empty the cache) into
 *   Documents/imports/, hashes it (same file twice → skipped), and adds it to the queue.
 * - resumeImports: once per launch: clears old finished rows, deletes copies nothing points at, and
 *   picks up any file that was mid-way when the app closed.
 * - useImports: the list and progress, for the Importing screen and the line on Home.
 * Nothing leaves the phone, and no AI is used.
 */
import { useEffect, useState } from 'react';

import { importKind } from './detect';
import { IMPORT_LIMITS } from './limits';
import { importFileUri, phoneReaders } from './readers';
import { ImportRunner, type AddResult, type ImportSnapshot } from './runner';
import { keptFiles, type Sql } from './store';

export { IMPORT_LIMITS, scannedMinutes, scanSecondsFor, ScanPace } from './limits';
export { sizeWords, PICK_TYPES } from './detect';
export type { ImportSnapshot, LiveProgress } from './runner';
export type { ImportJob, ImportError, ImportStatus, ImportResult } from './store';
export { parseResult, isActive } from './store';
export { importFileUri } from './readers';

/** The app database as the small Sql interface (null on web): the graph's adapter, writes through the records' write queue. */
function phoneSql(): Sql | null {
  return (require('@/lib/health-graph/runtime') as typeof import('@/lib/health-graph/runtime')).graphSql();
}

// ---------- the import's runs in the graph history (health-graph/runs.ts) ----------
type OpenRun = import('@/lib/health-graph/runs').OpenRun;
/** One 'import' run per person per batch, started when the batch first saves for them. */
const runs = new Map<string, Promise<OpenRun | null>>();
/** Counts per person in this batch (a big import also gets the graph doctor). */
const counts = new Map<string, { docs: number; records: number }>();
/** A batch this big (documents + records) gets the graph doctor in the background afterwards. */
const BIG_IMPORT = 10;
function runFor(person: string): Promise<OpenRun | null> {
  let r = runs.get(person);
  if (!r) {
    r = (async () => {
      try {
        const { graphRuntime } = require('@/lib/health-graph/runtime') as typeof import('@/lib/health-graph/runtime');
        const { openRun } = require('@/lib/health-graph/runs') as typeof import('@/lib/health-graph/runs');
        return await openRun((await graphRuntime(person)).history, person, 'import', 'bulk-import');
      } catch {
        return null; // the import never waits on the history
      }
    })();
    runs.set(person, r);
  }
  return r;
}
async function noteSaved(person: string, o: { doc?: string | null; source?: string; records?: number }) {
  const c = counts.get(person) ?? { docs: 0, records: 0 };
  if (o.doc) c.docs++;
  c.records += o.records ?? 0;
  counts.set(person, c);
  const r = await runFor(person);
  if (!r) return;
  if (o.doc) r.docs.add(o.doc);
  if (o.source) r.sources.add(o.source);
}
/** The batch is done: tag each run's provenance and finish it; a big one gets the graph doctor. */
async function closeRuns() {
  const all = [...runs.entries()];
  runs.clear();
  const done = new Map(counts);
  counts.clear();
  for (const [person, p] of all) {
    const r = await p;
    if (r) {
      try {
        const { graphRuntime } = require('@/lib/health-graph/runtime') as typeof import('@/lib/health-graph/runtime');
        const { closeRun } = require('@/lib/health-graph/runs') as typeof import('@/lib/health-graph/runs');
        const rt = await graphRuntime(person);
        const c = done.get(person);
        await closeRun(rt.sql, rt.history, r, { documents_saved: c?.docs ?? 0, records: c?.records ?? 0 });
      } catch {}
    }
    const c = done.get(person);
    if (c && c.docs + c.records >= BIG_IMPORT) {
      try {
        void (require('@/lib/graph-tools/doctor') as typeof import('@/lib/graph-tools/doctor')).runDoctorInBackground(person).catch(() => {});
      } catch {}
    }
  }
}

const fs = () => require('expo-file-system') as typeof import('expo-file-system');

function importDir() {
  const { Directory, Paths } = fs();
  const dir = new Directory(Paths.document, 'imports');
  dir.create({ intermediates: true, idempotent: true });
  return dir;
}

let runner: ImportRunner | null = null;
/** The one runner (null on web, or before the database is open). */
export function importRunner(): ImportRunner | null {
  if (runner) return runner;
  const sql = phoneSql();
  if (!sql) return null;
  runner = new ImportRunner({
    sql,
    readers: phoneReaders(),
    now: () => Date.now(),
    pause: (ms) => new Promise((r) => setTimeout(r, ms)),
    isBusy: () => {
      try {
        return (require('@/lib/ai') as typeof import('@/lib/ai')).aiBusyNow();
      } catch {
        return false;
      }
    },
    async saveDocument(d) {
      const repo = require('@/lib/repo') as typeof import('@/lib/repo');
      const saved = await repo.saveLongDocument(d.personId, {
        subkind: d.subkind,
        origin: 'files',
        title: d.title,
        mime: d.mime ?? 'text/plain',
        pageCount: d.pageCount,
        sensitive: d.sensitive,
        source: 'other',
        extractState: 'pending',
      }, d.parts);
      if (!saved.existed) await noteSaved(d.personId, { doc: saved.id });
      return saved;
    },
    importRecords: async (personId, json) => {
      const { importRecords } = require('@/lib/records-import') as typeof import('@/lib/records-import');
      const r = await importRecords(personId, json);
      // A records file's rows carry source 'health_records' (records-import.ts): the run takes those.
      await noteSaved(personId, { source: 'health_records', records: r.added });
      return { added: r.added, known: r.known };
    },
    async keepPhoto(personId, uri, label, sensitive) {
      const { keepPhoto } = require('@/lib/snap-store') as typeof import('@/lib/snap-store');
      const docId = (await keepPhoto(personId, importFileUri(uri), 'other', label.slice(0, 180), sensitive, 'import')).docId;
      await noteSaved(personId, { doc: docId });
      return docId;
    },
    async setDocText(docId, text) {
      const repo = require('@/lib/repo') as typeof import('@/lib/repo');
      await repo.setExtractState(docId, 'done', text);
    },
    isLab: (text) => (require('@/lib/add-record') as typeof import('@/lib/add-record')).routeForText(text) === 'lab',
    isSensitive: (line) => (require('@/lib/sensitive') as typeof import('@/lib/sensitive')).isSensitiveName(line),
    deleteFile: (uri) => {
      const f = new (fs().File)(importFileUri(uri));
      if (f.exists) f.delete();
    },
    // While files are read, the knowledge base is not rebuilt after each one (it would redo the same work
    // dozens of times); once the queue is quiet it is brought up to date one time per person.
    onStart: () => {
      try {
        (require('@/lib/kb/phone') as typeof import('@/lib/kb/phone')).pauseKb();
      } catch {}
    },
    onIdle: (people) => {
      try {
        (require('@/lib/kb/phone') as typeof import('@/lib/kb/phone')).resumeKb();
      } catch {}
      // The batch's runs are finished (their provenance tagged) before the rebuild reads the rows.
      void closeRuns().catch(() => {});
      for (const p of people) {
        try {
          (require('@/lib/kb/phone') as typeof import('@/lib/kb/phone')).ensurePersonKb(p).catch(() => {});
          (require('@/lib/graph') as typeof import('@/lib/graph')).ingestFacts([], 'document', p).catch(() => {});
        } catch {}
      }
      // A batch of files changed many rows: refresh SQLite's statistics (repo/db-care.ts; cheap, never throws).
      if (people.length) void (require('@/lib/repo/db-care') as typeof import('@/lib/repo/db-care')).optimizeNow();
    },
  });
  return runner;
}

export type PickedFile = { uri: string; name?: string | null; mimeType?: string | null; size?: number | null };

/**
 * Add picked files to the queue: copy each one out of the cache, hash it, and start reading.
 * Files past the batch limit are not added (`over`).
 */
export async function enqueueFiles(personId: string, files: PickedFile[]): Promise<AddResult | null> {
  const r = importRunner();
  if (!r) return null;
  const { File } = fs();
  const { randomUUID } = require('expo-crypto') as typeof import('expo-crypto');
  const dir = importDir();
  const batchId = randomUUID();
  const items = [];
  for (const [i, f] of files.entries()) {
    const id = randomUUID();
    const name = (f.name || `file ${i + 1}`).slice(0, 200);
    if (i >= IMPORT_LIMITS.filesPerBatch) {
      items.push({ id, name, mime: f.mimeType ?? null, bytes: f.size ?? 0, hash: null, file: null, kind: 'other' as const });
      continue;
    }
    const src = new File(f.uri);
    let head: Uint8Array | null = null;
    try {
      const h = src.open();
      try {
        head = h.readBytesSync(8);
      } finally {
        h.close();
      }
    } catch {}
    const kind = importKind(name, f.mimeType, head);
    const bytes = f.size ?? src.size ?? 0;
    const hash = await src.digest('SHA-256').catch(() => null);
    const ext = (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? 'bin').toLowerCase();
    const kept = new File(dir, `${id}.${ext}`);
    let file: string | null = null;
    try {
      // Move out of the cache (no second copy on a nearly full phone); copy if moving isn't allowed.
      try {
        await src.move(kept);
      } catch {
        await src.copy(kept);
      }
      file = `imports/${id}.${ext}`;
    } catch {}
    items.push({ id, name, mime: f.mimeType ?? null, bytes, hash, file, kind });
  }
  return r.add(personId, batchId, items);
}

let resumed = false;
/** Once per launch: tidy up, then pick up where the queue stopped. */
export async function resumeImports() {
  if (resumed) return;
  const r = importRunner();
  if (!r) return;
  resumed = true;
  try {
    await r.clearFinished(undefined, IMPORT_LIMITS.keepFinishedDays * 24 * 3600 * 1000);
    const sql = phoneSql();
    if (sql) {
      // Compared by file name (a job's id), never by full path: paths can change between app installs.
      const base = (u: string) => decodeURIComponent(u.split('/').pop() ?? '');
      const keep = new Set([...(await keptFiles(sql))].map(base));
      const dir = new (fs().Directory)(fs().Paths.document, 'imports');
      if (dir.exists) for (const f of dir.list()) if (f instanceof fs().File && !keep.has(base(f.uri))) f.delete();
    }
  } catch {}
  void r.start();
}

export const stopImport = (jobId: string) => importRunner()?.stop(jobId);
export const stopAllImports = (personId?: string) => importRunner()?.stopAll(personId);
export const retryImport = (jobId: string, force = false) => importRunner()?.retry(jobId, force);
export const clearFinishedImports = (personId?: string) => importRunner()?.clearFinished(personId);

/** The queue's list and progress, live. null until loaded (or on web). */
export function useImports(): ImportSnapshot | null {
  const [s, setS] = useState<ImportSnapshot | null>(null);
  useEffect(() => {
    const r = importRunner();
    if (!r) return;
    return r.subscribe(setS);
  }, []);
  return s;
}
