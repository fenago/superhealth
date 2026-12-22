/**
 * The person's health graph for Ask, Search, the health map and Deep memory (graph-db-v3.md §1d, WP6).
 *
 * Everything reads the one graph (pocket-graph, pg_* tables) through the query layer and the knowledge base
 * search (kb/search.ts, which ranks passages over the same tables):
 * - `askContext` (Ask): search + code facts and cards (health-graph/facts.ts) + a group summary for big-picture
 *   questions, numbered once for citations.
 * - `searchHealth` (Search): the search's hits, labels from record nodes, every document that says the words.
 * - `mapData` (health map): the records as dots and the graph's links between them.
 *
 * Privacy (sensitive-cloud.ts, consent.ts): with a cloud AI, private rows, things and passages are dropped in the
 * query itself (audience 'cloud'), and every line of the prompt is checked again (facts.ts scrubPrivate).
 * Documents, notes and chat summaries (and the passages that prove a link) go to a cloud model only with the
 * "notes" consent. A question about someone else is never answered from the asker's rows.
 */
import { benchSwitches } from '@/lib/bench-switches';
import { reasonsSaid, thingCards } from '@/lib/health-graph/cards';
import AsyncStorage from '@/lib/store';
import { useSyncExternalStore } from 'react';

import { aiState, usingCloud } from '@/lib/ai';
import { audienceFor, hideSensitiveFor } from '@/lib/sensitive-cloud';
import { cloudAllows } from '@/lib/consent';
import { activeId, peopleNow } from '@/lib/people';
import { ingestNote } from '@/lib/graph/builder';
import { deviceEmbedder, embedderDownloaded, embedderSupported, onEmbedProgress } from '@/lib/graph/device-embedder';
import { buildPoints, type Point, type Snapshot } from '@/lib/graph/points';
import { loadSnapshot } from '@/lib/graph/store';
import { docText, dot, fit, queryText } from '@/lib/graph/vectors';
import { approvedPoints, type Edge } from '@/lib/health-graph/derive';
import { allergyClash, clashRule, type AllergyRow, type Clash } from '@/lib/allergy-check';
import { allergyAsked, labAsked, coverageLine, plainQ, vaccinesNamed, ASKS_COLON, colonScreening, conditionsNamed, ASKS_FILL_COST, fillCosts, medsNamed, medsNowLine, ASKS_OWED, owed, ASKS_UPCOMING, doctorsNamed, goalChecks, upcoming, countAsked, overdueAsked, day, listsShown, isNarrowedList, latestAsked, correctedAsked, trends, background, codeFacts, groupSummary, NOT_COVERED, otherPersonRule, pack, PRIVATE_HIDDEN, profileRule, scrubPrivate, searchAsProfile, whoIsAsked, type Asked, type Card, isWholeHealth, recordsIn, tablesAsked } from '@/lib/health-graph/facts';
import { forgetGraphReady, liveGraph } from '@/lib/graph-ui/use-graph';
import { ensurePersonKb, kbSearch } from '@/lib/kb/phone';
import { kbSources } from '@/lib/kb/answer';
import type { KbResult } from '@/lib/kb/search';
import type { Sql } from '@/lib/pocket-graph/core/sql';
import { parseOrigin } from '@/lib/pocket-graph/core/model';
import type { Ask } from '@/lib/pocket-graph/core/query';
import { bestPerSource, docsMentioning, kbHitsForAi, keepFact, searchWords, SEARCH_PASSAGES } from '@/lib/search-pick';
import { isSensitiveName } from '@/lib/sensitive';
import { SKILLS } from '@/lib/skills';
import { db, now, write } from '@/lib/repo/base';
import { carefulLine, gapLine, learnedWords, noteAsk, repeatGaps, stricterLine, withLearnedWords } from '@/lib/health-graph/self-learn';
import { learnedOrder, readBoosts } from '@/lib/health-graph/answer-feedback';

export type { Card } from '@/lib/health-graph/facts';

export type NodeType = 'condition' | 'medicine' | 'lab' | 'doctor' | 'visit' | 'bill' | 'symptom' | 'goal' | 'insurance' | 'test' | 'place' | 'other';
export type GNode = { id: string; type: NodeType; name: string; t: number };
export type GEdge = { a: string; b: string; rel: string; t: number };
export type Chunk = { id: string; t: number; source: string; title: string; text: string; nodes: string[]; vec?: number[] };
type Graph = { nodes: GNode[]; edges: GEdge[]; chunks: Chunk[] };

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

// ---------- the health map ----------

/** The map's input: the person's records as dots (their own rows, the source of truth) and the graph's links. */
export type MapData = { personId: string; snap: Snapshot; points: Point[]; approved: Point[]; edges: Edge[] };

const BY: Record<string, Edge['by']> = { record: 'db', rule: 'rule', reader: 'db', approved: 'approved', decision: 'person', ai: 'builder' };
const refOfId = (id: string) => (id.startsWith('r:') ? id.slice(2) : id);

