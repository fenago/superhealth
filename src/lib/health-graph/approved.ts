/**
 * The approved layer (graph-db-v3.md §1a, graph-ontology-review.md §4): the app's own library pages, one graph
 * shared by everyone on the phone (scope null). Kinds are the person's own kinds (REVIEW_KIND_NAMES); a price
 * page carries its cents, checked day and source; every link that needs proof quotes the page it starts from.
 */
import { checkDerived } from '@/lib/pocket-graph/schema/check';
import { edgeId, nodeId, type DerivedGraph, type GEdge, type GNode, type Passage, type Proof } from '@/lib/pocket-graph/core/model';
import { edgeH, nodeH } from '@/lib/pocket-graph/derive/derive';
import { LIBRARY } from '@/lib/library';
import { approvedKind, healthSchema, HEALTH_SCHEMA } from './schema';
import { approvedPoints, buildEdges, libraryRef } from './derive';

/** Props of an approved page: a price page's cents (the low price), the day it was checked and its source. */
export function approvedProps(ref: string): GNode['props'] {
  if (approvedKind(ref) !== 'price') return {};
  const it = LIBRARY.find((x) => libraryRef(x) === ref);
  if (!it) return { cents: null, checked_on: null, source: 'library' };
  return { cents: it.price ? Math.round(it.price.low * 100) : null, checked_on: it.checked, source: it.url || 'library' };
}

/** The approved pages as one derived graph (pure; the same every time for the same library). */
export function approvedGraph(rev = HEALTH_SCHEMA.rev): DerivedGraph {
  const origin = `approved:${rev}` as const;
  const pts = approvedPoints();
  const nodes: GNode[] = [];
  const passages: Passage[] = [];
  for (const p of pts) {
    const kind = approvedKind(p.ref);
    if (!kind) continue;
    const n: GNode = {
      id: nodeId(null, 'approved', p.ref),
      scope: null,
      layer: 'approved',
      kind,
      key: p.ref,
      name: p.label,
      code_system: null,
      code: null,
      state: 'current',
      first_on: null,
      last_on: null,
      ended: null,
      sensitive: p.sensitive,
      suggested: false,
      props: approvedProps(p.ref),
      origin,
      run_id: null,
      h: '',
      updated_at: 0,
    };
    n.h = nodeH(n);
    nodes.push(n);
    passages.push({ id: `s:${p.ref}#0`, source_id: n.id, scope: null, n: 0, page: null, start: 0, end: p.text.length, on_date: null, text: p.text, heading: null, sensitive: p.sensitive, h: '' });
  }
  const have = new Set(nodes.map((n) => n.id));
  const sc = healthSchema('quarantine');
  const edges: GEdge[] = [];
  const proofs: Proof[] = [];
  const seen = new Set<string>();
  for (const e of buildEdges({}, pts)) {
    if (e.by !== 'approved') continue;
    const a = nodeId(null, 'approved', e.a);
    const b = nodeId(null, 'approved', e.b);
    const id = edgeId(a, e.rel, b);
    if (!have.has(a) || !have.has(b) || seen.has(id)) continue;
    seen.add(id);
    const g: GEdge = { id, scope: null, a, rel: e.rel, b, confidence: 1, weight: 1, suggested: false, valid_from: null, valid_until: null, last_seen: null, sensitive: false, origin, run_id: null, h: '', updated_at: 0 };
    g.h = edgeH(g);
    edges.push(g);
    // An approved link that needs proof quotes its note (the library's reason), else the page it starts from.
    if (sc.rel(e.rel)?.proof === 'required') proofs.push({ edge_id: id, passage_id: `s:${e.a}#0`, quote: e.note ?? pts.find((p) => p.ref === e.a)?.label ?? e.a });
  }
  const g: DerivedGraph = { scope: null, nodes, names: nodes.map((n) => ({ node_id: n.id, scope: null, name: n.name })), edges, proofs, passages, mentions: [], quarantine: [] };
  return checkDerived(sc, g).graph;
}
