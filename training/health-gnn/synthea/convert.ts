/**
 * Synthea → Super Health training shards (gnn-build-50.md §2d, §5; package L2).
 *
 * For each person: Synthea CSV rows → the app's own rows (map.ts) → real-phone mess (noise.ts) → a fresh
 * database with the app's real tables (scripts/blind-eval/db.ts freshDb: the DDL and ADD_COLUMNS of
 * src/lib/repo/schema.ts) → the snapshot read back → the health plug-in's derive (src/lib/health-graph/plugin.ts
 * through pocket-graph derive, checked by the health schema in quarantine mode). The same code makes the phone's
 * graph; there is no second mapping of rows to nodes.
 *
 * Writes to OUT (outside the repo; never commit it):
 *   graphs-00000.jsonl.zst   one person per line: the compact DerivedGraph
 *   labels-00000.jsonl.zst   one person per line: gold links (with node ids), same-thing pairs, never-same pairs, noise log
 *   extras-00000.jsonl.zst   one person per line: the FULL Synthea history as a time-stamped event log (extras.ts),
 *                            labels for the nine prediction heads; never graph rows (from converter 0.2.0)
 *   manifest.json            counts, timings, sizes, sha256 per file, converter version, schema rev, seed
 *
 * Run: bun training/health-gnn/synthea/convert.ts --csv <synthea csv dir> --out <dir> [--n 1000] [--skip 0]
 *        [--seed 1] [--shard 10000] [--batch 2000] [--no-noise]
 */
import { derive } from '@/lib/pocket-graph/derive/derive';
import type { DerivedGraph } from '@/lib/pocket-graph/core/model';
import { healthPlugin } from '@/lib/health-graph/plugin';
import { healthSchema } from '@/lib/health-graph/schema';
import type { Snapshot } from '@/lib/graph/points';
import { columnsOf, DROPPED, freshDb, insertAll, SNAP_TABLES, toSnapshot } from '../../../scripts/blind-eval/db';
import { pickPeople, readAll, readByPerson, type Rec } from './csv';
import { mapPerson, NOW, type Gold, type Mapped, type SyntheaRefs } from './map';
import { EXTRAS_VERSION, extrasOf, type Extras } from './extras';
import { applyNoise, DEFAULT_NOISE, goldCounts, NO_NOISE, type NoiseLog, type NoiseOpts } from './noise';

// Bun and Node built-ins, typed here (the app's tsconfig has no Node or Bun types; scripts/ do the same).
declare const Bun: {
  file(p: string): { exists(): Promise<boolean> };
  zstdCompressSync(b: Uint8Array, o?: { level?: number }): Uint8Array;
  CryptoHasher: new (alg: string) => { update(b: Uint8Array): { digest(enc: 'hex'): string } };
};
declare const process: { argv: string[]; exit(n: number): never };
declare const require: (m: string) => unknown;
const { mkdirSync, writeFileSync, existsSync, readFileSync } = require('node:fs') as {
  mkdirSync(p: string, o: { recursive: boolean }): void;
  writeFileSync(p: string, d: Uint8Array | string): void;
  existsSync(p: string): boolean;
  readFileSync(p: string | URL): Uint8Array;
};
const { createHash } = require('node:crypto') as {
  createHash(a: 'sha256'): { update(d: string | Uint8Array): ReturnType<typeof createHash>; digest(e: 'hex'): string };
};
const join = (...xs: string[]) => xs.join('/').replace(/\/+/g, '/');

let shared: ReturnType<typeof freshDb>['db'] | null = null;

export const CONVERTER_VERSION = 'synthea-convert/1.1.0'; // 1.1: 'test for' gold links (v51)
const TODAY = '2026-12-15';

/** Per-person Synthea files and their patient column. claims_transactions is never read. */
export const PERSON_FILES: [string, string][] = [
  ['allergies', 'PATIENT'],
  ['careplans', 'PATIENT'],
  ['conditions', 'PATIENT'],
  ['devices', 'PATIENT'],
  ['encounters', 'PATIENT'],
  ['imaging_studies', 'PATIENT'],
  ['immunizations', 'PATIENT'],
  ['medications', 'PATIENT'],
  ['observations', 'PATIENT'],
  ['procedures', 'PATIENT'],
  ['payer_transitions', 'PATIENT'],
  ['supplies', 'PATIENT'],
  ['claims', 'PATIENTID'],
  ['patient_expenses', 'PATIENT_ID'],
];

