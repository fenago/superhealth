/**
 * Planned steps for health questions with several parts (docs/architecture/graph-db-v3.md §6a, lane WP7a).
 *
 * search.ts step 5 ("Multi-step questions and trends") works out the parts a question asks (who, where, why,
 * when, cost, which medicine, a doctor's visit, a trend) and keeps a place in the first hits for each part's
 * passages (`pins`: groups of passage ids). This module does the same on the one graph (pg_*), through the
 * query layer instead of kb_* SQL, so search can take its pins from here with one call:
 *
 *   const planned = await planPins(graphOf(sql), { …what search already worked out… }, ask);
 *
 * The rules are deterministic and take a few ms (no AI before retrieval: "never a long AI wait"). The graph
 * walks are pocket-graph plans (thing → neighbors → nearest → passages, series) run by plan/execute.ts; the
 * health choices on top (which link answers "who", rows that also say "at the VA", the visit that started a
 * medicine) stay here, in the app. Every read goes through `Ask`, so a cloud reader never gets a private row.
 */
import { nodeId, type Ask, type GNode, type GraphQuery, type Plan, type PlanStep, type Pins } from '@/lib/pocket-graph/core';
import { runPlan } from '@/lib/pocket-graph/plan/execute';
import { createGraphQuery, type PassageQuery, type RecordRow, type SqlGraphQuery } from '@/lib/pocket-graph/query';
import type { Sql } from '@/lib/pocket-graph/core/sql';
import { isToc, norm, sameAs, toks } from './vocab';

/** What search.ts has already worked out about the question (its locals at step 5). */
export type PlanInput = {
  question: string;
  today: string;
  /** toks(question) */
  raw: string[];
  /** The question's content words (no stop, time or month words). */
  content: string[];
  /** Content words that are not the named things or the kind asked. */
  extraWords: string[];
  /** The named things that are not topics (search's `real`). Ids are graph node ids when search reads pg_*. */
  things: readonly { id: string; kind: string; name: string; first_on: string | null; /** The question's words that named it. */ matched?: string }[];
  /** The asked time as [from, to] ISO prefixes. */
  period: [string, string] | null;
  /** "Since I started atorvastatin": the medicine the time hangs on. */
  startMed?: { id: string; kind: string; name: string; first_on: string | null } | null;
  nearAnchor?: boolean;
  beforeAnchor?: boolean;
  wantKind?: string[] | null;
};

export type HealthGraph = GraphQuery & PassageQuery & Pick<SqlGraphQuery, 'nodesById'>;

const graphs = new WeakMap<object, HealthGraph>();
/** The query layer over the app's database, one per connection. */
export function graphOf(sql: Sql): HealthGraph {
  let g = graphs.get(sql);
  if (!g) graphs.set(sql, (g = createGraphQuery(sql)));
  return g;
}

