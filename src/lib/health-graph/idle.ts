/**
 * The graph's AI jobs for idle moments (graph-db-v3.md §6c, §7): link suggestions read from note passages
 * (extract-links.ts runLinkJob) and the groups' short summaries (groups/refresh.ts writeAiSummaries).
 *
 * - Low priority: about 2 AI calls per idle window; stops as soon as the person asks something (busy), presses
 *   Stop (the AI call is stopped) or the window's signal aborts. Answers already read are cached (pg_link_cache),
 *   so a later window only pays for new passages.
 * - The model is the app's (appLinkModel): Gemma on the phone; a cloud model only with the person's consents.
 * - Each window is one 'ai_extract' run in the history; its suggestions go to pg_suggestions with that run's id
 *   (the next build shows them as suggested links the person confirms, and "undo this run" removes them).
 */
import type { Sql } from '@/lib/pocket-graph/core/sql';
import type { Suggestion } from '@/lib/pocket-graph/core/model';
import type { AskModel } from '@/lib/pocket-graph/core/plugin';
import type { GraphQuery } from '@/lib/pocket-graph/core/query';
import { writeAiSummaries, type AiSummaryResult } from '@/lib/pocket-graph/groups/refresh';
import { cacheKey, NOTE_KINDS, PROMPT_REV, runLinkJob, type LinkCache, type LinkJobItem, type LinkJobResult, type LinkModel, type NoteThing } from './extract-links';
import { GROUP_PROMPT_REV, groupPrompt, healthGroupRecipes } from './groups';

const CACHE_DDL = 'CREATE TABLE IF NOT EXISTS pg_link_cache (key TEXT PRIMARY KEY NOT NULL, v TEXT NOT NULL, at INTEGER NOT NULL)';

/** The link answers kept in the database between windows (and app runs). */
export function sqlLinkCache(sql: Sql): LinkCache {
  let ready: Promise<void> | null = null;
  const ensure = () => (ready ??= sql.exec(CACHE_DDL));
  return {
    async get(key) {
      await ensure();
      const r = (await sql.all<{ v: string }>('SELECT v FROM pg_link_cache WHERE key = ?', key))[0];
      return r ? JSON.parse(r.v) : undefined;
    },
    async set(key, v) {
      await ensure();
      await sql.run('INSERT OR REPLACE INTO pg_link_cache (key, v, at) VALUES (?, ?, ?)', key, JSON.stringify(v), Date.now());
    },
  };
}

/**
 * Note passages to read for links, newest first, each with the things named in it (2 or more: a link needs two
 * ends). `max` passages are looked at; cached ones cost nothing.
 */
export async function linkJobItems(sql: Sql, scope: string, max = 40): Promise<LinkJobItem[]> {
  const kinds = [...NOTE_KINDS];
  const ps = await sql.all<{ id: string; h: string; text: string; sensitive: number; key: string; kind: string; subkind: string | null }>(
    `SELECT p.id, p.h, p.text, p.sensitive, s.key, s.kind, json_extract(s.props, '$.subkind') AS subkind
       FROM pg_passages p JOIN pg_nodes s ON s.id = p.source_node
      WHERE p.scope = ? AND (s.kind IN (${kinds.map(() => '?').join(',')}) OR json_extract(s.props, '$.subkind') IN (${kinds.map(() => '?').join(',')}))
        AND (SELECT count(*) FROM pg_mentions m WHERE m.passage_id = p.id) >= 2
      ORDER BY coalesce(p.on_date, s.first_on, '') DESC, p.id LIMIT ?`,
    scope,
    ...kinds,
    ...kinds,
    max,
  );
  const out: LinkJobItem[] = [];
  for (const p of ps) {
    const ts = await sql.all<{ id: string; key: string; kind: string; name: string; sensitive: number }>(
      `SELECT DISTINCT n.id, n.key, n.kind, n.name, n.sensitive FROM pg_mentions m JOIN pg_nodes n ON n.id = m.node_id
        WHERE m.passage_id = ? AND n.layer = 'thing' ORDER BY m.n`,
      p.id,
    );
    if (ts.length < 2) continue;
    const things: NoteThing[] = [];
    for (const t of ts) {
      const names = (await sql.all<{ name: string }>('SELECT name FROM pg_names WHERE node_id = ? LIMIT 8', t.id)).map((r) => r.name);
      things.push({ key: t.key, kind: t.kind, name: t.name, names, sensitive: !!t.sensitive });
    }
    out.push({ passage: { id: p.id, h: p.h, text: p.text, sensitive: !!p.sensitive, source: { key: p.key, kind: p.subkind ?? p.kind } }, things });
  }
  return out;
}

