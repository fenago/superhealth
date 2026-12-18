/**
 * Graph tools: the ONE adapter between the screens and the graph (graph-db-v3.md §4, §5, WP8).
 *
 * The screens only call `backend` (the `GraphToolsBackend` interface below). It reads and writes the real
 * pocket-graph runtime (health-graph/runtime.ts, through graph-ui/use-graph.ts `liveGraph`):
 * - the graph: pg_nodes / pg_edges of the person (read-only), decisions already applied by the rebuild;
 * - decisions: `decisions.decide / decideMany / undo / list / dormant` (each one rebuilds the person);
 * - history: runs (`history.runs`), `history.undoRun`, decisions, and files added;
 * - "Why is this here?": `query.why`;
 * - "Check these": suggested links (the app's rules and the AI's note links from pg_suggestions, with their
 *   proof), suggested "same as" links (duplicates), suggested things, and pg_quarantine;
 * - the graph doctor: checks over the person's pg_* rows and the app's own rows (records stay the truth).
 *
 * Decisions name things by their stable KEY (GNode.key), never by node id. Private (sensitive) things are
 * checked but never listed. Nothing here sends anything off the phone.
 */
import AsyncStorage from '@/lib/store';
import type { DecideOptions, DecisionBody, DecisionBy, EdgeKey } from '@/lib/pocket-graph/core/decisions';
import type { Why } from '@/lib/pocket-graph/core/history';
import { parseOrigin, type GEdge, type GNode } from '@/lib/pocket-graph/core/model';
import type { Ask } from '@/lib/pocket-graph/core/query';
import { edgeOfRow, nodeOfRow } from '@/lib/pocket-graph/store';
import { graphRuntime, graphSql, type GraphRuntime } from '@/lib/health-graph/runtime';
import { docName, type Row } from '@/lib/graph/points';
import { isHrv } from '@/lib/camera-estimates';
import { forgetGraphReady, liveGraph } from '@/lib/graph-ui/use-graph';
import { kbSearch } from '@/lib/kb/phone';
import { staleNoDoctor } from '@/lib/stale-facts';
import { isNegatedText, keysOf, levelOf, NEGATABLE_KINDS, openItems, OWN_HEALTH_KINDS, POSITIVE_RELS, RELATIVE_OK_RELS, type LiveDecision } from './core';
import { groupOf } from './focus';
import { medCheckItems } from './med-checks';
import type { CheckDef, CheckId, CheckOutcome, Finding, GraphStatus, HistoryEntry, HistoryKind, ReviewItem, ToolEdge, ToolGraph, ToolNode, Words } from './types';

export interface CheckRun {
  run(id: CheckId): Promise<CheckOutcome>;
}

export interface GraphToolsBackend {
  readonly name: 'pocket-graph';
  /** One person's graph as the tools show it (decisions applied by the rebuild; this device only). */
  graph(person: string): Promise<ToolGraph>;
  status(person: string): Promise<Omit<GraphStatus, 'lastChecked'>>;
  /** The rules that must always hold, in the order the doctor runs them. */
  checks(): CheckDef[];
  /** Load once, then run each check (the screen shows "3 of 12" between them). */
  openRun(person: string): Promise<CheckRun>;
  reviewItems(person: string): Promise<ReviewItem[]>;
  /** `o.via: 'bulk'` when one tap answered many ("Accept all"): the learner weighs those answers less. */
  decide(person: string, d: DecisionBody, by?: DecisionBy, o?: DecideOptions): Promise<{ id: string }>;
  /** Several decisions, one rebuild (the doctor's fixes). */
  decideMany(person: string, ds: readonly DecisionBody[], by?: DecisionBy): Promise<{ ids: string[] }>;
  undo(decisionId: string): Promise<void>;
  history(person: string, limit?: number): Promise<HistoryEntry[]>;
  /** Undo everything one run added. `kept`: rows the person changed since, left as they are. */
  undoRun(person: string, runId: string): Promise<{ undone: number; kept: number }>;
  /** `id`: a node id or an edge id (`e:…`). */
  why(person: string, id: string): Promise<{ why: Why; docs: Record<string, string> }>;
  /** The records a thing is made of (for "These are different"). */
  recordsOf(person: string, id: string): Promise<ToolNode[]>;
}

// ---------- change listeners ----------

const subs = new Set<() => void>();
/** Hear decisions and undos (counts on Home and settings refresh). */
export function onGraphToolsChange(f: () => void): () => void {
  subs.add(f);
  return () => subs.delete(f);
}
const changed = (person?: string) => {
  cache.clear();
  forgetGraphReady(person);
  subs.forEach((f) => f());
};

// ---------- the runtime, and the one-time move of the stand-in decisions ----------

const OLD_KEY = 'graph-tools-decisions-v1';
const MOVED_KEY = 'graph-tools-decisions-moved-v1';
type OldDecision = DecisionBody & { id: string; scope: string; seq: number; made_by: string; undone_at: number | null };
let moving: Promise<void> | null = null;

