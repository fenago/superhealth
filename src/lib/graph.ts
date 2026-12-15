/**
 * Deep memory, version 2: a thin layer over the health graph in the database (src/lib/graph/*,
 * docs/architecture/graph-core.md). The old JSON blob is gone (graph/migrate.ts moves it in); this
 * file keeps the shapes the Deep memory screen, proactive cards and older callers use, built from
 * the person's real rows and links.
 */
import AsyncStorage from '@/lib/store';
import { useSyncExternalStore } from 'react';

import { aiState, usingCloud } from '@/lib/ai';
import { cloudAllows } from '@/lib/consent';
import { activeId } from '@/lib/people';
import { ingestNote } from '@/lib/graph/builder';
import { embedderDownloaded, embedderSupported, onEmbedProgress } from '@/lib/graph/device-embedder';
import type { Point } from '@/lib/graph/points';
import { loadGraph as loadDbGraph, refreshIndex } from '@/lib/graph/store';
import { fit, queryText } from '@/lib/graph/vectors';
import { walk, NOT_COVERED, type Card } from '@/lib/graph/walk';
import { kbSearch } from '@/lib/kb/phone';
import { kbSources } from '@/lib/kb/answer';
import { checkGraph, type IssueType } from '@/lib/graph/integrity';
import { db, now, write } from '@/lib/repo/base';

export type NodeType = 'condition' | 'medicine' | 'lab' | 'doctor' | 'visit' | 'bill' | 'symptom' | 'goal' | 'insurance' | 'test' | 'place' | 'other';
export type GNode = { id: string; type: NodeType; name: string; t: number };
export type GEdge = { a: string; b: string; rel: string; t: number };
export type Chunk = { id: string; t: number; source: string; title: string; text: string; nodes: string[]; vec?: number[] };
type Graph = { nodes: GNode[]; edges: GEdge[]; chunks: Chunk[] };

export const TYPE_EMOJI: Record<NodeType, string> = {
  condition: '🩺',
  medicine: '💊',
  lab: '🧪',
  doctor: '👩‍⚕️',
  visit: '🗓️',
  bill: '🧾',
  symptom: '🤒',
  goal: '🎯',
  insurance: '🪪',
  test: '🔬',
  place: '🏥',
  other: '•',
};

const NODE_TYPE: Partial<Record<Point['kind'], NodeType>> = {
  condition: 'condition',
  symptom: 'symptom',
  medicine: 'medicine',
  supplement: 'medicine',
  prescription: 'medicine',
  lab_result: 'lab',
  lab_report: 'lab',
  doctor: 'doctor',
  clinic: 'place',
  pharmacy: 'place',
  lab: 'place',
  visit: 'visit',
  visit_summary: 'visit',
  bill: 'bill',
  coverage: 'insurance',
  order: 'test',
  fact: 'goal',
};

const ON_KEY = 'hsl-graph-on';
const VEC_KEY = 'hsl-graph-vectors';

type State = { on: boolean; vectors: boolean; embedStatus: 'off' | 'downloading' | 'ready' | 'error'; progress: number; person: string; graph: Graph; busy: boolean };
let state: State = { on: true, vectors: true, embedStatus: 'off', progress: 0, person: '', graph: { nodes: [], edges: [], chunks: [] }, busy: false };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};

AsyncStorage.multiGet([ON_KEY, VEC_KEY])
  .then(async ([[, on], [, vec]]) => set({ on: on !== '0', vectors: vec !== '0', embedStatus: (await embedderDownloaded()) ? 'ready' : 'off' }))
  .catch(() => {});

export function useGraph() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
    () => state,
  );
}
export const graphOn = () => state.on;

/** The person's graph in the screen's shape: their rows as things, links between them, their notes. */
export async function loadGraph(id = activeId()): Promise<Graph> {
  const g = await loadDbGraph(id, false);
  const t = (p: Point) => Number(p.row?.created_at) || (p.date ? Date.parse(p.date) : 0) || 0;
  const visible = g.points.filter((p) => !p.sensitive && p.kind !== 'person' && p.kind !== 'document' && p.kind !== 'price');
  const refs = new Set(visible.map((p) => p.ref));
  const nodes: GNode[] = visible.map((p) => ({ id: p.ref, type: NODE_TYPE[p.kind] ?? 'other', name: p.label, t: t(p) }));
  const edges: GEdge[] = g.edges.filter((e) => refs.has(e.a) && refs.has(e.b)).map((e) => ({ a: e.a, b: e.b, rel: e.rel, t: 0 }));
  const notes = (g.snap.documents ?? []).filter((d) => !d.deleted_at && d.subkind === 'note');
  const chunks: Chunk[] = notes.map((d) => ({
    id: d.id,
    t: Number(d.created_at) || 0,
    source: d.source_detail ?? 'note',
    title: d.title ?? '',
    text: String(d.extracted_text ?? ''),
    nodes: g.edges.filter((e) => e.a === `documents:${d.id}` && refs.has(e.b)).map((e) => e.b),
  }));
  const graph = { nodes, edges, chunks };
  if (id === activeId()) set({ person: id, graph });
  return graph;
}

