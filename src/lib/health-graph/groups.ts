/**
 * The health plug-in's group recipes (docs/architecture/graph-db-v3.md §6b, lane WP7b): one group per
 * condition, one for the care team, one per year. Deterministic: the same graph always gives the same groups,
 * keys and facts.
 *
 * - The facts summary is written here, by code, from the query layer (numbers from `series`, math in code).
 * - The AI summary (optional, Gemma on the phone) gets the facts plus one line per member, and the prompt below;
 *   pocket-graph's `writeAiSummaries` keeps it only if every number and date in it is in that input.
 * - Privacy: every read goes through the query layer with the caller's audience, so for 'cloud' the sensitive
 *   members are already gone; `groupText` never returns the AI summary of a sensitive group to a cloud AI.
 *
 * Works on either grain the derivation makes: links between things (medicine `for` condition) and links between
 * records (a visit `with` a doctor's record); records are mapped to their thing through `is`.
 */
import { isPrivateText } from '@/lib/kb/search';
import type { GroupOut } from '@/lib/pocket-graph/core/plugin';
import type { Ask, GraphQuery, Series } from '@/lib/pocket-graph/core/query';
import type { GNode } from '@/lib/pocket-graph/core/model';
import type { GroupRecipeAi } from '@/lib/pocket-graph/groups/refresh';

/** Rels the recipes read (health schema names; 'checks' is the knowledge base's older name for 'test for'). */
export const GROUP_RELS = {
  is: 'is',
  about: 'about',
  for: 'for',
  testFor: ['test for', 'checks'],
  visitFor: ['visit for', 'about', 'mentions'],
  monitors: 'monitors',
  prescribedBy: 'prescribed by',
  filledAt: 'filled at',
  testedAt: 'tested at',
  orderedBy: 'ordered by',
  with: 'with',
} as const;

