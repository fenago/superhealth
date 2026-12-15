/**
 * The knowledge base on the phone: the same code as the Mac tests (build.ts, write.ts, search.ts) over
 * the app's encrypted SQLite (expo-sqlite, SQLCipher, FTS5). It is brought up to date from the records
 * when they change (a signature of every table's row count and newest change), and EmbeddingGemma's
 * meaning-numbers are added in the background once the model is on the phone.
 *
 * At scale (thousands of documents, a 1,000-page export, a bulk import):
 * - Only what changed is read again and saved (write.ts syncKb): a few new documents re-index just those.
 * - Building gives the JS thread back every ~16 ms and saves in batched transactions, so the screen keeps
 *   moving and the records' own writes are not held up.
 * - Progress for a status line: `onKbProgress(fn)` ("Getting your records ready to search (1,240 of
 *   3,000)"), and `kbStatus.progress` for whoever looks later.
 * - A bulk import holds rebuilds until it is done: `kbBatch(person, fn)`, or `pauseKb()` … `resumeKb()`.
 *   While held, Ask uses the knowledge base as it was; one rebuild runs when the hold ends.
 */
import { getDB } from '@/lib/db';
import { transaction } from '@/lib/repo/base';
import { loadSnapshot } from '@/lib/graph/store';
import { fullDocumentTexts } from '@/lib/repo/records';
import { deviceEmbedder, embedderDownloaded } from '@/lib/graph/device-embedder';
import { DIM, docText, fit, queryText } from '@/lib/graph/vectors';
import type { KbCache } from './build';
import { AppState } from 'react-native';
import { forgetVectors, searchKb, type KbResult } from './search';
import { dropPerson, ensureKb, type Sql } from './store';
import { embedKb, snapshotSig, syncKb, type KbEmbedder } from './write';

export { snapshotSig };

let phone: { db: object; sql: Sql } | null = null;
/** The app database as the knowledge base's Sql (null on web). One per database, so caches can key on it. */
export function phoneSql(): Sql | null {
  const d = getDB();
  if (!d) return null;
  if (phone?.db === d) return phone.sql;
  // Writes go through the records' write queue, so the two never start a transaction inside each other.
  let depth = 0;
  const one = <T>(f: () => Promise<T>) => (depth ? f() : transaction(f));
  const sql: Sql = {
    all: (q, ...p) => d.getAllAsync(q, ...(p as never[])) as never,
    run: (q, ...p) => one(async () => void (await d.runAsync(q, ...(p as never[])))),
    exec: (q) => one(() => d.execAsync(q)),
    tx: (f) =>
      one(async () => {
        depth++;
        try {
          await f();
        } finally {
          depth--;
        }
      }),
  };
  phone = { db: d, sql };
  if (!listening) {
    listening = true;
    AppState.addEventListener('change', (st) => st === 'background' && dropKbMemory());
  }
  return sql;
}
let listening = false;

/**
 * Let go of what the knowledge base keeps in memory (the names found in each passage, the vectors):
 * about 1 MB per 1,500 passages each, 30–40 MB for a person with 40,000. Done when the app goes to the
 * background; both are read again from the database when needed.
 */
export function dropKbMemory() {
  memo = null;
  if (phone) forgetVectors(phone.sql);
}

/**
 * How far getting a person's records ready to search is. `building`: records and documents read (done of
 * total); `saving`: changed rows saved (done of total); then `done` (or `failed`, with kbStatus.lastError).
 */