export async function setGraphOn(on: boolean) {
  set({ on });
  await AsyncStorage.setItem(ON_KEY, on ? '1' : '0');
}

/** Erase this person's notes, the links the AI suggested and their search data. Their health records stay. */
export async function clearGraph(id = activeId()) {
  await write(async () => {
    await db().runAsync(`UPDATE documents SET deleted_at = ?, updated_at = ? WHERE person_id = ? AND subkind = 'note' AND deleted_at IS NULL`, now(), now(), id);
    await db().runAsync(`UPDATE graph_links SET deleted_at = ?, updated_at = ? WHERE person_id = ? AND made_by != 'person' AND deleted_at IS NULL`, now(), now(), id);
    await db().runAsync('DELETE FROM graph_vectors WHERE person_id = ?', id);
  });
  await loadGraph(id);
}

/** Search by meaning: download EmbeddingGemma 2 (on first use) and index this person's graph. */
export async function setVectors(on: boolean) {
  set({ vectors: on });
  await AsyncStorage.setItem(VEC_KEY, on ? '1' : '0');
  if (!on) return;
  const first = !(await embedderDownloaded());
  if (first) set({ embedStatus: 'downloading', progress: 0 });
  onEmbedProgress((p) => first && set({ progress: p }));
  set({ busy: true });
  try {
    await refreshIndex(activeId(), { download: true });
    set({ embedStatus: (await embedderDownloaded()) ? 'ready' : 'error' });
  } catch {
    set({ embedStatus: 'error' });
  } finally {
    onEmbedProgress(null);
    set({ busy: false });
  }
}
export const embedSupported = () => embedderSupported();

/** Add a note (a visit, a translated conversation, a scan) to the graph. */
export function ingest(text: string, source: string, title = '', id = activeId()) {
  if (!state.on || !text?.trim()) return Promise.resolve();
  set({ busy: true });
  return ingestNote(id, text, source, title)
    .then(() => (id === activeId() ? loadGraph(id) : null))
    .catch(() => null)
    .finally(() => set({ busy: false }))
    .then(() => {});
}

/** Facts are saved as rows by memory.ts already; this only brings the search index up to date. */
export async function ingestFacts(_facts: { kind: string; text: string }[], _source: string, id = activeId()) {
  if (state.on && state.vectors) refreshIndex(id).catch(() => {});
}

/** Where a cited fact lives in the app, for the "from your records" chips. */
const SCREEN_OF: Record<string, string> = {
  medications: 'meds',
  conditions: 'conditions',
  allergies: 'allergies',
  lab_results: 'labs',
  lab_reports: 'labs',
  care_contacts: 'contacts',
  documents: 'documents',
  visit_summaries: 'visits',
  procedures: 'procedures',
  vaccines: 'vaccines',
  vitals: 'vitals',
  facts: 'notes',
};
/** The You screen that shows a point's record ('medications:7f3a' → '/you/meds'), if there is one. */
/** A document opened at one passage (its words highlighted); other records open their screen. */
export const passageRoute = (ref: string, passage: string): string | undefined => (ref.startsWith('documents:') ? `/document/${ref.split(':')[1]}?passage=${encodeURIComponent(passage)}` : routeOf(ref));
export const routeOf = (ref: string): string | undefined => {
  const [table, id] = ref.split(':');
  // A document opens itself, in the app's viewer (PDF, photo or its saved words).
  if (table === 'documents' && id) return `/document/${id}`;
  return SCREEN_OF[table] ? `/you/${SCREEN_OF[table]}` : undefined;
};
export type Cite = { n: number; ref: string; label: string; source?: string; route?: string; card?: Card; /** The exact words in the source (a passage of a document). */ quote?: string; page?: number | null };

/**
 * The super brain: walk the person's graph for one question (graph/walk.ts) and return the packed,
 * numbered facts for the AI plus the citations for the chips. Sensitive rows never go to a cloud AI;
 * notes and chat summaries go only with the "notes" consent.
 */
