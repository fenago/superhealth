/**
 * The layered map: one thing in the middle and rings for 1, 2, 3 or all steps out
 * (pocket-graph docs/views.md "Focus": rings by hop, a cap per ring and a "+12 more" count).
 *
 * Walk from yourself, to a fact, to what it links to, to what those build on. Rules:
 * - Only real lines. Every line is an edge from the graph (its rel, who made it, its id for "Why?").
 *   The one exception is the first step out from "you": a thing is in your record because the record is
 *   yours (its scope), so those lines say exactly that ("In your record") and are marked `own`.
 * - Lines between things in the outer rings are drawn too (not only spokes from the middle), as long as
 *   both ends are shown.
 * - Suggested (not confirmed) links are left out unless asked for, and stay marked `suggested`.
 * - Fast with a big graph: each ring shows at most `cap` things (the rest are counted per ring), only shown
 *   things are walked further, and the lines are capped too (the rest counted).
 *
 * Pure (no React Native): scripts/graph-layers-selftest.ts checks it with bun.
 */
import type { GraphIndex } from './focus';
import { groupOf } from './focus';
import type { ToolEdge, ToolGroup, ToolNode } from './types';

export type Depth = 1 | 2 | 3 | 'all';
export const DEPTHS: readonly Depth[] = [1, 2, 3, 'all'];
/** "All" still stops somewhere: after this many rings the rest is counted as further out. */
export const ALL_RINGS = 8;
/** Things shown per ring; the rest are counted ("18 more, 2 steps away"). */
export const RING_CAP = 24;
/** Lines drawn at most; the rest are counted. */
export const LINE_CAP = 240;
/** The id the screens use for "start from you" (resolved to the person's own node, or a stand-in). */
export const YOU = 'you';

/** A line on the layered map. `own`: from "you" to a thing in your record (the record's owner, not an edge). */
export type LayerLine = {
  id: string;
  a: string;
  b: string;
  rel: string;
  madeBy: string;
  suggested: boolean;
  /** null = still true. */
  until: string | null;
  own: boolean;
  /** The outer ring of its two ends. */
  ring: number;
};
export type LayerNode = { node: ToolNode; ring: number; /** The line that first reached it from the ring inside. */ via: LayerLine | null };
export type Ring = { ring: number; nodes: LayerNode[]; /** Reached at this step but over the cap. */ hidden: number };
export type Layers = {
  center: ToolNode;
  rings: Ring[];
  lines: LayerLine[];
  /** Lines between shown things left out over LINE_CAP. */
  hiddenLines: number;
  /** Suggested links left out (the person can turn them on). */
  suggestedOff: number;
  /** Things one more step out than the last ring shown (0: nothing further). */
  further: number;
};

export type LayerOptions = {
  depth: Depth;
  cap?: number;
  lineCap?: number;
  showPrivate?: boolean;
  /** Show suggested (not confirmed) links. Off by default. */
  suggested?: boolean;
  /** Filter chips that are on (empty = all). The center is always shown. */
  groups?: readonly ToolGroup[];
  /** Extra filter on a link and the thing at its far end (the focused map's time filter). */
  keep?: (e: ToolEdge, other: ToolNode) => boolean;
};

const ORDER: Record<ToolGroup, number> = { medicines: 0, conditions: 1, doctors: 2, labs: 3, places: 4, documents: 5, other: 6 };
const ended = (x: string | null) => x !== null;

/** The person's own node in the index (kind person, their scope), or null. */
export function personNode(ix: GraphIndex, person: string): ToolNode | null {
  let any: ToolNode | null = null;
  for (const n of ix.byId.values()) {
    if (n.kind !== 'person' || n.person !== person) continue;
    if (n.key === `person:${person}`) return n;
    any ??= n;
  }
  return any;
}

/** A stand-in "you" for a graph with no person node yet (it has no edges; only own lines start from it). */
export const youStandIn = (person: string, name: string): ToolNode => ({ id: YOU, key: `person:${person}`, layer: 'thing', kind: 'person', group: groupOf('person'), name, date: null, ended: null, sensitive: false, suggested: false, person });

/**
 * Rings out from `centerId`. `centerId` may be YOU (or the person's own node): then the first ring is the
 * person's own things (thing layer), with `own` lines, plus anything linked to the person node by a real edge.
 */