/** Content hash of every file that decides a shard (the frozen converter, 2026-12-16): shards whose manifest carries
 *  another converter_version were made by an older converter and are regenerated, never mixed in silently. */
export const FROZEN_FILES = ['convert.ts', 'map.ts', 'extras.ts', 'noise.ts', 'csv.ts', 'notes.ts', 'superhealth.properties'];
export async function converterVersion(): Promise<string> {
  const h = createHash('sha256');
  for (const f of FROZEN_FILES) h.update(`${f}\0`).update(readFileSync(new URL(`./${f}`, import.meta.url))).update('\0');
  return `sha256:${h.digest('hex').slice(0, 16)}`;
}

export async function loadRefs(dir: string): Promise<SyntheaRefs> {
  const byId = (xs: Rec[]) => new Map(xs.map((x) => [x.Id, x]));
  return {
    providers: byId(await readAll(join(dir, 'providers.csv'))),
    organizations: byId(await readAll(join(dir, 'organizations.csv'))),
    payers: byId(await readAll(join(dir, 'payers.csv'))),
  };
}

/** Synthea people with their rows, read in one pass per file. */
export async function loadPeople(dir: string, n: number, skip = 0): Promise<{ patient: Rec; files: Record<string, Rec[]> }[]> {
  const pts = await pickPeople(join(dir, 'patients.csv'), n, skip);
  const ids = new Set(pts.map((p) => p.Id));
  const files: Record<string, Map<string, Rec[]>> = {};
  for (const [f, col] of PERSON_FILES) {
    const path = join(dir, `${f}.csv`);
    if (!(await Bun.file(path).exists())) continue;
    files[f] = await readByPerson(path, col, ids);
  }
  return pts.map((p) => ({
    patient: p,
    files: Object.fromEntries(Object.entries(files).map(([f, m]) => [f, m.get(p.Id) ?? []])),
  }));
}

type CompactGraph = {
  nodes: unknown[][];
  edges: unknown[][];
  proofs: unknown[][];
  passages: unknown[][];
  mentions: unknown[][];
};
/** Column order of the compact rows (written once in the manifest). */
export const COMPACT_COLUMNS = {
  nodes: ['id', 'layer', 'kind', 'key', 'name', 'code_system', 'code', 'first_on', 'last_on', 'ended', 'sensitive', 'suggested', 'props'],
  edges: ['id', 'a', 'rel', 'b', 'confidence', 'weight', 'suggested', 'valid_from', 'valid_until', 'sensitive', 'origin'],
  proofs: ['edge_id', 'passage_id', 'quote'],
  passages: ['id', 'source_id', 'n', 'on_date', 'text', 'sensitive'],
  mentions: ['node_id', 'passage_id', 'quote', 'n', 'doc'],
};
const b = (x: boolean) => (x ? 1 : 0);
export function compact(g: DerivedGraph): CompactGraph {
  return {
    nodes: g.nodes.map((n) => [
      n.id,
      n.layer,
      n.kind,
      n.key,
      n.name,
      n.code_system,
      n.code,
      n.first_on,
      n.last_on,
      n.ended,
      b(n.sensitive),
      b(n.suggested),
      Object.keys(n.props ?? {}).length ? n.props : null,
    ]),
    edges: g.edges.map((e) => [e.id, e.a, e.rel, e.b, e.confidence, e.weight, b(e.suggested), e.valid_from, e.valid_until, b(e.sensitive), e.origin]),
    proofs: g.proofs.map((p) => [p.edge_id, p.passage_id, p.quote]),
    passages: g.passages.map((p) => [p.id, p.source_id, p.n, p.on_date, p.text, b(p.sensitive)]),
    mentions: g.mentions.map((m) => [m.node_id, m.passage_id, m.quote, m.n, b(m.doc)]),
  };
}

