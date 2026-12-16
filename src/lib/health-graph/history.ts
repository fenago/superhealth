/**
 * The health plug-in's history hooks (docs/architecture/graph-db-v3.md §5, lane WP4).
 *
 * - `healthEvidence`: for "Why is this here?", the provenance of one record: the document it was read from,
 *   the exact words, which reader, when, and the run that saved it.
 * - `healthRunRecords`: for "Undo this file's additions" (`undoRun`), the rows one run saved (provenance.run_id),
 *   soft-deleted only if they are still as the run left them. A row the person edited (field_history by the
 *   person), confirmed later, or that another source also saved is kept.
 * - `whyLines`: the steps of `why()` as plain lines in English (WP8 moves the words to i18n keys).
 *
 * Over the pocket-graph `Sql` (the app's database through the expo-sqlite adapter; bun:sqlite in tests).
 */
import type { Run, Why, WhyStep } from '@/lib/pocket-graph/core/history';
import type { Ask } from '@/lib/pocket-graph/core/query';
import { parseOrigin } from '@/lib/pocket-graph/core/model';
import type { Sql } from '@/lib/pocket-graph/core/sql';
import { loadRun } from '@/lib/pocket-graph/history/why';
import { SOFT_DELETE_TABLES } from '@/lib/repo/schema';

const REF = /^([a-z_]+):(.+)$/;
/** field_history writers that are the person (not a reader, an import or a merge the app made). */
const PERSON_EDITS = ['user', 'undo', 'person'];
const PAGE = /#p(?:age)?(\d+)\b/i;

/** The evidence steps for one record ref (`<table>:<id>`), oldest first, at most 5. */
export function healthEvidence(sql: Sql) {
  return async (scope: string, ref: string, a: Ask): Promise<WhyStep[]> => {
    const m = REF.exec(ref);
    if (!m) return [];
    let rows: { document_id: string | null; quote: string | null; extractor: string | null; created_at: number; ref: string | null; run_id?: string | null; source_deleted: number }[] = [];
    try {
      rows = await sql.all(
        'SELECT document_id, quote, extractor, created_at, ref, run_id, source_deleted FROM provenance WHERE person_id = ? AND entity_table = ? AND entity_id = ? ORDER BY created_at, id LIMIT 5',
        scope,
        m[1],
        m[2],
      );
    } catch {
      return []; // no provenance table (or no run_id yet): nothing to add
    }
    const out: WhyStep[] = [];
    for (const r of rows) {
      const page = r.ref ? PAGE.exec(r.ref)?.[1] : undefined;
      out.push({
        type: 'evidence',
        source_id: r.source_deleted ? null : (r.document_id ?? null),
        page: page ? Number(page) : null,
        // The words go to a cloud AI only when the record itself may (the caller already left sensitive records out).
        quote: r.quote ?? null,
        reader: r.extractor ?? null,
        at: r.created_at ?? null,
      });
      if (r.run_id && a.audience === 'device') {
        const run = await loadRun(sql, r.run_id);
        if (run) out.push({ type: 'run', run });
      }
    }
    return out;
  };
}

export type RunRecords = { removed: string[]; kept: string[]; shared: string[] };

/** Remove the rows one run saved that nobody changed since (soft delete; purged after 7 days like any other). */
export function healthRunRecords(sql: Sql, o: { now?: () => number } = {}) {
  const now = o.now ?? Date.now;
  return async (run: Run): Promise<RunRecords> => {
    const out: RunRecords = { removed: [], kept: [], shared: [] };
    if (!run.scope) return out;
    let ents: { entity_table: string; entity_id: string }[] = [];
    try {
      ents = await sql.all('SELECT DISTINCT entity_table, entity_id FROM provenance WHERE run_id = ? AND person_id = ? ORDER BY entity_table, entity_id', run.id, run.scope);
    } catch {
      return out;
    }
    for (const { entity_table: t, entity_id: id } of ents) {
      if (!(SOFT_DELETE_TABLES as readonly string[]).includes(t)) continue;
      const ref = `${t}:${id}`;
      const [row] = await sql.all<{ status?: string }>(`SELECT * FROM ${t} WHERE id = ? AND person_id = ? AND deleted_at IS NULL`, id, run.scope);
      if (!row) continue;
      const [edited] = await sql.all<{ n: number }>(
        `SELECT count(*) AS n FROM field_history WHERE person_id = ? AND entity_table = ? AND entity_id = ? AND changed_by IN (${PERSON_EDITS.map(() => '?').join(',')})`,
        run.scope,
        t,
        id,
        ...PERSON_EDITS,
      );
      // Confirmed by the person later (the inbox's Yes): decided a while after the run saved it.
      const [confirmed] = await sql.all<{ n: number }>(
        "SELECT count(*) AS n FROM provenance WHERE run_id = ? AND entity_table = ? AND entity_id = ? AND decision = 'confirmed' AND decided_at IS NOT NULL AND decided_at > created_at + 1000",
        run.id,
        t,
        id,
      );
      if (edited.n || confirmed.n) {
        out.kept.push(ref);
        continue;
      }
      const [other] = await sql.all<{ n: number }>('SELECT count(*) AS n FROM provenance WHERE entity_table = ? AND entity_id = ? AND (run_id IS NULL OR run_id != ?)', t, id, run.id);
      if (other.n) {
        out.shared.push(ref);
        continue;
      }
      await sql.run(`UPDATE ${t} SET deleted_at = ?, updated_at = ? WHERE id = ? AND person_id = ? AND deleted_at IS NULL`, now(), now(), id, run.scope);
      out.removed.push(ref);
    }
    return out;
  };
}

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (ms: number | null) => {
  if (!ms) return '';
  const d = new Date(ms);
  return `${MONTH[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
};
const READER: Record<string, string> = {
  user: 'you typed it',
  device_ai: 'read by the AI on your phone',
  cloud_ai: 'read by the AI',
  parser: 'read by the report reader',
  healthkit: 'from Apple Health',
  health_connect: 'from Health Connect',
  migration: 'moved from the older app',
};

/** Plain lines for a why() result (English; WP8 moves these words to i18n keys). */
export function whyLines(w: Why): string[] {
  const out: string[] = [];
  for (const s of w.steps) {
    if (s.type === 'origin') {
      const o = parseOrigin(s.origin);
      if (o?.type === 'ai') out.push(`Suggested by the AI on your phone, ${day(s.at)}. Not confirmed yet.`);
      else if (o?.type === 'rule') out.push('Worked out by the app from your records.');
      else if (o?.type === 'approved') out.push('From the app’s reviewed health library.');
    } else if (s.type === 'evidence') {
      const how = s.reader ? (READER[s.reader] ?? `read by ${s.reader}`) : '';
      const quote = s.quote ? ` “${s.quote.length > 120 ? `${s.quote.slice(0, 117)}…` : s.quote}”` : '';
      out.push(`${s.source_id ? 'From your file' : 'From your records'}${s.page ? `, page ${s.page}` : ''}${s.at ? `, ${day(s.at)}` : ''}${how ? `. ${how[0].toUpperCase()}${how.slice(1)}` : ''}.${quote}`);
    } else if (s.type === 'proof') out.push(`Your words: “${s.quote}”`);
    else if (s.type === 'decision') out.push(`You ${s.kind === 'merge' ? 'said these are the same' : s.kind === 'confirm' ? 'confirmed it' : s.kind === 'rename' ? 'renamed it' : s.kind === 'edge_add' ? 'added this link' : 'changed this'}, ${day(s.made_at)}.${s.undoable ? ' You can undo this.' : ''}`);
  }
  return [...new Set(out)];
}