/** The parts of a multi-step question (as search.ts ROLE_RE). */
const ROLE_RE = {
  who: /\b(who|whom|whose|quien|ki|prescribed|prescribes|prescriber|receto|recetaron|ordered|mando)\b|\b(which|what|que|cual) (doctor|medico|doctora|dokte|provider)\b/,
  where: /\b(where|donde|kote|pharmacy|farmacia|famasi|fills?|filled|sends?|ships?)\b|\bcome from\b/,
  why: /\b(why|reason|causing|caused)\b|\bpor que\b|\bpara que\b|\bfor what\b/,
  when: /\b(when|cuando|due)\b/,
  cost: /\b(cost|costs|pay|paid|price|prices|owe|cuesta|precio|copay)\b|\b(how much|cuanto)\b(?!.*\b(take|taking|took|units?|dose|unidades|tomo|weigh)\b)/,
  med: /\b(medicine|medicines|medication|medications|meds|drugs?|instead|medicina|medicamento)\b/,
  visit: /\b(change|changed|changes|cambio|cambiaron)\b/,
};
type Role = keyof typeof ROLE_RE;
const ROLE_KINDS: Partial<Record<Role, string[]>> = { who: ['doctor', 'clinic'], where: ['pharmacy', 'lab', 'clinic'], why: ['condition', 'symptom', 'allergy'], med: ['medicine', 'supplement'] };
/** The links that answer a part, preferred over other links to a thing of the same kind. */
const ROLE_RELS: Partial<Record<Role, string[]>> = { who: ['prescribed by', 'ordered by'], where: ['filled at', 'tested at'], why: ['for'] };
const ABOUT_KINDS: [RegExp, string[]][] = [
  [/^(price|prices|cost|costs|pay|paid|copay|precio|costo|pago|cuanto|cuesta|pri|spend)$/, ['price', 'bill']],
  [/^(bill|bills|invoice|owe|charged|factura)$/, ['bill']],
  [/^(refill|refills|rx|prescription|receta|due)$/, ['prescription']],
  [/^(visit|visits|say|said|appointment|note|notes|find|found|cita|consulta|exam|exams)$/, ['visit_summary', 'visit']],
  [/^(order|ordered|request|requested|referral|referred|refer|authorization|denied|approved)$/, ['order']],
];
/** The kinds of rows about a thing that the rules use. */
const ABOUT_ROW_KINDS = [...new Set(['visit_summary', 'visit', 'prescription', 'order', 'price', 'bill', ...ABOUT_KINDS.flatMap(([, k]) => k)])];
/** The rows that put a place on a day ("A1c at the VA": the days the VA has a report or a visit). */
const PLACE_DAY_KINDS = ['lab_report', 'lab_result', 'visit_summary', 'visit'];
/** Rows true over a span of time (taken, seen, had), not on one day. */
const SPAN_KINDS = new Set(['medicine', 'supplement', 'pharmacy', 'doctor', 'clinic', 'lab', 'condition', 'allergy', 'coverage', 'insurance', 'prescription']);
/** Links that are not an answer to a part (named together, about a topic) and the record links. */
const NOT_PART = new Set(['mentioned with', 'about', 'is']);
/** "+/- this many days" for the visit on the day a medicine started or stopped. */
const VISIT_DAYS = 21;

const MED = ['medicine', 'supplement'];
const isMed = (k: string) => k === 'medicine' || k === 'supplement';

/** A record row of a thing (search.ts `R`): its own passage, day, end, kind, and own or about. */
type Row = { pid: string; on_date: string | null; ended: string | null; kind: string; role: 'own' | 'about'; thing_id: string; text: string; ref: string };
/** A link of the chain (search.ts `ls`). */
type Link = { a: string; rel: string; b: string; valid_until: string | null; confidence: number };
type Thing = { id: string; kind: string; name: string; first_on: string | null; matched: string };

/** The plan's own record of what it did (for tests and the development log). */
export type PlanTrace = { plan: Plan[]; multi: boolean; trend: boolean; ms: number };

/**
 * The pins for a question, or [] when it is not multi-step or a trend (then search keeps its own).
 * Groups come in the order search places them: each part asked, then the named things.
 */
