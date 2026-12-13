import AsyncStorage from '@/lib/store';
import { useSyncExternalStore } from 'react';

import { aiLib, aiReady, aiState, parseJSON, runAI, usingCloud } from '@/lib/ai';
import { cloudAllows } from '@/lib/consent';
import { activeId } from '@/lib/people';
import { ANY_INPUT_LANGUAGE } from '@/lib/ai-language';

/**
 * Deep memory: a small knowledge graph of one person's health, kept on the phone.
 *
 * Nodes are the things in their life (conditions, medicines, lab results, doctors, visits, bills,
 * symptoms, goals). Edges say how they connect ("Metformin treats Type 2 diabetes",
 * "Dr. Patel prescribed Metformin", "A1c 7.2 measures diabetes"). Every note that came in
 * (a visit, a Magic Snap, a translated conversation, a saved fact) is kept as a passage linked
 * to the nodes it mentions.
 *
 * To answer a question, the AI finds the nodes the question is about (by name, and by meaning
 * if smarter search is on), follows their links one step out, and reads those links plus the
 * best-matching passages. That's graph RAG, all on the phone.
 */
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

const ON_KEY = 'hsl-graph-on';
const VEC_KEY = 'hsl-graph-vectors';
const gkey = (id: string) => `hsl-graph-${id}`;
const DIM = 128;
const EMBED_URL = 'https://huggingface.co/litert-community/embeddinggemma-2-text-270m-litert-lm/resolve/main/embeddinggemma-2-text-270m.litertlm';

type State = { on: boolean; vectors: boolean; embedStatus: 'off' | 'downloading' | 'ready' | 'error'; progress: number; person: string; graph: Graph; busy: boolean };
let state: State = { on: true, vectors: false, embedStatus: 'off', progress: 0, person: '', graph: { nodes: [], edges: [], chunks: [] }, busy: false };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};

AsyncStorage.multiGet([ON_KEY, VEC_KEY])
  .then(([[, on], [, vec]]) => {
    set({ on: on !== '0', vectors: vec === '1' });
  })
  .catch(() => {});

export function useGraph() {
  return useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => {
        subs.delete(l);
      };
    },
    () => state,
  );
}
export const graphOn = () => state.on;

async function load(id = activeId()): Promise<Graph> {
  if (state.person === id) return state.graph;
  const s = await AsyncStorage.getItem(gkey(id)).catch(() => null);
  const graph: Graph = s ? JSON.parse(s) : { nodes: [], edges: [], chunks: [] };
  set({ person: id, graph });
  return graph;
}
export const loadGraph = load;

async function save(g: Graph, id = activeId()) {
  set({ person: id, graph: { ...g } });
  await AsyncStorage.setItem(gkey(id), JSON.stringify(g)).catch(() => {});
}

export async function setGraphOn(on: boolean) {
  set({ on });
  await AsyncStorage.setItem(ON_KEY, on ? '1' : '0');
}

export async function clearGraph(id = activeId()) {
  await save({ nodes: [], edges: [], chunks: [] }, id);
}

// ---------- Smarter search (EmbeddingGemma on the phone) ----------
let embedder: any = null;

export async function setVectors(on: boolean) {
  set({ vectors: on });
  await AsyncStorage.setItem(VEC_KEY, on ? '1' : '0');
  if (!on) return unloadEmbedder();
  if (!(await ensureEmbedder())) return;
  // Give older notes vectors, a few at a time.
  const g = await load();
  const missing = g.chunks.filter((c) => !c.vec);
  for (const c of missing) c.vec = await vec(docText(c));
  if (missing.length) await save(g);
}

let unloadTimer: ReturnType<typeof setTimeout> | null = null;
function unloadEmbedder() {
  try {
    embedder?.close?.();
  } catch {}
  embedder = null;
  if (state.embedStatus === 'ready') set({ embedStatus: 'off' });
}

/**
 * The search model is loaded only while it's being used and freed a minute later,
 * so it never takes memory from the main AI or slows the phone down.
 */
let loading: Promise<boolean> | null = null;
async function ensureEmbedder(): Promise<boolean> {
  const L = aiLib();
  if (!L?.createEmbedder || !state.vectors) return false;
  if (unloadTimer) clearTimeout(unloadTimer);
  unloadTimer = setTimeout(unloadEmbedder, 60_000);
  if (embedder) return true;
  if (!loading)
    loading = (async () => {
      try {
        const first = (await AsyncStorage.getItem('hsl-graph-embed-ready')) !== '1';
        if (first) set({ embedStatus: 'downloading', progress: 0 });
        const e = L.createEmbedder();
        await e.loadModel(EMBED_URL, { backend: 'cpu' }, (p: number) => first && set({ progress: p }));
        embedder = e;
        await AsyncStorage.setItem('hsl-graph-embed-ready', '1');
        set({ embedStatus: 'ready' });
        return true;
      } catch {
        set({ embedStatus: 'error' });
        return false;
      } finally {
        loading = null;
      }
    })();
  return loading;
}
export const embedSupported = () => !!aiLib()?.createEmbedder;

