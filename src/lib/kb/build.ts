/**
 * The knowledge base's build, as it was shaped before graph-db-v3 (kb_sources, kb_things, kb_links…), now
 * worked out by the pocket-graph core with the health plug-in (pocket-graph/derive + health-graph/plugin).
 * Kept for one release so older callers and test fixtures keep working: `buildKb` returns the same shape
 * (things, links, records, passages) from the derived graph. New code uses `syncGraph` (pocket-graph/store).
 */
import type { Snapshot } from '@/lib/graph/points';
import { thingOfPoint } from '@/lib/health-graph/schema-hooks';
import { healthPlugin } from '@/lib/health-graph/plugin';
import { healthSchema } from '@/lib/health-graph/schema';
import { hash as coreHash, type DerivedGraph } from '@/lib/pocket-graph/core/model';
import { derive, deriveAsync, IS_REL } from '@/lib/pocket-graph/derive/derive';
import type { DeriveCache, DeriveOut, SourceCut } from '@/lib/pocket-graph/derive/types';

export { tokSpans } from '@/lib/pocket-graph/derive/fold';
export { nameWords } from '@/lib/health-graph/derive';
export { dayIn } from '@/lib/health-graph/dates';
/** Which thing a record is (moved to the health plug-in). */
export const thingOf = thingOfPoint;

export type KbSource = { id: string; ref: string; kind: string; title: string; on_date: string | null; /** The day this row stopped being true (a stopped medicine, a former doctor); '' if ended on an unknown day. */ ended: string | null; sensitive: number; status: string; text: string; text_hash: string };
export type KbPassage = {
  id: string;
  source_id: string;
  n: number;
  page: number | null;
  start: number;
  end: number;
  /** Its own day (an entry in a long export), else its source's. */
  on_date: string | null;
  text: string;
  heading: string | null;
  sensitive: number;
  /** Changes when anything saved for this passage would (its row, its search text). */
  h: string;
};
export type ThingKind = string;
export type KbThing = {
  id: string;
  kind: ThingKind;
  name: string;
  code_system: string | null;
  code: string | null;
  state: 'current' | 'past' | 'mentioned';
  sensitive: number;
  suggested: number;
  first_on: string | null;
  last_on: string | null;
  names: Set<string>;
};
export type KbLink = { id: string; a: string; rel: string; b: string; confidence: number; made_by: string; suggested: number; valid_from: string | null; valid_until: string | null; weight: number; proof: Map<string, string>; /** The newest day a record showed this link. */ last_seen?: string | null };
export type Kb = {
  person: string;
  sources: KbSource[];
  passages: KbPassage[];
  things: KbThing[];
  /** own: the row is this thing; about: an event row about it (a price, a visit, a refill, a bill). */
  records: { ref: string; thing_id: string; on_date: string | null; role: 'own' | 'about' }[];
  /** n: the order the thing was found in the passage; -1 for a record's own thing added after. */
  mentions: { thing_id: string; passage_id: string; quote: string; n: number }[];
  links: KbLink[];
  cache: KbCache;
  reused: number;
  /** The derived graph itself (graph-db-v3), for new callers. */
  graph: DerivedGraph;
};

export const hash = coreHash;
export type KbCache = DeriveCache;
export type KbBuildOpts = { chunkTarget?: number; cache?: KbCache | null; /** Filled with ms per step, for measuring. */ timing?: Record<string, number> };
export type KbBuildStep = { done: number; total: number };