const MEDS = ['medicine', 'supplement'];
const CARE = ['doctor', 'clinic', 'pharmacy', 'lab'];
const VISITS = ['visit', 'visit_summary'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A partial ISO day in plain words: "Nov 3, 2026", "Nov 2026" or "2026". */
export function plainDay(d: string | null | undefined): string {
  if (!d) return '';
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(d);
  if (!m) return d;
  if (!m[2]) return m[1];
  const mon = MONTH[Number(m[2]) - 1] ?? m[2];
  return m[3] ? `${mon} ${Number(m[3])}, ${m[1]}` : `${mon} ${m[1]}`;
}
const monthOf = (d: string | null | undefined) => (d ? plainDay(d.slice(0, 7)) : '');
const list = (xs: string[], max = 6) => (xs.length <= max ? xs.join(', ') : `${xs.slice(0, max).join(', ')} and ${xs.length - max} more`);
const uniq = <T>(xs: T[]) => [...new Set(xs)];
const byName = (a: GNode, b: GNode) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
const fmt = (v: number) => String(Math.round(v * 100) / 100);
const withUnit = (v: number, unit: string | null) => (unit === '%' ? `${fmt(v)}%` : unit ? `${fmt(v)} ${unit}` : fmt(v));

/** The things a set of nodes are: things stay, records go to their thing through `is`. */
async function thingsOf(q: GraphQuery, nodes: readonly GNode[], a: Ask, kind?: readonly string[]): Promise<GNode[]> {
  const out = new Map<string, GNode>();
  const recs: string[] = [];
  for (const n of nodes) {
    if (n.layer === 'thing') {
      if (!kind || kind.includes(n.kind)) out.set(n.id, n);
    } else if (n.layer === 'record') recs.push(n.id);
  }
  if (recs.length) for (const s of await q.neighbors(recs, { rel: GROUP_RELS.is, dir: 'out', layer: 'thing', ...(kind ? { kind } : {}) }, a)) out.set(s.node.id, s.node);
  return [...out.values()].sort(byName);
}

/** A thing and its own records (so links at either grain are found). */
async function withRecords(q: GraphQuery, ids: readonly string[], a: Ask): Promise<string[]> {
  if (!ids.length) return [];
  const recs = await q.neighbors(ids, { rel: GROUP_RELS.is, dir: 'in', layer: 'record' }, a);
  return uniq([...ids, ...recs.map((s) => s.node.id)]);
}

const nodesAt = async (q: GraphQuery, ids: readonly string[], f: Parameters<GraphQuery['neighbors']>[1], a: Ask) => (ids.length ? (await q.neighbors(ids, f, a)).map((s) => s.node) : []);

const yearsBefore = (today: string, n: number) => `${Number(today.slice(0, 4)) - n}${today.slice(4, 10)}`;

/** One line about a lab test's numbers, worked out by `series` (or '' when it has fewer than 2 numbers). */
async function seriesLine(q: GraphQuery, t: GNode, a: Ask, when?: { from?: string; to?: string }): Promise<string> {
  const s: Series = await q.series(t.id, { ...(when ?? {}) }, a);
  if (!s.first || !s.last || s.n < 1) return '';
  const range = await rangeOf(q, s.last.record, a);
  if (s.n === 1) return `${t.name}: ${withUnit(s.last.value, s.unit)} (${plainDay(s.last.day)})${range}.`;
  const change = s.change == null ? '' : s.change === 0 ? ', no change' : `, ${s.change > 0 ? 'up' : 'down'} ${fmt(Math.abs(s.change))}`;
  const out = s.outOfRange ? `, ${s.outOfRange} of ${s.n} outside the range on their report` : '';
  return `${t.name}: ${withUnit(s.first.value, s.unit)} (${plainDay(s.first.day)}) to ${withUnit(s.last.value, s.unit)} (${plainDay(s.last.day)}), ${s.n} results${change}${out}${range}.`;
}
async function rangeOf(q: GraphQuery, recordId: string, a: Ask): Promise<string> {
  const r = await q.node(recordId, a);
  const range = r?.props.range ?? r?.props.ref_text;
  return typeof range === 'string' && range.trim() ? `, range on the report ${range.trim()}` : '';
}

/** Names of the doctors (things) who prescribe a medicine (thing or its records), still current first. */
async function prescribers(q: GraphQuery, med: GNode, a: Ask): Promise<GNode[]> {
  const ids = await withRecords(q, [med.id], a);
  const docs = await nodesAt(q, ids, { rel: GROUP_RELS.prescribedBy, dir: 'out', ended: 'last' }, a);
  return thingsOf(q, docs, a, ['doctor', 'clinic']);
}

export type HealthGroupOptions = {
  /** Today, as an ISO day (default: the device's date). The condition recipe keeps the last 2 years of visits. */
  today?: string;
  /** Most visits kept in a condition group (newest first). Default 24. */
  maxVisits?: number;
};

// ---------- condition ----------

export function conditionRecipe(o: HealthGroupOptions = {}): GroupRecipeAi {
  const today = () => o.today ?? new Date().toISOString().slice(0, 10);
  type Parts = { cond: GNode; meds: GNode[]; labs: GNode[]; doctors: GNode[]; visits: GNode[]; past: number; last: string | null; next: string | null };
  const parts = async (q: GraphQuery, cond: GNode, a: Ask): Promise<Parts> => {
    const self = await withRecords(q, [cond.id], a);
    const meds = await thingsOf(q, await nodesAt(q, self, { rel: GROUP_RELS.for, dir: 'in' }, a), a, MEDS);
    const direct = await nodesAt(q, self, { rel: GROUP_RELS.testFor, dir: 'both' }, a);
    // Through the reviewed library: the condition's topic page, the lab pages that watch it, the person's tests of them.
    // Through the health library: the condition's topic, the tests about that topic (or the lab pages that
    // monitor it), the person's tests of those.
    const topicIds = uniq((await nodesAt(q, self, { rel: GROUP_RELS.about, dir: 'out', kind: 'topic' }, a)).map((t) => t.id));
    const pages = uniq((await nodesAt(q, topicIds, { rel: GROUP_RELS.monitors, dir: 'in' }, a)).map((p) => p.id));
    const viaTopics = await nodesAt(q, uniq([...topicIds, ...pages]), { rel: [GROUP_RELS.about, 'same as'], dir: 'in', layer: ['thing', 'record'], kind: ['lab_test', 'lab_result'] }, a);
    const labs = await thingsOf(q, [...direct, ...viaTopics], a, ['lab_test']);
    const from = yearsBefore(today(), 2);
    const all = [...new Map((await nodesAt(q, self, { rel: GROUP_RELS.visitFor, dir: 'in', layer: 'record', kind: VISITS }, a)).map((v) => [v.id, v])).values()]
      .filter((v) => !v.first_on || v.first_on >= from)
      .sort((x, y) => (y.first_on ?? '').localeCompare(x.first_on ?? '') || x.id.localeCompare(y.id));
    const kept = all.slice(0, o.maxVisits ?? 24);
    // Counted as visits: the visits themselves (a visit's summary is the same visit), else the summaries.
    const counted = all.some((v) => v.kind === 'visit') ? all.filter((v) => v.kind === 'visit') : all;
    const day = today();
    const pastDays = counted.filter((v) => v.first_on && v.first_on.slice(0, 10) <= day).map((v) => v.first_on!);
    const futureDays = counted.filter((v) => v.first_on && v.first_on.slice(0, 10) > day).map((v) => v.first_on!);
    const past = counted.length - futureDays.length;
    const last = pastDays.sort().pop() ?? null;
    const next = futureDays.sort()[0] ?? null;
    const docOfMeds = (await Promise.all(meds.map((m) => prescribers(q, m, a)))).flat();
    const docOfVisits = await thingsOf(q, await nodesAt(q, kept.map((v) => v.id), { rel: GROUP_RELS.with, dir: 'out' }, a), a, ['doctor', 'clinic']);
    const doctors = [...new Map([...docOfMeds, ...docOfVisits].map((d) => [d.id, d])).values()].sort(byName);
    return { cond, meds, labs, doctors, visits: kept, past, last, next };
  };
  return {
    id: 'condition',
    async find(q, a) {
      const conds = await q.nodes({ layer: 'thing', kind: 'condition' }, a);
      const out: GroupOut[] = [];
      for (const c of conds.sort(byName)) {
        const p = await parts(q, c, a);
        out.push({ key: c.key, title: c.name, members: [c.id, ...p.meds.map((m) => m.id), ...p.labs.map((l) => l.id), ...p.doctors.map((d) => d.id), ...p.visits.map((v) => v.id)] });
      }
      return out;
    },
    async factsText(q, g, a) {
      const members = new Set(g.members);
      const cond = (await q.nodes({ layer: 'thing', kind: 'condition' }, a)).find((c) => c.key === g.key);
      if (!cond) return `${g.title}.`;
      const p = await parts(q, cond, a);
      const keep = <T extends GNode>(xs: T[]) => xs.filter((x) => members.has(x.id));
      const lines: string[] = [];
      const since = cond.first_on ? ` since ${monthOf(cond.first_on)}` : '';
      lines.push(`${cond.name}${cond.state === 'past' ? ' (in the past)' : ''}${since}.`);
      const meds = keep(p.meds);
      if (meds.length) {
        const parts2: string[] = [];
        for (const m of meds) {
          const docs = (await prescribers(q, m, a)).map((d) => d.name);
          const when = m.ended != null || m.state === 'past' ? `stopped${m.ended ? ` ${monthOf(m.ended)}` : ''}` : m.first_on ? `since ${monthOf(m.first_on)}` : '';
          parts2.push(`${m.name}${docs.length ? ` (${list(docs, 2)})` : ''}${when ? `, ${when}` : ''}`);
        }
        lines.push(`Medicines for it: ${parts2.join('; ')}.`);
      }
      for (const l of keep(p.labs).slice(0, 4)) {
        const s = await seriesLine(q, l, a);
        if (s) lines.push(s);
      }
      if (p.past) lines.push(`Visits about it in the last 2 years: ${p.past}${p.last ? `, most recent ${plainDay(p.last)}` : ''}.`);
      if (p.next) lines.push(`Next visit about it: ${plainDay(p.next)}.`);
      const docs = keep(p.doctors);
      if (docs.length) lines.push(`Care team for it: ${list(docs.map((d) => d.name))}.`);
      return lines.join('\n');
    },
    aiInput: memberLines,
  };
}

// ---------- care team ----------

export function careTeamRecipe(): GroupRecipeAi {
  const handled = async (q: GraphQuery, c: GNode, a: Ask) => {
    const self = await withRecords(q, [c.id], a);
    const prescribes = await thingsOf(q, await nodesAt(q, self, { rel: GROUP_RELS.prescribedBy, dir: 'in', ended: 'exclude' }, a), a, MEDS);
    const fills = await thingsOf(q, await nodesAt(q, self, { rel: GROUP_RELS.filledAt, dir: 'in', ended: 'exclude' }, a), a, MEDS);
    const tests = await thingsOf(q, await nodesAt(q, self, { rel: [GROUP_RELS.testedAt, GROUP_RELS.orderedBy], dir: 'in' }, a), a, ['lab_test']);
    return { prescribes, fills, tests };
  };
  const team = async (q: GraphQuery, a: Ask) => (await q.nodes({ layer: 'thing', kind: CARE, state: ['current'] }, a)).filter((n) => n.ended == null).sort(byName);
  return {
    id: 'care-team',
    async find(q, a) {
      const people = await team(q, a);
      if (!people.length) return [];
      const members = new Set<string>();
      for (const c of people) {
        members.add(c.id);
        const h = await handled(q, c, a);
        for (const x of [...h.prescribes, ...h.fills, ...h.tests]) members.add(x.id);
      }
      return [{ key: 'care-team', title: 'Your care team', members: [...members] }];
    },
    async factsText(q, g, a) {
      const members = new Set(g.members);
      const people = (await team(q, a)).filter((c) => members.has(c.id));
      const lines: string[] = [];
      for (const kind of CARE) {
        const of = people.filter((p) => p.kind === kind);
        if (!of.length) continue;
        const label = kind === 'doctor' ? 'Doctors' : kind === 'clinic' ? 'Clinics' : kind === 'pharmacy' ? 'Pharmacies' : 'Labs';
        const items: string[] = [];
        for (const c of of) {
          // A private test or medicine isn't named in a list of who treats them.
          const open = (xs: GNode[]) => xs.filter((x) => !x.sensitive && !isPrivateText(x.name));
          const all = await handled(q, c, a);
          const h = { prescribes: open(all.prescribes), fills: open(all.fills), tests: open(all.tests) };
          const what: string[] = [];
          if (h.prescribes.length) what.push(`prescribes ${list(h.prescribes.map((x) => x.name), 4)}`);
          if (h.fills.length) what.push(`fills ${list(h.fills.map((x) => x.name), 4)}`);
          if (h.tests.length) what.push(`${kind === 'lab' ? 'tests' : 'orders'} ${list(h.tests.map((x) => x.name), 4)}`);
          items.push(`${c.name}${what.length ? ` (${what.join('; ')})` : ''}`);
        }
        lines.push(`${label}: ${items.join('; ')}.`);
      }
      return lines.join('\n') || 'No current care team on file.';
    },
    aiInput: memberLines,
  };
}

// ---------- year ----------

const YEAR_KINDS = ['visit', 'visit_summary', 'lab_result', 'bill', 'medicine', 'supplement', 'procedure', 'vaccine'];
const outOfRange = (n: GNode) => {
  const f = String(n.props.flag ?? '').toUpperCase();
  return f === 'H' || f === 'L' || f === 'A' || f === 'HH' || f === 'LL' || f === 'HIGH' || f === 'LOW' || f === 'ABNORMAL';
};

export function yearRecipe(o: { years?: number; today?: string } = {}): GroupRecipeAi {
  const today = () => o.today ?? new Date().toISOString().slice(0, 10);
  const span = (y: string) => ({ from: `${y}-01-01`, to: `${y}-12-31` });
  type Parts = { visits: GNode[]; flagged: GNode[]; started: GNode[]; stopped: GNode[]; bills: GNode[] };
  const parts = async (q: GraphQuery, y: string, a: Ask): Promise<Parts> => {
    const recs = await q.nodes({ layer: 'record', kind: YEAR_KINDS, when: span(y) }, a);
    const inYear = (d: string | null | undefined) => !!d && d.slice(0, 4) === y;
    const own = recs.filter((r) => inYear(r.first_on));
    const meds = await q.nodes({ layer: 'thing', kind: MEDS }, a);
    return {
      visits: own.filter((r) => VISITS.includes(r.kind)).sort((x, z) => (x.first_on ?? '').localeCompare(z.first_on ?? '') || x.id.localeCompare(z.id)),
      flagged: own.filter((r) => r.kind === 'lab_result' && outOfRange(r)).sort((x, z) => (x.first_on ?? '').localeCompare(z.first_on ?? '') || x.id.localeCompare(z.id)),
      started: meds.filter((m) => m.state !== 'mentioned' && inYear(m.first_on)).sort(byName),
      stopped: meds.filter((m) => inYear(m.ended || null)).sort(byName),
      bills: own.filter((r) => r.kind === 'bill'),
    };
  };
  return {
    id: 'year',
    async find(q, a) {
      const last = Number(today().slice(0, 4));
      const out: GroupOut[] = [];
      for (let y = last; y > last - (o.years ?? 6); y--) {
        const p = await parts(q, String(y), a);
        const members = [...p.visits, ...p.flagged, ...p.started, ...p.stopped, ...p.bills].map((n) => n.id);
        if (members.length >= 3) out.push({ key: String(y), title: `Your year ${y}`, members });
      }
      return out;
    },
    async factsText(q, g, a) {
      const members = new Set(g.members);
      const p = await parts(q, g.key, a);
      const keep = (xs: GNode[]) => xs.filter((x) => members.has(x.id));
      const lines = [`In ${g.key}:`];
      const visits = keep(p.visits);
      if (visits.length) {
        const docs = await thingsOf(q, await nodesAt(q, visits.map((v) => v.id), { rel: GROUP_RELS.with, dir: 'out' }, a), a, ['doctor', 'clinic']);
        const real = visits.some((v) => v.kind === 'visit') ? visits.filter((v) => v.kind === 'visit') : visits;
        const done = real.filter((v) => !v.first_on || v.first_on.slice(0, 10) <= today()).length;
        const planned = real.length - done;
        lines.push(`Visits: ${done}${planned ? ` (and ${planned} planned)` : ''}${docs.length ? `, with ${list(docs.map((d) => d.name), 4)}` : ''}.`);
      }
      const flagged = keep(p.flagged);
      if (flagged.length) {
        const items = flagged.slice(0, 8).map((r) => {
          const v = typeof r.props.value === 'number' ? withUnit(r.props.value, typeof r.props.unit === 'string' ? r.props.unit : null) : String(r.props.value_text ?? '');
          return `${r.name.split(':')[0].trim()} ${v} (${plainDay(r.first_on)})`.replace(/\s+/g, ' ').trim();
        });
        lines.push(`Results outside the range on their report: ${items.join('; ')}${flagged.length > 8 ? ` and ${flagged.length - 8} more` : ''}.`);
      }
      const started = keep(p.started);
      if (started.length) lines.push(`Medicines started: ${started.map((m) => `${m.name} (${monthOf(m.first_on)})`).join('; ')}.`);
      const stopped = keep(p.stopped);
      if (stopped.length) lines.push(`Medicines stopped: ${stopped.map((m) => `${m.name}${m.ended ? ` (${monthOf(m.ended)})` : ''}`).join('; ')}.`);
      const bills = keep(p.bills);
      if (bills.length) lines.push(`Bills: ${bills.length}.`);
      return lines.join('\n');
    },
    aiInput: memberLines,
  };
}

/** For the AI summary: one line per member (kind, name, day), at most 40, after the facts. */
async function memberLines(q: GraphQuery, g: GroupOut, a: Ask): Promise<string> {
  const lines: string[] = [];
  for (const id of g.members.slice(0, 40)) {
    const n = await q.node(id, a);
    if (!n) continue;
    lines.push(`- ${n.kind.replace(/_/g, ' ')}: ${n.name}${n.first_on ? ` (${plainDay(n.first_on)})` : ''}`);
  }
  return lines.length ? `Details:\n${lines.join('\n')}` : '';
}

/** Every health recipe, in the order the summaries are offered. */
export function healthGroupRecipes(o: HealthGroupOptions = {}): GroupRecipeAi[] {
  return [conditionRecipe(o), careTeamRecipe(), yearRecipe({ today: o.today })];
}

/** The AI summary prompt (Gemma on the phone). Plain words, only the facts, every number and date copied. */
export const GROUP_PROMPT_REV = 'g1';
export function groupPrompt(input: string, title: string): { system: string; user: string } {
  return {
    system: [
      'You write a short summary of part of one person’s own health record, for that person to read.',
      'Use only the facts given. Every number and every date you write must be copied exactly from the facts.',
      'Do not add numbers, dates, doses, advice, causes or anything that is not in the facts. Do not guess.',
      'Write 2 to 4 short sentences in plain, warm words (6th-grade reading level). No lists, no headings, no markdown.',
    ].join(' '),
    user: `Topic: ${title}\n\nFacts:\n${input}\n\nSummary:`,
  };
}
