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
import { isSensitiveName } from '@/lib/sensitive';
import { approvedPoints } from './derive';
import { healthGroupRecipes } from './groups';

/** A card built by code from the record (never from the AI's text), shown when the answer cites the fact. */
export type Card =
  | { type: 'range'; title: string; value: number; unit?: string; usual: [number, number]; date?: string }
  | { type: 'prices'; title: string; items: { label: string; dollars: number; date?: string }[] };
export type Fact = { n: number; ref: string; kind: string; label: string; text: string; source?: string; suggested: boolean; card?: Card };

type Row = Record<string, any>;

// ---------- words for the AI ----------

/**
 * Said when nothing in what was searched matches. Never "it is not in your records" as a fact: the search can
 * miss. The answer says it could not find it, and where the person can look.
 */
export const NOT_COVERED =
  'Nothing found in their records matches this question. Do not say it is not in their records, and do not guess: say you could not find it in what you searched, and that they can look for it with Search in the app or in their list of documents. Say who else can tell them: their doctor, a pharmacist or the lab. A general health question can still get a general answer.';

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
      if (has && r.ref_high != null && v > r.ref_high) out.push(`above the range on their report (${r.ref_low ?? ''}-${r.ref_high})`);
      else if (has && r.ref_low != null && v < r.ref_low) out.push(`below the range on their report (${r.ref_low}-${r.ref_high ?? ''})`);
      else if (has && r.ref_low != null && r.ref_high != null) out.push(`inside the range on their report (${r.ref_low}-${r.ref_high})`);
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
  return { ref, kind: node.kind, label: node.name, text: out.join('. ').replace(/\.\./g, '.'), source, suggested: node.suggested, card };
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
  return out;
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
  return groupText(o, id, ask).catch(() => null);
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
