/**
 * Self-test for the graph tools' pure logic (src/lib/graph-tools/{focus,core}.ts) and the bundled device test
 * set (assets/graph-test/device-testset.json). Run: bun scripts/graph-tools-selftest.ts
 *
 * - focused map: neighbors only, kind and time filters, private things, the cap and the hidden count, search,
 *   breadcrumb and recent lists, and speed at 30x;
 * - which "Check these" items a decision answers (the rebuild applies decisions; pocket-graph tests that);
 * - the doctor's word rules (a "no" fact);
 * - the doctor's colors and summary; "Why is this here?" lines;
 * - the test screen's scoring and the 10x set of different made-up people; the test set is synthetic and complete.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import { bodyKey, devResult, generatePeople, isNegatedText, keysOf, levelOf, openItems, pctl, scoreQuestion, summarize, whyLines, worstFirst, type DevQ, type LiveDecision } from '@/lib/graph-tools/core';
import { FOCUS_CAP, focusOn, groupOf, indexGraph, inTime, nextTrail, pushRecent, searchThings } from '@/lib/graph-tools/focus';
import type { Finding, ReviewItem, ToolEdge, ToolGraph, ToolNode } from '@/lib/graph-tools/types';

declare const process: { exit(code: number): never };
const fs: { readFileSync(p: string, e: string): string } = require('node:fs');

let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => (c ? pass++ : fails.push(m));

const TODAY = '2026-12-15';
const node = (id: string, kind: string, name: string, o: Partial<ToolNode> = {}): ToolNode => ({ id, key: id, layer: 'record', kind, group: groupOf(kind), name, date: null, ended: null, sensitive: false, suggested: false, person: 'p1', ...o });
const edge = (a: string, rel: string, b: string, o: Partial<ToolEdge> = {}): ToolEdge => ({ id: `${a}|${rel}|${b}`, a, rel, b, from: null, until: null, suggested: false, madeBy: 'record', ...o });

const nodes = [
  node('m:met', 'medicine', 'Metformin'),
  node('m:lis', 'medicine', 'Lisinopril', { ended: '2024-04-10' }),
  node('d:patel', 'doctor', 'Dr. Anita Patel'),
  node('d:patel2', 'doctor', 'Anita Patel MD'),
  node('c:dm', 'condition', 'Type 2 diabetes'),
  node('l:a1c', 'lab_result', 'A1c 6.8', { date: '2026-11-03' }),
  node('l:old', 'lab_result', 'A1c 8.9', { date: '2022-01-11' }),
  node('p:sun', 'pharmacy', 'Sunbelt Pharmacy'),
  node('x:hiv', 'lab_result', 'HIV screen', { sensitive: true }),
  node('doc:1', 'document', 'Visit note Jan 5'),
  node('person', 'person', 'Rosa'),
  node('o:other', 'medicine', 'Someone else’s pill', { person: 'p2' }),
];
const edges = [
  edge('m:met', 'prescribed by', 'd:patel'),
  edge('m:met', 'for', 'c:dm'),
  edge('m:met', 'filled at', 'p:sun', { until: '2025-01-01' }),
  edge('m:lis', 'prescribed by', 'd:patel', { until: 'ended' }),
  edge('l:a1c', 'for', 'c:dm'),
  edge('l:old', 'for', 'c:dm'),
  edge('x:hiv', 'ordered by', 'd:patel'),
  edge('doc:1', 'mentions', 'd:patel', { suggested: true, madeBy: 'ai' }),
  edge('person', 'has', 'm:met'),
  edge('m:met', 'same as', 'm:met'),
];
const g: ToolGraph = { person: 'p1', nodes, edges, documents: 1, at: 0 };
const ix = indexGraph(g);

// ---- focused map
ok(groupOf('pharmacy') === 'places' && groupOf('visit_summary') === 'documents' && groupOf('weird') === 'other', 'kinds map to filter groups');
const f = focusOn(ix, 'd:patel', { today: TODAY })!;
ok(f.center.id === 'd:patel', 'center is the picked thing');
ok(f.total === 3 && !f.shown.some((x) => x.node.id === 'x:hiv'), `direct neighbors only, private left out (got ${f.shown.map((x) => x.node.id)})`);
ok(focusOn(ix, 'd:patel', { today: TODAY, showPrivate: true })!.total === 4, 'private shown when asked');
ok(f.shown[f.shown.length - 1].node.id === 'doc:1', 'suggested links sort last');
ok(!focusOn(ix, 'm:met', { today: TODAY })!.shown.some((x) => x.node.kind === 'person' || x.node.id === 'm:met'), 'never the person node or a self link');
const meds = focusOn(ix, 'd:patel', { today: TODAY, groups: ['medicines'] })!;
ok(meds.shown.every((x) => x.node.group === 'medicines') && meds.shown.length === 2 && meds.byGroup.documents === 1, 'kind filter keeps counts of every group');
ok(focusOn(ix, 'd:patel', { today: TODAY, time: 'now' })!.shown.every((x) => x.node.id !== 'm:lis'), 'now leaves out ended links');
const year = focusOn(ix, 'c:dm', { today: TODAY, time: 'year' })!;
ok(year.shown.some((x) => x.node.id === 'l:a1c') && !year.shown.some((x) => x.node.id === 'l:old'), 'past year keeps recent results, drops old ones');
ok(inTime(edge('m:met', 'filled at', 'p:sun', { until: '2025-01-01' }), nodes[7], 'year', TODAY) === false, 'ended over a year ago is out of the past year');
ok(inTime(edge('a', 'x', 'b', { until: '2026-06-01' }), nodes[7], 'year', TODAY) === true, 'ended this year is in the past year');
ok(focusOn(ix, 'c:dm', { today: TODAY, time: 'now' })!.shown.some((x) => x.node.id === 'l:a1c') && !focusOn(ix, 'c:dm', { today: TODAY, time: 'now' })!.shown.some((x) => x.node.id === 'l:old') && inTime(edge('a', 'x', 'b'), node('l:new', 'lab_result', 'A1c', { date: '2026-11-03' }), 'now', TODAY), 'now: results from the last 180 days');
ok(focusOn(ix, 'nope', { today: TODAY }) === null, 'unknown center gives null');
ok(searchThings(ix, 'pat')[0]?.id === 'd:patel' || searchThings(ix, 'pat')[0]?.id === 'd:patel2', 'search by the start of a word');
ok(searchThings(ix, 'patel md').map((n) => n.id).includes('d:patel2'), 'search by every word');
ok(!searchThings(ix, 'hiv').length && searchThings(ix, 'hiv', 8, true).length === 1, 'search hides private things unless shown');
ok(searchThings(ix, 'rosa').length === 0, 'the person is not a search result');
ok(searchThings(ix, 'métformin')[0]?.id === 'm:met', 'search ignores accents');
ok(JSON.stringify(nextTrail(['a', 'b', 'c'], 'b')) === '["a","b"]' && JSON.stringify(nextTrail(['a'], 'b')) === '["a","b"]', 'breadcrumb cuts back or grows');
ok(nextTrail(Array.from({ length: 12 }, (_, i) => `n${i}`), 'z').length === 8, 'breadcrumb stays short');
ok(JSON.stringify(pushRecent(['a', 'b', 'c'], 'b')) === '["b","a","c"]', 'recent: newest first, no repeats');

// 30x: a big graph stays fast and capped.
const big: ToolGraph = { person: 'p1', nodes: [], edges: [], documents: 0, at: 0 };
big.nodes.push(node('hub', 'doctor', 'Dr. Hub'));
for (let i = 0; i < 30_000; i++) {
  big.nodes.push(node(`n${i}`, ['medicine', 'lab_result', 'document', 'condition'][i % 4], `Thing ${i}`, { date: `20${10 + (i % 16)}-01-01` }));
  if (i % 10 === 0) big.edges.push(edge(`n${i}`, 'ordered by', 'hub'));
  if (i) big.edges.push(edge(`n${i}`, 'mentions', `n${i - 1}`));
}
let t = performance.now();
const bix = indexGraph(big);
const indexMs = performance.now() - t;
t = performance.now();
const bf = focusOn(bix, 'hub', { today: TODAY })!;
const focusMs = performance.now() - t;
t = performance.now();
const bs = searchThings(bix, 'thing 2999');
const searchMs = performance.now() - t;
ok(bf.shown.length === FOCUS_CAP && bf.hidden === bf.total - FOCUS_CAP, `cap ${FOCUS_CAP} and hidden count (shown ${bf.shown.length}, hidden ${bf.hidden}, total ${bf.total})`);
ok(indexMs < 400 && focusMs < 50 && searchMs < 150, `30x fast: index ${indexMs.toFixed(0)} ms, focus ${focusMs.toFixed(1)} ms, search ${searchMs.toFixed(1)} ms`);
ok(bs[0]?.name === 'Thing 2999', 'search finds the exact thing in a big graph');

// ---- decisions answer "Check these" items
let seq = 0;
const dec = (d: object, undone = false): LiveDecision => ({ ...d, id: `d${++seq}`, undone_at: undone ? 1 : null }) as LiveDecision;
ok(keysOf({ kind: 'edge_fix', from: { a: 'a', rel: 'r', b: 'b' }, to: { a: 'a', rel: 'r', b: 'c' } }).join() === 'a,b,a,c', 'keysOf an edge fix');

const item = (id: string, yes: ReviewItem['yes']): ReviewItem => ({ id, type: 'duplicate', question: { key: 'qSame' }, source: { key: 'srcApp' }, why: { key: 'whySame' }, nodes: [], yes, no: null, notMine: null, at: 0 });
const yesBody = { kind: 'merge', into: 'd:patel', from: 'd:patel2' } as const;
const items = [item('a', yesBody), item('b', { kind: 'merge', into: 'x', from: 'y' })];
const answered = dec(yesBody as never);
ok(openItems(items, [answered]).map((x) => x.id).join() === 'b', 'an answered item leaves the list');
ok(openItems(items, [{ ...answered, undone_at: 5 }]).length === 2, 'undo brings it back');
ok(bodyKey({ from: 'd:patel2', kind: 'merge', into: 'd:patel' } as never) === bodyKey(answered), 'decision bodies match whatever the key order');

// ---- the doctor
const fd = (n: number, done: Finding['done'] = null): Finding => ({ n, done, items: [], fix: null, show: null });
ok(levelOf([fd(0)]) === 'ok' && levelOf([fd(2, 'removed')]) === 'fixed' && levelOf([fd(1)]) === 'needs_you' && levelOf([fd(1)], true) === 'problem', 'levels: green, green, amber, red');
const rep = { person: 'p1', at: 1, stopped: false, outcomes: [
  { id: 'proof' as const, level: 'fixed' as const, findings: [fd(2, 'removed')], ms: 1 },
  { id: 'dates' as const, level: 'needs_you' as const, findings: [fd(1)], ms: 1 },
  { id: 'rebuild' as const, level: 'problem' as const, findings: [fd(3)], ms: 1 },
] };
const sum = summarize(rep);
ok(sum.needsYou === 1 && sum.problems === 1 && sum.fixed === 2, 'summary counts');
ok(worstFirst(rep.outcomes).map((o) => o.id).join() === 'rebuild,dates,proof', 'worst first');

// ---- why
const lines = whyLines(
  { id: 'x', steps: [
    { type: 'origin', origin: 'ai:gemma@3', at: 5 },
    { type: 'evidence', source_id: 'documents:d1', page: 2, quote: 'started glargine', reader: 'label-reader', at: 6 },
    { type: 'evidence', source_id: null, page: null, quote: null, reader: null, at: null },
    { type: 'decision', decision_id: 'd9', kind: 'confirm', made_at: 7, undoable: true },
    { type: 'origin', origin: 'ai:gemma@3', at: 5 },
  ] },
  (id) => (id === 'documents:d1' ? 'Visit note' : null),
);
ok(lines[0].words.key === 'whyAi', 'AI origin line');
ok(lines.some((l) => l.words.key === 'whyFilePage' && l.words.vars?.file === 'Visit note' && l.quote === 'started glargine'), 'file, page and quote');
ok(lines.some((l) => l.words.key === 'whyTyped'), 'no file: typed');
ok(lines.some((l) => l.words.key === 'd_confirm' && l.undo === 'd9'), 'decision line with undo');
ok(lines.filter((l) => l.words.key === 'whyAi').length === 1, 'no repeated lines');
const rl = whyLines({ id: 'y', steps: [{ type: 'origin', origin: 'reader:device_ai@1', at: 1 }, { type: 'origin', origin: 'reader:label-reader@2', at: 2 }] }, () => null);
ok(rl[0]?.words.key === 'whyReader_device_ai' && rl[1]?.words.key === 'whyReader' && rl[1]?.words.vars?.reader === 'label-reader', 'known readers in plain words, others by name');

// ---- the doctor's word rules
ok(['No known allergies', 'Denies chest pain', 'never had asthma', "Doesn't have diabetes", 'Negative for strep', 'Ruled out: gout', 'sin diabetes', 'pa gen tansyon'].every(isNegatedText), 'negated facts');
ok(!['Nausea', 'Notable cough', 'Nonsmoker since 2010 has asthma', 'Sinusitis', 'Type 2 diabetes'].some(isNegatedText), 'plain facts are not negated');

// ---- the test screen's numbers
ok(pctl([5, 1, 3, 2, 4], 0.5) === 3 && pctl([1, 2, 3, 4, 100], 0.95) === 100 && pctl([], 0.5) === 0, 'percentiles');
const q: DevQ = { id: 'q1', q: 'a1c?', cat: 'lookup', person: 'rosa', records: ['lab_results:a', 'lab_results:b'], never: ['x:leo'] };
ok(scoreQuestion(q, { hits: [{ source: 'lab_results:a', text: '' }], covered: true, missing: [], ms: 1 }).pass, 'half the wanted items found passes');
ok(!scoreQuestion(q, { hits: [{ source: 'lab_results:a', text: '' }, { source: 'x:leo', text: '' }], covered: true, missing: [], ms: 1 }).pass, "another person's row fails");
ok(!scoreQuestion({ ...q, records: [], notCovered: true }, { hits: [], covered: true, missing: [], ms: 1 }).pass, 'saying covered when it is not fails');
ok(!scoreQuestion({ ...q, records: [], cloudHidden: true }, { hits: [], covered: false, missing: [], ms: 1, cloudHits: [{ source: 's', text: '', sensitive: 1 }] }).pass, 'private to cloud fails');
const dr = devResult([q, q], [{ pass: true, wanted: 2, found: 1, why: [] }, { pass: false, wanted: 2, found: 0, why: ['missed'] }], [10, 30], 100, 50);
ok(dr.passed === 1 && dr.recall === 0.25 && dr.p50 === 10 && dr.failed[0] === 'q1: missed', 'result numbers');
const snap = {
  people: [{ id: 'rosa', name: 'Rosa Diaz', birth_date: '1970-05-01', birth_year: 1970 }],
  care_contacts: [{ id: 'c1', person_id: 'rosa', name: 'Dr. Patel' }],
  medications: [{ id: 'm1', person_id: 'rosa', prescriber_id: 'c1', started_on: '2024-03-01', created_at: 1_700_000_000_000 }],
  lab_results: [{ id: 'l1', person_id: 'rosa', name: 'A1c', value: 6.8, observed_on: '2025-11-03' }],
  documents: [{ id: 'd1', person_id: 'rosa', extracted_text: 'Seen 2025-11-03. Follow up in 2026.' }],
};
const x10 = generatePeople(snap, 10);
ok(x10.people.length === 10 && new Set(x10.people.map((p) => p.id)).size === 10 && x10.medications.length === 10, '10x makes ten people, each with their own rows');
ok(new Set(x10.people.map((p) => p.name)).size > 1 && x10.people[1].name !== 'Rosa Diaz' && x10.people[1].birth_date !== '1970-05-01', 'copies are different people (name, birth date)');
const m1 = x10.medications[1];
ok(m1.id === 'm1~1' && m1.prescriber_id === 'c1~1' && m1.person_id === 'rosa~1' && m1.started_on === '2023-12-31', 'copies point at their own copies, dates move back');
ok(x10.lab_results.slice(1).some((r) => r.value !== 6.8) && x10.lab_results.every((r) => typeof r.value === 'number' && Math.abs((r.value as number) - 6.8) <= 0.7), 'lab values nudged a little');
ok(x10.documents[9].extracted_text === 'Seen 2024-11-03. Follow up in 2025.' && x10.documents[1].extracted_text === snap.documents[0].extracted_text, 'years in saved text move back with the dates');
ok(JSON.stringify(generatePeople(snap, 10)) === JSON.stringify(x10), 'the same every run (seeded)');
ok(x10.people[0].id === 'rosa' && x10.medications[0].id === 'm1', 'the original people stay as they are');

// ---- the bundled device test set
const ts = JSON.parse(fs.readFileSync('assets/graph-test/device-testset.json', 'utf8')) as { questions: DevQ[]; snapshot: Record<string, { id: string; person_id?: string }[]>; people: string[]; note: string };
const refs = new Set(Object.entries(ts.snapshot).flatMap(([tb, rows]) => rows.map((r) => `${tb}:${r.id}`)));
ok(ts.questions.length >= 50 && ts.questions.length <= 70, `about 60 questions (got ${ts.questions.length})`);
ok(new Set(ts.questions.map((x) => x.cat)).size >= 10, 'every kind of question');
ok(ts.questions.every((x) => [...(x.records ?? []), ...(x.passages ?? []).map((p) => p.doc)].every((r) => refs.has(r))), 'every wanted row is in the set');
ok(/synthetic|made up/i.test(ts.note) && JSON.stringify(ts.people) === '["rosa","leo"]', 'made-up people only');
const text = JSON.stringify(ts.snapshot);
ok(!/\(\d{3}\) (?!555-)\d{3}-\d{4}/.test(text), 'only 555 phone numbers');
ok(text.length < 600_000, `small (${Math.round(text.length / 1024)} KB)`);

// ---- medicines list: "Check these" questions for rows saved before the guard (owner report, Dec 15)
{
  const { medReviewItems, medCheckItems } = require('@/lib/graph-tools/med-checks') as typeof import('@/lib/graph-tools/med-checks');
  const { healthDecisionHooks } = require('@/lib/health-graph/decisions') as typeof import('@/lib/health-graph/decisions');
  const { createDecisions } = require('@/lib/pocket-graph/decisions/api') as typeof import('@/lib/pocket-graph/decisions/api');
  const { bunSql } = require('./kb/bun-sql') as typeof import('./kb/bun-sql');
  const { priceListNames } = require('@/lib/med-name') as typeof import('@/lib/med-name');
  const OWNER = [
    'Rosuvastatin Lee · 40mg · Take 1 tablet by mouth every day at bedtime',
    'OZEMPIC · 0.25 mg · Administer 0.5 mg under the skin weekly',
    'rosuvastatin',
    "What's going on with my overall health",
    'vitamin D',
    'vitamin C',
  ];
  const rows = OWNER.map((raw_text, i) => ({ id: `m${i + 1}`, raw_text, status: 'confirmed', updated_at: i }));
  const items = medReviewItems(rows, ['Rosa Lee']);
  const q = items.find((x) => x.id === 'med-notmed:m4');
  ok(q?.question.key === 'qMedNotMed' && q.labels?.yes === 'medRemove' && q.labels?.no === 'medKeep', 'meds: the question saved as a medicine is asked about (Remove / Keep)');
  ok(q?.yes?.kind === 'not_mine' && JSON.stringify(q.yes) === JSON.stringify({ kind: 'not_mine', target: { record: 'medications:m4' } }), 'meds: Remove is a record fix (the row is turned down, not deleted)');
  const same = items.filter((x) => x.id.startsWith('med-same:'));
  ok(same.length === 1 && same[0].id === 'med-same:m1:m3' && same[0].labels?.yes === 'medMerge' && same[0].labels?.no === 'medKeepBoth', 'meds: the label row and "rosuvastatin" are asked once (Merge / Keep both), richer row kept');
  const nm = items.find((x) => x.id === 'med-name:m1');
  ok(nm?.question.vars?.b === 'Rosuvastatin 40 mg' && nm.yes?.kind === 'rename', 'meds: "Fix the name" offers Rosuvastatin 40 mg');
  ok(items.find((x) => x.id === 'med-name:m2')?.question.vars?.b === 'Ozempic 0.25 mg', 'meds: directions glued to Ozempic are offered off');
  ok(!items.some((x) => /m5|m6/.test(x.id)), 'meds: vitamin D and vitamin C are left alone');
  ok(!medReviewItems([{ id: 'a', raw_text: 'Simvastatin 20 mg' }, { id: 'b', raw_text: 'Rosuvastatin 10 mg' }]).length, 'meds: two different statins are never offered as one');
  ok(!medReviewItems([{ id: 'a', raw_text: 'Metformin ER 500 mg' }, { id: 'b', raw_text: 'Metformin 500 mg' }]).some((x) => x.type === 'duplicate'), 'meds: Metformin ER and Metformin stay two');
  ok(!medReviewItems(rows.map((r) => ({ ...r, sensitive: 1 }))).length, 'meds: private rows are not shown here');

  // Answers change the medicine rows, and Undo puts them back.
  const sql = bunSql();
  await sql.exec(`
    CREATE TABLE people (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE medications (id TEXT PRIMARY KEY, person_id TEXT NOT NULL, raw_text TEXT, display TEXT, dose_text TEXT, status TEXT NOT NULL DEFAULT 'confirmed', merged_into TEXT, stopped_on TEXT, sensitive INTEGER, kind TEXT, created_at INTEGER, deleted_at INTEGER, updated_at INTEGER);
    CREATE TABLE field_history (id TEXT PRIMARY KEY, person_id TEXT, entity_table TEXT, entity_id TEXT, field TEXT, old_value TEXT, new_value TEXT, changed_by TEXT, provenance_id TEXT, changed_at INTEGER);
    CREATE TABLE provenance (id TEXT PRIMARY KEY, person_id TEXT, entity_table TEXT, entity_id TEXT, decision TEXT DEFAULT 'pending', decided_at INTEGER, created_at INTEGER);
    INSERT INTO people VALUES ('pz', 'Rosa Lee');
  `);
  for (const r of rows) await sql.run('INSERT INTO medications (id, person_id, raw_text, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', r.id, 'pz', r.raw_text, 'confirmed', r.updated_at, r.updated_at);
  const { healthSchema } = require('@/lib/health-graph/schema') as typeof import('@/lib/health-graph/schema');
  const api = createDecisions({ sql, schema: healthSchema('throw'), ...healthDecisionHooks({ sql }) });
  const live = await medCheckItems(sql, 'pz');
  ok(live.length === items.length, 'meds: the database gives the same questions');
  const med = async (id: string) => (await sql.all<Record<string, string | null>>('SELECT * FROM medications WHERE id = ?', id))[0];
  const all = async () => priceListNames(await sql.all("SELECT * FROM medications WHERE person_id = 'pz' AND status = 'confirmed'"), ['Rosa Lee']);

  const rm = await api.decide('pz', live.find((x) => x.id === 'med-notmed:m4')!.yes!);
  ok(rm.handledByRecords && (await med('m4')).status === 'rejected', 'meds: Remove from my list turns the row down');
  const mg = await api.decide('pz', live.find((x) => x.id === 'med-same:m1:m3')!.yes!);
  ok(mg.handledByRecords && (await med('m3')).status === 'rejected' && (await med('m3')).merged_into === 'm1', 'meds: Merge folds "rosuvastatin" into the label row');
  const rn = await api.decide('pz', live.find((x) => x.id === 'med-name:m1')!.yes!);
  const m1 = await med('m1');
  ok(rn.handledByRecords && m1.raw_text === 'Rosuvastatin 40 mg' && m1.dose_text === 'Take 1 tablet by mouth every day at bedtime', 'meds: Fix the name rewrites the row and keeps the directions');
  ok((await all()).join(', ') === 'Rosuvastatin 40 mg, Ozempic 0.25 mg, Vitamin D, Vitamin C', 'meds: the price box after the answers');
  await api.undo(rn.id);
  ok((await med('m1')).raw_text === OWNER[0] && (await med('m1')).dose_text === null, 'meds: Undo puts the old name back');
  await api.undo(mg.id);
  ok((await med('m3')).status === 'confirmed' && (await med('m3')).merged_into === null, 'meds: Undo un-merges');
  await api.undo(rm.id);
  ok((await med('m4')).status === 'confirmed', 'meds: Undo puts the removed row back');
  const keep = await api.decide('pz', live.find((x) => x.id === 'med-notmed:m4')!.no!);
  ok(keep.handledByRecords && (await med('m4')).status === 'confirmed', 'meds: Keep changes nothing');
  const both = await api.decide('pz', live.find((x) => x.id === 'med-same:m1:m3')!.no!);
  ok(!!both.id && (await med('m3')).status === 'confirmed', 'meds: Keep both is accepted and changes nothing');
  const decided = (await api.list('pz', { includeUndone: false })) as LiveDecision[];
  ok(!openItems(await medCheckItems(sql, 'pz'), decided).some((x) => x.id === 'med-notmed:m4' || x.id === 'med-same:m1:m3'), 'meds: answered questions are not asked again');
}

console.log(`${pass} passed, ${fails.length} failed`);
for (const m of fails) console.log('FAIL', m);
if (fails.length) process.exit(1);