export async function planPins(q: HealthGraph, p: PlanInput, a: Ask, trace?: PlanTrace): Promise<Pins> {
  const t0 = Date.now();
  const pins: string[][] = [];
  const raw = p.raw;
  const qn = norm(p.question);
  const years = raw.filter((w) => /^(19|20)\d\d$/.test(w));
  const wantNewest = raw.some((w) => /^(last|latest|recent|newest|ultimo|ultima|denye)$/.test(w)) || /most recent/.test(qn);
  const wantCurrent = raw.some((w) => /^(now|current|currently|today|ahora|actual)$/.test(w)) || /\b(do i|am i) (take|taking|on)\b/.test(qn);
  const history = raw.some((w) => /^(stop|stopped|stopping|why|before|used|first|old|former|previous|past|start|started|history|ever|change|changed|switch|switched|was|were|did)$/.test(w));
  const wantNext = raw.some((w) => /^(next|upcoming|coming|proxima|proximo|pwochen)$/.test(w));
  const wantFirst = raw.some((w) => /^(first|earliest|primera|primer|premye)$/.test(w)) && !wantNewest;
  const wantTrend = raw.some((w) => /^(change|changed|changes|trend|trends|better|worse|improve|improved|improving|over|history)$/.test(w)) || /\bhow (have|has) (my|the)\b.*\bbeen\b/.test(qn);
  const period = p.period;
  const within = (d: string | null) => !period || (!!d && d.slice(0, period[0].length) >= period[0] && d.slice(0, period[1].length) <= period[1]);
  const overlaps = (start: string | null, ended: string | null) =>
    !period || ((!start || start.slice(0, period[1].length) <= period[1]) && (ended == null || ended === '' || ended.slice(0, period[0].length) >= period[0]));
  const inTimeRow = (kind: string, start: string | null, ended: string | null) => (SPAN_KINDS.has(kind) ? overlaps(start, ended) : within(start));
  const extraAll = [...new Set(p.extraWords.flatMap((w) => [w, ...sameAs(w)]).map(norm))];
  const hasExtra = (text: string) => extraAll.length > 0 && extraAll.some((w) => ` ${norm(text)} `.includes(` ${w} `));
  const anchor = p.startMed?.first_on ?? null;
  const plans: Plan[] = [];
  let multiFlag = false;
  let trendFlag = false;
  const run = async (plan: Plan) => {
    plans.push(plan);
    return runPlan(q, plan, a);
  };

  // The named things as graph nodes: by id when search reads the graph, else by name (a plan's 'thing' steps).
  const real: Thing[] = [];
  {
    // Knowledge-base ids are 't:<person>:<key>' until search reads the graph: the graph id comes from the same key.
    const keyOf = (id: string) => (a.scope && id.startsWith(`t:${a.scope}:`) ? id.slice(`t:${a.scope}:`.length) : null);
    const idOf = (id: string) => (keyOf(id) ? nodeId(a.scope, 'thing', keyOf(id)!) : id);
    const found = new Map((await q.nodesById(p.things.flatMap((t) => [t.id, idOf(t.id)]), { layer: 'thing' }, a)).map((n) => [n.id, n]));
    const byId = new Map(p.things.map((t) => [t.id, found.get(t.id) ?? found.get(idOf(t.id))]).filter((x): x is [string, GNode] => !!x[1]));
    const missing = p.things.filter((t) => !byId.has(t.id));
    const r = missing.length ? await run({ steps: missing.map((t) => ({ op: 'thing', name: t.name, kind: [t.kind] })), pins: [] }) : null;
    const seen = new Set<string>();
    for (const t of p.things) {
      // By name, several things can share it ("Glucose" the test and "Glucose" from a meter): the one whose
      // stable key the id carries (knowledge-base ids are 't:<person>:<key>' until search reads the graph).
      const named = r?.nodes[missing.indexOf(t)] ?? [];
      const n = byId.get(t.id) ?? named.find((x) => x.key === keyOf(t.id)) ?? named[0];
      if (n && !seen.has(n.id)) {
        seen.add(n.id);
        real.push(thingOf(n, t.matched));
      }
    }
  }
  const startMed = p.startMed ? real.find((t) => t.name === p.startMed!.name && t.kind === p.startMed!.kind) ?? null : null;
  if (!real.length) return done();

  // The named things' rows, newest first (search.ts `recs`), and the newest document passages naming them (`ment`).
  const recs = (await rowsOf(q, real.map((t) => t.id), a, undefined, ABOUT_ROW_KINDS, period?.[1])).slice(0, 400);
  const ment = (await q.passagesOf(real.map((t) => t.id), { own: false, mentionLimit: 200 }, a)).map((m) => ({ pid: m.passage.id, on_date: m.day, text: m.passage.text }));

  // ---- the parts asked
  const ROLE = Object.fromEntries(Object.entries(ROLE_RE).map(([r, re]) => [r, re.test(qn)])) as Record<Role, boolean>;
  if (/\bwho (fills?|filled|sends?|ships?)\b/.test(qn) && !/\b(prescribed|prescribes|prescriber|ordered|which doctor|what doctor)\b/.test(qn)) ROLE.who = false;
  const stopAsked = /\b(stop|stopped|quit|deje|dejar|switch|switched|instead)\b/.test(qn);
  const firstAsked = wantFirst || /\b(started|start|began|begin|empece|primera|primer)\b/.test(qn);
  const medFirst = (t: Thing) => (isMed(t.kind) ? 0 : 1);
  const subjects: Thing[] = real.filter((t) => t.kind !== 'lab_test' && t.kind !== 'vital').sort((x, y) => medFirst(x) - medFirst(y));
  // "The medicine I take for cholesterol": the condition with that word holds the medicines.
  if (ROLE.med && !subjects.some((t) => isMed(t.kind)) && p.content.length) {
    const words = new Set(p.content);
    const have = new Set(subjects.map((t) => t.id));
    for (const c of await q.nodes({ layer: 'thing', kind: ['condition', 'symptom'], state: ['current', 'past'] }, a))
      if (!have.has(c.id) && toks(c.name).some((w) => w.length >= 5 && words.has(w))) subjects.push(thingOf(c));
  }
  const saysExtra = (id: string) => recs.some((r) => r.thing_id === id && r.role === 'own' && hasExtra(r.text));
  subjects.sort((x, y) => medFirst(x) - medFirst(y) || Number(saysExtra(y.id)) - Number(saysExtra(x.id)));
  const subjKinds = new Set(subjects.map((t) => t.kind));
  if (!subjKinds.has('doctor') && !subjKinds.has('clinic')) ROLE.visit = false;
  const asked = (Object.keys(ROLE) as Role[]).filter((r) => ROLE[r]);
  const multi = (multiFlag = subjects.length > 0 && asked.length > 0 && (asked.length >= 2 || asked.some((r) => !(ROLE_KINDS[r] ?? []).includes(subjects[0].kind))));

  if (multi) {
    // A condition with a medicine part: the medicines for it (a plan: condition ← for ← medicines), else the
    // medicines its own rows name.
    let chain = subjects;
    const conds = subjects.filter((t) => t.kind === 'condition' || t.kind === 'symptom');
    if (!subjects.some((t) => isMed(t.kind)) && conds.length && (ROLE.med || ROLE.who || ROLE.where || ROLE.cost)) {
      const steps: PlanStep[] = [];
      conds.forEach((c) => steps.push({ op: 'thing', name: c.name, kind: [c.kind] }, { op: 'neighbors', of: steps.length, rel: ['for'], dir: 'in' }));
      const r = await run({ steps, pins: [] });
      const fl: { id: string; live: boolean; confidence: number; i: number }[] = [];
      conds.forEach((c, k) => {
        const i = 2 * k + 1;
        if (!r.nodes[2 * k].some((n) => n.id === c.id)) return;
        r.nodes[i].forEach((n) => fl.push({ id: n.id, live: r.via[i]!.get(n.id)!.valid_until == null, confidence: r.via[i]!.get(n.id)!.confidence, i: fl.length }));
      });
      fl.sort((x, y) => Number(y.live) - Number(x.live) || y.confidence - x.confidence || x.i - y.i);
      let meds = [...new Set(fl.filter((l) => history || years.length || l.live).map((l) => l.id))];
      if (!meds.length) {
        const own = (await rowsOf(q, conds.map((c) => c.id), a, 'own')).map((x) => x.pid);
        meds = [...new Set((await q.namedIn(own, { layer: 'thing', kind: MED, state: ['current', 'past'] }, a)).map((x) => x.node.id))];
      }
      if (meds.length) chain = [...(await q.nodesById(meds.slice(0, 3), {}, a)).map((n) => thingOf(n)), ...conds];
    }
    const chainIds = chain.map((t) => t.id);
    // Links of these things (one hop, both ways), and the rows of everything at their other end.
    const ls: Link[] = [];
    const seenL = new Set<string>();
    for (const s of await q.neighbors(chainIds, { dir: 'both', layer: 'thing' }, a))
      if (!NOT_PART.has(s.edge.rel) && !seenL.has(s.edge.id)) {
        seenL.add(s.edge.id);
        ls.push({ a: s.edge.a, rel: s.edge.rel, b: s.edge.b, valid_until: s.edge.valid_until, confidence: s.edge.confidence });
      }
    const ends = [...new Set(ls.flatMap((l) => [l.a, l.b]))];
    const all = [...new Set([...ends, ...chainIds])];
    const kinds = new Map((await q.nodesById(all, {}, a)).map((n) => [n.id, n.kind]));
    const rows = (await rowsOf(q, all, a, undefined, ABOUT_ROW_KINDS, period?.[1])).slice(0, 1500);
    const ownOf = (id: string) => {
      const os = rows.filter((r) => r.thing_id === id && r.role === 'own' && !(wantCurrent && r.ended != null));
      return history ? os : [...os.filter((r) => r.ended == null), ...os.filter((r) => r.ended != null)];
    };
    const ended = (l: Link) => !!l.valid_until && l.valid_until < p.today;
    const across = (want: string[], rels: string[] = []) =>
      ls
        .map((l) => ({ l, end: chainIds.includes(l.a) ? l.b : l.a }))
        .filter((x) => want.includes(kinds.get(x.end) ?? '') && !chainIds.includes(x.end))
        .sort(
          (x, y) =>
            Number(y.l.a === chainIds[0] || y.l.b === chainIds[0]) - Number(x.l.a === chainIds[0] || x.l.b === chainIds[0]) ||
            Number(rels.includes(y.l.rel)) - Number(rels.includes(x.l.rel)) ||
            (wantFirst ? Number(ended(y.l)) - Number(ended(x.l)) : Number(ended(x.l)) - Number(ended(y.l))) ||
            y.l.confidence - x.l.confidence,
        )
        .map((x) => x.end);
    // The visit when a medicine started (or stopped): a plan — the medicine, its first own row, the visit note
    // nearest that day that names it, and that note's doctor.
    let visit: { pid: string; doctor: string | null; day: string } | null = null;
    const med = chain.find((t) => isMed(t.kind));
    if (med && (ROLE.why || ROLE.when || ROLE.who || stopAsked)) {
      const os = rows.filter((r) => r.thing_id === med.id && r.role === 'own' && r.on_date);
      const day = stopAsked ? os.map((r) => r.ended).filter((d): d is string => !!d).sort()[0] : os.map((r) => r.on_date!).sort()[0];
      if (day && day.length >= 7) {
        const r = await run({
          steps: [
            { op: 'thing', name: med.name, kind: [med.kind] },
            { op: 'neighbors', of: 0, rel: ['is'], dir: 'in', pick: stopAsked ? 'all' : 'first' },
            { op: 'nearest', of: 0, kind: ['visit_summary'], day: 1, which: stopAsked ? 'ended' : 'first_on' },
          ],
          pins: [],
        });
        const v = r.nodes[2][0] ?? null;
        if (v) {
          const own = (await q.passagesOf(v.id, { mentions: false }, a))[0];
          const named = own ? (await q.namedIn([own.passage.id], { layer: 'thing' }, a)).some((x) => x.node.id === med.id) : false;
          const dist = Math.abs(Date.parse(pad(v.first_on ?? '')) - Date.parse(pad(day)));
          if (own && named && dist <= VISIT_DAYS * 864e5) {
            const docs = (await q.neighbors(v.id, { rel: 'about', dir: 'out', kind: ['doctor', 'clinic'] }, a)).map((s) => s.node.id);
            visit = { pid: own.passage.id, doctor: docs[0] ?? null, day: v.first_on ?? day };
          }
        }
      }
    }
    const otherWords = p.extraWords.filter((w) => !/^(start|started|starting|stop|stopped|first|instead|why|when|who|which|doctor|medicine|deje|primera)$/.test(w) && !Object.values(ROLE_RE).some((re) => re.test(w)));
    const first = (id: string | undefined | null) => (id ? ownOf(id).map((r) => r.pid) : []);
    const order = asked.slice().sort((x, y) => qn.search(ROLE_RE[x]) - qn.search(ROLE_RE[y]));
    for (const r of order) {
      if (r === 'who') {
        const docs = across(ROLE_KINDS.who!, ROLE_RELS.who);
        const ids = stopAsked && visit?.doctor ? [visit.doctor, ...docs] : visit?.doctor && firstAsked && !docs.length ? [visit.doctor] : docs;
        if (ids.length) pins.push(first(ids[0]));
        if (visit && stopAsked) pins.push([visit.pid]);
      } else if (r === 'where') {
        const ids = across(ROLE_KINDS.where!, ROLE_RELS.where);
        if (ids.length) pins.push(first(ids[0]));
      } else if (r === 'why') {
        if (stopAsked && visit) pins.push(first(med?.id), [visit.pid]);
        else if (!otherWords.length) {
          const ids = across(ROLE_KINDS.why!, ROLE_RELS.why);
          if (ids.length) pins.push(first(ids[0]));
          if (visit) pins.push([visit.pid]);
        }
      } else if (r === 'when') {
        if (wantNext || /\bdue\b/.test(qn)) {
          const due = rows.filter((x) => chain.some((t) => t.id === x.thing_id && isMed(t.kind)) && x.role === 'about' && (x.kind === 'prescription' || x.kind === 'order') && x.ended == null);
          if (due.length) pins.push(due.map((x) => x.pid));
        }
        for (const t of chain.slice(0, 2)) pins.push(first(t.id));
        if (visit && (firstAsked || stopAsked)) pins.push([visit.pid]);
      } else if (r === 'med') {
        for (const t of chain.filter((t) => isMed(t.kind)).slice(0, 2)) pins.push(first(t.id));
        // "What did they start instead": the medicine started the day this one stopped.
        if (stopAsked && visit && med) {
          const other = new Set((await q.neighbors(med.id, { rel: 'is', dir: 'in' }, a)).map((s) => s.node.id));
          const started = (await q.nodes({ layer: 'record', kind: MED, when: { from: visit.day, to: visit.day } }, a)).filter((n) => n.first_on === visit!.day && !other.has(n.id));
          const st: string[] = [];
          for (const n of started) {
            const is = await q.neighbors(n.id, { rel: 'is', dir: 'out', kind: MED }, a);
            if (is.length) st.push(...(await q.passagesOf(n.id, { mentions: false }, a)).slice(0, 1).map((x) => x.passage.id));
            if (st.length >= 3) break;
          }
          if (st.length) pins.push(st);
        }
      } else if (r === 'cost') {
        for (const t of chain.slice(0, 3)) {
          const ps = rows.filter((x) => x.thing_id === t.id && x.role === 'about' && (x.kind === 'price' || x.kind === 'bill') && x.ended == null && within(x.on_date));
          const best = [...ps.filter((x) => hasExtra(x.text)), ...ps.filter((x) => !hasExtra(x.text))].map((x) => x.pid);
          if (best.length) pins.push(best);
          if (best.length > 1 && !isMed(t.kind)) pins.push(best.slice(1));
        }
      }
      if (r === 'visit' || r === 'med' || r === 'when') {
        // A doctor's or a clinic's visit (the first when asked, else the newest in the time asked), and the
        // medicines its note names, each by its row nearest that day.
        for (const t of chain.filter((t) => t.kind === 'doctor' || t.kind === 'clinic').slice(0, 1)) {
          const vs = rows.filter((x) => x.thing_id === t.id && x.role === 'about' && x.kind === 'visit_summary' && within(x.on_date)).sort((x, y) => ((x.on_date ?? '') < (y.on_date ?? '') ? -1 : 1));
          const v = wantFirst ? vs[0] : vs[vs.length - 1];
          if (!v) continue;
          pins.push([v.pid]);
          const named = [...new Set((await q.namedIn([v.pid], { layer: 'thing', kind: MED }, a)).map((x) => x.node.id))];
          const own = named.length ? await rowsOf(q, named, a, 'own') : [];
          const at = Date.parse(pad(v.on_date ?? p.today));
          const dist = (d: string | null) => (d ? Math.abs(Date.parse(pad(d)) - at) : 9e15);
          for (const m of named.slice(0, 2)) pins.push(own.filter((o) => o.thing_id === m).sort((x, y) => dist(x.on_date) - dist(y.on_date)).map((o) => o.pid));
          for (const id of across(MED).slice(0, 1)) pins.push(first(id));
        }
      }
    }
    // Rows about them of the kinds the words ask for ("Rx number" → its prescription, "bill" → its bills).
    const wantAbout = new Set(raw.flatMap((w) => ABOUT_KINDS.find(([re]) => re.test(w))?.[1] ?? []));
    for (const t of chain.slice(0, 2)) {
      const ab = rows.filter((x) => x.thing_id === t.id && x.role === 'about' && wantAbout.has(x.kind) && x.ended == null && within(x.on_date));
      if (ab.length) pins.push([...ab.filter((x) => hasExtra(x.text)), ...ab.filter((x) => !hasExtra(x.text))].map((x) => x.pid));
    }
    for (const t of chain.slice(0, 3)) pins.push(first(t.id));
  }

  // The kind asked is the kind named ("what blood pressure medicine do I take now"): their rows in the time asked.
  const wantKind = p.wantKind ?? null;
  if (!multi && wantKind && !wantTrend && real.some((t) => wantKind.includes(t.kind))) {
    for (const t of real.filter((t) => wantKind.includes(t.kind)).slice(0, 3)) {
      const os = recs.filter((r) => r.thing_id === t.id && r.role === 'own' && inTimeRow(r.kind, r.on_date, r.ended) && (r.ended == null || ((history || !!period) && !wantCurrent)));
      if (os.length) pins.push(os.map((r) => r.pid));
    }
  }

  // A trend: newest and oldest in the time asked, the newest and oldest documents that show it, highest and
  // lowest, then two from the middle. "First under 7": the first value past the line. "Highest": the highest.
  const series = real.filter((t) => t.kind === 'lab_test' || t.kind === 'vital');
  const extreme = /\b(highest|lowest|peak|max|maximum|minimum|mas alto|mas bajo)\b/.exec(qn);
  const line = wantFirst || /\b(when|cuando)\b/.test(qn) ? /\b(under|below|less than|over|above|more than|menos de|mas de)\s+(\d+(?:\.\d+)?)\b/.exec(qn) : null;
  const trend = (trendFlag = !multi && series.length > 0 && (!!p.beforeAnchor || wantTrend || !!extreme || !!line));
  if (!multi && series.length && p.beforeAnchor && anchor) {
    const before = recs.filter((r) => r.role === 'own' && series.some((t) => t.id === r.thing_id) && r.on_date && r.on_date < anchor).sort((x, y) => (x.on_date! < y.on_date! ? 1 : -1));
    if (before.length) pins.push([before[0].pid], recs.filter((r) => r.thing_id === startMed?.id && r.role === 'own').map((r) => r.pid));
  } else if (trend) {
    // The plan: each series thing and its numbers over time (series math in code, core/query series).
    const sIds = new Set(series.map((t) => t.id));
    let every = recs.filter((r) => r.role === 'own' && sIds.has(r.thing_id) && r.on_date);
    if (p.extraWords.length && every.some((r) => hasExtra(r.text))) every = every.filter((r) => hasExtra(r.text));
    else if (p.extraWords.length) {
      // "A1c at the VA": the rows of the days that place has a report.
      const places = (await q.nodes({ layer: 'thing', kind: ['lab', 'clinic', 'doctor', 'pharmacy'] }, a)).filter((t) => hasExtra(t.name));
      if (places.length) {
        const days = new Set((await rowsOf(q, places.map((t) => t.id), a, undefined, PLACE_DAY_KINDS)).map((r) => r.on_date).filter(Boolean));
        if (every.some((r) => days.has(r.on_date))) every = every.filter((r) => days.has(r.on_date));
      }
    }
    every.sort((x, y) => (x.on_date! < y.on_date! ? -1 : x.on_date! > y.on_date! ? 1 : 0));
    // Readings read out of a pasted log stand for the log, which is pinned below as a document: the series is the
    // original readings when there are any ("home" readings only in logs: the logs themselves, tr13).
    const copied = (r: Row) => /\bfrom (the )?pasted logs?\b/.test(r.text);
    const orig = every.filter((r) => !copied(r));
    const onlyCopies = !orig.length && every.length > 0;
    if (orig.length) every = orig;
    const rs = every.filter((r) => inTimeRow(r.kind, r.on_date, r.ended));
    const val = (r: Row) => Number(/:\s*(-?\d+(?:\.\d+)?)/.exec(r.text)?.[1] ?? NaN);
    const byVal = rs.filter((r) => Number.isFinite(val(r))).sort((x, y) => val(x) - val(y));
    if (line) {
      const n = Number(line[2]);
      const below = /under|below|less|menos/.test(line[1]);
      const past = rs.filter((r) => (below ? val(r) < n : val(r) > n));
      if (past.length) pins.push([(wantFirst ? past[0] : past[past.length - 1]).pid]);
    } else if (extreme && !wantTrend) {
      const hi = /highest|peak|max|alto/.test(extreme[1]);
      if (byVal.length) pins.push([(hi ? byVal[byVal.length - 1] : byVal[0]).pid]);
    } else if (rs.length >= 2) {
      if (!onlyCopies) {
        pins.push([rs[rs.length - 1].pid]);
        const before = anchor ? every.filter((r) => r.on_date! < anchor) : [];
        if (before.length) pins.push([before[before.length - 1].pid]);
        pins.push([rs[0].pid]);
      }
      // A table of contents is never a reading: dropped first, so it cannot stand in for the passages with the words.
      let ds = ment.filter((m) => m.on_date && within(m.on_date) && !isToc(m.text));
      if (p.extraWords.length && ds.some((m) => hasExtra(m.text))) ds = ds.filter((m) => hasExtra(m.text));
      else if (p.extraWords.length) {
        // "Home blood pressure readings": passages with the other words and a name of the series, even when
        // the name in them was too short to be found as a mention.
        const alt = (ws: string[]) => [...new Set(ws.flatMap((w) => [w, ...sameAs(w)]).map(norm).filter((w) => w.length >= 2))].map((w) => `"${w}"`).join(' OR ');
        const nm = series.flatMap((t) => [t.name, t.matched]);
        // Not the readings read out of those logs ("from the pasted log"): they would fill the 200 first.
        const ids = await q.textSearch(`(${alt(p.extraWords)}) AND (${alt(nm)}) NOT "pasted"`, a, 200);
        if (ids.length) ds = (await passagesById(q, ids, a)).filter((m) => m.on_date && within(m.on_date));
      }
      ds = ds.filter((m) => !isToc(m.text)); // a table of contents is never a reading
      ds = [...ds].sort((x, y) => (x.on_date! < y.on_date! ? -1 : 1));
      if (ds.length) pins.push([ds[ds.length - 1].pid], [ds[0].pid]);
      if (onlyCopies) pins.push([rs[rs.length - 1].pid], [rs[0].pid]);
      else {
        if (byVal.length) pins.push([byVal[byVal.length - 1].pid], [byVal[0].pid]);
        for (const f of [1 / 3, 2 / 3]) pins.push([rs[Math.round(f * (rs.length - 1))].pid]);
      }
    }
    if (startMed) pins.push(recs.filter((r) => r.thing_id === startMed.id && r.role === 'own').map((r) => r.pid));
  }
  return done();

  function done(): Pins {
    if (trace) Object.assign(trace, { plan: plans, multi: multiFlag, trend: trendFlag, ms: Date.now() - t0 });
    return pins.filter((g) => g.length > 0);
  }
}

