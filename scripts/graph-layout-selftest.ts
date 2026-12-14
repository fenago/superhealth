// The map's other drawings (src/lib/graph/map-layout.ts): web (force) and layered (columns).
// Run: bun scripts/graph-layout-selftest.ts
import { approvedPoints, buildEdges } from '../src/lib/graph/links';
import { buildMap } from '../src/lib/graph/map';
import { layeredLayout, web3dLayout, webLayout } from '../src/lib/graph/map-layout';
import { buildPoints } from '../src/lib/graph/points';
import { FIXTURE, TODAY } from './graph-testset/fixture';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? pass++ : (fail++, console.log('FAIL', m)));
const inBox = (p: Map<string, { x: number; y: number }>) => [...p.values()].every((v) => v.x >= 0 && v.x <= 1 && v.y >= 0 && v.y <= 1 && Number.isFinite(v.x + v.y));
const d = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

// Two islands of five linked dots each, plus two loners.
const A = ['a1', 'a2', 'a3', 'a4', 'a5'];
const B = ['b1', 'b2', 'b3', 'b4', 'b5'];
const links = [...A.slice(1).map((r, i) => ({ a: r, b: A[i] })), { a: 'a5', b: 'a1' }, ...B.slice(1).map((r, i) => ({ a: r, b: B[i] })), { a: 'b5', b: 'b1' }];
const refs = ['me', ...A, ...B, 'z1', 'z2'];
const w = webLayout(refs, links, { pinned: 'me', aspect: 1.05 });
ok(w.size === refs.length && inBox(w), 'web: every dot placed on the map');
const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;
const within = mean([...A.flatMap((p) => A.filter((q) => q > p).map((q) => d(w.get(p)!, w.get(q)!))), ...B.flatMap((p) => B.filter((q) => q > p).map((q) => d(w.get(p)!, w.get(q)!)))]);
const across = mean(A.flatMap((p) => B.map((q) => d(w.get(p)!, w.get(q)!))));
ok(within < across * 0.6, `web: linked dots cluster (within ${within.toFixed(2)} vs across ${across.toFixed(2)})`);
const w2 = webLayout([...refs].reverse(), [...links].reverse(), { pinned: 'me', aspect: 1.05 });
ok([...w].every(([k, v]) => Math.abs(v.x - w2.get(k)!.x) < 1e-9 && Math.abs(v.y - w2.get(k)!.y) < 1e-9), 'web: same graph, same picture (input order does not matter)');
const minGap = Math.min(...refs.flatMap((p) => refs.filter((q) => q > p).map((q) => d(w.get(p)!, w.get(q)!))));
ok(minGap > 0.03, `web: no two dots on top of each other (closest ${minGap.toFixed(3)})`);

// Layered: b before a for a → b.
const l = layeredLayout(refs.filter((r) => r !== 'me'), links);
ok(inBox(l.pos), 'layered: every dot on the map');
ok(l.layer.get('a1') === 0 && l.layer.get('a2') === 1 && l.layer.get('a4') === 3 && l.layer.get('z1') === 0, 'layered: a record sits one column after what it builds on');
ok((l.layer.get('a5') ?? 0) >= 4, 'layered: longest chain wins');
const loop = layeredLayout(['p', 'q'], [{ a: 'p', b: 'q' }, { a: 'q', b: 'p' }]);
ok(inBox(loop.pos) && loop.pos.size === 2, 'layered: a loop does not hang');
const tall = layeredLayout(Array.from({ length: 30 }, (_, i) => `t${i}`), [], { maxRows: 9 });
ok(new Set([...tall.pos.values()].map((p) => p.x)).size === 4 && inBox(tall.pos), 'layered: a tall column wraps');

// The real map from the made-up family.
const snap = FIXTURE;
const points = buildPoints(snap);
const edges = buildEdges(snap, [...points, ...approvedPoints()]);
const m = buildMap({ person: 'rosa', points: [...points, ...approvedPoints()], edges, today: TODAY });
const mw = webLayout(m.nodes.map((n) => n.ref), m.links, { pinned: m.nodes[0].ref, aspect: 1.05 });
ok(mw.size === m.nodes.length && inBox(mw), `web: Rosa's ${m.nodes.length} dots placed`);
const mv = [...mw.values()];
const rosaGap = Math.min(...mv.flatMap((p, i) => mv.slice(i + 1).map((q) => d(p, q))));
ok(rosaGap > 0.055, `web: Rosa's dots a finger apart (closest ${rosaGap.toFixed(3)})`);
const ml = layeredLayout(m.nodes.slice(1).map((n) => n.ref), m.links);
ok(ml.pos.size === m.nodes.length - 1 && inBox(ml.pos), `layered: Rosa's map in ${Math.max(...ml.layer.values()) + 1} columns`);

// The 3D web: in a ball of radius 1, islands apart, same shape every time, the person in the middle.
const g = web3dLayout(refs, links, { pinned: 'me' });
const d3 = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
ok(g.size === refs.length && [...g.values()].every((p) => Number.isFinite(p.x + p.y + p.z) && Math.hypot(p.x, p.y, p.z) <= 1.1 + 1e-9), '3d: every dot in the ball');
ok(Object.values(g.get('me')!).every((v) => v === 0), '3d: the person in the middle');
const in3 = mean([...A.flatMap((p) => A.filter((q) => q > p).map((q) => d3(g.get(p)!, g.get(q)!))), ...B.flatMap((p) => B.filter((q) => q > p).map((q) => d3(g.get(p)!, g.get(q)!)))]);
const out3 = mean(A.flatMap((p) => B.map((q) => d3(g.get(p)!, g.get(q)!))));
ok(in3 < out3 * 0.7, `3d: linked dots cluster (within ${in3.toFixed(2)} vs across ${out3.toFixed(2)})`);
const g2 = web3dLayout([...refs].reverse(), [...links].reverse(), { pinned: 'me' });
ok([...g].every(([k, v]) => d3(v, g2.get(k)!) < 1e-9), '3d: same graph, same shape');

// Speed: a few hundred dots.
const big = Array.from({ length: 300 }, (_, i) => `n${String(i).padStart(3, '0')}`);
const bigLinks = big.slice(1).map((r, i) => ({ a: r, b: big[Math.floor((i * 7) % (i + 1))] }));
let t0 = performance.now();
const bw = webLayout(big, bigLinks);
const ms = performance.now() - t0;
ok(inBox(bw) && ms < 1500, `web: 300 dots in ${ms.toFixed(0)} ms`);
t0 = performance.now();
layeredLayout(big, bigLinks);
ok(performance.now() - t0 < 500, 'layered: 300 dots fast');
t0 = performance.now();
web3dLayout(big, bigLinks);
const ms3 = performance.now() - t0;
ok(ms3 < 2000, `3d: 300 dots in ${ms3.toFixed(0)} ms`);
console.log(`web 300 dots: ${ms.toFixed(0)} ms; 3d: ${ms3.toFixed(0)} ms`);

console.log(`graph-layout-selftest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