/** Save a window's suggestions (pg_suggestions; the next build reads them). Returns how many are new. */
export async function saveSuggestions(sql: Sql, ss: readonly Suggestion[]): Promise<number> {
  let n = 0;
  await sql.tx(async () => {
    for (const s of ss) {
      const had = await sql.all<{ id: string }>('SELECT id FROM pg_suggestions WHERE scope = ? AND a_key = ? AND rel = ? AND b_key = ? AND passage_id = ? LIMIT 1', s.scope, s.a_key, s.rel, s.b_key, s.passage_id);
      if (had.length) continue;
      const [model, rev] = s.origin.slice('ai:'.length).split('@');
      await sql.run(
        'INSERT INTO pg_suggestions (id, scope, a_key, rel, b_key, passage_id, quote, origin, model, prompt_rev, run_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        s.id,
        s.scope,
        s.a_key,
        s.rel,
        s.b_key,
        s.passage_id,
        s.quote,
        s.origin,
        model ?? null,
        rev ?? PROMPT_REV,
        s.run_id,
        s.at,
      );
      n++;
    }
  });
  return n;
}

/** The suggestions saved for a scope, for the build (derive's `suggestions`). */
export async function loadSuggestions(sql: Sql, scope: string): Promise<Suggestion[]> {
  return sql
    .all<Suggestion>('SELECT id, scope, a_key, rel, b_key, passage_id, quote, origin, run_id, at FROM pg_suggestions WHERE scope = ?', scope)
    .catch(() => [] as Suggestion[]);
}

type HistoryLike = { startRun(r: { scope: string; kind: 'ai_extract'; name: string; version: string | null; model: string | null }): Promise<{ id: string }>; finishRun(id: string, stats?: Record<string, number>): Promise<void> };

export type IdleResult = { links: LinkJobResult | null; saved: number; summaries: AiSummaryResult | null; skipped?: string };

/**
 * One idle window for one person: a couple of link readings, then a couple of group summaries, as long as the
 * person is not using the AI. Never throws for an AI that stopped; the next window goes on where this one ended.
 */
export async function idleGraphJobs(
  rt: { sql: Sql; query: GraphQuery; history: HistoryLike },
  scope: string,
  m: (LinkModel & { notesConsent: boolean; busy: () => boolean }) | null,
  o: { limit?: number; signal?: AbortSignal; rebuild?: () => Promise<unknown> } = {},
): Promise<IdleResult> {
  if (!m) return { links: null, saved: 0, summaries: null, skipped: 'no model may run now' };
  if (m.busy()) return { links: null, saved: 0, summaries: null, skipped: 'the AI is busy' };
  const limit = o.limit ?? 2;
  const items = await linkJobItems(rt.sql, scope);
  const cache = sqlLinkCache(rt.sql);
  // Only a window with a passage not read yet is a run (cached answers were saved by an earlier run).
  let fresh = 0;
  for (const it of items) if (!(await cache.get(cacheKey(it.passage, it.things, m)))) fresh++;
  let links: LinkJobResult | null = null;
  let saved = 0;
  if (fresh) {
    const run = await rt.history.startRun({ scope, kind: 'ai_extract', name: 'relation-extract', version: PROMPT_REV, model: m.model });
    try {
      links = await runLinkJob(items, { ...m, scope, run_id: run.id, cache, limit, busy: m.busy, signal: o.signal });
      saved = await saveSuggestions(rt.sql, links.suggestions);
    } finally {
      await rt.history.finishRun(run.id, { suggested: saved, asked: links?.counts.asked ?? 0 }).catch(() => {});
    }
    if (saved) await o.rebuild?.();
  }
  if (o.signal?.aborted || m.busy() || links?.stopped === 'ai-stopped' || links?.stopped === 'busy') return { links, saved, summaries: null };
  const ask: AskModel = m.ask;
  const summaries = await writeAiSummaries(
    { sql: rt.sql, q: rt.query, recipes: healthGroupRecipes(), model: ask, modelName: `${m.model}@${GROUP_PROMPT_REV}`, cloud: m.cloud, prompt: groupPrompt, limit, signal: o.signal },
    scope,
  ).catch(() => null);
  return { links, saved, summaries };
}