function thingOf(n: GNode, matched = ''): Thing {
  return { id: n.id, kind: n.kind, name: n.name, first_on: n.first_on, matched };
}

const pad = (d: string) => (d.length === 7 ? `${d}-15` : d.length === 4 ? `${d}-07-01` : d);

/** Rows read per thing (newest, oldest): the rules pin a handful, so a person seen for years costs the same. */
const OWN_NEWEST = 400;
const OWN_OLDEST = 20;
const ABOUT_NEWEST = 60;
const ABOUT_OLDEST = 10;

/**
 * The rows of things (search.ts kb_records joined to their passage): each thing's own records ('is') and the
 * records about it ('about', only the kinds the rules read), with the record's own passage, in a few columns.
 * Per thing the newest and the oldest by day (up to the end of the time asked), from the index; newest first.
 */
async function rowsOf(q: HealthGraph, ids: readonly string[], a: Ask, only?: 'own', kinds: readonly string[] = ABOUT_ROW_KINDS, to?: string): Promise<Row[]> {
  if (!ids.length) return [];
  const toRow = (role: Row['role']) => (r: RecordRow): Row => ({ pid: r.passage, on_date: r.day, ended: r.ended, kind: r.kind, role, thing_id: r.thing, text: r.text, ref: r.key });
  const out: Row[] = (await q.recordRows(ids, { rel: 'is', newest: OWN_NEWEST, oldest: OWN_OLDEST, to }, a)).map(toRow('own'));
  // Only the kinds the rules read (prices, bills, prescriptions, orders, visits): a doctor seen for years has
  // thousands of rows about them, and none of the others is ever pinned.
  if (only !== 'own') out.push(...(await q.recordRows(ids, { rel: 'about', kinds, newest: ABOUT_NEWEST, oldest: ABOUT_OLDEST, to }, a)).map(toRow('about')));
  return out.sort((x, y) => ((x.on_date ?? '') < (y.on_date ?? '') ? 1 : (x.on_date ?? '') > (y.on_date ?? '') ? -1 : x.ref < y.ref ? -1 : x.ref > y.ref ? 1 : x.thing_id < y.thing_id ? -1 : x.thing_id > y.thing_id ? 1 : 0));
}

async function passagesById(q: HealthGraph, ids: readonly string[], a: Ask) {
  const out: { pid: string; on_date: string | null; text: string }[] = [];
  for (const id of ids) {
    const p = await q.passage(id, a);
    if (p) out.push({ pid: p.id, on_date: p.on_date, text: p.text });
  }
  return out;
}