/**
 * One person's map: dots from their records, links from the graph (graph-db-v3.md §1d: decisions already
 * applied by the rebuild, so a link the person removed stays gone). Links reach records, documents and the
 * reviewed library; links between things are drawn through their records.
 */
/** What an empty saved list says, for the lists a person asks about by name. */
const EMPTY_SAYS: Partial<Record<string, { text: string; say: string }>> = {
  allergies: { text: 'Their saved allergy list is empty: no allergies (and no medicine side effects) are saved in their records.', say: 'No allergies are saved in your records.' },
  medications: { text: 'Their saved medicine list is empty.', say: 'No medicines are saved in your records.' },
  conditions: { text: 'Their saved list of health conditions is empty.', say: 'No health conditions are saved in your records.' },
  vaccines: { text: 'No vaccines are saved in their records.', say: 'No vaccines are saved in your records.' },
  procedures: { text: 'No surgeries or procedures are saved in their records.', say: 'No surgeries or procedures are saved in your records.' },
};

/** A question about how much of a medicine they take. */
const ASKS_DOSE = /\b(dose|dosage|how much|how many (units|mg|pills|tablets)|strength|mg)\b|\bdosis\b|\bcu[aá]nto\b|\bdoz\b/i;

export async function mapData(person = activeId()): Promise<MapData> {
  const snap = await loadSnapshot(person);
  const points = buildPoints(snap).filter((p) => p.person === person || p.table === 'people');
  const approved = approvedPoints();
  const edges: Edge[] = [];
  const rt = await liveGraph(person);
  if (rt) {
    const ask: Ask = { scope: person, audience: 'device' };
    const ids = points.map((p) => `r:${p.ref}`);
    const steps = await rt.query.neighbors(ids, { dir: 'out', layer: ['record', 'source', 'approved'], limit: 50_000 }, ask).catch(() => []);
    const seen = new Set<string>();
    for (const s of steps) {
      const a = refOfId(s.from);
      const b = refOfId(s.node.id);
      const k = `${a}|${s.edge.rel}|${b}`;
      if (a === b || seen.has(k)) continue;
      seen.add(k);
      const until = s.edge.valid_until ?? undefined;
      edges.push({ a, rel: s.edge.rel, b, by: BY[parseOrigin(s.edge.origin)?.type ?? 'record'] ?? 'db', suggested: s.edge.suggested || undefined, until, rule: s.edge.origin });
    }
  }
  return { personId: person, snap, points, approved, edges };
}

