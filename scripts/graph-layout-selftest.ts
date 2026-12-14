// The map's other drawings (src/lib/graph/map-layout.ts): web (force) and layered (columns).
// Run: bun scripts/graph-layout-selftest.ts
import { approvedPoints, buildEdges } from '../src/lib/graph/links';
import { buildMap } from '../src/lib/graph/map';
import { layeredLayout, web3dLayout, webLayout } from '../src/lib/graph/map-layout';
import { buildPoints } from '../src/lib/graph/points';
import { placeLabels } from '../src/lib/graph/label-place';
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

// Names: never on top of each other; the most important always shown; crowded ones left off.
const crowd = Array.from({ length: 12 }, (_, i) => ({ ref: `c${i}`, x: 100 + (i % 3) * 6, y: 100 + Math.floor(i / 3) * 6, r: 8, text: `Record number ${i}`, prio: i === 5 ? 0 : 3 }));
const pl = placeLabels(crowd, { w: 360, h: 380 }, crowd);
const boxes = [...pl.values()];
ok(boxes.every((a, i) => boxes.every((b, j) => i === j || a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h)), `names: none overlap (${pl.size} of 12 shown)`);
ok(pl.has('c5') && pl.size < 12, 'names: the tapped one always shows; the crowd is thinned');
ok(boxes.every((b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= 360 && b.y + b.h <= 380), 'names: inside the map');
const spaced = placeLabels([{ ref: 'a', x: 50, y: 50, r: 8, text: 'Metformin', prio: 3 }, { ref: 'b', x: 250, y: 250, r: 8, text: 'Lisinopril', prio: 3 }], { w: 360, h: 380 });
ok(spaced.get('a')!.y > 50 && spaced.size === 2, 'names: below the dot when there is room');
// A tight column (the layered view): names the answer used go beside the column, not over its dots.
const col = Array.from({ length: 6 }, (_, i) => ({ ref: `k${i}`, x: 40, y: 40 + i * 34, r: 13, text: `Record ${i}`, prio: 1 }));
const colOut = placeLabels(col, { w: 360, h: 380 }, col.map((d) => ({ ...d, r: 8 })));
const coversDot = (b: { x: number; y: number; w: number; h: number }, me: string) => col.some((d) => d.ref !== me && b.x < d.x + 8 && d.x - 8 < b.x + b.w && b.y < d.y + 8 && d.y - 8 < b.y + b.h);
ok(colOut.size === 6 && [...colOut].every(([r, b]) => !coversDot(b, r)), 'names: in a tight column they go beside it, not over other dots');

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
