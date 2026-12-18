# Graph database v3: one graph on the phone, and pocket-graph

Status: design, December 15, 2026. Approved to build: all of it. Nothing here is built yet.
Read with: [graph-core.md](graph-core.md) (v2, what exists today), [skills-map.md](skills-map.md).
Owner of this document: architect. Code owners per work package are in §10.

## 0. In plain words (start here)

**Today the phone holds two graphs that overlap.**

1. The **older graph** (`src/lib/graph/`): every record is a dot, and links are worked out again on every question
   (`buildEdges`). It feeds the health map, the graph doctor, the answer cards (ranges, prices), and half of Ask.
2. The **knowledge base** (`src/lib/kb/`): one dot per real thing ("metformin", whatever the bottle says), every
   link with the words that prove it, full-text search and meaning search. It feeds the other half of Ask and Search.

Both are built from the same records. They have two vector tables (`graph_vectors` and `kb_vectors`), two lists of
link rules (`LINK_RULES` and `REL_BY_KINDS`), and two places where the person's own choices live (`graph_links`
and nowhere). Ask runs both and stitches the results together (`graph.ts graphAsk`). That costs time and can give
mixed answers, and a fix the person makes in one graph is not seen by the other.

**v3 makes it one graph**, with five things a real graph database has:

| What | In plain words |
|---|---|
| **One set of dots and lines** | Records stay the truth. The graph is worked out from them, plus the person's own fixes. |
| **A way to ask the graph** | "Who prescribed this?", "how is A, linked to B?", "what was true in June 2023?", "how has my A1c changed?" A small set of typed functions, not a new database. |
| **Rules for what can link to what** | A pharmacy can't be a prescriber. Every save is checked. A bad link is set aside and shown in the graph doctor, never silently kept. |
| **Your fixes stick** | "These are the same", "these are different", "not mine", "rename", "this link is wrong". Each is saved as a decision and applied again after every rebuild, and each can be undone. |
| **Every dot knows where it came from** | Which record, which page, which reader, which AI, which of your fixes, and when. "Why is this here?" answers in one tap, and everything one reader or the AI added can be undone at once. |

On top of that come three smarter ways to answer: **planned steps** for questions with several parts, **group
summaries** for big-picture questions ("how is my diabetes going overall?"), and **links read from visit notes** by
Gemma, checked against the words and offered for the person to confirm.

The generic part becomes **pocket-graph**, a public, open-source library that any mobile app can use for an
on-phone graph. The health words, readers and rules stay in Super Health as a plug-in.

```mermaid
flowchart LR
  subgraph Today
    R1[Records] --> OG["Older graph<br/>points, buildEdges, walk, map"]
    R1 --> KB["Knowledge base<br/>things, passages, links, FTS, vectors"]
    OG --> ASK1[Ask]
    KB --> ASK1
    OG --> MAP1[Map, graph doctor]
    KB --> S1[Search]
    GL[(graph_links)] --> OG
    GV[(graph_vectors)] --> OG
    KV[(kb_vectors)] --> KB
  end
  subgraph v3
    R2[Records<br/>the truth] --> D["derive<br/>(health plug-in rules)"]
    DEC[(Your decisions)] --> D
    D --> V{"schema check"}
    V -- fits --> G[("One graph<br/>pg_nodes, pg_edges, pg_passages,<br/>pg_fts, pg_vectors")]
    V -- does not fit --> Q[(Set aside<br/>pg_quarantine)]
    G --> QL["Query layer<br/>neighbors, path, match, asOf, series"]
    QL --> ASK2[Ask]
    QL --> S2[Search]
    QL --> MAP2[Map]
    QL --> DOC2[Graph doctor]
    D --> LOG[(Change log)]
  end
```

### What does not change

- Everything stays in the one encrypted SQLite database on the phone (SQLCipher). No server, no new engine.
- Records (`src/lib/repo/`) are the truth. The graph can always be rebuilt from records + decisions.
- Private results (HIV, STD, pregnancy, drug screens) never go to a cloud AI, are never named in a notification,
  and stay off the map until the person turns them on.
- The AI never makes a health-meaning link (monitors, interacts with, can affect test). It may suggest only the
  links the schema marks as "AI may suggest", and only as suggestions.
- Search quality and speed: the `scripts/kb-selftest.ts` floors (pass 85%, recall 68%, MRR 0.6, zero
  wrong-person and zero private-to-cloud) must hold at every step, and today's numbers (224/259 words only,
  232/259 with meaning) must not drop.

## 1. One graph (item 1)

### 1a. Data model

There are four layers of nodes in one table, so the query layer can walk from a document page to a thing to a
doctor without changing APIs:

| Layer | One per | Example id (stable) | Replaces |
|---|---|---|---|
| `thing` | real thing | `t:` + hash(person, key) where key = `med:metformin`, `loinc:4548-4`, `npi:1234567890`, `name:anita patel` | `kb_things` |
| `record` | record row | `r:medications:7f3a…` | `Point` (graph/points.ts), `kb_sources` for records |
| `source` | document (PDF, photo text, note, export) | `r:documents:9c1e…` | `kb_sources` for documents |
| `group` | condition / care team / year group (§6b) | `g:` + hash(person, recipe, key) | new |
| `approved` | library page (read-only, shared) | `lab:a1c`, `topic:diabetes`, `drug:<rxcui>`, `price:…`, `place:…` | `approvedPoints()` |

Passages are **not** nodes (41,941 at 30x). They are the evidence and the search unit, as now.

```sql
-- pocket-graph core tables (generic names; the plug-in decides kinds and rels)
CREATE TABLE IF NOT EXISTS pg_nodes (
  id TEXT PRIMARY KEY NOT NULL,
  scope TEXT,                  -- person_id; NULL for approved nodes shared by everyone on the phone
  layer TEXT NOT NULL,         -- thing | record | source | group | approved
  kind TEXT NOT NULL,          -- plug-in kind: medicine, lab_test, doctor, lab_result, visit_summary…
  key TEXT NOT NULL,           -- stable identity key (thing key, or the record ref)
  name TEXT NOT NULL,          -- display name (after rename decisions)
  code_system TEXT, code TEXT,
  state TEXT NOT NULL DEFAULT 'current',  -- current | past | mentioned
  first_on TEXT, last_on TEXT, -- partial ISO days
  ended TEXT,                  -- the day it stopped being true ('' unknown day)
  sensitive INTEGER NOT NULL DEFAULT 0,
  suggested INTEGER NOT NULL DEFAULT 0,
  props TEXT,                  -- JSON, plug-in properties checked by the schema
  origin TEXT NOT NULL,        -- see §5: record:<ref> | rule:<id> | reader:<name>@<v> | ai:<model> | decision:<id> | approved:<rev>
  run_id TEXT,                 -- the run that last made it (pg_runs)
  h TEXT NOT NULL,             -- content key: a save skips unchanged rows (as kb_passages.h today)
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pg_nodes_kind ON pg_nodes (scope, layer, kind);
CREATE INDEX IF NOT EXISTS pg_nodes_code ON pg_nodes (scope, code_system, code) WHERE code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS pg_nodes_key ON pg_nodes (scope, layer, key);

CREATE TABLE IF NOT EXISTS pg_names (node_id TEXT NOT NULL, scope TEXT, name TEXT NOT NULL, PRIMARY KEY (node_id, name));
CREATE INDEX IF NOT EXISTS pg_names_scope ON pg_names (scope, name);

CREATE TABLE IF NOT EXISTS pg_edges (
  id TEXT PRIMARY KEY NOT NULL,          -- hash(a, rel, b): stable across rebuilds
  scope TEXT,
  a TEXT NOT NULL, rel TEXT NOT NULL, b TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 1,
  weight REAL NOT NULL DEFAULT 1,        -- 'mentioned with': how many passages name both
  suggested INTEGER NOT NULL DEFAULT 0,
  valid_from TEXT, valid_until TEXT,     -- partial ISO; valid_until 'ended' = ended, day unknown
  last_seen TEXT,
  sensitive INTEGER NOT NULL DEFAULT 0,  -- either end sensitive
  origin TEXT NOT NULL, run_id TEXT,
  h TEXT NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pg_edges_a ON pg_edges (scope, a, rel);
CREATE INDEX IF NOT EXISTS pg_edges_b ON pg_edges (scope, b, rel);
CREATE INDEX IF NOT EXISTS pg_edges_rel ON pg_edges (scope, rel, valid_until);

CREATE TABLE IF NOT EXISTS pg_proof (edge_id TEXT NOT NULL, passage_id TEXT NOT NULL, quote TEXT NOT NULL, PRIMARY KEY (edge_id, passage_id));

-- Passages, mentions, full text, vectors: kb_* renamed, same columns (kb/store.ts KB_DDL), plus source_node.
CREATE TABLE IF NOT EXISTS pg_passages (… as kb_passages …, source_node TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pg_mentions (… as kb_mentions, thing_id → node_id …);
CREATE VIRTUAL TABLE IF NOT EXISTS pg_fts USING fts5(text, ref UNINDEXED, scope UNINDEXED, day UNINDEXED,
  tokenize = 'porter unicode61 remove_diacritics 2');   -- the tokenizer is a plug-in setting
CREATE TABLE IF NOT EXISTS pg_vectors (ref TEXT NOT NULL, scope TEXT, model TEXT NOT NULL, dim INTEGER NOT NULL,
  text_hash TEXT NOT NULL, vec BLOB NOT NULL, PRIMARY KEY (ref, model));  -- renamed from kb_vectors, rows kept
CREATE TABLE IF NOT EXISTS pg_meta (scope TEXT PRIMARY KEY NOT NULL, sig TEXT NOT NULL, built_at INTEGER NOT NULL,
  name_sig TEXT, decisions_seq INTEGER NOT NULL DEFAULT 0, schema_rev TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'ok');
CREATE TABLE IF NOT EXISTS pg_schema (v INTEGER NOT NULL);   -- PG_VERSION
```

