// @ts-nocheck -- a bun script (bun:sqlite, Bun.spawnSync): checked by running it, not by the app's tsc.
/**
 * Schema migration checks (docs/schema-edge-cases.md §20), with bun's own SQLite.
 * Run: bun scripts/schema-selftest.ts
 *
 * 1. A fresh database: v1 → v2 → ensureSchema. Every registry column exists, no new CHECK constraints.
 * 2. A database built with the OLD schema (git show d5334e7:src/lib/repo/schema.ts) holding sample
 *    rows: migrate, then check nothing was lost, the backfills (provenance, documents, pharmacy), and
 *    that migrating twice is a no-op (run-once stamp; forced re-run adds nothing).
 * 3. The CHECK workaround: frozen CHECKs still reject new values, checkedValue() splits them.
 * 4. Purge deletes files of purged documents; forgetting a person clears their kv keys and entries.
 */
import { Database } from 'bun:sqlite';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { runBackfills, textHash } from '@/lib/repo/backfill';
import * as NEW from '@/lib/repo/schema';
import { isPartialISO, partialDate } from '@/lib/partial-date';

type Conn = import('expo-sqlite').SQLiteDatabase;
type Bind = string | number | null;

let fails = 0;
const check = (name: string, ok: boolean, got?: unknown) => {
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` → ${JSON.stringify(got)}`}`);
};

/** The subset of expo-sqlite's sync API the schema code uses, on bun:sqlite. */
function conn(db: Database): Conn {
  const flat = (p: unknown[]) => (p.length === 1 && Array.isArray(p[0]) ? (p[0] as Bind[]) : (p as Bind[]));
  const c = {
    execSync: (sql: string) => db.exec(sql),
    getAllSync: (sql: string, ...p: unknown[]) => db.query(sql).all(...flat(p)),
    getFirstSync: (sql: string, ...p: unknown[]) => db.query(sql).get(...flat(p)) ?? null,
    runSync: (sql: string, ...p: unknown[]) => {
      const r = db.query(sql).run(...flat(p));
      return { changes: r.changes, lastInsertRowId: Number(r.lastInsertRowid) };
    },
    withTransactionSync: (f: () => void) => db.transaction(f)(),
  };
  return c as unknown as Conn;
}

const root = resolve(import.meta.dir, '..');
function oldSchema(): typeof NEW {
  const src = Bun.spawnSync(['git', 'show', 'd5334e7:src/lib/repo/schema.ts'], { cwd: root }).stdout.toString();
  if (!src.includes('migrateToV2')) throw new Error('could not read the old schema from git');
  const dir = mkdtempSync(join(tmpdir(), 'sh-schema-'));
  const file = join(dir, 'old-schema.ts');
  writeFileSync(file, src.replace("'@/data/form.json'", JSON.stringify(join(root, 'src/data/form.json'))));
  return require(file) as typeof NEW;
}

const tables = (c: Conn) => c.getAllSync<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'table'");
const colsOf = (c: Conn, t: string) => new Set(c.getAllSync<{ name: string }>(`PRAGMA table_info(${t})`).map((x) => x.name));
const count = (c: Conn, t: string) => c.getFirstSync<{ n: number }>(`SELECT count(*) AS n FROM ${t}`)!.n;

function migrateNew(c: Conn) {
  const v = c.getFirstSync<{ user_version: number }>('PRAGMA user_version')!.user_version;
  if (v < 1) c.execSync(NEW.V1_DDL + 'PRAGMA user_version = 1;');
  if (v < 2) NEW.migrateToV2(c);
  return NEW.ensureSchema(c);
}

/* ------------------------------------------------------------ 1. fresh */
{
  const c = conn(new Database(':memory:'));
  c.execSync('PRAGMA foreign_keys = ON');
  const r = migrateNew(c);
  check('fresh: schema ran', r.ran);
  for (const [t, cols] of Object.entries(NEW.ADD_COLUMNS)) {
    const have = colsOf(c, t);
    const missing = cols.map(([n]) => n).filter((n) => !have.has(n));
    check(`fresh: ${t} has every registry column`, !missing.length, missing);
  }
  const newT = ['provenance', 'field_history', 'conflicts', 'coverages', 'prescriptions', 'answered_none', 'care_orders', 'bills'];
  const all = tables(c);
  for (const t of newT) {
    const row = all.find((x) => x.name === t);
    check(`fresh: ${t} exists without CHECK`, !!row && !/CHECK/i.test(row.sql), row?.sql);
  }
  check('fresh: second open skips schema work', !migrateNew(c).ran);
  const forced = NEW.ensureSchema(c, { force: true });
  check('fresh: forced re-run adds nothing', forced.ran && forced.added.length === 0, forced.added);
  const idx = c.getAllSync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index'").map((x) => x.name);
  check('fresh: indexes made', ['docs_hash', 'prov_entity', 'vitals_ext', 'orders_open', 'bills_open', 'lab_reports_specimen'].every((n) => idx.includes(n)), idx);
}

/* ------------------------------------------------------------ 2. old schema with data */
{
  const OLD = oldSchema();
  const db = new Database(':memory:');
  const c = conn(db);
  c.execSync('PRAGMA foreign_keys = ON');
  c.execSync(OLD.V1_DDL + 'PRAGMA user_version = 1;');
  // A v1 blob so the v1 → v2 copy has something to move.
  c.runSync('INSERT INTO kv (key, value) VALUES (?, ?)', 'hsl-profile', JSON.stringify({ age: '40', sex: 'F', on: ['c_bp'], meds: 'metformin 500', allergy: 'penicillin' }));
  OLD.migrateToV2(c);
  OLD.ensureLabSchema(c);
  OLD.ensureYouTables(c);
  const t = 1_700_000_000_000;
  const run = (sql: string, ...p: Bind[]) => c.runSync(sql, ...p);
  run(`INSERT INTO people (id, name, relation, created_at, updated_at) VALUES ('pkid1', 'Ana', 'child', ?, ?)`, t, t);
  run(`INSERT INTO documents (id, person_id, kind, file_path, mime, extracted_text, keep_file, source, source_ref, created_at, updated_at)
       VALUES ('doc1', 'me', 'other', '', 'message/rfc822', 'From: Jane Doe <jane@labcorp.com>\nYour A1c was 6.1', 0, 'typed', ?, ?, ?)`,
    JSON.stringify({ kind: 'email', label: 'Pasted', sender: 'Jane Doe <jane@labcorp.com>', subject: 'Results' }), t, t);
  run(`INSERT INTO documents (id, person_id, kind, file_path, mime, keep_file, source, created_at, updated_at) VALUES ('doc2', 'me', 'pill_bottle', 'abc.jpg', 'image/jpeg', 1, 'photo', ?, ?)`, t, t);
  run(`INSERT INTO medications (id, person_id, raw_text, dose_text, status, source, source_ref, created_at, updated_at) VALUES ('m1', 'me', 'Lisinopril 10 mg', '10 mg', 'confirmed', 'photo', 'doc:doc2', ?, ?)`, t, t);
  run(`INSERT INTO lab_reports (id, person_id, collected_on, lab_name, file_kind, document_ids, result_count, lab_company, specimen_id, source, created_at, updated_at)
       VALUES ('r1', 'me', '2026-11-02', 'Labcorp', 'pdf', '["doc2"]', 1, 'Labcorp', 'SP123', 'other', ?, ?)`, t, t);
  run(`INSERT INTO lab_results (id, person_id, test_key, value, value_text, unit, observed_on, name, report_id, status, source, source_ref, created_at, updated_at)
       VALUES ('l1', 'me', 'a1c', 6.1, '6.1', '%', '2026-11-02', 'Hemoglobin A1c', 'r1', 'confirmed', 'other', 'report:r1', ?, ?)`, t, t);
  run(`INSERT INTO lab_results (id, person_id, test_key, value_text, observed_on, status, source, source_ref, created_at, updated_at)
       VALUES ('l2', 'me', 'hcv', 'negative', '2026-07', 'confirmed', 'interview', 'said|doc:doc1', ?, ?)`, t, t);
  run(`INSERT INTO care_contacts (id, person_id, kind, name, organization, phone_ext, status, source, source_ref, created_at, updated_at)
       VALUES ('cc1', 'me', 'lab', 'Jane Doe', 'Labcorp', '123', 'suggested', 'interview', 'doc:doc1', ?, ?)`, t, t);
  run(`INSERT INTO loose_facts (id, person_id, text, category, status, source, source_ref, created_at, updated_at) VALUES ('lf1', 'me', 'Works nights', 'lifestyle', 'confirmed', 'chat', 'chat:abc', ?, ?)`, t, t);
  run(`INSERT INTO vitals (id, person_id, name, value_text, measured_on, status, source, created_at, updated_at) VALUES ('v1', 'me', 'Blood pressure', '120/80', '2026-12-01', 'confirmed', 'typed', ?, ?)`, t, t);
  // Health app readings from before build 29: the store's id only in source_ref; Android as 'other'.
  run(`INSERT INTO vitals (id, person_id, name, value_text, measured_on, status, source, source_ref, created_at, updated_at) VALUES ('vh1', 'me', 'Weight', '170', '2026-12-02', 'confirmed', 'healthkit', 'healthkit:AB-12', ?, ?)`, t, t);
  run(`INSERT INTO vitals (id, person_id, name, value_text, measured_on, status, source, source_ref, created_at, updated_at) VALUES ('vh2', 'me', 'Weight', '171', '2026-12-03', 'confirmed', 'other', 'health_connect:rec-9', ?, ?)`, t, t);
  run(`INSERT INTO vitals (id, person_id, name, value_text, measured_on, status, source, source_ref, created_at, updated_at) VALUES ('vh3', 'me', 'Weight', '171', '2026-12-03', 'confirmed', 'other', 'health_connect:rec-9', ?, ?)`, t + 1, t + 1);
  run(`INSERT INTO conditions (id, person_id, label, category, status, source, source_ref, created_at, updated_at) VALUES ('c9', 'pkid1', 'Asthma', 'condition', 'confirmed', 'typed', NULL, ?, ?)`, t, t);
  run(`INSERT INTO kv (key, value) VALUES ('prov:medications:m1', '["chat","typed"]')`);
  run(`INSERT INTO kv (key, value) VALUES ('hsl-pharmacy', ?)`, JSON.stringify({ name: 'CVS Main St', lat: 27.9, lng: -82.4, tips: 'Ask for generic' }));
  run(`INSERT INTO kv (key, value) VALUES ('hsl-memory-pkid1', '[]'), ('hsl-ice-pkid1', '{}'), ('hsl-doses-pkid1-2026-12-01', '[]'), ('hsl-memory-me', '[]')`);
  run(`INSERT INTO entries (src_key, seq, person, kind, at, day, data) VALUES ('hsl-mood-pkid1', 0, 'pkid1', 'mood', ?, '2026-12-01', '{}')`, t);

  const before: Record<string, number> = {};
  const snapshot = (name: string) => JSON.stringify(c.getAllSync(`SELECT * FROM ${name} ORDER BY rowid`));
  const oldNames = tables(c).map((x) => x.name).filter((n) => n !== 'sqlite_sequence');
  const snaps: Record<string, string> = {};
  for (const n of oldNames) {
    before[n] = count(c, n);
    snaps[n] = snapshot(n);
  }

  const r = migrateNew(c);
  check('old: schema ran and added columns', r.ran && r.added.length > 20, r.added.length);
  for (const n of oldNames) if (n !== 'kv') check(`old: ${n} keeps its ${before[n]} rows`, count(c, n) === before[n], count(c, n));
  // Every old value is still there (new columns are only added at the end of each row).
  for (const n of oldNames) {
    if (n === 'kv') continue;
    const oldRows = JSON.parse(snaps[n]) as Record<string, unknown>[];
    const nowRows = c.getAllSync<Record<string, unknown>>(`SELECT * FROM ${n} ORDER BY rowid`);
    const lost = oldRows.filter((o, i) => Object.entries(o).some(([k, v]) => nowRows[i]?.[k] !== v));
    check(`old: ${n} values unchanged`, !lost.length, lost[0]);
  }
  check('old: kv rows kept', count(c, 'kv') === before.kv + 1, count(c, 'kv'));
  check('old: second open skips schema work', !migrateNew(c).ran);
  check('old: forced re-run adds nothing', NEW.ensureSchema(c, { force: true }).added.length === 0);
  check('old: sensitive defaults to 0', c.getFirstSync<{ sensitive: number }>("SELECT sensitive FROM lab_results WHERE id = 'l1'")?.sensitive === 0);

  // Backfills.
  const b1 = runBackfills(c);
  check('backfill: wrote provenance', b1.provenance >= 7, b1);
  const p = (id: string) => c.getFirstSync<Record<string, unknown>>('SELECT * FROM provenance WHERE id = ?', id);
  check('backfill: doc ref → document_id', p('bf:medications:m1')?.document_id === 'doc2', p('bf:medications:m1'));
  check('backfill: "said|doc:" → document_id', p('bf:lab_results:l2')?.document_id === 'doc1', p('bf:lab_results:l2'));
  check('backfill: suggested → pending', p('bf:care_contacts:cc1')?.decision === 'pending', p('bf:care_contacts:cc1'));
  check('backfill: chat ref → chat_id', p('bf:loose_facts:lf1')?.chat_id === 'chat:abc', p('bf:loose_facts:lf1'));
  check('backfill: kv prov:* → rows', !!p('kvprov:medications:m1:chat') && !!p('kvprov:medications:m1:typed'));
  check('backfill: kv prov:* kept for rollback', !!c.getFirstSync("SELECT key FROM kv WHERE key = 'prov:medications:m1'"));
  check('backfill: lab report documents', p('bfdoc:lab_reports:r1:doc2')?.document_id === 'doc2');
  const d1 = c.getFirstSync<Record<string, unknown>>("SELECT * FROM documents WHERE id = 'doc1'")!;
  check('backfill: email document columns', d1.subkind === 'email' && d1.sender_email === 'jane@labcorp.com' && d1.sender_name === 'Jane Doe' && d1.title === 'Results', d1);
  check('backfill: text hash matches the writer', d1.text_hash === textHash(String(d1.extracted_text)), d1.text_hash);
  const ph = c.getFirstSync<Record<string, unknown>>("SELECT * FROM care_contacts WHERE person_id = 'me' AND kind = 'pharmacy'");
  check('backfill: saved pharmacy → care_contacts', ph?.name === 'CVS Main St' && ph?.is_primary === 1 && ph?.lat === 27.9, ph);
  const vh = (id: string) => c.getFirstSync<Record<string, unknown>>('SELECT * FROM vitals WHERE id = ?', id)!;
  check('backfill: healthkit ref → external columns', vh('vh1').external_source === 'healthkit' && vh('vh1').external_id === 'AB-12' && vh('vh1').source === 'healthkit', vh('vh1'));
  check('backfill: health_connect ref → external columns + source_detail', vh('vh2').external_source === 'health_connect' && vh('vh2').external_id === 'rec-9' && vh('vh2').source_detail === 'health_connect', vh('vh2'));
  check('backfill: duplicate health id kept, not deleted', !!vh('vh3') && vh('vh3').external_id == null, vh('vh3'));
  const nProv = count(c, 'provenance');
  const b2 = runBackfills(c);
  check('backfill: runs once', Object.values(b2).every((x) => x === -1) && count(c, 'provenance') === nProv, b2);

  // 3. CHECK workaround.
  let threw = false;
  try {
    run(`INSERT INTO facts (id, person_id, kind, text, source, created_at, updated_at) VALUES ('f1', 'me', 'other', 'x', 'email', ?, ?)`, t, t);
  } catch {
    threw = true;
  }
  check('check: frozen source CHECK still rejects new values', threw);
  const s = NEW.checkedValue('source', 'email');
  run(`INSERT INTO facts (id, person_id, kind, text, source, source_detail, created_at, updated_at) VALUES ('f1', 'me', 'other', 'x', ?, ?, ?, ?)`, s.value, s.detail, t, t);
  check('check: email → other + source_detail', s.value === 'other' && s.detail === 'email');
  const said = NEW.checkedValue('source', 'said', 'interview');
  check('check: said → interview + detail', said.value === 'interview' && said.detail === 'said', said);
  check('check: allowed value has no detail', NEW.checkedValue('source', 'photo').detail === null);
  const hc = NEW.checkedValue('source', 'health_connect');
  check('check: health_connect → other + detail', hc.value === 'other' && hc.detail === 'health_connect', hc);
  for (const tbl of NEW.SOURCE_TABLES) {
    const cols = c.getAllSync<{ name: string }>(`PRAGMA table_info(${tbl})`).map((x) => x.name);
    check(`check: ${tbl} has source_detail`, cols.includes('source_detail'), cols);
  }
  check('check: realValue', NEW.realValue('other', 'email') === 'email' && NEW.realValue('photo', null) === 'photo');
  const rel = NEW.checkedValue('people.relation', 'sibling');
  run(`INSERT INTO people (id, name, relation, relation_detail, created_at, updated_at) VALUES ('psib', 'Leo', ?, ?, ?, ?)`, rel.value, rel.detail, t, t);
  check('check: sibling → other + relation_detail', c.getFirstSync<{ relation_detail: string }>("SELECT relation_detail FROM people WHERE id = 'psib'")?.relation_detail === 'sibling');
  // New tables take any enum value (validated in TypeScript).
  run(`INSERT INTO coverages (id, person_id, kind, created_at, updated_at) VALUES ('cov1', 'me', 'discount_card', ?, ?)`, t, t);
  run(`INSERT INTO care_orders (id, person_id, kind, what, state, created_at, updated_at) VALUES ('o1', 'me', 'lab', 'Lipid panel', 'open', ?, ?)`, t, t);
  check('check: new tables have no enum CHECK', count(c, 'coverages') === 1 && count(c, 'care_orders') === 1);
  // HealthKit sample ids are unique per person; old rows (null) never collide.
  run(`INSERT INTO vitals (id, person_id, name, value_text, external_source, external_id, created_at, updated_at) VALUES ('v2', 'me', 'Weight', '70', 'healthkit', 'hk-1', ?, ?)`, t, t);
  // The same id from the other platform's health app is a different sample.
  run(`INSERT INTO vitals (id, person_id, name, value_text, external_source, external_id, created_at, updated_at) VALUES ('v4', 'me', 'Weight', '70', 'health_connect', 'hk-1', ?, ?)`, t, t);
  let dup = false;
  try {
    run(`INSERT INTO vitals (id, person_id, name, value_text, external_source, external_id, created_at, updated_at) VALUES ('v3', 'me', 'Weight', '70', 'healthkit', 'hk-1', ?, ?)`, t, t);
  } catch {
    dup = true;
  }
  check('vitals: (external_source, external_id) unique', dup);

  // 4. Purge and person delete.
  const old = t - 40 * 86_400_000;
  run(`UPDATE documents SET deleted_at = ? WHERE id = 'doc2'`, old);
  run(`INSERT INTO medications (id, person_id, raw_text, status, source, source_ref, created_at, updated_at) VALUES ('m2', 'me', 'Aspirin', 'suggested', 'photo', 'doc:doc2', ?, ?)`, t, t);
  run(`INSERT INTO provenance (id, person_id, entity_table, entity_id, document_id, decision, created_at) VALUES ('pm2', 'me', 'medications', 'm2', 'doc2', 'pending', ?)`, t);
  run(`INSERT INTO medications (id, person_id, raw_text, status, source, merged_into, deleted_at, created_at, updated_at) VALUES ('m3', 'me', 'lisinopril', 'confirmed', 'typed', 'm1', ?, ?, ?)`, t - 10 * 86_400_000, t, t);
  const files = NEW.purgeSoftDeleted(c, t);
  check('purge: returns the purged document file', files.includes('abc.jpg'), files);
  check('purge: document row gone', !c.getFirstSync("SELECT id FROM documents WHERE id = 'doc2'"));
  check('purge: suggestion only from that document gone', !c.getFirstSync("SELECT id FROM medications WHERE id = 'm2'"));
  check('purge: confirmed fact stays, source marked deleted', !!c.getFirstSync("SELECT id FROM medications WHERE id = 'm1'") && p('bf:medications:m1')?.source_deleted === 1, p('bf:medications:m1'));
  check('purge: merged row kept 30 days', !!c.getFirstSync("SELECT id FROM medications WHERE id = 'm3'"));
  const kidFiles = NEW.forgetPersonData(c, 'pkid1');
  run(`DELETE FROM people WHERE id = 'pkid1'`);
  const kidKeys = c.getAllSync<{ key: string }>("SELECT key FROM kv WHERE key LIKE '%pkid1%'");
  check('person delete: kv keys gone', !kidKeys.length, kidKeys);
  check('person delete: my keys stay', !!c.getFirstSync("SELECT key FROM kv WHERE key = 'hsl-memory-me'"));
  check('person delete: entries gone', !c.getFirstSync("SELECT id FROM entries WHERE person = 'pkid1'"));
  check('person delete: rows cascade', !c.getFirstSync("SELECT id FROM conditions WHERE id = 'c9'") && Array.isArray(kidFiles));
  check('person delete: never "me"', NEW.forgetPersonData(c, 'me').length === 0 && !!c.getFirstSync("SELECT key FROM kv WHERE key = 'hsl-memory-me'"));
}

/* ------------------------------------------------------------ partial dates */
check('partial: 2020', partialDate('2020') === '2020');
check('partial: last July (said Dec 13)', partialDate('last July', new Date('2026-12-13T12:00:00')) === '2026-07', partialDate('last July', new Date('2026-12-13T12:00:00')));
check('partial: March 2019', partialDate('March 2019') === '2019-03', partialDate('March 2019'));
check('partial: 3/5/2024', partialDate('3/5/2024') === '2024-03-05', partialDate('3/5/2024'));
check('partial: when I was a kid → null', partialDate('when I was a kid') === null);
check('partial: validator', isPartialISO('2024-02') && isPartialISO('2024-02-29') && !isPartialISO('2024-13') && !isPartialISO('July'));

if (fails) {
  console.log(`\n${fails} failed`);
  process.exit(1);
}
console.log('\nall schema checks passed');