/** The derived graph in the knowledge base's older shape. */
export function kbOf(out: DeriveOut, person: string): Kb {
  const g = out.graph;
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const sid = (id: string) => `s:${byId.get(id)?.key ?? id}`;
  // The compatibility shape keeps v2's readable thing ids ("t:<person>:<key>"); pg_* rows use the v3 hashed ids.
  const tid = (id: string) => `t:${person}:${byId.get(id)?.key ?? id}`;
  const sources: KbSource[] = [];
  const things: KbThing[] = [];
  const names = new Map<string, Set<string>>();
  for (const x of g.names) {
    const s = names.get(x.node_id);
    if (s) s.add(x.name);
    else names.set(x.node_id, new Set([x.name]));
  }
  for (const n of g.nodes) {
    if (n.layer === 'thing') things.push({ id: tid(n.id), kind: n.kind, name: n.name, code_system: n.code_system, code: n.code, state: n.state === 'current' || n.state === 'past' ? n.state : 'mentioned', sensitive: n.sensitive ? 1 : 0, suggested: n.suggested ? 1 : 0, first_on: n.first_on, last_on: n.last_on, names: names.get(n.id) ?? new Set() });
    else if (n.layer === 'record' || n.layer === 'source') {
      const text = out.cache.docs?.get(n.key)?.text;
      sources.push({ id: `s:${n.key}`, ref: n.key, kind: String(n.props.subkind ?? n.kind), title: n.name, on_date: n.first_on, ended: n.ended, sensitive: n.sensitive ? 1 : 0, status: 'confirmed', text: text ?? '', text_hash: String(n.props.text_hash ?? '') });
    }
  }
  const passages: KbPassage[] = g.passages.map((p) => ({ id: p.id, source_id: sid(p.source_id), n: p.n, page: p.page, start: p.start, end: p.end, on_date: p.on_date, text: p.text, heading: p.heading, sensitive: p.sensitive ? 1 : 0, h: p.h }));
  const textOf = new Map<string, string[]>();
  for (const p of passages) textOf.set(p.source_id, [...(textOf.get(p.source_id) ?? []), p.text]);
  for (const s of sources) if (!s.text) s.text = (textOf.get(s.id) ?? []).join('\n');
  const records: Kb['records'] = [];
  const links: KbLink[] = [];
  const proofs = new Map<string, Map<string, string>>();
  for (const pr of g.proofs) {
    const m = proofs.get(pr.edge_id);
    if (m) m.set(pr.passage_id, pr.quote);
    else proofs.set(pr.edge_id, new Map([[pr.passage_id, pr.quote]]));
  }
  for (const e of g.edges) {
    const a = byId.get(e.a);
    const b = byId.get(e.b);
    if (!a || !b) continue;
    if (a.layer !== 'thing' && b.layer === 'thing' && (e.rel === IS_REL || e.rel === 'about')) records.push({ ref: a.key, thing_id: tid(b.id), on_date: e.valid_from, role: e.rel === IS_REL ? 'own' : 'about' });
    else if (a.layer === 'thing' && b.layer === 'thing')
      links.push({ id: e.id, a: tid(e.a), rel: e.rel, b: tid(e.b), confidence: e.confidence, made_by: e.origin.split(':')[0] === 'record' ? 'record' : e.rel === 'mentioned with' ? 'mentions' : 'builder', suggested: e.suggested ? 1 : 0, valid_from: e.valid_from, valid_until: e.valid_until, weight: e.weight, proof: proofs.get(e.id) ?? new Map(), last_seen: e.last_seen });
  }
  const mentions = g.mentions.map((m) => ({ thing_id: tid(m.node_id), passage_id: m.passage_id, quote: m.quote, n: m.n }));
  return { person, sources, passages, things, records, mentions, links, cache: out.cache, reused: out.reused, graph: g };
}

/** Build one person's knowledge base (pure). */
export function buildKb(snap: Snapshot, person: string, opts: KbBuildOpts = {}): Kb {
  // With the schema, as the phone builds it (write.ts syncKb): its time rules (one current pharmacy, a lab
  // replaced by a newer one) were missing from every build made here, so tests graded a different graph.
  return kbOf(derive(healthPlugin, snap, person, { schema: healthSchema(), ...opts }), person);
}

/** The same build, giving the JS thread back between batches of sources. */
export async function buildKbAsync(snap: Snapshot, person: string, opts: KbBuildOpts & { tick?: () => Promise<void>; sliceMs?: number; onProgress?: (s: KbBuildStep) => void } = {}): Promise<Kb> {
  return kbOf(await deriveAsync(healthPlugin, snap, person, { schema: healthSchema(), ...opts }), person);
}

export type { SourceCut };