const docText = (c: Chunk) => `title: ${c.title || 'none'} | text: ${c.text.slice(0, 1500)}`;
async function vec(text: string): Promise<number[] | undefined> {
  if (!(await ensureEmbedder())) return undefined;
  try {
    const v: Float32Array = await embedder.embed(text, { normalize: true, outputSize: DIM });
    return Array.from(v, (x) => Math.round(x * 1e3) / 1e3);
  } catch {
    return undefined;
  }
}
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);

// ---------- Building the graph ----------
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9áéíóúñü ]/g, ' ').replace(/\s+/g, ' ').trim();
const nodeId = (type: string, name: string) => `${type}:${norm(name)}`;
const TYPES = Object.keys(TYPE_EMOJI) as NodeType[];

function upsertNode(g: Graph, type: string, name: string): GNode | null {
  const n = name?.trim();
  if (!n || n.length > 80) return null;
  const tp = (TYPES.includes(type as NodeType) ? type : 'other') as NodeType;
  const key = norm(n);
  const hit = g.nodes.find((x) => norm(x.name) === key);
  if (hit) {
    if (hit.type === 'other' && tp !== 'other') hit.type = tp;
    return hit;
  }
  const node: GNode = { id: nodeId(tp, n), type: tp, name: n, t: Date.now() };
  g.nodes.push(node);
  return node;
}
function link(g: Graph, a: GNode | null, rel: string, b: GNode | null) {
  if (!a || !b || a.id === b.id || !rel) return;
  const r = rel.trim().toLowerCase().slice(0, 40);
  if (!g.edges.some((e) => e.a === a.id && e.b === b.id && e.rel === r)) g.edges.push({ a: a.id, b: b.id, rel: r, t: Date.now() });
}

type Extract = { entities?: { type: string; name: string }[]; links?: { from: string; rel: string; to: string }[] };

const EXTRACT = `Read the note below about one person's health and list the things in it and how they connect.
${ANY_INPUT_LANGUAGE}
Reply with ONLY JSON: {"entities":[{"type":"condition|medicine|lab|doctor|visit|bill|symptom|goal|insurance|test|place|other","name":"short name, include values for labs like 'A1c 7.2%'"}],
"links":[{"from":"entity name","rel":"treats|prescribed|measures|causes|side effect of|ordered|seen at|billed by|covers|worsens|improves|related to","to":"entity name"}]}
Use at most 15 entities. Only what the note actually says. Never include ID numbers.`;

let queue: Promise<void> = Promise.resolve();

/**
 * Add a note to the graph. Gemma pulls out the things and links in it, in the background,
 * waiting until the AI is free so it never interrupts a conversation.
 */
export function ingest(text: string, source: string, title = '', id = activeId()) {
  if (!state.on || !text?.trim()) return Promise.resolve();
  queue = queue.then(async () => {
    try {
      const g = await load(id);
      const chunk: Chunk = { id: String(Date.now()), t: Date.now(), source, title: title || source, text: text.trim().slice(0, 4000), nodes: [] };
      // With Google chosen, notes are read by Google only if the person allowed both notes and background work;
      // otherwise runAI uses the phone's AI or skips (the note is still saved here, just without links).
      const cloud = usingCloud(aiState());
      if (aiReady(aiState()) && (!cloud || cloudAllows('notes'))) {
        set({ busy: true });
        const raw = await runAI([{ type: 'text', text: `${EXTRACT}\n\nNote (${source}):\n${chunk.text}` }], undefined, undefined, undefined, { tools: false, background: true }).catch(() => '');
        const x = parseJSON<Extract>(raw);
        const byName = new Map<string, GNode>();
        for (const e of x?.entities ?? []) {
          const n = upsertNode(g, e.type, e.name);
          if (n) {
            byName.set(norm(e.name), n);
            chunk.nodes.push(n.id);
          }
        }
        for (const l of x?.links ?? []) link(g, byName.get(norm(l.from)) ?? upsertNode(g, 'other', l.from), l.rel, byName.get(norm(l.to)) ?? upsertNode(g, 'other', l.to));
      }
      chunk.vec = await vec(docText(chunk));
      chunk.nodes = [...new Set(chunk.nodes)];
      g.chunks = [...g.chunks, chunk].slice(-400);
      await save(g, id);
    } finally {
      set({ busy: false });
    }
  });
  return queue;
}

