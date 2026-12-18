/**
 * Fact cards for the things a question names (docs/benchmarks/graph-bench/research.md, idea 2): what pocket-graph
 * knows about each, in plain words a small model can repeat without working anything out.
 *
 *   Sunbelt Pharmacy #212 (pharmacy): FORMER, used Jan 2022 to Feb 2025.
 *     Fills: none now; earlier Metformin (until Feb 2025), Lisinopril (until Apr 2024)…
 *     Other pharmacies: MedPost Mail Pharmacy, CURRENT since Jan 2025.
 *   Orders and approvals named: HbA1c recheck, OPEN, due Feb 10, 2027.
 *
 * They answer what no single record says: who came before whom, which place is the current one, what is still
 * open. The graph walk is pocket-graph's thingCard (query/card.ts); this file only words it, and reads the
 * care_orders table for orders and approvals, which are not linked to things.
 */
import type { GraphRuntime } from '@/lib/health-graph/runtime';
import type { Ask } from '@/lib/pocket-graph/core/query';
import { thingCard, type CardLink } from '@/lib/pocket-graph/query/card';

const KIND: Record<string, [string, string]> = {
  lab_test: ['lab test', 'lab tests'],
  medicine: ['medicine', 'medicines'],
  doctor: ['doctor', 'doctors'],
  pharmacy: ['pharmacy', 'pharmacies'],
  lab: ['lab', 'labs'],
  clinic: ['clinic', 'clinics'],
  hospital: ['hospital', 'hospitals'],
  insurance: ['insurance plan', 'insurance plans'],
  condition: ['condition', 'conditions'],
  vaccine: ['vaccine', 'vaccines'],
  allergy: ['allergy', 'allergies'],
  vital: ['reading', 'readings'],
  procedure: ['procedure', 'procedures'],
};
/** Places and people a person moves between: "the one before" is one of these. */
const PEER_KINDS = ['doctor', 'pharmacy', 'lab', 'clinic', 'hospital', 'insurance'];
/** The link read from the other side: a pharmacy "fills" the medicines that are "filled at" it. */
const BACK: Record<string, string> = {
  'filled at': 'Fills',
  'prescribed by': 'Prescribed',
  'ordered by': 'Ordered',
  'tested at': 'Tested here',
  for: 'Treated with',
  'billed to': 'Billed by',
  'covered by': 'Covers',
  'allergic to': 'Allergy listed',
  'part of': 'Includes',
  'done by': 'Did',
  tracks: 'Tracked by',
  'works at': 'Doctors here',
  treats: 'Treated by',
};
const SKIP_KINDS = new Set(['topic', 'person', 'family_history']);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const mon = (d?: string | null) => (d && /^\d{4}-\d{2}/.test(d) ? `${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : d && /^\d{4}$/.test(d) ? d : '');
const dayWords = (d: string) => `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}, ${d.slice(0, 4)}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function linkLine(rel: string, dir: 'out' | 'in', ls: CardLink[]): string {
  const now = ls.filter((l) => l.now).map((l) => l.node.name);
  const before = ls.filter((l) => !l.now).map((l) => `${l.node.name}${l.until ? ` (until ${mon(l.until)})` : ''}`);
  const head = dir === 'out' ? cap(rel) : (BACK[rel] ?? `${cap(rel)} (from)`);
  const parts = [now.length ? now.join(', ') : before.length ? 'none now' : ''];
  if (before.length) parts.push(`earlier ${before.join(', ')}`);
  return `${head}: ${parts.filter(Boolean).join('; ')}.`;
}

