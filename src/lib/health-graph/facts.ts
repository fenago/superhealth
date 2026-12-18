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
import { BRANDS } from '@/lib/kb/vocab';
import { isSensitiveName } from '@/lib/sensitive';
import { approvedPoints } from './derive';
import { healthGroupRecipes } from './groups';

/** A card built by code from the record (never from the AI's text), shown when the answer cites the fact. */
export type Card =
  | { type: 'range'; title: string; value: number; unit?: string; usual: [number, number]; date?: string }
  | { type: 'prices'; title: string; items: { label: string; dollars: number; date?: string }[] };
/** `thing`: the thing a result is of (one test across its names at different labs), to mark the newest of each. */
export type Fact = { n: number; ref: string; kind: string; label: string; text: string; source?: string; suggested: boolean; card?: Card; on?: string; thing?: string; /** A lab result that is its test's newest (of all saved, not only those shown). */ newest?: boolean };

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

export type Asked = { kind: 'self'; mentions?: string; family?: string } | { kind: 'profile'; id: string; name: string; who: string } | { kind: 'other'; who: string };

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

/** About a relative's illness in the past: what a family history in their own records says. */
const FAMILY_HISTORY = /\b(history|how old|what age|at what age|when (did )?(she|he|they) (got|get|had|have|was|were)|did (she|he|they) (have|get)|(she|he|they) (had|got)|died|passed away|run(s)? in|historia|antecedentes|que edad|cuantos anos|tuvo|murio|istwa|ki laj)\b/i;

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
    // "How old was my mom when she got heart disease?": their own family history answers it.
    if (FAMILY_HISTORY.test(question)) return { kind: 'self', family: who };
    return { kind: 'other', who };
  }
  return { kind: 'self' };
}

/**
 * The question as a search in that person's own records: "what inhaler does my son take" searched in Leo's records
 * read "my son" as Leo's son and found nothing. The family words and their name come out.
 */
