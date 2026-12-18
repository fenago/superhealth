/**
 * Moving a phone from the old graph (graph_links, kb_* tables) to graph v3 (pg_* with decisions), once per
 * person, in the background after the first good build (never at startup: a first-run freeze was reported).
 *
 * - The person's own links (graph_links made_by 'person', not deleted) become `edge_add` decisions with
 *   decideMany, made_by 'migrated', in one rebuild. The count is checked: if the decisions saved are not
 *   exactly the links read, nothing is marked and the old rows stay (it is tried again next time).
 * - The old kb_* tables are dropped after the first good pg build (kb_vectors was already renamed into
 *   pg_vectors by store.ensure). A failure leaves them in place.
 * - `graph_v3` holds one row per person (links moved, how many, when) and one row '*' for the kb_* drop.
 */
import type { Sql } from '@/lib/pocket-graph/core/sql';
import type { DecisionBody, EdgeKey } from '@/lib/pocket-graph/core/decisions';
import type { Decisions } from '@/lib/pocket-graph/decisions/api';

const FLAGS = 'CREATE TABLE IF NOT EXISTS graph_v3 (person_id TEXT PRIMARY KEY NOT NULL, links_moved INTEGER NOT NULL DEFAULT 0, links INTEGER, at INTEGER)';
const ALL = '*';

async function flag(sql: Sql, person: string): Promise<{ links_moved: number; links: number | null } | null> {
  await sql.exec(FLAGS);
  return (await sql.all<{ links_moved: number; links: number | null }>('SELECT links_moved, links FROM graph_v3 WHERE person_id = ?', person))[0] ?? null;
}
async function setFlag(sql: Sql, person: string, links: number) {
  await sql.run('INSERT OR REPLACE INTO graph_v3 (person_id, links_moved, links, at) VALUES (?, 1, ?, ?)', person, links, Date.now());
}

/** True once this person's old links were moved into decisions. */
export async function isGraphV3(sql: Sql, person: string): Promise<boolean> {
  return (await flag(sql, person))?.links_moved === 1;
}

type LinkRow = { a_ref: string; rel: string; b_ref: string; valid_from: string | null; valid_until: string | null };

/** The person's own stored links, as edge_add decisions (one per a|rel|b). */
export async function oldPersonLinks(sql: Sql, person: string): Promise<DecisionBody[]> {
  const has = await sql.all<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'graph_links'");
  if (!has[0]?.n) return [];
  const rows = await sql.all<LinkRow>(
    "SELECT a_ref, rel, b_ref, valid_from, valid_until FROM graph_links WHERE person_id = ? AND made_by = 'person' AND deleted_at IS NULL AND (status IS NULL OR status != 'rejected') ORDER BY created_at, id",
    person,
  );
  const seen = new Set<string>();
  const out: DecisionBody[] = [];
  for (const r of rows) {
    const k = `${r.a_ref}|${r.rel}|${r.b_ref}`;
    if (seen.has(k) || !r.a_ref || !r.b_ref || r.a_ref === r.b_ref) continue;
    seen.add(k);
    const edge: EdgeKey = { a: r.a_ref, rel: r.rel, b: r.b_ref };
    out.push({ kind: 'edge_add', edge, valid_from: r.valid_from ?? null, valid_until: r.valid_until ?? null });
  }
  return out;
}

export type MoveResult = { moved: number; skipped: 'done' | null };

/**
 * Move one person's old links into decisions, once. Throws (and marks nothing) when the count check fails,
 * so the old rows stay and the next try starts over; decisions already saved by a failed try are not
 * saved twice (the ones that match are skipped).
 */
export async function moveOldLinks(sql: Sql, decisions: Pick<Decisions, 'decideMany' | 'list'>, person: string): Promise<MoveResult> {
  if ((await flag(sql, person))?.links_moved === 1) return { moved: 0, skipped: 'done' };
  const want = await oldPersonLinks(sql, person);
  const key = (d: DecisionBody) => (d.kind === 'edge_add' ? `${d.edge.a}|${d.edge.rel}|${d.edge.b}` : '');
  const have = new Set((await decisions.list(person)).filter((d) => d.made_by === 'migrated').map(key));
  const todo = want.filter((d) => !have.has(key(d)));
  const count = async () => (await sql.all<{ n: number }>("SELECT count(*) AS n FROM pg_decisions WHERE scope = ? AND made_by = 'migrated' AND kind = 'edge_add' AND undone_at IS NULL", person))[0]?.n ?? 0;
  const before = await count();
  if (todo.length) {
    const r = await decisions.decideMany(person, todo, 'migrated');
    if (r.ids.length !== todo.length) throw new Error(`moveOldLinks: ${r.ids.length} decisions saved for ${todo.length} links`);
  }
  const after = await count();
  if (after - before !== todo.length || after < want.length) throw new Error(`moveOldLinks: count check failed (${before} + ${todo.length} != ${after}, ${want.length} links)`);
  await setFlag(sql, person, want.length);
  return { moved: todo.length, skipped: null };
}

/** The old knowledge-base tables (kb_*), except kb_vectors (moved into pg_vectors). */
async function oldKbTables(sql: Sql): Promise<{ name: string; virtual: boolean }[]> {
  const rows = await sql.all<{ name: string; sql: string | null }>("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name LIKE 'kb\\_%' ESCAPE '\\'");
  return rows.filter((r) => r.name !== 'kb_vectors').map((r) => ({ name: r.name, virtual: /^CREATE VIRTUAL/i.test(r.sql ?? '') }));
}

/**
 * Drop the old kb_* tables after the first good pg build (pass `pgOk` = that build's pg_meta state was ok).
 * Full-text tables first (their shadow tables go with them). Returns how many were dropped; 0 when already
 * done, not yet allowed, or on failure (the tables then stay, and it is tried again next time).
 */
export async function dropOldKb(sql: Sql, pgOk: boolean): Promise<number> {
  if (!pgOk) return 0;
  const f = await flag(sql, ALL);
  if (f?.links_moved === 1) return 0;
  try {
    const all = await oldKbTables(sql);
    let n = 0;
    for (const t of all.filter((x) => x.virtual)) {
      await sql.run(`DROP TABLE IF EXISTS "${t.name}"`);
      n++;
    }
    for (const t of await oldKbTables(sql)) {
      await sql.run(`DROP TABLE IF EXISTS "${t.name}"`);
      n++;
    }
    await setFlag(sql, ALL, n);
    return n;
  } catch {
    return 0;
  }
}

const WEEK = 7 * 24 * 3600 * 1000;
/** The change log's purge (history.purge), at most once a week. Returns rows purged (0 when not due). */
export async function purgeWeekly(sql: Sql, history: { purge(now: number): Promise<number> }, now = Date.now()): Promise<number> {
  await sql.exec(FLAGS);
  const last = (await sql.all<{ at: number | null }>('SELECT at FROM graph_v3 WHERE person_id = ?', '#purge'))[0]?.at ?? 0;
  if (now - last < WEEK) return 0;
  const n = await history.purge(now);
  await sql.run('INSERT OR REPLACE INTO graph_v3 (person_id, links_moved, links, at) VALUES (?, 0, ?, ?)', '#purge', n, now);
  return n;
}
