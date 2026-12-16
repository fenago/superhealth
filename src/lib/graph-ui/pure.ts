/**
 * Graph screens (graph-db-v3.md WP8): the pure parts. No React, no native modules, so
 * scripts/graph-ui-selftest.ts checks them with bun.
 *
 * - Source labels: where a thing or link came from, in one of five plain labels.
 * - The thing page: connections grouped by link, "Right now", the timeline.
 * - Series: a Series worked out from points (the stand-in's `series`), trend words, the usual range.
 * - "How we know this": cited links turned into short chains of steps.
 * - Search: hits grouped under their thing.
 * - Routes: where a record or document opens.
 *
 * Everything here works on the frozen contract types (pocket-graph/core/model.ts, query.ts).
 */
import type { GEdge, GNode, IsoDay, Prop, Props } from '@/lib/pocket-graph/core/model';
import type { Series, SeriesPoint, Step } from '@/lib/pocket-graph/core/query';

// ---------------------------------------------------------------- kinds

/** Thing kinds that get a page (plus documents, which are source nodes). */
export const THING_KINDS = [
  'medicine',
  'supplement',
  'condition',
  'symptom',
  'allergy',
  'doctor',
  'pharmacy',
  'lab',
  'clinic',
  'lab_test',
  'vital',
  'vaccine',
  'procedure',
  'insurance',
] as const;

/** Kinds whose page shows a trend chart. */
export const SERIES_KINDS = new Set(['lab_test', 'vital']);

/** One emoji per kind (decorative; the words carry the meaning). */
export const KIND_ICON: Record<string, string> = {
  medicine: '💊',
  supplement: '💊',
  condition: '🩺',
  symptom: '🤒',
  allergy: '⚠️',
  doctor: '🧑‍⚕️',
  pharmacy: '🏪',
  lab: '🧪',
  clinic: '🏥',
  lab_test: '🩸',
  vital: '📈',
  vaccine: '💉',
  procedure: '🩹',
  insurance: '🪪',
  document: '📄',
  topic: '📘',
};
export const iconOf = (kind: string) => KIND_ICON[kind] ?? '•';

/** The thing kinds shown under each part of the record in My Care ("Records | Things"). */
export const YOU_KIND_THINGS: Record<string, readonly string[]> = {
  meds: ['medicine', 'supplement'],
  conditions: ['condition', 'symptom'],
  allergies: ['allergy'],
  labs: ['lab_test'],
  contacts: ['doctor', 'pharmacy', 'lab', 'clinic'],
  vaccines: ['vaccine'],
  procedures: ['procedure'],
  vitals: ['vital'],
};

/** Is this node a document (a source node of the documents table)? */
export const isDocument = (n: Pick<GNode, 'layer' | 'key'>) => n.layer === 'source' || n.key.startsWith('documents:');

// ---------------------------------------------------------------- source labels

/** The five plain labels for where something came from. */
export type SourceKind = 'lab' | 'pharmacy' | 'told' | 'ai' | 'confirmed' | 'possible';

type Sourced = { origin: string; suggested: boolean; props?: Props | null };

const str = (p: Prop | undefined) => (typeof p === 'string' ? p.toLowerCase() : '');
const tableOf = (x: Sourced): string => {
  const t = str(x.props?.table);
  if (t) return t;
  const m = /^record:([a-z_]+):/.exec(x.origin);
  return m ? m[1] : '';
};
const LAB_TABLES = new Set(['lab_results', 'lab_reports']);
const TOLD_TABLES = new Set(['facts', 'loose_facts', 'chat_summaries']);
const TOLD_SOURCES = new Set(['typed', 'interview', 'chat']);

/**
 * Where one node or edge came from. Order: not confirmed yet → "AI suggestion"; the person's own decision →
 * "You confirmed"; a pharmacy → "From your pharmacy"; a lab report → "From your lab report"; typed or said →
 * "You told us". Null when none fits (a hospital file, a watch): the page then shows no label rather than a wrong one.
 */
