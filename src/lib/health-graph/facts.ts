/**
 * Facts worked out in code for Ask (graph-db-v3.md §1c: the walk's unique parts, now fed by the query layer).
 *
 * - `codeFacts`: one numbered fact per record the question reached: its name, its thing's links in words
 *   ("prescribed by Dr. Patel; for type 2 diabetes"), and numbers worked out in code from the app's own row:
 *   next fill and refills, the result against the range printed on its own report and the change since the
 *   result before, cheapest known price and yearly savings, what is due, the last visit. Cards (range, prices)
 *   are built from the row too, never from the AI's text.
 * - `background`: up to 3 reviewed library pages linked to those things, plus up to 3 library resources.
 * - `groupSummary`: for big-picture questions ("how am I doing with my diabetes", "my care team", "this
 *   year"), the matching group's summary (health-graph/groups.ts recipes; the AI summary only while fresh).
 * - `whoIsAsked`: a question about someone else ("my wife", a family member's name) is never answered
 *   from the asker's rows.
 * - `scrubPrivate`: the last guard before a cloud prompt: no line names a private test, medicine or condition.
 *
 * Every read goes through the query layer with the caller's audience: 'cloud' drops sensitive nodes and edges.
 */
import type { GraphRuntime } from '@/lib/health-graph/runtime';
import type { GNode } from '@/lib/pocket-graph/core/model';
import type { Ask } from '@/lib/pocket-graph/core/query';
import { groupsWith, groupText, listGroups, refreshGroups, type GroupSummary } from '@/lib/pocket-graph/groups';
import { privateNodes } from '@/lib/kb/search';
import { isSensitiveName } from '@/lib/sensitive';
import { approvedPoints } from './derive';
import { healthGroupRecipes } from './groups';

/** A card built by code from the record (never from the AI's text), shown when the answer cites the fact. */
export type Card =
  | { type: 'range'; title: string; value: number; unit?: string; usual: [number, number]; date?: string }
  | { type: 'prices'; title: string; items: { label: string; dollars: number; date?: string }[] };
export type Fact = { n: number; ref: string; kind: string; label: string; text: string; source?: string; suggested: boolean; card?: Card; on?: string };

type Row = Record<string, any>;

// ---------- words for the AI ----------

/**
 * Said when nothing in what was searched matches. Never "it is not in your records" as a fact: the search can
 * miss. The answer says it could not find it, and where the person can look.
 */
export const NOT_COVERED =
  'Nothing found in their records matches this question. If it is a general question (what something is, how something works, a symptom, what to do), just answer it, and do not mention their records at all. Only if it asks about something of their own: do not say it is not in their records, and do not guess. Say you could not find it in what you searched, that they can look with Search in the app or in their list of documents, and who else can tell them (their doctor, a pharmacist or the lab).';

/** Replaces the knowledge base's "say it is not in their records" with the same rule as NOT_COVERED. */
export const NOT_FOUND_RULE =
  'If they do not answer the question, say you could not find it in what you searched (not that it is not in their records), and that they can look with Search or in their documents.';

/** Said to a cloud AI when the question is about a private test whose results stay on the phone. */
export const PRIVATE_HIDDEN =
  'Private results (sexual health, HIV, pregnancy, drug tests) stay on their phone and are not sent to you. Do not say whether they were or were not tested or what a result was. Say their private results stay on their phone, and they can see them on the Lab results screen, in the original document, or by asking the on-phone AI.';

const HEAD = 'What their own records say. Use only these for facts about them, and cite each one like [2].';

// ---------- whose question is it? ----------

export type Asked = { kind: 'self'; mentions?: string } | { kind: 'profile'; id: string; name: string; who: string } | { kind: 'other'; who: string };

/** Family words in a question, in English, Spanish and Haitian Creole (the relation they name). */
const FAMILY: { re: RegExp; rel: 'partner' | 'parent' | 'child' | 'other' }[] = [
  { re: /\b(?:my|mi|mis)\s+(wife|husband|spouse|partner|boyfriend|girlfriend|esposa|esposo|pareja|marido|mujer)\b/i, rel: 'partner' },
  { re: /\b(madanm|mari)\s+mwen\b/i, rel: 'partner' },
  { re: /\b(?:my|mi|mis)\s+(mom|mother|mum|mama|mamá|madre|dad|father|papa|papá|padre|parents?|padres)\b/i, rel: 'parent' },
  { re: /\b(manman|papa)\s+mwen\b/i, rel: 'parent' },
  { re: /\b(?:my|mi|mis)\s+(son|daughter|kids?|child|children|baby|hijos?|hijas?|niños?|bebé)\b/i, rel: 'child' },
  { re: /\b(pitit|ti\s*moun)\s+mwen\b/i, rel: 'child' },
  { re: /\b(?:my|mi|mis)\s+(brother|sister|grandma|grandmother|grandpa|grandfather|aunt|uncle|cousin|hermano|hermana|abuela|abuelo|t[ií]a|t[ií]o|primo|prima)\b/i, rel: 'other' },
  { re: /\b(fr[eè]|s[eè]|grann|granpapa|matant|tonton|kouzen)\s+mwen\b/i, rel: 'other' },
];