/** The walk names sources for the AI ("what they told the app"); the chips under an answer speak to the person. */
const toYou = (s: string) => s.replace(/\bwhat they told\b/g, 'what you told').replace(/\btheir\b/g, 'your').replace(/\bthey\b/g, 'you');

export async function graphAsk(query: string, opts: { id?: string; screen?: string[] } = {}): Promise<{ prompt: string; cites: Cite[]; covered: boolean; skills: { id: string; score: number }[] }> {
  const id = opts.id ?? activeId();
  const cloud = usingCloud(aiState());
  const g = await loadDbGraph(id, state.vectors);
  let qvec: Float32Array | null = null;
  if (g.index && g.embedder) qvec = fit((await g.embedder.embed([queryText(query)]))[0], g.embedder.dim);
  const r = walk({
    question: query,
    person: id,
    points: g.points,
    approved: g.approved,
    edges: g.edges,
    passages: g.passages,
    qvec,
    index: g.index,
    screen: opts.screen,
    cloud,
    notesAllowed: !cloud || cloudAllows('notes'),
    today: new Date().toISOString().slice(0, 10),
  });
  const cites: Cite[] = [...r.facts, ...r.background].map((f) => {
    return { n: f.n, ref: f.ref, label: f.label, source: f.source && toYou(f.source), card: f.card, route: routeOf(f.ref) };
  });
  // The knowledge base (kb/): passages from their documents and records, found by words, things,
  // links and meaning, each cited with its page and exact words.
  let prompt = r.prompt;
  let covered = r.covered;
  const kb = await kbSearch(id, query, { cloud, k: 12 });
  if (kb?.hits.length) {
    const n0 = cites.reduce((m, c) => Math.max(m, c.n), 0) + 1;
    const block = kbSources(kb, n0, new Set(cites.map((c) => c.ref)));
    if (block.text) {
      if (!r.covered && kb.covered) prompt = prompt.replace(NOT_COVERED, '').trim();
      prompt = `${prompt}\n\n${block.text}`.trim();
      covered = covered || kb.covered;
      for (const c of block.cites)
        cites.push({ n: c.n, ref: c.ref, label: c.title, source: [c.page ? `page ${c.page}` : '', c.date ?? ''].filter(Boolean).join(', ') || undefined, route: passageRoute(c.ref, c.passage), quote: c.quote, page: c.page });
    }
  }
  // The skills closest in meaning (their vectors are in the same index), for pickSkills.
  const skills = qvec && g.index ? g.index.search(qvec, 5, 0.5, (ref) => ref.startsWith('skill:')).map((h) => ({ id: h.ref.slice(6), score: h.score })) : [];
  return { prompt, cites, covered, skills };
}

/** One record found by Search (searchHealth): what it is, where it came from, where it opens. */
export type HealthHit = { ref: string; kind: string; label: string; source?: string; route?: string; suggested: boolean; snippet?: string };

/**
 * Search your health: your own records for a few words, with no answering AI. The same walk as Ask
 * (names, kinds like "my medicines", months, exact words in saved documents) plus EmbeddingGemma on
 * the phone for meaning, so "chest tight" finds "pressure in my chest". Nothing leaves the phone.
 * `meaning` says whether EmbeddingGemma was used (false: words only, until it is downloaded).
 */
