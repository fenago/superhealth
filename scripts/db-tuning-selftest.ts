// @ts-nocheck -- a bun script (bun:sqlite, Bun.spawnSync): checked by running it, not by the app's tsc.
/**
 * Database tuning checks (repo/tuning.ts, repo/codes.ts, pocket-graph store/ddl.ts, repo/schema.ts INDEX_DDL).
 * Run: bun scripts/db-tuning-selftest.ts   (add --big for a 4x larger graph)
 *
 * 1. Builds a populated database with the schema of the last commit (git a4e8cd1: repo/schema.ts and
 *    pocket-graph store/ddl.ts), times the real walk queries and prints their plans (BEFORE).
 * 2. Opens it the way db.ts does now (pragmas, ensureSchema, v3, the new pg DDL): every row kept, user_version 3,
 *    record_codes is STRICT, the pragmas are set, then the same queries again (AFTER) with the new indexes used.
 * 3. Trigram search: misspelled and partial words found, kept in step by triggers (insert, replace, delete),
 *    and its size cost.
 * 4. Codes backfill on the existing rows; negative_facts reads every "no" and follows undo.
 * 5. The care jobs: switch to incremental auto-vacuum (timed), incremental_vacuum, quick_check.
 */
import { Database } from 'bun:sqlite';
import { mkdtempSync, writeFileSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import * as NEW from '@/lib/repo/schema';
import * as TUNE from '@/lib/repo/tuning';
import { backfillCodes, CODES_STAMP } from '@/lib/repo/codes';
import { PG_DDL } from '@/lib/pocket-graph/store/ddl';
import { QUERY_INDEXES } from '@/lib/pocket-graph/query/rows';
import { DECISIONS_DDL } from '@/lib/pocket-graph/decisions/ddl';

let fails = 0;
const check = (name: string, ok: boolean, got?: unknown) => {
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` → ${JSON.stringify(got)}`}`);
};
const BIG = process.argv.includes('--big') ? 4 : 1;
const root = resolve(import.meta.dir, '..');

function conn(db: Database) {
  const flat = (p: unknown[]) => (p.length === 1 && Array.isArray(p[0]) ? p[0] : p);
  return {
    execSync: (sql: string) => db.exec(sql),
    // Prepared and finalized each time (like expo-sqlite): a cached, half-read statement would lock DROP INDEX.
    getAllSync: (sql: string, ...p: unknown[]) => {
      const st = db.prepare(sql);
      try {
        return st.all(...flat(p));
      } finally {
        st.finalize();
      }
    },
    getFirstSync: (sql: string, ...p: unknown[]) => {
      const st = db.prepare(sql);
      try {
        return st.all(...flat(p))[0] ?? null;
      } finally {
        st.finalize();
      }
    },
    runSync: (sql: string, ...p: unknown[]) => {
      const r = db.prepare(sql).run(...flat(p));
      return { changes: r.changes, lastInsertRowId: Number(r.lastInsertRowid) };
    },
    withTransactionSync: (f: () => void) => db.transaction(f)(),
  };
}
function fromGit(path: string, fix = (s: string) => s) {
  const src = Bun.spawnSync(['git', 'show', `a4e8cd1:${path}`], { cwd: root }).stdout.toString();
  if (!src) throw new Error(`could not read ${path} from git`);
  const dir = mkdtempSync(join(tmpdir(), 'sh-tune-'));
  const file = join(dir, path.split('/').pop()!);
  writeFileSync(file, fix(src));
  return require(file);
}
const OLD = fromGit('src/lib/repo/schema.ts', (s) => s.replace("'@/data/form.json'", JSON.stringify(join(root, 'src/data/form.json'))));
const OLD_PG = fromGit('src/lib/pocket-graph/store/ddl.ts');
const OLD_Q = fromGit('src/lib/pocket-graph/query/rows.ts', (s) => s.replace(/^import type .*$/gm, ''));

/* ------------------------------------------------------------------ 1. the old database, populated */
const dir = mkdtempSync(join(tmpdir(), 'sh-tune-db-'));
const file = join(dir, 'superhealth2.db');
const raw = new Database(file);
const c = conn(raw);
c.execSync('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA temp_store = MEMORY;');
c.execSync(OLD.V1_DDL + 'PRAGMA user_version = 1;');
OLD.migrateToV2(c);
OLD.ensureSchema(c);
c.execSync(OLD_PG.PG_DDL);
for (const q of OLD_Q.QUERY_INDEXES) c.execSync(q);
c.execSync(DECISIONS_DDL);

const T = 1_765_000_000_000;
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <X>(xs: X[]) => xs[Math.floor(rnd() * xs.length)];
const WORDS = 'metformin lisinopril atorvastatin cholesterol pressure glucose hemoglobin kidney thyroid doctor visit follow up refill pharmacy result normal high low range fasting morning evening dizzy tired headache cough fever pain knee back chest breath insulin dose increase decrease stop start weekly daily nurse clinic report panel liver sodium potassium creatinine'.split(' ');
const sentence = (n: number) => Array.from({ length: n }, () => pick(WORDS)).join(' ');
const people = ['me', 'kid1', 'mom1'];
for (const p of people.slice(1)) c.runSync(`INSERT INTO people (id, name, relation, created_at, updated_at) VALUES (?, ?, 'other', ?, ?)`, p, p, T, T);
c.runSync(`INSERT OR IGNORE INTO people (id, name, relation, created_at, updated_at) VALUES ('me', 'Me', 'me', ?, ?)`, T, T);

const MEDS = ['Metformin 500 mg tablet', 'Lisinopril 10 mg', 'Atorvastatin 20mg', 'Levothyroxine 50 mcg', 'Vitamin D3 2000 IU', 'Lipitor 10 mg', 'Hydrocodone / Acetaminophen 5-325', 'Zorbax 12 mg'];
const CONDS = ['High blood pressure', 'Type 2 diabetes', 'Asthma', 'High cholesterol', 'Feeling off lately', 'GERD'];
const VAX = ['Flu shot', 'COVID-19 booster', 'Shingrix', 'Tdap', 'Mystery vaccine'];
const VITALS = ['Blood pressure', 'Weight', 'Heart rate', 'Heart rate recovery', 'Oxygen level'];
c.withTransactionSync(() => {
  for (const p of people) {
    for (let i = 0; i < 60 * BIG; i++) c.runSync(`INSERT INTO medications (id, person_id, raw_text, status, source, created_at, updated_at) VALUES (?, ?, ?, ?, 'typed', ?, ?)`, `m-${p}-${i}`, p, pick(MEDS), i % 17 === 0 ? 'rejected' : 'confirmed', T + i, T + i);
    for (let i = 0; i < 20 * BIG; i++) c.runSync(`INSERT INTO conditions (id, person_id, label, category, status, source, created_at, updated_at) VALUES (?, ?, ?, 'condition', ?, 'typed', ?, ?)`, `c-${p}-${i}`, p, pick(CONDS), i % 9 === 0 ? 'rejected' : 'confirmed', T, T);
    c.runSync(`INSERT INTO conditions (id, person_id, code, label, category, status, source, created_at, updated_at) VALUES (?, ?, 'f_colon', 'Colon cancer', 'family_history', 'confirmed', 'typed', ?, ?)`, `fh-${p}`, p, T, T);
    for (let i = 0; i < 10 * BIG; i++) c.runSync(`INSERT INTO vaccines (id, person_id, name, status, source, created_at, updated_at) VALUES (?, ?, ?, 'confirmed', 'typed', ?, ?)`, `v-${p}-${i}`, p, pick(VAX), T, T);
    for (let i = 0; i < 200 * BIG; i++) c.runSync(`INSERT INTO vitals (id, person_id, name, value_text, status, source, created_at, updated_at) VALUES (?, ?, ?, '1', 'confirmed', 'typed', ?, ?)`, `vt-${p}-${i}`, p, pick(VITALS), T, T);
    for (let i = 0; i < 600 * BIG; i++) c.runSync(`INSERT INTO lab_results (id, person_id, test_key, name, value, status, source, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 'confirmed', 'typed', ?, ?)`, `l-${p}-${i}`, p, pick(['a1c', 'ldl', 'tsh', 'zz']), pick(['Hemoglobin A1c', 'LDL Cholesterol', 'TSH', 'Weird thing']), T, T);
    c.runSync(`INSERT INTO care_contacts (id, person_id, kind, name, npi, status, source, created_at, updated_at) VALUES (?, ?, 'doctor', 'Dr Good', '1234567893', 'confirmed', 'typed', ?, ?)`, `cc-${p}`, p, T, T);
    c.runSync(`INSERT INTO care_contacts (id, person_id, kind, name, npi, status, source, created_at, updated_at) VALUES (?, ?, 'doctor', 'Dr Typo', '1234567890', 'confirmed', 'typed', ?, ?)`, `cc2-${p}`, p, T, T);
    for (let i = 0; i < 800 * BIG; i++)
      c.runSync(`INSERT INTO graph_links (id, person_id, a_ref, rel, b_ref, made_by, status, source, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'typed', ?, ?, ?)`,
        `gl-${p}-${i}`, p, `medications:m-${p}-${i % 60}`, pick(['for', 'mentions', 'follow up for']), `conditions:c-${p}-${i % 20}`, i % 3 ? 'person' : 'rule', i % 11 === 0 ? 'rejected' : 'confirmed', T, T, i % 13 === 0 ? T : null);
  }
  c.runSync(`INSERT INTO record_none (person_id, what, created_at) VALUES ('me', 'allergies', ?)`, T);
  c.runSync(`INSERT INTO answered_none (person_id, what, answered_at) VALUES ('kid1', 'surgeries', ?)`, T);
  c.runSync(`INSERT INTO pg_decisions (id, scope, seq, kind, target, made_by, made_at) VALUES ('d1', 'me', 1, 'not_mine', ?, 'person', ?)`, JSON.stringify({ target: { record: 'medications:m-me-0' } }), T);
  c.runSync(`INSERT INTO pg_decisions (id, scope, seq, kind, target, made_by, made_at) VALUES ('d2', 'me', 2, 'reject', ?, 'person', ?)`, JSON.stringify({ target: { edge: { a: 'doctor:good', rel: 'same as', b: 'doctor:goode' } } }), T);
  c.runSync(`INSERT INTO pg_decisions (id, scope, seq, kind, target, made_by, made_at, undone_at) VALUES ('d3', 'me', 3, 'reject', ?, 'person', ?, ?)`, JSON.stringify({ target: { thing: 'med:aspirin' } }), T, T + 5);
});
// The graph: nodes, edges (walks), passages with text (search), mentions.
const NODES = 6000 * BIG;
const EDGES = 30000 * BIG;
const PASSAGES = 4000 * BIG;
const RELS = ['for', 'prescribed by', 'filled at', 'is', 'mentions', 'in report', 'about', 'earlier result', 'same as', 'came from'];
c.withTransactionSync(() => {
  for (const scope of people) {
    for (let i = 0; i < NODES; i++)
      c.runSync(`INSERT INTO pg_nodes (id, scope, layer, kind, key, name, origin, h, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'record', 'h', ?)`, `${scope}:n${i}`, scope, i % 3 ? 'record' : 'thing', pick(['medicine', 'lab_result', 'condition', 'doctor', 'document']), `${scope}:k${i}`, sentence(2), T);
    for (let i = 0; i < EDGES; i++) {
      const a = Math.floor(rnd() * NODES);
      const b = Math.floor(rnd() * NODES);
      c.runSync(`INSERT OR IGNORE INTO pg_edges (id, scope, a, rel, b, valid_from, origin, h, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'record', 'h', ?)`, `${scope}:e${i}`, scope, `${scope}:n${a}`, pick(RELS), `${scope}:n${b}`, `2025-${String(1 + (i % 12)).padStart(2, '0')}-01`, T);
    }
  }
  let fts = 1;
  for (const scope of people)
    for (let i = 0; i < PASSAGES; i++) {
      const text = sentence(60) + (i % 50 === 0 ? ' colonoscopy scheduled' : '');
      c.runSync(`INSERT INTO pg_passages (id, source_node, scope, n, pos_start, pos_end, text, fts) VALUES (?, ?, ?, 0, 0, 1, ?, ?)`, `${scope}:p${i}`, `${scope}:n${i}`, scope, text, fts);
      c.runSync(`INSERT INTO pg_fts (rowid, text, ref, scope, day) VALUES (?, ?, ?, ?, '')`, fts++, text, `${scope}:p${i}`, scope);
    }
});
c.execSync('ANALYZE');
const sizeOf = () => TUNE.dbBytes(c);
const sizeBefore = sizeOf();

// The walk queries (as written in query/sql-query.ts hop/recordRows/textSearch, learn/read.ts, health-graph/migrate.ts,
// snap-store.ts), with this fixture's values.
const ids = Array.from({ length: 30 }, (_, i) => `me:n${i * 7}`);
const marks = ids.map(() => '?').join(',');
const QUERIES: [string, string, unknown[]][] = [
  ['hop out (pg_edges by a)', `SELECT e.id, e.a, e.rel, e.b, n.id AS nid, n.name FROM pg_edges e JOIN pg_nodes n ON n.id = e.b AND n.scope = ? WHERE e.scope = ? AND e.a IN (${marks})`, ['me', 'me', ...ids]],
  ['hop in (pg_edges by b)', `SELECT e.id, e.a, e.rel, e.b, n.id AS nid, n.name FROM pg_edges e JOIN pg_nodes n ON n.id = e.a AND n.scope = ? WHERE e.scope = ? AND e.b IN (${marks})`, ['me', 'me', ...ids]],
  ['hop out, one link type', `SELECT e.id, e.b FROM pg_edges e WHERE e.scope = ? AND e.a IN (${marks}) AND e.rel IN ('for')`, ['me', ...ids]],
  ['records of a thing by day', `SELECT e.a, e.valid_from FROM pg_edges e WHERE e.scope = ? AND e.b = ? AND e.rel = ? ORDER BY e.valid_from DESC LIMIT 5`, ['me', 'me:n5', 'is']],
  ['learn read: edges of a scope', `SELECT id, a, rel, b, origin, sensitive, h, suggested FROM pg_edges WHERE scope = ?`, ['me']],
  ['stored links: a person\'s own', `SELECT a_ref, rel, b_ref, valid_from, valid_until FROM graph_links WHERE person_id = ? AND made_by = 'person' AND deleted_at IS NULL AND (status IS NULL OR status != 'rejected')`, ['me']],
  ['stored links: walk out of one record', `SELECT b_ref FROM graph_links WHERE person_id = ? AND a_ref = ? AND rel = ? AND deleted_at IS NULL`, ['me', 'medications:m-me-3', 'for']],
  ['stored links: walk into one record', `SELECT a_ref FROM graph_links WHERE person_id = ? AND b_ref = ? AND rel = ? AND deleted_at IS NULL`, ['me', 'conditions:c-me-3', 'for']],
  ['stored links: is this link there (snap-store)', `SELECT id FROM graph_links WHERE person_id = ? AND a_ref = ? AND rel = 'for' AND b_ref = ? AND deleted_at IS NULL`, ['me', 'medications:m-me-3', 'conditions:c-me-3']],
  ['words (pg_fts)', `SELECT f.ref FROM pg_fts f JOIN pg_passages p ON p.id = f.ref WHERE pg_fts MATCH ? AND f.scope = ? ORDER BY bm25(pg_fts) LIMIT 60`, ['"colonoscopy"', 'me']],
];
function measure(label: string) {
  console.log(`\n=== ${label}`);
  const out: Record<string, { ms: number; plan: string }> = {};
  for (const [name, sql, params] of QUERIES) {
    const plan = c.getAllSync(`EXPLAIN QUERY PLAN ${sql}`, ...params).map((r) => r.detail).join(' / ');
    const stmt = raw.prepare(sql);
    stmt.all(...params); // warm
    const N = 20;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) stmt.all(...params);
    const ms = (performance.now() - t0) / N;
    stmt.finalize();
    out[name] = { ms, plan };
    console.log(`${name.padEnd(46)} ${ms.toFixed(3).padStart(8)} ms   ${plan}`);
  }
  return out;
}
const before = measure(`BEFORE (schema at git HEAD, ${people.length} people, ${NODES * 3} nodes, ${EDGES * 3} edges, ${PASSAGES * 3} passages)`);
const counts = (t: string) => c.getFirstSync(`SELECT count(*) AS n FROM ${t}`).n;
const TABLES = ['medications', 'conditions', 'vaccines', 'vitals', 'lab_results', 'care_contacts', 'graph_links', 'pg_nodes', 'pg_edges', 'pg_passages', 'pg_fts', 'record_none', 'answered_none', 'pg_decisions', 'kv'];
const rowsBefore = Object.fromEntries(TABLES.map((t) => [t, counts(t)]));
// The columns each table had before the upgrade: a column the upgrade adds is new (null), not a changed value.
const colsBefore = Object.fromEntries(TABLES.map((t) => [t, (c.getAllSync(`PRAGMA table_info(${t})`) as { name: string }[]).map((x) => x.name)]));
const hashOf = (t: string) => Bun.hash(JSON.stringify(c.getAllSync(`SELECT ${colsBefore[t].map((x: string) => `"${x}"`).join(', ') || '*'} FROM ${t} ORDER BY rowid`))).toString();
const hashBefore = Object.fromEntries(TABLES.filter((t) => t !== 'kv' && t !== 'pg_fts').map((t) => [t, hashOf(t)]));

/* ------------------------------------------------------------------ 2. open it the way db.ts does now */
const dbSrc = readFileSync(join(root, 'src/lib/db.ts'), 'utf8');
for (const p of ['journal_mode = WAL', 'synchronous = NORMAL', 'foreign_keys = ON', 'secure_delete = ON', 'temp_store = MEMORY', 'busy_timeout = 5000'])
  check(`db.ts still sets ${p}`, dbSrc.includes(p));
check('db.ts runs OPEN_PRAGMAS and OPEN_OPTIMIZE', dbSrc.includes('execSync(OPEN_PRAGMAS)') && dbSrc.includes('execSync(OPEN_OPTIMIZE)'));
check('db.ts sets auto_vacuum on new files', /auto_vacuum = INCREMENTAL/.test(dbSrc));
check('db.ts keeps the raw SQLCipher key (no KDF at open)', dbSrc.includes(`PRAGMA key = "x'\${key}'"`));
check('OPEN_PRAGMAS: cache 8 MB, journal limit 4 MB', TUNE.OPEN_PRAGMAS.includes('cache_size = -8000') && TUNE.OPEN_PRAGMAS.includes('journal_size_limit = 4194304'));
check('OPEN_OPTIMIZE is optimize=0x10002', TUNE.OPEN_OPTIMIZE.includes('optimize = 0x10002'));
check('wal_autocheckpoint left at default', !/PRAGMA wal_autocheckpoint/.test(dbSrc + TUNE.OPEN_PRAGMAS));

const t0 = performance.now();
c.execSync(TUNE.OPEN_PRAGMAS);
const v = c.getFirstSync('PRAGMA user_version').user_version;
check('old database is v2', v === 2, v);
const sch = NEW.ensureSchema(c);
check('ensureSchema ran (new index registry)', sch.ran);
if (v < TUNE.V3_VERSION) TUNE.migrateToV3(c);
c.execSync(PG_DDL);
for (const q of QUERY_INDEXES) c.execSync(q);
c.execSync(TUNE.OPEN_OPTIMIZE);
const openMs = performance.now() - t0;
console.log(`\nupgrade open (schema + v3 + pg DDL + optimize; the trigram index fills later): ${openMs.toFixed(0)} ms`);
check('user_version is 3', c.getFirstSync('PRAGMA user_version').user_version === 3);
check('cache_size is -8000', c.getFirstSync('PRAGMA cache_size').cache_size === -8000);
check('journal_size_limit is 4 MB', c.getFirstSync('PRAGMA journal_size_limit').journal_size_limit === 4194304);
check('secure_delete still on', c.getFirstSync('PRAGMA secure_delete').secure_delete === 1);
for (const t of TABLES) if (t !== 'kv') check(`${t} keeps its ${rowsBefore[t]} rows`, counts(t) === rowsBefore[t], counts(t));
for (const t of Object.keys(hashBefore)) check(`${t} values unchanged`, hashOf(t) === hashBefore[t]);
const rc = c.getFirstSync("SELECT sql FROM sqlite_master WHERE name = 'record_codes'").sql;
check('record_codes is STRICT', /\)\s*STRICT/i.test(rc), rc);
let strictErr = '';
try {
  c.runSync("INSERT INTO record_codes (person_id, entity_table, entity_id, system, code, how, created_at) VALUES ('me', 't', 'x', 'loinc', '1-1', 'saved', 'not a number')");
} catch (e) {
  strictErr = String(e);
}
check('STRICT rejects a text created_at', /cannot store TEXT value in INTEGER column/i.test(strictErr), strictErr);
const idx = c.getAllSync("SELECT name FROM sqlite_master WHERE type = 'index'").map((x) => x.name);
check('graph_links walk indexes made, old ones dropped', idx.includes('gl_a_rel') && idx.includes('gl_b_rel') && !idx.includes('gl_a') && !idx.includes('gl_b'), idx.filter((n) => n.startsWith('gl')));
check('pg_edges_b dropped (pg_edges_b_day covers it)', !idx.includes('pg_edges_b') && idx.includes('pg_edges_b_day'));
TUNE.migrateToV3(c);
check('v3 again is a no-op', c.getFirstSync('PRAGMA user_version').user_version === 3);

const after = measure('AFTER (this build)');
const usesIdx = (name: string, index: string) => check(`plan "${name}" uses ${index}`, after[name].plan.includes(index), after[name].plan);
usesIdx('hop out (pg_edges by a)', 'pg_edges_a');
usesIdx('hop in (pg_edges by b)', 'pg_edges_b_day');
usesIdx('records of a thing by day', 'pg_edges_b_day');
usesIdx('stored links: walk out of one record', 'gl_a_rel (person_id=? AND a_ref=? AND rel=?)');
check('snap-store looks a link up by person, on the whole index', after['stored links: is this link there (snap-store)'].plan.match(/INDEX gl_[ab]_rel \(person_id=\? AND [ab]_ref=\? AND rel=\? AND [ab]_ref=\?\)/) != null && /FROM graph_links WHERE person_id = \? AND a_ref/.test(readFileSync(join(root, 'src/lib/snap-store.ts'), 'utf8')), after['stored links: is this link there (snap-store)'].plan);
usesIdx('stored links: walk into one record', 'gl_b_rel (person_id=? AND b_ref=? AND rel=?)');
check('no plan sorts edges by day (index order)', !after['records of a thing by day'].plan.includes('TEMP B-TREE'), after['records of a thing by day'].plan);

/* ------------------------------------------------------------------ 3. trigram */
const { nearWordPassages, nearWord, fillNearWords } = await import('@/lib/kb/trigram');
const sql = { all: async (q: string, ...p: unknown[]) => c.getAllSync(q, ...p), run: async (q: string, ...p: unknown[]) => void c.runSync(q, ...p), exec: async () => {}, tx: async (f) => f() };
const triRows = () => c.getFirstSync('SELECT count(*) AS n FROM pg_tri_docsize').n;
check('opening fills nothing (the index catches up later)', triRows() === 0, triRows());
const trigs = c.getAllSync("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'pg_tri_%'").map((t) => t.name).sort().join();
check('no trigger writes to the index on insert', trigs === 'pg_tri_changed,pg_tri_delete,pg_tri_replaced', trigs);
const timed = async (f: () => Promise<string[]>): Promise<[string[], number]> => {
  const t = performance.now();
  const r = await f();
  return [r, performance.now() - t];
};
const [cold, coldMs] = await timed(() => nearWordPassages(sql, 'me', 'colonscopy', 1000));
const wanted = c.getFirstSync("SELECT count(*) AS n FROM pg_passages WHERE scope = 'me' AND text LIKE '%colonoscopy%'").n;
check('search while nothing is indexed finds every one', cold.length === wanted && wanted > 0, [cold.length, wanted]);
// Stopped partway (an import began), then searched, then carried on.
let left = 30;
const part = await fillNearWords(sql, { pauseMs: 0, stop: () => left-- <= 0 });
check('filling stops when asked', part === 3000 && triRows() === 3000, part);
const [half, halfMs] = await timed(() => nearWordPassages(sql, 'me', 'colonscopy', 1000));
check('search while half indexed finds every one, once', half.length === wanted && new Set(half).size === wanted, half.length);
let worst = 0;
let sum = 0;
const timedSql = { ...sql, run: async (q: string, ...p: unknown[]) => { const t = performance.now(); c.runSync(q, ...p); const ms = performance.now() - t; worst = Math.max(worst, ms); sum += ms; } };
const rest = await fillNearWords(timedSql, { pauseMs: 0 });
const triCount = triRows();
check('carried on to the end', triCount === rowsBefore.pg_passages && part + rest === triCount, triCount);
check('filling again has nothing to do', (await fillNearWords(sql, { pauseMs: 0 })) === 0);
const [warm, warmMs] = await timed(() => nearWordPassages(sql, 'me', 'colonscopy', 1000));
check('search when full finds the same', warm.slice().sort().join() === cold.slice().sort().join(), [warm.length, cold.length]);
console.log(`trigram idle fill: ${rest} passages in ${sum.toFixed(0)} ms of writes, 100 at a time (average ${(sum / Math.ceil(rest / 100)).toFixed(1)} ms, longest ${worst.toFixed(1)} ms)`);
console.log(`"colonscopy" over ${PASSAGES} passages: ${coldMs.toFixed(1)} ms with none indexed, ${halfMs.toFixed(1)} ms partly, ${warmMs.toFixed(1)} ms full`);
const sizeAfterIdx = sizeOf();
const tri = (q: string) => c.getAllSync(`SELECT p.id FROM pg_tri t JOIN pg_passages p ON p.fts = t.rowid WHERE pg_tri MATCH ? AND p.scope = ? LIMIT 5`, q, 'me').map((r) => r.id);
check('words: misspelled "colonscopy" finds nothing in pg_fts', !c.getAllSync(`SELECT ref FROM pg_fts WHERE pg_fts MATCH '"colonscopy"' AND scope = 'me'`).length);
check('trigram: "colon" (part of a word) finds colonoscopy', tri('"colon"').length > 0);
check('trigram: "oscopy" finds it', tri('"oscopy"').length > 0);
const triPlan = c.getAllSync(`EXPLAIN QUERY PLAN SELECT p.id FROM pg_tri t JOIN pg_passages p ON p.fts = t.rowid WHERE pg_tri MATCH ? AND p.scope = ?`, '"colon"', 'me').map((r) => r.detail).join(' / ');
check('trigram join uses pg_passages_fts', triPlan.includes('pg_passages_fts'), triPlan);
// Kept in step: insert, replace (INSERT OR REPLACE, as the store does), delete.
c.runSync(`INSERT INTO pg_passages (id, source_node, scope, n, pos_start, pos_end, text, fts) VALUES ('me:new', 'me:n1', 'me', 0, 0, 1, 'echocardiogram tomorrow', 999999)`);
check('a new passage waits, and search still finds it', !tri('"cardiogr"').length && (await nearWordPassages(sql, 'me', 'echocardiogrm')).includes('me:new'));
await fillNearWords(sql, { pauseMs: 0 });
check('then it is indexed', tri('"cardiogr"').includes('me:new'));
c.runSync(`INSERT OR REPLACE INTO pg_passages (id, source_node, scope, n, pos_start, pos_end, text, fts) VALUES ('me:new', 'me:n1', 'me', 0, 0, 1, 'mammogram tomorrow', 1000000)`);
check('trigger: replace drops the old words', !tri('"cardiogr"').length && !(await nearWordPassages(sql, 'me', 'echocardiogrm')).length && (await nearWordPassages(sql, 'me', 'mammogrm')).includes('me:new'));
await fillNearWords(sql, { pauseMs: 0 });
check('then the new words are indexed', tri('"mammog"').includes('me:new'));
c.runSync("UPDATE pg_passages SET text = 'ultrasound tomorrow' WHERE id = 'me:new'");
check('trigger: an update drops the old words too', !tri('"mammog"').length && (await nearWordPassages(sql, 'me', 'ultrasond')).includes('me:new'));
await fillNearWords(sql, { pauseMs: 0 });
check('replace leaves one row', triRows() === triCount + 1);
c.runSync(`DELETE FROM pg_passages WHERE id = 'me:new'`);
check('trigger: delete removes it', !tri('"ultraso"').length && triRows() === triCount);
const triBytes = (() => {
  try {
    return c.getFirstSync("SELECT sum(pgsize) AS n FROM dbstat WHERE name LIKE 'pg_tri%'").n;
  } catch {
    return null;
  }
})();
const ftsBytes = (() => {
  try {
    return c.getFirstSync("SELECT sum(pgsize) AS n FROM dbstat WHERE name LIKE 'pg_fts%'").n;
  } catch {
    return null;
  }
})();
const textBytes = c.getFirstSync('SELECT sum(length(text)) AS n FROM pg_passages').n;
console.log(`\ntrigram size: ${triBytes == null ? 'n/a (no dbstat)' : `${(triBytes / 1048576).toFixed(2)} MB`} for ${(textBytes / 1048576).toFixed(2)} MB of passage text (pg_fts: ${ftsBytes == null ? 'n/a' : `${(ftsBytes / 1048576).toFixed(2)} MB`}); file ${(sizeBefore / 1048576).toFixed(1)} MB → ${(sizeAfterIdx / 1048576).toFixed(1)} MB`);
// Full rebuild cost with the triggers: re-insert every passage of one scope.
{
  const rows = c.getAllSync("SELECT * FROM pg_passages WHERE scope = 'kid1'");
  const t1 = performance.now();
  c.withTransactionSync(() => {
    c.runSync("DELETE FROM pg_passages WHERE scope = 'kid1'");
    for (const r of rows) c.runSync('INSERT INTO pg_passages (id, source_node, scope, n, pos_start, pos_end, text, fts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', r.id, r.source_node, r.scope, r.n, r.pos_start, r.pos_end, r.text, r.fts);
  });
  const withTri = performance.now() - t1;
  check('rewritten passages wait for the next fill', triRows() === triCount - rows.length, triRows());
  // The same rewrite without the triggers, and where nothing was indexed yet (an import's new passages).
  const trig = c.getAllSync("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'pg_tri_%'");
  for (const t of trig) c.execSync(`DROP TRIGGER ${t.name}`);
  const t2 = performance.now();
  c.withTransactionSync(() => {
    c.runSync("DELETE FROM pg_passages WHERE scope = 'kid1'");
    for (const r of rows) c.runSync('INSERT INTO pg_passages (id, source_node, scope, n, pos_start, pos_end, text, fts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', r.id, r.source_node, r.scope, r.n, r.pos_start, r.pos_end, r.text, r.fts);
  });
  const without = performance.now() - t2;
  for (const t of trig) c.execSync(t.sql);
  console.log(`rewrite ${rows.length} passages: ${without.toFixed(0)} ms without pg_tri, ${withTri.toFixed(0)} ms with it (already indexed passages taken out)`);
  const t5 = performance.now();
  c.withTransactionSync(() => {
    for (const r of rows) c.runSync('INSERT INTO pg_passages (id, source_node, scope, n, pos_start, pos_end, text, fts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', `${r.id}x`, r.source_node, r.scope, r.n, r.pos_start, r.pos_end, r.text, r.fts + 2000000);
  });
  const fresh = performance.now() - t5;
  c.runSync('DELETE FROM pg_passages WHERE fts >= 2000000');
  for (const t of trig) c.execSync(`DROP TRIGGER ${t.name}`);
  const t6 = performance.now();
  c.withTransactionSync(() => {
    for (const r of rows) c.runSync('INSERT INTO pg_passages (id, source_node, scope, n, pos_start, pos_end, text, fts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', `${r.id}x`, r.source_node, r.scope, r.n, r.pos_start, r.pos_end, r.text, r.fts + 2000000);
  });
  const freshPlain = performance.now() - t6;
  c.runSync('DELETE FROM pg_passages WHERE fts >= 2000000');
  for (const t of trig) c.execSync(t.sql);
  console.log(`${rows.length} new passages (an import): ${fresh.toFixed(0)} ms, ${freshPlain.toFixed(0)} ms with no trigram index at all`);
  await fillNearWords(sql, { pauseMs: 0 });
  check('back in step after the next fill', triRows() === triCount, triRows());
}
// The search fallback (kb/trigram.ts), on this database.
{
  const t3 = performance.now();
  const hits = await nearWordPassages(sql, 'me', 'colonscopy');
  const ms = performance.now() - t3;
  check('search fallback: "colonscopy" finds the colonoscopy passages', hits.length > 0 && hits.every((id) => c.getFirstSync('SELECT text FROM pg_passages WHERE id = ?', id).text.includes('colonoscopy')), hits.slice(0, 3));
  check('search fallback: only their own passages', hits.every((id) => id.startsWith('me:')));
  check('search fallback: a made-up word finds nothing', !(await nearWordPassages(sql, 'me', 'zqxwvut')).length);
  check('near word: one letter off, not a different word', nearWord('metformn', 'metformin') && nearWord('colonscopy', 'colonoscopy') && !nearWord('dose', 'nose') && !nearWord('insulin', 'inulin') && !nearWord('metformin', 'metoprolol'));
  console.log(`search fallback ("colonscopy"): ${hits.length} passages in ${ms.toFixed(1)} ms`);
}

/* ------------------------------------------------------------------ 4. codes and negative facts */
const b1 = backfillCodes(c, { at: T + 1000 });
check('codes backfill ran over every coded row', b1.ran && b1.full && b1.rows > 1000, b1);
const code = (t: string, id: string) => c.getAllSync('SELECT system, code FROM record_codes WHERE entity_table = ? AND entity_id = ? ORDER BY system, code', t, id).map((r) => `${r.system}:${r.code}`);
const firstOf = (t: string, col: string, val: string, p = 'me') => c.getFirstSync(`SELECT id FROM ${t} WHERE person_id = ? AND ${col} = ? LIMIT 1`, p, val)?.id;
check('metformin → RxNorm 6809', code('medications', firstOf('medications', 'raw_text', 'Metformin 500 mg tablet')).includes('rxnorm:6809'));
check('Lipitor (brand) → atorvastatin 83367', code('medications', firstOf('medications', 'raw_text', 'Lipitor 10 mg')).includes('rxnorm:83367'));
check('combination product stays uncoded', code('medications', firstOf('medications', 'raw_text', 'Hydrocodone / Acetaminophen 5-325')).length === 0);
check('unknown medicine stays uncoded', code('medications', firstOf('medications', 'raw_text', 'Zorbax 12 mg')).length === 0);
check('high blood pressure → general SNOMED, no assumed type', code('conditions', firstOf('conditions', 'label', 'High blood pressure')).join() === 'snomed:38341003');
check('vague condition stays uncoded', code('conditions', firstOf('conditions', 'label', 'Feeling off lately')).length === 0);
check('family history colon cancer → Z80.0', code('conditions', 'fh-me').join() === 'icd10:Z80.0');
check('Shingrix → CVX 187', code('vaccines', firstOf('vaccines', 'name', 'Shingrix')).join() === 'cvx:187');
check('blood pressure → 3 LOINC', code('vitals', firstOf('vitals', 'name', 'Blood pressure')).length === 3);
check('heart rate recovery stays uncoded', code('vitals', firstOf('vitals', 'name', 'Heart rate recovery')).length === 0);
check('A1c lab → LOINC 4548-4', code('lab_results', firstOf('lab_results', 'test_key', 'a1c')).includes('loinc:4548-4'));
check('valid NPI kept, bad check digit not', code('care_contacts', 'cc-me').join() === 'npi:1234567893' && code('care_contacts', 'cc2-me').length === 0);
check('second backfill only looks at changed rows', (() => {
  c.runSync("UPDATE medications SET raw_text = 'Amlodipine 5 mg', updated_at = ? WHERE id = 'm-me-5'", T + 2000);
  const r = backfillCodes(c, { at: T + 3000 });
  return r.ran && !r.full && r.rows === 1 && code('medications', 'm-me-5').includes('rxnorm:17767');
})());
check('codes stamp is stable', CODES_STAMP.length === 16);

const neg = c.getAllSync("SELECT kind, subject, ref, src FROM negative_facts WHERE person_id = 'me'");
check('negativeFacts() reads the same rows, all of a known kind', TUNE.negativeFacts(c, 'me').length === neg.length && TUNE.negativeFacts(c, 'me').every((x) => ['none', 'not_mine', 'different', 'rejected'].includes(x.kind)));
const kinds = (k: string) => neg.filter((x) => x.kind === k);
check('negative_facts: "none" answers', kinds('none').some((x) => x.subject === 'allergies'));
check('negative_facts: answered_none for kid1', c.getAllSync("SELECT 1 FROM negative_facts WHERE person_id = 'kid1' AND kind = 'none' AND subject = 'surgeries'").length === 1);
check('negative_facts: Not mine (decision, its row not counted twice)', kinds('not_mine').length === 1 && !neg.some((x) => x.ref === 'medications:m-me-0' && x.kind === 'rejected'));
check('negative_facts: "Different" (rejected same-as)', kinds('different').length === 1);
check('negative_facts: an undone decision is not a "no"', !neg.some((x) => String(x.ref).includes('aspirin')));
check('negative_facts: rejected rows', kinds('rejected').filter((x) => x.src === 'medications').length > 0 && kinds('rejected').some((x) => x.src === 'graph_links'));
c.runSync("UPDATE pg_decisions SET undone_at = ? WHERE id = 'd1'", T + 9);
check('negative_facts follows undo', !c.getAllSync("SELECT 1 FROM negative_facts WHERE person_id = 'me' AND kind = 'not_mine'").length);
c.runSync("DELETE FROM record_none WHERE person_id = 'me' AND what = 'allergies'");
check('negative_facts: a "none" taken back is gone', !c.getAllSync("SELECT 1 FROM negative_facts WHERE person_id = 'me' AND subject = 'allergies'").length);

// Graph health counts (repo/graph-health.ts) on this database.
{
  const { graphHealthCounts } = await import('@/lib/repo/graph-health');
  const { graphHealth } = await import('@/lib/graph/health');
  const t4 = performance.now();
  const k = graphHealthCounts(c, 'me');
  const ms = performance.now() - t4;
  const h = graphHealth(k);
  console.log(`graph health for one person (${ms.toFixed(0)} ms):`, JSON.stringify({ ...k, sourcedPct: h.sourcedPct, codedPct: h.codedPct }));
  check('graph health: every typed record has a source', k.records > 0 && k.sourced === k.records, k);
  check('graph health: some coded, not all', k.coded > 0 && k.coded < k.codable, k);
  check('graph health: unlinked records counted', k.graphRecords === NODES * 2 / 3 || k.graphRecords > 0);
  check('graph health: negatives from the view', k.negatives === c.getFirstSync("SELECT count(*) AS n FROM negative_facts WHERE person_id = 'me'").n && k.negatives > 0);
}

/* ------------------------------------------------------------------ 5. care jobs */
check('old file is not in incremental auto-vacuum', TUNE.autoVacuumMode(c) === 0);
const big = TUNE.switchToIncrementalVacuum(c, { freeBytes: 1 });
check('vacuum waits when there is no room', !big.done && big.why === 'not enough free space', big);
const sw = TUNE.switchToIncrementalVacuum(c, { freeBytes: 1e12 });
check('switched to incremental auto-vacuum', sw.done && TUNE.autoVacuumMode(c) === 2, sw);
console.log(`VACUUM of a ${(sizeAfterIdx / 1048576).toFixed(1)} MB file: ${sw.ms} ms (${((sw.ms ?? 0) / (sizeAfterIdx / 1048576)).toFixed(0)} ms/MB on this Mac)`);
c.execSync("DELETE FROM pg_passages WHERE scope = 'mom1'; DELETE FROM pg_fts WHERE scope = 'mom1'");
const freeBefore = TUNE.freePages(c);
const freed = TUNE.incrementalVacuum(c, 100000);
check('incremental_vacuum gives pages back', freeBefore > 256 && freed > 0 && TUNE.freePages(c) < freeBefore, { freeBefore, freed });
const qc = TUNE.quickCheck(c);
check('quick_check ok', qc.ok, qc.lines);
check('care: weekly check due logic', TUNE.checkDue({}) && !TUNE.checkDue({ checkedAt: Date.now() }) && TUNE.checkDue({ checkedAt: Date.now() - TUNE.WEEK_MS }));
for (const t of ['medications', 'conditions', 'pg_nodes', 'pg_edges']) check(`${t} rows intact after VACUUM`, counts(t) === rowsBefore[t], counts(t));

/* ------------------------------------------------------------------ fresh database */
{
  const f = new Database(':memory:');
  const fc = conn(f);
  fc.execSync('PRAGMA auto_vacuum = INCREMENTAL');
  fc.execSync(NEW.V1_DDL + 'PRAGMA user_version = 1;');
  NEW.migrateToV2(fc);
  NEW.ensureSchema(fc);
  TUNE.migrateToV3(fc);
  fc.execSync(PG_DDL);
  check('fresh: v3, incremental auto-vacuum from the start', fc.getFirstSync('PRAGMA user_version').user_version === 3 && TUNE.autoVacuumMode(fc) === 2);
  check('fresh: negative_facts works on an empty database', fc.getAllSync('SELECT * FROM negative_facts').length === 0);
}

console.log('\nquery            before ms → after ms');
for (const [name] of QUERIES) console.log(`${name.padEnd(46)} ${before[name].ms.toFixed(3).padStart(8)} → ${after[name].ms.toFixed(3).padStart(8)}`);
console.log(fails ? `\n${fails} FAILED` : '\nall db tuning checks passed');
process.exit(fails ? 1 : 0);