export function sourceOf(x: Sourced): SourceKind | null {
  if (isPossible(x)) return 'possible';
  const status = str(x.props?.status);
  if (x.suggested || status === 'suggested' || status === 'pending') return 'ai';
  const type = x.origin.slice(0, x.origin.indexOf(':'));
  if (type === 'decision' || type === 'ai') return 'confirmed';
  const src = str(x.props?.source);
  const detail = str(x.props?.source_detail);
  if (src === 'pharmacy' || /pharm/.test(detail) || /^reader:[^@]*pharm/.test(x.origin)) return 'pharmacy';
  const table = tableOf(x);
  if (LAB_TABLES.has(table) || /^reader:[^@]*lab/.test(x.origin) || str(x.props?.kind) === 'lab_report') return 'lab';
  if (TOLD_SOURCES.has(src) || TOLD_TABLES.has(table)) return 'told';
  return null;
}

/**
 * A condition only suspected (FHIR provisional or differential: clinical status 'suspected'). Shown as
 * "Possible — not confirmed", never as a diagnosis.
 */
export const isPossible = (x: { props?: Props | null } | null | undefined): boolean => str(x?.props?.clinical_status) === 'suspected';
/** A thing is only possible when it says so, or every record of it that has a status says so. */
export const thingIsPossible = (thing: { props?: Props | null }, records: readonly { props?: Props | null }[]): boolean => {
  if (isPossible(thing)) return true;
  const withStatus = records.filter((r) => str(r.props?.clinical_status));
  return withStatus.length > 0 && withStatus.every(isPossible);
};

const SOURCE_RANK: SourceKind[] = ['lab', 'pharmacy', 'told', 'confirmed', 'ai'];
/** A thing's label from its own records: the most common one (ties: lab, pharmacy, told, confirmed). */
export function thingSource(thing: Sourced, records: Sourced[]): SourceKind | null {
  if (thingIsPossible(thing, records)) return 'possible';
  const n = new Map<SourceKind, number>();
  for (const r of records) {
    const s = sourceOf(r);
    if (s === 'possible') continue;
    if (s) n.set(s, (n.get(s) ?? 0) + 1);
  }
  const confirmed = [...n.entries()].filter(([k]) => k !== 'ai');
  if (!confirmed.length) return n.size || thing.suggested ? 'ai' : sourceOf(thing);
  confirmed.sort((a, b) => b[1] - a[1] || SOURCE_RANK.indexOf(a[0]) - SOURCE_RANK.indexOf(b[0]));
  return confirmed[0][0];
}

// ---------------------------------------------------------------- connections

/** Rels that are not shown as "Connected to" (a record is its thing; co-mention gets its own short group). */
export const RECORD_RELS = new Set(['is', 'about']);
export const MENTION_RELS = new Set(['mentioned with', 'mentions']);
/** Order of groups on a page; the rest follow by name. */
const REL_ORDER = ['prescribed by', 'filled at', 'for', 'monitors', 'checks', 'ordered by', 'tested at', 'done by', 'given at', 'billed to', 'same as'];

export type ConnRow = { node: GNode; edge: GEdge; dir: 'out' | 'in' };
export type ConnGroup = { rel: string; dir: 'out' | 'in'; key: string; rows: ConnRow[] };

/** i18n key part for a rel and direction: ('prescribed by', 'out') → 'out_prescribed_by'. */
export const relKey = (rel: string, dir: 'out' | 'in') => `${dir}_${rel.toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '')}`;

const stillTrue = (e: GEdge) => e.valid_until == null;

/**
 * "Connected to" on a thing page: other things one link away, grouped by link and direction (on a doctor's
 * page, "prescribed by" pointing in is "Medicines they prescribed"). Records are left out. Co-mentions come last
 * as their own group, the 6 strongest; on a document's page, `mentions` lists the things it names (12, most named
 * first). Other rows: still true first, newest first.
 */
