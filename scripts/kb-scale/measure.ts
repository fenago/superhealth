/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Measures the knowledge base at scale (graph-core.md §14, "At scale"). Synthetic data only
 * (scripts/kb-scale/generate.ts). Run: bun scripts/kb-scale/measure.ts [1x 10x 30x export paste] [--dim=768]
 * Prints, per case: full build and save, an incremental add of 10 documents (cache in memory, and after the
 * app was closed: cache read back from the database), search median / p95 (words; with fake meaning-numbers),
 * database size and memory. Mac numbers (bun); a phone (Hermes, SQLCipher) is several times slower.
 */
import { syncKb, snapshotSig, type KbEmbedder } from '@/lib/kb/write';
import { searchKb } from '@/lib/kb/search';
import type { Snapshot } from '@/lib/graph/points';
import { KB, KB_TODAY } from '../kb-testset/generate';
import { KB_QUESTIONS } from '../kb-testset/questions';
import { bunSql } from '../kb/bun-sql';
import { addDocs, exportDoc, pasteDoc, scaleKb, withDoc } from './generate';
const { mkdirSync, rmSync } = require('fs') as { mkdirSync(p: string, o: object): void; rmSync(p: string, o: object): void };
const { tmpdir } = require('os') as { tmpdir(): string };

declare const process: { argv: string[]; memoryUsage(): { rss: number; heapUsed: number } };
declare const Bun: { gc(sync: boolean): void };
const heap = () => (Bun.gc(true), process.memoryUsage().heapUsed);
const args = process.argv.slice(2);
const dim = Number(args.find((a) => a.startsWith('--dim='))?.slice(6) ?? 768);
const cases = args.filter((a) => !a.startsWith('--'));
const CASES: Record<string, () => Snapshot> = { '1x': () => KB, '10x': () => scaleKb(10), '30x': () => scaleKb(30), export: () => withDoc(KB, exportDoc(1000)), paste: () => withDoc(KB, pasteDoc(5 << 20)) };
const dir = `${tmpdir()}/kb-scale-measure`;
mkdirSync(dir, { recursive: true });

const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];
const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;
function rng(seed: number) {
  let a = seed >>> 0;
  return () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
}
const unit = (seed: number, d: number) => {
  const r = rng(seed);
  const v = new Float32Array(d);
  let n = 0;
  for (let i = 0; i < d; i++) n += (v[i] = r()) ** 2;
  for (let i = 0; i < d; i++) v[i] /= Math.sqrt(n);
  return v;
};
const fakeEmbedder = (d: number): KbEmbedder => ({ model: `fake@${d}`, dim: d, embedDocs: async (t) => t.map((x, i) => unit(x.length * 31 + i, d)), embedQuery: async (q) => unit(q.length * 7 + q.charCodeAt(0), d) });

async function search(sql: ReturnType<typeof bunSql>, embedder: KbEmbedder | null) {
  const qs = KB_QUESTIONS.filter((q) => (q.person ?? 'rosa') === 'rosa');
  const times: number[] = [];
  let first = 0;
  for (const q of qs) {
    const t = performance.now();
    await searchKb(sql, { person: 'rosa', question: q.q, today: KB_TODAY, embedder });
    const ms = performance.now() - t;
    if (!first) first = ms;
    times.push(ms);
  }
  return { median: pct(times, 0.5), p95: pct(times, 0.95), first };
}

for (const name of cases.length ? cases : Object.keys(CASES)) {
  const snap = CASES[name]();
  const file = `${dir}/${name}.db`;
  for (const f of [file, `${file}-wal`, `${file}-shm`]) rmSync(f, { force: true });
  const sql = bunSql(file);
  const h0 = heap();
  let t = performance.now();
  const sig = snapshotSig(snap);
  const sigMs = performance.now() - t;
  const full = await syncKb(sql, snap, 'rosa', { sig });
  const h1 = heap();
  const size = (sql.db.query('PRAGMA page_count').all() as any)[0].page_count * (sql.db.query('PRAGMA page_size').all() as any)[0].page_size;
  // 10 new documents, with the last build's cache in memory (the app stayed open).
  const snap2 = addDocs(snap, 10, 'a');
  const inc = await syncKb(sql, snap2, 'rosa', { sig: 'x', cache: full.cache });
  // 10 more, after the app was closed (the cache is read back from the database).
  const snap3 = addDocs(snap2, 10, 'b');
  const inc2 = await syncKb(sql, snap3, 'rosa', { sig: 'y' });
  // Ticks: how long the JS thread is held at most between two gives-back.
  let longest = 0;
  let last = performance.now();
  const tick = async () => {
    longest = Math.max(longest, performance.now() - last);
    await new Promise((r) => setTimeout(r, 0));
    last = performance.now();
  };
  const snap4 = addDocs(snap3, 10, 'c');
  await syncKb(sql, snap4, 'rosa', { sig: 'z', tick, sliceMs: 16 });
  const words = await search(sql, null);
  // Fake meaning-numbers for every passage.
  const emb = fakeEmbedder(dim);
  const ids = (await sql.all<{ id: string }>('SELECT id FROM pg_passages WHERE scope = ?', 'rosa')).map((r) => r.id);
  await sql.tx(async () => {
    for (let i = 0; i < ids.length; i++) {
      const v = unit(i + 1, dim);
      await sql.run('INSERT OR REPLACE INTO pg_vectors (ref, scope, model, dim, text_hash, vec) VALUES (?,?,?,?,?,?)', ids[i], 'rosa', emb.model, dim, 'x', new Uint8Array(v.buffer));
    }
  });
  const { kbVectorGen } = await import('@/lib/kb/store');
  kbVectorGen.n++;
  const vec = await search(sql, emb);
  const size2 = (sql.db.query('PRAGMA page_count').all() as any)[0].page_count * (sql.db.query('PRAGMA page_size').all() as any)[0].page_size;
  const g = full.graph;
  const things = new Set(g.nodes.filter((n) => n.layer === 'thing').map((n) => n.id));
  const k = { sources: { length: full.sources }, passages: { length: full.passages }, mentions: g.mentions, links: g.edges.filter((e) => things.has(e.a) && things.has(e.b)) };
  console.log(
    `${name.padEnd(7)} docs ${snap.documents.filter((d) => d.person_id === 'rosa').length}, text ${mb(snap.documents.reduce((s, d) => s + String(d.extracted_text ?? '').length, 0))}, ${k.sources.length} sources, ${k.passages.length} passages, ${k.mentions.length} mentions, ${k.links.length} links\n` +
      `        full: build ${full.buildMs} ms + save ${full.writeMs} ms | +10 docs: ${inc.buildMs}+${inc.writeMs} ms (memory cache, ${inc.write.passages} passages saved) | +10 after restart: ${inc2.buildMs}+${inc2.writeMs} ms (db cache, reused ${inc2.reused}) | sig ${sigMs.toFixed(0)} ms | longest hold ${longest.toFixed(0)} ms\n` +
      `        search words: median ${words.median.toFixed(1)} ms, p95 ${words.p95.toFixed(1)} ms | + ${dim}-dim vectors: first ${vec.first.toFixed(0)} ms (loads them), median ${vec.median.toFixed(1)} ms, p95 ${vec.p95.toFixed(1)} ms\n` +
      `        db ${mb(size)} (with vectors ${mb(size2)}) | JS heap held by the built knowledge base ${mb(h1 - h0)}; vectors in memory ${mb(ids.length * dim * 4)}`,
  );
}