export function layersFrom(ix: GraphIndex, centerId: string, person: string, youName: string, o: LayerOptions): Layers | null {
  const me = personNode(ix, person);
  const center = centerId === YOU ? (me ?? youStandIn(person, youName)) : ix.byId.get(centerId);
  if (!center) return null;
  const fromYou = center.kind === 'person' && center.person === person;
  const cap = Math.max(1, o.cap ?? RING_CAP);
  const lineCap = Math.max(1, o.lineCap ?? LINE_CAP);
  const maxRing = o.depth === 'all' ? ALL_RINGS : o.depth;
  const groups = o.groups?.length ? new Set(o.groups) : null;
  let suggestedOff = 0;
  const offSeen = new Set<string>();

  // Can the walk use this edge to reach `other`?
  const usable = (e: ToolEdge, other: ToolNode | undefined): other is ToolNode => {
    if (!other || other.id === center.id) return false;
    // "You" is the middle, not a stop on the way: walking through the person node would make every thing two steps from every other.
    if (other.kind === 'person') return false;
    if (other.sensitive && !o.showPrivate) return false;
    if (e.suggested && !o.suggested) {
      if (!offSeen.has(e.id)) {
        offSeen.add(e.id);
        suggestedOff++;
      }
      return false;
    }
    if (groups && !groups.has(other.group)) return false;
    return !o.keep || o.keep(e, other);
  };
  const lineOf = (e: ToolEdge, ring: number): LayerLine => ({ id: e.id, a: e.a, b: e.b, rel: e.rel, madeBy: e.madeBy, suggested: e.suggested, until: e.until, own: false, ring });
  const rank = (x: LayerNode) => (x.via?.suggested ? 2 : 0) + (ended(x.node.ended) || (x.via ? ended(x.via.until) : false) ? 1 : 0);
  const sortRing = (xs: LayerNode[]) => xs.sort((x, y) => rank(x) - rank(y) || ORDER[x.node.group] - ORDER[y.node.group] || x.node.name.localeCompare(y.node.name));

  const placed = new Map<string, number>([[center.id, 0]]);
  const rings: Ring[] = [];
  let frontier: ToolNode[] = [center];
  let further = 0;

  for (let r = 1; r <= maxRing + 1 && frontier.length; r++) {
    const found = new Map<string, LayerNode>();
    const reach = (other: ToolNode, via: LayerLine) => {
      const had = found.get(other.id);
      // A confirmed line beats a suggested one as the way in.
      if (!had || (had.via?.suggested && !via.suggested)) found.set(other.id, { node: other, ring: r, via });
    };
    if (r === 1 && fromYou) {
      // Step one from you: the things in your record (their scope is yours). Records and files come in at step two, through "is" and "from".
      for (const n of ix.byId.values()) {
        if (n.id === center.id || n.kind === 'person' || n.person !== person || n.layer !== 'thing') continue;
        if (n.sensitive && !o.showPrivate) continue;
        if (groups && !groups.has(n.group)) continue;
        reach(n, { id: `own:${n.id}`, a: center.id, b: n.id, rel: 'in your record', madeBy: 'record', suggested: n.suggested, until: null, own: true, ring: 1 });
      }
    }
    for (const at of frontier) {
      for (const e of ix.adj.get(at.id) ?? []) {
        const otherId = e.a === at.id ? e.b : e.a;
        if (placed.has(otherId)) continue;
        const other = ix.byId.get(otherId);
        if (!usable(e, other)) continue;
        reach(other, lineOf(e, r));
      }
    }
    if (r > maxRing) {
      further = found.size;
      break;
    }
    const all = sortRing([...found.values()]);
    const shown = all.slice(0, cap);
    // Everything reached is placed (shown or counted), so nothing is counted twice further out.
    for (const x of all) placed.set(x.node.id, r);
    if (!all.length) break;
    rings.push({ ring: r, nodes: shown, hidden: all.length - shown.length });
    frontier = shown.map((x) => x.node);
  }

  // The lines: every real edge whose two ends are both shown (spokes and the links between outer things),
  // plus the own lines that brought ring-one things in from you.
  const shownRing = new Map<string, number>([[center.id, 0]]);
  for (const ring of rings) for (const x of ring.nodes) shownRing.set(x.node.id, ring.ring);
  const lines: LayerLine[] = [];
  const seen = new Set<string>();
  for (const ring of rings) for (const x of ring.nodes) if (x.via?.own) {
    lines.push(x.via);
    seen.add(x.via.id);
  }
  for (const id of shownRing.keys()) {
    for (const e of ix.adj.get(id) ?? []) {
      if (seen.has(e.id)) continue;
      const ra = shownRing.get(e.a);
      const rb = shownRing.get(e.b);
      if (ra === undefined || rb === undefined) continue;
      const otherId = e.a === id ? e.b : e.a;
      const other = ix.byId.get(otherId);
      if (!other) continue;
      // Lines to the person node only from the middle (when you are the middle, your covered-by and can-use links).
      if (other.kind === 'person' && otherId !== center.id) continue;
      if (e.suggested && !o.suggested) continue;
      if (o.keep && otherId !== center.id && !o.keep(e, other)) continue;
      seen.add(e.id);
      lines.push(lineOf(e, Math.max(ra, rb)));
    }
  }
  // Inner lines first (they carry the walk), confirmed before suggested.
  lines.sort((x, y) => x.ring - y.ring || Number(x.suggested) - Number(y.suggested));
  return { center, rings, lines: lines.slice(0, lineCap), hiddenLines: Math.max(0, lines.length - lineCap), suggestedOff, further };
}

