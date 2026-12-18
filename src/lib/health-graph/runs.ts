/**
 * Runs in the graph's history (graph-db-v3.md §5) for the jobs that add rows: an import batch, a reader, an
 * AI extraction. A run is started when the job first writes for a person and finished when it is done; then
 * the provenance rows it wrote carry its id (provenance.run_id), so "undo this import" finds exactly them.
 *
 * Which provenance rows are the run's: written for that person after the run started, with no run yet, and
 * either quoting one of the run's documents or coming from one of the run's sources (e.g. 'health_records'
 * for a records file). A row the person typed meanwhile (source 'typed') is never taken.
 */
import type { Sql } from '@/lib/pocket-graph/core/sql';
import type { Run, RunKind } from '@/lib/pocket-graph/core/history';

type HistoryLike = { startRun(r: Omit<Run, 'id' | 'started_at' | 'finished_at' | 'stats'>): Promise<Run>; finishRun(id: string, stats?: Record<string, number>): Promise<void> };

export type OpenRun = { run: Run; person: string; docs: Set<string>; sources: Set<string>; started: number };

/** Start a run for one person's job. */
export async function openRun(history: HistoryLike, person: string, kind: RunKind, name: string, o: { version?: string | null; model?: string | null } = {}): Promise<OpenRun> {
  const started = Date.now();
  const run = await history.startRun({ scope: person, kind, name, version: o.version ?? null, model: o.model ?? null });
  return { run, person, docs: new Set(), sources: new Set(), started };
}

/** Mark the job's provenance rows with the run's id; returns how many. Never throws. */
export async function tagProvenance(sql: Sql, r: OpenRun): Promise<number> {
  try {
    const docs = [...r.docs];
    const srcs = [...r.sources].filter((s) => s !== 'typed');
    if (!docs.length && !srcs.length) return 0;
    const parts: string[] = [];
    if (docs.length) parts.push(`document_id IN (${docs.map(() => '?').join(',')})`);
    if (srcs.length) parts.push(`source IN (${srcs.map(() => '?').join(',')})`);
    const where = `person_id = ? AND run_id IS NULL AND created_at >= ? AND (source IS NULL OR source != 'typed') AND (${parts.join(' OR ')})`;
    const params = [r.person, r.started - 1000, ...docs, ...srcs];
    const n = (await sql.all<{ n: number }>(`SELECT count(*) AS n FROM provenance WHERE ${where}`, ...params))[0]?.n ?? 0;
    if (n) await sql.run(`UPDATE provenance SET run_id = ? WHERE ${where}`, r.run.id, ...params);
    return n;
  } catch {
    return 0;
  }
}

/** Tag the rows, then finish the run with its counts. Never throws. */
export async function closeRun(sql: Sql, history: HistoryLike, r: OpenRun, stats: Record<string, number> = {}): Promise<number> {
  const tagged = await tagProvenance(sql, r);
  await history.finishRun(r.run.id, { ...stats, documents: r.docs.size, provenance: tagged }).catch(() => {});
  return tagged;
}