export function groupConnections(selfId: string, steps: readonly Step[]): ConnGroup[] {
  const groups = new Map<string, ConnGroup>();
  for (const s of steps) {
    if (s.node.layer !== 'thing' || s.node.id === selfId || RECORD_RELS.has(s.edge.rel)) continue;
    const dir = s.edge.a === selfId ? 'out' : 'in';
    const rel = s.edge.rel;
    const key = rel === 'mentioned with' ? 'both_mentioned_with' : relKey(rel, dir);
    const g = groups.get(key) ?? { rel, dir, key, rows: [] };
    if (!g.rows.some((r) => r.node.id === s.node.id)) g.rows.push({ node: s.node, edge: s.edge, dir });
    groups.set(key, g);
  }
  const out = [...groups.values()];
  for (const g of out) {
    if (MENTION_RELS.has(g.rel)) {
      g.rows.sort((a, b) => b.edge.weight - a.edge.weight || a.node.name.localeCompare(b.node.name));
      g.rows = g.rows.slice(0, g.rel === 'mentioned with' ? 6 : 12);
    } else
      g.rows.sort(
        (a, b) =>
          Number(stillTrue(b.edge)) - Number(stillTrue(a.edge)) ||
          (b.edge.valid_from ?? '').localeCompare(a.edge.valid_from ?? '') ||
          a.node.name.localeCompare(b.node.name),
      );
  }
  const rank = (g: ConnGroup) => (g.rel === 'mentioned with' ? 1000 : REL_ORDER.includes(g.rel) ? REL_ORDER.indexOf(g.rel) : 100);
  return out.sort((a, b) => rank(a) - rank(b) || a.rel.localeCompare(b.rel) || a.dir.localeCompare(b.dir));
}

// ---------------------------------------------------------------- right now

export type LastValue = { text: string; unit: string | null; day: IsoDay | null; record: string | null; outOfRange: boolean | null };
export type RightNow = {
  state: GNode['state'];
  since: IsoDay | null;
  /** The day it stopped ('' unknown day); null while true. */
  ended: IsoDay | '' | null;
  last: LastValue | null;
  nextDue: IsoDay | null;
  /** Only suspected, not confirmed (a condition): "Right now" says "Possible — not confirmed". */
  possible: boolean;
};

const DUE_KEYS = ['next_fill_on', 'next_due_on', 'next_due', 'due_on', 'follow_up_on'];
const num = (p: Prop | undefined): number | null => (typeof p === 'number' && isFinite(p) ? p : typeof p === 'string' && /^-?\d+(\.\d+)?$/.test(p.trim()) ? Number(p) : null);
/** A number as written, without float noise (7.199999 → 7.2). */
export const fmtNum = (v: number) => String(Math.round(v * 1000) / 1000);

/** The "Right now" box: current or stopped, since when, the newest value, and the next day something is due (today or later). */
export function rightNow(node: GNode, records: readonly GNode[], series: Series | null, today: IsoDay): RightNow {
  let last: LastValue | null = null;
  if (series?.last) last = { text: fmtNum(series.last.value), unit: series.last.unit, day: series.last.day, record: series.last.record, outOfRange: series.last.outOfRange };
  else {
    const withValue = records
      .filter((r) => r.props.value_text != null || num(r.props.value) != null)
      .sort((a, b) => (b.first_on ?? '').localeCompare(a.first_on ?? ''));
    const r = withValue[0];
    if (r) {
      const v = num(r.props.value);
      last = { text: typeof r.props.value_text === 'string' && r.props.value_text ? r.props.value_text : fmtNum(v!), unit: typeof r.props.unit === 'string' ? r.props.unit : null, day: r.first_on, record: r.id, outOfRange: null };
    }
  }
  let nextDue: IsoDay | null = null;
  for (const r of [node, ...records])
    for (const k of DUE_KEYS) {
      const d = r.props[k];
      if (typeof d === 'string' && /^\d{4}(-\d{2}){0,2}$/.test(d) && d >= today && (!nextDue || d < nextDue)) nextDue = d;
    }
  return { state: node.state, since: node.first_on, ended: node.ended, last, nextDue, possible: thingIsPossible(node, records) };
}

// ---------------------------------------------------------------- timeline

export type TimelineEntry = {
  day: IsoDay;
  kind: 'record' | 'start' | 'stop';
  /** The record's name, or the other thing's name for a link that started or stopped. */
  label: string;
  /** The record node, or the other thing. */
  id: string;
  rel?: string;
  dir?: 'out' | 'in';
};

