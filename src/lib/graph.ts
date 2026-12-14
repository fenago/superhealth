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

/**
 * What the graph knows that bears on a question, as a few lines for the AI ('' when nothing fits).
 * Phase 2 replaces this with the full walk (graph/walk.ts).
 */
export async function graphContext(query: string, id = activeId()): Promise<string> {
  if (!state.on) return '';
  const cloud = usingCloud(aiState());
  if (cloud && !cloudAllows('notes')) return '';
  const g = await loadDbGraph(id, state.vectors);
  const keep = (p: Point) => !(cloud && p.sensitive);
  const pool = g.points.filter(keep);
  let top: Point[] = [];
  if (g.index && g.embedder) {
    const [v] = await g.embedder.embed([queryText(query)]);
    const by = new Map(pool.map((p) => [p.ref, p]));
    top = g.index
      .search(fit(v, g.embedder.dim), 8, 0.35, (r) => by.has(r))
      .map((h) => by.get(h.ref)!)
      .filter(Boolean);
  } else {
    const qw = new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 4),
    );
    top = pool.filter((p) => p.label.toLowerCase().split(/[^a-z0-9]+/).some((w) => qw.has(w))).slice(0, 8);
  }
  if (!top.length) return '';
  const refs = new Set(top.map((p) => p.ref));
  const name = new Map([...g.points, ...g.approved].map((p) => [p.ref, p.label]));
  const links = g.edges.filter((e) => (refs.has(e.a) || refs.has(e.b)) && name.has(e.a) && name.has(e.b)).slice(0, 20);
  return [
    'From their health records:',
    ...top.map((p) => `- ${p.label}`),
    ...(links.length ? ['How these connect:', ...links.map((e) => `- ${name.get(e.a)} ${e.rel} ${name.get(e.b)}`)] : []),
  ].join('\n');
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
