/**
 * Saving the knowledge base: now the pocket-graph store (graph-db-v3.md §1a), pg_* tables, saved by
 * difference with the change log, and meaning-numbers kept per passage text in pg_vectors. These are the
 * older names, kept for one release so callers keep working; new code calls `syncGraph` and `embedPassages`
 * (pocket-graph/store) with the health plug-in directly.
 */
import { detailFrom } from '@/lib/graph/logged-readings';
import type { Snapshot } from '@/lib/graph/points';
import { healthPlugin } from '@/lib/health-graph/plugin';
import { HEALTH_SCHEMA, healthSchema } from '@/lib/health-graph/schema';
import { PG_VERSION } from '@/lib/pocket-graph/core/sql';
import type { Embedder } from '@/lib/pocket-graph/core/embed';
import type { DerivedGraph, Suggestion } from '@/lib/pocket-graph/core/model';
import type { Decision } from '@/lib/pocket-graph/core/decisions';
import type { ChangeCause } from '@/lib/pocket-graph/core/history';
import { embedPassages, syncGraph, type SyncStep } from '@/lib/pocket-graph/store';
import { hash, type Kb, type KbCache } from './build';
import { dropPerson, healthStore, type Sql } from './store';

export type KbWriteOpts = {
  /** Delete the person's rows and write them all (otherwise only what changed). */
  full?: boolean;
  /** Awaited between transactions when `sliceMs` (default 12) has passed: give the JS thread back. */
  tick?: () => Promise<void>;
  sliceMs?: number;
  /** Rows saved so far, of the rows to save. */
  onProgress?: (done: number, total: number) => void;
  /** Rows per transaction (default 2,000). */
  txRows?: number;
};
export type KbWriteResult = { full: boolean; inserted: number; deleted: number; passages: number; ms: number };

/** Save a built knowledge base (its derived graph) into pg_*. */
export async function writeKb(sql: Sql, kb: Kb, opts: KbWriteOpts = {}): Promise<KbWriteResult> {
  const r = await healthStore(sql).save(kb.graph, {
    meta: { scope: kb.person, sig: '', decisions_seq: 0, schema_rev: HEALTH_SCHEMA.rev, name_sig: kb.cache.nameSig },
    cause: `run:build-${kb.person}`,
    full: opts.full,
    tick: opts.tick,
    sliceMs: opts.sliceMs,
    txRows: opts.txRows,
    onProgress: opts.onProgress,
  });
  return { full: r.full, inserted: r.inserted, deleted: r.deleted, passages: r.passages, ms: r.ms };
}

/** Changes when any of the person's rows is added, changed or removed (and when the graph's layout or schema does). */
export function snapshotSig(snap: Snapshot): string {
  const parts = Object.keys(snap)
    .sort()
    .map((t) => {
      const rows = snap[t] ?? [];
      let max = 0;
      let ids = '';
      for (const r of rows) {
        max = Math.max(max, Number(r.updated_at ?? r.created_at ?? 0));
        // Its standard codes too: a later backfill must reach the graph even when the row itself didn't change.
        ids += r.id;
        // Check lists (entries) have no change time, and a list saved again can reuse its row ids.
        if (t === 'entries') ids += `${r.at}${r.data ?? ''}`;
        if (r._codes) ids += (r._codes as { system: string; code: string }[]).map((c) => `${c.system}:${c.code}`).sort().join();
      }
      return `${t}:${rows.length}:${max}:${hash(ids)}`;
    });
  return `pg${PG_VERSION}|${HEALTH_SCHEMA.rev}|${detailFrom()}|${hash(parts.join('|'))}`;
}

/** The names last found in each stored passage, read back from pg_mentions. */
export async function loadKbCache(sql: Sql, person: string, nameSig: string): Promise<KbCache> {
  return healthStore(sql).loadFound(person, nameSig);
}

export type KbSyncStep = SyncStep;
export type KbSyncResult = { graph: DerivedGraph; cache: KbCache; write: KbWriteResult; buildMs: number; writeMs: number; reused: number; dormant: string[]; full: boolean; sources: number; passages: number };

/**
 * Bring one person's graph up to date with their rows: derive (names found last time reused, from memory or
 * from the database), then save only what changed. A save cut short is redone in full.
 */
export async function syncKb(
  sql: Sql,
  snap: Snapshot,
  person: string,
  o: {
    sig?: string;
    cache?: KbCache | null;
    full?: boolean;
    tick?: () => Promise<void>;
    sliceMs?: number;
    onProgress?: (s: KbSyncStep) => void;
    chunkTarget?: number;
    /** The person's decisions in force (runtime decisions.active), applied inside the build. */
    decisions?: readonly Decision[];
    /** Link suggestions saved by the idle AI (pg_suggestions), shown as suggested links. */
    suggestions?: readonly Suggestion[];
    /** What caused this build (`run:<id>` of a pg_runs row, or `decision:<id>`). */
    cause?: ChangeCause;
  } = {},
): Promise<KbSyncResult> {
  const r = await syncGraph(healthStore(sql), healthPlugin, snap, person, { ...o, decisions: o.decisions ? [...o.decisions] : undefined, suggestions: o.suggestions ? [...o.suggestions] : undefined, schema: healthSchema() });
  const g = r.graph;
  return {
    graph: g,
    cache: r.cache,
    write: { full: r.write.full, inserted: r.write.inserted, deleted: r.write.deleted, passages: r.write.passages, ms: r.write.ms },
    buildMs: r.buildMs,
    writeMs: r.writeMs,
    reused: r.reused,
    dormant: r.dormant,
    full: r.full,
    sources: g.nodes.filter((n) => n.layer === 'record' || n.layer === 'source').length,
    passages: g.passages.length,
  };
}

/** EmbeddingGemma (or any embedder) for the knowledge base: documents and queries, unit vectors. */
export type KbEmbedder = Embedder;

/** Meaning-numbers for every passage that does not have current ones. Returns how many were made. */
export async function embedKb(sql: Sql, person: string, embedder: KbEmbedder, opts: { batch?: number; onProgress?: (done: number, total: number) => void; stop?: () => boolean } = {}): Promise<number> {
  await healthStore(sql).ensure();
  return embedPassages(sql, person, embedder, opts);
}

export { dropPerson };
