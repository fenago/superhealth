/**
 * Self-test for the layered map (src/lib/graph-tools/layers.ts): rings 1, 2, 3 and all out from one thing or
 * from "you", only real lines (plus "in your record" from you), lines between outer things, suggested links
 * off unless asked for, private things hidden, caps with counts, and speed on a big graph.
 * Run: bun scripts/graph-layers-selftest.ts
 */
import { groupOf, indexGraph } from '@/lib/graph-tools/focus';
import { hiddenCount, layersFrom, linesOf, madeByKey, ringLayout, shownCount, YOU } from '@/lib/graph-tools/layers';
import type { ToolEdge, ToolNode } from '@/lib/graph-tools/types';

declare const process: { exit(code: number): never };

let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => (c ? pass++ : fails.push(m));

const node = (id: string, kind: string, name: string, o: Partial<ToolNode> = {}): ToolNode => ({ id, key: id, layer: 'thing', kind, group: groupOf(kind), name, date: null, ended: null, sensitive: false, suggested: false, person: 'p1', ...o });
const edge = (a: string, rel: string, b: string, o: Partial<ToolEdge> = {}): ToolEdge => ({ id: `${a}|${rel}|${b}`, a, rel, b, from: null, until: null, suggested: false, madeBy: 'record', ...o });

const nodes = [
  node('me', 'person', 'Rosa', { key: 'person:p1' }),
  node('m:met', 'medicine', 'Metformin'),
  node('c:dm', 'condition', 'Type 2 diabetes'),
  node('d:patel', 'doctor', 'Dr. Patel'),
  node('l:a1c', 'lab_result', 'A1c 6.8'),
  node('lab:quest', 'lab', 'Quest'),
  node('r:met', 'medicine', 'Metformin 500 mg', { layer: 'record' }),
  node('doc:1', 'document', 'Visit note', { layer: 'source' }),
  node('x:hiv', 'lab_result', 'HIV screen', { sensitive: true }),
  node('ap:dm', 'approved_topic', 'Diabetes (health page)', { layer: 'approved', person: null }),
  node('m:ai', 'medicine', 'Aspirin'),
];
const edges = [
  edge('m:met', 'for', 'c:dm'),
  edge('m:met', 'prescribed by', 'd:patel', { madeBy: 'reader' }),
  edge('l:a1c', 'checks', 'c:dm'),
  edge('l:a1c', 'ordered by', 'd:patel'),
  edge('l:a1c', 'tested at', 'lab:quest'),
  edge('r:met', 'is', 'm:met'),
  edge('r:met', 'from', 'doc:1'),
  edge('x:hiv', 'ordered by', 'd:patel'),
  edge('c:dm', 'about', 'ap:dm', { madeBy: 'approved' }),
  edge('m:ai', 'for', 'c:dm', { suggested: true, madeBy: 'ai' }),
];
const ix = indexGraph({ nodes, edges });
const ids = (l: NonNullable<ReturnType<typeof layersFrom>>, r: number) => l.rings.find((x) => x.ring === r)?.nodes.map((x) => x.node.id) ?? [];

// --- One step from a thing: only its direct links.
const one = layersFrom(ix, 'm:met', 'p1', 'You', { depth: 1 })!;
ok(one.rings.length === 1, 'depth 1 has one ring');
ok(ids(one, 1).sort().join() === ['c:dm', 'd:patel', 'r:met'].sort().join(), `depth 1 from Metformin: ${ids(one, 1)}`);
ok(one.further > 0, 'depth 1 says there is more further out');

// --- Two steps: the things those link to, and the lines between outer things.
const two = layersFrom(ix, 'm:met', 'p1', 'You', { depth: 2 })!;
ok(ids(two, 2).includes('l:a1c') && ids(two, 2).includes('doc:1') && ids(two, 2).includes('ap:dm'), `depth 2 reaches A1c, the note and the health page: ${ids(two, 2)}`);
ok(!ids(two, 2).includes('lab:quest'), 'Quest is three steps out');
// A1c links to both Diabetes and Dr. Patel (both ring 1): both lines drawn, not only one spoke.
ok(linesOf(two, 'l:a1c').length === 2, 'an outer thing keeps all its lines to shown things');
ok(two.lines.every((l) => !l.own && edges.some((e) => e.id === l.id)), 'every line from a thing is a real edge');
const three = layersFrom(ix, 'm:met', 'p1', 'You', { depth: 3 })!;
ok(ids(three, 3).includes('lab:quest'), 'depth 3 reaches Quest');
const all = layersFrom(ix, 'm:met', 'p1', 'You', { depth: 'all' })!;
ok(all.further === 0 && shownCount(all) === shownCount(three), 'all stops when nothing is left');