/**
 * Before v3 the tools kept decisions on the phone (AsyncStorage). Once per phone they are replayed into the
 * real decisions log (in their order; undone ones are left out), then the old copy is removed. A decision
 * whose target no longer exists is still saved: it goes dormant and applies again if its target comes back.
 * One that the decisions API refuses (malformed) is counted and dropped.
 */
async function moveOldDecisions(): Promise<void> {
  if ((await AsyncStorage.getItem(MOVED_KEY).catch(() => null)) === '1') return;
  let old: OldDecision[] = [];
  try {
    const s = await AsyncStorage.getItem(OLD_KEY);
    const v = s ? JSON.parse(s) : [];
    old = Array.isArray(v) ? v : [];
  } catch {
    old = [];
  }
  const live = old.filter((d) => !d.undone_at && typeof d.scope === 'string').sort((a, b) => a.seq - b.seq);
  let moved = 0;
  let refused = 0;
  for (const scope of [...new Set(live.map((d) => d.scope))]) {
    const rt = await liveGraph(scope);
    if (!rt) return; // no database (web): try again on the phone
    for (const d of live.filter((x) => x.scope === scope)) {
      const { id: _id, scope: _s, seq: _q, made_by, undone_at: _u, ...rest } = d as OldDecision & Record<string, unknown>;
      void _id;
      void _s;
      void _q;
      void _u;
      const body = rest as unknown as DecisionBody;
      try {
        await rt.decisions.decide(scope, body, made_by === 'check' ? 'check' : 'migrated');
        moved++;
      } catch {
        refused++;
      }
    }
    forgetGraphReady(scope);
  }
  if (__DEV__ && (moved || refused)) console.log(`[graph-tools] moved ${moved} kept decisions into the graph's decisions (${refused} refused)`);
  await AsyncStorage.setItem(MOVED_KEY, '1').catch(() => {});
  await AsyncStorage.removeItem(OLD_KEY).catch(() => {});
}

/** The runtime for a person, after the one-time move. Null on web. */
async function rtFor(person: string): Promise<GraphRuntime | null> {
  moving ??= moveOldDecisions().catch(() => {
    moving = null;
  });
  await moving;
  return liveGraph(person);
}
async function need(person: string): Promise<GraphRuntime> {
  const rt = await rtFor(person);
  if (!rt) throw new Error('needs the phone app');
  return rt;
}
const device = (person: string): Ask => ({ scope: person, audience: 'device' });

// ---------- reading the person's graph ----------

/** Rels left out of the tools' picture: co-mentions (many, weak) and group membership. */
const HIDDEN_RELS = ['mentioned with', 'in group'];

type Loaded = { person: string; nodes: Map<string, GNode>; edges: GEdge[]; at: number };
const cache = new Map<string, Loaded>();

async function readNodes(rt: GraphRuntime, sqlText: string, ...p: (string | number)[]): Promise<GNode[]> {
  return (await rt.sql.all<Record<string, unknown>>(sqlText, ...p)).map(nodeOfRow);
}
/** The person's nodes (all layers but groups) and edges (but co-mentions), plus the approved pages they link to. */
async function load(person: string, fresh = false): Promise<{ rt: GraphRuntime; g: Loaded }> {
  const rt = await need(person);
  const c = cache.get(person);
  if (!fresh && c && Date.now() - c.at < 5_000) return { rt, g: c };
  const nodes = new Map<string, GNode>();
  for (const n of await readNodes(rt, "SELECT * FROM pg_nodes WHERE scope = ? AND layer <> 'group'", person)) nodes.set(n.id, n);
  const edges = (await rt.sql.all<Record<string, unknown>>(`SELECT * FROM pg_edges WHERE scope = ? AND rel NOT IN (${HIDDEN_RELS.map(() => '?').join(',')})`, person, ...HIDDEN_RELS)).map(edgeOfRow);
  const shared = [...new Set(edges.flatMap((e) => [e.a, e.b]).filter((id) => !nodes.has(id)))];
  for (let i = 0; i < shared.length; i += 400) {
    const part = shared.slice(i, i + 400);
    for (const n of await readNodes(rt, `SELECT * FROM pg_nodes WHERE scope IS NULL AND id IN (${part.map(() => '?').join(',')})`, ...part)) nodes.set(n.id, n);
  }
  const g = { person, nodes, edges, at: Date.now() };
  cache.set(person, g);
  return { rt, g };
}

