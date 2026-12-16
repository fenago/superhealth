/**
 * Graph screens: loading what each screen shows through GraphQuery (use-graph.ts), and the taps that open
 * a thing's page, a record or a document at a passage. React hooks only; the reasoning is in pure.ts.
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';

import type { Cite } from '@/lib/graph';
import type { GNode, IsoDay } from '@/lib/pocket-graph/core/model';
import type { Ask, Series } from '@/lib/pocket-graph/core/query';
import type { GroupSummary } from '@/lib/pocket-graph/groups';

import {
  groupConnections,
  isDocument,
  isPossible,
  MENTION_RELS,
  pathsFromLinks,
  rangeOf,
  RECORD_RELS,
  recordRoute,
  rightNow,
  SERIES_KINDS,
  seriesTopicsIn,
  sourceOf,
  thingSource,
  timelineOf,
  type ConnGroup,
  type PathEnd,
  type PathLink,
  type PathStep,
  type RightNow,
  type SourceKind,
  type TimelineEntry,
} from './pure';
import { liveGraph, useGraph, type LiveQuery } from './use-graph';

const today = () => new Date().toISOString().slice(0, 10);

/** Graph screens load again after a fix or a decision anywhere in the app (fix sheet, Check these). */
let graphVersion = 0;
const versionSubs = new Set<() => void>();
export function bumpGraph() {
  graphVersion += 1;
  versionSubs.forEach((f) => f());
}
function useGraphVersion() {
  const [v, setV] = useState(graphVersion);
  useEffect(() => {
    const f = () => setV(graphVersion);
    versionSubs.add(f);
    return () => {
      versionSubs.delete(f);
    };
  }, []);
  return v;
}

/**
 * The things the passages of some documents name, most named first: a document's "is about"
 * (pg_mentions; there are no mention links in the graph).
 */
async function thingsNamedBy(q: LiveQuery, ask: Ask, docIds: readonly string[]): Promise<Map<string, { node: GNode; count: number }[]>> {
  const out = new Map<string, { node: GNode; count: number }[]>();
  if (!docIds.length) return out;
  const ps = await q.passagesOf(docIds, { own: true, mentions: false }, ask).catch(() => []);
  const docOf = new Map(ps.map((p) => [p.passage.id, p.of]));
  const named = ps.length ? await q.namedIn([...docOf.keys()], { layer: 'thing' }, ask).catch(() => []) : [];
  const count = new Map<string, Map<string, { node: GNode; count: number }>>();
  for (const m of named) {
    if (m.node.kind === 'topic') continue;
    const doc = docOf.get(m.passage_id);
    if (!doc) continue;
    const per = count.get(doc) ?? new Map();
    const c = per.get(m.node.id) ?? { node: m.node, count: 0 };
    c.count += 1;
    per.set(m.node.id, c);
    count.set(doc, per);
  }
  for (const [doc, per] of count) out.set(doc, [...per.values()].sort((a, b) => b.count - a.count));
  return out;
}
/** About 160 characters of a passage around the words that name the thing. */
const around = (text: string, quote: string) => {
  const at = quote ? Math.max(0, text.toLowerCase().indexOf(quote.toLowerCase())) : 0;
  const s = Math.max(0, at - 60);
  return `${s > 0 ? '…' : ''}${text.slice(s, s + 160).replace(/\s+/g, ' ').trim()}${s + 160 < text.length ? '…' : ''}`;
};

// ---------------------------------------------------------------- taps

/** Open a thing's (or a document's) page, inside the tab you're on. */
export function openThing(id: string) {
  router.push({ pathname: '/thing/[id]', params: { id } } as never);
}

/** Open a record where it lives (a lab result on its report, a document at the passage). */
export function openRecord(n: Pick<GNode, 'id' | 'key' | 'props'>, passage?: string | null) {
  const r = recordRoute(n, passage);
  if (r) router.push(r as never);
}

// ---------------------------------------------------------------- "Fix this"

