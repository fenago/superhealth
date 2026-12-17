/**
 * The graph stays right as records change (docs/benchmarks/graph-bench/README.md, "What working perfectly
 * means", row 6). Run: bun scripts/graph-change-selftest.ts
 *
 * Walter's graph is built, then his records change the way the app changes them: a medicine is stopped, a
 * medicine moves to a new pharmacy, a doctor's name is edited, a lab result and a visit note are deleted, and a
 * new condition with a new medicine is added. The graph is brought up to date with the app's own update path
 * (kb/write.ts syncKb, the cache from the last build, as ensurePersonKb does), then:
 *
 * 1. It equals a clean build of the changed records, row for row (things, links, names, passages, mentions,
 *    proof, the word index): an update leaves nothing stale and misses nothing.
 * 2. Nothing points at what is gone: no link, passage, name or mention of a deleted record or a missing node.
 * 3. Each change reads right: the stopped medicine is former and its links ended, the new pharmacy is where the
 *    medicine is filled, the doctor carries the new name, the new medicine is for the new condition.
 * 4. Putting the records back gives back the first graph exactly.
 * 5. Eight rounds of random changes (delete, restore, rename, stop, move, redate), each update equal to a clean build.
 * Synthetic data only.
 */
import { bunSql } from './kb/bun-sql';
import { KB } from './kb-testset/generate';
import { WALT } from './kb-testset/people2';
import { syncKb } from '@/lib/kb/write';
import type { KbCache } from '@/lib/kb/build';
import type { Snapshot } from '@/lib/graph/points';

declare const process: { exit(code: number): never };
let n = 0;
let bad = 0;
const ok = (c: unknown, m: string) => {
  n++;
  if (!c) {
    bad++;
    console.log(`✗ ${m}`);
  }
};
type Sql = ReturnType<typeof bunSql>;
type R = Record<string, any>;

/** Everything saved for one person, as sorted lines (ids, not timestamps or run ids, which differ by design). */
async function dump(sql: Sql, who: string): Promise<Record<string, string[]>> {
  const q = async (s: string, f: (r: R) => string) => (await sql.all<R>(s, who)).map(f).sort();
  return {
    nodes: await q(`SELECT * FROM pg_nodes WHERE scope = ?`, (r) => [r.id, r.layer, r.kind, r.key, r.name, r.state, r.first_on, r.last_on, r.ended, r.sensitive, r.suggested, r.code_system, r.code, r.props].join('|')),
    edges: await q(`SELECT * FROM pg_edges WHERE scope = ?`, (r) => [r.a, r.rel, r.b, r.valid_from, r.valid_until, r.last_seen, r.suggested, r.sensitive, r.confidence].join('|')),
    names: await q(`SELECT * FROM pg_names WHERE scope = ?`, (r) => `${r.node_id}|${r.name}`),
    passages: await q(`SELECT * FROM pg_passages WHERE scope = ?`, (r) => [r.source_node, r.n, r.page, r.pos_start, r.pos_end, r.on_date, r.heading, r.sensitive, r.text].join('|')),
    mentions: await q(`SELECT m.* FROM pg_mentions m JOIN pg_passages p ON p.id = m.passage_id WHERE p.scope = ?`, (r) => Object.entries(r).filter(([k]) => !/^(rowid|run_id|updated_at|h)$/.test(k)).map(([, v]) => v).join('|')).catch(() => ['(no pg_mentions join)']),
    proof: await q(`SELECT pr.* FROM pg_proof pr JOIN pg_edges e ON e.id = pr.edge_id WHERE e.scope = ?`, (r) => Object.entries(r).filter(([k]) => !/^(rowid|run_id|updated_at|h)$/.test(k)).map(([, v]) => v).join('|')).catch(() => ['(no pg_proof join)']),
    // The word index, row by row (its own scope and ref columns): what search can still find.
    words: await q(`SELECT ref, day, text FROM pg_fts WHERE scope = ?`, (r) => [r.ref, r.day, r.text].join('|')),
  };
}
function same(a: Record<string, string[]>, b: Record<string, string[]>, what: string) {
  for (const k of Object.keys(a)) {
    const A = new Set(a[k]);
    const B = new Set(b[k]);
    const onlyA = a[k].filter((x) => !B.has(x));
    const onlyB = b[k].filter((x) => !A.has(x));
    ok(!onlyA.length && !onlyB.length, `${what}: ${k} match (${a[k].length} rows)${onlyA.length || onlyB.length ? `\n    only in the update: ${onlyA.slice(0, 4).join('\n      ')}\n    only in a clean build: ${onlyB.slice(0, 4).join('\n      ')}` : ''}`);
  }
}