export function searchAsProfile(question: string, who: string, name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? '';
  let q = who && who !== name ? question.split(who).join(' ') : question;
  if (first.length >= 2) q = q.replace(new RegExp(`(^|[^\\p{L}])${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:['’]s)?(?=[^\\p{L}]|$)`, 'giu'), '$1 ');
  q = q.replace(/\s+/g, ' ').trim();
  return q.length >= 3 ? q : question;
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
const yearsSince = (today: string, iso: string) => {
  const d = daysBetween(iso.length === 4 ? `${iso}-07-01` : iso.length === 7 ? `${iso}-15` : iso, today);
  const y = Math.floor(d / 365.25);
  const m = Math.floor((d - y * 365.25) / 30.44);
  if (y < 1) return m < 1 ? 'less than a month' : `about ${m} month${m === 1 ? '' : 's'}`;
  // The months too, so the AI copies "5 years and 9 months" instead of doing its own subtraction (it said 4).
  return iso.length === 4 ? `about ${y} year${y === 1 ? '' : 's'}` : `${y} year${y === 1 ? '' : 's'}${m ? ` and ${m} month${m === 1 ? '' : 's'}` : ''}`;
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

  // A result's own lab, and the doctor on its own report: the test's links gather every lab and doctor over the
  // years, so "HEMOGLOBIN A1c 6.8 (Quest)" read "tested at Gulf Palms VA Clinic; … tested at Quest".
  const OWN_RELS = new Set(['tested at', 'ordered by']);
  const own: string[] = [];
  if (table === 'lab_results') {
    const mine = await rt.query.neighbors(node.id, { dir: 'out', limit: 20 }, ask).catch(() => []);
    const rep = mine.filter((x) => x.edge.rel === 'in report').map((x) => x.node.id);
    const fromRep = rep.length ? await rt.query.neighbors(rep, { dir: 'out', limit: 20 }, ask).catch(() => []) : [];
    for (const rel of ['ordered by', 'tested at']) {
      const hit = mine.find((x) => x.edge.rel === rel) ?? fromRep.find((x) => x.edge.rel === rel);
      if (hit) own.push(`${rel} ${hit.node.name}`);
    }
  }
  // The thing's links, in words ("prescribed by Dr. Anita Patel; for type 2 diabetes").
  if (things.length || own.length) {
    const links = (things.length ? await rt.query.neighbors(things.map((t) => t.id), { dir: 'out', layer: 'thing', limit: 40 }, ask) : []).filter(
      (s) => !SKIP_RELS.has(s.edge.rel) && s.node.kind !== 'topic' && !(table === 'lab_results' && OWN_RELS.has(s.edge.rel)),
    ).filter((s) => {
      // A link that ended before this record began says nothing about it (a pharmacy left before this bottle).
      const began = String(row?.started_on ?? node.first_on ?? '');
      const until = s.edge.valid_until;
      return !(began && until && until !== 'ended' && until.slice(0, 10) < began.slice(0, 10));
    });
    const said = own.concat(links.slice(0, 4 - own.length).map((s) => {
      const ended = s.edge.valid_until ? (s.edge.valid_until === 'ended' ? ' (in the past)' : ` (until ${day(s.edge.valid_until)})`) : '';
      return `${s.edge.rel} ${s.node.name}${isPossible(s.node) ? ' (possible, not confirmed)' : ''}${s.edge.suggested ? ' (not confirmed)' : ''}${ended}`;
    }));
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
      // Said in code: a small AI read "Metformin 500 mg, twice a day" with no word of the stop and said "yes, still taking it".
      if (r.taking === 'no' || r.stopped_on) out.push(`STOPPED${r.stopped_on ? ` on ${day(String(r.stopped_on))}` : ''}: they do NOT take this now${r.stop_reason ? ` (${String(r.stop_reason).replace(/_/g, ' ')})` : ''}`);
      else if (r.taking === 'yes' || r.started_on) out.push(`taking it now${r.started_on ? `, since ${day(String(r.started_on))}` : ''}`);
      // A visit note after it changed the dose: said on the medicine itself, so any answer that names it has the new
      // dose ("when did I start my water pill?" said "20 mg, taken now" after a note raised it to 40).
      if (!(r.taking === 'no' || r.stopped_on) && r.id) {
        const [nw] = await newerDoseNotes(rt, scope, [r]);
        if (nw) {
          // The dose they take NOW leads the line, worked out in code: a small AI read "Torsemide 20 mg … DOSE CHANGED"
          // and still said 20 mg. The old dose is kept, marked old.
          const to = /\bto\s+(\d+(?:\.\d+)?\s?(?:mg|mcg|units?|meq|ml))\b/i.exec(nw.said);
          if (to) {
            const amount = /\d+(?:\.\d+)?\s?(?:mg|mcg|units?|meq|ml)\b/i;
            const was = amount.exec(out[0])?.[0];
            if (was) out[0] = out[0].replace(amount, `${to[1].trim()} NOW (was ${was} until ${nw.on})`);
          }
          out.push(`DOSE CHANGED by a newer visit note (${nw.on}): "${nw.said}"${to ? '' : '; the saved dose above is older'}`);
        }
      }
      // What it is for, as they saved it, when no condition link says it ("low potassium from the water pill" is
      // not a condition, so the graph had no link for it and the reason never reached the AI).
      if (r.reason && !out.some((x) => new RegExp(`\\bfor [^;]*${String(r.reason).split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(x))) out.push(`taken for: ${r.reason} (as saved)`);
      const all = await rt.sql.all<Row>('SELECT * FROM med_prices WHERE medication_id = ? AND person_id = ? AND deleted_at IS NULL ORDER BY price_cents', String(r.id ?? ''), scope).catch(() => [] as Row[]);
      // Prices from the last year: a copay from two years and another plan ago is not what it costs now.
      const yearAgo = new Date(Date.parse(`${today}T12:00:00Z`) - 365 * 86_400_000).getTime();
      const fresh = all.filter((x) => Number(x.checked_at ?? 0) >= yearAgo);
      const prices = fresh.length ? fresh : all;
      const old = !fresh.length && all.length > 0;
      if (prices.length) {
        const lo = prices[0];
        const hi = prices[prices.length - 1];
        const [rx] = await rt.sql.all<Row>('SELECT days_supply FROM prescriptions WHERE medication_id = ? AND person_id = ? AND days_supply IS NOT NULL LIMIT 1', String(r.id ?? ''), scope).catch(() => [] as Row[]);
        const fills = Math.round(365 / Number(rx?.days_supply || 30));
        const now = prices.find((x) => x.source === 'person');
        const vs = now && now !== lo ? now : hi;
        out.push(`cheapest known: ${usd(lo.price_cents)} at ${lo.seller}${lo.quantity_text ? ` for ${lo.quantity_text}` : ''}${lo.checked_at ? ` (checked ${day(iso10(lo.checked_at))}${old ? ', over a year ago: may have changed' : ''})` : ''}`);
        if (!old && vs !== lo && vs.price_cents > lo.price_cents) out.push(`${usd(vs.price_cents - lo.price_cents)} less than ${vs === now ? 'what they pay now' : vs.seller} each fill, about ${usd(Math.round(((vs.price_cents - lo.price_cents) * fills) / 100) * 100)} a year`);
        if (prices.length >= 2)
          card = { type: 'prices', title: node.name, items: prices.slice(0, 5).map((x) => ({ label: x.source === 'person' ? 'What you pay now' : String(x.seller), dollars: x.price_cents / 100, date: x.checked_at ? iso10(x.checked_at) : undefined })) };
      }
      break;
    }
    case 'lab_results': {
      const v = Number(r.value);
      const has = r.value != null && !Number.isNaN(v);
      // The range printed on the report wins over stored numbers that came from another report ("<5.7" vs 4.8-5.6).
      const printed = /report's range ([^,]+)/i.test(node.name) || r.ref_text;
      const said = printed
        ? labStatus(r.ref_text ? node.name.replace(/report's range [^,]+/i, `report's range ${r.ref_text}`) : node.name, has ? v : null)
        : labStatus(node.name, has ? v : null, r.ref_low, r.ref_high);
      if (said) out.push(said);
      // No range to compare with: said, so the AI does not call it normal (HDL 37 with no range was called "normal").
      // (Not when the lab flagged it, "48 mg/dL, Low": the flag is the report's own word.)
      else if (has && !/,\s*(low|high|abnormal|critical|normal|h|l|a)\s*(,|$)/i.test(node.name)) out.push('their report gives no range for this result');
      // Corrected by the lab: the replaced result says so first, and the correction says what it replaced. Asked
      // "was my potassium ever high?", the AI said 6.1 with no word that the sample was damaged and redone.
      const fix = await rt.query.neighbors(node.id, { rel: 'corrects', dir: 'both', limit: 4 }, ask).catch(() => []);
      for (const x of fix) {
        const val = /:\s*([^,]+)/.exec(x.node.name)?.[1]?.trim() ?? '';
        if (x.edge.b === node.id) out.unshift(`REPLACED BY A CORRECTED RESULT: the lab corrected this to ${val} on a later report (the first sample was redone), so this number does not count`);
        else out.push(`a CORRECTED result: it replaces ${val} on the first report`);
      }
      if (r.lab_note) out.push(String(r.lab_note).slice(0, 160));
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
        // How many, counted in code ("how often have I had this test?").
        if (at >= 0 && at === pts.length - 1 && pts.length >= 3) out.push(`${pts.length} results saved from ${day(pts[0].day)} to ${day(pts[at].day)}; this is the newest`);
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
      if (r.state === 'denied') out.push('DENIED by the insurance (not open, not done)');
      else if (r.state === 'done') out.push('DONE');
      else if (r.due_by) {
        const late = daysBetween(today, String(r.due_by)) < 0;
        out.push(`due by ${day(r.due_by)} (${inDays(today, r.due_by)}): ${late ? 'OVERDUE' : 'NOT overdue yet'}`);
      }
      if (r.state && !['done', 'denied'].includes(String(r.state))) out.push(`still ${String(r.state).replace('_', ' ')}`);
      break;
    case 'conditions': {
      if (r.category === 'family_history') {
        if (r.onset_age != null) out.push(`the ${r.relative ?? 'relative'} got it at age ${r.onset_age}`);
        out.push(`this is their ${r.relative ?? 'relative'}'s condition, not their own`);
        break;
      }
      if (r.clinical_status === 'resolved' || r.resolved_on) out.push(`WENT AWAY (resolved)${r.resolved_on ? ` in ${day(String(r.resolved_on))}` : ''}: they do NOT have it now`);
      if (r.since) out.push(`since ${day(String(r.since))}${r.clinical_status === 'resolved' ? '' : ` (${yearsSince(today, String(r.since))})`}`);
      if (r.note) out.push(String(r.note).slice(0, 160));
      break;
    }
    case 'allergies':
      if (r.type === 'side_effect') out.push(`a SIDE EFFECT they had, not an allergy${r.reaction ? ` (${r.reaction})` : ''}`);
      else if (r.reaction) out.push(`allergy: ${r.reaction}${r.severity ? `, ${r.severity}` : ''}`);
      break;
    case 'coverages':
      out.push([r.kind === 'va' ? 'VA health care benefits (veteran)' : r.kind ? `${r.kind} plan` : '', r.plan_name, r.member_id ? `member ID ${r.member_id}` : '', r.member_phone ? `member services ${r.member_phone}` : ''].filter(Boolean).join(', '));
      if (r.end_on && String(r.end_on) < today) out.push(`ENDED ${day(String(r.end_on))}: not their plan now`);
      else out.push('current coverage');
      break;
    case 'bills':
      if (r.due_on) out.push(`due ${day(r.due_on)} (${inDays(today, r.due_on)})`);
      break;
    case 'care_contacts': {
      // Past and booked visits apart: a visit booked for June was read as one that happened.
      const now = Date.parse(`${today}T23:59:59Z`);
      const [ev] = await rt.sql.all<{ at: number; next: number }>(
        "SELECT max(CASE WHEN at <= ? THEN at END) AS at, min(CASE WHEN at > ? THEN at END) AS next FROM contact_events WHERE contact_id = ? AND person_id = ? AND kind IN ('visit','telehealth')",
        now, now, String(r.id ?? ''), scope,
      ).catch(() => [] as { at: number; next: number }[]);
      if (ev?.at) out.push(`last visit ${day(iso10(ev.at))}`);
      if (ev?.next) out.push(`NEXT visit booked for ${day(iso10(ev.next))} (${inDays(today, iso10(ev.next))})`);
      // The phone, the place and whether they still see them: asked for "Dr. Patel's phone", the AI found none.
      if (r.notes || r.relation) out.push([r.relation, r.notes].filter(Boolean).join(', '));
      if (r.phone) out.push(`phone ${r.phone}`);
      if (r.address) out.push(`at ${r.address}`);
      if (r.active === 0 || r.ended_on) out.push(`NO LONGER their ${r.kind ?? 'contact'}${r.ended_on ? ` since ${day(String(r.ended_on))}` : ''}${r.end_reason ? `: ${r.end_reason}` : ''}`);
      break;
    }
    case 'contact_events': {
      // A visit with its note: what the note opens with ("Prenatal visit, 20 weeks pregnant"). Without it the model
      // worked out 22 weeks from the pregnancy's start month while the note said 20.
      // Not for a cloud AI: a note can hold private words its own passage would have kept back.
      if (r.document_id && ask.audience !== 'cloud') {
        const [d] = await rt.sql.all<Row>('SELECT extracted_text FROM documents WHERE id = ? AND person_id = ? AND deleted_at IS NULL', String(r.document_id), scope).catch(() => [] as Row[]);
        const lines = String(d?.extracted_text ?? '')
          .split('\n')
          .map((x) => x.trim())
          .filter(
            (x) =>
              x &&
              !/^[^a-z]*$/.test(x) &&
              !/^(patient|paciente|name|nombre|dob|date of birth|visit|fecha)\b[^.]*$/i.test(x) &&
              !/,\s*(MD|DO|NP|PA)\b/.test(x) &&
              !/\b(phone|tel|fax|suite|ste|blvd|avenue|ave|street|road|\w{2} \d{5})\b/i.test(x) &&
              !/\b(note|notes|report|summary|nota)\s*$/i.test(x),
          );
        // The visit's own words first (assessment, plan), not the history every note repeats.
        const own = lines.filter((x) => !/^(pcp|hpi|history|meds|medications|allergies|ros|exam)\b/i.test(x) && !/^[-•*]\s/.test(x));
        const k = own.findIndex((x) => /^(assessment|impression|a\/p|evaluaci[oó]n)\b/i.test(x));
        // A bare heading ("Assessment/Plan:") takes the line under it.
        const key = k < 0 ? '' : /:\s*$/.test(own[k]) ? `${own[k]} ${own[k + 1] ?? ''}` : own[k];
        const said = [...new Set([own[0], key].filter(Boolean))].join(' ').slice(0, 260);
        if (said) out.push(`its note says: "${said}"`);
      }
      break;
    }
    case 'visit_summaries': {
      const more = [r.summary, r.found, r.med_changes, r.tests, r.follow_up].filter(Boolean).join(' ');
      if (more) out.push(String(more).slice(0, 400));
      break;
    }
  }
  const source = await sourceOf(rt, ref, row, ask);
  // The test's newest saved result: "LATEST" went on the newest result shown, a year older than one not shown.
  let newest: boolean | undefined;
  if (table === 'lab_results' && things[0]) {
    const all = await rt.query.neighbors(things[0].id, { rel: 'is', dir: 'in', layer: 'record', kind: 'lab_result', limit: 200 }, ask).catch(() => []);
    const mine = iso10(node.first_on ?? '');
    newest = !!mine && !all.some((x) => x.node.id !== node.id && iso10(x.node.first_on ?? '') > mine && !/REPLACED/.test(x.node.name));
  }
  return { ref, kind: node.kind, label: node.name, text: out.join('. ').replace(/\.\./g, '.'), source, suggested: node.suggested, card, on: iso10(node.last_on ?? node.first_on ?? '') || undefined, thing: table === 'lab_results' ? things[0]?.id : undefined, newest };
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
    // The newest reading of each kind, marked: asked for the last blood pressure, the AI gave one from a year before.
    if (table === 'vitals' && at.length > 1) {
      const named = new Set<string>();
      for (const i of at) {
        const what = out[i].label.split(':')[0].trim().toLowerCase();
        if (named.has(what) || !out[i].on) continue;
        named.add(what);
        out[i] = { ...out[i], text: `LATEST ${what.toUpperCase()}: ${out[i].text}` };
      }
    }
    // The same for results: asked who ordered the last A1c, the AI took an older one's doctor from further down.
    if (table === 'lab_results' && at.length > 1) {
      const n = new Map<string, number>();
      for (const i of at) n.set(out[i].thing ?? out[i].label.split(':')[0].trim().toLowerCase(), (n.get(out[i].thing ?? out[i].label.split(':')[0].trim().toLowerCase()) ?? 0) + 1);
      const named = new Set<string>();
      for (const i of at) {
        const k = out[i].thing ?? out[i].label.split(':')[0].trim().toLowerCase();
        if (named.has(k) || !out[i].on || (n.get(k) ?? 0) < 2) continue;
        named.add(k);
        if (out[i].newest === false) continue;
        out[i] = { ...out[i], text: `LATEST of this test: ${out[i].text}` };
      }
    }
  }
  return out.map((f, i) => ({ ...f, n: n0 + i }));
}

/** How one kind of reading moved, first to latest, worked out in code (blood pressure by its top and bottom numbers). */
async function vitalTrend(rt: GraphRuntime, thing: { id: string; name: string }, ask: Ask): Promise<string> {
  const all = (await rt.query.neighbors(thing.id, { rel: 'is', dir: 'in', layer: 'record', limit: 300 }, ask).catch(() => [])).map((x) => x.node);
  const pts = all
    .flatMap((n) => {
      const on = iso10(n.first_on ?? '');
      const bp = /(\d{2,3})\s*\/\s*(\d{2,3})/.exec(n.name);
      if (bp && on) return [{ v: Number(bp[1]), v2: Number(bp[2]), u: 'mmHg', on }];
      const m = /:\s*(-?\d+(?:\.\d+)?)\s*([a-zA-Z%/]*)/.exec(n.name);
      return m && on ? [{ v: Number(m[1]), v2: null as number | null, u: m[2], on }] : [];
    })
    .sort((x, y) => x.on.localeCompare(y.on));
  if (pts.length < 3) return '';
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (first.on === last.on) return '';
  const said = (p: typeof first) => (p.v2 != null ? `${p.v}/${p.v2}` : `${p.v}${p.u ? ` ${p.u}` : ''}`);
  const d = Math.round((last.v - first.v) * 10) / 10;
  const dir = d > 0 ? `went UP by ${d}` : d < 0 ? `went DOWN by ${-d}` : 'did not change';
  const yearAgo = [...pts].reverse().find((p) => daysBetween(p.on, last.on) >= 330);
  return `${thing.name}: ${said(first)} on ${day(first.on)}, LATEST ${said(last)} on ${day(last.on)}. ${last.v2 != null ? 'The top number ' : 'It '}${dir} over ${pts.length} readings.${yearAgo ? ` About a year before the latest: ${said(yearAgo)} on ${day(yearAgo.on)}.` : ''}`;
}

/**
 * How each test among the facts moved over time, worked out in code: a small AI reading a list of results
 * called a falling number "a steady increase".
 */
/** Results a later corrected result replaced ("corrects" links point at them). */
async function correctedIds(rt: GraphRuntime, ask: Ask): Promise<Set<string>> {
  const rows = await rt.sql.all<{ b: string }>("SELECT b FROM pg_edges WHERE scope = ? AND rel = 'corrects'", ask.scope).catch(() => [] as { b: string }[]);
  return new Set(rows.map((r) => r.b));
}

export async function trends(rt: GraphRuntime, facts: readonly Fact[], ask: Ask, question = ''): Promise<string> {
  // A year the question names ("why did my A1c go up in 2025?"): the change in that year comes first. The whole
  // history said "went DOWN" while 2025 went up and then down.
  const years = [...new Set(question.match(/\b(19|20)\d\d\b/g) ?? [])].sort();
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const f of facts) {
    if (lines.length >= 4 || !(f.ref.startsWith('lab_results:') || f.ref.startsWith('vitals:'))) continue;
    const [thing] = await thingsOf(rt, `r:${f.ref}`, ask);
    if (!thing || seen.has(thing.id)) continue;
    seen.add(thing.id);
    if (f.ref.startsWith('vitals:')) {
      // Readings (weight, blood pressure): asked "have I lost weight?", the AI said no while it went from 194 to 177 lb.
      const line = await vitalTrend(rt, thing, ask);
      if (line) lines.push(line);
      continue;
    }
    // From the results themselves, in the newest one's unit ("mL/min/1.73m2" and "mL/min/1.73" are one unit).
    const all = (await rt.query.neighbors(thing.id, { rel: 'is', dir: 'in', layer: 'record', kind: 'lab_result', limit: 200 }, ask).catch(() => [])).map((x) => x.node);
    // A result the lab corrected is not a result: a damaged sample's 6.1 was "the highest" after it was redone as 4.4.
    const replaced = await correctedIds(rt, ask);
    const pts = all
      .filter((n) => !replaced.has(n.id))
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
    // Two results are a change too ("is my thyroid better?": TSH 5.6, then 3.1, back inside the range).
    if (same.length < 2 || first.on === last.on) continue;
    const d = Math.round((last.v - first.v) * 100) / 100;
    const u = last.u ? ` ${last.u}` : '';
    const peak = same.reduce((a, b) => (b.v > a.v ? b : a));
    // A dip between (TSH 5.6, then 3.1, now 7.2): "UP by 1.6" alone hides that it came down and went back up.
    const dip = same.reduce((a, b) => (b.v < a.v ? b : a));
    const prev = same.length >= 3 ? same[same.length - 2] : null;
    // "What was it a year before?": the AI picked a result two years back.
    const yearAgo = [...same].reverse().find((p) => daysBetween(p.on, last.on) >= 330);
    if (years.length) {
      const [y0, y1] = [years[0], years[years.length - 1]];
      const inY = same.filter((p) => p.on.slice(0, 4) >= y0 && p.on.slice(0, 4) <= y1);
      const before = [...same].reverse().find((p) => p.on.slice(0, 4) < y0);
      if (inY.length) {
        const top = inY.reduce((a, b) => (b.v > a.v ? b : a));
        const low = inY.reduce((a, b) => (b.v < a.v ? b : a));
        const from = before ?? inY[0];
        const end = inY[inY.length - 1];
        const steps = [`${from.v}${u} on ${day(from.on)}${before ? ' (the last result before)' : ''}`];
        for (const p of [top, low].sort((a, b) => a.on.localeCompare(b.on))) if (p !== from && p !== end && !steps.some((x) => x.startsWith(`${p.v}${u} on ${day(p.on)}`))) steps.push(`${p.v}${u} on ${day(p.on)} (the ${p === top ? 'highest' : 'lowest'} in ${y0 === y1 ? y0 : `${y0}-${y1}`})`);
        if (end !== from) steps.push(`${end.v}${u} on ${day(end.on)}`);
        const word = (a: number, b: number) => (b > a ? 'UP' : b < a ? 'DOWN' : 'the same');
        lines.push(`${thing.name} in ${y0 === y1 ? y0 : `${y0}-${y1}`}: ${steps.join(', then ')}. From ${from.v} it went ${word(from.v, top.v)} to ${top.v}${top !== end ? `, and by ${day(end.on)} was ${end.v}` : ''}.`);
      }
    }
    lines.push(`${thing.name}: ${first.v}${u} on ${day(first.on)}, now ${last.v}${u} on ${day(last.on)}. ${d > 0 ? `It went UP by ${d}` : d < 0 ? `It went DOWN by ${-d}` : 'No change'} over ${same.length} results.${peak.v > Math.max(first.v, last.v) ? ` The highest in between was ${peak.v}${u} on ${day(peak.on)}.` : ''}${dip.v < Math.min(first.v, last.v) ? ` The lowest in between was ${dip.v}${u} on ${day(dip.on)}.` : ''}${prev && prev !== first ? ` Just before the latest: ${prev.v}${u} on ${day(prev.on)} (${last.v > prev.v ? 'UP' : last.v < prev.v ? 'DOWN' : 'no change'} since then).` : ''}${yearAgo ? ` About a year before the latest: ${yearAgo.v}${u} on ${day(yearAgo.on)}.` : ''}${backInRange(facts, thing.id)}`);
  }
  return lines.length ? `Change over time, worked out by the app (say it this way, never the opposite; if they ask whether a number is better, worse or changing, START your answer with this):\n${lines.join('\n')}` : '';
}

/** "It was outside the report's range and is inside it now" (or the other way), from the facts' own range words. */
function backInRange(facts: readonly Fact[], thing: string): string {
  const mine = facts.filter((f) => f.thing === thing);
  const latest = mine.find((f) => f.text.startsWith('LATEST of this test:'));
  if (!latest) return '';
  const outside = (f: Fact) => /\b(ABOVE|BELOW) the range\b/.test(f.text);
  const inside = (f: Fact) => /\bINSIDE the range\b/.test(f.text);
  const older = mine.filter((f) => f !== latest);
  if (inside(latest) && older.some(outside)) return " Earlier it was outside the report's range; the latest is INSIDE the range.";
  if (outside(latest) && older.some(inside)) return " Earlier it was inside the report's range; the latest is OUTSIDE it.";
  return '';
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
export const plainQ = (q: string) =>
  q
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2019']/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/**
 * A medicine name folded for matching: plain words, with the digits a photo reader puts for letters read back
 * ("1isinopril", "Napr0xen", "Fentany1", "diphenhydrAM1NE"), and 1, i and l treated as one letter.
 */
export const medFold = (s: string) =>
  plainQ(s)
    .replace(/(?<=[a-z])0|0(?=[a-z])/g, 'o')
    .replace(/(?<=[a-z])1|1(?=[a-z])/g, 'l')
    .replace(/i/g, 'l');
let FB: Map<string, string[]> | null = null;
/** Brand → generic words, both folded (medFold), built once. */
const foldedBrands = () => (FB ??= new Map(Object.entries(BRANDS).map(([b, g]) => [medFold(b), medFold(g).split(' ')])));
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
  [['care_orders', 'vaccines', 'lab_results'], /\b(do i need|need any|what|which|que|ki)\b.*\b(tests?|labs?|shots?|vaccines?|screenings?|checkups?|examenes|analisis|vacunas|tes|vaksen)\b.*\b(soon|due|next|need|now|upcoming|coming up|have to|to do|pronto|toca|necesito|bezwen)\b/],
  [['care_orders', 'lab_results', 'conditions', 'medications', 'visit_summaries'], /\b(ask|tell|talk|preguntar\w*|decir\w*|mande|di)\b.*\b(doctor|dr|medico|medica|doctora|dokte)\b/],
  [['procedures', 'care_orders'], /\b(surger\w+|operations?|procedures?|colonoscop\w*|colon cancer|stool test|fit test|cologuard|mammogram\w*|pap|screenings?|cirugias?|colonoscopia|mamografia|operasyon)\b/],
  [['care_orders', 'visit_summaries'], /\b(referrals?|orders?|follow ?ups?|am i due|overdue|to ?do|pendientes?|referido)\b/],
  [['coverages'], /\b(insurance|coverage|insured|copay|deductible|member id|benefits|va (benefits|health|care|coverage)|the va|veterans?|medicaid|medicare|seguro|beneficios|asirans)\b/],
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
/** "Who ordered my last A1c?", "where was my latest potassium tested?": the newest result's own doctor and lab. */
const ASKS_LATEST_WHO = /\b(last|latest|most recent|recent|newest|ultim[oa]|reciente|denye)\b/;
const ASKS_WHO_WHERE = /\b(who|where|which (lab|doctor|clinic|place)|qui[eé]n|d[oó]nde|kiyes|ki moun|ki kote|kote)\b/;
/**
 * The worked-out answer for who ordered or where they tested the newest result of a test, from the facts already
 * found (the one marked LATEST). Said first: with the newest result at the top, the model still named an older
 * result's doctor, or left the lab out.
 */
export function latestAsked(q: string, facts: readonly Fact[]): string {
  const t = plainQ(q);
  if (!ASKS_LATEST_WHO.test(t) || !ASKS_WHO_WHERE.test(t)) return '';
  const f = facts.find((x) => x.ref.startsWith('lab_results:') && x.text.startsWith('LATEST of this test:'));
  if (!f) return '';
  // A name up to its first comma, keeping the periods of "Dr." and "St.": "Dr. Anita Patel, family medicine, …".
  const name = (rel: string) => new RegExp(`\\b${rel} ((?:\\b(?:Dr|Mr|Mrs|Ms|St|Mt)\\.|[^;.,])+)`).exec(f.text)?.[1]?.trim();
  const by = name('ordered by');
  const at = name('tested at');
  if (!by && !at) return '';
  const what = f.label.split(':')[0].trim();
  const parts = [by ? `ordered by ${by}` : '', at ? `tested at ${at}` : ''].filter(Boolean).join(' and ');
  return `The answer, worked out by the app from their newest result (START your answer with it, in these words): their latest ${what} was on ${f.on ? day(f.on) : 'the newest date on file'}, ${parts} [${f.n}].`;
}

/**
 * Common blood tests asked about by everyday name, found by their LOINC code, not by words: "¿Mis plaquetas?" found
 * the platelet SIZE test, "white blood cell count" missed the row saved as "Leukocytes [#/volume] in Blood", and
 * "my last cholesterol" was answered with the LDL.
 */
const LAB_ASKS: { re: RegExp; not?: RegExp; loinc: string[]; key: RegExp; said: string }[] = [
  { re: /\b(platelets?|platelet count|plt|plaquetas?|plakets?|plaket)\b/, loinc: ['777-3', '26515-7', '49497-1'], key: /^(platelets?-(count|volume-in-blood)|plt$)/, said: 'platelet count' },
  { re: /\b(white (blood )?(cells?|count)|wbc|leukocytes?|globulos blancos|leucocitos|globil blan)\b/, loinc: ['6690-2', '26464-8', '33765-3'], key: /^(leukocytes-volume-in-blood|wbc|white-blood-cell)/, said: 'white blood cell count' },
  { re: /\b(cholesterol|colesterol|kolestewol)\b/, not: /\b(ldl|hdl|bad|good|malo|bueno|move|bon|triglycer\w*|trigliceri\w*)\b/, loinc: ['2093-3'], key: /^(cholesterol-mass-volume-in-serum|cholesterol-total|total-cholesterol)/, said: 'total cholesterol' },
];
const ASKS_OWN_RESULT = /\b(my|mi|mis|m|last|latest|newest|recent|ultim\w*|reciente|denye|normal|range|rango|high|low|alto|bajo|level|nivel|count|result\w*|resultado\w*)\b/;
export async function labAsked(rt: GraphRuntime, scope: string, question: string): Promise<string> {
  const q = plainQ(question);
  if (!ASKS_OWN_RESULT.test(q)) return '';
  const t = LAB_ASKS.find((x) => x.re.test(q) && !x.not?.test(q));
  if (!t) return '';
  const rows = (await rt.sql.all<Row>(`SELECT * FROM lab_results WHERE person_id = ? AND deleted_at IS NULL AND (loinc IN (${t.loinc.map(() => '?').join(', ')}) OR loinc IS NULL)`, scope, ...t.loinc).catch(() => [] as Row[]))
    .filter((r) => r.status !== 'rejected' && (t.loinc.includes(String(r.loinc ?? '')) || t.key.test(String(r.test_key ?? ''))) && r.value != null && !Number.isNaN(Number(r.value)))
    .sort((a, b) => String(b.observed_on ?? '').localeCompare(String(a.observed_on ?? '')));
  if (!rows.length) return '';
  const [r, prev] = rows;
  // The name as printed; a coded row with none gets its code read as words.
  const name = String(r.name || r.display || String(r.test_key ?? '').replace(/-/g, ' '));
  const u = r.unit ? ` ${r.unit}` : '';
  const v = Number(r.value);
  const flag = /^(h|hi|high|l|lo|low|a|abnormal)$/i.test(String(r.flag ?? '').trim()) ? ` (their report flags it ${String(r.flag).trim()})` : '';
  const status = (labStatus(r.ref_text ? `report's range ${r.ref_text}` : name, v, r.ref_low, r.ref_high) || (flag ? '' : 'their report gives no range for this result')) + flag;
  const before = prev ? `; ${rows.length} results saved, the one before: ${prev.value}${u} on ${day(String(prev.observed_on))}` : '';
  return `Their latest ${t.said}, found by the app (use this result, not a different test): ${name}: ${v}${u} on ${day(String(r.observed_on))}; ${status}${before}.`;
}

const ASKS_HIGH_LOW = /\b(ever|high|low|highest|lowest|abnormal|out of range|worst|best|peak|spike|alto|bajo|anormal|wo|ba)\b/;
/**
 * A result the lab corrected, when the question is about highs and lows: said first, in code. Asked "was my
 * potassium ever high?", the AI said "yes, once: 6.1" with the correction (a damaged sample, redone as 4.4) left out.
 */
export function correctedAsked(q: string, facts: readonly Fact[]): string {
  if (!ASKS_HIGH_LOW.test(plainQ(q))) return '';
  const f = facts.find((x) => x.ref.startsWith('lab_results:') && x.text.startsWith('REPLACED BY A CORRECTED RESULT'));
  if (!f) return '';
  const to = /corrected this to ([^ ]+(?: [^ ,]+)?) on a later report/.exec(f.text)?.[1];
  const was = /:\s*([^,]+)/.exec(f.label)?.[1]?.trim();
  if (!to || !was) return '';
  const what = f.label.split(':')[0].trim();
  return `The answer, worked out by the app (START with it): their ${what} of ${was}${f.on ? ` on ${day(f.on)}` : ''} was first reported, but the lab CORRECTED it to ${to} after the sample was redone, so that ${was} does not count [${f.n}]. Judge highs and lows without it.`;
}

/** "What do I take for my thyroid?": one reason, not the whole list. The answer names the medicine and its dose
 * itself; told the app shows the list below, the AI left the dose out. */
export const NARROWED = /\b(for|para|pou)\s+(my |mi |mis |the |la |el |los |las |m |mwen )?(?!now\b|today\b|ahora\b|kounye)[a-z\u00e0-\u00ff]{3,}/;
export const isNarrowedList = (q: string): boolean => NARROWED.test(plainQ(q)) && !isWholeHealth(q);
export const isJustList = (q: string): boolean => JUST_LIST.test(plainQ(q)) && tablesAsked(q).length > 0;
export const isWholeHealth = (q: string) => WHOLE.test(plainQ(q));
export function tablesAsked(q: string): RecordTable[] {
  const t = plainQ(q);
  if (WHOLE.test(t)) return EVERYTHING;
  // A shot counted in units or taken at a set time of day is insulin: a medicine, not a vaccine.
  const insulinShot = /\bshots?\b/.test(t) && /\b(units?|bedtime|night|nightly|nighttime|mealtime|morning|insulin|unidades|noche)\b/.test(t);
  if (insulinShot) return [...new Set(TOPIC.filter(([x, re]) => !x.includes('vaccines') && re.test(t)).flatMap(([x]) => x))];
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

/** "When is my next appointment?": booked visits and lab draws after today, worked out in code. */
export const ASKS_UPCOMING = /\b(next|upcoming|coming up|scheduled|booked|appointments?|when do i see|when will i see|proxim\w*|cita|citas|randevou|pwochen)\b/i;
const SOON_STOP = new Set('when is are my next the a an due should do does i have get for to of it its what time day date cuando es mi proxima proximo le kile pwochen'.split(' '));
const SOON_GENERIC = new Set('appointment appointments visit visits exam exams test tests check checkup shot shots cita citas randevou'.split(' '));
const longDay = (d: string) => day(d).replace(/^([A-Z][a-z]{2})\b/, (m) => FULL_MON[m] ?? m);
const FULL_MON: Record<string, string> = { Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', May: 'May', Jun: 'June', Jul: 'July', Aug: 'August', Sep: 'September', Oct: 'October', Nov: 'November', Dec: 'December' };

/**
 * What is booked after today, the soonest first, with what each booking is for. Asked about one thing ("when is my
 * next A1c due?"), the open orders for it come with it (due date, who ordered it), and the answer's first sentence
 * is written here. Asked "when is my next appointment", the AI named the June visit and skipped the January lab
 * test; asked when the A1c was due, it never saw Dr. Patel's order due Feb 10.
 */
export async function upcoming(rt: GraphRuntime, scope: string, today: string, question = ''): Promise<string> {
  const now = Date.parse(`${today}T23:59:59Z`);
  type Ev = { at: number; kind: string; name: string | null; reason: string | null };
  const rows = await rt.sql
    .all<Ev>(
      "SELECT e.at, e.kind, c.name, e.reason FROM contact_events e LEFT JOIN care_contacts c ON c.id = e.contact_id WHERE e.person_id = ? AND e.at > ? AND e.kind IN ('visit','telehealth','lab_draw','procedure','imaging') AND coalesce(e.status, '') NOT IN ('cancelled','canceled','no_show') AND e.deleted_at IS NULL ORDER BY e.at LIMIT 5",
      scope,
      now,
    )
    .catch(() => rt.sql.all<Ev>("SELECT e.at, e.kind, c.name, NULL AS reason FROM contact_events e LEFT JOIN care_contacts c ON c.id = e.contact_id WHERE e.person_id = ? AND e.at > ? AND e.kind IN ('visit','telehealth','lab_draw','procedure','imaging') ORDER BY e.at LIMIT 5", scope, now).catch(() => [] as Ev[]));
  const what = (e: Ev) => `${e.kind === 'lab_draw' ? 'lab test' : e.kind.replace('_', ' ')}${e.reason ? ` (${e.reason})` : ''}${e.name ? ` with ${e.name}` : ''}`;
  const said = rows.map((e) => `${day(iso10(e.at))} (${inDays(today, iso10(e.at))}): ${what(e)}`);

  // Asked about one thing: the words that name it ("a1c", "eye"), never the generic ones ("appointment", "exam").
  const words = plainQ(question).split(' ').filter((w) => w.length >= 2 && !SOON_STOP.has(w));
  const named = words.filter((w) => !SOON_GENERIC.has(w) && (w.length >= 3 || /\d/.test(w)));
  if (named.length) {
    const fits = (t: string) => named.every((w) => plainQ(t).includes(w.replace(/s$/, '')));
    type Ord = { what: string; kind: string | null; state: string | null; due_by: string | null; ordered_on: string | null; by: string | null };
    const orders = (
      await rt.sql
        .all<Ord>("SELECT o.what, o.kind, o.state, o.due_by, o.ordered_on, c.name AS by FROM care_orders o LEFT JOIN care_contacts c ON c.id = o.from_contact_id WHERE o.person_id = ? AND o.deleted_at IS NULL", scope)
        .catch(() => [] as Ord[])
    ).filter((o) => fits(o.what) && !/^(done|complete|completed|denied|cancel+ed|closed)$/i.test(o.state ?? ''));
    const booked = rows.filter((e) => fits(`${e.kind} ${e.reason ?? ''}`));
    if (orders.length || booked.length) {
      orders.sort((a, b) => (a.due_by ?? '9').localeCompare(b.due_by ?? '9'));
      const o = orders[0];
      const b = booked[0];
      const first = o
        ? `Your ${/^[A-Z][a-z]+$/.test(o.what.split(' ')[0]) ? o.what.charAt(0).toLowerCase() + o.what.slice(1) : o.what} is due ${o.due_by ? `by ${longDay(o.due_by)}` : 'with no date set'}${o.by ? ` (ordered by ${o.by})` : ''}${b ? `, and you have a ${what(b).replace(/ with /, ' at ')} booked for ${longDay(iso10(b.at))}` : ', and nothing is booked for it yet'}.`
        : `Your next one is booked on ${longDay(iso10(b!.at))}: ${what(b!)}.`;
      return [
        `Asked when their next "${named.join(' ')}" is. Worked out by the app from their orders and bookings.`,
        ...orders.map((x) => `- Order: ${x.what}${x.kind ? ` (${x.kind})` : ''}${x.by ? `, ordered by ${x.by}` : ''}${x.ordered_on ? ` on ${day(x.ordered_on)}` : ''}, ${x.due_by ? `due by ${day(x.due_by)} (${inDays(today, x.due_by)})` : 'no due date'}, ${(x.state ?? 'open').toUpperCase()}`),
        ...booked.map((e) => `- Booked: ${day(iso10(e.at))} (${inDays(today, iso10(e.at))}): ${what(e)}`),
        `Your answer's FIRST sentence must be this, nearly word for word:\n"${first}"`,
      ].join('\n');
    }
  }
  if (!said.length) return 'Nothing is booked after today in their records. Say so, and name the follow-ups their doctors asked for, if the facts list any.';
  const e0 = rows[0];
  return `Booked after today, from their records (the soonest first):\n${said.join('\n')}\nAsked when their next appointment is, your answer's FIRST sentence must be this, nearly word for word (a lab test is an appointment too):\n"Your next appointment is ${e0.kind === 'lab_draw' ? 'a lab test' : `a ${e0.kind.replace('_', ' ')}`}${e0.reason ? ` (${e0.reason})` : ''}${e0.name ? ` at ${e0.name}` : ''} on ${longDay(iso10(e0.at))}."\nThen name the others.`;
}

const OUT_ASKED = /\b(out of (the )?(normal )?range|outside (the )?(normal )?range|abnormal|out of normal|fuera de(l)? rango|anormal)/i;
const OUT_WORDS = new Set('out outside range normal abnormal results result fuera rango anormal resultados were was'.split(' '));
export const ASKS_COUNT = /\b(how many|how often|number of|cu[aá]nt[oa]s|cu[aá]ntas veces|konbyen)\b/i;
const COUNT_STOP = new Set('how many often number of times time have has had been gone went go i my me to the a an did do get got ever in total so far since cuantas cuantos veces he ido tenido konbyen fwa mwen te'.split(' '));
const COUNT_SYN: Record<string, RegExp> = {
  er: /\b(er|emergency|urgent care|emergencia|ijans)\b/,
  emergency: /\b(er|emergency)\b/,
  emergencia: /\b(er|emergency)\b/,
};

/**
 * "How many diabetic eye exams have I had?": counted in code from their visits, vaccines and results (the AI
 * counted the 3 visits it was shown, not the 6 in their records), with the dates and the first sentence.
 */
export async function countAsked(rt: GraphRuntime, scope: string, question: string, today: string): Promise<string> {
  if (!ASKS_COUNT.test(question)) return '';
  // "How many of my INR results were out of range?": the range words are what to count, not part of the test's name.
  const outAsked = OUT_ASKED.test(question);
  const named = plainQ(question)
    .split(' ')
    .filter((w) => w && !COUNT_STOP.has(w) && !SOON_GENERIC.has(w) && !(outAsked && OUT_WORDS.has(w)) && (w.length >= 3 || COUNT_SYN[w] || /\d/.test(w)));
  if (!named.length) return '';
  const fits = (t: string) => {
    const p = plainQ(t);
    return named.every((w) => (COUNT_SYN[w] ? COUNT_SYN[w].test(p) : p.includes(w.replace(/(es|s)$/, ''))));
  };
  const now = Date.parse(`${today}T23:59:59Z`);
  type Ev = { at: number; kind: string; reason: string | null; name: string | null; state: string | null };
  const evs = (
    await rt.sql
      .all<Ev>("SELECT e.at, e.kind, e.reason, c.name, e.state FROM contact_events e LEFT JOIN care_contacts c ON c.id = e.contact_id WHERE e.person_id = ? AND e.at <= ? AND e.kind <> 'fill' AND e.deleted_at IS NULL", scope, now)
      .catch(() => [] as Ev[])
  ).filter((e) => !/^(cancel+ed|no_show|missed)$/i.test(e.state ?? '') && fits(`${e.kind === 'er' ? 'er emergency' : e.kind} ${e.reason ?? ''}`));
  type Vx = { name: string; given_on: string | null };
  const vx = evs.length ? [] : (await rt.sql.all<Vx>('SELECT name, given_on FROM vaccines WHERE person_id = ? AND deleted_at IS NULL', scope).catch(() => [] as Vx[])).filter((v) => fits(v.name));
  type Lr = { id: string; name: string; observed_on: string | null; flag: string | null; value_text: string | null; value: number | null; unit: string | null; supersedes_id: string | null };
  const labs = evs.length || vx.length ? [] : (await rt.sql.all<Lr>('SELECT * FROM lab_results WHERE person_id = ? AND deleted_at IS NULL', scope).catch(() => [] as Lr[])).filter((l) => fits(l.name));
  if (outAsked && labs.length && !evs.length && !vx.length) {
    // A result the lab corrected does not count; the correction does.
    const replaced = new Set(labs.map((l) => l.supersedes_id).filter(Boolean));
    const real = labs.filter((l) => !replaced.has(l.id)).sort((a, b) => String(a.observed_on).localeCompare(String(b.observed_on)));
    const out = real.filter((l) => /^(h|l|hh|ll|high|low|a|abnormal|critical)/i.test(String(l.flag ?? '')));
    const said = (l: Lr) => `${l.value_text ?? l.value}${l.unit ? ` ${l.unit}` : ''} on ${day(iso10(l.observed_on ?? ''))} (${/^l/i.test(String(l.flag)) ? 'low' : /^h/i.test(String(l.flag)) ? 'high' : 'outside the range'})`;
    const name = real[0]?.name ?? labs[0].name;
    return [
      `Asked how many were out of range: counted by the app from every saved ${name} result: ${out.length} of ${real.length} were outside the report's range${out.length ? `: ${out.map(said).join('; ')}` : ''}.`,
      `Your answer's FIRST sentence must be this, nearly word for word:\n"${out.length} of your ${real.length} ${name} results ${out.length === 1 ? 'was' : 'were'} outside the report's range."`,
    ].join('\n');
  }
  const days = [...new Set([...evs.map((e) => iso10(e.at)), ...vx.map((v) => iso10(v.given_on ?? '')), ...labs.map((l) => iso10(l.observed_on ?? ''))].filter(Boolean))].sort();
  if (!days.length) return '';
  const label = evs.length ? (evs[0].kind === 'er' ? 'emergency room visit' : (evs[0].reason ?? evs[0].kind)) : vx.length ? `${vx[0].name} dose` : `${labs[0].name} result`;
  const plural = days.length === 1 ? label : /s$/.test(label) ? label : `${label}s`;
  const who = [...new Set(evs.map((e) => e.name).filter(Boolean))];
  return [
    `Asked how many: counted by the app from their records (every one, not only the records shown below): ${days.length} ${plural}${who.length ? ` (with ${who.join(', ')})` : ''}, on ${days.map(day).join('; ')}.`,
    `Your answer's FIRST sentence must be this, nearly word for word:\n"You have had ${days.length} ${plural}, the latest on ${longDay(days[days.length - 1])}."`,
  ].join('\n');
}

/** "Is anything overdue?": every open order past its due date, worked out in code. */
export const ASKS_OVERDUE = /\b(overdue|past due|behind on|late for|vencid[oa]s?|atrasad[oa]s?|an reta)\b/i;
export async function overdueAsked(rt: GraphRuntime, scope: string, question: string, today: string): Promise<string> {
  if (!ASKS_OVERDUE.test(question)) return '';
  const labsOnly = /\b(labs?|tests?|blood ?work|analisis|examenes|tes)\b/i.test(question);
  const rows = (await rt.sql.all<Row>("SELECT o.*, c.name AS by_name FROM care_orders o LEFT JOIN care_contacts c ON c.id = o.from_contact_id WHERE o.person_id = ? AND o.deleted_at IS NULL", scope).catch(() => [] as Row[])).filter(
    (o) => !['done', 'denied', 'cancelled', 'canceled'].includes(String(o.state ?? '')) && (!labsOnly || o.kind === 'lab'),
  );
  const late = rows.filter((o) => o.due_by && daysBetween(today, String(o.due_by)) < 0);
  const what = labsOnly ? 'lab orders' : 'orders and referrals';
  if (!late.length)
    return rows.length ? `Overdue, worked out by the app from their saved ${what}: none is past its due date (${rows.length} still open). START your answer with this.` : '';
  const lines: string[] = [];
  for (const o of late) {
    // A result saved after the order (under another order) may have covered it: say so, and that the office knows.
    const [after] = o.kind === 'lab' ? await rt.sql.all<Row>('SELECT name, observed_on FROM lab_results WHERE person_id = ? AND deleted_at IS NULL AND observed_on > ? ORDER BY observed_on DESC LIMIT 1', scope, String(o.ordered_on ?? o.due_by)).catch(() => [] as Row[]) : [];
    lines.push(`- ${o.what}${o.by_name ? `, ordered by ${o.by_name}` : ''}${o.ordered_on ? ` on ${day(String(o.ordered_on))}` : ''}: due by ${day(String(o.due_by))} (${inDays(today, String(o.due_by))}), still open: OVERDUE.${after ? ` (A ${after.name} result was saved on ${day(iso10(after.observed_on))}, under another order; the office can say whether it covers this.)` : ''}`);
  }
  return `Overdue, worked out by the app from their saved ${what} (START your answer with this: yes, ${late.length === 1 ? 'one is' : `${late.length} are`} overdue):\n${lines.join('\n')}`;
}

/** Their own goals for a number ("A1c under 7"), checked against the latest result in code. */
const GOAL = /\b(a1c|hba1c|ldl|blood pressure|bp|weight)\b[^0-9]{0,20}\b(under|below|less than|at most|<)\s*(\d+(?:\.\d+)?)/i;
const GOAL_TEST: Record<string, string> = { a1c: '%a1c%', hba1c: '%a1c%', ldl: '%ldl%' };
export async function goalChecks(rt: GraphRuntime, scope: string, question: string): Promise<string> {
  const rows = await rt.sql.all<{ text: string }>("SELECT text FROM facts WHERE person_id = ? AND kind = 'goal' AND deleted_at IS NULL", scope).catch(() => [] as { text: string }[]);
  const lines: string[] = [];
  for (const g of rows) {
    const m = GOAL.exec(g.text);
    if (!m) continue;
    const test = m[1].toLowerCase();
    const like = GOAL_TEST[test];
    const near = new RegExp(`\\b(${test}|goal|target|control\\w*|good|better|on track|diabetes|sugar|meta|objetivo|controlad\\w*)\\b`, 'i');
    if (!like || !(near.test(question) || isWholeHealth(question))) continue;
    const [last] = await rt.sql
      .all<{ value: number; observed_on: string; name: string }>('SELECT value, observed_on, name FROM lab_results WHERE person_id = ? AND lower(name) LIKE ? AND value IS NOT NULL AND deleted_at IS NULL ORDER BY observed_on DESC LIMIT 1', scope, like)
      .catch(() => []);
    if (!last) continue;
    const limit = Number(m[3]);
    const meets = Number(last.value) < limit;
    lines.push(`Their own goal (saved by them): ${g.text}. Latest ${m[1]}: ${last.value} on ${day(last.observed_on)}, which ${meets ? 'MEETS' : 'does NOT meet yet'} that goal.${meets ? ' They have REACHED it: say so plainly (not "close to" or "near").' : ''}`);
  }
  return lines.length ? `${lines.join('\n')}\nAsked whether it is good, under control or near their goal: START with their goal and whether the latest number meets it, then the usual range printed on the report. Say "only your doctor can say what this means for you".` : '';
}

/**
 * The doctors a question names ("Dr. Patel's phone", "the eye doctor", "what happened to Dr. Ruiz"), from their
 * records in code: role, phone, place, whether they still see them, last and next visit, and their latest notes.
 * Asked for Dr. Patel's phone, the AI said it found none; asked about Dr. Ruiz, it missed that he retired.
 */
export async function doctorsNamed(rt: GraphRuntime, scope: string, question: string, today: string): Promise<string> {
  const q = plainQ(question);
  const all = await rt.sql.all<Row>("SELECT * FROM care_contacts WHERE person_id = ? AND kind = 'doctor' AND deleted_at IS NULL", scope).catch(() => [] as Row[]);
  const lastName = (c: Row) => plainQ(String(c.name ?? '')).replace(/\b(dr|md|do|np|pa|rn)\b/g, ' ').trim().split(' ').pop() ?? '';
  const role = (c: Row) => `${c.relation ?? ''} ${c.role ?? ''} ${c.specialty ?? ''} ${c.notes ?? ''}`.toLowerCase();
  const hits = all.filter((c) => {
    const ln = lastName(c);
    // "Dr. Patel's phone" reads "patels" once the apostrophe is gone.
    if (ln.length > 2 && new RegExp(`\\b${ln}s?\\b`).test(q)) return true;
    if (/\b(eye|eyes|ophthalm\w*|ojos?|oftalm\w*|je)\b/.test(q) && /eye|ophthalm/.test(role(c))) return true;
    if (/\b(endocrin\w*|diabetes doctor|sugar doctor)\b/.test(q) && /endocrin/.test(role(c))) return true;
    if (/\b(primary care|pcp|main doctor|family doctor|regular doctor|de cabecera|medico de familia|doktè fanmi)\b/.test(q) && (c.is_primary === 1 || /primary/.test(role(c))) && c.active !== 0) return true;
    return false;
  });
  // One line per doctor: a copy with no phone or notes ("Anita Patel MD") is the same doctor. Two doctors who share a
  // last name (Dr. Samuel Hale, heart; Dr. Rebecca Hale, kidney) are two doctors: keyed by first and last name, and
  // a copy with no first name ("Dr. Hale") joins only when one doctor has that last name.
  const words = (c: Row) => plainQ(String(c.name ?? '')).replace(/\b(dr|dra|md|do|np|pa|rn)\b/g, ' ').trim().split(/\s+/).filter(Boolean);
  const firstName = (c: Row) => (words(c).length > 1 ? words(c)[0] : '');
  const shared = (ln: string) => new Set(all.filter((c) => lastName(c) === ln && firstName(c)).map(firstName)).size > 1;
  const nameKey = (c: Row) => (shared(lastName(c)) && firstName(c) ? `${firstName(c)} ${lastName(c)}` : lastName(c));
  const byName = new Map<string, Row>();
  for (const c of hits) {
    if (shared(lastName(c)) && !firstName(c)) continue; // "Dr. Hale" alone: which one is not known
    const k = nameKey(c);
    const had = byName.get(k);
    if (!had || (!had.phone && c.phone)) byName.set(k, c);
  }
  const now = Date.parse(`${today}T23:59:59Z`);
  const lines: string[] = [];
  for (const c of [...byName.values()].slice(0, 3)) {
    // Their visits by first and last name when another doctor shares the last name.
    const ln = shared(lastName(c)) && firstName(c) ? `${firstName(c)}%${lastName(c)}` : lastName(c);
    const [ev] = await rt.sql
      .all<{ at: number; next: number }>(
        "SELECT max(CASE WHEN e.at <= ? THEN e.at END) AS at, min(CASE WHEN e.at > ? THEN e.at END) AS next FROM contact_events e JOIN care_contacts c ON c.id = e.contact_id WHERE e.person_id = ? AND lower(c.name) LIKE ? AND e.kind IN ('visit','telehealth')",
        now, now, scope, `%${ln}%`,
      )
      .catch(() => [] as { at: number; next: number }[]);
    const visits = await rt.sql
      .all<Row>("SELECT * FROM visit_summaries WHERE person_id = ? AND lower(doctor) LIKE ? AND deleted_at IS NULL AND (coalesce(summary, '') <> '' OR coalesce(found, '') <> '' OR coalesce(med_changes, '') <> '') ORDER BY visited_on DESC LIMIT 2", scope, `%${ln}%`)
      .catch(() => [] as Row[]);
    const bits = [
      String(c.name),
      [c.relation, c.notes].filter(Boolean).join(', '),
      c.phone ? `phone ${c.phone}` : '',
      c.address ? `at ${c.address}` : '',
      c.active === 0 || c.ended_on ? `NO LONGER their doctor${c.ended_on ? ` since ${day(String(c.ended_on))}` : ''}${c.end_reason ? ` (${c.end_reason})` : ''}` : 'still their doctor',
      ev?.at ? `last visit ${day(iso10(ev.at))}` : '',
      ev?.next ? `NEXT visit booked ${day(iso10(ev.next))}` : '',
      ...visits.map((v) => `notes from ${day(String(v.visited_on))}: ${[v.summary, v.found, v.med_changes, v.follow_up].filter(Boolean).join(' ').slice(0, 260)}`),
    ].filter(Boolean);
    lines.push(`- ${bits.join('; ')}`);
  }
  return lines.length ? `The doctors the question names, from their records (use these for phone numbers, roles and what they said):\n${lines.join('\n')}` : '';
}

/** "How much do I owe?": added up in code from their bills. The AI said $160 when every bill was paid. */
export const ASKS_OWED = /\b(owe|owed|bills?|balance|pay off|unpaid|debo|deuda|facturas?|dwe|bodwo|fakti)\b/i;
export async function owed(rt: GraphRuntime, scope: string, today: string): Promise<string> {
  const rows = await rt.sql
    .all<Row>("SELECT * FROM bills WHERE person_id = ? AND kind = 'bill' AND deleted_at IS NULL", scope)
    .catch(() => [] as Row[]);
  if (!rows.length) return '';
  const open = rows.filter((b) => b.state !== 'paid' && Number(b.you_owe_cents ?? 0) - Number(b.paid_cents ?? 0) > 0);
  const total = open.reduce((n, b) => n + Number(b.you_owe_cents ?? 0) - Number(b.paid_cents ?? 0), 0);
  const said = open.slice(0, 5).map((b) => `${usd(Number(b.you_owe_cents ?? 0) - Number(b.paid_cents ?? 0))} to ${b.from_text ?? 'a provider'} for ${day(String(b.service_on ?? ''))}${b.due_on ? `, due ${day(String(b.due_on))} (${inDays(today, String(b.due_on))})` : ''}`);
  return open.length
    ? `What they owe, added up by the app from ${rows.length} saved bills: ${usd(total)} on ${open.length} unpaid bill${open.length === 1 ? '' : 's'}:\n${said.join('\n')}`
    : `What they owe, added up by the app: $0. All ${rows.length} saved bills are marked paid. Say this plainly; do not add up anything else.`;
}

/**
 * Dose changes written in visit notes AFTER a medicine was saved: "Increase torsemide to 40 mg once daily (was
 * 20 mg)". The saved list said 20 mg and the AI repeated it; the newer note is the one to start with.
 */
async function newerDoseNotes(rt: GraphRuntime, scope: string, meds: Row[]): Promise<{ line: string; on: string; said: string; saved: string }[]> {
  if (!meds.length) return [];
  const notes = await rt.sql
    .all<Row>("SELECT extracted_text, created_at FROM documents WHERE person_id = ? AND deleted_at IS NULL AND kind = 'visit_notes' AND extracted_text IS NOT NULL ORDER BY created_at DESC LIMIT 40", scope)
    .catch(() => [] as Row[]);
  const out: { line: string; on: string; said: string; saved: string }[] = [];
  for (const m of meds) {
    const name = plainQ(String(m.display ?? m.raw_text ?? '')).split(' ')[0];
    if (!name || name.length < 4) continue;
    const saved = String(m.started_on ?? '') || iso10(m.updated_at);
    for (const n of notes) {
      const on = iso10(n.created_at);
      if (!on || on <= saved) continue;
      // One sentence or line that names the medicine, a change and a new amount.
      const said = String(n.extracted_text)
        .split(/\n|(?<=\.)\s+/)
        .find((x) => new RegExp(`\\b${name}\\b`, 'i').test(x) && /\b(increase|increased|decrease|decreased|raise|raised|lower|lowered|reduce|reduced|change|changed|up to|down to|aumentar|bajar|cambiar)\b/i.test(x) && /\d+(\.\d+)?\s?(mg|mcg|units?|meq|ml)\b/i.test(x));
      // A note whose new dose the saved list already has ("lower to 12 units", saved as 12 units) is not newer.
      const to = said ? /\bto\s+(\d+(?:\.\d+)?)\s?(mg|mcg|units?|meq|ml)\b/i.exec(said) : null;
      if (to && new RegExp(`\\b${to[1].replace('.', '\\.')}\\s?${to[2].replace(/s$/, '')}`, 'i').test(`${m.display ?? ''} ${m.dose_text ?? ''} ${m.raw_text ?? ''} ${m.sig ?? ''}`)) break;
      if (said) {
        const words = said.replace(/^\s*plan:\s*/i, '').trim().slice(0, 180).replace(/\.$/, '');
        out.push({ line: `- ${String(m.display ?? m.raw_text)} (saved ${day(saved)}): visit note of ${day(on)} says "${words}"`, on: day(on), said: words, saved: String(m.display ?? m.raw_text) });
        break;
      }
    }
  }
  return out;
}

/**
 * The medicines a question names, by brand or generic ("Am I still taking Glucophage 500?"), each saved one
 * said plainly: taking now or STOPPED, in code. Old visit notes listing the old dose made the AI say "yes".
 */
export async function medsNamed(rt: GraphRuntime, scope: string, question: string, today?: string): Promise<string> {
  // Brand names asked for a saved generic ("Norvasc" with amlodipine saved), and the other way round, match too.
  const withGeneric = (ws: string[]) => ws.flatMap((w) => (foldedBrands().get(w) ? [w, ...foldedBrands().get(w)!] : [w]));
  const qWords = new Set(withGeneric(medFold(question).split(' ')));
  const q = plainQ(question);
  const rows = await rt.sql.all<Row>('SELECT * FROM medications WHERE person_id = ? AND deleted_at IS NULL', scope).catch(() => [] as Row[]);
  // Salt and form words ("Naproxen sodium", "Levothyroxine Sodium") name the medicine only when they come first
  // ("sodium fluoride"): "sodium" matched three medicines and the yes/no line was lost.
  const SALT = new Set('sodium potassium calcium magnesium hydrochloride bitartrate sulfate succinate tartrate acetate citrate besylate maleate fumarate disoproxil propionate bromide extended release delayed oral inhalation injection injectable solution capsule capsules transdermal system actuat metered dose inhaler mucosal spray ophthalmic'.split(' ').map(medFold));
  const words = (r: Row) =>
    withGeneric(
      medFold(`${r.raw_text ?? ''} ${r.display ?? ''} ${r.name ?? ''}`)
        .split(' ')
        .filter((w) => w.length > 3 && !/^(tablet|tablets|daily|units?|with|pen|needles|test|strips|glucose|tabs|mg|hcl)$/.test(w) && !/^\d/.test(w)),
    ).filter((w, i) => i === 0 || !SALT.has(w));
  // A medicine and anything with the same active name (Glucophage is metformin): all its saved strengths.
  const hit = rows.filter((r) => words(r).some((w) => qWords.has(w)));
  if (!hit.length) return '';
  // The active name: the first real word ("24 HR Metformin hydrochloride 500 MG" is metformin).
  const genericOf = (r: Row) => words(r)[0] ?? '';
  // One medicine whatever it is called: a brand counts as its generic ("Zestril" is lisinopril).
  const canon = (w: string) => foldedBrands().get(w)?.[0] ?? w;
  const generic = new Set(hit.map((r) => canon(words(r).find((w) => qWords.has(w)) ?? genericOf(r))));
  const all = rows.filter((r) => words(r).some((w) => generic.has(canon(w))));
  const prices = await rt.sql.all<Row>('SELECT * FROM med_prices WHERE person_id = ? AND deleted_at IS NULL', scope).catch(() => [] as Row[]);
  const lines = all.slice(0, 6).map((r) => {
    const name = `${r.display ?? r.raw_text}${r.raw_text && r.display && plainQ(String(r.raw_text)) !== plainQ(String(r.display)) ? ` (saved as "${r.raw_text}")` : ''}`;
    const stopped = r.taking === 'no' || r.stopped_on;
    const price = prices.filter((x) => x.medication_id === r.id).sort((a, b) => Number(b.checked_at ?? 0) - Number(a.checked_at ?? 0));
    const cheapest = [...price].sort((a, b) => Number(a.price_cents) - Number(b.price_cents))[0];
    const priced = !stopped && price.length ? `; newest saved price ${usd(Number(price[0].price_cents))} at ${price[0].seller}${price[0].quantity_text ? ` for ${price[0].quantity_text}` : ''} (${day(iso10(price[0].checked_at))})${cheapest && cheapest !== price[0] ? `; cheapest saved ${usd(Number(cheapest.price_cents))} at ${cheapest.seller}${cheapest.quantity_text ? ` for ${cheapest.quantity_text}` : ''} (${day(iso10(cheapest.checked_at))})` : ''}` : '';
    return `- ${name}: ${stopped ? `STOPPED${r.stopped_on ? ` on ${day(String(r.stopped_on))}` : ''}, NOT taken now${r.stop_reason ? ` (${String(r.stop_reason).replace(/_/g, ' ')})` : ''}` : `TAKING NOW${r.dose_text ? `, ${r.dose_text}` : ''}${r.reason ? `, for ${r.reason}` : ''}${r.started_on ? `, since ${day(String(r.started_on))}${today ? ` (${yearsSince(today, String(r.started_on))})` : ''}` : ''}${r.note ? `; note: ${String(r.note).slice(0, 160)}` : ''}`}${priced}`;
  });
  // Dose changes and why, from the visit notes that made them ("Has the dose changed?" "Why?").
  const names = [...new Set(all.flatMap(words))].slice(0, 6);
  const visits = names.length
    ? await rt.sql
        .all<Row>(`SELECT visited_on, doctor, med_changes, found FROM visit_summaries WHERE person_id = ? AND deleted_at IS NULL AND med_changes IS NOT NULL AND (${names.map(() => 'lower(med_changes) LIKE ?').join(' OR ')}) ORDER BY visited_on DESC LIMIT 4`, scope, ...names.map((n) => `%${n}%`))
        .catch(() => [] as Row[])
    : [];
  const changes = visits.map((v) => `- ${day(String(v.visited_on))}${v.doctor ? `, ${v.doctor}` : ''}: ${v.med_changes}${v.found ? ` (why: ${v.found})` : ''}`);
  const current = all.filter((r) => !(r.taking === 'no' || r.stopped_on));
  // One medicine marked current at two strengths: which one started later, worked out in code. Strength is the
  // numbers with their unit, so "Metformin 1000 mg" and "Metformin HCl 1000 mg" are the same dose.
  const label = (r: Row) => String(r.display ?? r.raw_text ?? '');
  const strength = (r: Row) =>
    [...`${label(r)} ${r.dose_text ?? ''}`.toLowerCase().matchAll(/(\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)*)\s*(mg|mcg|g|units?|ml|iu|%)\b/g)]
      .map((m) => `${m[1].replace(/\s+/g, '')} ${m[2].replace(/s$/, '')}`)
      .join(' + ');
  const twoDoses = [...generic]
    .map((gname) => {
      const cur = current.filter((r) => words(r).some((w) => canon(w) === gname) && strength(r));
      if (new Set(cur.map(strength)).size < 2) return '';
      const by = [...cur].sort((a, b) => String(b.started_on ?? '').localeCompare(String(a.started_on ?? '')));
      const said = (r: Row) => `${label(r)}${r.started_on ? ` (since ${day(String(r.started_on))})` : ''}`;
      const dated = by.filter((r) => r.started_on);
      const newer = dated.length >= 2 && dated[0].started_on !== dated[1].started_on ? `The newer start is ${label(dated[0])}. ` : '';
      return `\n${label(by[0]).split(/[\s/]/)[0]}: ${cur.length} entries are marked current at different doses: ${by.map(said).join(' and ')}. ${newer}Worth checking with their pharmacist which they take.`;
    })
    .join('');
  // A yes/no question about taking it: the answer, from the saved list (the model said "No" with TAKING NOW above).
  // A strength in the question ("Glucophage 500") is checked against that strength, not the medicine.
  const asksTaking = generic.size === 1 && /^(am i (still )?(taking|on)|do i (still )?take|is (my )?\w+ (still )?(current|active)|todavia tomo|sigo tomando|tomo|estoy tomando|eske m (toujou )?(ap )?pran)\b/.test(q);
  const nums = (q.match(/\b\d+(?:\.\d+)?\b/g) ?? []).filter((n) => Number(n) > 0);
  const atStrength = nums.length ? all.filter((r) => nums.some((n) => new RegExp(`(^|[^\\d.])${n.replace('.', '\\.')}(?![\\d.])`).test(strength(r)))) : all;
  const curNamed = atStrength.filter((r) => current.includes(r));
  const nowNames = current.map(label).join(' and ');
  const yesNo = !asksTaking || !atStrength.length
    ? ''
    : curNamed.length
      ? `From their saved list: YES, ${curNamed.map(label).join(' and ')} ${curNamed.length > 1 ? 'are' : 'is'} current. Start with yes.\n`
      : `From their saved list: NO, ${label(atStrength[0])} is STOPPED${atStrength[0].stopped_on ? ` (${day(String(atStrength[0].stopped_on))})` : ''}, not taken now.${current.length ? ` They take ${nowNames} now.` : ''} Start with no.\n`;
  const newerOf = await newerDoseNotes(rt, scope, current);
  const newer = newerOf.map((x) => x.line);
  // Every medicine taken now, by name: asked "am I on lisinopril?", the AI listed a medicine list from a 2022 note
  // as what they take now.
  const now = rows.filter((r) => !(r.taking === 'no' || r.stopped_on)).map((r) => String(r.display ?? r.raw_text));
  const nowLine = now.length ? `\nEvery medicine they take now (their saved list): ${now.join('; ')}. Medicine lists in older notes are what they took THEN; never list those as current.` : '';
  if (newer.length) {
    const first = newerOf[0];
    // The sentence to say first, first: below a list and older changes ("stopped furosemide"), the model said the
    // water pill was stopped.
    return `${yesNo}Asked about a dose: your answer's FIRST sentence must be this, nearly word for word:\n"${first.saved.replace(/\s+\d.*$/, '')}: your newest visit note (${first.on}) says ${first.said}. Your saved list still shows ${first.saved}, so you may want to update it."\nNever lead with the older dose. It is taken now, not stopped.\nWhy: the saved list says ${lines.join(' ').replace(/^- /, '')}, and a visit note written after it changed the dose:\n${newer.join('\n')}${nowLine}${changes.length ? `\nEarlier changes made at visits, newest first (asked why a dose changed, give the newest change and its "why"):\n${changes.join('\n')}` : ''}`;
  }
  return `${yesNo}The medicines the question names, from their saved list (this is what they take now; old visit notes may list old doses):\n${lines.join('\n')}${twoDoses}${nowLine}${changes.length ? `\nChanges made at visits, newest first:\n${changes.join('\n')}\nAsked why a dose changed: give the newest change and its "why" from these lines. Older messages or notes about a dose are history, never what to do now.` : ''}`;
}

/** Their medicines now and the ones stopped, from the saved list, in one line each: for when an old list is quoted. */
export async function medsNowLine(rt: GraphRuntime, scope: string): Promise<string> {
  const rows = await rt.sql.all<Row>('SELECT * FROM medications WHERE person_id = ? AND deleted_at IS NULL', scope).catch(() => [] as Row[]);
  const name = (r: Row) => String(r.display ?? r.raw_text ?? '').trim();
  const now = rows.filter((r) => !(r.taking === 'no' || r.stopped_on)).map(name).filter(Boolean);
  const stopped = rows
    .filter((r) => r.taking === 'no' || r.stopped_on)
    .map((r) => `${name(r)}${r.stopped_on ? ` (stopped ${day(String(r.stopped_on))})` : ''}`)
    .filter(Boolean);
  if (!now.length && !stopped.length) return '';
  return `Their medicines NOW (saved list): ${now.join('; ') || 'none saved'}.${stopped.length ? ` STOPPED, not taken now: ${stopped.join('; ')}.` : ''} Medicine lists quoted from older notes are what they took THEN; never list those as current.`;
}

/** Everyday words in Spanish and Haitian Creole for the body parts a condition names. */
const BODY: [RegExp, string][] = [
  [/\b(ojos?|je|zye)\b/, 'eye'],
  [/\b(rinones?|renal|ren)\b/, 'kidney'],
  [/\b(corazon|ke)\b/, 'heart'],
  [/\b(presion|tansyon)\b/, 'blood pressure'],
  [/\b(azucar|sik|diabetic|diabetico|diabetica|dyabet)\b/, 'diabetes'],
  [/\b(colesterol|kolestewol)\b/, 'cholesterol'],
  [/\b(tos|touse)\b/, 'cough'],
];
const stem = (w: string) => w.slice(0, 6);

/**
 * The conditions a question names, and their family history when it asks about family, each said plainly in
 * code: since when (how many years), still there or gone. "How long have I had diabetes?" got "a long time".
 */
export async function conditionsNamed(rt: GraphRuntime, scope: string, question: string, today: string): Promise<string> {
  let q = plainQ(question);
  for (const [re, w] of BODY) if (re.test(q)) q = `${q} ${w}`;
  const rows = await rt.sql.all<Row>('SELECT * FROM conditions WHERE person_id = ? AND deleted_at IS NULL', scope).catch(() => [] as Row[]);
  const qs = new Set(q.split(' ').filter((w) => w.length > 4).map(stem));
  const out: string[] = [];
  if (/\b(family|families|relatives?|run|runs|hereditary|genetic|inherit\w*|familia|hereditari\w*|fanmi)\b/.test(q)) {
    const fam = rows.filter((r) => r.category === 'family_history');
    const said = (r: Row) => `their ${r.relative ?? 'relative'} has ${String(r.label).replace(/\s*\([^)]*\)\s*$/, '').replace(/^(mother|father|mom|dad|sister|brother|grandmother|grandfather|aunt|uncle|daughter|son)(:\s*|\s+(has\s+)?)/i, '').toLowerCase()}${r.onset_age != null ? ` (from age ${r.onset_age})` : ''}`;
    // Which illness the question names, checked here in code: the AI read "nothing else is saved" as "no".
    const named = rows.filter((r) => r.category !== 'family_history').map((r) => String(r.label)).concat('heart disease', 'diabetes', 'cancer', 'high blood pressure', 'high cholesterol', 'stroke', 'asthma', 'dementia');
    const asked = named.find((l) => plainQ(l).split(' ').filter((w) => w.length > 4 && !/^(right|left|mild|type|chronic)$/.test(w)).some((w) => qs.has(stem(w))));
    const hits = asked ? fam.filter((r) => plainQ(String(r.label)).split(' ').some((w) => w.length > 4 && plainQ(asked).split(' ').some((a) => a.length > 4 && stem(a) === stem(w)))) : fam;
    out.push(
      !fam.length
        ? 'No family history is saved in their records. Say so, and that they can add it.'
        : asked && hits.length
          ? `YES, their family history lists ${plainQ(asked)}: ${hits.map(said).join('; ')}. Start the answer with yes.`
          : asked
            ? `Their family history does NOT list ${plainQ(asked)} (it lists only: ${fam.map(said).join('; ')}). Say it is not in their saved family history, not that it does not run in the family; a doctor can ask them about it.`
            : `Family history saved in their records: ${fam.map(said).join('; ')}. Nothing else is saved.`,
    );
  }
  for (const r of rows) {
    if (r.category === 'family_history') continue;
    const words = plainQ(String(r.label ?? '')).split(' ').filter((w) => w.length > 4 && !/^(right|left|mild|severe|chronic|type)$/.test(w));
    if (!words.some((w) => qs.has(stem(w)))) continue;
    const gone = r.clinical_status === 'resolved' || r.resolved_on;
    out.push(`- ${r.label}: ${gone ? `WENT AWAY${r.resolved_on ? ` in ${day(String(r.resolved_on))}` : ''}, not now` : 'they have it now'}${r.since ? `, since ${day(String(r.since))}${gone ? '' : ` (${yearsSince(today, String(r.since))})`}` : ''}${r.note ? `; ${String(r.note).slice(0, 140)}` : ''}`);
  }
  // "¿Tengo problemas de los ojos por la diabetes?": the AI listed the retinopathy, then headed it "No".
  // The condition the question is most about: "eye problems from diabetes" is the retinopathy, not the diabetes.
  const qAll = new Set(q.split(' ').filter((w) => w.length > 2).map(stem));
  const score = (r: Row) => plainQ(String(r.label ?? '')).split(' ').filter((w) => w.length > 2 && qAll.has(stem(w))).length;
  const ownHit = rows
    .filter((r) => r.category !== 'family_history' && r.clinical_status !== 'resolved' && !r.resolved_on && out.some((l) => l.startsWith(`- ${r.label}: they have it now`)))
    .sort((a, b) => score(b) - score(a))[0];
  const yesNo = /^(do i have|have i got|am i|is there|tengo|tiene|eske m genyen|eske mwen genyen|m genyen)\b/.test(q) && !/\b(family|familia|fanmi)\b/.test(q);
  if (ownHit && yesNo) out.push(`Asked whether they have it: the answer is YES (${ownHit.label}). Start with yes.`);
  // "Do I have gout?" with no gout saved: said in code, with what is saved (the model explained gout instead).
  const asksHave = /^(do i have|do i still have|have i got|tengo|todavia tengo|eske m genyen|eske mwen genyen|m genyen)\s+/;
  if (asksHave.test(plainQ(question)) && !out.length) {
    const x = plainQ(question).replace(asksHave, '').replace(/^(a|an|the|any|un|una|el|la|yon)\s+/, '').trim();
    const notIllness = /\b(appointments?|visits?|citas?|randevou|insurance|seguro|asirans|refills?|prescriptions?|recetas?|tests?|labs?|results?|bills?|vaccines?|shots?|vacunas?|doctors?|medicos?|medicines?|medications?|meds|pills?|money|copays?|referrals?|orders?|plans?|time|questions?|allerg\w*|alergi\w*|aleji|fever|fiebre|lafyev|pain|dolor|doule)\b/;
    if (x && x.split(' ').length <= 5 && !notIllness.test(x) && !/^(to|que|pou|enough|time|room|space)\b/.test(x)) {
      const own = rows.filter((r) => r.category !== 'family_history' && r.status !== 'rejected').map((r) => `${r.label}${r.clinical_status === 'resolved' || r.resolved_on ? ' (went away)' : ''}`);
      out.push(`Condition check: "${x}" is NOT on their saved conditions. ${own.length ? `Saved (${own.length}): ${own.join('; ')}.` : 'Their saved condition list is empty.'} Not being saved does not prove they do not have it: say it is not on their saved list of conditions (this is the one case to say so), and that their doctor can tell them more.`);
      return out.join('\n');
    }
  }
  return out.length ? `The conditions the question names, from their saved list:\n${out.join('\n')}` : '';
}

/** "Am I allergic to sulfa?": whether it is on their saved allergy list, checked in code, with what is saved. */
const ALLERGY_ASK = /\b(?:allergic|allergy|allergies|alergic[oa]s?|alergia|alergias|aleji)\s+(?:to|a|al|ak|de)\s+(.+)$/;
export async function allergyAsked(rt: GraphRuntime, scope: string, question: string): Promise<string> {
  const m = ALLERGY_ASK.exec(plainQ(question));
  if (!m) return '';
  const x = m[1].replace(/^(the|a|an|any|el|la|los|las|my|mis)\s+/, '').trim();
  if (!x || x.split(' ').length > 5 || /^(anything|something|any|anything else|nada|algo|anyen|kichoy|nothing)$/.test(x)) return '';
  const rows = (await rt.sql.all<Row>('SELECT * FROM allergies WHERE person_id = ? AND deleted_at IS NULL', scope).catch(() => [] as Row[])).filter((r) => r.status !== 'rejected');
  const want = x.split(' ').filter((w) => w.length >= 4 && !/^(drugs?|medicines?|medications?|pills?|foods?|meds)$/.test(w));
  const close = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);
  const hit = rows.filter((r) => plainQ(String(r.substance ?? '')).split(' ').some((w) => w.length >= 4 && want.some((a) => close(a, w))));
  const desc = (r: Row) => `${r.substance}${r.type === 'side_effect' ? ' (a side effect, not an allergy)' : r.type === 'intolerance' ? ' (intolerance)' : ''}${r.reaction ? `, reaction: ${r.reaction}` : ''}`;
  if (hit.length) return `Allergy check: "${x}" IS on their saved allergy list: ${hit.map(desc).join('; ')}.`;
  return `Allergy check: "${x}" is NOT on their saved allergy list. ${rows.length ? `Saved (${rows.length}): ${rows.map(desc).join('; ')}.` : 'Their saved allergy list is empty.'} Not being saved does not prove they are not allergic: say it is not on their saved list.`;
}

/** "What did my last refill cost?": their latest fill and the prices saved for each medicine, newest first. */
export const ASKS_FILL_COST = /\b(refill|refills|fill|fills|pharmacy)\b.*\b(cost|costs|price|pay|paid|much)\b|\b(cost|price|pay|paid|much)\b.*\b(refill|refills|fill|fills)\b/i;
export async function fillCosts(rt: GraphRuntime, scope: string): Promise<string> {
  const [fill] = await rt.sql
    .all<{ at: number; name: string | null }>("SELECT e.at, c.name FROM contact_events e LEFT JOIN care_contacts c ON c.id = e.contact_id WHERE e.person_id = ? AND e.kind = 'fill' ORDER BY e.at DESC LIMIT 1", scope)
    .catch(() => [] as { at: number; name: string | null }[]);
  const prices = await rt.sql
    .all<Row>('SELECT p.*, m.display FROM med_prices p LEFT JOIN medications m ON m.id = p.medication_id WHERE p.person_id = ? AND p.deleted_at IS NULL ORDER BY p.checked_at DESC', scope)
    .catch(() => [] as Row[]);
  const seen = new Set<string>();
  const latest = prices.filter((p) => {
    const k = String(p.medication_id);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const lines = latest.slice(0, 8).map((p) => `- ${p.display ?? p.medication_id}: ${usd(Number(p.price_cents))} at ${p.seller}${p.quantity_text ? ` for ${p.quantity_text}` : ''}${p.checked_at ? ` (${day(iso10(p.checked_at))})` : ''}`);
  return [
    fill ? `Their last pharmacy fill in their records: ${day(iso10(fill.at))}${fill.name ? ` at ${fill.name}` : ''}. Its total is on the receipt in their documents, if one is saved; never add up prices to guess it.` : '',
    lines.length ? `The newest saved price for each medicine:\n${lines.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Vaccine words in English, Spanish and Haitian Creole, to the word in the saved vaccine name. */
const VAX_WORDS: [RegExp, RegExp][] = [
  [/\b(flu|influenza|gripe|grip)\b/, /influenza|flu/i],
  [/\b(shingles|shingrix|zoster|culebrilla|herpes zoster|zona)\b/, /zoster|shingrix/i],
  [/\b(pneumonia|pneumococcal|neumonia|neumococo|nemoni|pcv\d*|ppsv\d*|prevnar)\b/, /pneumococ|pcv|ppsv/i],
  [/\b(covid\w*|coronavirus)\b/, /covid/i],
  [/\b(tetanus|tdap|td|tetano|tetanos)\b/, /tetanus|tdap|\btd\b/i],
  [/\b(hepatitis|hep)\b/, /hepatitis|hep/i],
  [/\b(rsv)\b/, /rsv/i],
];

/**
 * The vaccines a question names, from their saved list in code: the latest date, and for a series how many
 * doses of how many ("both Shingrix doses?" got "no"; the Spanish flu answer took a visit date).
 */
export async function vaccinesNamed(rt: GraphRuntime, scope: string, question: string): Promise<string> {
  const q = plainQ(question);
  const wanted = VAX_WORDS.filter(([re]) => re.test(q)).map(([, name]) => name);
  if (!wanted.length) return '';
  const rows = await rt.sql.all<Row>('SELECT * FROM vaccines WHERE person_id = ? AND deleted_at IS NULL ORDER BY given_on DESC', scope).catch(() => [] as Row[]);
  const out: string[] = [];
  for (const re of wanted) {
    const got = rows.filter((r) => re.test(String(r.name ?? '')));
    if (!got.length) {
      out.push(`- ${re.source.split('|')[0]}: none saved in their records`);
      continue;
    }
    const series = Number(got.find((r) => r.series_doses)?.series_doses ?? 0);
    const doses = new Set(got.map((r) => r.dose_number).filter((x) => x != null)).size;
    out.push(
      `- ${String(got[0].name).replace(/,?\s*dose \d+$/i, '')}: LATEST on ${day(String(got[0].given_on))}${got.length > 1 ? `; all saved dates: ${got.slice(0, 6).map((r) => day(String(r.given_on))).join(', ')}` : ''}${series ? `. Series of ${series} doses: ${doses >= series ? `ALL ${series} doses done (COMPLETE)` : `${doses} of ${series} done`}` : ''}`,
    );
  }
  return `The vaccines the question names, from their saved vaccine list (use these dates, not dates of visits):\n${out.join('\n')}`;
}

/** Colon cancer screening asked about: the saved stool tests and colonoscopies, newest first, in code. */
export const ASKS_COLON = /\b(colonoscop\w*|colon|colorectal|stool|fit test|fit kit|cologuard|colonoscopia|colon|kolonoskopi)\b/;
export async function colonScreening(rt: GraphRuntime, scope: string, today: string): Promise<string> {
  const tests = await rt.sql
    .all<Row>("SELECT name, observed_on, value_text, flag FROM lab_results WHERE person_id = ? AND deleted_at IS NULL AND (lower(name) LIKE '%occult%' OR lower(name) LIKE '%immunochem%' OR lower(name) LIKE '%(fit)%' OR lower(name) LIKE '%fecal%' OR lower(name) LIKE '%cologuard%') ORDER BY observed_on DESC", scope)
    .catch(() => [] as Row[]);
  const procs = await rt.sql.all<Row>("SELECT * FROM procedures WHERE person_id = ? AND deleted_at IS NULL AND lower(name) LIKE '%colonoscop%' ORDER BY done_on DESC", scope).catch(() => [] as Row[]);
  const lines = [
    ...procs.map((r) => `- colonoscopy${r.done_on ? ` on ${day(String(r.done_on))}` : ''}`),
    ...tests.slice(0, 4).map((r) => `- stool test (FIT) on ${day(String(r.observed_on))}: ${r.value_text ?? r.flag ?? 'result saved'}`),
  ];
  if (!lines.length) return 'No colon cancer screening (colonoscopy or stool test) is saved in their records. Say so; a doctor can say which test fits them and when.';
  const last = tests[0] ? String(tests[0].observed_on) : '';
  const late = last && !procs.length ? daysBetween(last, today) > 365 : false;
  return `Colon cancer screening saved in their records:\n${lines.join('\n')}\n${procs.length ? '' : 'No colonoscopy is saved. '}${last && !procs.length ? `A stool test (FIT) is usually repeated every year; their last one was ${late ? 'MORE than a year ago, so it may be due now' : 'within the last year'}. ` : ''}Their doctor decides which test and when.${procs.length ? '' : ' If asked about a colonoscopy: say no colonoscopy is saved, that their screening so far is the stool test, and that a colonoscopy is another option to ask the doctor about (do not say they need one).'}`;
}

/** Their current insurance in one line, so an answer never calls them uninsured when they are not. */
export async function coverageLine(rt: GraphRuntime, scope: string, today: string): Promise<string> {
  const rows = await rt.sql.all<Row>('SELECT * FROM coverages WHERE person_id = ? AND deleted_at IS NULL', scope).catch(() => [] as Row[]);
  const now = rows.filter((r) => !r.end_on || String(r.end_on) >= today);
  if (!rows.length) return '';
  if (!now.length) return 'Their saved insurance has ended; they may have none now.';
  return `They have insurance now: ${now.map((r) => r.plan_name ?? r.payer ?? r.kind).filter(Boolean).join('; ')}. Never say they have no insurance.`;
}