const toNode = (n: GNode): ToolNode => ({
  id: n.id,
  key: n.key,
  layer: n.layer === 'group' ? 'thing' : n.layer,
  kind: n.kind,
  group: n.layer === 'source' ? 'documents' : groupOf(n.kind),
  name: n.name,
  date: n.first_on,
  ended: n.ended === null ? null : n.ended,
  sensitive: n.sensitive,
  suggested: n.suggested,
  person: n.scope,
});
const madeBy = (e: GEdge) => parseOrigin(e.origin)?.type ?? 'rule';
const toEdge = (e: GEdge): ToolEdge => ({ id: e.id, a: e.a, rel: e.rel, b: e.b, from: e.valid_from, until: e.valid_until, suggested: e.suggested, madeBy: madeBy(e) });
/** An edge by its ends' stable keys (what decisions are about). */
const keyOfEdge = (e: Pick<GEdge, 'a' | 'rel' | 'b'>, nodes: Map<string, GNode>): EdgeKey | null => {
  const a = nodes.get(e.a);
  const b = nodes.get(e.b);
  return a && b ? { a: a.key, rel: e.rel, b: b.key } : null;
};
const rejectOf = (e: GEdge, nodes: Map<string, GNode>): DecisionBody | null => {
  const k = keyOfEdge(e, nodes);
  return k ? { kind: 'reject', target: { edge: k } } : null;
};
const isPersonal = (n: GNode | undefined) => !!n && n.scope != null;

// ---------- the doctor's checks ----------

const CHECKS: CheckDef[] = [
  { id: 'proof', rule: 'every link whose rel needs proof has its words' },
  { id: 'orphans', rule: 'no link points at something that is gone' },
  { id: 'cross_person', rule: 'no link joins two people' },
  { id: 'private_cloud', rule: 'private things never reach a cloud AI' },
  { id: 'negated', rule: 'a fact that says "no …" is never a positive link' },
  { id: 'relatives', rule: "a relative's condition is never linked as the person's own" },
  { id: 'dates', rule: 'dates and numbers can be right' },
  { id: 'schema', rule: 'every link fits the rules for what can link to what' },
  { id: 'duplicates', rule: 'the same thing is not saved twice' },
  { id: 'stale', rule: 'facts are not out of date' },
  { id: 'dormant', rule: 'decisions whose target has been gone 180 days or more are listed' },
  { id: 'rebuild', rule: 'rebuilding from the records gives the same graph' },
  { id: 'search', rule: 'search finds things that are saved' },
];
const HARD: ReadonlySet<CheckId> = new Set(['cross_person', 'private_cloud', 'negated', 'relatives', 'rebuild']);
const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const num = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
/** Kinds whose own day may be in the future (an appointment, a due date). */
const FUTURE_OK = new Set(['visit', 'order', 'bill', 'prescription', 'coverage', 'person']);

