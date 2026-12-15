/**
 * The knowledge base's tables (docs/architecture/graph-core.md §0e). They live in the same encrypted
 * SQLite database as the records, and are built from them: records and documents stay the source of
 * truth, and the knowledge base can always be rebuilt from them.
 *
 *   kb_sources   one per document, photo, visit note, chat summary and record
 *   kb_passages  sources cut into short passages that remember where they came from (page, characters)
 *   kb_things    one per real thing: a medicine (by ingredient), a lab test, a condition, a doctor…
 *   kb_names     every name a thing goes by (brand and generic, "HbA1c", "Dr. Patel")
 *   kb_mentions  which passages name which thing, with the exact words
 *   kb_records   which record rows belong to which thing (each A1c result → the A1c test)
 *   kb_links     thing → thing, typed, with how sure, from when to when, and who made it
 *   kb_proof     the passages that prove each link, with the quote
 *   kb_fts       full-text index (FTS5, BM25 ranking) over passages and thing names
 *   kb_vectors   EmbeddingGemma meaning-numbers for passages and things
 *
 * `Sql` is the small database interface the knowledge base uses, so the same code runs on the phone
 * (expo-sqlite, SQLCipher) and in the Mac tests (bun:sqlite).
 */
export type Bind = string | number | null | Uint8Array;
export type Sql = {
  all<T = Record<string, any>>(sql: string, ...params: Bind[]): Promise<T[]>;
  run(sql: string, ...params: Bind[]): Promise<void>;
  exec(sql: string): Promise<void>;
  /** Several writes as one transaction. */
  tx(f: () => Promise<void>): Promise<void>;
};

/** 3: passages remember their key (h), their mentions' key (mh) and their full-text row (fts); mentions
 *  their order; kb_meta what the last build looked for, so a change saves only what changed. */
export const KB_VERSION = 3;

export const KB_DDL = `
CREATE TABLE IF NOT EXISTS kb_sources (
  id TEXT PRIMARY KEY NOT NULL, person_id TEXT NOT NULL,
  ref TEXT NOT NULL,            -- 'documents:<id>' or a record ref '<table>:<id>'
  kind TEXT NOT NULL,           -- document subkind or point kind
  title TEXT NOT NULL,
  on_date TEXT,                 -- partial ISO
  ended TEXT,                   -- the day this row stopped being true ('' unknown day); NULL while true
  sensitive INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'confirmed',
  text_hash TEXT NOT NULL,
  summary TEXT,                 -- a short guide to the source, written by the AI on the phone (optional)
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS kb_sources_person ON kb_sources (person_id, ref);
CREATE TABLE IF NOT EXISTS kb_passages (
  id TEXT PRIMARY KEY NOT NULL, source_id TEXT NOT NULL, person_id TEXT NOT NULL,
  n INTEGER NOT NULL,           -- order within the source
  page INTEGER,                 -- page number when the source has pages
  pos_start INTEGER NOT NULL, pos_end INTEGER NOT NULL, -- character offsets in the source's text
  on_date TEXT,                 -- the passage's own date (a long export holds years), else its source's
  text TEXT NOT NULL,
  sensitive INTEGER NOT NULL DEFAULT 0,
  h TEXT NOT NULL DEFAULT '',   -- changes when the row or its search text would (build.ts KbPassage.h)
  mh TEXT NOT NULL DEFAULT '',  -- changes when the things named in it would
  fts INTEGER                   -- its kb_fts rowid, to replace just this passage's search row
);
CREATE INDEX IF NOT EXISTS kb_passages_source ON kb_passages (source_id, n);
CREATE TABLE IF NOT EXISTS kb_things (
  id TEXT PRIMARY KEY NOT NULL, person_id TEXT NOT NULL,
  kind TEXT NOT NULL,           -- medicine | supplement | lab_test | condition | symptom | allergy | doctor | pharmacy | lab | clinic | vaccine | procedure | insurance | person
  name TEXT NOT NULL,
  code_system TEXT, code TEXT,  -- rxnorm | loinc | npi | name
  state TEXT NOT NULL DEFAULT 'current', -- current | past
  sensitive INTEGER NOT NULL DEFAULT 0,
  suggested INTEGER NOT NULL DEFAULT 0,
  first_on TEXT, last_on TEXT,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS kb_things_person ON kb_things (person_id, kind);
CREATE TABLE IF NOT EXISTS kb_names (thing_id TEXT NOT NULL, person_id TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (thing_id, name));
CREATE INDEX IF NOT EXISTS kb_names_person ON kb_names (person_id);
CREATE TABLE IF NOT EXISTS kb_mentions (thing_id TEXT NOT NULL, passage_id TEXT NOT NULL, person_id TEXT NOT NULL, quote TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0, -- the order it was found in the passage; -1 for a record's own thing
  day TEXT,                     -- the passage's day (else its source's), for "newest first" without a join
  doc INTEGER NOT NULL DEFAULT 0, -- 1 when the passage is in a document (not a record's own line)
  PRIMARY KEY (thing_id, passage_id));
CREATE INDEX IF NOT EXISTS kb_mentions_passage ON kb_mentions (passage_id);
CREATE INDEX IF NOT EXISTS kb_mentions_doc ON kb_mentions (thing_id, doc, day, passage_id, person_id);
CREATE TABLE IF NOT EXISTS kb_records (
  ref TEXT NOT NULL, thing_id TEXT NOT NULL, person_id TEXT NOT NULL, on_date TEXT,
  role TEXT NOT NULL DEFAULT 'own',  -- own: the row is this thing; about: an event row about it (a price, a refill, a visit)
  PRIMARY KEY (ref, thing_id)
);
CREATE INDEX IF NOT EXISTS kb_records_thing ON kb_records (thing_id, on_date);
CREATE TABLE IF NOT EXISTS kb_links (
  id TEXT PRIMARY KEY NOT NULL, person_id TEXT NOT NULL,
  a TEXT NOT NULL, rel TEXT NOT NULL, b TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 1,
  made_by TEXT NOT NULL,        -- record | person | builder | mentions
  suggested INTEGER NOT NULL DEFAULT 0,
  valid_from TEXT, valid_until TEXT,
  weight REAL NOT NULL DEFAULT 1 -- for 'mentioned with': how many passages name both
);
CREATE INDEX IF NOT EXISTS kb_links_a ON kb_links (person_id, a);
CREATE INDEX IF NOT EXISTS kb_links_b ON kb_links (person_id, b);
CREATE TABLE IF NOT EXISTS kb_proof (link_id TEXT NOT NULL, passage_id TEXT NOT NULL, quote TEXT NOT NULL, PRIMARY KEY (link_id, passage_id));
CREATE VIRTUAL TABLE IF NOT EXISTS kb_fts USING fts5(text, ref UNINDEXED, person UNINDEXED, day UNINDEXED, tokenize = 'porter unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS kb_vectors (ref TEXT NOT NULL, person_id TEXT NOT NULL, model TEXT NOT NULL, dim INTEGER NOT NULL, text_hash TEXT NOT NULL, vec BLOB NOT NULL, PRIMARY KEY (ref, model));
CREATE INDEX IF NOT EXISTS kb_vectors_person ON kb_vectors (person_id, model);
CREATE TABLE IF NOT EXISTS kb_meta (
  person_id TEXT PRIMARY KEY NOT NULL,
  sig TEXT NOT NULL,            -- the records' signature it was built from
  built_at INTEGER NOT NULL,
  name_sig TEXT,                -- the names it looked for (build.ts KbCache.nameSig)
  state TEXT NOT NULL DEFAULT 'ok' -- 'writing' while being saved: a save cut short is redone in full
);
`;

