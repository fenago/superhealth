/**
 * The health plug-in (graph-db-v3.md §1c): Super Health's rows → records, things and edges, run by the
 * pocket-graph core (pocket-graph/derive). Moved from kb/build.ts steps 2 and 4.
 *
 * Edges it makes:
 *  - between records: the rows' own foreign keys and names held as text (derive.ts buildEdges), each with
 *    the origin that made it (`record:<ref>` for what a row says, `rule:<name>` for a rule);
 *  - from an event record (a visit, a prescription, a report) "about" the things it points at;
 *  - between things: a thing record's own links (a medicine → its prescriber, its pharmacy, what it is for),
 *    and the things one event record joins (a prescription joins a medicine and a doctor). Never "for" from
 *    two things merely joined by an event (graph-ontology-review §0): "for" comes only from a field that says so.
 *    A link reached through a suggested link stays suggested.
 *  - an allergy "allergic to" its medicine or substance, a price "at" its seller, a lab test "part of" its panel.
 */
import { linkUntil } from '@/lib/graph/integrity';
import type { Point, Snapshot } from '@/lib/graph/points';
import type { DeriveCtx, EdgeIn } from '@/lib/pocket-graph/core/plugin';
import type { IsoDay, Origin } from '@/lib/pocket-graph/core/model';
import type { DeriveCtxX, PluginX } from '@/lib/pocket-graph/derive/types';
import { buildEdgesSteps, type Edge } from './derive';
import { dayIn } from './dates';
import { birthOf, healthRecords, healthRecordSteps, prepare, prepareSteps, sellerIsContact } from './records';
import { HEALTH_SCHEMA } from './schema';
import { allergenOf, alsoThings, practiceOf, coMentionSkip, fixWord, isSensitiveText, nameRules, panelOf, sellerOf, TEXT_THINGS, thingKey, thingProps, weakName } from './schema-hooks';

/** Thing → thing rel for two things a record joins (a prescription joins a medicine and a doctor). */
const REL_BY_KINDS: Record<string, string> = {
  'medicine|doctor': 'prescribed by',
  'supplement|doctor': 'prescribed by',
  'medicine|pharmacy': 'filled at',
  'medicine|condition': 'for',
  'lab_test|lab': 'tested at',
  'lab_test|doctor': 'ordered by',
  'doctor|insurance': 'billed to',
  'clinic|insurance': 'billed to',
  'procedure|doctor': 'done by',
  'procedure|clinic': 'done by',
  'vaccine|pharmacy': 'given at',
  'vaccine|clinic': 'given at',
};
/** Rels never made from two things merely joined by one record (a reason must be written down). */
const NEVER_JOINED = new Set(['for', 'test for', 'visit for', 'referral for']);
const relFor = (a: string, b: string): [string, boolean] | null => {
  if (REL_BY_KINDS[`${a}|${b}`]) return [REL_BY_KINDS[`${a}|${b}`], false];
  if (REL_BY_KINDS[`${b}|${a}`]) return [REL_BY_KINDS[`${b}|${a}`], true];
  return null;
};
/** The schema lets `rel` run from kind a to kind b ('*' = any kind). */
const relAllows = (rel: string, a: string, b: string): boolean => {
  const d = HEALTH_SCHEMA.rels[rel];
  const ok = (k: RelEnd, x: string) => k === '*' || (k as readonly string[]).includes(x);
  return !!d && ok(d.from, a) && ok(d.to, b);
};
type RelEnd = (typeof HEALTH_SCHEMA.rels)[string]['from'];
/** Record → record rels left out of the graph: approved pages are not the person's, and things merge same rows. */
const SKIP_RECORD_RELS = new Set(['same as', 'about', 'can use', 'doses of']);
/** Rels whose proof is the words of the row that states them. */
const STATED_RELS = new Set(['for', 'test for', 'visit for', 'referral for']);

const edgesMemo = new WeakMap<Snapshot, Map<string, Edge[]>>();
/** The rows' own links for one person (worked out once per snapshot). */
function rowEdges(snap: Snapshot, person: string): { edges: Edge[]; points: Point[]; byRef: Map<string, Point> } {
  const it = rowEdgesSteps(snap, person);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}