// ---------- the records, before and after ----------
const before = KB as unknown as Snapshot;
const clone = (s: Snapshot): Snapshot => JSON.parse(JSON.stringify(s));
const after = clone(before);
const rows = (t: string) => ((after as R)[t] ??= []) as R[];
const row = (t: string, id: string) => rows(t).find((r) => r.id === id)!;
const at = Date.UTC(2026, 11, 10, 15);
// a. Apixaban stopped.
Object.assign(row('medications', 'med-w-apixaban'), { stopped_on: '2026-12-01', taking: 'no', stop_reason: 'doctor_stopped', updated_at: at });
// b. Torsemide moves to a new pharmacy.
rows('care_contacts').push({ id: 'cc-w-harbor-rx', person_id: WALT, kind: 'pharmacy', name: 'Harbor Rx Pharmacy', phone: '(757) 555-0190', active: 1, status: 'confirmed', source: 'typed', created_at: at, updated_at: at });
Object.assign(row('medications', 'med-w-torsemide'), { pharmacy_id: 'cc-w-harbor-rx', updated_at: at });
// c. A doctor's name corrected.
Object.assign(row('care_contacts', 'cc-w-moreau'), { name: 'Dr. Lucille Moreau-Grant', updated_at: at });
// d. A lab result and a visit note deleted.
Object.assign(row('lab_results', 'lr-w-k-2026-10-05'), { deleted_at: at });
Object.assign(row('documents', 'doc-w-neph-2026-05-20'), { deleted_at: at });
// e. A new condition and a new medicine for it.
rows('conditions').push({ id: 'cond-w-dm2', person_id: WALT, label: 'Type 2 diabetes', category: 'condition', since: '2026-12', clinical_status: 'active', status: 'confirmed', source: 'typed', created_at: at, updated_at: at });
rows('medications').push({ id: 'med-w-metformin', person_id: WALT, raw_text: 'metformin 500', display: 'Metformin 500 mg', dose_text: 'twice a day', strength: '500 mg', form: 'tablet', sig: 'twice a day', reason: 'Type 2 diabetes', condition_id: 'cond-w-dm2', started_on: '2026-12-10', taking: 'yes', kind: 'rx', prescriber_id: 'cc-w-moreau', pharmacy_id: 'cc-w-harbor-rx', status: 'confirmed', source: 'typed', created_at: at, updated_at: at });

// ---------- build, change, compare ----------
const live = bunSql();
const r0 = await syncKb(live, before, WALT);
const first = await dump(live, WALT);
const found0 = await live.all<R>(`SELECT ref FROM pg_fts WHERE pg_fts MATCH ? AND scope = ?`, 'naproxen', WALT);
ok(found0.some((h) => String(h.ref).includes('doc-w-neph-2026-05-20')), 'before the change, the word index finds the kidney visit note (so its absence later means something)');
ok(first.edges.some((l) => l.includes('lab_results:lr-w-k-2026-10-05')), 'before the change, the potassium result is linked');
let cache: KbCache = r0.cache;
const r1 = await syncKb(live, after, WALT, { cache });
cache = r1.cache;
const updated = await dump(live, WALT);
const clean = bunSql();
await syncKb(clean, after, WALT);
const fresh = await dump(clean, WALT);