// --- Private and suggested.
ok(!two.rings.some((r) => r.nodes.some((x) => x.node.id === 'x:hiv')), 'private things hidden');
ok(layersFrom(ix, 'm:met', 'p1', 'You', { depth: 2, showPrivate: true })!.rings.some((r) => r.nodes.some((x) => x.node.id === 'x:hiv')), 'private things shown when chosen');
ok(!two.lines.some((l) => l.suggested) && two.suggestedOff === 1, `suggested links off by default and counted (${two.suggestedOff})`);
const withSug = layersFrom(ix, 'm:met', 'p1', 'You', { depth: 2, suggested: true })!;
const sug = withSug.lines.find((l) => l.suggested);
ok(sug && sug.a === 'm:ai' && madeByKey(sug) === 'layersSuggestedWhy', 'a suggested link, when shown, is marked and says so');

// --- From you: own lines to your things, then real edges.
const me = layersFrom(ix, YOU, 'p1', 'You', { depth: 2 })!;
ok(me.center.id === 'me', 'you resolves to the person node');
ok(ids(me, 1).includes('m:met') && !ids(me, 1).includes('r:met') && !ids(me, 1).includes('ap:dm'), `ring one from you is your things, not records or shared pages: ${ids(me, 1)}`);
ok(me.lines.filter((l) => l.own).every((l) => l.a === 'me' && l.rel === 'in your record' && madeByKey(l) === 'layersOwn'), 'own lines only from you, and say why');
ok(ids(me, 2).includes('r:met') && ids(me, 2).includes('ap:dm'), 'records and health pages come in at step two');
ok(me.lines.some((l) => l.id === 'm:met|for|c:dm'), 'lines between your things are drawn from you too');
const stand = layersFrom(indexGraph({ nodes: nodes.filter((n) => n.kind !== 'person'), edges }), YOU, 'p1', 'You', { depth: 1 })!;
ok(stand.center.id === YOU && ids(stand, 1).length > 0, 'no person node: a stand-in you still walks out');
ok(!layersFrom(ix, 'm:met', 'p1', 'You', { depth: 3 })!.rings.some((r) => r.nodes.some((x) => x.node.kind === 'person')), 'the walk never goes through the person');

// --- Filters.
const meds = layersFrom(ix, 'c:dm', 'p1', 'You', { depth: 1, groups: ['medicines'] })!;
ok(ids(meds, 1).join() === 'm:met', 'kind filter');

// --- Layout: ring r at radius r / rings.
const pos = ringLayout(two);
ok(pos.get('m:met')!.x === 0 && Math.abs(Math.hypot(pos.get('c:dm')!.x, pos.get('c:dm')!.y) - 0.5) < 1e-9 && Math.abs(Math.hypot(pos.get('l:a1c')!.x, pos.get('l:a1c')!.y) - 1) < 1e-9, 'ring radii');

// --- Big graph: caps and speed.
const bigN: ToolNode[] = [node('me', 'person', 'Rosa', { key: 'person:p1' })];
const bigE: ToolEdge[] = [];
for (let i = 0; i < 6000; i++) bigN.push(node(`n${i}`, ['medicine', 'condition', 'doctor', 'lab_result'][i % 4], `Thing ${i}`));
for (let i = 0; i < 18000; i++) {
  const a = Math.floor(Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 6000);
  const b = Math.floor(Math.abs(Math.sin(i * 78.233) * 12345.678) % 6000);
  if (a !== b) bigE.push(edge(`n${a}`, 'for', `n${b}`, { id: `e${i}` }));
}
const bix = indexGraph({ nodes: bigN, edges: bigE });
const t0 = Date.now();
const big = layersFrom(bix, YOU, 'p1', 'You', { depth: 'all' })!;
const ms = Date.now() - t0;
ok(big.rings.every((r) => r.nodes.length <= 24), 'each ring is capped');
ok(hiddenCount(big) > 0 && big.lines.length <= 240, `the rest is counted (${hiddenCount(big)} hidden, ${big.hiddenLines} lines hidden)`);
ok(ms < 400, `big graph in ${ms} ms`);
const t1 = Date.now();
ringLayout(big);
ok(Date.now() - t1 < 50, 'layout is quick');

if (fails.length) {
  console.log(`graph-layers-selftest: ${pass} passed, ${fails.length} failed`);
  for (const f of fails) console.log(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`graph-layers-selftest: all ${pass} checks passed`);