/** The lines that touch one thing on the layered map (for its row: "→ for Diabetes", "← prescribed by…"). */
export function linesOf(l: Layers, id: string): LayerLine[] {
  return l.lines.filter((x) => x.a === id || x.b === id);
}

/** How many things the layered map shows (the middle not counted). */
export const shownCount = (l: Layers) => l.rings.reduce((s, r) => s + r.nodes.length, 0);
/** How many reached things are counted but not drawn. */
export const hiddenCount = (l: Layers) => l.rings.reduce((s, r) => s + r.hidden, 0);

/** The words key for who made a line (graphtools.*): the reason it exists, in plain words. */
export function madeByKey(line: Pick<LayerLine, 'madeBy' | 'own' | 'suggested'>): string {
  if (line.own) return 'layersOwn';
  if (line.suggested) return 'layersSuggestedWhy';
  switch (line.madeBy) {
    case 'reader':
      return 'whyRead';
    case 'ai':
      return 'whyAi';
    case 'rule':
      return 'whyRule';
    case 'decision':
    case 'person':
      return 'whyYou';
    case 'approved':
      return 'whyApproved';
    default:
      return 'whyRecord';
  }
}

/**
 * Where to draw each shown thing: ring r on a circle of radius r / rings, each thing near the angle of the
 * thing that brought it in (so lines between rings stay short and cross less). Positions are -1..1.
 */
export function ringLayout(l: Layers): Map<string, { x: number; y: number; ring: number }> {
  const out = new Map<string, { x: number; y: number; ring: number }>([[l.center.id, { x: 0, y: 0, ring: 0 }]]);
  const angle = new Map<string, number>([[l.center.id, -Math.PI / 2]]);
  const n = Math.max(1, l.rings.length);
  for (const ring of l.rings) {
    const parentAngle = (x: LayerNode) => {
      const p = x.via ? (x.via.a === x.node.id ? x.via.b : x.via.a) : null;
      return p != null ? (angle.get(p) ?? 0) : 0;
    };
    const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const xs = [...ring.nodes].sort((a, b) => norm(parentAngle(a)) - norm(parentAngle(b)) || a.node.name.localeCompare(b.node.name));
    const r = ring.ring / n;
    // Ring one starts at the top; outer rings follow their parents' order around the circle.
    const start = ring.ring === 1 ? -Math.PI / 2 : xs.length ? norm(parentAngle(xs[0])) - Math.PI / Math.max(2, xs.length) : 0;
    xs.forEach((x, i) => {
      const a = start + (2 * Math.PI * i) / Math.max(1, xs.length);
      angle.set(x.node.id, a);
      out.set(x.node.id, { x: r * Math.cos(a), y: r * Math.sin(a), ring: ring.ring });
    });
  }
  return out;
}