// 1. The update equals a clean build.
ok(!r1.full, 'the change was saved as an update, not a full rebuild');
same(updated, fresh, 'update vs clean build');

// 2. Nothing points at what is gone.
const ids = new Set(updated.nodes.map((l) => l.split('|')[0]));
const dangling = updated.edges.filter((l) => {
  const [a, , b] = l.split('|');
  return !ids.has(a) || !ids.has(b);
});
ok(!dangling.length, `no link points at a missing node (${dangling.slice(0, 3).join('; ')})`);
for (const gone of ['lab_results:lr-w-k-2026-10-05', 'documents:doc-w-neph-2026-05-20']) {
  const any = [...updated.nodes, ...updated.edges, ...updated.names, ...updated.passages, ...updated.mentions, ...updated.proof].filter((l) => l.includes(gone));
  ok(!any.length, `nothing is left of the deleted ${gone} (${any.slice(0, 2).join('; ')})`);
}
ok(!updated.passages.some((l) => /naproxen/i.test(l) && /Bayview Kidney/i.test(l)), "the deleted kidney visit note's words are not searchable");
const hits = await live.all<R>(`SELECT ref FROM pg_fts WHERE pg_fts MATCH ? AND scope = ?`, 'naproxen', WALT);
ok(!hits.some((h) => String(h.ref).includes('doc-w-neph-2026-05-20')), `the word index has nothing of the deleted note (${hits.map((h) => h.ref).join(', ')})`);

// 3. Each change reads right.
const node = async (kind: string, name: RegExp) => (await live.all<R>(`SELECT * FROM pg_nodes WHERE scope = ? AND layer = 'thing' AND kind = ?`, WALT, kind)).filter((r) => name.test(r.name));
const links = async (a: string, rel?: string) => live.all<R>(`SELECT e.*, b.name bn FROM pg_edges e JOIN pg_nodes b ON b.id = e.b WHERE e.a = ?${rel ? ' AND e.rel = ?' : ''}`, ...(rel ? [a, rel] : [a]));
const [apix] = await node('medicine', /^apixaban/i);
ok(apix?.state === 'past', `apixaban is a past (former) medicine now (state ${apix?.state})`);
for (const l of apix ? await links(apix.id) : []) if (/filled at|prescribed by|for/.test(l.rel)) ok(l.valid_until, `apixaban ${l.rel} ${l.bn} has ended (${l.valid_until})`);
const [tors] = await node('medicine', /^torsemide/i);
const filled = tors ? await links(tors.id, 'filled at') : [];
ok(filled.some((l) => /Harbor Rx/.test(l.bn) && !l.valid_until), `torsemide is filled at Harbor Rx Pharmacy now (${filled.map((l) => `${l.bn} ${l.valid_until ?? 'now'}`).join(', ')})`);
ok(!filled.some((l) => /Larkspur/.test(l.bn) && !l.valid_until), 'torsemide is not still filled at Larkspur as if current');
const moreau = await node('doctor', /Moreau/);
ok(moreau.some((d) => d.name === 'Dr. Lucille Moreau-Grant'), `the doctor carries the new name (${moreau.map((d) => d.name).join(', ')})`);
const allo = (await node('medicine', /^allopurinol/i))[0];
const by = allo ? await links(allo.id, 'prescribed by') : [];
ok(by.some((l) => l.bn === 'Dr. Lucille Moreau-Grant'), `allopurinol is prescribed by the renamed doctor (${by.map((l) => l.bn).join(', ')})`);
ok(!moreau.some((d) => d.name === 'Dr. Lucille Moreau' && !/mention/i.test(String(d.state))), 'no recorded doctor is left under the old name');
const [met] = await node('medicine', /^metformin/i);
const metFor = met ? await links(met.id, 'for') : [];
ok(metFor.some((l) => /type 2 diabetes/i.test(l.bn)), `the new metformin is for the new condition (${metFor.map((l) => l.bn).join(', ')})`);
const metRx = met ? await links(met.id, 'prescribed by') : [];
ok(metRx.some((l) => l.bn === 'Dr. Lucille Moreau-Grant'), 'and prescribed by Dr. Moreau-Grant');
const kRecord = await live.all<R>(`SELECT id FROM pg_nodes WHERE id LIKE '%lr-w-k-2026-10-05%'`);
ok(!kRecord.length, 'the deleted potassium result has no node');