/** The asker talking about themself ("am I", "do I", "me"). */
const SELF = /\b(i|i'm|am i|do i|should i|can i|me|myself|my own|yo|tengo|debo|puedo|mwen menm|eske m|èske m)\b/i;

/**
 * Who a question is about. A family word ("my wife") or the name of another profile on this phone makes it
 * someone else's question: their profile when one fits, else a person with no records here.
 */
export function whoIsAsked(question: string, people: readonly { id: string; name: string; relation: string }[], active: string): Asked {
  const q = ` ${question.toLowerCase()} `;
  const others = people.filter((p) => p.id !== active);
  // A profile named in the question (first name, whole word).
  for (const p of others) {
    const first = p.name.trim().split(/\s+/)[0]?.toLowerCase();
    if (first && first.length >= 2 && new RegExp(`[^\\p{L}]${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:['’]s)?[^\\p{L}]`, 'u').test(q)) return { kind: 'profile', id: p.id, name: p.name, who: p.name };
  }
  for (const f of FAMILY) {
    const m = f.re.exec(question);
    if (!m) continue;
    const who = m[0].trim();
    // "My mom had diabetes, am I at risk?" is the asker's own question that names family.
    if (SELF.test(question)) return { kind: 'self', mentions: who };
    const fits = others.filter((p) => p.relation === f.rel);
    if (fits.length === 1) return { kind: 'profile', id: fits[0].id, name: fits[0].name, who };
    return { kind: 'other', who };
  }
  return { kind: 'self' };
}

/** Told to the AI when the question is about someone with no records on this phone. */
export const otherPersonRule = (who: string) =>
  `The question is about ${who}, not the person asking. This phone has no records for ${who}. Never use the asker's own records, medicines or results to answer about ${who}. Say you don't have ${who}'s records, and that they can add ${who} as a person in the app (More, then People) to keep ${who}'s records apart. A general health answer is fine.`;

/** Told to the AI when the facts below are another profile's. */
export const profileRule = (name: string, who: string) =>
  `The question is about ${who} (${name}). The records below are ${name}'s, not the asker's. Talk about them as ${name}'s. Never use the asker's own records for ${name}.`;

// ---------- private words ----------

/** Lines that name a private test, medicine or condition taken out (the last guard before a cloud prompt). */
export const scrubPrivate = (text: string, hide: boolean, names: readonly string[] = []): string => {
  if (!hide) return text;
  const low = names.map((n) => n.toLowerCase()).filter((n) => n.length >= 3);
  return text
    .split('\n')
    .filter((l) => !isSensitiveName(l) && !low.some((n) => l.toLowerCase().includes(n)))
    .join('\n');
};

// ---------- dates and money ----------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const day = (iso?: string | null) => {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return m ? `${MONTHS[m - 1]}${d ? ` ${d}` : ''}, ${y}` : String(y);
};
const iso10 = (v: unknown) => (typeof v === 'number' ? new Date(v).toISOString() : String(v ?? '')).slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b.slice(0, 10)}T12:00:00Z`) - Date.parse(`${a.slice(0, 10)}T12:00:00Z`)) / 86_400_000);
const inDays = (today: string, iso: string) => {
  const n = daysBetween(today, iso);
  return n === 0 ? 'today' : n > 0 ? `in ${n} day${n === 1 ? '' : 's'}` : `${-n} day${n === -1 ? '' : 's'} ago`;
};
const usd = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** A condition only suspected (FHIR provisional or differential): never a diagnosis. */
export const isPossible = (n: Pick<GNode, 'props'> | null | undefined) => String(n?.props?.clinical_status ?? '').toLowerCase() === 'suspected';

// ---------- facts ----------

const SKIP_RELS = new Set(['is', 'about', 'mentioned with', 'in group', 'same as']);
const REF = /^([a-z_]+):(.+)$/;

async function rowOf(rt: GraphRuntime, ref: string, scope: string): Promise<Row | null> {
  const m = REF.exec(ref);
  if (!m) return null;
  const [r] = await rt.sql.all<Row>(`SELECT * FROM ${m[1]} WHERE id = ? AND person_id = ?`, m[2], scope).catch(() => [] as Row[]);
  return r ?? null;
}

async function sourceOf(rt: GraphRuntime, ref: string, row: Row | null, ask: Ask): Promise<string | undefined> {
  const m = REF.exec(ref);
  if (m) {
    const [d] = await rt.sql
      .all<{ title: string | null; doc: string }>('SELECT d.title AS title, d.id AS doc FROM provenance p JOIN documents d ON d.id = p.document_id WHERE p.entity_table = ? AND p.entity_id = ? AND d.deleted_at IS NULL LIMIT 1', m[1], m[2])
      .catch(() => [] as { title: string | null; doc: string }[]);
    // The file's own node decides whether a cloud AI may hear its title.
    if (d?.title && (await rt.query.node(`r:documents:${d.doc}`, ask))) return d.title;
  }
  const r = row ?? {};
  if (r.source === 'photo' || r.source === 'scan') return 'a photo';
  if (r.source === 'interview' || r.source === 'manual' || r.source === 'user') return 'what you told the app';
  const real = String(r.source_detail || r.source || '');
  if (real === 'health_records') return 'your hospital record';
  if (real === 'healthkit') return 'Apple Health';
  if (real === 'health_connect') return 'Health Connect';
  return undefined;
}

/** The things a record is (its `is` links), through the query layer. */
async function thingsOf(rt: GraphRuntime, id: string, ask: Ask): Promise<GNode[]> {
  return (await rt.query.neighbors(id, { rel: 'is', dir: 'out', layer: 'thing' }, ask)).map((s) => s.node);
}

const num = (x: unknown) => (x == null || x === '' || Number.isNaN(Number(x)) ? null : Number(x));
/**
 * Above, below or inside the range printed on the report, said in code. The range comes from its own numbers,
 * or from the words on the report ("<5.7", "> OR = 60", "7-25"). '' when there is no range to compare with.
 */
export function labStatus(name: string, value: number | null, low?: unknown, high?: unknown): string {
  const v = value ?? num(/:\s*(-?\d+(?:\.\d+)?)\b/.exec(name)?.[1]);
  let lo = num(low);
  let hi = num(high);
  const range = /report's range ([^,]+)/i.exec(name)?.[1]?.trim() ?? '';
  let strict = false;
  if (lo == null && hi == null) {
    const two = /^(-?\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)$/i.exec(range);
    const one = /^([<>])\s*((?:or\s*)?=)?\s*(\d+(?:\.\d+)?)$/i.exec(range);
    if (two) [lo, hi] = [Number(two[1]), Number(two[2])];
    else if (one) {
      if (one[1] === '<') hi = Number(one[3]);
      else lo = Number(one[3]);
      strict = !one[2];
    }
  }
  if (v == null || (lo == null && hi == null)) return '';
  const words = lo != null && hi != null ? `${lo}-${hi}` : lo != null ? `${strict ? 'above' : 'at least'} ${lo}` : `${strict ? 'under' : 'up to'} ${hi}`;
  if (hi != null && (v > hi || (strict && v === hi))) return `ABOVE the range on their report (${words})`;
  if (lo != null && (v < lo || (strict && v === lo))) return `BELOW the range on their report (${words})`;
  return `INSIDE the range on their report (${words})`;
}

/** One record as a numbered fact (n is set by the caller). Null when the audience may not see it. */
export async function codeFact(rt: GraphRuntime, ref: string, ask: Ask, today: string): Promise<Omit<Fact, 'n'> | null> {
  const scope = ask.scope;
  if (!scope) return null;
  const node = await rt.query.node(`r:${ref}`, ask);
  if (!node || node.layer === 'source') return null;
  const row = await rowOf(rt, ref, scope);
  const table = ref.split(':')[0];
  const out: string[] = [node.name];
  const things = await thingsOf(rt, node.id, ask);
  if (isPossible(node) || things.some(isPossible)) out.push('POSSIBLE, NOT CONFIRMED: a doctor listed this as something to check, not a diagnosis. Never say they have it');

  // The thing's links, in words ("prescribed by Dr. Anita Patel; for type 2 diabetes").
  if (things.length) {
    const links = (await rt.query.neighbors(things.map((t) => t.id), { dir: 'out', layer: 'thing', limit: 40 }, ask)).filter((s) => !SKIP_RELS.has(s.edge.rel) && s.node.kind !== 'topic');
    const said = links.slice(0, 4).map((s) => {
      const ended = s.edge.valid_until ? (s.edge.valid_until === 'ended' ? ' (in the past)' : ` (until ${day(s.edge.valid_until)})`) : '';
      return `${s.edge.rel} ${s.node.name}${isPossible(s.node) ? ' (possible, not confirmed)' : ''}${s.edge.suggested ? ' (not confirmed)' : ''}${ended}`;
    });
    if (said.length) out.push(said.join('; '));
  }

  const r = row ?? {};
  let card: Card | undefined;
  switch (table) {
    case 'prescriptions':
      if (r.next_fill_on) out.push(`runs out about ${day(r.next_fill_on)} (${inDays(today, r.next_fill_on)})`);
      if (r.refills_left === 0) out.push('no refills left: the prescriber must send a new prescription');
      break;
    case 'medications': {
      const prices = await rt.sql.all<Row>('SELECT * FROM med_prices WHERE medication_id = ? AND person_id = ? AND deleted_at IS NULL ORDER BY price_cents', String(r.id ?? ''), scope).catch(() => [] as Row[]);
      if (prices.length) {
        const lo = prices[0];
        const hi = prices[prices.length - 1];
        const [rx] = await rt.sql.all<Row>('SELECT days_supply FROM prescriptions WHERE medication_id = ? AND person_id = ? AND days_supply IS NOT NULL LIMIT 1', String(r.id ?? ''), scope).catch(() => [] as Row[]);
        const fills = Math.round(365 / Number(rx?.days_supply || 30));
        const now = prices.find((x) => x.source === 'person');
        const vs = now && now !== lo ? now : hi;
        out.push(`cheapest known: ${usd(lo.price_cents)} at ${lo.seller}${lo.quantity_text ? ` for ${lo.quantity_text}` : ''}${lo.checked_at ? ` (checked ${day(iso10(lo.checked_at))})` : ''}`);
        if (vs !== lo && vs.price_cents > lo.price_cents) out.push(`${usd(vs.price_cents - lo.price_cents)} less than ${vs === now ? 'what they pay now' : vs.seller} each fill, about ${usd(Math.round(((vs.price_cents - lo.price_cents) * fills) / 100) * 100)} a year`);
        if (prices.length >= 2)
          card = { type: 'prices', title: node.name, items: prices.slice(0, 5).map((x) => ({ label: x.source === 'person' ? 'What you pay now' : String(x.seller), dollars: x.price_cents / 100, date: x.checked_at ? iso10(x.checked_at) : undefined })) };
      }
      break;
    }
    case 'lab_results': {
      const v = Number(r.value);
      const has = r.value != null && !Number.isNaN(v);
      const said = labStatus(node.name, has ? v : null, r.ref_low, r.ref_high);
      if (said) out.push(said);
      // The result before this one, from the thing's series (numbers worked out in code).
      if (has && things[0]) {
        const s = await rt.query.series(things[0].id, {}, ask);
        const pts = s.points.length ? [...s.points] : [];
        const at = pts.findIndex((p) => p.record === node.id);
        const prev = at > 0 ? pts[at - 1] : null;
        if (prev) {
          const d = Math.round((v - prev.value) * 100) / 100;
          out.push(`was ${prev.value}${r.unit ? ` ${r.unit}` : ''} on ${day(prev.day)} (${d > 0 ? 'up' : d < 0 ? 'down' : 'no change'}${d ? ` ${Math.abs(d)}` : ''})`);
        }
      }
      if (has && r.ref_low != null && r.ref_high != null && Number(r.ref_high) > Number(r.ref_low))
        card = { type: 'range', title: node.name, value: v, unit: r.unit ?? undefined, usual: [Number(r.ref_low), Number(r.ref_high)], date: r.observed_on ?? undefined };
      break;
    }
    case 'vitals': {
      // The usual adult range, said in code: the AI got it wrong when left to itself. Not a diagnosis.
      const bp = /(\d{2,3})\s*\/\s*(\d{2,3})/.exec(node.name);
      if (bp) {
        const [sys, dia] = [Number(bp[1]), Number(bp[2])];
        out.push(sys >= 120 || dia >= 80 ? 'above the usual range for adults (under 120/80)' : sys < 90 || dia < 60 ? 'below the usual range for adults (90/60 to 120/80)' : 'inside the usual range for adults (under 120/80)');
      }
      break;
    }
    case 'care_orders':
      if (r.due_by) out.push(`due by ${day(r.due_by)} (${inDays(today, r.due_by)})`);
      if (r.state && r.state !== 'done') out.push(`still ${String(r.state).replace('_', ' ')}`);
      break;
    case 'bills':
      if (r.due_on) out.push(`due ${day(r.due_on)} (${inDays(today, r.due_on)})`);
      break;
    case 'care_contacts': {
      const [ev] = await rt.sql.all<{ at: number }>("SELECT max(at) AS at FROM contact_events WHERE contact_id = ? AND person_id = ? AND kind IN ('visit','telehealth')", String(r.id ?? ''), scope).catch(() => [] as { at: number }[]);
      if (ev?.at) out.push(`last visit ${day(iso10(ev.at))}`);
      break;
    }
    case 'visit_summaries': {
      const more = [r.summary, r.found, r.med_changes, r.tests, r.follow_up].filter(Boolean).join(' ');
      if (more) out.push(String(more).slice(0, 400));
      break;
    }
  }
  const source = await sourceOf(rt, ref, row, ask);
  return { ref, kind: node.kind, label: node.name, text: out.join('. ').replace(/\.\./g, '.'), source, suggested: node.suggested, card, on: iso10(node.last_on ?? node.first_on ?? '') || undefined };
}

/** Facts for the records an answer reached, numbered from `n0`, at most `max`. */
export async function codeFacts(rt: GraphRuntime, refs: readonly string[], ask: Ask, o: { today: string; n0?: number; max?: number }): Promise<Fact[]> {
  const out: Fact[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    if (out.length >= (o.max ?? 12)) break;
    if (seen.has(ref) || ref.startsWith('documents:')) continue;
    seen.add(ref);
    const f = await codeFact(rt, ref, ask, o.today).catch(() => null);
    if (f) out.push({ ...f, n: (o.n0 ?? 1) + out.length });
  }
  return newestFirst(out, o.n0 ?? 1);
}

const unitKey = (u: string) => u.toLowerCase().replace(/\s+/g, '').replace(/1\.73m\^?2$/, '1.73');
const DATED = new Set(['lab_results', 'vitals', 'visit_summaries']);
/** Results, readings and visits each in date order, newest first, in the places they already had. */
function newestFirst(facts: Fact[], n0: number): Fact[] {
  const out = [...facts];
  for (const table of DATED) {
    const at = out.flatMap((f, i) => (f.ref.startsWith(`${table}:`) ? [i] : []));
    const sorted = at.map((i) => out[i]).sort((a, b) => (b.on ?? '').localeCompare(a.on ?? ''));
    at.forEach((i, k) => (out[i] = sorted[k]));
    if (table === 'visit_summaries' && at.length > 1 && sorted[0].on) out[at[0]] = { ...sorted[0], text: `MOST RECENT VISIT: ${sorted[0].text}` };
  }
  return out.map((f, i) => ({ ...f, n: n0 + i }));
}

/**
 * How each test among the facts moved over time, worked out in code: a small AI reading a list of results
 * called a falling number "a steady increase".
 */
export async function trends(rt: GraphRuntime, facts: readonly Fact[], ask: Ask): Promise<string> {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const f of facts) {
    if (lines.length >= 4 || !f.ref.startsWith('lab_results:')) continue;
    const [thing] = await thingsOf(rt, `r:${f.ref}`, ask);
    if (!thing || seen.has(thing.id)) continue;
    seen.add(thing.id);
    // From the results themselves, in the newest one's unit ("mL/min/1.73m2" and "mL/min/1.73" are one unit).
    const all = (await rt.query.neighbors(thing.id, { rel: 'is', dir: 'in', layer: 'record', kind: 'lab_result', limit: 200 }, ask).catch(() => [])).map((x) => x.node);
    const pts = all
      .flatMap((n) => {
        const m = /:\s*(-?\d+(?:\.\d+)?)\s*([^,]*)/.exec(n.name);
        const on = iso10(n.first_on ?? '');
        return m && on ? [{ v: Number(m[1]), u: m[2].trim(), k: unitKey(m[2]), on }] : [];
      })
      .sort((x, y) => x.on.localeCompare(y.on));
    const last = pts[pts.length - 1];
    if (!last) continue;
    const same = pts.filter((p) => p.k === last.k);
    const first = same[0];
    if (same.length < 3 || first.on === last.on) continue;
    const d = Math.round((last.v - first.v) * 100) / 100;
    const u = last.u ? ` ${last.u}` : '';
    const peak = same.reduce((a, b) => (b.v > a.v ? b : a));
    lines.push(`${thing.name}: ${first.v}${u} on ${day(first.on)}, now ${last.v}${u} on ${day(last.on)}. ${d > 0 ? `It went UP by ${d}` : d < 0 ? `It went DOWN by ${-d}` : 'No change'} over ${same.length} results.${peak.v > Math.max(first.v, last.v) ? ` The highest in between was ${peak.v}${u} on ${day(peak.on)}.` : ''}`);
  }
  return lines.length ? `Change over time, worked out by the app (say it this way, never the opposite; if they ask whether a number is better, worse or changing, START your answer with this):\n${lines.join('\n')}` : '';
}

/** Reviewed library pages linked to the facts' things (at most 3), and library resources (at most 3). */
export async function background(rt: GraphRuntime, refs: readonly string[], ask: Ask, n0: number): Promise<Fact[]> {
  if (!refs.length) return [];
  const things = (await rt.query.neighbors(refs.map((r) => `r:${r}`), { rel: 'is', dir: 'out', layer: 'thing', limit: 60 }, ask)).map((s) => s.node.id);
  if (!things.length) return [];
  const pages = await rt.query.neighbors([...new Set(things)], { dir: 'both', layer: 'approved', limit: 60 }, ask);
  const lib = approvedPoints();
  const byRef = new Map(lib.map((p) => [p.ref, p]));
  const pick = (re: RegExp, max: number) => [...new Map(pages.filter((s) => re.test(s.node.id)).map((s) => [s.node.id, s.node])).values()].slice(0, max);
  const chosen = [...pick(/^(lab|panel|topic|supp|drug):/, 3), ...pick(/^(place|price):/, 3)];
  return chosen
    .map((n) => ({ n: 0, ref: n.id, kind: n.kind, label: n.name, text: (byRef.get(n.id)?.text ?? n.name).slice(0, 300), source: 'the app’s health library', suggested: false }))
    .filter((f) => !(ask.audience === 'cloud' && byRef.get(f.ref)?.sensitive))
    .map((f, i) => ({ ...f, n: n0 + i }));
}

// ---------- what a question asks to see: whole lists, or everything ----------

/**
 * The record tables a question is about, in the order to show them. A search finds records that share the
 * question's words; "what is my health situation" or "what do I take" shares none, so these are read whole.
 * [] = the question is not about a list (the search alone decides).
 */
export type RecordTable = 'conditions' | 'medications' | 'allergies' | 'lab_results' | 'vitals' | 'care_contacts' | 'visit_summaries' | 'procedures' | 'vaccines' | 'care_orders' | 'coverages';
const EVERYTHING: RecordTable[] = ['conditions', 'medications', 'allergies', 'vitals', 'lab_results', 'visit_summaries', 'care_orders', 'care_contacts', 'procedures', 'vaccines', 'coverages'];
const plainQ = (q: string) =>
  q
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2019']/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const WHOLE = new RegExp(
  '\\b(' +
    [
      'my (overall |whole |current |general |entire )?(health|medical|health care|healthcare)( (situation|status|picture|summary|record|records|history|info|information|profile|condition|overview|data|story|state))?$',
      'my (overall |whole |current |general |entire )?(health|medical) (situation|status|picture|summary|records?|history|profile|overview)',
      'how am i( doing)?$', 'how am i doing (overall|in general|health wise|these days|lately|right now)', 'am i (healthy|ok|okay|doing (ok|okay|well))$', 'whats (wrong|going on) with (me|my health|my body)',
      'what (do|should) (you|i) know about (me|my health|myself)', 'tell me (about|everything about) (me|myself|my health)', 'everything about (me|my health)', 'what should i (do next|focus on|work on|know about my health)', '(summarize|summary of|overview of|review) (me|my health|my records?)', 'health (check|summary|overview)$', 'big picture',
      'mi (estado de )?salud( en general)?$', '(situacion|estado|resumen|historial) (de|medico|medica)( de)?( mi)?( salud)?$', 'como (estoy|voy)( de salud)?$', 'que (tengo|sabes de mi)$', 'estoy (sano|sana|bien)$', 'todo sobre mi( salud)?',
      'sante (mwen|m)( ye)?( an jeneral)?$', 'kijan (mwen|m) ye', 'sitiyasyon sante', 'tout sou (mwen|sante m|sante mwen)', 'rezime sante',
    ].join('|') +
    ')',
);
const TOPIC: [RecordTable[], RegExp][] = [
  [['medications', 'allergies'], /\b(what|which|list|show|all|que|cuales|ki|kisa|my|mis|how many|cuant\w+)\b.*\b(medicines?|medications?|meds|pills|prescriptions|drugs|medicinas?|medicamentos?|pastillas|medikaman|grenn)\b|\bwhat (do|am) i (take|taking|on)\b|\bque tomo\b/],
  [['allergies'], /\b(allerg\w*|alerg\w*|aleji)\b/],
  [['conditions'], /\b(conditions?|diagnos\w*|illness\w*|diseases?|health problems?|condiciones|enfermedad\w*|maladi|dyagnostik)\b/],
  [['lab_results'], /\b(labs?|blood ?(work|tests?)|lab results?|test results?|my results?|my (last |latest |recent )?tests?|analisis|resultados|examenes|rezilta|tes san)\b/],
  [['vitals'], /\b(blood pressure|bp|vitals?|readings?|weight|pulse|heart rate|blood sugar|presion|peso|azucar|tansyon|pwa)\b/],
  [['care_contacts', 'visit_summaries'], /\b(my (doctors?|care team|providers?|specialists?|pharmacy|clinic)|who (is|are) my|mi (medico|medica|doctora?|farmacia)|mis (medicos|doctores)|doktè m|dokte (mwen|m))\b/],
  [['visit_summaries', 'care_contacts'], /\b((last|latest|recent|next) (visit|appointment|checkup|time i saw)|(last|ever) (see|saw|seen) (a |my |the )?(doctor|dr)|ultima (visita|cita)|denye (vizit|randevou))\b/],
  [['vaccines'], /\b(vaccin\w*|shots?|immuni\w+|vacunas?|vaksen)\b/],
  [['care_orders', 'vaccines', 'lab_results'], /\b(do i need|need any|what|which|que|ki)\b.*\b(tests?|shots?|vaccines?|screenings?|checkups?|examenes|analisis|vacunas|tes|vaksen)\b.*\b(soon|due|next|need|now|pronto|toca|necesito|bezwen)\b/],
  [['care_orders', 'lab_results', 'conditions', 'medications', 'visit_summaries'], /\b(ask|tell|talk|preguntar\w*|decir\w*|mande|di)\b.*\b(doctor|dr|medico|medica|doctora|dokte)\b/],
  [['procedures'], /\b(surger\w+|operations?|procedures?|cirugias?|operasyon)\b/],
  [['care_orders', 'visit_summaries'], /\b(referrals?|orders?|follow ?ups?|am i due|overdue|to ?do|pendientes?|referido)\b/],
  [['coverages'], /\b(insurance|coverage|insured|copay|deductible|seguro|asirans)\b/],
];
/** Lists the app can show itself, exactly as saved, under an answer. */
const SHOWN: RecordTable[] = ['medications', 'allergies', 'conditions', 'vaccines', 'procedures', 'care_orders'];
/** A question about family history ("does anyone in my family have heart disease?"): never the person's own list. */
const FAMILY_Q = /\b(family|families|relatives?|mother|father|mom|mum|dad|parents?|siblings?|brothers?|sisters?|grand\w+|aunts?|uncles?|cousins?|hereditary|runs? in|familia\w*|madre|padre|mama|papa|hermanos?|hermanas?|abuel\w+|fanmi|manman|fre)\b/;
export const listsShown = (q: string): RecordTable[] => {
  const t = tablesAsked(q);
  if (isWholeHealth(q)) return ['conditions', 'medications', 'allergies', 'vitals', 'lab_results', 'care_orders'];
  // "Does my mother have heart disease?" names a disease but is not asking for their own conditions.
  return t.filter((x) => SHOWN.includes(x) && !(x === 'conditions' && FAMILY_Q.test(plainQ(q))));
};
/** "What medicines do I take?", "show my allergies": only the list is wanted, so the app answers with it, no AI. */
const JUST_LIST =
  /^((please |por favor )?(what|which|list|show|tell|give|que|cuales|cual|ki|kisa|muestr\w+|montre)( me| m)?( all)?( (is|are|son|es|ki|of))?( (my|the|mis|mi|las|los|all))?( current)? ?(medicines?|medications?|meds|pills|prescriptions|allerg\w+|alergias?|conditions?|health problems|vaccines?|shots|medicinas?|medicamentos?|pastillas|condiciones|enfermedades|vacunas|medikaman|aleji|kondisyon|maladi|vaksen)( (do|am|are|have|did) i( (take|taking|on|have|had|got|gotten|using|use))?( now| right now)?| tomo| tengo| estoy tomando| m (ap )?(pran|genyen)| mwen (ap )?(pran|genyen|yo))?|what (do|am) i (take|taking|on)|que tomo|(my|mis) (medicines?|medications?|meds|allergies|conditions|vaccines|medicinas|alergias|condiciones|vacunas)|what am i allergic to|a que soy alergic[oa])$/;
export const isJustList = (q: string): boolean => JUST_LIST.test(plainQ(q)) && tablesAsked(q).length > 0;
export const isWholeHealth = (q: string) => WHOLE.test(plainQ(q));
export function tablesAsked(q: string): RecordTable[] {
  const t = plainQ(q);
  if (WHOLE.test(t)) return EVERYTHING;
  return [...new Set(TOPIC.filter(([, re]) => re.test(t)).flatMap(([x]) => x))];
}

/** How many of each list go to the AI: every condition, medicine and allergy; the newest of the rest. */
const KEEP: Record<RecordTable, number> = { conditions: 15, medications: 15, allergies: 8, lab_results: 8, vitals: 3, care_contacts: 4, visit_summaries: 2, procedures: 4, vaccines: 4, care_orders: 4, coverages: 2 };

/** One entry per test or reading ("HbA1c: 7.1 %, …" → "hba1c"); other records by their whole name. */
const nameKey = (table: RecordTable, name: string) => (table === 'lab_results' || table === 'vitals' ? name.replace(/:.*$/, '') : name).toLowerCase().trim();

/**
 * The records of those tables, best first: current ones the person said yes to, then suggested ones; one per
 * name (a lab's or reading's newest). Read through the query layer, so a cloud AI never gets a private one.
 */
export async function recordsIn(rt: GraphRuntime, tables: readonly RecordTable[], ask: Ask): Promise<string[]> {
  const out: string[] = [];
  const one = tables.length <= 2;
  const seen = new Set<string>();
  const keepHome = ask.audience === 'cloud' ? (await privateNodes(rt.sql, ask.scope ?? '')).ids : new Set<string>();
  for (const table of tables) {
    const rows = await rt.sql
      .all<{ id: string; name: string }>(
        `SELECT n.id AS id, n.name AS name FROM pg_nodes n WHERE n.scope = ? AND n.layer = 'record' AND n.id LIKE ? AND n.ended IS NULL AND n.state = 'current' ORDER BY n.suggested, COALESCE(n.last_on, n.first_on, '') DESC, n.updated_at DESC LIMIT 200`,
        ask.scope ?? '',
        `r:${table}:%`,
      )
      .catch(() => [] as { id: string; name: string }[]);
    let n = 0;
    // Results: each test's newest, the ones outside their report's range first.
    const off = (x: { name: string }) => (table === 'lab_results' && /, (low|high|abnormal|critical)\b/i.test(x.name) ? 0 : 1);
    const newest = new Map<string, { id: string; name: string }>();
    for (const r of rows) {
      const k = nameKey(table, r.name);
      if (!newest.has(k)) newest.set(k, r);
    }
    for (const r of [...newest.values()].sort((a, b) => off(a) - off(b))) {
      // A form saves the two blood pressure numbers as results as well; the reading itself is already listed.
      if (table === 'lab_results' && /^(sbp|dbp):/i.test(r.name) && out.some((id) => id.startsWith('vitals:'))) continue;
      if (n >= KEEP[table] * (one ? 2 : 1)) break;
      if (keepHome.has(r.id) || !(await rt.query.node(r.id, ask))) continue;
      // "HGB A1C" and "HEMOGLOBIN A1c" are one test; "Metformin 1000 mg" and "Metformin HCl 1000 mg" one medicine.
      if (table === 'lab_results' || table === 'medications') {
        const [thing] = await thingsOf(rt, r.id, ask);
        const k = thing ? `${thing.id}|${table === 'medications' ? (/\d[\d.,]*\s*(mg|mcg|g|units?|iu|ml)\b/i.exec(r.name)?.[0] ?? '').toLowerCase().replace(/[\s,]/g, '') : ''}` : '';
        if (k && seen.has(k)) continue;
        if (k) seen.add(k);
      }
      out.push(r.id.slice(2));
      n++;
    }
  }
  return out;
}

// ---------- big-picture questions ----------

const BIG = /\b(overall|how am i doing|how'?s my|everything about|big picture|summary|summar\w+|this year|last year|my care team|my doctors|en general|c[oó]mo voy|todo sobre|este a[nñ]o|mi equipo|an jeneral|kijan m ap fè|tout sou|ane sa a)\b/i;
export const isBigPicture = (q: string) => BIG.test(q);

/**
 * The group summary a big-picture question is about: a condition it names, the care team, or a year.
 * The facts summary unless the AI summary is fresh (groupText). Null when none fits.
 */
export async function groupSummary(rt: GraphRuntime, question: string, ask: Ask, named: readonly string[]): Promise<GroupSummary | null> {
  if (!ask.scope || !isBigPicture(question)) return null;
  const o = { sql: rt.sql, q: rt.query, recipes: healthGroupRecipes() };
  let groups = await listGroups(rt.sql, ask.scope).catch(() => []);
  if (!groups.length) {
    // Never built yet: build them now (facts only, quick), at most 1.5 s.
    await Promise.race([refreshGroups(o, ask.scope).catch(() => null), new Promise((r) => setTimeout(r, 1500))]);
    groups = await listGroups(rt.sql, ask.scope).catch(() => []);
  }
  if (!groups.length) return null;
  let id: string | undefined;
  for (const t of named) {
    const ids = await groupsWith(rt.sql, ask.scope, t).catch(() => [] as string[]);
    id = groups.find((g) => g.recipe === 'condition' && ids.includes(g.id))?.id;
    if (id) break;
  }
  if (!id && /care team|doctors|equipo|ekip/i.test(question)) id = groups.find((g) => g.recipe === 'care-team' || g.key === 'care-team')?.id;
  if (!id) {
    const y = /\b(20\d\d)\b/.exec(question)?.[1] ?? (/(this year|este a[nñ]o|ane sa a)/i.test(question) ? new Date().getFullYear().toString() : null);
    if (y) id = groups.find((g) => g.key === y)?.id;
  }
  if (!id) return null;
  const g = await groupText(o, id, ask).catch(() => null);
  if (!g || ask.audience !== 'cloud') return g;
  // The saved summary is written for the phone: one that names something private never goes to a cloud AI.
  const said = g.text.toLowerCase();
  return (await privateNodes(rt.sql, ask.scope)).names.some((n) => said.includes(n.toLowerCase())) ? null : g;
}

/** The groups a thing is in, with their summaries, for the thing page (this device only). */
export async function groupsOfThing(rt: GraphRuntime, thingId: string, ask: Ask): Promise<GroupSummary[]> {
  if (!ask.scope) return [];
  const o = { sql: rt.sql, q: rt.query, recipes: healthGroupRecipes() };
  const ids = await groupsWith(rt.sql, ask.scope, thingId).catch(() => [] as string[]);
  const out: GroupSummary[] = [];
  for (const id of ids.slice(0, 3)) {
    const g = await groupText(o, id, ask).catch(() => null);
    if (g?.text) out.push(g);
  }
  return out;
}

// ---------- packing ----------

export function pack(facts: readonly Fact[], bg: readonly Fact[], o: { missing?: readonly string[]; hidden?: boolean; group?: { n: number; title: string; text: string } | null } = {}): string {
  const lines = facts.map((f) => `[${f.n}] ${f.text}${f.source ? `. Source: ${f.source}` : ''}${f.suggested ? ' (not confirmed by them yet)' : ''}`);
  let text = lines.join('\n');
  while (text.length > 7000 && lines.length > 5) {
    lines.pop();
    text = lines.join('\n');
  }
  return [
    o.group ? `A summary of this part of their health, worked out from their records (cite it like [${o.group.n}]):\n[${o.group.n}] ${o.group.title}: ${o.group.text}` : '',
    text ? `${HEAD}\n${text}` : '',
    o.missing?.length ? `Nothing found in their records about: ${o.missing.join(', ')}. For that part, say you could not find it in what you searched (not that it is not there), and do not guess.` : '',
    o.hidden ? PRIVATE_HIDDEN : '',
    bg.length ? `General health information (not about them; cite the same way):\n${bg.map((f) => `[${f.n}] ${f.text}`).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
