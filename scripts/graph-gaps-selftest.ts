/**
 * The graph's missing links, filled (derive.ts, integrity.ts, store.ts):
 *  - readings keep track of the person's own condition or symptom ("tracks"), never a family member's;
 *  - a visit note names its medicines and the tests drawn after it ("mentions"), never as prescribing;
 *  - a family member's condition reaches that relative; insurance ("covered by", until it ended);
 *  - an order and what fulfilled it; a corrected lab result and the one it replaces;
 *  - who did a procedure and where a shot was given (by id and by name);
 *  - a merged duplicate's links land on the kept row;
 *  - the graph doctor checks every saved id the graph links by;
 *  - loadSnapshot reads again only the tables written since the last read (bun:sqlite, the app's real tables).
 * Made-up records only. Run: bun scripts/graph-gaps-selftest.ts
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { mock } = require('bun:test') as { mock: { module: (id: string, f: () => unknown) => void } };

declare const process: { exit(code: number): never };
let pass = 0,
  fail = 0;
const ok = (c: boolean, name: string, extra?: unknown) => (c ? pass++ : (fail++, console.log('✗', name, extra ?? '')));

// ---------- a phone database in memory, behind the app's db helpers ----------
type BunDb = { query(sql: string): { all(...p: unknown[]): unknown[]; get(...p: unknown[]): unknown; run(...p: unknown[]): unknown }; exec(sql: string): void };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Database } = require('bun:sqlite') as { Database: new (path: string) => BunDb };
const raw = new Database(':memory:');
let reads = 0;
const conn = {
  execSync: (s: string) => raw.exec(s),
  runSync: (s: string, ...p: unknown[]) => raw.query(s).run(...p),
  getFirstSync: (s: string, ...p: unknown[]) => raw.query(s).get(...p) ?? null,
  getAllSync: (s: string, ...p: unknown[]) => raw.query(s).all(...p),
  withTransactionSync: (f: () => void) => {
    raw.exec('BEGIN');
    try {
      f();
      raw.exec('COMMIT');
    } catch (e) {
      raw.exec('ROLLBACK');
      throw e;
    }
  },
  runAsync: async (s: string, ...p: unknown[]) => raw.query(s).run(...p),
  execAsync: async (s: string) => raw.exec(s),
};
mock.module('@/lib/db', () => ({
  query: async (s: string, ...p: unknown[]) => {
    if (/^SELECT \*|^SELECT id, person|^SELECT day|^SELECT entity_table|^SELECT \*, /.test(s)) reads++;
    return raw.query(s).all(...p);
  },
  getDB: () => conn,
}));
mock.module('@/lib/repo/base', () => ({ db: () => conn, now: () => Date.now(), uuid: () => crypto.randomUUID(), write: async (f: () => Promise<unknown>) => f() }));
mock.module('@/lib/graph/device-embedder', () => ({ deviceEmbedder: async () => null, embedderDownloaded: async () => false, embedMedia: async () => null }));

const { V1_DDL, V2_DDL, ensureSchema } = await import('@/lib/repo/schema');
const { buildPoints } = await import('@/lib/graph/points');
const { approvedPoints, buildEdges } = await import('@/lib/graph/links');
const { checkGraph, LINK_RULES } = await import('@/lib/graph/integrity');
const { loadSnapshot, forgetSnapshots } = await import('@/lib/graph/store');
const { prepare } = await import('@/lib/health-graph/records');
const { MERGED_ROWS } = await import('@/lib/health-graph/derive');
type Snapshot = import('@/lib/graph/points').Snapshot;
type Row = import('@/lib/graph/points').Row;

// ---------- 1. links from a snapshot ----------
const P = 'p1';
const base = { person_id: P, status: 'confirmed', created_at: 1, updated_at: 1 };
const snap: Snapshot = {
  people: [
    { id: P, name: 'Test Person', relation: 'me', created_at: 1, updated_at: 1 },
    { id: 'p2', name: 'Test Parent', relation: 'parent', created_at: 1, updated_at: 1 },
  ],
  conditions: [
    { ...base, id: 'c1', label: 'Hypertension', category: 'condition' },
    { ...base, id: 'c2', label: 'Type 2 diabetes', category: 'condition' },
    { ...base, id: 'c3', label: 'Headache', category: 'symptom' },
    { ...base, id: 'c4', label: 'Diabetes', category: 'family_history', relative: 'mother', relative_person_id: 'p2' },
    { ...base, id: 'c5', label: 'Glaucoma', category: 'family_history', relative: 'father' },
  ],
  medications: [
    { ...base, id: 'm1', display: 'Lisinopril 10 mg', kind: 'rx' },
    { ...base, id: 'm2', display: 'Metformin 500 mg', kind: 'rx' },
    { ...base, id: 'm3', display: 'Lisinopril', kind: 'rx', merged_into: 'm1', prescriber_id: 'd1' },
  ],
  prescriptions: [{ ...base, id: 'rx1', medication_id: 'm3' }],
  care_contacts: [
    { ...base, id: 'd1', name: 'Dr. Anita Patel', kind: 'doctor' },
    { ...base, id: 'ph1', name: 'CVS Pharmacy Main Street', kind: 'pharmacy' },
  ],
  vitals: [
    { ...base, id: 'v1', name: 'Blood pressure', value_text: '142/90', unit: 'mmHg', measured_on: '2026-03-02' },
    { ...base, id: 'v2', name: 'Weight', value_text: '180', unit: 'lb', measured_on: '2026-03-02' },
  ],
  entries: [
    { id: 'e1', person: P, kind: 'reading', at: 1, day: '2026-03-03', data: JSON.stringify({ sys: 140, dia: 88 }) },
    { id: 'symptoms-2026-03-04', person: P, kind: 'symptoms', at: 2, day: '2026-03-04', data: JSON.stringify({ symptoms: ['headache'] }) },
  ],
  visit_summaries: [{ ...base, id: 'vs1', visited_on: '2026-03-01', doctor: 'Dr. Patel', summary: 'Blood pressure follow-up', med_changes: 'Started lisinopril 10 mg daily. Stop metformin for now.', tests: 'A1c, lipid panel' }],
  lab_reports: [{ ...base, id: 'rep1', lab_name: 'Quest', collected_on: '2026-03-10' }],
  lab_results: [
    { ...base, id: 'lr1', test_key: 'a1c', name: 'Hemoglobin A1c', value: 7.1, unit: '%', observed_on: '2026-03-10', report_id: 'rep1' },
    { ...base, id: 'lr2', test_key: 'a1c', name: 'Hemoglobin A1c', value: 7.4, unit: '%', observed_on: '2026-03-10', report_id: 'rep1', supersedes_id: 'lr1' },
    { ...base, id: 'lr3', test_key: 'a1c', name: 'Hemoglobin A1c', value: 6.9, unit: '%', observed_on: '2026-12-01' },
  ],
  care_orders: [
    { ...base, id: 'o1', kind: 'lab', what: 'A1c', state: 'done', done_ref: 'report:rep1' },
    { ...base, id: 'o2', kind: 'referral', what: 'Cardiology', state: 'done' },
  ],
  contact_events: [{ ...base, id: 'ev1', kind: 'visit', at: 1, contact_id: 'd1', order_id: 'o2' }],
  coverages: [
    { ...base, id: 'cov1', kind: 'medicare', plan_name: 'Medicare Part B', end_on: '2025-12-31' },
    { ...base, id: 'cov2', kind: 'commercial', plan_name: 'Blue Plan' },
  ],
  procedures: [
    { ...base, id: 'pr1', name: 'Colonoscopy', done_on: '2025-05-01', doctor_id: 'd1' },
    { ...base, id: 'pr2', name: 'Mole removal', done_on: '2025-06-01', facility: 'Dr. Patel' },
  ],
  vaccines: [
    { ...base, id: 'vx1', name: 'Flu shot', given_on: '2025-10-01', place: 'CVS Pharmacy' },
    { ...base, id: 'vx2', name: 'Tdap', given_on: '2024-10-01', place_id: 'ph1' },
  ],
};
const pts = buildPoints(snap);
const edges = buildEdges(snap, [...pts, ...approvedPoints()]);
const has = (a: string, rel: string, b: string) => edges.some((e) => e.a === a && e.rel === rel && e.b === b);
const series = (kind: string) => `series:${kind}@${P}`;

ok(has('vitals:v1', 'tracks', 'conditions:c1'), 'a blood pressure reading tracks high blood pressure');
ok(!has('vitals:v1', 'tracks', 'conditions:c2'), 'a blood pressure reading does not track diabetes');
ok(!edges.some((e) => e.a === 'vitals:v2' && e.rel === 'tracks'), 'a weight reading with no weight condition tracks nothing');
ok(has(series('reading'), 'tracks', 'conditions:c1') && has(series('reading'), 'tracks', 'conditions:c2'), 'the blood pressure and sugar log tracks both conditions');
ok(has(series('symptoms'), 'tracks', 'conditions:c3'), 'the daily symptom check-ins track the headache they logged');
ok(!edges.some((e) => e.rel === 'tracks' && (e.b === 'conditions:c4' || e.b === 'conditions:c5')), "readings never track a family member's condition");

ok(has('visit_summaries:vs1', 'mentions', 'medications:m1'), 'a visit note names the medicine it started');
const stop = edges.find((e) => e.a === 'visit_summaries:vs1' && e.b === 'medications:m2');
ok(!!stop && stop.rel === 'mentions' && !!stop.suggested, 'a medicine the note stopped is named, as a suggestion only', stop);
ok(has('visit_summaries:vs1', 'mentions', 'lab_results:lr1') || has('visit_summaries:vs1', 'mentions', 'lab_results:lr2'), 'a visit note names the test drawn after it');
ok(!has('visit_summaries:vs1', 'mentions', 'lab_results:lr3'), 'a test drawn nine months later is not that visit\'s');
ok(!edges.some((e) => e.a === 'visit_summaries:vs1' && e.rel === 'prescribed by'), 'naming a medicine is never prescribing it');

ok(has('conditions:c4', 'family member', 'people:p2'), "a family member's condition reaches that relative in the app");
ok(!edges.some((e) => e.a === 'conditions:c5' && e.rel === 'family member'), 'a relative not in the app links to no one');
const old = edges.find((e) => e.a === `people:${P}` && e.rel === 'covered by' && e.b === 'coverages:cov1');
ok(!!old && old.until === '2025-12-31', 'covered by a plan, until the day it ended', old);
ok(has(`people:${P}`, 'covered by', 'coverages:cov2'), 'covered by the current plan');

ok(has('lab_reports:rep1', 'fulfils', 'care_orders:o1'), 'the lab report fulfils the order that asked for it');
ok(has('contact_events:ev1', 'fulfils', 'care_orders:o2'), 'the visit fulfils the referral');
ok(has('lab_results:lr2', 'corrects', 'lab_results:lr1'), 'a corrected result points at the one it replaces');
ok(has('procedures:pr1', 'done by', 'care_contacts:d1'), 'done by, from the saved doctor id');
ok(has('procedures:pr2', 'done by', 'care_contacts:d1'), 'done by, from the name written');
ok(has('vaccines:vx1', 'given at', 'care_contacts:ph1') && has('vaccines:vx2', 'given at', 'care_contacts:ph1'), 'given at, by name and by id');

ok(has('prescriptions:rx1', 'prescription for', 'medications:m1'), "a prescription for a merged medicine reaches the kept one");
ok(has('medications:m1', 'prescribed by', 'care_contacts:d1'), "the merged copy's prescriber moves to the kept medicine");
ok(!edges.some((e) => e.a === 'medications:m3' || e.b === 'medications:m3'), 'nothing links to the folded copy');
const keys = edges.map((e) => `${e.a}|${e.rel}|${e.b}`);
ok(keys.filter((k) => k === 'medications:m1|prescribed by|care_contacts:d1').length === 1, 'a link moved from a merged copy is there once');

// The pocket-graph path leaves merged rows out of its records but keeps their links (records.ts prepare).
const prep = prepare(snap, P);
ok(!!MERGED_ROWS.get(prep.mine)?.medications?.some((r) => r.id === 'm3'), 'prepare keeps merged rows beside its snapshot');
const pgEdges = buildEdges(prep.mine, prep.points);
ok(pgEdges.some((e) => e.a === 'prescriptions:rx1' && e.rel === 'prescription for' && e.b === 'medications:m1'), 'and the graph build moves their links to the kept row');

// Every new link fits its rule, and the graph doctor finds nothing wrong with them.
for (const rel of ['tracks', 'fulfils', 'corrects', 'family member', 'covered by', 'given at', 'done by']) ok(!!LINK_RULES[rel], `"${rel}" has a link rule`);
const issues = checkGraph(snap, pts, edges, '2026-12-17').issues;
ok(!issues.some((i) => i.type === 'bad_link'), 'no new link breaks a rule', issues.filter((i) => i.type === 'bad_link'));
// The doctor checks every saved id the graph links by (it used to check 5): a deleted pharmacy still named.
const gone = checkGraph({ ...snap, vaccines: [{ ...base, id: 'vx3', name: 'Shingles', place_id: 'nope' }] }, pts, edges, '2026-12-17').issues;
ok(gone.some((i) => i.type === 'broken_link' && /place_id/.test(i.why)), 'a shot given at a place that is gone is listed');

// A family history fact says who has it first (a small model read "Heart disease (mother)" as the person's own and
// said "no"), and a family question never shows the person's own list of conditions.
const { familyLabel } = await import('@/lib/graph/points');
const { listsShown } = await import('@/lib/health-graph/facts');
ok(familyLabel({ id: 'x', label: 'Heart disease (mother)', relative: 'mother' }) === 'Family history: mother has heart disease', 'family history says who has it', familyLabel({ id: 'x', label: 'Heart disease (mother)', relative: 'mother' }));
ok(familyLabel({ id: 'x', label: 'COPD', relative: 'father' }) === 'Family history: father has COPD', 'and keeps a short name in capitals');
ok(familyLabel({ id: 'x', label: 'Breast cancer', relative: null }) === 'Family history: Breast cancer', 'no relative saved: as before');
ok(!listsShown('Does anyone in my family have heart disease?').includes('conditions'), 'a family question does not show their own conditions');
ok(!listsShown('¿Alguien en mi familia tiene enfermedad del corazón?').includes('conditions'), 'nor in Spanish');
ok(listsShown('What conditions do I have?').includes('conditions'), 'their own conditions still show for their own question');

// ---------- 2. loadSnapshot reads again only what changed ----------
raw.exec(V1_DDL);
raw.exec(V2_DDL);
const sch = ensureSchema(conn as never, { force: true });
ok(sch.ran, 'the schema ran on a new database');
const counted = (raw.query("SELECT name FROM table_changes WHERE name IN ('medications','vitals','entries')").all() as { name: string }[]).length;
ok(counted === 3, 'tables keep a write count', counted);
raw.query("INSERT INTO people (id, name, relation, created_at, updated_at) VALUES ('p1', 'Test Person', 'me', 1, 1)").run();
raw.query("INSERT INTO medications (id, person_id, raw_text, display, kind, status, source, created_at, updated_at) VALUES ('m1', 'p1', 'Lisinopril', 'Lisinopril', 'rx', 'confirmed', 'typed', 1, 1)").run();
forgetSnapshots();
reads = 0;
const s1 = await loadSnapshot(P);
const firstReads = reads;
ok(s1.medications?.length === 1 && firstReads > 10, 'the first load reads every table', firstReads);
reads = 0;
const s2 = await loadSnapshot(P);
ok(s2 === s1, 'nothing written: the same snapshot, so its points and links are reused');
ok(reads <= 2, 'and only tables with no count yet are read again', reads);
// Tables made after the schema ran get their count on the first load (record_codes, symptom_days).
raw.exec('CREATE TABLE IF NOT EXISTS symptom_days (person_id TEXT, day TEXT, symptoms TEXT, updated_at INTEGER)');
await loadSnapshot(P);
await new Promise((r) => setTimeout(r, 20));
await loadSnapshot(P);
await new Promise((r) => setTimeout(r, 20));
ok(!!raw.query("SELECT n FROM table_changes WHERE name = 'symptom_days'").get(), 'a table made later gets its write count');
reads = 0;
await loadSnapshot(P);
raw.query("UPDATE medications SET display = 'Lisinopril 20 mg', updated_at = 2 WHERE id = 'm1'").run();
reads = 0;
const s3 = await loadSnapshot(P);
ok(s3 !== s1 && s3.medications?.[0]?.display === 'Lisinopril 20 mg', 'a changed medicine is read again');
ok(reads <= 1 + Number(!raw.query("SELECT n FROM table_changes WHERE name = 'record_codes'").get()), 'and only its table', reads);
ok(s3.people === undefined || s3.people[0] !== s1.people[0], 'a new snapshot has its own row objects');
// An update that forgets updated_at is still seen (the triggers count every write).
raw.query("UPDATE medications SET merged_into = NULL, display = 'Lisinopril 40 mg' WHERE id = 'm1'").run();
const s4 = await loadSnapshot(P);
ok(s4.medications?.[0]?.display === 'Lisinopril 40 mg', 'a write without a new time is still seen');
raw.query("DELETE FROM medications WHERE id = 'm1'").run();
const s5 = await loadSnapshot(P);
ok((s5.medications ?? []).length === 0, 'a deleted row is gone on the next load');

console.log(`${fail ? '✗' : '✓'} graph gaps: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