/** Quick, no-AI path for facts that already have a kind (interview answers, saved facts). */
export async function ingestFacts(facts: { kind: string; text: string }[], source: string, id = activeId()) {
  if (!state.on || !facts.length) return;
  const g = await load(id);
  const map: Record<string, NodeType> = { condition: 'condition', med: 'medicine', allergy: 'other', goal: 'goal', insurance: 'insurance', money: 'bill', care: 'doctor', symptom: 'symptom' };
  const ids: string[] = [];
  for (const f of facts) {
    const n = upsertNode(g, map[f.kind] ?? 'other', f.text.split(/[·,.(]/)[0]);
    if (n) ids.push(n.id);
  }
  g.chunks = [...g.chunks, { id: String(Date.now()), t: Date.now(), source, title: source, text: facts.map((f) => `${f.kind}: ${f.text}`).join('\n'), nodes: ids, vec: await vec(facts.map((f) => f.text).join('; ')) }].slice(-400);
  await save(g, id);
}

// ---------- Asking the graph ----------
const words = (q: string) => norm(q).split(' ').filter((w) => w.length >= 3);

/** What the graph knows that bears on this question, as a few lines for the AI. '' when nothing fits. */
export async function graphContext(query: string, id = activeId()): Promise<string> {
  if (!state.on) return '';
  // Visit notes, translations and scans go to Google only if the person allowed it.
  if (usingCloud(aiState()) && !cloudAllows('notes')) return '';
  const g = await load(id);
  if (!g.nodes.length && !g.chunks.length) return '';
  const q = norm(query);
  const qw = new Set(words(query));

  // 1. Seed nodes named in the question.
  const seeds = new Set(
    g.nodes
      .filter((n) => {
        const nn = norm(n.name);
        return q.includes(nn) || words(n.name).some((w) => qw.has(w) && w.length >= 4);
      })
      .map((n) => n.id),
  );

  // 2. Passages: by meaning if smarter search is on, else by shared words.
  let ranked: Chunk[];
  const qv = state.vectors ? await vec(`task: search result | query: ${query}`) : undefined;
  if (qv) ranked = g.chunks.filter((c) => c.vec).map((c) => ({ c, s: dot(qv, c.vec!) })).filter((x) => x.s > 0.35).sort((a, b) => b.s - a.s).map((x) => x.c);
  else
    ranked = g.chunks
      .map((c) => ({ c, s: words(c.text).filter((w) => qw.has(w)).length + c.nodes.filter((n) => seeds.has(n)).length * 2 }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || b.c.t - a.c.t)
      .map((x) => x.c);
  const top = ranked.slice(0, 3);
  top.forEach((c) => c.nodes.slice(0, 4).forEach((n) => seeds.add(n)));
  if (!seeds.size && !top.length) return '';

  // 3. Follow links one step out.
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const edges = g.edges.filter((e) => seeds.has(e.a) || seeds.has(e.b)).slice(-25);
  const label = (id2: string) => {
    const n = byId.get(id2);
    return n ? `${n.name} (${n.type})` : id2;
  };
  const out: string[] = [];
  if (edges.length) out.push('Connected facts from their health history:', ...edges.map((e) => `- ${label(e.a)} ${e.rel} ${label(e.b)}`));
  else if (seeds.size) out.push('Related things in their health history: ' + [...seeds].slice(0, 10).map(label).join(', '));
  if (top.length)
    out.push(
      'Relevant notes:',
      ...top.map((c) => `- [${new Date(c.t).toLocaleDateString()}, ${c.source}] ${c.text.replace(/\s+/g, ' ').slice(0, 450)}`),
    );
  return out.join('\n');
}

/** Everything linked to one node, for the graph screen. */
export function neighbors(g: Graph, id: string) {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  return g.edges
    .filter((e) => e.a === id || e.b === id)
    .map((e) => ({ rel: e.rel, out: e.a === id, other: byId.get(e.a === id ? e.b : e.a) }))
    .filter((x) => !!x.other);
}

export async function removeNode(id: string) {
  const g = await load();
  g.nodes = g.nodes.filter((n) => n.id !== id);
  g.edges = g.edges.filter((e) => e.a !== id && e.b !== id);
  g.chunks.forEach((c) => (c.nodes = c.nodes.filter((n) => n !== id)));
  await save(g);
}