export type Converted = {
  person: string;
  graph: DerivedGraph;
  gold: Gold;
  noise: NoiseLog;
  rows: Mapped['rows'];
  extra: Record<string, number>;
  ms: { map: number; db: number; derive: number };
  /** The full history for the prediction heads (extras.ts); read from Synthea's rows before any noise. */
  extras: Extras;
  /** Gold links resolved to node ids: the record nodes and the things they are. */
  labels: {
    rel: string;
    a: string;
    b: string;
    a_node: string | null;
    b_node: string | null;
    a_thing: string | null;
    b_thing: string | null;
    hidden: boolean;
    in_note: boolean;
    target_kept: boolean;
    derived: boolean;
  }[];
  pairs: {
    kind: 'same' | 'never_same';
    a: string;
    b: string;
    why: string;
    a_node: string | null;
    b_node: string | null;
    a_thing: string | null;
    b_thing: string | null;
  }[];
  /** Edges noise.ts made wrong on purpose (oddity labels), resolved to node ids. */
  odd: { rel: string; a: string; b: string; why: string; a_node: string | null; b_node: string | null; a_thing: string | null; b_thing: string | null }[];
};

/** One person, end to end. */
export function convertPerson(p: { patient: Rec; files: Record<string, Rec[]> }, refs: SyntheaRefs, seed: number, noise: NoiseOpts = DEFAULT_NOISE): Converted {
  const t0 = performance.now();
  const extras = extrasOf(p, refs);
  const m = mapPerson(p, refs);
  const log = applyNoise(m, seed, noise);
  const t1 = performance.now();
  // One database with the app's tables, emptied after each person (making the tables is most of the cost).
  const db = (shared ??= freshDb().db);
  db.exec('BEGIN');
  insertAll(db, m.rows);
  db.exec('COMMIT');
  const snap = toSnapshot(db) as unknown as Snapshot;
  db.exec('BEGIN');
  for (const t of SNAP_TABLES) if (columnsOf(db, t).size) db.exec(`DELETE FROM ${t}`);
  db.exec('COMMIT');
  const t2 = performance.now();
  const g = derive(healthPlugin, snap, m.person, {
    schema: healthSchema('quarantine'),
    onViolation: 'quarantine',
    today: TODAY,
    now: () => NOW,
  }).graph;
  const t3 = performance.now();

  const recByKey = new Map<string, string>();
  for (const n of g.nodes) if (n.layer === 'record' || n.layer === 'source') recByKey.set(n.key, n.id);
  const thingOf = new Map<string, string>();
  for (const e of g.edges) if (e.rel === 'is') thingOf.set(e.a, e.b);
  const has = new Set(g.edges.map((e) => `${e.a}|${e.rel}|${e.b}`));
  const ends = (ref: string) => {
    const node = recByKey.get(ref) ?? null;
    return { node, thing: node ? (thingOf.get(node) ?? null) : null };
  };
  const labels = m.gold.links.map((l) => {
    const A = ends(l.a);
    const B = ends(l.b);
    const derived = !!(A.node && B.node && (has.has(`${A.node}|${l.rel}|${B.node}`) || (A.thing && B.thing && has.has(`${A.thing}|${l.rel}|${B.thing}`))));
    return {
      rel: l.rel,
      a: l.a,
      b: l.b,
      a_node: A.node,
      b_node: B.node,
      a_thing: A.thing,
      b_thing: B.thing,
      hidden: !!l.hidden,
      in_note: !!l.in_note,
      target_kept: l.target_kept !== false,
      derived,
    };
  });
  const pairs = [...m.gold.same.map((x) => ({ kind: 'same' as const, ...x })), ...m.gold.never_same.map((x) => ({ kind: 'never_same' as const, ...x }))].map((x) => {
    const A = ends(x.a);
    const B = ends(x.b);
    return {
      ...x,
      a_node: A.node,
      b_node: B.node,
      a_thing: A.thing,
      b_thing: B.thing,
    };
  });
  const odd = (m.gold.odd ?? []).map((x) => {
    const A = ends(x.a);
    const B = ends(x.b);
    return { ...x, a_node: A.node, b_node: B.node, a_thing: A.thing, b_thing: B.thing };
  });
  return {
    person: m.person,
    odd,
    graph: g,
    gold: m.gold,
    noise: log,
    rows: m.rows,
    extra: m.extra,
    ms: { map: t1 - t0, db: t2 - t1, derive: t3 - t2 },
    extras,
    labels,
    pairs,
  };
}

const q = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