export type KbProgress = { person: string; phase: 'building' | 'saving' | 'done' | 'failed'; done: number; total: number };
const listeners = new Set<(p: KbProgress) => void>();
/** Hear progress (for "Getting your records ready to search (1,240 of 3,000)"). Returns: stop hearing. */
export function onKbProgress(fn: (p: KbProgress) => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
function emit(p: KbProgress) {
  kbStatus.progress = p.phase === 'done' || p.phase === 'failed' ? null : p;
  for (const l of listeners)
    try {
      l(p);
    } catch {
      // A screen's listener never stops the build.
    }
}

let holds = 0;
const held = new Set<string>();
/** Hold rebuilds (a bulk import is writing many rows). Counted: each pauseKb needs one resumeKb. */
export function pauseKb() {
  holds++;
  kbStatus.paused = true;
}
/** End one hold; when none is left, each person asked for while held is brought up to date once. */
export function resumeKb() {
  holds = Math.max(0, holds - 1);
  if (holds) return;
  kbStatus.paused = false;
  const people = [...held];
  held.clear();
  // A build that started before the hold read the rows from before it: wait for it, then check again.
  for (const p of people)
    void (building.get(p) ?? Promise.resolve(true))
      .catch(() => false)
      .then(() => ensurePersonKb(p))
      .catch(() => {});
}
/**
 * Run `fn` (a bulk import) with rebuilds held, then bring `person`'s knowledge base up to date once
 * (null: only the people asked for while held).
 */
export async function kbBatch<T>(person: string | null, fn: () => Promise<T>): Promise<T> {
  pauseKb();
  if (person) held.add(person);
  try {
    return await fn();
  } finally {
    resumeKb();
  }
}

/** The last build's cache (the names found in each passage), for the last person built: one at a time. */
let memo: { person: string; cache: KbCache } | null = null;
/** About 10 MB of names found; above it the next change reads them back from the database (a little slower). */
const MEMO_MAX_PASSAGES = 15_000;
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

const building = new Map<string, Promise<boolean>>();
/** Bring one person's knowledge base up to date. True when it is ready (while held: when one exists). */
export function ensurePersonKb(person: string): Promise<boolean> {
  const running = building.get(person);
  if (running) return running;
  const job = (async () => {
    const sql = phoneSql();
    if (!sql) return false;
    await ensureKb(sql);
    const have = await sql.all<{ sig: string; state: string }>('SELECT sig, state FROM kb_meta WHERE person_id = ?', person);
    if (holds) {
      held.add(person);
      return have[0]?.state === 'ok';
    }
    const snap = await loadSnapshot(person);
    const sig = snapshotSig(snap);
    if (have[0]?.sig !== sig || have[0]?.state !== 'ok') {
      const t0 = Date.now();
      // A long file keeps its text in parts; the knowledge base reads all of it (part by part), only when rebuilding.
      await fullDocumentTexts(person, (snap.documents ?? []) as { id?: unknown; extracted_text?: unknown }[]);
      try {
        const r = await syncKb(sql, snap, person, {
          sig,
          cache: memo?.person === person ? memo.cache : null,
          tick,
          sliceMs: 16,
          onProgress: (s) => emit({ person, ...s }),
        });
        // Kept for the next change while the app is open, unless it is big (then read back from the database).
        memo = r.kb.passages.length <= MEMO_MAX_PASSAGES ? { person, cache: { nameSig: r.kb.cache.nameSig, found: r.kb.cache.found } } : null;
        kbStatus.lastBuildMs = Date.now() - t0;
        kbStatus.lastBuild = { sources: r.kb.sources.length, passages: r.kb.passages.length, saved: r.write.inserted, deleted: r.write.deleted, reused: r.reused, full: r.full, buildMs: r.buildMs, writeMs: r.writeMs };
        if (__DEV__) console.log(`[kb] ${r.full ? 'built' : 'updated'}: ${r.kb.sources.length} sources, ${r.kb.passages.length} passages (${r.write.passages} saved, ${r.reused} reused), ${r.write.inserted} rows written, ${r.write.deleted} deleted; build ${r.buildMs} ms, save ${r.writeMs} ms`);
      } catch (e) {
        kbStatus.lastError = e instanceof Error ? e.message : String(e);
        emit({ person, phase: 'failed', done: 0, total: 0 });
        throw e;
      }
    }
    // Meaning-numbers in the background, never holding up an answer.
    void embedInBackground(person);
    return true;
  })().finally(() => building.delete(person));
  building.set(person, job);
  return job;
}

let embedding = false;
async function embedInBackground(person: string) {
  if (embedding || holds || !(await embedderDownloaded())) return;
  embedding = true;
  try {
    const e = await phoneEmbedder();
    const sql = phoneSql();
    if (e && sql) await embedKb(sql, person, e, { stop: () => holds > 0 });
  } catch {
    // The words-and-links search works without them; the next ask tries again.
  } finally {
    embedding = false;
  }
}

let cached: KbEmbedder | null = null;
export async function phoneEmbedder(): Promise<KbEmbedder | null> {
  if (cached) return cached;
  if (!(await embedderDownloaded())) return null;
  const e = await deviceEmbedder();
  if (!e) return null;
  cached = {
    model: `${e.model}@${DIM}`,
    dim: DIM,
    embedDocs: async (texts) => (await e.embed(texts.map((t) => (t.startsWith('title: ') ? t : docText('none', t))))).map((v) => fit(v, DIM)),
    embedQuery: async (q) => fit((await e.embed([queryText(q)]))[0], DIM),
  };
  return cached;
}

/**
 * Search one person's knowledge base (brought up to date first if their records changed). Null when it is
 * not available, or still being built after `waitMs` (the answer then uses the records directly).
 */
export async function kbSearch(person: string, question: string, opts: { cloud?: boolean; k?: number; waitMs?: number } = {}): Promise<KbResult | null> {
  const sql = phoneSql();
  if (!sql) {
    kbStatus.lastError = 'no database';
    if (__DEV__) console.warn('[kb] no database yet');
    return null;
  }
  try {
    const ready = await Promise.race([ensurePersonKb(person), new Promise<false>((r) => setTimeout(() => r(false), opts.waitMs ?? 4000))]);
    if (!ready) {
      if (__DEV__) console.log('[kb] still building; this answer uses the records directly');
      return null;
    }
    const hasVec = await sql.all<{ n: number }>('SELECT count(*) AS n FROM (SELECT 1 FROM kb_vectors WHERE person_id = ? LIMIT 1)', person);
    const embedder = hasVec[0]?.n ? await phoneEmbedder() : null;
    const r = await searchKb(sql, { person, question, today: new Date().toISOString().slice(0, 10), cloud: opts.cloud, embedder, k: opts.k });
    kbStatus.lastError = null;
    kbStatus.lastSearchMs = r.timing.total;
    if (__DEV__) console.log(`[kb] "${question.slice(0, 40)}": ${r.hits.length} hits in ${r.timing.total} ms${embedder ? ' (with meaning)' : ''}`);
    return r;
  } catch (e) {
    // The answer then uses the records directly; the reason is kept for the "what's happening" line.
    kbStatus.lastError = e instanceof Error ? e.message : String(e);
    if (__DEV__) console.warn('[kb] search failed:', kbStatus.lastError);
    return null;
  }
}

/** What the knowledge base last did on this phone: for status lines and bug reports (no health data). */
export const kbStatus: {
  lastError: string | null;
  lastSearchMs: number | null;
  lastBuildMs: number | null;
  /** The last bring-up-to-date: how much was read, reused and written. */
  lastBuild: { sources: number; passages: number; saved: number; deleted: number; reused: number; full: boolean; buildMs: number; writeMs: number } | null;
  /** A build or save in progress (null when none). */
  progress: KbProgress | null;
  /** Rebuilds held by a bulk import (pauseKb / kbBatch). */
  paused: boolean;
} = { lastError: null, lastSearchMs: null, lastBuildMs: null, lastBuild: null, progress: null, paused: false };

/** One passage with where it sits in its source, to show the page with the line highlighted. */
export async function kbPassage(id: string): Promise<{ text: string; page: number | null; start: number; end: number; source: string } | null> {
  const sql = phoneSql();
  if (!sql) return null;
  const r = await sql.all<{ text: string; page: number | null; pos_start: number; pos_end: number; ref: string }>('SELECT p.text, p.page, p.pos_start, p.pos_end, s.ref FROM kb_passages p JOIN kb_sources s ON s.id = p.source_id WHERE p.id = ?', id).catch(() => []);
  return r[0] ? { text: r[0].text, page: r[0].page, start: r[0].pos_start, end: r[0].pos_end, source: r[0].ref } : null;
}

/** Forget one person's knowledge base (when their records are erased). */
export async function dropPersonKb(person: string) {
  const sql = phoneSql();
  if (!sql) return;
  await ensureKb(sql);
  await dropPerson(sql, person);
  if (memo?.person === person) memo = null;
}
