/**
 * The focused map (graph tools §7): start from one thing and show only what is directly connected to it,
 * filtered by kind and by time, capped so it stays fast with 30x the data. Pure (no React Native), checked
 * by scripts/graph-tools-selftest.ts.
 *
 * Speed: `indexGraph` builds the lookups once per load (O(nodes + edges)); every focus after that costs
 * only the center's own connections, and search stops after the best few names.
 */
import { sameAs } from '@/lib/kb/vocab';
import type { ToolEdge, ToolGraph, ToolGroup, ToolNode } from './types';

/** Plug-in kind → filter group. Unknown kinds go to 'other'. */
const GROUP_OF: Record<string, ToolGroup> = {
  medicine: 'medicines',
  supplement: 'medicines',
  prescription: 'medicines',
  price: 'medicines',
  doctor: 'doctors',
  condition: 'conditions',
  symptom: 'conditions',
  allergy: 'conditions',
  lab_result: 'labs',
  lab_report: 'labs',
  lab_test: 'labs',
  order: 'labs',
  clinic: 'places',
  pharmacy: 'places',
  lab: 'places',
  document: 'documents',
  visit_summary: 'documents',
  chat_summary: 'documents',
  fact: 'documents',
  source: 'documents',
};
export const groupOf = (kind: string): ToolGroup => GROUP_OF[kind] ?? 'other';

/** How many neighbors are shown at once; the rest are counted ("12 more hidden"). */
export const FOCUS_CAP = 40;

export type TimeFilter = 'now' | 'year' | 'all';

export type GraphIndex = {
  byId: Map<string, ToolNode>;
  /** node id → its edges (both directions). */
  adj: Map<string, ToolEdge[]>;
  /** Folded names, for search: [folded name, node]. */
  names: [string, ToolNode][];
};

export const fold = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function indexGraph(g: Pick<ToolGraph, 'nodes' | 'edges'>): GraphIndex {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const adj = new Map<string, ToolEdge[]>();
  const add = (id: string, e: ToolEdge) => {
    const xs = adj.get(id);
    if (xs) xs.push(e);
    else adj.set(id, [e]);
  };
  for (const e of g.edges) {
    if (!byId.has(e.a) || !byId.has(e.b) || e.a === e.b) continue;
    add(e.a, e);
    add(e.b, e);
  }
  return { byId, adj, names: g.nodes.filter((n) => n.kind !== 'person').map((n) => [fold(n.name), n]) };
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso.slice(0, 10)}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const endedBy = (until: string | null, day: string) => until !== null && (until === 'ended' || until === '' || until.slice(0, 10) <= day);

/** Things that happen on a day (a result, a file) rather than stay true for a while (a medicine, a doctor). */
const EVENT_GROUPS = new Set(['labs', 'documents']);

/**
 * Does an edge (and the node at its other end) pass the time filter on `today`?
 * - now: still true (not ended); for results and files, from the last 180 days.
 * - year: still true, or ended or dated within the last 365 days; for results and files, dated in that year.
 */
export function inTime(e: ToolEdge, other: ToolNode, f: TimeFilter, today: string): boolean {
  if (f === 'all') return true;
  const since = addDays(today, f === 'now' ? -180 : -365);
  if (EVENT_GROUPS.has(other.group) && other.date) return other.date.slice(0, 10) >= since;
  const current = !endedBy(e.until, today) && !endedBy(other.ended, today);
  if (f === 'now' || current) return current;
  const lastDay = [e.until, other.ended].filter((x): x is string => !!x && x !== 'ended').sort()[0] ?? null;
  if (lastDay) return lastDay.slice(0, 10) >= since;
  return !!other.date && other.date.slice(0, 10) >= since;
}

export type Neighbor = { node: ToolNode; edge: ToolEdge; out: boolean };
export type Focus = {
  center: ToolNode;
  shown: Neighbor[];
  /** Matching neighbors not shown (over the cap). */
  hidden: number;
  /** All neighbors before filters, per group (for the chip counts). */
  byGroup: Partial<Record<ToolGroup, number>>;
  total: number;
};

const ORDER: Record<ToolGroup, number> = { medicines: 0, conditions: 1, doctors: 2, labs: 3, places: 4, documents: 5, other: 6 };

/**
 * One thing and what is directly connected to it. `groups`: the filter chips that are on (empty = all).
 * Private things are left out unless `showPrivate`. Ordered: confirmed before suggested, current before
 * ended, then by group and name, so the cap keeps the most useful ones.
 */