async function openRun(person: string): Promise<CheckRun> {
  const { rt, g } = await load(person, true);
  const sql = rt.sql;
  const nodes = g.nodes;
  const today = new Date().toISOString().slice(0, 10);
  const shown = (n: GNode | undefined) => !!n && !n.sensitive;
  const item = (id: string) => {
    const n = nodes.get(id);
    return n && shown(n) ? [{ id: n.id, label: n.name }] : [];
  };
  const items = (ids: Iterable<string>) => [...new Set(ids)].flatMap(item).slice(0, 8);
  const fixOf = (xs: (DecisionBody | null)[], safe: boolean): Finding['fix'] => {
    const ds = xs.filter((x): x is DecisionBody => !!x);
    return ds.length ? { decisions: ds, safe } : null;
  };
  const finding = (n: number, o: Partial<Finding> = {}): Finding => ({ n, done: null, items: [], fix: null, show: null, ...o });
  const allEdges = async (where: string, ...p: (string | number)[]) => (await sql.all<Record<string, unknown>>(`SELECT * FROM pg_edges e WHERE e.scope = ? ${where}`, person, ...p)).map(edgeOfRow);

  const run = async (id: CheckId): Promise<Finding[]> => {
    switch (id) {
      case 'proof': {
        // Rels the schema marks proof: 'required' (a "for", a "side effect of", a co-mention…). The person's own
        // decisions and the approved pages are their own proof.
        const need = Object.keys(rt.schema.schema.rels).filter((r) => rt.schema.rel(r)?.proof === 'required');
        if (!need.length) return [finding(0)];
        const bare = await allEdges(
          `AND e.rel IN (${need.map(() => '?').join(',')}) AND e.origin NOT LIKE 'decision:%' AND e.origin NOT LIKE 'approved:%' AND NOT EXISTS (SELECT 1 FROM pg_proof p WHERE p.edge_id = e.id)`,
          ...need,
        );
        // Made by the app or the AI and not confirmed: take it away (undoable). Others: the person looks.
        const guess = bare.filter((e) => e.suggested || /^(ai|rule):/.test(e.origin));
        const rest = bare.filter((e) => !guess.includes(e));
        return [
          finding(guess.length, { items: items(guess.flatMap((e) => [e.a, e.b])), fix: fixOf(guess.map((e) => rejectOf(e, nodes)), true) }),
          finding(rest.length, { items: items(rest.map((e) => e.a)), show: 'thing' }),
        ];
      }
      case 'orphans': {
        // Edges whose end is gone from the graph (a store fault: the next rebuild drops them).
        const gone = await allEdges("AND (NOT EXISTS (SELECT 1 FROM pg_nodes n WHERE n.id = e.a) OR NOT EXISTS (SELECT 1 FROM pg_nodes n WHERE n.id = e.b))");
        // App rows whose saved id points at a row that is gone (a deleted doctor still named as prescriber).
        const FK: [string, string, string][] = [
          ['medications', 'prescriber_id', 'care_contacts'],
          ['medications', 'pharmacy_id', 'care_contacts'],
          ['prescriptions', 'medication_id', 'medications'],
          ['lab_results', 'report_id', 'lab_reports'],
          ['lab_results', 'lab_id', 'care_contacts'],
          ['visit_summaries', 'event_id', 'contact_events'],
        ];
        const broken: string[] = [];
        for (const [t, col, to] of FK) {
          const rows = await sql
            .all<{ id: string }>(`SELECT r.id FROM ${t} r WHERE r.person_id = ? AND r.deleted_at IS NULL AND r.${col} IS NOT NULL AND r.${col} <> '' AND NOT EXISTS (SELECT 1 FROM ${to} x WHERE x.id = r.${col} AND x.deleted_at IS NULL)`, person)
            .catch(() => [] as { id: string }[]);
          for (const r of rows) broken.push(`r:${t}:${r.id}`);
        }
        return [finding(gone.length, { items: items(gone.flatMap((e) => [e.a, e.b])) }), finding(broken.length, { items: items(broken), show: 'thing' })];
      }
      case 'cross_person': {
        const bad = (
          await sql.all<Record<string, unknown>>(
            `SELECT e.* FROM pg_edges e JOIN pg_nodes a ON a.id = e.a JOIN pg_nodes b ON b.id = e.b
             WHERE e.scope = ? AND ((a.scope IS NOT NULL AND a.scope <> e.scope) OR (b.scope IS NOT NULL AND b.scope <> e.scope))`,
            person,
          )
        ).map(edgeOfRow);
        // Keys of the far end are read even though it is another person's (never listed).
        const ends = new Map(nodes);
        const far = [...new Set(bad.flatMap((e) => [e.a, e.b]).filter((x) => !ends.has(x)))];
        for (let i = 0; i < far.length; i += 400) {
          const part = far.slice(i, i + 400);
          for (const n of await readNodes(rt, `SELECT * FROM pg_nodes WHERE id IN (${part.map(() => '?').join(',')})`, ...part)) ends.set(n.id, n);
        }
        return [finding(bad.length, { fix: fixOf(bad.map((e) => rejectOf(e, ends)), true) })];
      }
      case 'private_cloud': {
        // A few private things, searched as a cloud AI would: none may come back.
        const priv = [...nodes.values()].filter((n) => n.sensitive && isPersonal(n) && n.name.length > 2 && (n.layer === 'thing' || n.layer === 'record')).slice(0, 4);
        let leaked = 0;
        let ran = 0;
        for (const n of priv) {
          const r = await kbSearch(person, n.name, { cloud: true, k: 8, waitMs: 3000 });
          if (!r) continue;
          ran++;
          if (r.hits.some((h) => h.sensitive)) leaked++;
        }
        return [finding(leaked, { of: ran })];
      }
      case 'negated': {
        // A record that says "no …" ("No known allergies", "denies chest pain") must never be the person's own
        // condition, symptom or allergy, or the reason for a medicine.
        const bad = g.edges.filter((e) => {
          if (!POSITIVE_RELS.has(e.rel)) return false;
          const a = nodes.get(e.a);
          const b = nodes.get(e.b);
          if (!a || !b) return false;
          const neg = (n: GNode) => n.layer === 'record' && NEGATABLE_KINDS.has(n.kind) && isNegatedText(n.name);
          // A thing that is itself the "no" ("No known allergies") is fine to link to.
          const own = (n: GNode) => OWN_HEALTH_KINDS.has(n.kind) && !isNegatedText(n.name);
          return (neg(a) && own(b)) || (neg(b) && own(a));
        });
        return [finding(bad.length, { items: items(bad.map((e) => e.a)), fix: fixOf(bad.map((e) => rejectOf(e, nodes)), true) })];
      }
      case 'relatives': {
        // A family history (a relative's condition) is its own thing; it is never linked to the person's own
        // conditions, symptoms or allergies, nor "the same as" one.
        const fam = (n: GNode) => n.kind === 'family_history';
        const bad = g.edges.filter((e) => {
          const a = nodes.get(e.a);
          const b = nodes.get(e.b);
          if (!a || !b || !(fam(a) || fam(b))) return false;
          const other = fam(a) ? b : a;
          if (fam(other)) return false;
          if (e.rel === 'same as') return true;
          return !RELATIVE_OK_RELS.has(e.rel) ? OWN_HEALTH_KINDS.has(other.kind) || other.kind === 'medicine' : e.rel === 'is' && OWN_HEALTH_KINDS.has(other.kind);
        });
        return [finding(bad.length, { items: items(bad.map((e) => (fam(nodes.get(e.a)!) ? e.a : e.b))), fix: fixOf(bad.map((e) => rejectOf(e, nodes)), true) })];
      }
      case 'dates': {
        // Values that cannot be right (a typo, a misread photo), on the person's records.
        const bad: string[] = [];
        for (const n of nodes.values()) {
          if (n.layer !== 'record' || !isPersonal(n)) continue;
          if (n.first_on && n.first_on.length === 10 && n.first_on > addDays(today, 1) && !FUTURE_OK.has(n.kind)) bad.push(n.id);
          else if (n.ended && n.first_on && n.ended < n.first_on) bad.push(n.id);
          else if (n.kind === 'lab_result') {
            const v = num(n.props.value);
            if (v != null && v < 0) bad.push(n.id);
            else if (v != null && /\b(a1c|hba1c|hemoglobin a1c)\b/i.test(n.name) && (v < 2 || v > 25)) bad.push(n.id);
          } else if (n.kind === 'vital') {
            const name = n.name.toLowerCase();
            const v = num(n.props.value);
            if (v == null) continue;
            if (/heart rate|pulse/.test(name) && !isHrv(name) && (v < 20 || v > 300)) bad.push(n.id);
            else if (/weight/.test(name) && (v <= 0 || v > 1500)) bad.push(n.id);
            else if (/oxygen|spo2/.test(name) && (v < 50 || v > 100)) bad.push(n.id);
          }
        }
        return [finding(bad.length, { items: items(bad), show: 'thing' })];
      }
      case 'schema': {
        // What the schema refused at the last rebuild (kept aside in pg_quarantine, never saved).
        const q = await sql.all<{ item: string }>('SELECT item FROM pg_quarantine WHERE scope = ?', person).catch(() => [] as { item: string }[]);
        const ids: string[] = [];
        for (const r of q) {
          try {
            const it = JSON.parse(r.item) as Partial<GEdge & GNode>;
            if (it.a) ids.push(it.a);
            else if (it.id) ids.push(it.id);
          } catch {
            // not readable: counted only
          }
        }
        return [finding(q.length, { items: items(ids), show: 'check_these' })];
      }
      case 'duplicates': {
        const same = g.edges.filter((e) => e.rel === 'same as' && e.suggested && shown(nodes.get(e.a)) && shown(nodes.get(e.b)));
        return [finding(same.length, { items: items(same.flatMap((e) => [e.a, e.b])), show: 'check_these' })];
      }
      case 'stale': {
        // Facts that were true once and may not be now (the app's own rows say so).
        const out: string[] = [];
        const hasDoctor = [...nodes.values()].some((n) => n.layer === 'thing' && n.kind === 'doctor' && !n.suggested && n.state !== 'mentioned');
        for (const n of nodes.values()) if (n.layer === 'record' && (n.kind === 'fact' || n.kind === 'chat_summary') && staleNoDoctor(n.name, hasDoctor)) out.push(n.id);
        const q = async (s: string, ...p: string[]) => (await sql.all<{ id: string }>(s, person, ...p).catch(() => [] as { id: string }[])).map((r) => r.id);
        for (const id of await q("SELECT id FROM medications WHERE person_id = ? AND deleted_at IS NULL AND stopped_on IS NOT NULL AND stopped_on <> '' AND taking IN ('yes', 'as_needed')")) out.push(`r:medications:${id}`);
        for (const id of await q("SELECT id FROM care_orders WHERE person_id = ? AND deleted_at IS NULL AND state = 'open' AND due_by IS NOT NULL AND due_by <> '' AND substr(due_by, 1, 10) < ?", addDays(today, -90))) out.push(`r:care_orders:${id}`);
        const ended = await q("SELECT id FROM coverages c WHERE person_id = ? AND deleted_at IS NULL AND end_on IS NOT NULL AND end_on <> '' AND substr(end_on, 1, 10) < ? AND NOT EXISTS (SELECT 1 FROM coverages x WHERE x.person_id = c.person_id AND x.deleted_at IS NULL AND x.id <> c.id AND (x.end_on IS NULL OR x.end_on = '' OR substr(x.end_on, 1, 10) >= ?))", today, today);
        for (const id of ended) out.push(`r:coverages:${id}`);
        return [finding(out.length, { items: items(out), show: 'thing' })];
      }
      case 'dormant': {
        // The person's decisions whose target has been gone for 180 days or more. Listed, never removed: a
        // dormant decision applies again if its target comes back. Each can be undone from Change history.
        const ds = await rt.decisions.dormant(person, 180);
        const keyed = new Map([...nodes.values()].map((n) => [n.key, n]));
        return [
          finding(ds.length, {
            items: ds.slice(0, 8).map((d) => {
              const n = keysOf(d).map((k) => keyed.get(k)).find((x) => x && !x.sensitive);
              const label = n?.name ?? (keysOf(d)[0] ?? '').replace(/^[a-z_]+:/, '');
              return { id: n?.id ?? d.id, label };
            }),
          }),
        ];
      }
      case 'rebuild': {
        // Build again from the same records and decisions: the graph must come out the same.
        const before = new Map((await sql.all<{ id: string; h: string }>('SELECT id, h FROM pg_edges WHERE scope = ?', person)).map((r) => [r.id, r.h]));
        const built = await rt.sync().catch(() => false);
        if (!built) return [finding(0, { of: 0 })];
        const after = new Map((await sql.all<{ id: string; h: string }>('SELECT id, h FROM pg_edges WHERE scope = ?', person)).map((r) => [r.id, r.h]));
        let diff = 0;
        for (const [k, h] of before) if (after.get(k) !== h) diff++;
        for (const k of after.keys()) if (!before.has(k)) diff++;
        cache.delete(person);
        return [finding(diff, { of: before.size })];
      }
      case 'search': {
        // A few saved things, searched by their own name: each should come back in the first 8.
        const pick = [...nodes.values()].filter((n) => n.layer === 'thing' && isPersonal(n) && !n.sensitive && !n.suggested && n.state !== 'mentioned' && ['medicine', 'condition', 'doctor', 'lab_test'].includes(n.kind) && n.name.length > 2);
        const sample = pick.filter((_, i) => i % Math.max(1, Math.floor(pick.length / 5)) === 0).slice(0, 5);
        const missed: string[] = [];
        let ran = 0;
        for (const n of sample) {
          const r = await kbSearch(person, n.name, { k: 8, waitMs: 3000 });
          if (!r) continue;
          ran++;
          const own = new Set(g.edges.filter((e) => e.rel === 'is' && e.b === n.id).map((e) => e.a.slice(2)));
          const word = n.name.toLowerCase().split(/\s+/)[0];
          if (!r.hits.slice(0, 8).some((h) => own.has(h.source) || h.text.toLowerCase().includes(word))) missed.push(n.id);
        }
        return [finding(missed.length, { of: ran, items: items(missed) })];
      }
    }
  };

  return {
    async run(id) {
      const t0 = Date.now();
      try {
        const findings = await run(id);
        return { id, level: levelOf(findings, HARD.has(id)), findings, ms: Date.now() - t0 };
      } catch (e) {
        return { id, level: 'needs_you', findings: [], ms: Date.now() - t0, error: e instanceof Error ? e.message : String(e) };
      }
    },
  };
}

