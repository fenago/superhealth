// The health map (src/lib/graph/map.ts), on the graph test set's made-up family.
// Run: bun scripts/graph-map-selftest.ts
import { approvedPoints, buildEdges } from '../src/lib/graph/links';
import { buildMap, GROUPS, linkedTo, PER_GROUP } from '../src/lib/graph/map';
import { buildPoints } from '../src/lib/graph/points';
import { FIXTURE, TODAY } from './graph-testset/fixture';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? pass++ : (fail++, console.log('FAIL', m)));

// "What they pay now" for metformin ($18.99 against $4.20 at Cost Plus): the map should flag it.
const snap = { ...FIXTURE, med_prices: [...FIXTURE.med_prices, { id: 'prNow', person_id: 'rosa', medication_id: 'm1', seller: 'What they pay now', kind: 'other', source: 'person', price_cents: 1899, checked_at: '2026-12-10' }] };
const points = buildPoints(snap);
const approved = approvedPoints();
const edges = buildEdges(snap, [...points, ...approved]);
const all = [...points, ...approved];

const m = buildMap({ person: 'rosa', points: all, edges, today: TODAY });
const node = (ref: string) => m.nodes.find((n) => n.ref === ref);

// Shape.
ok(m.nodes[0].kind === 'person' && m.nodes[0].x === 0.5 && m.nodes[0].y === 0.5, 'the person is in the middle');
ok(m.nodes.every((n) => n.x >= 0 && n.x <= 1 && n.y >= 0 && n.y <= 1), 'every dot is on the map');
ok(m.groups.every((g) => GROUPS.includes(g.group)) && m.groups.length >= 5, `groups drawn (${m.groups.map((g) => g.group).join(', ')})`);
ok(m.groups.every((g) => g.count - g.more <= PER_GROUP), 'at most PER_GROUP dots a group, the rest counted');

// Only their own things; private ones hidden unless chosen.
ok(m.nodes.every((n) => n.kind === 'person' || points.find((p) => p.ref === n.ref)?.person === 'rosa'), 'only Rosa’s things');
ok(!node('lab_results:l6') && m.hiddenPrivate >= 1, 'HIV result hidden by default, and counted');
ok(!!buildMap({ person: 'rosa', points: all, edges, today: TODAY, showPrivate: true }).nodes.find((n) => n.ref === 'lab_results:l6'), 'shown when they choose');
ok(!node('medications:m8') && !node('series:vital.oxygen-level@leo'), 'nothing of Leo’s on Rosa’s map');
const leo = buildMap({ person: 'leo', points: all, edges, today: TODAY });
ok(leo.nodes.some((n) => n.ref === 'medications:m8') && leo.nodes.some((n) => n.ref === 'series:vital.oxygen-level@leo') && !leo.nodes.some((n) => n.ref === 'medications:m1'), 'Leo’s map is Leo’s');

// Folding: newest result per test, prescriptions into their medicine.
ok(!!node('lab_results:l1') && !node('lab_results:l2'), 'only the newest A1c is drawn');
ok(!node('prescriptions:rx1') && !!node('medications:m1'), 'the prescription folds into metformin');

// Badges, from the records.
const met = node('medications:m1');
ok(met?.badge === 'due' && /2026-12-20 \(in 7 days\)/.test(met.why ?? ''), `metformin: refill due in 7 days (${met?.badge}: ${met?.why})`);
const a1c = node('lab_results:l1');
ok(a1c?.badge === 'check' && /above the range on their report \(4\.8-5\.6\)/.test(a1c.why ?? ''), `A1c outside the report range (${a1c?.why})`);
ok(node('lab_results:l5')?.badge === undefined, 'eGFR inside its range: no badge');
ok(node('care_orders:o1')?.badge === undefined, 'eye exam due Jan 31: not yet due');
ok(node('bills:b1')?.badge === undefined, 'hospital bill due Jan 1: not within 14 days on Dec 13');
const soon = buildMap({ person: 'rosa', points: all, edges, today: '2026-12-25' });
ok(soon.nodes.find((n) => n.ref === 'bills:b1')?.badge === 'due', 'the bill is due a week before');
const late = buildMap({ person: 'rosa', points: all, edges, today: '2027-02-01' });
ok(late.nodes.find((n) => n.ref === 'care_orders:o1')?.badge === 'overdue' && /1 day ago/.test(late.nodes.find((n) => n.ref === 'care_orders:o1')?.why ?? ''), 'the eye exam is overdue after Jan 31');
ok(late.attention[0]?.badge === 'overdue', 'overdue comes first in what needs attention');
const costly = buildMap({ person: 'rosa', points: all, edges, today: '2026-11-01' }).nodes.find((n) => n.ref === 'medications:m1');
ok(costly?.badge === 'costly' && /\$14\.79 less a fill at Cost Plus Drugs/.test(costly.why ?? ''), `metformin costs too much (${costly?.badge}: ${costly?.why})`);
const noPay = buildMap({ person: 'rosa', points: [...buildPoints(FIXTURE), ...approved], edges: buildEdges(FIXTURE, [...buildPoints(FIXTURE), ...approved]), today: '2026-11-01' });
ok(noPay.nodes.find((n) => n.ref === 'medications:m1')?.badge !== 'costly', 'no "costs too much" without what they pay now');

// Links between drawn things; metformin is for diabetes.
ok(m.links.some((l) => [l.a, l.b].includes('medications:m1') && [l.a, l.b].includes('conditions:c1')), 'metformin — type 2 diabetes');
ok(m.links.every((l) => node(l.a) && node(l.b) && l.a !== l.b), 'links only between drawn dots');

// Tap panel: everything linked, never another person's, private hidden.
const near = linkedTo('medications:m1', all, edges, 'rosa');
ok(near.some((x) => x.point.ref === 'prescriptions:rx1') && near.some((x) => x.point.ref === 'conditions:c1'), 'tap metformin: its prescription and condition');
ok(near.every((x) => !x.point.person || x.point.person === 'rosa'), 'tap panel: only Rosa’s things and general pages');
ok(linkedTo('lab_reports:r1', all, edges, 'rosa').every((x) => x.point.ref !== 'lab_results:l6'), 'tap the report: HIV result stays hidden');

// Dots carry a few words; the full label stays for the panel and screen readers.
const short = (ref: string) => node(ref)?.short;
ok(short('medications:m1') === 'Metformin' && short('medications:m4') === 'Biotin' && short('lab_results:l5') === 'eGFR 88', `short names (${short('medications:m1')}, ${short('medications:m4')}, ${short('lab_results:l5')})`);
ok(m.nodes.every((n) => n.short.length <= 22 && n.short.length > 0), 'every short name fits');
ok(met?.detail?.date === '2026-12-20' && met.detail.days === 7, 'badge detail for the screen’s words');

// A new person with nothing yet: just them, and it fills in as they answer.
const empty = buildMap({ person: 'nobody', points: all, edges, today: TODAY });
ok(empty.nodes.length === 1 && empty.groups.length === 0, 'a new person: only them');

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