/** The person's graph in the Deep memory screen's shape: their rows as things, links between them, their notes. */
export async function loadGraph(id = activeId()): Promise<Graph> {
  const g = await mapData(id);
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

/** "No" to every link the AI suggested touching these records (decisions: they stay gone after rebuilds, and can be undone). */
async function rejectAiLinks(person: string, refs: readonly string[] | null) {
  const rt = await liveGraph(person);
  if (!rt) return;
  const ask: Ask = { scope: person, audience: 'device' };
  const rows = await rt.sql
    .all<{ a: string; rel: string; b: string }>(
      `SELECT a, rel, b FROM pg_edges WHERE scope = ? AND suggested = 1 AND origin LIKE 'ai:%'${refs ? ` AND (a IN (${refs.map(() => '?').join(',')}) OR b IN (${refs.map(() => '?').join(',')}))` : ''}`,
      person,
      ...(refs ? [...refs.map((r) => `r:${r}`), ...refs.map((r) => `r:${r}`)] : []),
    )
    .catch(() => []);
  if (!rows.length) return;
  const keys = new Map<string, string>();
  const keyOf = async (id: string) => {
    if (!keys.has(id)) keys.set(id, (await rt.query.node(id, ask))?.key ?? '');
    return keys.get(id)!;
  };
  const ds = [];
  for (const r of rows) {
    const a = await keyOf(r.a);
    const b = await keyOf(r.b);
    if (a && b) ds.push({ kind: 'reject' as const, target: { edge: { a, rel: r.rel, b } } });
  }
  if (ds.length) await rt.decisions.decideMany(person, ds, 'person').catch(() => null);
  forgetGraphReady(person);
}

/** Erase this person's notes and say no to the links the AI suggested. Their health records stay. */
export async function clearGraph(id = activeId()) {
  await write(async () => {
    await db().runAsync(`UPDATE documents SET deleted_at = ?, updated_at = ? WHERE person_id = ? AND subkind = 'note' AND deleted_at IS NULL`, now(), now(), id);
  });
  await rejectAiLinks(id, null);
  await loadGraph(id);
}

/** Search by meaning: download EmbeddingGemma 2 (on first use); the knowledge base then adds meaning numbers in the background. */
export async function setVectors(on: boolean) {
  set({ vectors: on });
  await AsyncStorage.setItem(VEC_KEY, on ? '1' : '0');
  if (!on) return;
  const first = !(await embedderDownloaded());
  if (first) set({ embedStatus: 'downloading', progress: 0 });
  onEmbedProgress((p) => first && set({ progress: p }));
  set({ busy: true });
  try {
    await deviceEmbedder();
    const ok = await embedderDownloaded();
    set({ embedStatus: ok ? 'ready' : 'error' });
    if (ok) {
      forgetGraphReady(activeId());
      void ensurePersonKb(activeId()).catch(() => {});
    }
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

/** Facts are saved as rows by memory.ts already; this only brings the graph up to date. */
export async function ingestFacts(_facts: { kind: string; text: string }[], _source: string, id = activeId()) {
  if (!state.on) return;
  forgetGraphReady(id);
  void ensurePersonKb(id).catch(() => {});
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
/** A document opened at one passage (its words highlighted); other records open their screen. */
/** `from: 'search'` labels the highlighted part "Where it says this" instead of "The part the answer came from". */
export const passageRoute = (ref: string, passage: string, from?: 'search'): string | undefined =>
  ref.startsWith('documents:') ? `/document/${ref.split(':')[1]}?passage=${encodeURIComponent(passage)}${from ? `&from=${from}` : ''}` : routeOf(ref);
/** The You screen that shows a record ('medications:7f3a' → '/you/meds'), if there is one. */
export const routeOf = (ref: string): string | undefined => {
  const [table, id] = ref.split(':');
  // A document opens itself, in the app's viewer (PDF, photo or its saved words).
  if (table === 'documents' && id) return `/document/${id}`;
  return SCREEN_OF[table] ? `/you/${SCREEN_OF[table]}` : undefined;
};
export type Cite = { n: number; ref: string; label: string; source?: string; route?: string; card?: Card; /** The exact words in the source (a passage of a document). */ quote?: string; page?: number | null };

// ---------- skills by meaning ----------

let skillVecs: { model: string; ids: string[]; vecs: Float32Array[] } | null = null;
let skillJob: Promise<void> | null = null;
/** The skills closest in meaning to a question (EmbeddingGemma on the phone), for pickSkills. Never waits long. */
async function skillMeaning(question: string): Promise<{ id: string; score: number }[]> {
  if (!state.vectors || !(await embedderDownloaded())) return [];
  const e = await deviceEmbedder().catch(() => null);
  if (!e) return [];
  if (!skillVecs || skillVecs.model !== e.model) {
    skillJob ??= (async () => {
      const ks = SKILLS.filter((k) => !k.parked);
      const vs = await e.embed(ks.map((k) => docText(k.title, k.when)));
      skillVecs = { model: e.model, ids: ks.map((k) => k.id), vecs: vs.map((v) => fit(v, e.dim)) };
    })()
      .catch(() => {})
      .finally(() => (skillJob = null));
    // The first time, the skill numbers are made in the background: this question uses words only.
    await Promise.race([skillJob, new Promise((r) => setTimeout(r, 1500))]);
    if (!skillVecs) return [];
  }
  const sv = skillVecs;
  const qv = fit((await e.embed([queryText(question)]))[0], e.dim);
  return sv.ids
    .map((id, i) => ({ id, score: dot(qv, sv.vecs[i]) }))
    .filter((s) => s.score >= 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

// ---------- Ask ----------

/** How to answer "what is my health situation": the whole picture, then what to do, from the numbered facts. */
const wholeRule = (shown: boolean) =>
  `They asked about their whole health. ${shown ? 'Under your answer the app itself shows their full lists of conditions, medicines, allergies, readings and results, so do NOT list them. ' : ''}Write a short summary, at most 8 bullets, each fact once: one bold sentence on the overall picture, naming what their records list; then "### What stands out": only the latest results or readings marked ABOVE or BELOW the range, with the number, the range and how it changed; then "### Still to do": what is open or due, with its date. End with the one most useful next step. Say "your records list", not "you have". Do not name a condition they have not been told about, and do not say they are fine or in danger.`;

/** Under the answer the app shows the list itself, word for word: a small AI copying a list left a medicine out. */
const LIST_RULE =
  'Under your answer the app itself shows the full list from their records, word for word, so do NOT copy it out. Answer in 2 to 4 short bullets: what the list comes to (for medicines: what they are for, grouped), and anything in it worth asking a pharmacist or doctor about.';

/** A question that leans on the one before ("what should I do first?"): the facts are for both. */
const FOLLOW_UP_RULE =
  'This is a follow-up in a conversation. The facts below are about what they asked before. Answer only the new question, from these facts and the conversation, in a few short lines. Do not repeat the last answer or list everything again.';

/** "What is my health situation" with nothing saved yet. */
const EMPTY_RECORD =
  'They asked about their whole health, and nothing is saved in their record yet. Say that kindly, and say how to start: add their medicines, conditions and allergies, or take a photo of a lab report or a pill bottle. Do not guess anything about their health.';

export type AskContext = { prompt: string; cites: Cite[]; covered: boolean; skills: { id: string; score: number }[]; asked: Asked; clash?: Clash[] };

/** The knowledge base's result with what this audience may not read taken out (links named or proved by private or document passages). */
async function forAudience(kb: KbResult, o: { hide: boolean; notes: boolean; cloud: boolean; isVisible: (id: string) => Promise<boolean> }): Promise<KbResult> {
  const links: KbResult['links'] = [];
  for (const l of kb.links) {
    if (o.cloud && !o.notes && l.proof.some((p) => p.startsWith('documents:') || p.startsWith('r:documents:') || p.startsWith('chat_summaries:'))) continue;
    if (o.hide && (isSensitiveName(l.aName) || isSensitiveName(l.bName) || !(await o.isVisible(l.a)) || !(await o.isVisible(l.b)))) continue;
    links.push(l);
  }
  const hits = o.cloud && !o.notes ? kb.hits.filter((h) => !h.source.startsWith('chat_summaries:')) : kb.hits;
  return { ...kb, hits, links, things: o.hide ? kb.things.filter((t) => !isSensitiveName(t.name)) : kb.things };
}

/**
 * The hits in the learned order (loop 10): the on-phone model's re-rank when it is ready (never waited for: 400 ms at
 * most), then records cited in answers the person rated helpful (or acted on) up, and in "Not right" ones down.
 * The re-rank head reads the words; it does not use a query vector yet (pocket-graph learn/infer.ts rerank), so none is made.
 */
async function learnedHits(sql: Sql, id: string, words: string, hits: KbResult['hits']): Promise<KbResult['hits']> {
  const boosts = await readBoosts(sql, id).catch(() => null);
  const ids = [...new Set(hits.map((h) => `r:${h.source}`))];
  // Loaded only here: the model code stays out of Mac scripts that never re-rank.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { rerankSearch } = require('@/lib/health-graph/learn') as typeof import('@/lib/health-graph/learn');
  const order = await Promise.race([rerankSearch(id, { vector: null, words }, ids).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 400))]);
  return learnedOrder(hits, { order, boosts });
}

/**
 * Ask's context for one question (graph-db-v3.md §1d): the person's records the search found, with facts
 * worked out in code, a group summary for big-picture questions, reviewed background, and passages from
 * their documents, numbered once for citations ([n]) and chips.
 */
export async function askContext(query: string, opts: { id?: string; screen?: string[]; about?: string | null; lists?: boolean } = {}): Promise<AskContext> {
  // A follow-up names nothing itself: the search reads the question it leans on too.
  const about = opts.about?.trim() || '';
  const search = about ? `${about}\n${query}` : query;
  const asker = opts.id ?? activeId();
  const cloud = usingCloud(aiState());
  const skills = await skillMeaning(query).catch(() => []);
  // Whose question is it? Someone with no records here: never the asker's rows.
  // "Is it safe?" after "does my husband take…" is still about him; "and for me?" is not.
  const now = whoIsAsked(query, peopleNow(), asker);
  const asked = about && now.kind === 'self' && !/\b(i|me|my|mi|mis|yo|mwen|m)\b/i.test(query) ? whoIsAsked(about, peopleNow(), asker) : now;
  if (asked.kind === 'other') return { prompt: otherPersonRule(asked.who), cites: [], covered: false, skills, asked };
  const id = asked.kind === 'profile' ? asked.id : asker;
  // Another profile's private results never answer someone else's question.
  const hide = hideSensitiveFor(cloud) || asked.kind === 'profile';
  const ask: Ask = { scope: id, audience: asked.kind === 'profile' ? 'cloud' : audienceFor(cloud) };
  const notes = !cloud || cloudAllows('notes');
  const today = new Date().toISOString().slice(0, 10);
  const rt = await liveGraph(id);
  // In another profile's records, "my son" / "Leo's" is not part of what is asked.
  const own = asked.kind === 'profile' ? searchAsProfile(search, asked.who, asked.name) : search;
  // Loop 4: words this person taught the app ("plaquetas" → "platelets") are searched along with their own.
  const learned = rt && benchSwitches.selfLearn ? await learnedWords(rt.sql, id).catch(() => new Map<string, string>()) : new Map<string, string>();
  let kb0 = await kbSearch(id, withLearnedWords(own, learned), { cloud: hide, k: 12 });
  // "What was it a year before?": the time words alone can narrow the search to nothing; the question it leans on finds the records.
  if (about && !kb0?.hits.length) kb0 = await kbSearch(id, about, { cloud: hide, k: 12 });
  // Loop 10: what this person said about past answers (answer-feedback.ts) and the on-phone model's order re-rank the hits.
  if (rt && benchSwitches.selfLearn && kb0 && kb0.hits.length > 1) kb0 = { ...kb0, hits: await learnedHits(rt.sql, id, own, kb0.hits).catch(() => kb0!.hits) };
  const visible = new Map<string, boolean>();
  const isVisible = async (nid: string) => {
    if (!visible.has(nid)) visible.set(nid, !!(rt && (await rt.query.node(nid, ask))));
    return visible.get(nid)!;
  };
  const kb = kb0 ? await forAudience({ ...kb0, hits: kbHitsForAi(kb0.hits, cloud, notes) }, { hide, notes, cloud, isVisible }) : null;
  const hiddenAsk = hide && isSensitiveName(search);

  // Code facts for what is on screen and the records the search ranked first.
  const recRefs = [...(opts.screen ?? []), ...(kb?.hits ?? []).map((h) => h.source)].filter((r) => !r.startsWith('documents:') && !(cloud && !notes && r.startsWith('chat_summaries:')));
  // "What is my health situation", "what do I take": whole lists, which a word search can't find.
  const whole = isWholeHealth(query);
  const bigPicture = whole || isWholeHealth(about);
  const tables = isWholeHealth(about) && !whole ? tablesAsked(about) : tablesAsked(search);
  const lists = rt && tables.length ? await recordsIn(rt, tables, ask).catch(() => []) : [];
  const order = bigPicture || tables[0] === 'care_orders' ? [...lists, ...recRefs] : [...recRefs.slice(0, 6), ...lists, ...recRefs.slice(6)];
  const facts = rt && benchSwitches.recordFacts ? await codeFacts(rt, order, ask, { today, n0: 1, max: bigPicture ? 40 : lists.length ? 24 : 10 }) : [];
  const named = (kb?.things ?? []).map((t) => t.id);
  const group = rt ? await groupSummary(rt, search, ask, named).catch(() => null) : null;
  const gN = facts.length + 1;
  const bg = rt ? await background(rt, facts.map((f) => f.ref), ask, gN + (group ? 1 : 0)) : [];
  const covered = facts.length > 0 || !!kb?.covered || !!group;
  const cites: Cite[] = facts.map((f) => ({ n: f.n, ref: f.ref, label: f.label, source: f.source, card: f.card, route: routeOf(f.ref) }));
  if (group) cites.push({ n: gN, ref: group.group_id, label: group.title, source: group.kind === 'ai' ? 'summary written on your phone' : 'summary from your records' });
  for (const b of bg) cites.push({ n: b.n, ref: b.ref, label: b.label, source: b.source });
  // A list they asked for that is empty ("what allergies do I have?" with none saved) is an answer, not a miss: the
  // model said it had "no access to their records".
  const emptyList = !covered && !hiddenAsk && rt && tables.length === 1 && !lists.length && EMPTY_SAYS[tables[0]] ? EMPTY_SAYS[tables[0]] : '';
  let prompt = emptyList ? `${emptyList.text}\nYour answer's FIRST sentence must be this, word for word:\n"${emptyList.say}"\n(Their records were searched; this list is simply empty. Do not say you cannot see their records.)` : covered ? pack(facts, bg, { missing: hiddenAsk || bigPicture || about || lists.length ? [] : kb?.missing, hidden: hiddenAsk, group: group ? { n: gN, title: group.title, text: group.text } : null }) : hiddenAsk ? PRIVATE_HIDDEN : whole ? EMPTY_RECORD : NOT_COVERED;
  let soon = '';
  // Loops 5 and 7 (health-graph/self-learn.ts): something asked about again that is still not saved → the answer
  // offers how to add it; a kind of question whose answers kept citing numbers wrong → a stricter rule. Then this
  // question is noted (gaps, and words learned from a reworded question that found what the last one could not).
  if (rt && benchSwitches.selfLearn && !hiddenAsk && !emptyList) {
    const missingNow = bigPicture || about ? [] : (kb?.missing ?? []);
    const again = await repeatGaps(rt.sql, id, missingNow).catch(() => [] as string[]);
    if (again.length) prompt = `${prompt}\n\n${gapLine(again)}`;
    const strict = covered ? await stricterLine(rt.sql, id, query).catch(() => '') : '';
    if (strict) prompt = `${strict}\n\n${prompt}`;
    // Loop 10: a kind of question they keep saying was answered wrong gets a stay-with-the-facts rule.
    const careful = await carefulLine(rt.sql, id, query).catch(() => '');
    if (careful) prompt = `${careful}\n\n${prompt}`;
    await noteAsk(rt.sql, id, { question: query, missing: missingNow, found: covered ? (kb?.things?.[0]?.name ?? null) : null, sensitive: isSensitiveName }).catch(() => {});
  }

  // Fact cards for the things the question names: which is current, what came before, what is still open.
  if (rt && covered && !bigPicture && benchSwitches.cards) {
    const cards = await thingCards(rt, [...(kb?.answers ?? []), ...(kb?.things ?? [])].map((t) => t.id), ask, query, today).catch(() => '');
    if (cards) prompt = `${prompt}\n\n${cards}`;
  }
  if (whole && facts.length) prompt = `${wholeRule(!!opts.lists)}\n\n${prompt}`;
  else if (about && facts.length) prompt = `${FOLLOW_UP_RULE}\n\n${prompt}`;
  else if (opts.lists && facts.length && listsShown(query).length && !isNarrowedList(query)) prompt = `${LIST_RULE}\n\n${prompt}`;
  let clash: Clash[] = [];
  if (benchSwitches.helpers) {
    // A medicine they ask about that shares a family with one they reacted to: said first, in code.
    const allergyRows = rt ? await rt.sql.all<AllergyRow>('SELECT substance, reaction, type FROM allergies WHERE person_id = ? AND deleted_at IS NULL', id).catch(() => [] as AllergyRow[]) : [];
    clash = allergyClash(about ? `${about} ${query}` : query, allergyRows);
    if (clash.length) prompt = `${clashRule(clash)}\n\n${prompt}`;
    // Booked visits after today, and their own goals checked against the latest number.
    // The worked-out answer goes first: below 14 records, the model took a later booking named in one of them.
    // (Put on top at the end, above the trends and other blocks.)
    if (rt && covered && ASKS_UPCOMING.test(about ? `${about} ${query}` : query)) soon = await upcoming(rt, id, today, about ? `${about} ${query}` : query);
    if (rt && covered && !soon) soon = await countAsked(rt, id, about ? `${about} ${query}` : query, today).catch(() => '');
    if (rt && covered && !soon) soon = await overdueAsked(rt, id, query, today).catch(() => '');
    if (covered && !soon) soon = latestAsked(query, facts);
    if (covered && !soon) soon = correctedAsked(query, facts);
    if (rt && ASKS_OWED.test(query)) {
      const money = await owed(rt, id, today).catch(() => '');
      if (money) prompt = `${money}\n\n${prompt}`;
    }
    const cover = rt && covered ? await coverageLine(rt, id, today).catch(() => '') : '';
    if (cover) prompt = `${cover}\n${prompt}`;
    const condSaid = rt ? await conditionsNamed(rt, id, about ? `${about} ${query}` : query, today).catch(() => '') : '';
    if (condSaid) prompt = `${condSaid}\n\n${prompt}`;
    if (rt && ASKS_FILL_COST.test(query)) {
      const fills = await fillCosts(rt, id).catch(() => '');
      if (fills) prompt = `${fills}\n\n${prompt}`;
    }
    const vaxSaid = rt ? await vaccinesNamed(rt, id, about ? `${about} ${query}` : query).catch(() => '') : '';
    if (vaxSaid) prompt = `${vaxSaid}\n\n${prompt}`;
    if (rt && ASKS_COLON.test(plainQ(query))) {
      const colon = await colonScreening(rt, id, today).catch(() => '');
      if (colon) prompt = `${colon}\n\n${prompt}`;
    }
    // A medicine asked about by what it does ("my water pill"): the medicine the graph found first is the one named.
    const firstMed = ASKS_DOSE.test(query) ? facts.find((f) => f.ref.startsWith('medications:')) : undefined;
    const medQ = `${about ? `${about} ` : ''}${query}${firstMed ? ` ${firstMed.text.split(/[,.]/)[0]}` : ''}`;
    const medsSaid = rt ? await medsNamed(rt, id, medQ, today).catch(() => '') : '';
    // "¿Mis plaquetas?", "my last cholesterol": the latest of that test by its code, said first.
    const labSaid = rt ? await labAsked(rt, id, about ? `${about} ${query}` : query).catch(() => '') : '';
    if (labSaid) prompt = `${labSaid}\n\n${prompt}`;
    // "Am I allergic to X?": on their saved list or not, checked in code.
    const allergySaid = rt ? await allergyAsked(rt, id, about ? `${about} ${query}` : query).catch(() => '') : '';
    if (allergySaid) prompt = `${allergySaid}\n\n${prompt}`;
    if (medsSaid) prompt = `${medsSaid}\n\n${prompt}`;
    const docs = rt ? await doctorsNamed(rt, id, about ? `${about} ${query}` : query, today).catch(() => '') : '';
    if (docs) prompt = `${prompt}\n\n${docs}`;
    const goals = rt ? await goalChecks(rt, id, about ? `${about} ${query}` : query).catch(() => '') : '';
    if (goals) prompt = `${goals}\n\n${prompt}`;
  }
  // Today's date, said: the AI gave a visit in October as the "next appointment" in December.
  if (covered) prompt = `Today is ${day(today)}. Dates before today are past; dates after today are still to come.\n\n${prompt}`;
  const moved = rt && facts.length && benchSwitches.helpers ? await trends(rt, facts, ask, query).catch(() => '') : '';
  // "START your answer with this" reads best where it is first seen.
  if (moved) prompt = `${moved}\n\n${prompt}`;
  // "Why": the reason in their own notes, above everything (the model listed numbers and left the note's reason out).
  const why = covered && benchSwitches.helpers && kb ? reasonsSaid(query, kb.hits, [...(kb.things ?? []), ...(kb.answers ?? [])].map((t) => t.name)) : '';
  if (why) prompt = `${why}\n\n${prompt.replace(/; if they ask whether a number is better, worse or changing, START your answer with this\)/, ')')}`;
  if (soon) prompt = `${soon}\n\n${prompt}`;

  // Passages from their documents and records, each cited with its page and exact words. (Their whole health: the lists above are the answer.)
  if (kb?.hits.length && !bigPicture) {
    const n0 = cites.reduce((m, c) => Math.max(m, c.n), 0) + 1;
    const block = kbSources(kb, n0, new Set(cites.map((c) => c.ref)));
    if (block.text) {
      prompt = `${prompt}\n\n${block.text}`.trim();
      for (const c of block.cites)
        cites.push({ n: c.n, ref: c.ref, label: c.title, source: [c.page ? `page ${c.page}` : '', c.date ?? ''].filter(Boolean).join(', ') || undefined, route: passageRoute(c.ref, c.passage), quote: c.quote, page: c.page });
    }
  }
  // An old medicine list quoted and no medicine line from code yet: what they take now and what was stopped, said
  // once. Asked "am I allergic to latex?", the AI listed lisinopril from a 2024 note as a medicine taken now.
  if (rt && ask.scope && /what they took THEN/.test(prompt) && !/Every medicine they take now/.test(prompt)) {
    const nowSaid = await medsNowLine(rt, ask.scope).catch(() => '');
    if (nowSaid) prompt = `${prompt}\n\n${nowSaid}`;
  }
  if (asked.kind === 'profile') prompt = `${profileRule(asked.name, asked.who)}\n\n${prompt}`;
  else if ('family' in asked && asked.family) prompt = `The question is about their ${asked.family}, as their family history. Answer only from the "Family history" lines in their records. Never use their own conditions, medicines or results as their ${asked.family}'s. If the family history does not say, say so.\n\n${prompt}`;
  else if ('mentions' in asked && asked.mentions) prompt = `${prompt}\n\nThe question also names ${asked.mentions}. These records are the asker's own, not ${asked.mentions}'s: never say ${asked.mentions} has, takes or was told anything from them.`;
  // The last guard: no line names a private thing (by the words, or by the name of a private node of theirs).
  if (hide && rt) {
    const priv = await rt.sql.all<{ name: string }>("SELECT DISTINCT name FROM pg_nodes WHERE scope = ? AND sensitive = 1 AND layer IN ('thing', 'record')", id).catch(() => []);
    prompt = scrubPrivate(prompt, true, priv.map((p) => p.name));
  } else if (hide) prompt = scrubPrivate(prompt, true);
  return { prompt, cites, covered: covered || !!kb?.covered, skills, asked, clash };
}

/**
 * An answer straight from the saved records, with no AI: the lists the question asks to see, or the records a
 * search finds. Used when the AI is off or fails, so the chat is never a dead end. Private items are counted,
 * not listed. Read on the phone only.
 */
export type RecordsAnswer = { whole: boolean; groups: { table: string; items: { ref: string; label: string; suggested: boolean; on?: string }[] }[]; hidden: number; other?: string };
export async function recordsAnswer(query: string, id = activeId(), about: string | null = null): Promise<RecordsAnswer> {
  const asked = whoIsAsked(query, peopleNow(), id);
  if (asked.kind === 'other') return { whole: false, groups: [], hidden: 0, other: asked.who };
  const scope = asked.kind === 'profile' ? asked.id : id;
  const rt = await liveGraph(scope);
  if (!rt) return { whole: false, groups: [], hidden: 0 };
  const ask: Ask = { scope, audience: 'device' };
  const search = about ? `${about}\n${query}` : query;
  const tables = isWholeHealth(about ?? '') ? tablesAsked(about!) : tablesAsked(search);
  const refs = tables.length ? await recordsIn(rt, tables, ask) : ((await kbSearch(scope, search, { k: 8 }))?.hits ?? []).map((h) => h.source).filter((r) => SCREEN_OF[r.split(':')[0]] && !r.startsWith('documents:'));
  const groups: RecordsAnswer['groups'] = [];
  let hidden = 0;
  for (const ref of [...new Set(refs)]) {
    const n = await rt.query.node(`r:${ref}`, ask);
    if (!n) continue;
    if (n.sensitive || isSensitiveName(n.name)) {
      hidden++;
      continue;
    }
    const table = ref.split(':')[0];
    let g = groups.find((x) => x.table === table);
    if (!g) groups.push((g = { table, items: [] }));
    g.items.push({ ref, label: n.name, suggested: n.suggested, on: n.last_on ?? n.first_on ?? '' });
  }
  // Found by a search: results and visits newest first.
  if (!tables.length) for (const g of groups) if (g.table === 'lab_results' || g.table === 'vitals' || g.table === 'visit_summaries') g.items.sort((a, b) => (b.on ?? '').localeCompare(a.on ?? ''));
  return { whole: isWholeHealth(query), groups, hidden };
}

/** The older name of askContext (one release). */
export const graphAsk = askContext;

// ---------- Search ----------

/** One record found by Search (searchHealth): what it is, where it came from, where it opens. */
export type HealthHit = { ref: string; kind: string; label: string; source?: string; route?: string; suggested: boolean; snippet?: string };

/** An FTS5 match for every word of a search (each a prefix). */
const ftsAll = (words: readonly string[]) =>
  words
    .map((w) => w.replace(/["*]/g, ''))
    .filter(Boolean)
    .map((w) => `"${w}"*`)
    .join(' AND ');

/**
 * Search your health: your own records for a few words, with no answering AI. Nothing leaves the phone.
 * The knowledge base's hits first (it already ranks words, things, links and meaning), the best one per
 * document; then the records of the things the words name; then every other document that says the words.
 * `meaning` says whether EmbeddingGemma was used (false: words only, until it is downloaded).
 */
export async function searchHealth(query: string, id = activeId()): Promise<{ hits: HealthHit[]; meaning: boolean }> {
  const q = query.trim();
  if (q.length < 2) return { hits: [], meaning: false };
  const rt = await liveGraph(id);
  const ask: Ask = { scope: id, audience: 'device' };
  const seen = new Set<string>();
  const hits: HealthHit[] = [];
  const nodeOf = async (ref: string) => (rt ? await rt.query.node(`r:${ref}`, ask).catch(() => null) : null);
  const kb = await kbSearch(id, q, { k: SEARCH_PASSAGES });
  for (const h of bestPerSource(kb?.hits ?? [])) {
    if (seen.has(h.source)) continue;
    seen.add(h.source);
    const n = await nodeOf(h.source);
    const doc = h.source.startsWith('documents:');
    hits.push({ ref: h.source, kind: n?.kind ?? h.kind, label: n?.name ?? h.title, route: passageRoute(h.source, h.id, 'search'), suggested: !!n?.suggested, snippet: doc ? (h.quote ?? h.text).replace(/\s+/g, ' ').slice(0, 160) : undefined });
  }
  const words = searchWords(q);
  if (rt) {
    // Records of the things the search names (a direct match), real records before things said in chat.
    const things = (kb?.things ?? []).map((t) => t.id);
    if (things.length) {
      const recs = (await rt.query.neighbors(things, { rel: 'is', dir: 'in', layer: 'record', limit: 200 }, ask).catch(() => []))
        .map((s) => s.node)
        .sort((a, b) => Number(a.kind === 'fact' || a.kind === 'chat_summary') - Number(b.kind === 'fact' || b.kind === 'chat_summary') || String(b.first_on ?? '').localeCompare(String(a.first_on ?? '')));
      const started = new Set(recs.map((n) => refOfId(n.id)));
      for (const n of recs) {
        const ref = refOfId(n.id);
        if (seen.has(ref) || !keepFact({ ref, label: n.name }, started, words)) continue;
        seen.add(ref);
        hits.push({ ref, kind: n.kind, label: n.name, route: routeOf(ref), suggested: n.suggested });
      }
    }
    // Every other document that says the words, once each, so a big report can't hide a small one.
    const match = ftsAll(words);
    const ids = match ? await rt.query.textSearch(match, ask, 300).catch(() => [] as string[]) : [];
    const ps = [];
    for (const pid of ids) {
      const p = await rt.query.passage(pid, ask).catch(() => null);
      if (p) ps.push({ id: p.id, parent: refOfId(p.source_id), person: id, text: p.text });
    }
    for (const p of docsMentioning(ps, words, id, seen)) {
      seen.add(p.parent);
      const parent = await nodeOf(p.parent);
      hits.push({ ref: p.parent, kind: parent?.kind ?? 'document', label: parent?.name ?? p.text.slice(0, 80), route: passageRoute(p.parent, p.id, 'search'), suggested: false, snippet: p.text.replace(/\s+/g, ' ').slice(0, 160) });
    }
  }
  return { hits: hits.slice(0, 25), meaning: state.vectors && (await embedderDownloaded()) };
}

/** Ask's context as text, for tools (sensor-tools search_health_history). '' when off or nothing found. */
export async function graphContext(query: string, id = activeId()): Promise<string> {
  if (!state.on) return '';
  const r = await askContext(query, { id });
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

/** "Remove the AI's links" on a map dot: a "no" decision for each link the AI suggested to it (undoable). */
export async function removeNode(id: string) {
  await rejectAiLinks(activeId(), [id]);
  await loadGraph();
}