// ---------- Check these ----------

async function docTitles(rt: GraphRuntime, person: string): Promise<Map<string, { title: string; at: number }>> {
  const rows = await rt.sql.all<Row>('SELECT id, title, subkind, kind, created_at, received_at FROM documents WHERE person_id = ? AND deleted_at IS NULL', person).catch(() => [] as Row[]);
  return new Map(rows.map((d) => [String(d.id), { title: docName(d), at: Number(d.received_at ?? d.created_at ?? 0) }]));
}
const dayOf = (ms: number) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');

async function reviewItems(person: string): Promise<ReviewItem[]> {
  const { rt, g } = await load(person);
  const nodes = g.nodes;
  const ask = device(person);
  const docs = await docTitles(rt, person);
  const decided = (await rt.decisions.list(person, { includeUndone: false })) as LiveDecision[];
  const out: ReviewItem[] = [];
  const ok = (n: GNode | undefined): n is GNode => !!n && !n.sensitive && n.kind !== 'person';

  for (const e of g.edges) {
    if (!e.suggested) continue;
    const a = nodes.get(e.a);
    const b = nodes.get(e.b);
    if (!ok(a) || !ok(b)) continue;
    const k: EdgeKey = { a: a.key, rel: e.rel, b: b.key };
    if (e.rel === 'same as') {
      // Possible duplicates: "Are these the same doctor?" Yes joins them (the first keeps its name).
      out.push({
        id: `dup:${e.id}`,
        type: 'duplicate',
        question: { key: 'qSame', vars: { kind: a.kind, a: a.name, b: b.name } },
        source: { key: 'srcApp', vars: { day: '' } },
        why: { key: 'whySame' },
        nodes: [a.id, b.id],
        yes: { kind: 'merge', into: a.key, from: b.key },
        no: { kind: 'reject', target: { edge: k } },
        notMine: null,
        at: e.updated_at,
      });
      continue;
    }
    // A link the app's rules or the AI on the phone suggested (from a visit note: its words are the proof).
    const proof = (await rt.query.proofOf(e.id, ask).catch(() => []))[0];
    const doc = proof ? docs.get(proof.passage.source_id.replace(/^r:documents:/, '')) : undefined;
    const ai = parseOrigin(e.origin)?.type === 'ai';
    const source: Words = doc ? { key: 'srcFile', vars: { file: doc.title, day: dayOf(doc.at) } } : { key: 'srcApp', vars: { day: '' } };
    out.push({
      id: `link:${e.id}`,
      type: ai && doc ? 'visit_link' : 'ai_suggestion',
      question: { key: 'qLink', vars: { a: a.name, rel: e.rel, b: b.name } },
      source,
      why: { key: proof ? 'whyQuote' : 'whyNamed' },
      quote: proof?.quote || undefined,
      nodes: [a.id, b.id],
      yes: { kind: 'confirm', target: { edge: k } },
      no: { kind: 'reject', target: { edge: k } },
      notMine: null,
      at: e.updated_at,
    });
  }
  // Things the app or the AI added that the person hasn't said yes to (a suggested record is asked in "I noticed").
  for (const n of nodes.values()) {
    if (n.layer !== 'thing' || !n.suggested || !ok(n) || !isPersonal(n)) continue;
    out.push({
      id: `new:${n.id}`,
      type: 'ai_suggestion',
      question: { key: 'qYours', vars: { kind: n.kind, name: n.name } },
      source: { key: 'srcApp', vars: { day: n.first_on ?? '' } },
      why: { key: 'whyRead' },
      nodes: [n.id],
      yes: { kind: 'confirm', target: { thing: n.key } },
      no: { kind: 'reject', target: { thing: n.key } },
      notMine: { kind: 'not_mine', target: { thing: n.key } },
      at: n.updated_at,
    });
  }
  // Links that broke the rules: kept aside at the rebuild (pg_quarantine). "Yes, remove it" keeps it out for good.
  const q = await rt.sql.all<{ id: string; item: string; target: string; at: number }>("SELECT id, item, target, at FROM pg_quarantine WHERE scope = ? AND target = 'edge'", person).catch(() => []);
  for (const r of q) {
    let it: GEdge | null = null;
    try {
      it = JSON.parse(r.item) as GEdge;
    } catch {
      continue;
    }
    const a = nodes.get(it.a);
    const b = nodes.get(it.b);
    if (!ok(a) || !ok(b)) continue;
    out.push({
      id: `rule:${it.id ?? r.id}`,
      type: 'quarantine',
      question: { key: 'qRule', vars: { a: a.name, rel: it.rel, b: b.name } },
      source: { key: parseOrigin(it.origin)?.type === 'record' ? 'srcRecord' : 'srcApp', vars: { day: '' } },
      why: { key: 'whyBreaks', vars: { akind: a.kind, bkind: b.kind } },
      nodes: [a.id, b.id],
      yes: { kind: 'reject', target: { edge: { a: a.key, rel: it.rel, b: b.key } } },
      no: null,
      notMine: null,
      at: Number(r.at) || 0,
    });
  }
  // The medicines list: not-a-medicine rows, the same medicine twice, names with label words (med-checks.ts).
  out.push(...(await medCheckItems(rt.sql, person).catch(() => [])));
  // The on-phone graph model's suggestions (build 50), after its safety gates; none when there is no model file.
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { checkTheseNow } = require('@/lib/health-graph/learn') as typeof import('@/lib/health-graph/learn');
    // the last finished ones, at once; the list hears onModelReady when there are new ones
    for (const it of checkTheseNow(person)) out.push({ ...it, at: Date.now() });
  } catch {}
  const seen = new Set<string>();
  return openItems(out, decided)
    .filter((x) => !seen.has(x.id) && !!seen.add(x.id))
    .sort((x, y) => y.at - x.at);
}