`kb_records` (record → thing, role own/about) becomes two edge types in `pg_edges`: `is` (record → its thing) and
`about` (event record → thing). FK links (`FK_LINKS`, `TEXT_LINKS`) become record → record edges with
`origin = 'record:<ref>'`. Thing → thing links (today's `kb_links`) stay thing → thing. So both grains of the old
systems are in one table, and `neighbors()` works on either.

Size at 30x (from the kb-scale numbers): ~9k source nodes + ~45k record nodes + ~300–1,000 things; ~150k edges
(record edges dominate). About 25 MB more than today's 82 MB database, much of it won back by dropping
`graph_vectors` (§1d).

### 1b. The rebuild

```mermaid
flowchart TB
  SNAP["loadSnapshot(person)<br/>records + provenance"] --> P["1 records → record and source nodes<br/>(plug-in: POINT_SOURCES)"]
  P --> K["2 group records into things<br/>(plug-in: thingKey) ← merge / split / not-mine decisions applied HERE"]
  K --> E["3 edges: FK and text links, is/about,<br/>thing↔thing, mentioned with, about-topic<br/>(plug-in: derive rules)"]
  E --> C["4 passages, mentions, FTS<br/>(core, cache by passage hash)"]
  C --> X["5 apply edge decisions<br/>add / remove / fix / confirm / reject / rename"]
  X --> AI["6 add AI suggestions still pending<br/>(pg_suggestions, §6c)"]
  AI --> V{"7 schema check<br/>every node and edge"}
  V -- ok --> W["8 diff save: only rows whose h changed<br/>+ change log rows"]
  V -- no --> QU[pg_quarantine + doctor finding]
  W --> G[(pg_*)]
  G --> GR["9 groups: mark changed groups stale (§6b)"]
```

Rules:
- Decisions are applied **inside** the derivation (identity decisions at step 2, edge decisions at step 5), not
  patched on top of saved rows. So a rebuild from nothing gives exactly what an incremental update gives. The test
  for this already exists in spirit (`kb-scale-selftest`: "rows stored are exactly those of a build from
  nothing") and is extended to decisions.
- `pg_meta.sig` = today's `snapshotSig` + `decisions_seq` + `schema_rev`. A new decision, a schema change or a
  record change rebuilds; nothing else does.
- The build keeps today's speed habits: generator steps that give the JS thread back every 16 ms, diff save in
  batched transactions, the passage-name cache. `buildEdges` gets the fix §0e names (precomputed name words, a Set
  for same-as) **before** it is moved, so the 999 ms hold at 30x drops to about 200 ms.

### 1c. What is removed, what replaces it

| Today | After v3 | Notes |
|---|---|---|
| `src/lib/graph/walk.ts` (533 lines) | removed | Start points and fusion are already better in `kb/search.ts`. Its unique parts move to the plug-in: code facts and cards (next fill, range on their own report, price cards, trend), approved background (max 3), library items, screen starts, "words nothing of theirs mentions". New file `src/lib/health-graph/facts.ts`, fed by the query layer. |
| `src/lib/graph/store.ts` `loadGraph`, `refreshIndex`, `addLink`, `graph_vectors` reads | removed | Vectors are `pg_vectors` only. `addLink` becomes `decide({ kind: 'edge_add' })`. |
| `src/lib/graph/links.ts` `buildEdges` | moved | Becomes the plug-in's edge rules (`health-graph/derive.ts`), called by the core derivation. `FK_LINKS`, `TEXT_LINKS`, `APPROVED_RELS` move with it as data. |
| `src/lib/graph/integrity.ts` `LINK_RULES`, `linkFits` | moved | Become the plug-in schema (§3). `checkGraph`'s value checks (impossible values, stale facts) become plug-in doctor checks. `loincOf`, `codeOf`, `sameThings` stay as plug-in helpers (repo imports `loincOf`; re-export from the old path for one release). |
| `src/lib/kb/build.ts` `buildSteps` | split | Generic steps (passages, mentions, FTS rows, diff keys) → core. `thingOf`, `REL_BY_KINDS`, `TEXT_THINGS`, topic links → plug-in. |
| `src/lib/kb/store.ts`, `write.ts`, `phone.ts` | moved | → core store + the expo-sqlite adapter; `phone.ts` keeps the app glue (pause/resume, progress, AppState). |
| `src/lib/kb/search.ts`, `answer.ts`, `vocab.ts` | **stay** (others are editing them) | `search.ts` changes only its table names (one mechanical PR by its owner, §10 WP3b) and later its step 4/5 move to the query layer (§6a). |
| `src/lib/graph/points.ts` `POINT_SOURCES`, `buildPoints` | moved | → `health-graph/records.ts` (the record → node mapping). The `Point` type stays as the plug-in's view of a record node. |
| `src/lib/graph/map.ts` | kept, new input | `buildMap` takes nodes + edges from the query layer (§1e) instead of points + `buildEdges`. Badges and grouping stay. |
| `src/lib/graph.ts` (v1 shim, `graphAsk`, `searchHealth`, `graphCheck`) | slimmed | Becomes `src/lib/health-graph/index.ts`: `askContext`, `searchHealth`, `doctor`, `mapData`. The old file re-exports for one release so the screens don't all change at once. |
| `graph_links` table | dropped after migration | Person-made rows become decisions; builder rows are re-derived (§1d). |
| `graph_vectors` table | dropped after migration | Skill vectors (`skill:*`) move to `pg_vectors` with `scope NULL`. Point vectors aren't needed: every record is one passage already, and passage vectors exist in `kb_vectors`. |
| `kb_*` tables | renamed to `pg_*` | `kb_vectors` is renamed in place (`ALTER TABLE … RENAME`), so nothing is embedded again. |
| `src/lib/graph/builder.ts` `matchPoint`, `suggestSameAs` | moved | The same-as suggestion becomes a derive rule emitting suggested `same as` edges between things (by code, then name, then meaning ≥ 0.88; 0.75–0.88 suggested). |
| `src/lib/graph/migrate.ts` (v1 JSON blob) | kept one more release, then removed | It writes `documents` and `loose_facts`; it no longer writes `graph_links` (writes decisions). |

### 1d. Who calls what afterwards

| Caller | Today | After |
|---|---|---|
| Ask (`ai-ask.ts`) | `graphAsk` = walk + kbSearch, stitched | `askContext(q, { audience, screen })` = `searchKb` (with planner, §6a) + `facts.ts` cards + group summaries for big-picture questions. One numbering of citations. |
| Search (`health-search.tsx`) | `searchHealth` = kbSearch hits then walk facts then walk passages | `searchHealth` = `searchKb` hits only (it already ranks first); labels from record nodes. |
| `sensor-tools.ts search_health_history` | `graphContext` | `askContext(…).prompt` |
| Health map (`tools/graph.tsx`, `health-map*.tsx`) | `loadDbGraph` + `buildMap` | `mapData(person)` = `q.nodes({ layer: ['thing','record'] })` + edges, then `buildMap`. "Linked to this dot" = `q.neighbors`. "Remove the AI's links" = `decide({ kind: 'reject', … })` per suggested edge. |
| Graph doctor (`graphCheck`) | `checkGraph(snap, points, edges)` | `doctor(person)` = core checks (quarantine, dangling edges, dormant decisions, cardinality) + plug-in checks (impossible values, stale facts, duplicates by code). Safe fixes are now decisions with `made_by = 'check'` (undoable), not silent deletes. |
| `memory.ts ingestFacts`, `tools/visit|snap|translate ingest` | v1 `ingest` → `ingestNote` | unchanged signature; writes a document, the rebuild does the rest. |
| `proactive.ts loadGraph` | v1 blob | `q.match(...)` for the few facts it needs. |
| `document-viewer.tsx kbPassage` | `kb_passages` | `pg.passage(id)` (same shape). |
| `repo/index.ts`, `backfill.ts` `loincOf` | `graph/integrity` | `health-graph/codes` (old path re-exports for one release). |

### 1e. Migrating phones safely

`PG_VERSION = 1`. `KB_VERSION` is retired (the last value, 3, means "old tables present").

The move runs in the background after the first screen is up. It must never run at startup on the main path: the
TestFlight first-run freeze is still open, and a 30x person's rebuild takes 10–40 s on a phone.

1. **Create** the `pg_*` tables beside the `kb_*` ones. Nothing is dropped yet.
2. **Decisions from `graph_links`.** In one transaction:
   - rows with `made_by = 'person'` and not deleted → `edge_add` decisions (refs mapped to node keys);
   - rows the person deleted or rejected (`status = 'rejected'` or `deleted_at` set by `removeNode`) on a link the
     builder had made → `edge_reject` decisions;
   - `made_by = 'migrated'` (from the v1 blob) → `edge_add` decisions marked `suggested`, because the person never
     confirmed them;
   - `made_by = 'builder'` → not copied (the derivation makes them again).

   Count the decisions against the rows read. Store `kv pg_links_moved = <count>`. On a count mismatch, stop and
   keep the old system (logged in development).
3. **Vectors.** `ALTER TABLE kb_vectors RENAME TO pg_vectors` (rows kept: no re-embedding). Copy
   `graph_vectors` rows with `ref LIKE 'skill:%'` into `pg_vectors` (`scope NULL`).
4. **Build** `pg_*` for each person in the background, with progress ("Getting your records ready", existing
   `onKbProgress` line). `pg_meta.state = 'writing'` until done, as today.
5. **Switch.** When a person's `pg_meta.state = 'ok'`, `kv graph_v3:<person> = 1` and their Ask, Search and map
   read v3. Until then they read the old system. This is per person, so a big family member doesn't hold up the others.
6. **Clean up one release later** (build 50; v3 ships in build 49): drop `kb_*` (except the renamed vectors), `graph_vectors` and
   `graph_links`. Remove them from `SOFT_DELETE_TABLES` and `HEALTH_TABLES`, and add `pg_*`, `pg_decisions`,
   `pg_changes`, `pg_runs`, `pg_suggestions`, `pg_quarantine` and `pg_groups` to `HEALTH_TABLES` (so "delete this
   person" and "delete all my data" remove them). The `pg_*` tables join `HEALTH_TABLES` in build 49, not 50.

**Rollback:** an EAS update that reverts the JS still finds the `kb_*` tables in build 49 (only `kb_vectors` was
renamed, so the old code would re-embed; acceptable). The `graph_v3` flag can be turned off from the dev menu.

**Tests:** `scripts/pg-migrate-selftest.ts` builds a v2 database with bun:sqlite from the kb test set, adds person,
builder, migrated and deleted `graph_links` rows, runs the migration, and checks: decision counts, kept vectors
(no re-embed: same rows by `text_hash`), search hit-for-hit equal on all 259 questions, a second run is a no-op,
and a crash between steps (simulated) resumes.

## 2. Query layer (item 2)

A small typed API over the `Sql` interface. No new engine, no query language. Every call takes the scope, and
**every call that returns text takes `audience: 'device' | 'cloud'`** (cloud drops sensitive nodes, edges and
passages in SQL, fail-closed: the parameter is required, there is no default).

```ts
// src/lib/pocket-graph/core/query.ts (the WP0 contract; the full one is in that file)
type Dir = 'out' | 'in' | 'both';
type When = { asOf?: string } | { from?: string; to?: string };   // partial ISO days
type EdgeFilter = { rel?: string | string[]; dir?: Dir; suggested?: boolean; ended?: 'include' | 'exclude' | 'last'; minConfidence?: number };
type NodeFilter = { layer?: Layer | Layer[]; kind?: string | string[]; state?: string[]; code?: { system: string; code: string }; name?: string; where?: Record<string, Prop> };

interface GraphQuery {
  node(id: string): Promise<GNode | null>;
  nodes(f: NodeFilter & When & Page): Promise<GNode[]>;
  findByName(text: string, f?: NodeFilter): Promise<GNode[]>;                          // pg_names, exact then folded
  neighbors(id: string | string[], f?: EdgeFilter & When & NodeFilter & Page): Promise<Step[]>;   // Step = { edge, node, from }
  path(a: string, b: string, o?: { maxHops?: number /*3*/; rels?: string[]; when?: When; avoid?: string[] }): Promise<Path | null>;
  paths(a: string, b: string, o?: …& { k?: number }): Promise<Path[]>;                // up to k shortest
  match(p: Pattern): Promise<Binding[]>;                                              // see below
  series(thing: string, o?: { from?: string; to?: string; field?: string }): Promise<Series>;
  proofOf(edgeId: string): Promise<{ passage: Passage; quote: string }[]>;
  why(id: string): Promise<Why>;                                                      // §5
}
```

**`match`**: a chain of at most 4 steps, built with a typed builder and compiled to one SQL statement of joins
(not a language):

```ts
q.match(n('medicine', { state: ['current'] }).out('for').to('condition', { name: /diabet/ }))   // medicines for diabetes
q.match(n('lab_test').in('is').from('lab_result', { where: { flag: 'H' } })).asOf('2023-06-30')
q.match(n('doctor').in('prescribed by').from('medicine', { name: 'insulin glargine' }))         // who prescribed it
```

Property tests (`where`) compile to `json_extract(props, '$.x')`. Only props the schema marks `indexed: true` may be
used in `where` (each gets an expression index), so a pattern can't become a full scan by accident.

**`asOf(day)`**: an edge is true on a day when `valid_from <= day` (or null) and `valid_until` is null or
`> day`. A node is true when `first_on <= day` and `ended` is null or `> day`. `ended: 'last'` keeps the most
recent ended edge when none is true (for "who was my pharmacy").

**`series(thing)`**: reads the thing's `is` records (numbers in record props: `value`, `unit`, `range`,
`observed_on`) and returns, worked out in code (graph-core rule 7: math in code): `n, first, last, min, max,
change, perYear` (least squares), `outOfRange` count against each record's own printed range, and up to 24 points
(downsampled, both ends kept) for a chart block. Units that differ are not mixed. The series is split and both
parts are reported.

**`path`**: two-sided breadth-first search in TypeScript, one batched SQL per hop per side
(`WHERE scope = ? AND a IN (…500)`), stopping at `maxHops` or when the frontier passes 2,000 nodes. `mentioned
with` and `about` edges cost 2 by default (they connect almost everything), so a path through a real link is
preferred.

**Performance budget** (Mac with bun = M-series; phone = iPhone 12 class, Release, Hermes, SQLCipher), at 30x
data (the §0e "At scale" set: 8,760 documents, 41,941 passages):

| Call | Mac p95 | Phone p95 |
|---|---|---|
| `node`, `findByName` | 1 ms | 10 ms |
| `neighbors` (one id, one hop, ≤ 200 results) | 3 ms | 25 ms |
| `match`, 2 steps | 8 ms | 60 ms |
| `path`, ≤ 3 hops | 15 ms | 120 ms |
| `series` (≤ 500 points) | 5 ms | 40 ms |
| Whole Ask retrieval (search + plan + facts) | median 30 / p95 55 ms (today 28 / 52) | p95 400 ms |
| Rebuild after adding 10 documents | 300 ms (today 1,388 + 115) | 3 s |

These are checked by `scripts/pg-query-bench.ts` on the kb-scale generator and fail CI above 1.5× the Mac budget.

## 3. Schema / ontology (item 3)

The core knows nothing about health. It takes a schema object from the plug-in:

```ts
// core
type Card = 'one' | 'many';
type KindDef = { layer: Layer | Layer[]; props?: Record<string, PropDef>; required?: string[]; codes?: string[] /* allowed code systems */ };
type RelDef = {
  from: string[] | '*'; to: string[] | '*';
  card?: { out?: Card; in?: Card; whileCurrent?: boolean };   // e.g. lab_result -in report-> one report
  symmetric?: boolean; sameFamily?: (a: string, b: string) => boolean;   // 'same as'
  temporal?: boolean;                                                    // may carry valid_from/until
  madeBy: Origin['type'][];                                              // record | rule | person | reader | ai | approved
  aiMay?: 'suggest';                                                     // only these may come from relation extraction
  proof?: 'required' | 'optional';
};
type Schema = { name: string; rev: string; kinds: Record<string, KindDef>; rels: Record<string, RelDef> };
defineSchema(s: Schema): CompiledSchema;     // throws on contradictions (a rel naming an unknown kind…)
```

**Checked on every write** in the derivation's step 7 and in `decide()`:
- unknown kind or rel; wrong kind at an end; a missing required prop; a code system not allowed for the kind;
- an origin type the rel doesn't allow (an `ai:` origin on `interacts with` is refused);
- cardinality: `card.out = 'one'` with `whileCurrent` means at most one edge of that rel whose `valid_until` is null
  (one current prescriber per medicine; a second current one is a finding, not a crash);
- `same as` both ends of the same family; no self links.

**What happens when a check fails:**
- **In development and tests** (`__DEV__`, or `strict: true` in bun): throw, with the item and the rule.
- **In production:** the item is not saved to `pg_nodes`/`pg_edges`. It goes to
  `pg_quarantine (id, scope, item JSON, rule, origin, run_id, at)`, the build goes on, and the graph doctor shows
  "N links didn't fit the rules", in plain words per rel ("A pharmacy was saved as the prescriber of
  Lisinopril"). Quarantine is cleared when the item stops being produced. Records are never touched.

**The health plug-in** (`src/lib/health-graph/schema.ts`) is one file that merges today's `LINK_RULES`
(integrity.ts), `REL_BY_KINDS` (kb/build.ts), `STORED_RELS` and `APPROVED_RELS` (links.ts), and the thing kinds
(`ThingKind`) and point kinds (`PointKind` in skills.ts). `skills.ts` keeps `PointKind` as a type re-exported from
the schema, so `skills-selftest` keeps checking that skills read and write real kinds. Cardinalities to start with:
`lab_result in report → one`, `lab_result is → one`, `record is → one`, `medicine prescribed by → one whileCurrent`,
`medicine filled at → one whileCurrent`, `visit_summary summary of → one`.

`scripts/schema-check-selftest.ts`: the full kb test set and the 30x set derive with zero quarantine, except a
list of known bad fixtures (a pharmacy as prescriber, a rel the AI may not make) that must be quarantined.

## 4. The person's decisions (item 4)

```sql
CREATE TABLE IF NOT EXISTS pg_decisions (
  id TEXT PRIMARY KEY NOT NULL, scope TEXT NOT NULL,
  seq INTEGER NOT NULL,         -- order of application (per scope, increasing)
  kind TEXT NOT NULL,           -- merge | split | not_mine | rename | edge_add | edge_remove | edge_fix | confirm | reject
  target TEXT NOT NULL,         -- JSON of stable keys, never node ids (see below)
  payload TEXT,                 -- JSON: new name, new rel, the records moved by a split…
  made_by TEXT NOT NULL,        -- person | check (a safe fix by the graph doctor) | migrated
  made_at INTEGER NOT NULL,
  undone_at INTEGER,            -- undo = set this; the next rebuild drops its effect
  undoes TEXT,                  -- for "redo" chains
  dormant_since INTEGER         -- its target no longer exists; kept, listed by the doctor after 180 days
);
CREATE INDEX IF NOT EXISTS pg_decisions_scope ON pg_decisions (scope, seq) WHERE undone_at IS NULL;
```

**Stable keys.** A decision names what it is about by keys that survive rebuilds: a thing by its key
(`med:metformin`, `npi:…`, `name:anita patel`), a record by its ref (`medications:7f3a`), an edge by
`(a key, rel, b key)`. Node ids are hashes of these keys, so they come out the same, but the decision never
depends on them.

**What each one does, and where:**

| Decision | Applied at | Effect | When it is a record change instead |
|---|---|---|---|
| merge (things A, B) | step 2 | key B is an alias of A: B's records join A, names union | Two medicine **rows** that are the same use the existing `mergeDuplicates` (records stay truth). The graph decision is for things the records don't say are the same ("Dr. A. Patel" in a note and "Anita Patel MD"). |
| split (thing A; records R…) | step 2 | records R get a new key `split:<decision id>`; mentions stay with A unless named in payload | — |
| not mine | step 2 / 3 | a **record**: becomes `status = 'rejected'` through the repo (a record change, with `field_history`). A **mention-only thing** or a mention: excluded; its "mentioned with" edges are not made. | Record: yes, always. |
| rename (thing) | step 2 | display name override; old names stay in `pg_names` so search still finds them | A record's own name is edited on its own screen, not here. |
| edge_add | step 5 | edge with `origin decision:<id>`, confirmed | If it fits an FK column (medicine → prescriber), the repo field is set instead (`prescriber_id`), so records stay truth. |
| edge_remove / reject | step 5 | the derived edge is dropped (and stays dropped) | If the edge came from an FK column, the column is cleared through the repo. |
| edge_fix (rel or end) | step 5 | remove + add, one decision | as above |
| confirm | step 5 | a suggested edge or thing becomes confirmed (AI suggestions, §6c; builder same-as) | — |

Rule of thumb, stated in code (`decide()` routes it): **if the records can hold it, change the record; the decision
log holds only what records can't say.** So a full rebuild from records alone is still right for everything the
records can say.

**API** (core, generic):

```ts
decide(scope, d: NewDecision): Promise<{ id: string; rebuilt: boolean }>;   // validates against the schema, saves, triggers an incremental rebuild of that scope
undo(id): Promise<void>; redo(id): Promise<void>;
decisions(scope, { target?, includeUndone? }): Promise<Decision[]>;
```

Record changes go through a plug-in hook (`onRecordDecision(d) → repo call`), because the core has no records.

**Undo.** Every decision can be undone from the toast right after it ("Undo") and from History (§5). Undo sets
`undone_at`. The next rebuild doesn't apply it. A record change made by a decision is undone through `field_history`
(its old value).

**Screens (minimal, reusing what exists):**
1. **"Fix this" sheet** on a map dot and on a Search hit (new `src/components/graph-fix-sheet.tsx`, opened from the
   existing dot sheet in `tools/graph.tsx` and `health-search.tsx`). Plain choices, each one line:
   "This is the same as…" (merge, picker of things of the same kind), "These are different" (split, checklist of
   its records), "Not mine", "Call it…" (rename), and for a link: "This link is wrong" / "Change it". After every
   choice: a toast "Done. Undo".
2. **"Check these"** list on the map screen: suggested links from the AI and the builder, each with its proof
   quote (reuse the confirm-list pattern from Tell me, and `cite-chips.tsx` for the source). Each row has Yes / No.
3. **"Why is this here?"** row in the same sheet (§5), and **History** (a plain list of changes by day, with Undo)
   under the map's menu.

No new navigation: everything opens as a sheet from the map, Search and the "From your records" chips.

**Tests:** `scripts/pg-decisions-selftest.ts` on the synthetic set: each decision kind, then three full rebuilds
from nothing and three incremental ones; the graph is identical each time; undo returns the exact rows from before
(by `h`); a decision whose target disappears goes dormant and comes back when the target returns; record-routed
decisions change the record and `field_history`; replaying the log twice is a no-op.

## 5. Change history and provenance (item 5)

**Origin on every node and edge** (`origin` + `run_id`), one grammar:

| origin | Meaning |
|---|---|
| `record:<table>:<id>` | worked out from this record's own columns |
| `rule:<rule id>` | a derive rule (`rule:same-as-by-code`, `rule:topic-words`, `rule:doctor`) |
| `reader:<name>@<version>` | a reader saved the record (from `provenance.extractor`) |
| `ai:<model>@<prompt version>` | relation extraction or another AI suggestion |
| `decision:<id>` | the person's decision |
| `approved:<commit or date>` | the approved library |

```sql
CREATE TABLE IF NOT EXISTS pg_runs (
  id TEXT PRIMARY KEY NOT NULL, scope TEXT,
  kind TEXT NOT NULL,           -- build | reader | ai_extract | import | migrate
  name TEXT NOT NULL, version TEXT, model TEXT,
  started_at INTEGER NOT NULL, finished_at INTEGER, stats TEXT
);
CREATE TABLE IF NOT EXISTS pg_changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT,
  at INTEGER NOT NULL,
  op TEXT NOT NULL,             -- add | update | remove
  target TEXT NOT NULL,         -- node | edge
  id TEXT NOT NULL,
  cause TEXT NOT NULL,          -- run:<id> or decision:<id>
  before TEXT, after TEXT       -- JSON; only for causes other than a plain rebuild (see retention)
);
CREATE INDEX IF NOT EXISTS pg_changes_id ON pg_changes (id, seq);
CREATE INDEX IF NOT EXISTS pg_changes_scope ON pg_changes (scope, at);
```

And one new column on records: `provenance.run_id TEXT` (`ALTER TABLE ADD COLUMN`, safe at any schema version),
filled by readers and the import runner (`import/runner.ts` already has a job id; it becomes the run id).

**What is logged.** The diff save already knows which rows were added, changed and removed. Each becomes a
`pg_changes` row. For a plain rebuild (cause `run:<build>`) only `op, target, id, cause` are stored. For a reader,
an AI run or a decision, `before`/`after` are stored too.

**Retention** (in the weekly purge, `repo/maintenance.ts`): rebuild rows kept 30 days; reader, AI and decision rows
kept 1 year; at most 50,000 rows per person (oldest rebuild rows go first). Decisions themselves are never purged
while their person exists. Everything is removed with the person (`HEALTH_TABLES`).

**"Why is this here?"** `q.why(id)` walks back: the edge or node's origin, then the record, then its `provenance`
rows (document, page, quote, extractor), then the run, then the decision. It returns plain lines, for example:
- "From your pill bottle photo, Mar 2. Read by the label reader. You confirmed it."
- "Suggested by the AI on your phone from your visit note of Jan 5: 'started glargine 10 units for high
  sugars'. Not confirmed yet."
- "You said these are the same, Dec 3. Undo"

**Undo a reader's or the AI's additions.** `undoRun(runId)`:
- graph-only items (AI suggested edges) → `reject` decisions, one per item, so they stay gone after rebuilds;
- records the run created → soft-deleted through the repo **only if** they are still as the run left them (no
  `field_history` entry by the person since, still `suggested` or never edited). Anything the person touched is
  kept and listed: "3 kept because you changed them".

Shown on the import list ("Undo this file's additions") and in History.

**Tests:** `scripts/pg-provenance-selftest.ts`: every node and edge in the test-set build has a parseable origin;
`why` returns a non-empty chain for 100% of them; `undoRun` on a simulated reader run removes exactly its rows and
keeps the edited one; retention purge keeps decisions and drops old rebuild rows.

## 6. Graph RAG additions (item 6)

### 6a. Planned steps for questions with several parts

Today `search.ts` step 5 ("Multi-step questions and trends") works out the parts a question asks (who, where, why,
when, cost, which medicine) and **pins** passage groups into the first few hits (slot reservation). Another
engineer is improving that now. The plan keeps their output shape and moves the *finding* onto the query layer.

- New pure module `src/lib/kb/plan.ts` (not in `search.ts`): `plan(question, parsed) → Plan`, where `parsed` is
  what `search.ts` already works out (named things, asked kinds, time, parts). A plan is a list of typed steps:

  ```ts
  type PlanStep =
    | { op: 'thing'; name: string }                                   // resolve a named thing
    | { op: 'neighbors'; of: StepRef; rel: string[]; kind?: string[]; when?: When; pick?: 'first' | 'current' | 'all' }
    | { op: 'nearest'; of: StepRef; kind: string; day: StepRef }      // the visit nearest the day insulin started
    | { op: 'series'; of: StepRef; when?: When }
    | { op: 'passages'; of: StepRef; max: number };
  type Plan = { steps: PlanStep[]; pins: StepRef[] };                 // each pinned step keeps a slot
  ```

  "Which doctor started my insulin, and why?" →
  `thing(insulin)` → `neighbors(prescribed by, pick first)` → `nearest(visit_summary, day = insulin.first_on)` →
  `passages(visit, 2)`; pins: the doctor, the visit passage, the insulin record.
- `executePlan(q: GraphQuery, plan) → string[][]` returns **the same `pins` shape** `search.ts` uses today
  (groups of passage ids). So the change in `search.ts` is one call: `pins = [...pinsFromPlan, ...pins]`. It is made
  by the search owner after their current work lands (§10 WP7a), not by this design.
- Plans are written by rules (deterministic, a few ms). Gemma is **not** used to plan: an AI call before retrieval
  would break the "never a long AI wait" rule. If the rules find two or more parts but can't build a plan, the
  question is logged in development for the test set.
- Budget: plan + execute ≤ 10 ms Mac / 80 ms phone at 30x. Measured: the multi-step kind in kb-selftest (15/23 today)
  must rise, and no other kind may drop.

### 6b. Group summaries ("communities")

Groups are built by recipes in code (deterministic, so the same records always give the same groups), not by
clustering:

| Recipe (plug-in) | Members |
|---|---|
| condition | the condition; medicines `for` it; lab tests linked to it by approved `monitors`; doctors who prescribed those medicines or whose visits name it; its visits in the last 2 years |
| care team | current doctors, clinics, pharmacies, labs; for each, what they handle (medicines prescribed or filled, tests) |
| year | things active that year; visits, results out of range, medicines started or stopped, bills |

Core gives the machinery: `pg_groups (id, scope, recipe, key, title, member_sig, sensitive, built_at)`,
membership as `in group` edges, and `pg_group_text (group_id, kind 'facts'|'ai', text, model, member_sig, at)`.

- **Facts summary (always, instant):** written by code from members, for example "Type 2 diabetes since 2019.
  Medicines: metformin 1000 mg (Dr. Patel), insulin glargine since Mar 2024. A1c: 8.1% (Jan 2022) → 7.4% (Jan
  2026), range on your report 4.8–5.6." Numbers come from `series()`.
- **AI summary (optional):** written by Gemma on the phone, only when the phone is idle (and charging, for groups
  over 50 members), with the facts summary and member passages as the only input. Kept only if every number and
  date in it is found in its input (`answer.ts valuesIn`, the same check as `checkCitations`). Otherwise it is
  thrown away and the facts summary is used. Never written by a cloud AI.
- **Incremental:** `member_sig` = hash of member ids + their `h`. The rebuild's step 9 marks groups whose sig
  changed. The facts summary is rewritten at once (cheap). The AI summary is queued.
- **Used** when the question is big-picture ("overall", "how am I doing", "everything about my diabetes",
  "this year", "my care team"; plug-in word list in en/es/ht): the matching group's summary goes first as a
  source, cited like any passage, then the usual hits.
- **Private:** a group with any sensitive member is sensitive. For a cloud AI, its facts summary is rebuilt without
  the sensitive members, and its AI summary is never sent.

### 6c. Links read from visit notes

- **Input:** passages of documents whose kind is a visit note, a letter or a pasted note, and that name two or more
  things (from `pg_mentions`). Never passages from lab tables or bills (the rules readers own those).
- **Prompt:** the passage plus the list of things named in it (ids and names), and the closed list of rels the
  schema marks `aiMay: 'suggest'`. To start with: `for`, `started at` (medicine → visit), `stopped at`,
  `stopped because` (medicine → symptom/condition), `ordered` (visit → lab test or order), `referred to` (visit →
  doctor/clinic). Strict JSON: `[{a, rel, b, quote}]`.
- **Grounding** (`src/lib/reader/ground.ts`, reused): `findQuote(passage, quote)` must find the quote (error rate
  ≤ 0.15); both names must be in the quote (`nameIn`, with the plug-in's same-name test); the rel must fit the
  schema for the two kinds; health-meaning rels are refused by the schema (`madeBy` doesn't include `ai`).
  Anything that fails is dropped and counted.
- **Saved as suggestions**, in `pg_suggestions (id, scope, a_key, rel, b_key, passage_id, quote, model,
  prompt_rev, run_id, at)`. The derivation's step 6 adds them as `suggested` edges with `origin ai:…` and their
  proof passage. They show in "Check these". Yes = `confirm` decision, No = `reject` decision.
- **Cached** by (passage `h`, model, prompt_rev), so a rebuild never runs the AI again. Runs in the background at low
  priority, with Stop, a limit per idle window (20 passages), and on Gemma on the phone only. With a cloud key it
  runs only on non-sensitive passages and only with the notes consent (`cloudAllows('notes')`).
- **Measured:** `scripts/relation-testset/` (synthetic visit notes with known links) and
  `scripts/relation-bench-selftest.ts`. Floors: precision ≥ 0.9 after grounding, zero health-meaning rels, zero
  links across people. Recall is reported, with no floor at first.

## 7. pocket-graph: the open-source project (item 7)

### 7a. Name, packages, license

The project is **public and open source, named pocket-graph**. On Dec 15, 2026 the npm registry had no package named
`pocket-graph`, `@pocket-graph/core` or `pocketgraph`, and GitHub had no `pocket-graph` user or org. **Claim the npm
org `pocket-graph` and the GitHub org first** (before any public mention), and publish a 0.0.0 placeholder of the
unscoped name.

| Package | What | Runtime deps |
|---|---|---|
| `@pocket-graph/core` | schema, derive pipeline, decisions, change log, runs, query layer, passages/chunker, FTS + vector + fusion search primitives, groups machinery, doctor core, `Sql` and `Embedder` interfaces | none |
| `@pocket-graph/expo-sqlite` | `Sql` over expo-sqlite (SQLCipher, FTS5; sqlite-vec loader when enabled) | peer: expo-sqlite |
| `@pocket-graph/op-sqlite` | `Sql` over op-sqlite | peer: @op-engineering/op-sqlite |
| `@pocket-graph/bun-sqlite` | `Sql` over bun:sqlite, for tests and node-side tools | bun |
| `@pocket-graph/embed-litert` | optional `Embedder` over react-native-litert-lm (EmbeddingGemma); words-only search works without it | peer: react-native-litert-lm |
| `pocket-graph` | re-exports `@pocket-graph/core` (an easy name to find) | core |

**License: Apache-2.0.** Its explicit patent grant and patent-retaliation clause protect people (including companies
in regulated fields) who embed a storage-and-retrieval library, at no cost to anyone using it. MIT is simpler but
has no patent grant.

### 7b. Where the line is

| In pocket-graph (generic) | Stays in Super Health (health plug-in, `src/lib/health-graph/`) |
|---|---|
| Node layers, edges, proof, passages, names, mentions | Kinds (medicine, lab_test…), rels, cardinalities (`schema.ts`) |
| `defineSchema`, validation, quarantine | `POINT_SOURCES` (records → nodes), `thingKey` (RxNorm, LOINC, NPI, condition words) |
| Derive pipeline with plug-in hooks: `recordNodes`, `thingKey`, `edgeRules`, `textThings` | FK and text links, `REL_BY_KINDS`, drug classes, brand ↔ generic, Spanish and Creole words (`kb/vocab.ts`) |
| Decisions, undo, change log, runs, `why` grammar | Record-routed decisions (`onRecordDecision` → repo) |
| Query layer, `series` math (generic numbers and units) | Ranges "on their own report", cards, next fill, prices, library, approved layer |
| Chunker, FTS5 setup, RRF fusion, vector block search | The question parser and ranking in `kb/search.ts` (time words, asked kinds, parts) |
| Plan executor (typed steps) | Plan rules (which parts a health question asks) |
| Group machinery, facts-summary template helpers, value check for AI text | Group recipes (condition, care team, year), big-picture words |
| Grounded extraction helper (quote find, fuzzy match, value check: generic parts of `ground.ts`) | Readers (labs, bottles, said), FHIR, prompts, private-test rules |
| `sensitive` flag and `audience` parameter (mechanism) | What counts as sensitive (`isSensitiveName`, `SENSITIVE_TEXT`) |

`reader/ground.ts` splits: `fold`, `fuzzyFind`, `findQuote`, `numbersIn`, `valueIn` and `nameIn` are generic and go to
core (`@pocket-graph/core/ground`). The lab and bottle specs stay.

### 7c. Privacy rules the library keeps true (and states in its README)

1. **No network.** Core and adapters make no network calls (CI: no `fetch`, `XMLHttpRequest`, `WebSocket` or `http`
   imports under `src/lib/pocket-graph/`, and later in `packages/*/src` of the public repo).
2. **The app owns the database file and its encryption.** The library never opens a database itself. It takes a `Sql`.
3. **`audience` is required** on every call that returns text. `'cloud'` removes `sensitive` rows in SQL. There is no
   default.
4. **Sensitivity spreads:** an edge touching a sensitive node is sensitive; a group with a sensitive member is
   sensitive; a passage in a sensitive source is sensitive.
5. **Forget means forget:** `dropScope(scope)` removes every row of a scope from every `pg_*` table, the change log
   and decisions included. The app's delete-account path calls it.
6. **No telemetry**, ever.

In Super Health, on top of these: sensitive results never go to a cloud AI (the walk rule stays, now enforced by
`audience`), and AI summaries and relation extraction run on Gemma on the phone.

### 7d. Nothing health-specific, no real data, no names, no keys: rule and check

**Rule** (in pocket-graph's CONTRIBUTING.md and in Super Health's AGENTS.md for `src/lib/pocket-graph/`):
pocket-graph holds generic code and **synthetic, non-health** examples only. No health words, no real or realistic
personal data, no names of real people, no keys, tokens or database files. The test domain is a made-up
**field-notes app** (people, places, plants, trips, notes), built by a seeded generator.

**Check** (`scripts/pocket-graph-clean.ts`, run in Super Health CI on `src/lib/pocket-graph/**` and in
pocket-graph's own CI on the whole repo; any hit fails the build):
1. **Health words:** a denylist, matched case-insensitively on word stems in code, comments, docs and fixtures:
   patient, diagnos, medic, medicine, prescri, pharma, dose, lab result, loinc, rxnorm, npi, icd, snomed, fhir, hipaa,
   phi, clinic, doctor, physician, hospital, insulin, metformin, a1c, glucose, cholesterol, blood pressure, hiv,
   pregnan, std, symptom, condition (as a kind name), allerg, vaccine, diabetes, and a few more. The list lives in
   the script, with an allowlist file for reviewed false positives, each with a reason.
2. **Names:** fixtures may contain only names produced by the generator from its fixed made-up syllable list. A
   check flags capitalized two-word sequences in fixtures and docs that aren't in the generator's output.
3. **Secrets:** gitleaks (GitHub Action) on every push and PR, plus a regex pass for `AIza`, `sk-ant-`, `sk-`,
   `-----BEGIN`, `eyJ` (JWTs), and Supabase URLs and keys.
4. **Files:** no `*.db`, `*.sqlite`, `*.sqlite3`, `*.pdf`, `*.heic` or `*.jpg` outside `docs/images/` (allowlisted
   by hash).
5. **Imports:** core may not import `@/…`, `react-native`, `expo-*` or anything outside its package (ESLint
   `no-restricted-imports` + a script check). Core's `package.json` must have zero `dependencies`.

### 7e. Repo layout

```
pocket-graph/
  packages/
    core/          src/{schema,derive,decisions,changes,query,search,groups,ground,doctor,store}/ + test/
    expo-sqlite/   op-sqlite/   bun-sqlite/   embed-litert/   pocket-graph/ (re-export)
  examples/
    field-notes/   Expo app (SDK 58): notes, people, places, plants; map of links; ask with citations; "fix this" sheet
    node-cli/      bun script: build a graph from a folder of markdown files, query it
  fixtures/generator/  seeded synthetic field-notes data at 1x / 10x / 30x
  docs/            getting-started, concepts (layers, origins, decisions), schema, query, search, privacy, adapters, benchmarks
  scripts/clean-check.ts   (same as Super Health's)
  .github/workflows/ ci.yml (typecheck, tests on bun, adapter conformance, clean check, gitleaks), release.yml (changesets)
  README.md  CONTRIBUTING.md  SECURITY.md  CODE_OF_CONDUCT.md  LICENSE (Apache-2.0)  NOTICE
```

**README outline:** what it is (an on-phone graph for one person's data: dots, links with proof, decisions that
stick); why on the phone (privacy, offline, speed); 60-second example (define a schema, derive from rows, ask
`neighbors`, search with citations); concepts (records are truth, graph is derived, decisions, origins); adapters
and embedders; privacy guarantees (§7c); benchmarks (30x synthetic, Mac and phone); what it is not (not a server
graph database, not a query language, no sync); status and versioning; license.

**CONTRIBUTING:** the clean rule (§7d) first; synthetic data only, from the generator; every change has a test; the
adapter conformance suite must pass for every adapter; benchmarks may not regress more than 10% without a note;
changesets for releases; DCO sign-off (no CLA).

**SECURITY:** report privately via GitHub security advisories (not issues); scope (SQL injection through query
builders, leaks of `sensitive` rows through `audience: 'cloud'`, data left behind by `dropScope`); never attach real
personal data to a report; supported versions (latest minor).

**Test suite carried over** (synthetic only, rewritten for the field-notes domain): adapter conformance (from
`kb-scale-selftest`'s "incremental equals full"), derive equality, decisions survive rebuilds, provenance coverage,
query correctness and benchmark, fusion search golden tests, chunker offsets (from `kb/chunk.ts` and
`doc-parts-selftest`), grounding (`ground.ts` generic parts, from `reader-check-selftest`), schema quarantine.
Health test sets (`kb-testset`, `graph-testset`, `reader-testset`) **stay in Super Health**.

### 7f. How Super Health uses it without slowing down

- **Phase 1 (build 49 and until extraction): a folder in this repo, not a package.** Owner decision, Dec 15:
  **no npm workspaces and no root `package.json` change before build 49.** `package.json` has the owner's local
  changes, and switching Metro to a monorepo right before a release is a risk. So:
  - The generic core lives in **`src/lib/pocket-graph/`**, imported as `@/lib/pocket-graph/...` by the app. Inside
    the folder, files import each other with relative paths only.
  - The contracts are in `src/lib/pocket-graph/core/` (WP0, frozen: a change needs the architect). Implementations
    go in sibling folders: `src/lib/pocket-graph/{store,schema,derive,decisions,history,query,plan,groups,ground}/`.
  - Platform adapters import platform modules, so they sit **outside** the boundary:
    `src/lib/pocket-graph-adapters/expo-sqlite.ts` (later `@pocket-graph/expo-sqlite`). `scripts/kb/bun-sql.ts`
    already has the same shape as the pocket-graph `Sql` and serves the tests.
  - The health plug-in lives in **`src/lib/health-graph/`** and may import anything.
  - The boundary is enforced twice. ESLint (`eslint.config.js`, files `src/lib/pocket-graph/**`) refuses `@/…`, React,
    React Native, Expo and Node imports, and `fetch`, `XMLHttpRequest` and `WebSocket`.
    `scripts/pocket-graph-contracts-selftest.ts` also fails on any relative import that leaves the folder, any
    network call, or an app-domain word.
- **At extraction (WP9, after build 49):** the folder becomes `packages/pocket-graph/core` with npm workspaces (Expo
  SDK 58's Metro handles monorepos with no config; `metro.config.js` only adds `wasm` and stays). That PR must pass
  `npx expo export --platform ios`, `npx expo-doctor` and `npm why react-native` (one copy). Until then nothing
  about packages touches the app build.
- **Publishing:** a GitHub Action in Super Health runs the clean check, then `git subtree split --prefix
  packages/pocket-graph` (after extraction) and pushes to `pocket-graph/pocket-graph` main. Releases are cut from the public repo.
- **Phase 2 (after v0.5, when the API settles): the public repo becomes the source of truth.** Super Health depends
  on published versions. For local work, `npm link` or a `file:` override in a branch.
- **Rule for Super Health engineers:** code under `src/lib/pocket-graph/` may import only its own folder; anything
  health goes in `src/lib/health-graph/`. ESLint enforces it.

## 8. Privacy checklist for v3 (privacy-compliance and security review before release)

- `pg_*`, `pg_decisions`, `pg_changes`, `pg_runs`, `pg_suggestions`, `pg_quarantine` and `pg_groups` are in the
  encrypted database and in `HEALTH_TABLES` (delete person, delete everything).
- The change log stores before/after JSON of health facts. It is on the phone only, in the encrypted database,
  purged by retention, never in logs (development logs print counts, not content).
- `audience` is required. `askContext` passes `'cloud'` when `usingCloud(aiState())`. Tests assert zero sensitive
  passages, group texts or edges in cloud prompts across the test set (today's check, extended to groups and
  suggestions).
- AI group summaries and relation extraction: Gemma on the phone by default; with a cloud key only on non-sensitive
  passages and only with notes consent.
- The App Store privacy label doesn't change (nothing new leaves the phone).

## 9. Risks

| Risk | Effect | What we do |
|---|---|---|
| Build 49 deadline pushes a part out half-done | a broken graph on phones | the per-person `graph_v3` flag and the old tables kept in 49; Gate 2 decides; nothing is switched on without passing it |
| Search quality drops during the move | worse answers | WP3 is a rename first: hit-for-hit equality on all 259 questions before any logic change; floors in CI |
| Rebuild time on phones with record nodes and edges added | slow updates, JS jank | the `buildEdges` fix first; diff save; budget in §2; measured on a Release build on a device with a 10x person before switching anyone (graph-core §0e says this is still unmeasured) |
| Startup freeze (open TestFlight report) | app looks frozen | the migration and first build never run on the startup path; per-person switch; progress line |
| Decisions keyed to things whose key changes (a new LOINC backfill changes `name:` to `loinc:`) | a fix stops applying | key aliases: when a thing's key changes, the derivation records `old key → new key` in `pg_names` and decisions follow the alias; dormant decisions listed by the doctor |
| Two engineers in `search.ts` at once | merge conflicts | this design never edits it; WP3b and WP7a are done by its owner, after their current work |
| Quarantine in production hides a real link | missing facts | doctor finding in plain words; quarantine counts tracked in development; zero-quarantine test on the test sets |
| sqlite-vec with SQLCipher unverified (the SDK 58 docs don't say) | vector search above ~20k vectors stays in JS | keep the in-memory block (41 MB at 30x, dropped in the background); spike only if a real person goes over 20k |
| Public repos leak something health-specific or personal | trust, legal | §7d clean check in both repos' CI, gitleaks, generator-only fixtures, review on every PR touching `src/lib/pocket-graph/` |
| Workspace packages break the Expo build at extraction (duplicate RN, TS in node_modules) | broken builds | no workspaces before build 49 (§7f); at WP9 the extraction PR runs `expo export`, `expo-doctor` and `npm why react-native`; fall back to the current `@/` path with no workspace if needed |
| Change log grows | database size | compact rebuild rows; retention; 50k cap per person |

## 10. Work plan: parallel work packages

Each package owns its files. "Owns" means only that package edits them until it lands. Files not listed are not
touched. `npx tsc --noEmit` and `npx expo lint` pass on every PR, and so do the self-tests named.

```mermaid
flowchart LR
  WP0[WP0 contracts] --> WP1[WP1 store + adapters]
  WP0 --> WP2[WP2 schema]
  WP0 --> WP4[WP4 decisions, log, why]
  WP0 --> WP5[WP5 query layer]
  WP0 --> WP9a[WP9a pocket-graph repo + clean check]
  WP0 --> WP7c1[WP7c relation test set + extractor]
  WP0 --> WP7b1[WP7b groups core]
  WP1 --> WP3[WP3 derive move]
  WP2 --> WP3
  WP3 --> WP3b[WP3b search.ts table rename<br/>search owner]
  WP3 --> WP6[WP6 migration + callers]
  WP4 --> WP6
  WP5 --> WP6
  WP6 --> WP7a[WP7a planner<br/>search owner joins]
  WP6 --> WP8[WP8 screens]
  WP6 --> WP7b2[WP7b groups in Ask]
  WP6 --> WP7c2[WP7c suggestions in graph]
  WP8 --> WP9b[WP9b example app + v0.1 publish]
  WP6 --> WP10[WP10 cleanup, build 50]
```

| WP | Who | Owns (creates or edits) | Depends on | Acceptance |
|---|---|---|---|---|
| **WP0 Contracts** (done, Dec 15) | architect | `src/lib/pocket-graph/core/{sql,model,schema,decisions,history,query,plan,embed,store,plugin,index}.ts`, the boundary rule in `eslint.config.js`, `scripts/pocket-graph-contracts-selftest.ts`, this doc | — | `npx tsc --noEmit` and `npx expo lint` clean; the contracts self-test passes (71 checks) and fails on a planted app import, network call or domain word |
| **WP1 Store and adapters** | mobile-engineer A | `src/lib/pocket-graph/store/*` (DDL, `ensure`, `dropScope`, diff save moved from `kb/write.ts`; implements `GraphStore`), `src/lib/pocket-graph-adapters/expo-sqlite.ts` (a `Sql` over the app's database; `kb/phone.ts phoneSql` is the model), `scripts/pg-adapter-selftest.ts` (uses `scripts/kb/bun-sql.ts`) | WP0 | conformance suite passes on bun-sqlite; expo-sqlite adapter opens the encrypted DB in the simulator (FTS5 works, same as the kb check today) |
| **WP2 Schema** | mobile-engineer B | `src/lib/pocket-graph/schema/*` (implements `DefineSchema` → `CompiledSchema`), `src/lib/health-graph/schema.ts`, `scripts/schema-check-selftest.ts`; `skills.ts` only to re-export `PointKind` | WP0 | known-bad fixtures quarantined; dev throws; `skills-selftest` passes |
| **WP3 Derive move** | owner of `kb/build.ts` | `src/lib/pocket-graph/derive/*` (runs a `GraphPlugin`), `src/lib/health-graph/{records,derive,codes}.ts` (the health `GraphPlugin`), `src/lib/graph/links.ts` (`buildEdges` speed fix, then moved), `src/lib/kb/{build,store,write,phone}.ts` (become thin re-exports), `src/lib/health-graph/dates.ts` (B1), the facility field on documents saved from a VA / Blue Button export (B3: `src/lib/records-import.ts` and `src/lib/repo/records.ts`, the paths that save those files; not `src/lib/va.ts`, which holds VA copay rules), `scripts/kb-scale-selftest.ts`, new kb-unit cases | WP1, WP2 | kb-selftest **hit-for-hit equal** to before on 259 questions (except questions changed by the §11 fixes, each reviewed); kb-scale incremental = full; 30x "add 10 documents" ≤ 300 ms build on Mac; zero quarantine on the test sets; §11 bugs B1, B2, B3, B-speed fixed with their tests |
| **WP3b search.ts rename** | search owner | `src/lib/kb/search.ts`, `answer.ts` (table names only) | WP3, their current work | same as WP3 |
| **WP4 Decisions, log, why** | mobile-engineer C | `src/lib/pocket-graph/{decisions,history}/*` (implement `DecisionsApi`, `HistoryApi`, the `why` walk), `src/lib/health-graph/decisions.ts` (the `RecordDecisionHook` to repo), `src/lib/repo/schema.ts` (only: `provenance.run_id` column and the new tables in `HEALTH_TABLES`), `scripts/pg-decisions-selftest.ts`, `scripts/pg-provenance-selftest.ts` | WP0 (against WP1's bun store) | §4 and §5 tests pass |
| **WP5 Query layer** | mobile-engineer D or performance-engineer | `src/lib/pocket-graph/query/*` (implements `GraphQuery` over `Sql`), `scripts/pg-query-selftest.ts`, `scripts/pg-query-bench.ts` | WP0 (fixtures from WP1's bun store) | correctness on the synthetic set; §2 budget at 30x on Mac; phone numbers measured on a Release build before WP6 ships |
| **WP6 Migration and callers** | architect + mobile-engineer A | `src/lib/health-graph/{index,facts,migrate}.ts`, `src/lib/graph.ts` (becomes re-exports), `src/lib/ai-ask.ts`, `src/lib/sensor-tools.ts` (one call), `src/lib/proactive.ts`, `src/components/health-search.tsx`, `src/app/(home,you,map,more,ask)/tools/graph.tsx` (data loading only), `src/lib/graph/map.ts` (input type), `scripts/pg-migrate-selftest.ts`; deletes `graph/walk.ts` and `graph/store.ts` only after `graph-walk-selftest`'s questions pass on v3 | WP3, WP4, WP5 | migration test (§1e); kb-selftest floors and today's numbers; graph-walk test set ≥ its Phase 2 numbers through `askContext`; graph-map-selftest passes; zero private to cloud |
| **WP7a Planner** | search owner + architect | `src/lib/kb/plan.ts` (health plan rules → `Plan`), `src/lib/pocket-graph/plan/execute.ts` (implements `ExecutePlan`), then one hook in `search.ts` (search owner) | WP6 | multi-step 15/23 rises; no kind drops; plan ≤ 10 ms Mac at 30x |
| **WP7b Groups** | mobile-engineer B | `src/lib/pocket-graph/groups/*`, `src/lib/health-graph/groups.ts` (the `GroupRecipe`s), big-picture words in `health-graph/words.ts` (not `vocab.ts`), `scripts/pg-groups-selftest.ts`; Ask wiring in `health-graph/index.ts` after WP6 | WP0; Ask part after WP6 | groups identical across rebuilds; AI text with a number not in its input is rejected; sensitive groups never in cloud prompts; new big-picture questions in a new test-set file pass |
| **WP7c Relation extraction** | mobile-engineer C | `src/lib/health-graph/relations.ts`, `src/lib/pocket-graph/ground/*` (generic part moved from `reader/ground.ts`, which re-exports), `scripts/relation-testset/`, `scripts/relation-bench-selftest.ts` | WP0, WP2; graph wiring after WP6 | precision ≥ 0.9 grounded, zero health-meaning rels, cache prevents reruns; `reader-check-selftest` still passes |
| **WP8 Screens** | mobile-engineer D + plain-language-writer + accessibility-reviewer | `src/components/graph-fix-sheet.tsx`, `src/components/why-sheet.tsx`, `src/components/graph-history.tsx`, hooks into `tools/graph.tsx` (UI parts) and `health-search.tsx` (one button), i18n keys in all locales | WP6 | qa-tester walk-through: each decision, undo, "Check these", "Why is this here?"; VoiceOver labels; plain words reviewed |
| **WP9a pocket-graph repo** | architect | (after build 49 for the workspace move) public repo scaffold, the move of `src/lib/pocket-graph/` to `packages/pocket-graph/core` with npm workspaces, `scripts/pocket-graph-clean.ts` (in both repos), CI workflows, README, CONTRIBUTING, SECURITY, LICENSE, fixture generator | WP0 | clean check passes on `packages/pocket-graph/**` and fails on a planted health word, a planted name and a planted key |
| **WP9b Example and v0.1** | mobile-engineer A | `examples/field-notes`, docs, subtree-split action, changesets | WP8 (API settled) | example runs on iOS and Android simulators; `npm pack` contents reviewed; owner approves the publish |
| **WP10 Cleanup (build 50)** | mobile-engineer A | drops `kb_*`, `graph_links`, `graph_vectors`; removes old re-exports and `graph/migrate.ts` | WP6 shipped one build | `schema-selftest` and all self-tests pass |

### 10a. Build 49: the whole graph database ships

Owner decision (Dec 15, 2026): **the full graph database ships in build 49**, not spread over builds. Every item (1–7)
is in build 49, verified on the iOS simulator and an Android emulator. Only WP10 (dropping the old tables) waits for
build 50. That isn't a feature: it keeps a safe way back if build 49 has a problem on a real phone.

To land everything as fast as is safe, the work runs in four lanes at once, joined at three gates:

| Step | Lanes running together | Gate (all must pass before the next step) |
|---|---|---|
| **1. Contracts** (done Dec 15) | WP0 | types compile; lint clean; contracts self-test passes |
| **2. Build the parts** | Lane A: WP1 → WP3 (with the §11 bugs) · Lane B: WP2, then WP7c extractor and test set · Lane C: WP4, then WP7b groups core · Lane D: WP5, then plan executor (WP7a core part) · Side: WP9a repo and clean check, WP8 screens built against WP0 types with a fake `GraphQuery` | **Gate 1:** WP3 hit-for-hit equal on 259 questions (except the questions the §11 fixes change, each reviewed), every self-test listed in §10 green, Mac budgets in §2 met |
| **3. Switch over** | WP6 (callers, migration, flag per person) · then WP3b and the WP7a hook in `search.ts` by the search owner · WP7b and WP7c wiring · WP8 screens wired | **Gate 2:** simulator walk-through (qa-tester) on iOS and Android: a fresh install, an upgrade from build 48 with a 10x person (migration, progress line, no startup freeze), Ask / Search / map / graph doctor, each decision and undo, "Why is this here?", "Check these", a private result kept from a cloud prompt; kb-selftest floors and today's numbers |
| **4. Release check** | performance-engineer: Release build, 10x person, phone numbers against §2 · privacy-compliance and security-reviewer: §8 · WP9b: example app and pocket-graph v0.1 (publishing waits for the owner's yes) | **Gate 3:** release-manager's checklist; the owner says yes to the build |

If a part misses Gate 2, the `graph_v3` flag stays off for everyone and build 49 ships with v3 built but not
switched on. The old tables are still there in build 49, so there is no data risk. This is the only fallback. The
plan is for everything to pass.

Both platforms: every test that touches the phone is run on the iOS simulator and an Android emulator (expo-sqlite
with SQLCipher and FTS5 on both). Gemma-dependent steps (AI summaries, relation extraction) are measured on the Mac
with the test set and checked on one iPhone and one Android phone before they're turned on by default.

## 11. Known bugs fixed as part of the unified graph (in WP3)

These are fixed in the derivation (WP3). Each fix gets a test, so it can't come back. Each is a plug-in fix
(health-specific), except where noted.

**B1. Passages dated by the date of birth.** `kb/build.ts dayIn` takes the *first* date written in a passage. It
reads `dayIn(text.slice(0, 400))` for the document head (line 306) and `dayIn(c.text)` per passage (line 320). Lab
report and visit note headers print the date of birth first ("DOB: 05/06/1972"), so those passages get
`on_date = 1972-05-06`. That breaks "newest first", time filters and trends.
- Fix: `dayIn(text, { skip })` gets a list of labels whose date is never the passage's day: `DOB`, `D.O.B.`, `date of
  birth`, `birth date`, `born`, `fecha de nacimiento`, `FN`, `dat nesans`, plus `printed`, `page printed` and
  `expires`. It prefers labels that are the day of care, in this order: `collected`, `collection date`, `drawn`,
  `specimen`, `visit date`, `date of service`, `DOS`, `seen on`, `encounter`, `reported`, `resulted`. Only then does
  it take the first other date.
- Belt and braces: a date equal to the person's own birth date (`people.birth_date`, when known) is never a
  passage's day. A date before the person was born is never a passage's day.
- The label lists live in the plug-in (`health-graph/dates.ts`). The core takes a `dayOf(text, ctx)` hook with this
  generic "skip labelled dates" helper.
- Test: new kb-unit cases (Labcorp, Quest, VA and visit-note headers, with the DOB before the collected date, in
  English and Spanish), and a kb-testset check that no passage's `on_date` equals the test person's birth date.

**B2. Wrong "for" links (Glucose Tablets "for" high blood pressure and retinopathy).** `graph/links.ts` (lines
197–205) links a medicine "for" every condition that shares one word of 4+ letters with its reason, or one approved
topic. "Low blood sugar" shares "blood" with "High blood pressure". The diabetes topic covers retinopathy. So a loose
word or a broad topic makes a "for" link.
- Fix:
  - A "for" link from the medicine's reason needs the reason to **name the condition**: the same `condKey`
    (canonical condition words, as `kb/build.ts` groups conditions), or every distinctive word of the condition's
    key in the reason. Common words (`blood`, `high`, `low`, `pressure`, `level`, `pain`, `chronic`, `disease`,
    `type`) never count as distinctive.
  - A shared topic alone makes only a **suggested** "for" link (confidence 0.5, shown in "Check these"), never a
    confirmed one. It is made only when the medicine is in a drug class the plug-in knows treats that condition
    (from the approved links), so glucose tablets (a sugar, for low sugar) aren't "for" retinopathy.
  - The schema (§3) marks `for` with `madeBy: ['record', 'person', 'rule', 'ai']` and rule-made `for` edges
    `suggested` unless the match is exact.
- Test: graph-core and kb unit cases: Glucose Tablets (reason "low blood sugar") has no "for" to hypertension or
  retinopathy; metformin (reason "diabetes") still has "for" to type 2 diabetes; lisinopril (reason "BP") still has
  "for" to hypertension (BP → hypertension through `canon`). The kb-selftest multi-step questions that use "for" may
  not drop.

**B3. VA lab results not linked to the VA clinic.** Rows from a VA export have no `lab_id`. Often there is no
`lab_reports` row, or there is one with only `lab_name` text. So no lab result → clinic link exists, and `search.ts`
works around it by matching report days.
- Fix, in the derivation's edge rules (step 3), in this order: a lab result's own `lab_id`; else its report's
  `lab_id`; else its report's `lab_name` resolved to a care contact (`resolveContact`, after the B-speed fix); else
  the clinic that issued the **document it came from** (provenance `document_id` → that document's sender or
  facility, read from the export header by the VA reader and stored on the document row). The link is `tested at`,
  with `origin rule:tested-at-inherited` and the provenance passage as proof.
- Once the links exist, the search owner can remove the report-day workaround in `search.ts` (their call, in WP3b).
  The question "which A1c results were done at the VA" must pass without it.
- Test: graph-records and kb test cases on the VA export fixture: every VA lab result has exactly one `tested at`
  (the cardinality from §3), pointing at the VA clinic; Labcorp and Quest results still point at their labs.

**B-speed. `buildEdges` holds the JS thread for about 1 s at 30x** (graph-core §0e). Precompute contact name words
once; check same-as with a Set instead of `out.some`. Target: about 0.2 s at 30x on the Mac. This is done first in
WP3, because B3 adds more name resolution.