export async function searchHealth(query: string, id = activeId()): Promise<{ hits: HealthHit[]; meaning: boolean }> {
  const q = query.trim();
  if (q.length < 2) return { hits: [], meaning: false };
  const g = await loadDbGraph(id, state.vectors);
  let qvec: Float32Array | null = null;
  if (g.index && g.embedder) qvec = fit((await g.embedder.embed([queryText(q)]))[0], g.embedder.dim);
  const r = walk({
    question: q,
    person: id,
    points: g.points,
    approved: g.approved,
    edges: g.edges,
    passages: g.passages,
    qvec,
    index: g.index,
    cloud: false,
    notesAllowed: true,
    today: new Date().toISOString().slice(0, 10),
    maxFacts: 20,
  });
  // Only their own records (the walk also uses general health facts to connect things).
  const mine = new Set(g.points.filter((p) => p.person === id).map((p) => p.ref));
  const seen = new Set<string>();
  const hits: HealthHit[] = [];
  // The knowledge base first: its ranking joins words, things, links and meaning, and finds the line.
  const kb = await kbSearch(id, q, { k: 20 });
  for (const h of kb?.hits ?? []) {
    if (seen.has(h.source)) continue;
    seen.add(h.source);
    const p = g.points.find((x) => x.ref === h.source);
    const doc = h.source.startsWith('documents:');
    hits.push({ ref: h.source, kind: p?.kind ?? h.kind, label: p?.label ?? h.title, route: passageRoute(h.source, h.id), suggested: !!p?.suggested, snippet: doc ? (h.quote ?? h.text).replace(/\s+/g, ' ').slice(0, 160) : undefined });
  }
  // Real records (a medicine, a result) before things said in chat that mention the same words.
  const rank = (f: { kind: string; score: number }) => f.score - (f.kind === 'fact' || f.kind === 'chat_summary' ? 0.2 : 0);
  for (const f of [...r.facts].sort((x, y) => rank(y) - rank(x))) {
    if (seen.has(f.ref) || !mine.has(f.ref)) continue;
    seen.add(f.ref);
    hits.push({ ref: f.ref, kind: f.kind, label: f.label, source: f.source && toYou(f.source), route: routeOf(f.ref), suggested: f.suggested });
  }
  // Exact words inside a saved document: the document, with the line that matched.
  for (const p of r.passages) {
    if (seen.has(p.parent)) continue;
    seen.add(p.parent);
    const parent = g.points.find((x) => x.ref === p.parent);
    hits.push({ ref: p.parent, kind: parent?.kind ?? 'document', label: parent?.label ?? p.text.slice(0, 80), route: routeOf(p.parent), suggested: false, snippet: p.text.replace(/\s+/g, ' ').slice(0, 160) });
  }
  return { hits: hits.slice(0, 25), meaning: !!qvec };
}

/** The walk's packed facts as text, for tools (sensor-tools search_health_history). '' when off. */
export async function graphContext(query: string, id = activeId()): Promise<string> {
  if (!state.on) return '';
  const r = await graphAsk(query, { id });
  return r.covered ? r.prompt : '';
}

/** Everything linked to one thing, for the Deep memory screen. */
export function neighbors(g: Graph, id: string) {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  return g.edges
    .filter((e) => e.a === id || e.b === id)
    .map((e) => ({ rel: e.rel, out: e.a === id, other: byId.get(e.a === id ? e.b : e.a) }))
    .filter((x) => !!x.other);
}

/** Remove the AI's suggested links to a thing. The record itself is changed on its own screen. */
export async function removeNode(id: string) {
  await write(() => db().runAsync(`UPDATE graph_links SET deleted_at = ?, updated_at = ? WHERE person_id = ? AND made_by != 'person' AND (a_ref = ? OR b_ref = ?) AND deleted_at IS NULL`, now(), now(), activeId(), id, id));
  await loadGraph();
}

/** One thing the graph doctor found, ready for the screen. */
export type GraphIssue = { type: IssueType; why: string; items: { ref: string; label: string; route?: string }[]; fixed: boolean };
export type GraphCheckReport = { at: number; points: number; links: number; fixed: number; issues: GraphIssue[]; codes: { coded: number; codable: number } };

/**
 * The graph doctor (graph/integrity.ts): check one person's graph like a graph database checks itself.
 * Links the app made that point at nothing, or that break the link rules, are removed at once (never a
 * link the person made). Duplicates, impossible values and stale facts are listed for the person.
 * Sensitive records are left out of the list (they are still checked). Runs on the phone only.
 */
export async function graphCheck(id = activeId()): Promise<GraphCheckReport> {
  const g = await loadDbGraph(id, false);
  const r = checkGraph(g.snap, g.points, g.edges, new Date().toISOString().slice(0, 10));
  const fixIds = r.issues.map((i) => i.fix?.id).filter((x): x is string => !!x);
  if (fixIds.length)
    await write(async () => {
      for (const fid of fixIds) await db().runAsync(`UPDATE graph_links SET deleted_at = ?, updated_at = ? WHERE id = ? AND person_id = ? AND made_by != 'person'`, now(), now(), fid, id);
    });
  const byRef = new Map(g.points.map((p) => [p.ref, p]));
  const issues: GraphIssue[] = r.issues
    .filter((i) => !i.refs.some((ref) => byRef.get(ref)?.sensitive))
    .map((i) => ({ type: i.type, why: i.why, fixed: !!i.fix, items: i.refs.map((ref) => ({ ref, label: byRef.get(ref)?.label ?? ref, route: routeOf(ref) })) }));
  return { at: Date.now(), points: r.checked.points, links: r.checked.links, fixed: fixIds.length, issues, codes: r.codes };
}