// ---------- history and why ----------

const RUN_KIND: Record<string, HistoryKind> = { import: 'import', reader: 'reader', ai_extract: 'ai', build: 'build', migrate: 'build' };

async function history(person: string, limit = 200): Promise<HistoryEntry[]> {
  const { rt, g } = await load(person);
  const out: HistoryEntry[] = [];
  const keyed = new Map([...g.nodes.values()].map((n) => [n.key, n]));
  // Your decisions (and Check my graph's safe fixes): each can be undone.
  for (const d of await rt.decisions.list(person, { includeUndone: true })) {
    const n = keysOf(d).map((k) => keyed.get(k)).find((x) => !!x);
    const title = n ? (n.sensitive ? '' : n.name) : (keysOf(d)[0] ?? '').replace(/^[a-z_]+:/, '');
    out.push({ id: d.id, kind: d.made_by === 'check' ? 'check' : 'decision', at: d.made_at, title, decisionKind: d.kind, counts: {}, undo: 'decision', undone: !!d.undone_at, target: n?.id ?? null });
  }
  // Runs that wrote: a file read, the AI reading notes, an import. Their additions can be undone (rebuilds can't).
  const runIds = new Set<string>();
  for (const r of await rt.history.runs(person, { limit: 200 })) {
    if (r.kind === 'build' || r.kind === 'migrate') continue;
    runIds.add(r.id);
    const s = r.stats ?? {};
    out.push({ id: r.id, kind: RUN_KIND[r.kind] ?? 'reader', at: r.finished_at ?? r.started_at, title: r.name, counts: { added: s.added ?? s.suggested ?? s.saved, changed: s.changed, removed: s.removed }, undo: 'run', undone: !!s.undone, target: null });
  }
  // Files added (before runs were kept, or saved without one): listed, not undoable here.
  const docs = await rt.sql.all<Row>('SELECT d.id, d.title, d.subkind, d.kind, d.created_at, (SELECT count(*) FROM provenance p WHERE p.document_id = d.id) AS added, (SELECT max(p.run_id) FROM provenance p WHERE p.document_id = d.id) AS run_id FROM documents d WHERE d.person_id = ? AND d.deleted_at IS NULL', person).catch(() => [] as Row[]);
  for (const d of docs) {
    if (d.run_id && runIds.has(String(d.run_id))) continue;
    out.push({ id: `doc:${d.id}`, kind: 'import', at: Number(d.created_at ?? 0), title: docName(d), counts: { added: Number(d.added) || 0 }, undo: null, undone: false, target: `r:documents:${d.id}` });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, limit);
}