/** The timeline: its records by day, and links that started or stopped (with a day), newest first. */
export function timelineOf(selfId: string, steps: readonly Step[], max = 30): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  const seen = new Set<string>();
  const push = (e: TimelineEntry) => {
    const k = `${e.kind}|${e.id}|${e.day}|${e.rel ?? ''}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(e);
  };
  for (const s of steps) {
    if (RECORD_RELS.has(s.edge.rel) && s.node.layer === 'record') {
      const day = s.node.first_on ?? s.node.last_on;
      if (day) push({ day, kind: 'record', label: s.node.name, id: s.node.id });
    } else if (s.node.layer === 'thing' && !MENTION_RELS.has(s.edge.rel) && !RECORD_RELS.has(s.edge.rel)) {
      const dir = s.edge.a === selfId ? 'out' : 'in';
      if (s.edge.valid_from) push({ day: s.edge.valid_from, kind: 'start', label: s.node.name, id: s.node.id, rel: s.edge.rel, dir });
      if (s.edge.valid_until && s.edge.valid_until !== 'ended') push({ day: s.edge.valid_until, kind: 'stop', label: s.node.name, id: s.node.id, rel: s.edge.rel, dir });
    }
  }
  return out.sort((a, b) => b.day.localeCompare(a.day) || a.label.localeCompare(b.label)).slice(0, max);
}

// ---------------------------------------------------------------- series

/** A partial ISO day as a time (missing month/day: the middle of the span). */
export function dayTime(day: IsoDay): number {
  const [y, m, d] = day.split('-');
  return Date.UTC(Number(y), m ? Number(m) - 1 : 6, d ? Number(d) : m ? 15 : 1);
}

/** At most `max` points, both ends kept, evenly picked in between. */
export function downsample<T>(points: readonly T[], max = 24): T[] {
  if (points.length <= max) return [...points];
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(points[Math.round((i * (points.length - 1)) / (max - 1))]);
  return out;
}

function oneUnit(thing: string, field: string, pts: SeriesPoint[]): Series {
  const sorted = [...pts].sort((a, b) => a.day.localeCompare(b.day));
  const n = sorted.length;
  const first = sorted[0] ?? null;
  const last = sorted[n - 1] ?? null;
  let min: SeriesPoint | null = null;
  let max: SeriesPoint | null = null;
  for (const p of sorted) {
    if (!min || p.value < min.value) min = p;
    if (!max || p.value > max.value) max = p;
  }
  let perYear: number | null = null;
  if (n >= 2) {
    const xs = sorted.map((p) => dayTime(p.day) / 86_400_000);
    const mx = xs.reduce((a, b) => a + b, 0) / n;
    const my = sorted.reduce((a, p) => a + p.value, 0) / n;
    let sxy = 0;
    let sxx = 0;
    for (let i = 0; i < n; i++) {
      sxy += (xs[i] - mx) * (sorted[i].value - my);
      sxx += (xs[i] - mx) ** 2;
    }
    perYear = sxx > 0 ? (sxy / sxx) * 365 : null;
  }
  return {
    thing,
    field,
    unit: first?.unit ?? null,
    n,
    first,
    last,
    min,
    max,
    change: first && last && n >= 2 ? last.value - first.value : null,
    perYear,
    outOfRange: sorted.filter((p) => p.outOfRange === true).length,
    points: downsample(sorted, 24),
    others: [],
  };
}

/** A Series from points, as the contract says: units never mixed; the main series is the newest point's unit, the rest are `others`. */
export function seriesFromPoints(thing: string, field: string, pts: readonly SeriesPoint[]): Series {
  const norm = (u: string | null) => (u ?? '').trim().toLowerCase();
  const byUnit = new Map<string, SeriesPoint[]>();
  for (const p of pts) byUnit.set(norm(p.unit), [...(byUnit.get(norm(p.unit)) ?? []), p]);
  if (!byUnit.size) return oneUnit(thing, field, []);
  const newest = [...pts].sort((a, b) => b.day.localeCompare(a.day))[0];
  const main = oneUnit(thing, field, byUnit.get(norm(newest.unit))!);
  main.others = [...byUnit.entries()].filter(([u]) => u !== norm(newest.unit)).map(([, ps]) => oneUnit(thing, field, ps));
  return main;
}

export type TrendWords = { dir: 'up' | 'down' | 'steady'; first: SeriesPoint; last: SeriesPoint; n: number; outOfRange: number };
/** Direction from the first to the newest point (2+ days); within 5% is steady (the same rule as lab-store trendOf). */
export function trendOfSeries(s: Series): TrendWords | null {
  if (!s.first || !s.last || new Set(s.points.map((p) => p.day)).size < 2) return null;
  const a = s.first.value;
  const b = s.last.value;
  const base = Math.max(Math.abs(a), 1e-9);
  const dir = Math.abs(b - a) / base < 0.05 ? 'steady' : b > a ? 'up' : 'down';
  return { dir, first: s.first, last: s.last, n: s.n, outOfRange: s.outOfRange };
}

/** The usual range in a record's props: low/high, ref_low/ref_high, or range text ("4.0-5.6", "<5.7"). */
export function rangeOf(props: Props | null | undefined): [number, number] | null {
  if (!props) return null;
  const lo = num(props.low) ?? num(props.ref_low);
  const hi = num(props.high) ?? num(props.ref_high);
  if (lo != null && hi != null && hi > lo) return [lo, hi];
  if (lo == null && hi != null && hi > 0) return [0, hi];
  const r = typeof props.range === 'string' ? props.range : typeof props.ref_text === 'string' ? props.ref_text : '';
  const two = /(-?\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(-?\d+(?:\.\d+)?)/.exec(r);
  if (two && Number(two[2]) > Number(two[1])) return [Number(two[1]), Number(two[2])];
  const below = /^\s*(?:<|≤|<=)\s*(\d+(?:\.\d+)?)/.exec(r);
  if (below && Number(below[1]) > 0) return [0, Number(below[1])];
  return null;
}

/** Is a value outside its own printed range? Null when there is no range. */
export const outside = (v: number, r: [number, number] | null): boolean | null => (r ? v < r[0] || v > r[1] : null);

/** "120/80" → systolic 120, diastolic 80; a plain number → value. */
export function valueFrom(text: string | number | null | undefined, field: string): number | null {
  if (typeof text === 'number') return field === 'value' && isFinite(text) ? text : null;
  const s = String(text ?? '').trim();
  const bp = /^(\d{2,3})\s*\/\s*(\d{2,3})\b/.exec(s);
  if (bp) return field === 'systolic' ? Number(bp[1]) : field === 'diastolic' ? Number(bp[2]) : null;
  const m = /^[<>≤≥]?\s*(-?\d+(?:[.,]\d+)?)/.exec(s);
  return m && field === 'value' ? Number(m[1].replace(',', '.')) : null;
}

// ---------------------------------------------------------------- series in answers

/** Topics a trend chart fits, the names to look them up by, and the field for blood pressure. */
export type SeriesTopic = { key: string; names: string[]; field: string };
const TOPICS: { key: string; re: RegExp; names: string[]; field?: string }[] = [
  { key: 'a1c', re: /\b(hb)?a1c\b|hemoglobin a1c|glycated|hemoglobina glicosilada|emoglobin a1c/i, names: ['a1c', 'hemoglobin a1c', 'hba1c'] },
  { key: 'bp', re: /blood pressure|\bbp\b|presi[oó]n( arterial)?|tansyon|presyon/i, names: ['blood pressure', 'bp'], field: 'systolic' },
  { key: 'weight', re: /\bweight\b|\bweigh|\bpeso\b|\bpwa\b/i, names: ['weight', 'body weight'] },
  { key: 'ldl', re: /\bldl\b/i, names: ['ldl', 'ldl cholesterol'] },
  { key: 'hdl', re: /\bhdl\b/i, names: ['hdl', 'hdl cholesterol'] },
  { key: 'chol', re: /cholesterol|colesterol|kolestewòl|kolesterol/i, names: ['cholesterol', 'total cholesterol', 'ldl'] },
  { key: 'tg', re: /triglyceride|triglic[eé]ridos|trigliserid/i, names: ['triglycerides'] },
  { key: 'glucose', re: /glucose|blood sugar|az[uú]car en (la )?sangre|glucosa|sik nan san/i, names: ['glucose', 'blood sugar'] },
  { key: 'egfr', re: /\begfr\b|kidney function|funci[oó]n renal/i, names: ['egfr'] },
  { key: 'tsh', re: /\btsh\b|thyroid|tiroides/i, names: ['tsh'] },
  { key: 'psa', re: /\bpsa\b/i, names: ['psa'] },
  { key: 'vitd', re: /vitamin d\b|vitamina d\b/i, names: ['vitamin d'] },
];

/** The series a question or answer is about, in the order named (at most 2, for two small charts). */
export function seriesTopicsIn(text: string): SeriesTopic[] {
  const found: { at: number; t: SeriesTopic }[] = [];
  for (const t of TOPICS) {
    const m = t.re.exec(text);
    if (m) found.push({ at: m.index, t: { key: t.key, names: t.names, field: t.field ?? 'value' } });
  }
  // "LDL cholesterol" names both: keep the more specific one.
  const keys = new Set(found.map((f) => f.t.key));
  return found
    .filter((f) => !(f.t.key === 'chol' && (keys.has('ldl') || keys.has('hdl'))))
    .sort((a, b) => a.at - b.at)
    .map((f) => f.t)
    .slice(0, 2);
}

// ---------------------------------------------------------------- "How we know this"

/** `possible`: a condition only suspected, drawn as "Possible — not confirmed". */
export type PathEnd = { id: string; name: string; kind: string; possible?: boolean };
export type PathSource = { label: string; route?: string };
/** One cited link: a rel b, with the day it held and the source that shows it. */
export type PathLink = { a: PathEnd; rel: string; b: PathEnd; day?: IsoDay | null; source?: PathSource | null };
export type PathStep =
  | { type: 'thing'; id: string; name: string; kind: string; possible?: boolean }
  /** fwd: the thing before it `rel` the thing after it. back: the thing after it `rel` the thing before it. */
  | { type: 'link'; rel: string; dir: 'fwd' | 'back'; day?: IsoDay | null; source?: PathSource | null };

/**
 * Turn the links an answer cited into short chains a person can follow left to right, e.g.
 * Dr. X ← prescribed by ← Januvia → for → Diabetes. Every link is used once; the longest chain comes first,
 * starting at an end (fewest links). A chain keeps the direction most of its links read forward. At most
 * `maxChains` chains of at most `maxNodes` things each (so it fits on a phone).
 */
export function pathsFromLinks(links: readonly PathLink[], opts: { maxNodes?: number; maxChains?: number; start?: readonly string[] } = {}): PathStep[][] {
  const maxNodes = opts.maxNodes ?? 5;
  const maxChains = opts.maxChains ?? 3;
  const uniq = new Map<string, PathLink>();
  for (const l of links) if (l.a.id !== l.b.id && !uniq.has(`${l.a.id}|${l.rel}|${l.b.id}`)) uniq.set(`${l.a.id}|${l.rel}|${l.b.id}`, l);
  const all = [...uniq.values()].slice(0, 16);
  const used = new Set<number>();
  const ends = new Map<string, PathEnd>();
  for (const l of all) ends.set(l.a.id, l.a).set(l.b.id, l.b);
  const free = (id: string) => all.map((l, i) => ({ l, i })).filter(({ l, i }) => !used.has(i) && (l.a.id === id || l.b.id === id));

  const chains: PathStep[][] = [];
  while (chains.length < maxChains && used.size < all.length) {
    const nodes = [...ends.keys()].filter((id) => free(id).length);
    if (!nodes.length) break;
    const startPick = opts.start?.find((id) => free(id).length === 1) ?? nodes.sort((x, y) => free(x).length - free(y).length || x.localeCompare(y))[0];
    // Longest simple path from the start over unused links (the graph is tiny: at most 16 links).
    let best: number[] = [];
    const walk = (at: string, seenNodes: Set<string>, path: number[]) => {
      if (path.length > best.length) best = [...path];
      if (path.length >= maxNodes - 1) return;
      for (const { l, i } of free(at)) {
        if (path.includes(i)) continue;
        const next = l.a.id === at ? l.b.id : l.a.id;
        if (seenNodes.has(next)) continue;
        seenNodes.add(next);
        path.push(i);
        walk(next, seenNodes, path);
        path.pop();
        seenNodes.delete(next);
      }
    };
    walk(startPick, new Set([startPick]), []);
    if (!best.length) break;
    best.forEach((i) => used.add(i));
    // Nodes in order along the path.
    const order = [startPick];
    for (const i of best) order.push(all[i].a.id === order[order.length - 1] ? all[i].b.id : all[i].a.id);
    let seq = best.map((i, k) => ({ l: all[i], fwd: all[i].a.id === order[k] }));
    let ids = order;
    if (seq.filter((s) => !s.fwd).length > seq.filter((s) => s.fwd).length) {
      ids = [...order].reverse();
      seq = [...seq].reverse().map((s) => ({ l: s.l, fwd: !s.fwd }));
    }
    const steps: PathStep[] = [];
    ids.forEach((id, k) => {
      const e = ends.get(id)!;
      steps.push({ type: 'thing', id: e.id, name: e.name, kind: e.kind, ...(e.possible ? { possible: true } : {}) });
      const s = seq[k];
      if (s) steps.push({ type: 'link', rel: s.l.rel, dir: s.fwd ? 'fwd' : 'back', day: s.l.day ?? null, source: s.l.source ?? null });
    });
    chains.push(steps);
  }
  return chains;
}

/** The chain as sentences in the links' true direction, for VoiceOver ("Januvia prescribed by Dr. X."). */
export function chainSentences(steps: readonly PathStep[], relWord: (rel: string) => string): string[] {
  const out: string[] = [];
  for (let i = 1; i < steps.length - 1; i += 2) {
    const l = steps[i];
    const x = steps[i - 1];
    const y = steps[i + 1];
    if (l.type !== 'link' || x.type !== 'thing' || y.type !== 'thing') continue;
    const [a, b] = l.dir === 'fwd' ? [x, y] : [y, x];
    out.push(`${a.name} ${relWord(l.rel)} ${b.name}${l.source?.label ? ` (${l.source.label})` : ''}.`);
  }
  return out;
}

// ---------------------------------------------------------------- search grouped by thing

export type HitGroup<H> = { thing: PathEnd | null; hits: H[] };

/**
 * Search hits grouped under their thing ("Metformin — 12 records"), groups in the order of their best hit.
 * Hits with no thing go last, in one group with thing null.
 */
export function groupHitsByThing<H extends { ref: string }>(hits: readonly H[], thingOf: ReadonlyMap<string, PathEnd>): HitGroup<H>[] {
  const groups = new Map<string, HitGroup<H>>();
  const rest: H[] = [];
  for (const h of hits) {
    const t = thingOf.get(h.ref);
    if (!t) {
      rest.push(h);
      continue;
    }
    const g = groups.get(t.id) ?? { thing: t, hits: [] };
    g.hits.push(h);
    groups.set(t.id, g);
  }
  return [...groups.values(), ...(rest.length ? [{ thing: null, hits: rest }] : [])];
}

// ---------------------------------------------------------------- routes

/** Which part of My Care shows a table's rows (same as graph.ts SCREEN_OF). */
const SCREEN_OF: Record<string, string> = {
  medications: 'meds',
  conditions: 'conditions',
  allergies: 'allergies',
  lab_results: 'labs',
  lab_reports: 'labs',
  care_contacts: 'contacts',
  documents: 'documents',
  visit_summaries: 'visits',
  vaccines: 'vaccines',
  procedures: 'procedures',
  vitals: 'vitals',
};

/** A record node's ref ('medications:7f3a'): from its id ('r:medications:7f3a') or its key. */
export const refOf = (n: Pick<GNode, 'id' | 'key'>) => (n.id.startsWith('r:') ? n.id.slice(2) : n.key);

/**
 * Where a record or document opens: a document in the viewer (at the passage when given), a lab result on its
 * report, anything else on its part of My Care. Undefined when nothing fits.
 */
export function recordRoute(n: Pick<GNode, 'id' | 'key' | 'props'>, passage?: string | null): string | undefined {
  const ref = refOf(n);
  const i = ref.indexOf(':');
  const table = ref.slice(0, i);
  const id = ref.slice(i + 1);
  if (!id) return undefined;
  if (table === 'documents') return `/document/${id}${passage ? `?passage=${encodeURIComponent(passage)}` : ''}`;
  if (table === 'lab_reports') return `/tools/lab-report?id=${encodeURIComponent(id)}`;
  const rep = n.props?.report_id;
  if (table === 'lab_results' && typeof rep === 'string' && rep) return `/tools/lab-report?id=${encodeURIComponent(rep)}`;
  return SCREEN_OF[table] ? `/you/${SCREEN_OF[table]}` : undefined;
}

/** The page of a thing or document. */
export const thingRoute = (id: string) => `/thing/${encodeURIComponent(id)}`;