/** What "Fix this" is about: a thing, a record or a link. */
export type FixTarget = { type: 'node' | 'edge'; id: string; name: string };
type FixHandler = (t: FixTarget) => void;
const fixHandlers = new Set<FixHandler>();
/**
 * The fix sheet (graph-fix-sheet.tsx, WP8) registers here to be opened by "Fix this" on a thing page.
 * Returns: stop listening. With no sheet registered, the page says fixing is coming soon.
 */
export function onFixRequest(fn: FixHandler): () => void {
  fixHandlers.add(fn);
  return () => fixHandlers.delete(fn);
}
/** Ask the fix sheet to open. False when none is registered yet. */
export function requestFix(t: FixTarget): boolean {
  fixHandlers.forEach((f) => f(t));
  return fixHandlers.size > 0;
}

// ---------------------------------------------------------------- loading

/** Run an async load when its inputs change; stale results are dropped. */
function useLoad<T>(key: string, load: () => Promise<T>): { data: T | null; loading: boolean; error: string | null } {
  const [st, setSt] = useState<{ key: string; data: T | null; error: string | null }>({ key: '', data: null, error: null });
  useEffect(() => {
    let live = true;
    load()
      .then((data) => live && setSt({ key, data, error: null }))
      .catch((e) => live && setSt({ key, data: null, error: e instanceof Error ? e.message : String(e) }));
    return () => {
      live = false;
    };
    // `key` names every input of `load`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { data: st.key === key ? st.data : null, loading: st.key !== key, error: st.key === key ? st.error : null };
}

// ---------------------------------------------------------------- a thing's page

export type DocMention = { node: GNode; passage: string | null; quote: string | null; day: IsoDay | null; count: number };
export type ThingPageData = {
  node: GNode;
  source: SourceKind | null;
  records: GNode[];
  connections: ConnGroup[];
  timeline: TimelineEntry[];
  docs: DocMention[];
  series: Series | null;
  range: [number, number] | null;
  now: RightNow;
};

async function loadThing(q: LiveQuery, ask: Ask, id: string): Promise<ThingPageData | null> {
  const node = await q.node(id, ask);
  if (!node) return null;
  const steps = await q.neighbors(id, { dir: 'both', limit: 400 }, ask);
  const records = steps.filter((s) => RECORD_RELS.has(s.edge.rel) && s.node.layer === 'record').map((s) => s.node);
  const docs: DocMention[] = [];
  if (!isDocument(node)) {
    // The documents whose words name this thing: one row per document, its newest passage quoted.
    const ms = await q.passagesOf(id, { own: false, mentions: true, docOnly: true, mentionLimit: 60, nodes: [node] }, ask).catch(() => []);
    const bySource = new Map<string, typeof ms>();
    for (const m of ms) bySource.set(m.passage.source_id, [...(bySource.get(m.passage.source_id) ?? []), m]);
    for (const [src, list] of [...bySource].slice(0, 8)) {
      const doc = await q.node(src, ask);
      if (!doc) continue;
      const first = list[0];
      docs.push({ node: doc, passage: first.passage.id, quote: around(first.passage.text, node.name), day: first.day ?? doc.first_on, count: list.length });
    }
  }
  let series: Series | null = null;
  let range: [number, number] | null = null;
  if (SERIES_KINDS.has(node.kind)) {
    series = await q.series(id, {}, ask);
    // Blood pressure is written "120/80": chart the top number.
    if (series.n < 2 && node.kind === 'vital') {
      const top = await q.series(id, { field: 'systolic' }, ask);
      if (top.n >= 2) series = top;
    }
    const lastId = series.last?.record;
    const last = lastId ? (records.find((r) => r.id === lastId) ?? (await q.node(lastId, ask))) : null;
    range = rangeOf(last?.props);
    if (series.n === 0) series = null;
  }
  return {
    node,
    source: isDocument(node) ? sourceOf(node) : thingSource(node, records),
    records,
    connections: groupConnections(id, steps),
    timeline: timelineOf(id, steps),
    docs,
    series,
    range,
    now: rightNow(node, records, series, today()),
  };
}

/** Everything a thing's page shows. `version` reloads it (after a fix). */
export function useThingPage(id: string, version = 0) {
  const { q, ask } = useGraph();
  const v = useGraphVersion();
  return useLoad(`${ask.scope}|${id}|${version}|${v}`, () => loadThing(q, ask, id));
}

/**
 * The groups a thing is in ("Your diabetes", "Your care team", a year), each with its summary: the facts
 * summary written by code, or the AI summary while it is still fresh (its members unchanged).
 */
export function useThingGroups(id: string) {
  const { ask } = useGraph();
  const v = useGraphVersion();
  return useLoad<GroupSummary[]>(`${ask.scope}|${id}|groups|${v}`, async () => {
    const rt = ask.scope ? await liveGraph(ask.scope) : null;
    if (!rt) return [];
    const { groupsOfThing } = await import('@/lib/health-graph/facts');
    return groupsOfThing(rt, id, ask);
  });
}

// ---------------------------------------------------------------- My Care: things of some kinds

export function useThingsOf(kinds: readonly string[]) {
  const { q, ask } = useGraph();
  return useLoad(`${ask.scope}|${kinds.join(',')}`, async () => {
    const ns = await q.nodes({ layer: 'thing', kind: kinds, state: ['current', 'past'], limit: 500 }, ask);
    return [...ns].sort((a, b) => Number(a.state !== 'current') - Number(b.state !== 'current') || a.name.localeCompare(b.name));
  });
}

// ---------------------------------------------------------------- Search: which thing each hit belongs to

/**
 * For search hits (record refs like 'medications:7f3a' or 'documents:9c1e'): the thing each belongs to.
 * A record: the thing it is (else the first thing it is about). A document: the thing the search words name,
 * when the document names it; else the thing it names most.
 */
export function useThingsOfRefs(refs: readonly string[], query: string) {
  const { q, ask } = useGraph();
  return useLoad(`${ask.scope}|${query}|${refs.join(',')}`, async () => {
    const out = new Map<string, PathEnd>();
    if (!refs.length) return out;
    const ids = refs.map((r) => `r:${r}`);
    const steps = await q.neighbors(ids, { dir: 'out', rel: ['is', 'about'], layer: 'thing', limit: 4000 }, ask);
    const named = await thingsNamedBy(q, ask, ids.filter((i) => i.startsWith('r:documents:')));
    const asked = query.trim().length >= 2 ? new Set((await q.findByName(query, { layer: 'thing' }, ask)).map((n) => n.id)) : new Set<string>();
    for (const id of ids) {
      const mine = steps.filter((s) => s.from === id && s.node.kind !== 'topic');
      const names = named.get(id) ?? [];
      const pickNode =
        mine.find((s) => s.edge.rel === 'is')?.node ??
        mine.find((s) => asked.has(s.node.id))?.node ??
        names.find((x) => asked.has(x.node.id))?.node ??
        mine.filter((s) => s.edge.rel === 'about')[0]?.node ??
        names[0]?.node;
      const pick = pickNode ? { node: pickNode } : null;
      if (pick) out.set(id.slice(2), { id: pick.node.id, name: pick.node.name, kind: pick.node.kind });
    }
    return out;
  });
}

// ---------------------------------------------------------------- under an Ask answer

export type AnswerTrend = { thing: PathEnd; series: Series; range: [number, number] | null };
export type AnswerGraph = { chains: PathStep[][]; trends: AnswerTrend[] };

/** `fmtDay` turns a day into short words for a source chip ("Mar 2024"). */
async function loadAnswerGraph(q: LiveQuery, ask: Ask, question: string, answer: string, cites: readonly Cite[], fmtDay: (d: IsoDay) => string): Promise<AnswerGraph> {
  // ---- "How we know this": the things the cited records are, and the links between them.
  const recIds = [...new Set(cites.map((c) => `r:${c.ref}`))];
  const citeOf = new Map(cites.map((c) => [c.ref, c]));
  const own = recIds.length ? await q.neighbors(recIds, { dir: 'out', rel: ['is', 'about'], layer: 'thing', limit: 400 }, ask) : [];
  const things = new Map<string, GNode>();
  for (const s of own) if (s.node.kind !== 'topic') things.set(s.node.id, s.node);
  // A cited document adds the things it names most (at most 4), so a visit note can join a medicine to a doctor.
  const named = await thingsNamedBy(q, ask, recIds.filter((i) => i.startsWith('r:documents:')));
  const most = [...named.values()].flat().sort((a, b) => b.count - a.count);
  for (const x of most.slice(0, 4)) things.set(x.node.id, x.node);
  const links: PathLink[] = [];
  if (things.size) {
    const out = await q.neighbors([...things.keys()], { dir: 'out', layer: 'thing', ended: 'include', limit: 400 }, ask);
    const real = out.filter((s) => !RECORD_RELS.has(s.edge.rel) && !MENTION_RELS.has(s.edge.rel) && s.node.kind !== 'topic');
    let use = real.filter((s) => things.has(s.node.id));
    // One cited thing alone: show its own strongest confirmed links (at most 3).
    if (!use.length) use = real.filter((s) => !s.edge.suggested).sort((a, b) => b.edge.confidence - a.edge.confidence).slice(0, 3);
    for (const s of use.slice(0, 10)) {
      const a = things.get(s.from) ?? (await q.node(s.from, ask));
      if (!a) continue;
      // The source chip: the cited record that shows this link, else the record it came from.
      const ref = /^record:(.+)$/.exec(s.edge.origin)?.[1];
      const cite = ref ? citeOf.get(ref) : undefined;
      let source: PathLink['source'] = null;
      if (cite) source = { label: cite.label + (cite.source ? ` · ${cite.source}` : ''), route: cite.route };
      else if (ref) {
        const rec = await q.node(`r:${ref}`, ask);
        if (rec) source = { label: rec.name + (rec.first_on ? ` · ${fmtDay(rec.first_on)}` : ''), route: recordRoute(rec) };
      }
      links.push({ a: { id: a.id, name: a.name, kind: a.kind, possible: isPossible(a) || undefined }, rel: s.edge.rel, b: { id: s.node.id, name: s.node.name, kind: s.node.kind, possible: isPossible(s.node) || undefined }, day: s.edge.valid_from, source });
    }
  }
  const chains = pathsFromLinks(links, { start: [...things.keys()] });

  // ---- Trend charts: a series the question (else the answer) is about.
  let topics = seriesTopicsIn(question);
  if (!topics.length) topics = seriesTopicsIn(answer);
  const trends: AnswerTrend[] = [];
  for (const t of topics) {
    let thing: GNode | null = null;
    for (const name of t.names) {
      thing = (await q.findByName(name, { layer: 'thing', kind: ['lab_test', 'vital'] }, ask)).find((n) => n.state !== 'mentioned') ?? null;
      if (thing) break;
    }
    if (!thing || trends.some((x) => x.thing.id === thing!.id)) continue;
    let series = await q.series(thing.id, { field: t.field }, ask);
    if (series.n < 2 && t.field !== 'value') series = await q.series(thing.id, {}, ask);
    if (series.n < 2) continue;
    const last = series.last ? await q.node(series.last.record, ask) : null;
    trends.push({ thing: { id: thing.id, name: thing.name, kind: thing.kind }, series, range: rangeOf(last?.props) });
  }
  return { chains, trends };
}

/** The path picture and trend charts under one Ask answer. Loads once per answer. */
export function useAnswerGraph(question: string, answer: string, cites: readonly Cite[], fmtDay: (d: IsoDay) => string) {
  const { q, ask } = useGraph();
  return useLoad(`${ask.scope}|${question}|${answer.length}|${cites.map((c) => c.ref).join(',')}`, () => loadAnswerGraph(q, ask, question, answer, cites, fmtDay));
}