async function main() {
  const argv = process.argv.slice(2);
  const arg = (k: string, d?: string) => {
    const i = argv.indexOf(`--${k}`);
    return i >= 0 ? argv[i + 1] : d;
  };
  const csv = arg('csv');
  const out = arg('out');
  if (!csv || !out) {
    console.error('usage: bun training/health-gnn/synthea/convert.ts --csv DIR --out DIR [--n 1000] [--skip 0] [--seed 1] [--shard 10000] [--no-noise]');
    process.exit(2);
  }
  const n = Number(arg('n', '1000'));
  const skip = Number(arg('skip', '0'));
  const seed = Number(arg('seed', '1'));
  const shardSize = Number(arg('shard', '10000'));
  const noise = argv.includes('--no-noise') ? NO_NOISE : DEFAULT_NOISE;
  mkdirSync(out, { recursive: true });

  const batch = Number(arg('batch', '2000'));
  const T0 = performance.now();
  const refs = await loadRefs(csv);
  let readMs = performance.now() - T0;

  const stats = {
    people: 0,
    nodes: [] as number[],
    edges: [] as number[],
    quarantine: 0,
    quarantine_rules: {} as Record<string, number>,
    gold: {
      for: 0,
      for_usable: 0,
      visit_for: 0,
      hidden: 0,
      in_note: 0,
      same: 0,
      never_same: 0,
    },
    for_derived_visible: 0,
    for_visible: 0,
    for_derived_hidden: 0,
    for_hidden: 0,
    noise: {} as Record<string, number>,
    extra: {} as Record<string, number>,
    ms: { map: 0, db: 0, derive: 0 },
    keep_frac: [] as number[],
    derive_ms: [] as number[],
  };
  const files: {
    name: string;
    bytes: number;
    sha256: string;
    people: number;
  }[] = [];
  let gLines: string[] = [];
  let lLines: string[] = [];
  let eLines: string[] = [];
  const ext = { people: 0, enc: 0, med: 0, lab: 0, cond: 0, imm: 0, proc: 0 };
  let shard = 0;
  const flush = () => {
    if (!gLines.length) return;
    for (const [kind, ls] of [
      ['graphs', gLines],
      ['labels', lLines],
      ['extras', eLines],
    ] as const) {
      const name = `${kind}-${String(shard).padStart(5, '0')}.jsonl.zst`;
      const buf = Bun.zstdCompressSync(new TextEncoder().encode(ls.join('\n') + '\n'), {
        level: 9,
      });
      writeFileSync(join(out, name), buf);
      files.push({
        name,
        bytes: buf.byteLength,
        sha256: new Bun.CryptoHasher('sha256').update(buf).digest('hex'),
        people: ls.length,
      });
    }
    gLines = [];
    lLines = [];
    eLines = [];
    shard++;
  };
  let convMs = 0;
  // People are read a batch at a time (one pass over each CSV per batch), so memory stays flat for big runs.
  for (let at = skip; at < skip + n; at += batch) {
    const R0 = performance.now();
    const people = await loadPeople(csv, Math.min(batch, skip + n - at), at);
    readMs += performance.now() - R0;
    console.log(`read ${people.length} people (from ${at}) in ${((performance.now() - R0) / 1000).toFixed(1)} s`);
    if (!people.length) break;
    const T1 = performance.now();
    for (const p of people) {
      const c = convertPerson(p, refs, seed, noise);
      const g = c.graph;
      stats.people++;
      stats.nodes.push(g.nodes.length);
      stats.edges.push(g.edges.length);
      stats.quarantine += g.quarantine.length;
      for (const x of g.quarantine) stats.quarantine_rules[x.rule] = (stats.quarantine_rules[x.rule] ?? 0) + 1;
      const gc = goldCounts(c.gold);
      for (const k of Object.keys(gc) as (keyof typeof gc)[]) stats.gold[k] += gc[k];
      for (const l of c.labels)
        if (l.rel === 'for' && l.target_kept) {
          if (l.hidden) {
            stats.for_hidden++;
            if (l.derived) stats.for_derived_hidden++;
          } else {
            stats.for_visible++;
            if (l.derived) stats.for_derived_visible++;
          }
        }
      for (const [k, v] of Object.entries(c.noise.counts)) stats.noise[k] = (stats.noise[k] ?? 0) + v;
      for (const [k, v] of Object.entries(c.extra)) stats.extra[k] = (stats.extra[k] ?? 0) + v;
      stats.ms.map += c.ms.map;
      stats.ms.db += c.ms.db;
      stats.ms.derive += c.ms.derive;
      stats.derive_ms.push(c.ms.derive);
      if (c.noise.keep_frac != null) stats.keep_frac.push(c.noise.keep_frac);
      gLines.push(
        JSON.stringify({
          person: c.person,
          ...compact(g),
          quarantine: g.quarantine.length,
        }),
      );
      lLines.push(
        JSON.stringify({
          person: c.person,
          labels: c.labels,
          pairs: c.pairs,
          odd: c.odd,
          reasons_unmatched: c.gold.reasons_unmatched,
          noise: c.noise,
          extra: c.extra,
        }),
      );
      eLines.push(JSON.stringify(c.extras));
      ext.people++;
      ext.enc += c.extras.enc.length;
      ext.med += c.extras.med.length;
      ext.lab += c.extras.lab.length;
      ext.cond += c.extras.cond.length;
      ext.imm += c.extras.imm.length;
      ext.proc += c.extras.proc.length;
      if (gLines.length >= shardSize) flush();
      if (stats.people % 100 === 0) console.log(`${stats.people} people, ${((convMs + performance.now() - T1) / 1000).toFixed(1)} s converting`);
    }
    convMs += performance.now() - T1;
  }
  flush();
  const bytes = files.reduce((s, f) => s + f.bytes, 0);
  const gBytes = files.filter((f) => f.name.startsWith('graphs')).reduce((s, f) => s + f.bytes, 0);
  const P = stats.people || 1;
  const report = {
    converter: CONVERTER_VERSION,
    converter_version: await converterVersion(),
    // which per-person Synthea files were present: a batch generated before patient_expenses.csv was switched on but
    // converted after the freeze has the final converter_version and still lacks plan-year costs (rerun it)
    csv_files: PERSON_FILES.map(([f]) => f).filter((f) => existsSync(join(csv, `${f}.csv`))),
    schema_rev: healthPlugin.schema.rev,
    made_at: new Date().toISOString(),
    csv,
    seed,
    noise: argv.includes('--no-noise') ? 'none' : DEFAULT_NOISE,
    people: stats.people,
    seconds: {
      read_csv: +(readMs / 1000).toFixed(1),
      convert: +(convMs / 1000).toFixed(1),
      per_1000_people_total: +((((readMs + convMs) / P) * 1000) / 1000).toFixed(1),
      per_1000_people_convert_only: +(((convMs / P) * 1000) / 1000).toFixed(1),
      map_noise: +(stats.ms.map / 1000).toFixed(1),
      db: +(stats.ms.db / 1000).toFixed(1),
      derive: +(stats.ms.derive / 1000).toFixed(1),
      derive_ms_median: +q(stats.derive_ms, 0.5).toFixed(1),
      derive_ms_p95: +q(stats.derive_ms, 0.95).toFixed(1),
    },
    bytes: {
      all: bytes,
      graphs: gBytes,
      per_person: Math.round(bytes / P),
      graphs_per_person: Math.round(gBytes / P),
    },
    graph: {
      nodes_median: q(stats.nodes, 0.5),
      nodes_p95: q(stats.nodes, 0.95),
      edges_median: q(stats.edges, 0.5),
      edges_p95: q(stats.edges, 0.95),
    },
    quarantine: { total: stats.quarantine, by_rule: stats.quarantine_rules },
    columns_dropped_on_insert: [...DROPPED].sort(),
    gold: {
      ...stats.gold,
      for_per_person: +(stats.gold.for / P).toFixed(2),
      for_usable_per_person: +(stats.gold.for_usable / P).toFixed(2),
      visit_for_per_person: +(stats.gold.visit_for / P).toFixed(2),
    },
    derive_check: {
      note: 'share of gold "for" links (target kept) that the rules already derive; hidden ones are what the model must find',
      visible: stats.for_visible,
      visible_derived: stats.for_derived_visible,
      hidden: stats.for_hidden,
      hidden_derived: stats.for_derived_hidden,
    },
    extras: { version: EXTRAS_VERSION, ...ext, bytes: files.filter((f) => f.name.startsWith('extras')).reduce((s, f) => s + f.bytes, 0) },
    noise_counts: stats.noise,
    keep_frac_median: q(stats.keep_frac, 0.5),
    unmapped_rows: stats.extra,
    compact_columns: COMPACT_COLUMNS,
    files,
  };
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(report, null, 1));
  const { files: _f, compact_columns: _c, ...short } = report;
  void _f;
  void _c;
  console.log(JSON.stringify(short, null, 1));
  console.log(`out: ${out} (${(bytes / 1e6).toFixed(2)} MB)`);
}

if ((import.meta as unknown as { main?: boolean }).main) await main();