// 4. Back to the first records, back to the first graph.
await syncKb(live, before, WALT, { cache });
same(await dump(live, WALT), first, 'records put back vs the first graph');

// 5. Random changes, round after round, each update compared with a clean build of the same records (a peer app on
// pocket-graph found a stale link this way that fixed changes missed). Seeded: every run makes the same changes.
{
  let seed = 61;
  const rnd = (k: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % k);
  const cur = clone(before);
  const mine = (t: string) => (((cur as R)[t] ??= []) as R[]).filter((r) => r.person_id === WALT);
  const TABLES = ['medications', 'conditions', 'lab_results', 'care_contacts', 'documents', 'vitals', 'allergies', 'contact_events'];
  const TEXT = ['display', 'label', 'name', 'reason', 'title', 'substance'];
  const pharmacies = () => mine('care_contacts').filter((c) => c.kind === 'pharmacy').map((c) => String(c.id));
  let t = Date.UTC(2026, 11, 11, 9);
  let c: KbCache = (await syncKb(live, cur, WALT)).cache;
  const did: string[] = [];
  for (let round = 1; round <= 8; round++) {
    for (let k = 0; k < 3; k++) {
      const table = TABLES[rnd(TABLES.length)];
      const xs = mine(table);
      if (!xs.length) continue;
      const r = xs[rnd(xs.length)];
      t += 3_600_000;
      const op = rnd(5);
      if (op === 0) {
        r.deleted_at = r.deleted_at ? null : t;
        did.push(`${r.deleted_at ? 'delete' : 'restore'} ${table}:${r.id}`);
      } else if (op === 1) {
        const f = TEXT.find((x) => typeof r[x] === 'string');
        if (f) {
          r[f] = `${r[f]} (edited ${round})`;
          did.push(`rename ${table}:${r.id}`);
        }
      } else if (op === 2 && table === 'medications') {
        r.stopped_on = r.stopped_on ? null : `2026-12-0${1 + rnd(9)}`;
        r.taking = r.stopped_on ? 'no' : 'yes';
        did.push(`stop/restart ${r.id}`);
      } else if (op === 3 && table === 'medications' && pharmacies().length) {
        r.pharmacy_id = pharmacies()[rnd(pharmacies().length)];
        did.push(`move ${r.id}`);
      } else if (op === 4) {
        const f = ['started_on', 'observed_on', 'since', 'at', 'taken_at'].find((x) => r[x] != null);
        if (f && typeof r[f] === 'string') {
          r[f] = `2026-0${1 + rnd(9)}-1${rnd(10)}${String(r[f]).slice(10)}`;
          did.push(`redate ${table}:${r.id}`);
        }
      }
      r.updated_at = t;
    }
    const u = await syncKb(live, cur, WALT, { cache: c });
    c = u.cache;
    const fresh2 = bunSql();
    await syncKb(fresh2, cur, WALT);
    same(await dump(live, WALT), await dump(fresh2, WALT), `random round ${round} (${did.slice(-3).join(', ')})`);
  }
  ok(did.length >= 16, `the random rounds changed the records (${did.length} changes)`);
  ok(JSON.stringify((await dump(live, WALT)).edges) !== JSON.stringify(first.edges), 'and the graph with them');
}

console.log(`graph change: ${n - bad} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