export function focusOn(ix: GraphIndex, id: string, o: { groups?: readonly ToolGroup[]; time?: TimeFilter; today: string; cap?: number; showPrivate?: boolean }): Focus | null {
  const center = ix.byId.get(id);
  if (!center) return null;
  const cap = o.cap ?? FOCUS_CAP;
  const seen = new Set<string>();
  const all: Neighbor[] = [];
  for (const e of ix.adj.get(id) ?? []) {
    const out = e.a === id;
    const other = ix.byId.get(out ? e.b : e.a);
    if (!other || other.kind === 'person' || seen.has(other.id)) continue;
    if (other.sensitive && !o.showPrivate) continue;
    seen.add(other.id);
    all.push({ node: other, edge: e, out });
  }
  const byGroup: Partial<Record<ToolGroup, number>> = {};
  for (const x of all) byGroup[x.node.group] = (byGroup[x.node.group] ?? 0) + 1;
  const groups = o.groups?.length ? new Set(o.groups) : null;
  const pass = all.filter((x) => (!groups || groups.has(x.node.group)) && inTime(x.edge, x.node, o.time ?? 'all', o.today));
  const rank = (x: Neighbor) => (x.edge.suggested ? 2 : 0) + (endedBy(x.edge.until, o.today) || endedBy(x.node.ended, o.today) ? 1 : 0);
  pass.sort((x, y) => rank(x) - rank(y) || ORDER[x.node.group] - ORDER[y.node.group] || x.node.name.localeCompare(y.node.name));
  return { center, shown: pass.slice(0, cap), hidden: Math.max(0, pass.length - cap), byGroup, total: all.length };
}

/** Things whose name matches the typed words, best first: starts with, then every word found. At most `max`. */
// Question and filler words: "what is my cholesterol?" searches for "cholesterol". English, Spanish, Haitian
// Creole and French; in other languages the Ask button still takes the whole question.
const FILLER = new Set(('what whats is are was were my me i the a an of for to do does did how much many when where which who ' +
  'show tell about level levels number numbers value result results latest last current recent your it there ' +
  'que qué cual cuál es mi mis el la los las de del un una cuanto cuánto como cómo ' +
  'ki kisa se mwen m nan yon pou kijan konbyen ' +
  'quel quelle est mon ma mes le les des du').split(' '));

/** Words of a search worth matching: folded, without question and filler words (all of them if that leaves none). */
export function searchWords(text: string): string[] {
  const all = fold(text).split(' ').filter(Boolean);
  const kept = all.filter((w) => !FILLER.has(w));
  return kept.length ? kept : all;
}

/** True when the text reads like a question to ask, not a name to find. */
export const looksLikeQuestion = (text: string) => /\?\s*$/.test(text.trim()) || fold(text).split(' ').filter(Boolean).length >= 3;

export function searchThings(ix: GraphIndex, text: string, max = 8, showPrivate = false): ToolNode[] {
  const q = fold(text);
  if (!q) return [];
  const words = searchWords(text);
  const phrase = words.join(' ');
  // Every word also counts as what it goes by (the knowledge base's word list): "colesterol" and
  // "kolestewòl" find Cholesterol, "presión alta" finds High blood pressure, "Glucophage" finds Metformin.
  const alts = (w: string) => [...new Set([w, ...sameAs(w).map(fold)])].filter(Boolean);
  // Known phrases inside the sentence count too: "presión alta" in "¿tengo la presión alta?".
  const grams: string[] = [];
  for (let n = 2; n <= 3; n++) for (let i = 0; i + n <= words.length; i++) grams.push(words.slice(i, i + n).join(' '));
  const phraseAlts = [...new Set([...alts(phrase), ...grams.flatMap((g) => sameAs(g).map(fold))])].filter(Boolean);
  const wordAlts = words.map(alts);
  const starts: ToolNode[] = [];
  const has: ToolNode[] = [];
  const some: [ToolNode, number][] = [];
  for (const [name, n] of ix.names) {
    if (n.sensitive && !showPrivate) continue;
    const parts = name.split(' ');
    if (phraseAlts.some((ph) => name.startsWith(ph) || parts.some((w) => w.startsWith(ph)))) starts.push(n);
    else if (wordAlts.every((as) => as.some((w) => name.includes(w)))) has.push(n);
    else {
      // Some of the words: "cholesterol" in "my cholesterol and sugar" still finds Cholesterol.
      const hit = wordAlts.filter((as) => as.some((w) => w.length > 2 && parts.some((p) => p.startsWith(w)))).length;
      if (hit) some.push([n, hit]);
    }
    // Enough exact starts: no need to read the rest of a very large graph.
    if (starts.length >= max * 4) break;
  }
  const byName = (a: ToolNode, b: ToolNode) => Number(a.suggested) - Number(b.suggested) || a.name.length - b.name.length || a.name.localeCompare(b.name);
  return [...starts.sort(byName), ...has.sort(byName), ...some.sort((a, b) => b[1] - a[1] || byName(a[0], b[0])).map((x) => x[0])].slice(0, max);
}

/** The breadcrumb after moving to `id`: going back to a thing already on the trail cuts the trail there. */
export function nextTrail(trail: readonly string[], id: string, max = 8): string[] {
  const i = trail.indexOf(id);
  const t = i >= 0 ? trail.slice(0, i + 1) : [...trail, id];
  return t.slice(-max);
}

/** Recent things: newest first, no repeats, at most `max`. */
export const pushRecent = (recent: readonly string[], id: string, max = 8): string[] => [id, ...recent.filter((x) => x !== id)].slice(0, max);