/** One card in words, at most ~450 characters. */
async function card(rt: GraphRuntime, id: string, ask: Ask): Promise<string> {
  const c = await thingCard(rt.query, id, { peerKinds: PEER_KINDS, perRel: 4 }, ask);
  if (!c || SKIP_KINDS.has(c.thing.kind)) return '';
  const t = c.thing;
  const [one, many] = KIND[t.kind] ?? [t.kind.replace(/_/g, ' '), `${t.kind.replace(/_/g, ' ')}s`];
  const span = [mon(t.first_on), mon(t.ended || t.last_on)].filter(Boolean);
  // An allergy or side effect whose every link has ended is not current: "Side effect: Lisinopril (allergy):
  // CURRENT" over "Allergic to: none now; earlier Lisinopril (until Apr 2024)" made a small AI list it as current.
  const allEnded = t.kind === 'allergy' && c.links.length > 0 && c.links.every((l) => !l.now);
  const lastUntil = c.links.map((l) => l.until ?? '').sort().pop();
  const state = allEnded
    ? `PAST, not current${lastUntil ? ` (ended ${mon(lastUntil)})` : ''}`
    : c.now
    ? `CURRENT${t.first_on ? ` since ${mon(t.first_on)}` : ''}`
    : t.state === 'past'
      ? `${PEER_KINDS.includes(t.kind) ? 'FORMER' : 'PAST'}${span.length ? `, ${span.join(' to ')}` : ''}`
      : t.state === 'mentioned'
        ? 'only mentioned in their documents'
        : `${span.join(' to ')}`;
  const lines = [`${t.name} (${one}): ${state}.`];
  const groups = new Map<string, CardLink[]>();
  for (const l of c.links) groups.set(`${l.dir}|${l.rel}`, [...(groups.get(`${l.dir}|${l.rel}`) ?? []), l]);
  for (const [k, ls] of groups) lines.push(`  ${linkLine(k.split('|')[1], k.split('|')[0] as 'out' | 'in', ls)}`);
  if (c.peers.length)
    lines.push(`  Other ${many}: ${c.peers.map((p) => `${p.node.name}, ${p.now ? `CURRENT${p.from ? ` since ${mon(p.from)}` : ''}` : `FORMER${p.until ? ` until ${mon(p.until)}` : ''}`}`).join('; ')}.`);
  return lines.join('\n').slice(0, 600);
}

const STOP = new Set('what when where which who whom why how is am are was were do does did have has had my me the a an of for to in on at and or it this that be been any ever still now next last latest will can should would could get got with from about there their they them your you'.split(' '));
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9áéíóúñ]+/).filter((w) => w.length > 3 && !STOP.has(w));
const stem = (w: string) => w.replace(/(ings?|ed|es|s)$/, '');

/** Orders, referrals and approvals the question or the named things point at, with their state in words. */
async function ordersNamed(rt: GraphRuntime, scope: string, question: string, names: string[], today: string): Promise<string[]> {
  const rows = await rt.sql
    .all<{ what: string; kind: string; state: string; due_by: string | null; ordered_on: string | null }>(
      'SELECT what, kind, state, due_by, ordered_on FROM care_orders WHERE person_id = ? AND deleted_at IS NULL',
      scope,
    )
    .catch(() => [] as { what: string; kind: string; state: string; due_by: string | null; ordered_on: string | null }[]);
  const want = new Set([...words(question), ...names.flatMap(words)].map(stem));
  // Every-day short names a lab test goes by: "A1c" names "HbA1c recheck".
  const short = names.flatMap((n) => n.match(/\b[A-Za-z]*\d[A-Za-z\d]*\b/g) ?? []).map((w) => w.toLowerCase());
  return rows
    .filter((r) => words(r.what).some((w) => want.has(stem(w))) || short.some((s) => r.what.toLowerCase().includes(s)))
    .map((r) => {
      const open = /^(open|pending|scheduled|sent)$/i.test(r.state);
      const state = open && r.due_by && r.due_by < today ? `OVERDUE (was due ${dayWords(r.due_by)})` : open ? `OPEN${r.due_by ? `, due ${dayWords(r.due_by)}` : ''}` : r.state.toUpperCase();
      return `${r.what} (${r.kind.replace(/_/g, ' ')}${r.ordered_on ? `, ordered ${dayWords(r.ordered_on)}` : ''}): ${state}.`;
    });
}