const KB_TABLES = ['kb_sources', 'kb_passages', 'kb_things', 'kb_names', 'kb_mentions', 'kb_records', 'kb_links', 'kb_proof', 'kb_fts', 'kb_vectors', 'kb_meta'];

/** Bumped whenever kb_vectors is written or emptied, so search's in-memory copy of the vectors is redone. */
export const kbVectorGen = { n: 0 };

const ready = new WeakSet<Sql>();
/**
 * Create the tables; when their layout changed (KB_VERSION), drop and recreate them (they are rebuilt from
 * the records). The meaning-numbers (kb_vectors) are kept: their layout has not changed, and they are kept
 * per passage text, so a rebuild does not make the phone embed every passage again.
 */
export async function ensureKb(sql: Sql) {
  if (ready.has(sql)) return;
  await sql.exec('CREATE TABLE IF NOT EXISTS kb_schema (v INTEGER NOT NULL)');
  const v = (await sql.all<{ v: number }>('SELECT v FROM kb_schema LIMIT 1'))[0]?.v;
  if (v !== KB_VERSION) {
    await sql.tx(async () => {
      for (const t of KB_TABLES) if (t !== 'kb_vectors') await sql.run(`DROP TABLE IF EXISTS ${t}`);
      await sql.run('DELETE FROM kb_schema');
      await sql.run('INSERT INTO kb_schema (v) VALUES (?)', KB_VERSION);
    });
  }
  await sql.exec(KB_DDL);
  ready.add(sql);
}

/** Forget one person's knowledge base (it is rebuilt from their records). */
export async function dropPerson(sql: Sql, person: string) {
  await sql.tx(async () => {
    await dropPersonRows(sql, person);
    await sql.run('DELETE FROM kb_vectors WHERE person_id = ?', person);
    await sql.run('DELETE FROM kb_meta WHERE person_id = ?', person);
  });
  kbVectorGen.n++;
}

/** Every built row of one person (not their meaning-numbers, which are kept by passage text). */
export async function dropPersonRows(sql: Sql, person: string) {
  await sql.run('DELETE FROM kb_proof WHERE link_id IN (SELECT id FROM kb_links WHERE person_id = ?)', person);
  for (const t of ['kb_sources', 'kb_passages', 'kb_things', 'kb_names', 'kb_mentions', 'kb_records', 'kb_links']) await sql.run(`DELETE FROM ${t} WHERE person_id = ?`, person);
  await sql.run('DELETE FROM kb_fts WHERE person = ?', person);
}