async function why(person: string, id: string): Promise<{ why: Why; docs: Record<string, string> }> {
  const rt = await need(person);
  const w = await rt.query.why(id, device(person));
  const docs: Record<string, string> = {};
  for (const [docId, d] of await docTitles(rt, person)) {
    docs[docId] = d.title;
    docs[`documents:${docId}`] = d.title;
    docs[`r:documents:${docId}`] = d.title;
  }
  return { why: w, docs };
}

// ---------- the adapter ----------

/** Refit the on-phone model's personal layer from the decisions (§6), in the background; nothing without a model file. */
function relearn(person: string) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@/lib/health-graph/learn') as typeof import('@/lib/health-graph/learn')).modelPassSoon(person, { answers: true });
  } catch {}
}

export const backend: GraphToolsBackend = {
  name: 'pocket-graph',
  async graph(person) {
    const rt = await rtFor(person);
    if (!rt) return { person, nodes: [], edges: [], documents: 0, at: Date.now() };
    const { g } = await load(person);
    const nodes = [...g.nodes.values()];
    const used = new Set(g.edges.flatMap((e) => [e.a, e.b]));
    // Reference pages only when something links to them; things only named in text only when linked.
    const keep = nodes.filter((n) => (n.scope != null && n.state !== 'mentioned') || used.has(n.id));
    const ids = new Set(keep.map((n) => n.id));
    return { person, nodes: keep.map(toNode), edges: g.edges.filter((e) => ids.has(e.a) && ids.has(e.b)).map(toEdge), documents: nodes.filter((n) => n.layer === 'source').length, at: g.at };
  },
  async status(person) {
    const rt = await rtFor(person);
    if (!rt) return { things: 0, connections: 0, documents: 0 };
    const [r] = await rt.sql.all<{ things: number; docs: number }>(
      "SELECT sum(layer = 'thing' AND kind <> 'person' AND state <> 'mentioned') AS things, sum(layer = 'source') AS docs FROM pg_nodes WHERE scope = ?",
      person,
    );
    const [e] = await rt.sql.all<{ n: number }>(`SELECT count(*) AS n FROM pg_edges WHERE scope = ? AND rel NOT IN (${HIDDEN_RELS.map(() => '?').join(',')})`, person, ...HIDDEN_RELS);
    return { things: Number(r?.things) || 0, connections: Number(e?.n) || 0, documents: Number(r?.docs) || 0 };
  },
  checks: () => CHECKS,
  openRun,
  reviewItems,
  async decide(person, d, by = 'person', o) {
    const rt = await need(person);
    const r = await rt.decisions.decide(person, d, by, o);
    changed(person);
    relearn(person);
    return { id: r.id };
  },
  async decideMany(person, ds, by = 'person') {
    if (!ds.length) return { ids: [] };
    const rt = await need(person);
    const r = await rt.decisions.decideMany(person, ds, by);
    changed(person);
    relearn(person);
    return { ids: r.ids };
  },
  async undo(id) {
    // Decisions are found by id (one database for everyone); undo rebuilds the decision's own person.
    if (!graphSql()) throw new Error('needs the phone app');
    const rt = await graphRuntime('');
    const dec = await rt.decisions.get(id);
    await rt.decisions.undo(id);
    changed(dec?.scope);
    if (dec?.scope) relearn(dec.scope);
  },
  history,
  async undoRun(person, runId) {
    const rt = await need(person);
    const r = await rt.history.undoRun(runId);
    changed(person);
    return { undone: r.undone, kept: r.keptBecauseChanged.length };
  },
  why,
  async recordsOf(person, id) {
    const rt = await rtFor(person);
    if (!rt) return [];
    const ask = device(person);
    const self = await rt.query.node(id, ask);
    if (!self) return [];
    if (self.layer !== 'thing') return [toNode(self)];
    const steps = await rt.query.neighbors(id, { rel: 'is', dir: 'in', layer: 'record', limit: 400 }, ask);
    return [toNode(self), ...steps.map((s) => toNode(s.node))];
  },
};
