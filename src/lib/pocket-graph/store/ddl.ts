/**
 * pocket-graph: the tables (graph-db-v3.md §1a, §4, §5, §6b, §6c). Created by the store's `ensure` only.
 *
 * Layout notes for other parts of the core:
 * - pg_passages.source_node is the node id of the record or source the passage is cut from (Passage.source_id);
 *   pos_start/pos_end are Passage.start/end; src_hash is the hash of the source's whole text, so meaning vectors
 *   are kept by `src_hash:n` and a rebuild never embeds again.
 * - pg_nodes.props is JSON. pg_edges ids are edgeId(a, rel, b).
 * - pg_mentions.doc = 1 when the passage is in a source (layer 'source'), day = the passage's day.
 * - pg_decisions (decisions/ddl.ts), pg_runs and pg_changes (history/ddl.ts) are created by their own parts' DDL,
 *   which `ensure` runs too.
 * - pg_fts.ref is the passage id; pg_passages.fts is its full-text rowid (so one passage's row is replaced alone).
 */
export const PG_DERIVED_TABLES = ['pg_nodes', 'pg_names', 'pg_edges', 'pg_proof', 'pg_passages', 'pg_mentions', 'pg_fts', 'pg_meta', 'pg_quarantine', 'pg_groups', 'pg_group_text'] as const;
/** Kept across layout changes: the person's own decisions, meaning vectors, suggestions and history. */
export const PG_KEPT_TABLES = ['pg_vectors', 'pg_decisions', 'pg_suggestions', 'pg_runs', 'pg_changes'] as const;

export const PG_DDL = `
CREATE TABLE IF NOT EXISTS pg_nodes (
  id TEXT PRIMARY KEY NOT NULL, scope TEXT,
  layer TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL,
  code_system TEXT, code TEXT,
  state TEXT NOT NULL DEFAULT 'current',
  first_on TEXT, last_on TEXT, ended TEXT,
  sensitive INTEGER NOT NULL DEFAULT 0, suggested INTEGER NOT NULL DEFAULT 0,
  props TEXT, origin TEXT NOT NULL, run_id TEXT,
  h TEXT NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pg_nodes_kind ON pg_nodes (scope, layer, kind);
CREATE INDEX IF NOT EXISTS pg_nodes_code ON pg_nodes (scope, code_system, code) WHERE code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS pg_nodes_key ON pg_nodes (scope, layer, key);
CREATE TABLE IF NOT EXISTS pg_names (node_id TEXT NOT NULL, scope TEXT, name TEXT NOT NULL, PRIMARY KEY (node_id, name));
CREATE INDEX IF NOT EXISTS pg_names_scope ON pg_names (scope, name);
CREATE TABLE IF NOT EXISTS pg_edges (
  id TEXT PRIMARY KEY NOT NULL, scope TEXT,
  a TEXT NOT NULL, rel TEXT NOT NULL, b TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 1, weight REAL NOT NULL DEFAULT 1,
  suggested INTEGER NOT NULL DEFAULT 0,
  valid_from TEXT, valid_until TEXT, last_seen TEXT,
  sensitive INTEGER NOT NULL DEFAULT 0,
  origin TEXT NOT NULL, run_id TEXT,
  h TEXT NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pg_edges_a ON pg_edges (scope, a, rel);
CREATE INDEX IF NOT EXISTS pg_edges_b ON pg_edges (scope, b, rel);
CREATE INDEX IF NOT EXISTS pg_edges_rel ON pg_edges (scope, rel, valid_until);
CREATE TABLE IF NOT EXISTS pg_proof (edge_id TEXT NOT NULL, passage_id TEXT NOT NULL, quote TEXT NOT NULL, PRIMARY KEY (edge_id, passage_id));
CREATE TABLE IF NOT EXISTS pg_passages (
  id TEXT PRIMARY KEY NOT NULL, source_node TEXT NOT NULL, scope TEXT,
  n INTEGER NOT NULL, page INTEGER,
  pos_start INTEGER NOT NULL, pos_end INTEGER NOT NULL,
  on_date TEXT, text TEXT NOT NULL, heading TEXT,
  sensitive INTEGER NOT NULL DEFAULT 0,
  src_hash TEXT NOT NULL DEFAULT '',
  h TEXT NOT NULL DEFAULT '', mh TEXT NOT NULL DEFAULT '', fts INTEGER
);
CREATE INDEX IF NOT EXISTS pg_passages_source ON pg_passages (source_node, n);
CREATE INDEX IF NOT EXISTS pg_passages_scope ON pg_passages (scope);
CREATE TABLE IF NOT EXISTS pg_mentions (
  node_id TEXT NOT NULL, passage_id TEXT NOT NULL, scope TEXT, quote TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0, day TEXT, doc INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (node_id, passage_id)
);
CREATE INDEX IF NOT EXISTS pg_mentions_passage ON pg_mentions (passage_id);
CREATE INDEX IF NOT EXISTS pg_mentions_doc ON pg_mentions (node_id, doc, day, passage_id, scope);
CREATE INDEX IF NOT EXISTS pg_mentions_scope ON pg_mentions (scope, n);
CREATE VIRTUAL TABLE IF NOT EXISTS pg_fts USING fts5(text, ref UNINDEXED, scope UNINDEXED, day UNINDEXED, tokenize = 'porter unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS pg_vectors (ref TEXT NOT NULL, scope TEXT, model TEXT NOT NULL, dim INTEGER NOT NULL, text_hash TEXT NOT NULL, vec BLOB NOT NULL, PRIMARY KEY (ref, model));
CREATE INDEX IF NOT EXISTS pg_vectors_scope ON pg_vectors (scope, model);
CREATE TABLE IF NOT EXISTS pg_meta (
  scope TEXT PRIMARY KEY NOT NULL, sig TEXT NOT NULL, built_at INTEGER NOT NULL,
  name_sig TEXT, decisions_seq INTEGER NOT NULL DEFAULT 0, schema_rev TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'ok'
);
CREATE TABLE IF NOT EXISTS pg_quarantine (
  id TEXT PRIMARY KEY NOT NULL, scope TEXT, target TEXT NOT NULL, item TEXT NOT NULL,
  rule TEXT NOT NULL, message TEXT NOT NULL, origin TEXT NOT NULL, run_id TEXT, at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pg_quarantine_scope ON pg_quarantine (scope);
CREATE TABLE IF NOT EXISTS pg_suggestions (
  id TEXT PRIMARY KEY NOT NULL, scope TEXT,
  a_key TEXT NOT NULL, rel TEXT NOT NULL, b_key TEXT NOT NULL,
  passage_id TEXT NOT NULL, quote TEXT NOT NULL,
  origin TEXT NOT NULL, model TEXT, prompt_rev TEXT, run_id TEXT, at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pg_suggestions_scope ON pg_suggestions (scope);
CREATE TABLE IF NOT EXISTS pg_groups (
  id TEXT PRIMARY KEY NOT NULL, scope TEXT, recipe TEXT NOT NULL, key TEXT NOT NULL, title TEXT NOT NULL,
  member_sig TEXT NOT NULL, sensitive INTEGER NOT NULL DEFAULT 0, built_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pg_groups_scope ON pg_groups (scope, recipe);
CREATE TABLE IF NOT EXISTS pg_group_text (
  group_id TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, model TEXT, member_sig TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (group_id, kind)
);
CREATE TABLE IF NOT EXISTS pg_schema (v INTEGER NOT NULL);
`;