function* rowEdgesSteps(snap: Snapshot, person: string): Generator<void, { edges: Edge[]; points: Point[]; byRef: Map<string, Point> }> {
  const P = yield* prepareSteps(snap, person);
  let m = edgesMemo.get(snap);
  if (!m) edgesMemo.set(snap, (m = new Map()));
  let edges = m.get(person);
  if (!edges) m.set(person, (edges = yield* buildEdgesSteps(P.mine, P.points)));
  return { edges, points: P.points, byRef: P.byRef };
}
/** derive's up-front step: the points and the rows' own links, a part at a time. */
function* healthPrepare(snap: Snapshot, person: string): Generator<void, void> {
  yield* rowEdgesSteps(snap, person);
}

const origin = (e: Edge): Origin => (e.rule ? (e.rule as Origin) : e.by === 'db' ? (`record:${e.a}` as Origin) : (`rule:${e.by === 'rule' ? 'row-links' : e.by}` as Origin));

export function healthEdges(c: DeriveCtx<Snapshot>): EdgeIn[] {
  const it = healthEdgeSteps(c);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** healthEdges in steps (yields between its parts and every 4000 rows), for derive's `edgeSteps` hook. */
export function* healthEdgeSteps(c: DeriveCtx<Snapshot>): Generator<void, EdgeIn[]> {
  let n = 0;
  const ctx = c as DeriveCtxX<Snapshot>;
  const { edges, points, byRef } = rowEdges(ctx.rows, ctx.scope);
  const P = prepare(ctx.rows, ctx.scope);
  const out: EdgeIn[] = [];
  const nodeOf = (ref: string) => ctx.byKey('record', ref) ?? ctx.byKey('source', ref);
  const thingOfRef = (ref: string) => ctx.thingOf(ref);

  // Where a row's words were read (provenance): that passage of the document, else the row's own line.
  const provPassage = new Map<string, { pid: string; quote: string }>();
  for (const pr of P.mine.provenance ?? []) {
    if (++n % 4000 === 0) yield;
    if (!pr.document_id || pr.decision === 'rejected' || !pr.quote) continue;
    const ref = `documents:${pr.document_id}`;
    const ps = ctx.passagesOf(ref);
    if (!ps.length) continue;
    const at = ctx.textOf(ref).indexOf(String(pr.quote));
    const hit = ps.find((x) => at >= 0 && at >= x.start && at < x.end) ?? ps.find((x) => x.text.includes(String(pr.quote)));
    if (hit) provPassage.set(`${pr.entity_table}:${pr.entity_id}`, { pid: hit.id, quote: String(pr.quote) });
  }
  const proofOf = (ref: string) => provPassage.get(ref) ?? (ctx.ownPassage(ref) ? { pid: ctx.ownPassage(ref)!, quote: byRef.get(ref)?.label ?? '' } : undefined);

  // 1. Between records.
  for (const e of edges) {
    if (++n % 4000 === 0) yield;
    if (SKIP_RECORD_RELS.has(e.rel)) continue;
    const a = nodeOf(e.a);
    const b = nodeOf(e.b);
    if (!a || !b) continue;
    const pr = STATED_RELS.has(e.rel) ? (ctx.ownPassage(e.a) ? { pid: ctx.ownPassage(e.a)!, quote: e.note ?? byRef.get(e.a)?.label ?? '' } : undefined) : proofOf(e.a);
    out.push({ a: a.id, rel: e.rel, b: b.id, origin: origin(e), suggested: !!e.suggested, valid_from: a.first_on, valid_until: e.until ?? null, proof: pr ? { passage_id: pr.pid, quote: pr.quote } : undefined });
  }

  // The first fill at each pharmacy (its fill events): a medicine moved to a new pharmacy was "filled at" it
  // from the medicine's start date, years before the first fill there.
  const firstFill = new Map<string, string>();
  for (const ev of P.mine.contact_events ?? []) {
    if (ev.kind !== 'fill' || !ev.contact_id || ev.deleted_at) continue;
    const at = typeof ev.at === 'number' ? new Date(ev.at).toISOString().slice(0, 10) : String(ev.at ?? '').slice(0, 10);
    const k = `care_contacts:${ev.contact_id}`;
    if (at && (!firstFill.has(k) || at < firstFill.get(k)!)) firstFill.set(k, at);
  }
  // A "filled at" link starts at the first fill there, but only when they filled somewhere else before this
  // pharmacy began (they moved), not when fill records simply start later than the medicine.
  const refOfThing = new Map<string, string>();
  for (const k of firstFill.keys()) {
    const t = thingOfRef(k);
    if (t) refOfThing.set(t, k);
  }
  const fillFrom = (pharmRef: string, date: IsoDay | null, until: string | null): IsoDay | null => {
    const fill = firstFill.get(pharmRef);
    const moved = !!fill && [...firstFill].some(([k, d]) => k !== pharmRef && d < fill);
    return moved && fill && date && fill > date && (!until || fill <= until) ? (fill as IsoDay) : date;
  };

  // 2. Things a record reaches: its own thing, or for an event record the things it points at (two steps
  // through other records: a lab result → its report → the doctor who ordered it).
  const outOf = new Map<string, Edge[]>();
  for (const e of edges) {
    if (++n % 4000 === 0) yield;
    const xs = outOf.get(e.a);
    if (xs) xs.push(e);
    else outOf.set(e.a, [e]);
  }
  type Reach = { thing: string; edge?: Edge; suggested: boolean };
  const reach = (ref: string, depth = 0, seen = new Set<string>()): Reach[] => {
    if (seen.has(ref)) return [];
    seen.add(ref);
    const res: Reach[] = [];
    for (const e of outOf.get(ref) ?? []) {
      const t = thingOfRef(e.b);
      if (t) res.push({ thing: t, edge: e, suggested: !!e.suggested });
      else if (depth < 1 && byRef.has(e.b)) res.push(...reach(e.b, depth + 1, seen).map((x) => ({ thing: x.thing, edge: x.edge ?? e, suggested: x.suggested || !!e.suggested })));
    }
    return res;
  };
  const kindOf = (id: string) => ctx.byId(id)?.kind ?? '';
  for (const p of points) {
    if (++n % 4000 === 0) yield;
    const own = thingOfRef(p.ref);
    const near = reach(p.ref);
    const pr = proofOf(p.ref);
    const date = p.date as IsoDay | null;
    const stopped = p.table === 'medications' ? (p.row?.stopped_on ? String(p.row.stopped_on) : null) : null;
    const o = `record:${p.ref}` as Origin;
    if (own) {
      // A thing record's own links (a medicine → its prescriber, its pharmacy, what it is for).
      for (const { thing, edge, suggested } of near) {
        const ak = kindOf(own);
        const bk = kindOf(thing);
        if (!ak || !bk) continue;
        const r = relFor(ak, bk);
        // Two rows saved as the same thing ("same as") say nothing about two things (a clinic with and
        // without its suite number, two stages of a disease): thing identity is the key's job, not a link's.
        if (!r && edge && SKIP_RECORD_RELS.has(edge.rel)) continue;
        const rel = r ? r[0] : (edge?.rel ?? 'with');
        // A pair the schema has no link for (a procedure reached through its visit's clinic) is left out: one odd
        // row must never stop the whole graph from building.
        if (!r && !relAllows(rel, ak, bk)) continue;
        // "For" comes only from the row's own reason ("for" edge), never from a kind pair alone.
        if (NEVER_JOINED.has(rel) && edge?.rel !== rel) continue;
        // The record link's own end (a plan's end_on) first: it was lost here, so ended insurance stayed current.
        const until = edge ? (edge.until ?? linkUntil(edge, byRef) ?? stopped) : stopped;
        const eo = edge?.rule ? (edge.rule as Origin) : o;
        const proof = edge && STATED_RELS.has(edge.rel) ? { passage_id: ctx.ownPassage(p.ref) ?? pr?.pid ?? '', quote: edge.note ?? pr?.quote ?? '' } : pr ? { passage_id: pr.pid, quote: pr.quote } : undefined;
        const [x, y] = r?.[1] ? [thing, own] : [own, thing];
        const from = rel === 'filled at' && edge ? fillFrom(edge.b, date, until) : date;
        out.push({ a: x, rel, b: y, origin: eo, suggested, valid_from: from, valid_until: until, proof: proof?.passage_id ? proof : undefined });
      }
    } else {
      // An event record (prescription, visit, report, bill) is about the things it points at.
      const ts = [...new Set(near.map((x) => x.thing))];
      const self = nodeOf(p.ref);
      if (self && p.table !== 'documents') for (const id of ts) out.push({ a: self.id, rel: 'about', b: id, origin: o, valid_from: date });
      const sugg = new Map<string, boolean>();
      for (const x of near) sugg.set(x.thing, (sugg.get(x.thing) ?? true) && x.suggested);
      // Things a visit note only names (a medicine in its changes, a test drawn later) are what it is about, but
      // never joined to each other or to the visit's doctor through it: naming a medicine is not prescribing it.
      const named = new Set(near.filter((x) => x.edge?.rule?.startsWith('rule:visit-note')).map((x) => x.thing));
      const joined = new Set(near.filter((x) => !x.edge?.rule?.startsWith('rule:visit-note')).map((x) => x.thing));
      const pair = ts.filter((t) => joined.has(t) || !named.has(t));
      for (let i = 0; i < pair.length; i++)
        for (let j = i + 1; j < pair.length; j++) {
          const r = relFor(kindOf(pair[i]), kindOf(pair[j]));
          if (!r || NEVER_JOINED.has(r[0])) continue;
          const [x, y] = r[1] ? [pair[j], pair[i]] : [pair[i], pair[j]];
          const pid = pr?.pid ?? ctx.ownPassage(p.ref);
          // A prescription sent to a new pharmacy is written before its first fill there: the link starts then.
          const pharm = r[0] === 'filled at' ? refOfThing.get(y) : undefined;
          const from = pharm ? fillFrom(pharm, date, null) : date;
          out.push({ a: x, rel: r[0], b: y, origin: o, suggested: !!(sugg.get(pair[i]) || sugg.get(pair[j])), valid_from: from, proof: pid ? { passage_id: pid, quote: pr?.quote ?? p.label } : undefined });
        }
    }
  }

  // 3. Allergies, prices, panels (graph-ontology-review §4).
  for (const p of points) {
    if (++n % 4000 === 0) yield;
    const row = p.row;
    if (!row) continue;
    const o = `record:${p.ref}` as Origin;
    // No proof passages: the row itself is the evidence (its own "is" link), and these rels need none.
    const proof = undefined;
    if (p.table === 'allergies') {
      const a = thingOfRef(p.ref);
      const t = allergenOf(row);
      const b = t ? ctx.byKey('thing', t.key) : undefined;
      if (a && b) out.push({ a, rel: 'allergic to', b: b.id, origin: o, valid_from: p.date, proof });
    } else if (p.table === 'med_prices') {
      const self = nodeOf(p.ref);
      const contact = sellerIsContact.get(row);
      const b = contact ? ctx.thingOf(`care_contacts:${contact}`) : (() => {
        const t = sellerOf(row);
        return t ? ctx.byKey('thing', t.key)?.id : undefined;
      })();
      if (self && b) out.push({ a: self.id, rel: 'price at', b, origin: o, valid_from: p.date, proof });
    } else if (p.table === 'care_contacts') {
      // A doctor works at the practice named on their own row (ended when they are no longer seen).
      const a = thingOfRef(p.ref);
      const t = practiceOf(row);
      const b = t ? ctx.byKey('thing', t.key) : undefined;
      const until = row.active === 0 || row.ended_on ? String(row.ended_on ?? 'ended') : null;
      if (a && b && a !== b.id) out.push({ a, rel: 'works at', b: b.id, origin: o, valid_from: p.date, valid_until: until, proof });
    } else if (p.table === 'lab_results') {
      const a = thingOfRef(p.ref);
      const t = panelOf(row);
      const b = t ? ctx.byKey('thing', t.key) : undefined;
      if (a && b && b.kind === 'lab_panel') out.push({ a, rel: 'part of', b: b.id, origin: o, valid_from: p.date, proof });
    }
  }
  // 4. Who treats what (a rule, from the rows): a doctor prescribed a medicine saved "for" a condition, or a visit
  // with them was for it. "Which doctor handles my diabetes?" had no link to walk.
  // A "for" the person has not confirmed (a loose word match) makes a "treats" that is only suggested too.
  const docsOf = new Map<string, string[]>();
  const condsOf = new Map<string, { ref: string; suggested: boolean }[]>();
  const rxFor = new Map<string, string>(); // prescription → the medicine it is for
  const push = <T,>(m: Map<string, T[]>, k: string, v: T) => m.set(k, [...(m.get(k) ?? []), v]);
  for (const e of edges) {
    if ((e.rel === 'prescribed by' || e.rel === 'with' || e.rel === 'written by') && e.b.startsWith('care_contacts:')) push(docsOf, e.a, e.b);
    else if ((e.rel === 'for' || e.rel === 'visit for') && e.b.startsWith('conditions:')) push(condsOf, e.a, { ref: e.b, suggested: !!e.suggested });
    else if (e.rel === 'prescription for' && e.b.startsWith('medications:')) rxFor.set(e.a, e.b);
  }
  // A prescription's writer treats what its medicine is for (Dr. Patel's atorvastatin was a prescription row).
  for (const [rx, med] of rxFor) for (const c of condsOf.get(med) ?? []) push(condsOf, rx, c);
  for (const [ref, conds] of condsOf) {
    if (++n % 4000 === 0) yield;
    const p = byRef.get(ref);
    const stopped = p?.table === 'medications' && p.row?.stopped_on ? String(p.row.stopped_on) : null;
    for (const doc of docsOf.get(ref) ?? []) {
      const d = thingOfRef(doc);
      if (!d || kindOf(d) !== 'doctor') continue;
      for (const c of conds) {
        const t = thingOfRef(c.ref);
        // A prescription for it says they treat it; a visit for it (an eye exam "for" diabetes) only suggests it.
        const byRx = p?.table === 'medications' || p?.table === 'prescriptions';
        if (t && (kindOf(t) === 'condition' || kindOf(t) === 'symptom')) out.push({ a: d, rel: 'treats', b: t, origin: 'rule:treats' as Origin, suggested: c.suggested || !byRx, valid_from: (p?.date as IsoDay | null) ?? null, valid_until: stopped });
      }
    }
  }
  return out;
}

/** Days a thing was seen by event records (a doctor's first and last visit); never a lab test's. */
export function* healthThingDays(c: DeriveCtxX<Snapshot>): Iterable<readonly [string, IsoDay]> {
  const { edges, points, byRef } = rowEdges(c.rows, c.scope);
  const outOf = new Map<string, Edge[]>();
  for (const e of edges) {
    const xs = outOf.get(e.a);
    if (xs) xs.push(e);
    else outOf.set(e.a, [e]);
  }
  const reach = (ref: string, depth = 0, seen = new Set<string>()): string[] => {
    if (seen.has(ref)) return [];
    seen.add(ref);
    const res: string[] = [];
    for (const e of outOf.get(ref) ?? []) {
      const t = c.thingOf(e.b);
      if (t) res.push(t);
      else if (depth < 1 && byRef.has(e.b)) res.push(...reach(e.b, depth + 1, seen));
    }
    return res;
  };
  for (const p of points) {
    if (!p.date || c.thingOf(p.ref)) continue;
    for (const id of new Set(reach(p.ref))) if (c.byId(id)?.kind !== 'lab_test') yield [id, p.date] as const;
  }
}

/** The health plug-in. */
export const healthPlugin: PluginX<Snapshot> = {
  schema: HEALTH_SCHEMA,
  prepare: healthPrepare,
  records: healthRecords,
  recordSteps: healthRecordSteps,
  thingKey,
  textThings: () => TEXT_THINGS,
  edges: healthEdges,
  edgeSteps: healthEdgeSteps,
  // A long document dates each passage by its own words, never by a date of birth (§11 B1).
  dayOf: (text, { scope }) => dayIn(text, { birth: birthOf.get(scope) }),
  isSensitiveText,
  weakName,
  fixWord,
  coMentionSkip,
  nameRules,
  thingProps,
  alsoThings,
  thingDays: healthThingDays,
};