/**
 * Cards for the first few things the search linked the question to, and the orders it names, as one block.
 * '' when there is nothing to add. Each card is short; at most `max` cards.
 */
export async function thingCards(rt: GraphRuntime, thingIds: readonly string[], ask: Ask, question: string, today: string, max = 3): Promise<string> {
  const cards: string[] = [];
  const names: string[] = [];
  for (const id of [...new Set(thingIds)]) {
    if (cards.length >= max) break;
    const text = await card(rt, id, ask).catch(() => '');
    // A thing only mentioned in a document, with the same name as one already carded, adds nothing.
    if (!text || (text.includes('only mentioned in their documents') && names.includes(text.slice(0, text.indexOf(' ('))))) continue;
    cards.push(text);
    names.push(text.slice(0, text.indexOf(' (')));
  }
  const orders = await ordersNamed(rt, ask.scope ?? '', question, names, today);
  if (!cards.length && !orders.length) return '';
  const out = ['What their records link to what the question names (CURRENT = true now; FORMER or earlier = no longer):', ...cards];
  if (orders.length) out.push(`Orders, referrals and approvals: ${orders.join(' ')}`);
  return out.join('\n');
}

// ---------- "Why" questions: the reason, in their own notes, first ----------

const WHY_Q = /\b(why|por que|porque|poukisa|reason|cause|caused|what made)\b/i;
const REASON_W = /\b(because|due to|ran out|run out|missed|gap|cost|afford|expensive|side effects?|could not|couldn'?t|porque|debido|se acab[oó]|paske)\b/i;
const NOTE_KINDS = /^(visit_summary|visit|visit_notes|visit_audio|voice_note|note|documents?)$/;

/**
 * Asked why something changed: the sentences of the notes the search found that give a reason and name what was
 * asked about (in the asked year, when one is named), said first. The model listed the A1c numbers and left out the
 * note's "ran out of Januvia … because of the cost", though the note was in its prompt.
 */
export function reasonsSaid(question: string, hits: readonly { source: string; kind: string; date: string | null; title?: string | null; text: string }[], names: readonly string[]): string {
  if (!WHY_Q.test(question)) return '';
  const nq = question.toLowerCase();
  const years = nq.match(/\b(19|20)\d\d\b/g) ?? [];
  const wanted = [...new Set([...names, ...nq.split(/[^a-z0-9áéíóúñ]+/).filter((w) => w.length >= 3 && !WHY_STOP.has(w) && !STOP.has(w))].map((x) => x.toLowerCase()))];
  // "A1c" names "HbA1c"; a name matches inside a longer word only when it has a digit in it.
  const names2 = wanted.flatMap((w) => [w, ...(/\d/.test(w) ? [] : [w.replace(/s$/, '')])]);
  const has = (s: string, w: string) => (/\d/.test(w) ? s.includes(w) : new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(s));
  const found: { score: number; line: string }[] = [];
  const seen = new Set<string>();
  for (const h of hits) {
    if (!h.source.startsWith('documents:') && !NOTE_KINDS.test(h.kind)) continue;
    const parts = h.text.split(/\s+\/\s+|\n|(?<=[.!?])\s+(?=[A-Z])/).map((raw) => raw.replace(/^\s*(\d+\.|-|•)\s*/, '').replace(/^"|"$/g, '').trim());
    // Only a note's own words: a summary row ("Levothyroxine raised to 75 mcg") restates the change, not why.
    if (h.source.startsWith('documents:')) parts.forEach((s, i) => {
      // A plan that changes what was asked ("Plan: increase levothyroxine to 75 mcg"): the reason is what the note
      // found just before it ("TSH 5.6, a little high. Tired."), not a "because".
      const low = s.toLowerCase();
      if (!CHANGE_W.test(low) || seen.has(low) || !names2.some((w) => has(low, w))) return;
      const before: string[] = [];
      for (let j = i - 1; j >= 0 && before.length < 3; j--) {
        const b = parts[j];
        if (!b || HEADER_LINE.test(b) || CHANGE_W.test(b.toLowerCase())) break;
        before.unshift(b.replace(/[.\s]+$/, ''));
      }
      if (!before.length) return;
      const inYear = !years.length || years.some((y) => (h.date ?? '').startsWith(y));
      seen.add(low);
      const plan = s.replace(/^plan:\s*/i, '').replace(/[.\s]+$/, '');
      found.push({ score: 3 + names2.filter((w) => has(low, w)).length + (inYear ? 1 : -2), line: `Your ${noteName(h.title)}${h.date ? ` on ${day(h.date)}` : ''} found: ${before.join('; ')}. So the plan was to ${plan.charAt(0).toLowerCase()}${plan.slice(1)}.` });
    });
    for (const s of parts) {
      const low = s.toLowerCase();
      if (s.length < 15 || !REASON_W.test(low) || seen.has(low)) continue;
      const hitsN = names2.filter((w) => has(low, w)).length;
      const inYear = !years.length || years.some((y) => (h.date ?? '').startsWith(y) || low.includes(y));
      const score = 2 + hitsN + (inYear ? 1 : -2);
      if (score < 3) continue;
      seen.add(low);
      // In their voice: notes say "Patient ran out…"; the answer says "you ran out…".
      const said = s.slice(0, 220).replace(/^(the )?(patient|pt|he|she)\b/i, 'you').replace(/^el paciente\b|^la paciente\b/i, 'usted');
      found.push({ score, line: `Your ${noteName(h.title)}${h.date ? ` on ${day(h.date)}` : ''} says ${said.charAt(0).toLowerCase()}${said.slice(1)}` });
    }
  }
  if (!found.length) return '';
  const best = found.sort((a, b) => b.score - a.score).slice(0, 3);
  return `Asked why. Their own notes give the reason. Your answer's FIRST sentence must be this, nearly word for word:\n"${best[0].line}"${best.length > 1 ? `\nOther reasons in their notes, to add after it:\n${best.slice(1).map((b) => `- ${b.line}`).join('\n')}` : ''}\nThen, if they help, the numbers.`;
}
/** "Visit notes Palm Crest Primary Care 01/21/2025" → "visit note from Palm Crest Primary Care". */
function noteName(title?: string | null): string {
  const t = (title ?? '').replace(/,? ?\d{4}-\d{2}-\d{2}$/, '').replace(/\s+\d{1,2}\/\d{1,2}\/\d{2,4}$/, '').trim();
  const m = /^(visit notes?|notes?|(?:[a-z]+ ){1,2}(?:note|visit))\s*(?:\(([^)]+)\))?\s*(.*)$/i.exec(t);
  if (!m) return t ? `note "${t}"` : 'note';
  const from = (m[2] || m[3]).trim();
  if (!from && /visit$/i.test(m[1])) return `${m[1].toLowerCase()} note`;
  return `${m[1].toLowerCase().replace(/^visit notes$/, 'visit note').replace(/^notes$/, 'note')}${from ? ` from ${from}` : ''}`;
}
const CHANGE_W = /\b(increase[ds]?|raise[ds]?|decrease[ds]?|lower(ed)?|reduce[ds]?|start(ed)?|stop(ped)?|switch(ed)?|change[ds]? (to|from)|double[ds]?|cut|add(ed)?|aumentar|subir|bajar|cambiar)\b/i;
/** A note's header lines (clinic, doctor, patient and visit lines), never part of a reason. */
const HEADER_LINE = { test: (l: string) => /^[A-Z0-9 &'.,-]{6,}$/.test(l) || /\b(MD|DO|NP|PA-C)\b/.test(l) || /^(patient|visit|date|provider|paciente)\s*:/i.test(l) };
const WHY_STOP = new Set('why did does do my the and for was were did have has had what that this with from into about get got went go goes going up down porque por que mi mis el la los las'.split(' '));
const day = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}, ${d.slice(0, 4)}` : d);
