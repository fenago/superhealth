// Self-test for the graph screens' pure parts (src/lib/graph-ui/pure.ts). Run: bun scripts/graph-ui-selftest.ts
import type { GEdge, GNode } from '../src/lib/pocket-graph/core/model';
import type { SeriesPoint, Step } from '../src/lib/pocket-graph/core/query';
import {
  chainSentences,
  downsample,
  groupConnections,
  groupHitsByThing,
  pathsFromLinks,
  rangeOf,
  recordRoute,
  relKey,
  rightNow,
  seriesFromPoints,
  seriesTopicsIn,
  sourceOf,
  thingSource,
  timelineOf,
  trendOfSeries,
  valueFrom,
  type PathLink,
} from '../src/lib/graph-ui/pure';

declare const process: { exit(code: number): never };

let pass = 0;
let fail = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) pass++;
  else {
    fail++;
    console.log('FAIL', msg);
  }
};
const eq = (a: unknown, b: unknown, msg: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

const node = (id: string, kind: string, name: string, o: Partial<GNode> = {}): GNode => ({
  id,
  scope: 'p1',
  layer: id.startsWith('r:') ? (id.startsWith('r:documents:') ? 'source' : 'record') : 'thing',
  kind,
  key: id.startsWith('r:') ? id.slice(2) : `k:${name.toLowerCase()}`,
  name,
  code_system: null,
  code: null,
  state: 'current',
  first_on: null,
  last_on: null,
  ended: null,
  sensitive: false,
  suggested: false,
  props: {},
  origin: 'rule:test',
  run_id: null,
  h: '',
  updated_at: 0,
  ...o,
});
const edge = (a: string, rel: string, b: string, o: Partial<GEdge> = {}): GEdge => ({
  id: `e:${a}|${rel}|${b}`,
  scope: 'p1',
  a,
  rel,
  b,
  confidence: 1,
  weight: 1,
  suggested: false,
  valid_from: null,
  valid_until: null,
  last_seen: null,
  sensitive: false,
  origin: 'rule:test',
  run_id: null,
  h: '',
  updated_at: 0,
  ...o,
});
const step = (from: string, e: GEdge, n: GNode): Step => ({ from, edge: e, node: n });

// ---------------- source labels
eq(sourceOf({ origin: 'record:lab_results:1', suggested: false }), 'lab', 'lab result row → lab report');
eq(sourceOf({ origin: 'record:medications:1', suggested: false, props: { source: 'typed' } }), 'told', 'typed medicine → you told us');
eq(sourceOf({ origin: 'record:medications:1', suggested: false, props: { source: 'other', source_detail: 'Pharmacy refill file' } }), 'pharmacy', 'pharmacy detail → pharmacy');
eq(sourceOf({ origin: 'record:medications:1', suggested: true, props: { source: 'typed' } }), 'ai', 'suggested wins');
eq(sourceOf({ origin: 'record:medications:1', suggested: false, props: { status: 'suggested' } }), 'ai', 'status suggested → AI suggestion');
eq(sourceOf({ origin: 'decision:d1', suggested: false }), 'confirmed', 'a decision → you confirmed');
eq(sourceOf({ origin: 'ai:gemma@1', suggested: false }), 'confirmed', 'a confirmed AI link → you confirmed');
eq(sourceOf({ origin: 'record:vitals:1', suggested: false, props: { source: 'healthkit' } }), null, 'a watch reading has no label (never a wrong one)');
eq(sourceOf({ origin: 'record:facts:1', suggested: false }), 'told', 'a note → you told us');
eq(sourceOf({ origin: 'reader:lab-reader@3', suggested: false }), 'lab', 'the lab reader → lab report');
eq(
  thingSource({ origin: 'rule:x', suggested: false }, [
    { origin: 'record:lab_results:1', suggested: false },
    { origin: 'record:lab_results:2', suggested: false },
    { origin: 'record:facts:1', suggested: false },
  ]),
  'lab',
  'thing: most common source',
);
eq(thingSource({ origin: 'rule:x', suggested: true }, []), 'ai', 'thing only suggested → AI suggestion');
eq(thingSource({ origin: 'rule:x', suggested: false }, [{ origin: 'record:medications:1', suggested: true }]), 'ai', 'thing whose only record is suggested');
eq(thingSource({ origin: 'rule:x', suggested: false }, [{ origin: 'record:medications:1', suggested: true }, { origin: 'record:medications:2', suggested: false, props: { source: 'chat' } }]), 'told', 'a confirmed record beats a suggestion');
// A suspected condition (FHIR provisional / differential) is "Possible — not confirmed", never a diagnosis.
eq(thingSource({ origin: 'rule:x', suggested: false, props: { clinical_status: 'suspected' } }, [{ origin: 'record:conditions:1', suggested: false, props: { table: 'conditions' } }]), 'possible', 'suspected condition thing → possible');
eq(thingSource({ origin: 'rule:x', suggested: false }, [{ origin: 'record:conditions:1', suggested: false, props: { clinical_status: 'suspected' } }]), 'possible', 'every record suspected → possible');
eq(thingSource({ origin: 'rule:x', suggested: false }, [{ origin: 'record:conditions:1', suggested: false, props: { clinical_status: 'suspected' } }, { origin: 'record:conditions:2', suggested: false, props: { clinical_status: 'active', source: 'chat' } }]), 'told', 'one confirmed record → not only possible');

// ---------------- connections
eq(relKey('prescribed by', 'out'), 'out_prescribed_by', 'relKey out');
eq(relKey('mentioned with', 'in'), 'in_mentioned_with', 'relKey in');
const januvia = node('t:jan', 'medicine', 'Januvia');
const ruiz = node('t:ruiz', 'doctor', 'Dr. Ruiz');
const kim = node('t:kim', 'doctor', 'Dr. Kim');
const diab = node('t:dm', 'condition', 'Diabetes');
const cvs = node('t:cvs', 'pharmacy', 'CVS');
const rec1 = node('r:medications:1', 'medicine', 'Januvia 100 mg', { first_on: '2024-03-02' });
const mentions = Array.from({ length: 9 }, (_, i) => step('t:jan', edge('t:jan', 'mentioned with', `t:m${i}`, { weight: i }), node(`t:m${i}`, 'topic', `Topic ${i}`)));
const steps: Step[] = [
  step('t:jan', edge('t:jan', 'for', 't:dm'), diab),
  step('t:jan', edge('t:jan', 'prescribed by', 't:kim', { valid_from: '2021-01', valid_until: '2023-05' }), kim),
  step('t:jan', edge('t:jan', 'prescribed by', 't:ruiz', { valid_from: '2023-06' }), ruiz),
  step('t:jan', edge('t:jan', 'filled at', 't:cvs'), cvs),
  step('t:jan', edge('r:medications:1', 'is', 't:jan', { valid_from: '2024-03-02' }), rec1),
  ...mentions,
];
const groups = groupConnections('t:jan', steps);
eq(
  groups.map((g) => g.key),
  ['out_prescribed_by', 'out_filled_at', 'out_for', 'both_mentioned_with'],
  'groups in page order, co-mentions last, records left out',
);
eq(
  groups[0].rows.map((r) => r.node.name),
  ['Dr. Ruiz', 'Dr. Kim'],
  'current prescriber before the past one',
);
eq(groups[3].rows.length, 6, 'co-mentions capped at 6');
eq(groups[3].rows[0].node.name, 'Topic 8', 'co-mentions strongest first');
const fromDoctor = groupConnections('t:ruiz', [step('t:ruiz', edge('t:jan', 'prescribed by', 't:ruiz'), januvia)]);
eq(fromDoctor.map((g) => g.key), ['in_prescribed_by'], "on the doctor's page the link points in");
const docPage = groupConnections('r:documents:9', [step('r:documents:9', edge('r:documents:9', 'mentions', 't:jan', { weight: 3 }), januvia)]);
eq(docPage.map((g) => g.key), ['out_mentions'], "a document's page lists the things it names");

// ---------------- right now and timeline
const lab = node('t:a1c', 'lab_test', 'A1c');
const r1 = node('r:lab_results:1', 'lab_result', 'A1c', { first_on: '2023-03-04', props: { value: 6.1, unit: '%' } });
const r2 = node('r:lab_results:2', 'lab_result', 'A1c', { first_on: '2024-06-02', props: { value: 7.2, unit: '%', ref_low: 4, ref_high: 5.6 } });
const pts: SeriesPoint[] = [
  { day: '2023-03-04', value: 6.1, unit: '%', record: 'r:lab_results:1', outOfRange: true },
  { day: '2024-06-02', value: 7.2, unit: '%', record: 'r:lab_results:2', outOfRange: true },
];
const s = seriesFromPoints('t:a1c', 'value', pts);
const now = rightNow(lab, [r1, r2], s, '2024-07-01');
eq(now.last?.text, '7.2', 'last value from the series');
eq(now.last?.day, '2024-06-02', 'last value day');
const rx = node('r:prescriptions:1', 'prescription', 'Januvia', { props: { next_fill_on: '2024-08-01' } });
const rxOld = node('r:prescriptions:2', 'prescription', 'Januvia', { props: { next_fill_on: '2024-05-01' } });
eq(rightNow(januvia, [rx, rxOld], null, '2024-07-01').nextDue, '2024-08-01', 'next due: the first day today or later');
eq(rightNow(januvia, [rec1], null, '2024-07-01').last, null, 'no value for a medicine');
eq(rightNow(lab, [r1, r2], null, '2024-07-01').last?.text, '7.2', 'last value from records when there is no series');
const tl = timelineOf('t:jan', steps);
eq(
  tl.map((e) => `${e.day} ${e.kind} ${e.label}`),
  ['2024-03-02 record Januvia 100 mg', '2023-06 start Dr. Ruiz', '2023-05 stop Dr. Kim', '2021-01 start Dr. Kim'],
  'timeline newest first: records and links that started or stopped',
);

// ---------------- series
const mixed = seriesFromPoints('t:w', 'value', [
  { day: '2022-01-01', value: 200, unit: 'lb', record: 'r:vitals:1', outOfRange: null },
  { day: '2023-01-01', value: 190, unit: 'lb', record: 'r:vitals:2', outOfRange: null },
  { day: '2023-06-01', value: 85, unit: 'kg', record: 'r:vitals:3', outOfRange: null },
  { day: '2024-01-01', value: 180, unit: 'lb', record: 'r:vitals:4', outOfRange: null },
]);
eq(mixed.unit, 'lb', 'main unit is the newest point’s');
eq(mixed.n, 3, 'units are never mixed');
eq(mixed.others.length, 1, 'the other unit is its own series');
eq(mixed.change, -20, 'change = last − first');
ok(mixed.perYear != null && mixed.perYear < -9 && mixed.perYear > -11, `least-squares slope about −10 a year (got ${mixed.perYear})`);
eq(s.outOfRange, 2, 'out-of-range count');
eq(s.min?.value, 6.1, 'min');
eq(s.max?.value, 7.2, 'max');
const many = Array.from({ length: 100 }, (_, i) => i);
const ds = downsample(many, 24);
eq([ds.length, ds[0], ds[23]], [24, 0, 99], 'downsample keeps 24 with both ends');
eq(trendOfSeries(s)?.dir, 'up', 'A1c went up');
eq(trendOfSeries(seriesFromPoints('x', 'value', [pts[0], { ...pts[1], value: 6.2 }]))?.dir, 'steady', 'within 5% is steady');
eq(trendOfSeries(seriesFromPoints('x', 'value', [pts[0]])), null, 'one point: no trend');
eq(seriesFromPoints('x', 'value', []).n, 0, 'empty series');
eq(rangeOf({ ref_low: 4, ref_high: 5.6 }), [4, 5.6], 'range from ref_low/ref_high');
eq(rangeOf({ range: '4.0-5.6' }), [4, 5.6], 'range from text');
eq(rangeOf({ range: '<5.7' }), [0, 5.7], 'range "<5.7"');
eq(rangeOf({ high: 100 }), [0, 100], 'only a high');
eq(rangeOf({ range: '>40' }), null, 'one-sided low: no band');
eq(rangeOf(null), null, 'no props');
eq([valueFrom('128/82', 'systolic'), valueFrom('128/82', 'diastolic'), valueFrom('128/82', 'value')], [128, 82, null], 'blood pressure parts');
eq([valueFrom('7.2', 'value'), valueFrom('<5', 'value'), valueFrom(6.5, 'value'), valueFrom('high', 'value')], [7.2, 5, 6.5, null], 'plain numbers');

// ---------------- series in answers
eq(seriesTopicsIn('How is my A1c doing?').map((t) => t.key), ['a1c'], 'A1c');
eq(seriesTopicsIn('Is my LDL cholesterol better?').map((t) => t.key), ['ldl'], 'LDL cholesterol → LDL only');
eq(seriesTopicsIn('¿Cómo va mi presión arterial?').map((t) => [t.key, t.field]), [['bp', 'systolic']], 'Spanish blood pressure, top number');
eq(seriesTopicsIn('Has my weight and my cholesterol changed?').map((t) => t.key), ['weight', 'chol'], 'two, in the order named');
eq(seriesTopicsIn('Where can I get a flu shot?'), [], 'no series');

// ---------------- "How we know this"
const J = { id: 't:jan', name: 'Januvia', kind: 'medicine' };
const R = { id: 't:ruiz', name: 'Dr. Ruiz', kind: 'doctor' };
const D = { id: 't:dm', name: 'Diabetes', kind: 'condition' };
const C = { id: 't:cvs', name: 'CVS', kind: 'pharmacy' };
const links: PathLink[] = [
  { a: J, rel: 'prescribed by', b: R, day: '2024-03', source: { label: 'Visit · Mar 2024', route: '/you/visits' } },
  { a: J, rel: 'for', b: D },
];
const chains = pathsFromLinks(links);
eq(chains.length, 1, 'a star of two links is one chain');
eq(
  chains[0].map((x) => (x.type === 'thing' ? x.name : `${x.dir}:${x.rel}`)),
  ['Diabetes', 'back:for', 'Januvia', 'fwd:prescribed by', 'Dr. Ruiz'],
  'the chain runs through the middle thing',
);
eq(
  chainSentences(chains[0], (r) => r),
  ['Januvia for Diabetes.', 'Januvia prescribed by Dr. Ruiz (Visit · Mar 2024).'],
  'spoken in the true direction, with the source',
);
const chainLong = pathsFromLinks([...links, { a: J, rel: 'filled at', b: C }, { a: J, rel: 'prescribed by', b: R }]);
const used = chainLong.flat().filter((x) => x.type === 'link').length;
eq(used, 3, 'every link once (a repeated link is dropped)');
ok(chainLong.length === 2, `a star of three: two chains (got ${chainLong.length})`);
const line = pathsFromLinks([
  { a: { id: 'a', name: 'A', kind: 'x' }, rel: 'r', b: { id: 'b', name: 'B', kind: 'x' } },
  { a: { id: 'b', name: 'B', kind: 'x' }, rel: 'r', b: { id: 'c', name: 'C', kind: 'x' } },
]);
eq(
  line[0].map((x) => (x.type === 'thing' ? x.name : x.dir)),
  ['A', 'fwd', 'B', 'fwd', 'C'],
  'a forward line reads forward',
);
eq(pathsFromLinks([]), [], 'no links: nothing');
eq(pathsFromLinks([{ a: J, rel: 'same as', b: J }]), [], 'a self link is dropped');
const big = pathsFromLinks(Array.from({ length: 10 }, (_, i) => ({ a: { id: `n${i}`, name: `N${i}`, kind: 'x' }, rel: 'r', b: { id: `n${i + 1}`, name: `N${i + 1}`, kind: 'x' } })));
ok(big.every((ch) => ch.filter((x) => x.type === 'thing').length <= 5), 'chains are at most 5 things long');
ok(big.length <= 3, 'at most 3 chains');

// ---------------- search grouped by thing
const hits = [{ ref: 'medications:1' }, { ref: 'documents:9' }, { ref: 'lab_results:4' }, { ref: 'medications:2' }, { ref: 'facts:1' }];
const thingOf = new Map([
  ['medications:1', J],
  ['medications:2', J],
  ['documents:9', J],
  ['lab_results:4', { id: 't:a1c', name: 'A1c', kind: 'lab_test' }],
]);
const g = groupHitsByThing(hits, thingOf);
eq(
  g.map((x) => [x.thing?.name ?? null, x.hits.map((h) => h.ref)]),
  [
    ['Januvia', ['medications:1', 'documents:9', 'medications:2']],
    ['A1c', ['lab_results:4']],
    [null, ['facts:1']],
  ],
  'groups in order of their best hit; the rest last',
);

// ---------------- routes
eq(recordRoute({ id: 'r:documents:9', key: 'documents:9', props: {} }, 'p:1'), '/document/9?passage=p%3A1', 'a document opens at the passage');
eq(recordRoute({ id: 'r:lab_results:4', key: 'lab_results:4', props: { report_id: 'rep1' } }), '/tools/lab-report?id=rep1', 'a lab result opens its report');
eq(recordRoute({ id: 'r:lab_results:5', key: 'lab_results:5', props: {} }), '/you/labs', 'a lab result without a report opens Labs');
eq(recordRoute({ id: 'r:medications:1', key: 'medications:1', props: {} }), '/you/meds', 'a medicine opens Medicines');
eq(recordRoute({ id: 'r:weird:1', key: 'weird:1', props: {} }), undefined, 'unknown table: nowhere');

console.log(`graph-ui selftest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
