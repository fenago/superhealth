/**
 * "Search my health" (the magnifying glass on every screen): one search over the person's own record and the
 * app's tools. This file is the pure part, so scripts/search-health-selftest.ts checks it with bun: ranking
 * record items (typo-tolerant, brand ↔ generic through the knowledge base's word list), grouping them, the
 * actions each hit offers, ranking tools, and the recent-search list.
 *
 * Everything runs on the phone; nothing here touches the network. Private things (HIV, STIs, pregnancy,
 * genetic tests, drug screens: lib/sensitive.ts) show on the search screen but never in recent searches.
 */
import { fold, searchWords } from '@/lib/graph-tools/focus';
import { canon, editDistance, fixSpelling, genericName, sameAs } from '@/lib/kb/vocab';
import { matchLabName, matchLabTest } from '@/lib/lab-name';
import { isSensitiveName } from '@/lib/sensitive';

export type HitGroup = 'medicines' | 'conditions' | 'allergies' | 'care' | 'labs' | 'vitals' | 'visits' | 'documents' | 'notes' | 'other';

/** The order groups are shown in: the three promises first (medicine, doctor, labs), notes last. */
export const GROUP_ORDER: readonly HitGroup[] = ['medicines', 'conditions', 'allergies', 'care', 'labs', 'vitals', 'visits', 'documents', 'other', 'notes'];

const GROUP_OF_KIND: Record<string, HitGroup> = {
  medicine: 'medicines',
  supplement: 'medicines',
  prescription: 'medicines',
  condition: 'conditions',
  symptom: 'conditions',
  family_history: 'conditions',
  allergy: 'allergies',
  doctor: 'care',
  pharmacy: 'care',
  clinic: 'care',
  lab: 'care',
  lab_test: 'labs',
  lab_result: 'labs',
  lab_report: 'labs',
  order: 'labs',
  vital: 'vitals',
  series: 'vitals',
  reading: 'vitals',
  visit: 'visits',
  visit_summary: 'visits',
  document: 'documents',
  source: 'documents',
  bill: 'documents',
  coverage: 'documents',
  fact: 'notes',
  chat_summary: 'notes',
};
/** Kinds that are not something to find: the person themself, topics, public prices. */
const SKIP_KINDS = new Set(['person', 'topic', 'price']);

export const groupOfKind = (kind: string, layer?: string): HitGroup => (layer === 'source' ? 'documents' : (GROUP_OF_KIND[kind] ?? 'other'));

/** One thing or record that search can find. Built from the graph (graph-tools ToolNode), search hits and lab series. */
export type SearchItem = {
  /** Graph node id ('t:…', 'r:<table>:<id>', 's:…'), or 'r:<ref>' for a hit that came with its own route. */
  id: string;
  kind: string;
  name: string;
  layer: 'thing' | 'record' | 'source' | 'approved';
  date: string | null;
  ended: string | null;
  sensitive: boolean;
  suggested: boolean;
  /** Where a tap goes when it is not the thing page (a document at the matching passage). */
  route?: string;
  /** The matching words of a document. */
  snippet?: string;
  /** A lab's latest value ("7.1 %") and its day. */
  value?: string;
  valueDate?: string | null;
  /** The knowledge base already ranked it (a passage or record hit): its place in that list. */
  kbRank?: number;
};

export type ActionId = 'price' | 'refill' | 'remind' | 'labPrice' | 'visitPrep';
export type HitAction = { id: ActionId; route: string };
export type RecordHit = SearchItem & { group: HitGroup; score: number; actions: HitAction[] };
export type GroupedHits = { group: HitGroup; hits: RecordHit[] }[];

// ---------------------------------------------------------------- the words of a search

/** Words that ask for a whole group ("my medicines", "mis medicinas", "doktè mwen"). */
const GROUP_WORDS: Record<string, HitGroup> = {};
for (const [g, ws] of Object.entries({
  medicines: 'medicine medicines meds med pills pill drugs medication medications prescriptions medicina medicinas medicamento medicamentos pastillas remedios medikaman grenn',
  conditions: 'conditions condition diagnoses diagnosis problems condiciones condicion diagnostico enfemite maladi',
  allergies: 'allergy allergies alergia alergias alèji alerji',
  care: 'doctor doctors doctora doctores medico medicos pharmacy pharmacies farmacia farmacias dokte doktè famasi clinic clinics clinica',
  labs: 'lab labs tests test bloodwork analisis laboratorio laboratorios examenes egzamen tès',
  vitals: 'vitals readings pressure presion tansyon',
  visits: 'visits visit appointments citas cita vizit randevou',
  documents: 'documents document files file papers documentos dokiman',
} as Record<HitGroup, string>))
  for (const w of ws.split(' ')) GROUP_WORDS[fold(w)] = g as HitGroup;

export type Expanded = {
  /** The typed words, folded, without filler ("my", "what is"). */
  words: string[];
  phrase: string;
  /** Per word: the word, its spelling fix and what it also goes by (brand ↔ generic, Spanish, Creole). */
  alts: string[][];
  /** Per word: its main name in the word list ("ozempic" → "semaglutide"), for brand ↔ generic matching. */
  canons: string[];
  /** Spelling fixes made ("ozempik" → "ozempic"). */
  fixed: Record<string, string>;
  /** Phrases the whole search also goes by ("high blood pressure" → "hypertension"). */
  phraseAlts: string[];
  /** A group the words ask for as a whole ("medicines"). */
  group: HitGroup | null;
};

/** Widen what was typed: spelling fixes (also to the person's own names), other names, brand ↔ generic. */
export function expandQuery(text: string, ownWords: Iterable<string> = []): Expanded {
  const words = searchWords(text);
  const own = [...ownWords];
  const fixed: Record<string, string> = {};
  const alts = words.map((w) => {
    const f = fixSpelling(w, own);
    if (f && f !== w) fixed[w] = f;
    const base = f ? [w, f] : [w];
    return [...new Set([...base, ...base.flatMap((x) => sameAs(x)).map(fold)])].filter(Boolean);
  });
  const phrase = words.join(' ');
  const fixedPhrase = words.map((w) => fixed[w] ?? w).join(' ');
  const phraseAlts = [...new Set([fixedPhrase, ...sameAs(phrase), ...sameAs(fixedPhrase)].map(fold))].filter((p) => !!p && p !== phrase);
  const canons = words.map((w) => canon(fixed[w] ?? w));
  const group = words.length === 1 ? (GROUP_WORDS[words[0]] ?? null) : words.length === 2 && /^(all|todos|todas|tout)$/.test(words[0]) ? (GROUP_WORDS[words[1]] ?? null) : null;
  return { words, phrase, alts, canons, fixed, phraseAlts, group };
}

/** The person's own name words (doctors, medicines) a misspelling may be fixed to ("okafr" → "okafor"). */
export function ownWordsOf(items: readonly Pick<SearchItem, 'name'>[]): string[] {
  return [...new Set(items.flatMap((i) => fold(i.name).split(' ')).filter((w) => w.length >= 4 && !/\d/.test(w)))];
}

// ---------------------------------------------------------------- scoring one name

const prefixOfSome = (w: string, parts: readonly string[]) => parts.some((p) => p.startsWith(w));
/** A word one or two letters off a word of the name ("ozempik" ~ "ozempic", "okafr" ~ "okafor"). */
const closeToSome = (w: string, parts: readonly string[]) => {
  if (w.length < 4) return false;
  const cap = w.length >= 7 ? 2 : 1;
  return parts.some((p) => p.length >= 4 && p[0] === w[0] && (editDistance(w, p, cap) <= cap || (p.length > w.length && editDistance(w, p.slice(0, w.length), cap) <= cap)));
};

/**
 * How well a name matches (0 = not at all). 100 the exact name; 90 it starts with what was typed; 75 every
 * word starts a word of the name; 72 the whole search by another name; 70 by another name (brand ↔ generic, Spanish, a spelling fix); 50 every
 * word is a letter or two off; 25–45 some of the words.
 */
export function scoreName(name: string, ex: Expanded): number {
  const n = fold(name);
  if (!n || !ex.words.length) return 0;
  const parts = n.split(' ');
  const short = ex.phrase.length < 2;
  if (short) return 0;
  if (n === ex.phrase) return 100;
  if (n.startsWith(ex.phrase) || (ex.phrase.length >= 2 && prefixOfSome(ex.phrase, parts))) return 90;
  if (ex.words.every((w) => prefixOfSome(w, parts))) return 75;
  // Another name of what was typed: the phrase or every word.
  if (ex.phraseAlts.some((p) => p.length >= 2 && (n === p || n.startsWith(p) || prefixOfSome(p, parts) || (p.length >= 4 && n.includes(p))))) return 72;
  if (ex.alts.every((as) => as.some((a) => a.length >= 2 && (prefixOfSome(a, parts) || (a.includes(' ') && n.includes(a)))))) return 70;
  // Brand ↔ generic through the main name: "Ozempic 0.5 mg pen" and "semaglutide" are the same medicine.
  const own = canon(genericName(name));
  if (ex.words.length === 1 && ex.canons[0] && ex.canons[0].length >= 4 && own === ex.canons[0]) return 70;
  if (ex.words.every((w) => prefixOfSome(w, parts) || closeToSome(w, parts))) return 50;
  if (ex.words.length > 1) {
    const hit = ex.alts.filter((as) => as.some((a) => a.length > 2 && prefixOfSome(a, parts))).length;
    if (hit) return 25 + Math.round((20 * hit) / ex.words.length);
  }
  return 0;
}

// ---------------------------------------------------------------- actions tied to a hit

const MED_KINDS = new Set(['medicine', 'prescription']);
const LAB_KINDS = new Set(['lab_test', 'lab_result']);

/**
 * What a hit lets you do next, with the app's own screens: a medicine → Check price, Refill, Remind me;
 * a lab → its price; a doctor → Get ready for a visit. Reminders open without the medicine's name, so no
 * health word lands in a notification unless the person types it.
 */
export function actionsFor(item: Pick<SearchItem, 'kind' | 'name' | 'ended' | 'layer'>): HitAction[] {
  if (item.layer === 'source') return [];
  if (MED_KINDS.has(item.kind)) {
    // The name before any strength or directions ("OZEMPIC · 0.25 mg · Administer…" → "OZEMPIC").
    const name = item.name.split(/\s[·|]\s/)[0].replace(/\s+/g, ' ').trim().slice(0, 60);
    const out: HitAction[] = [{ id: 'price', route: `/tools/cheaper?q=${encodeURIComponent(name)}` }];
    if (!item.ended) out.push({ id: 'refill', route: '/tools/refills' }, { id: 'remind', route: '/tools/reminders' });
    return out;
  }
  if (LAB_KINDS.has(item.kind)) {
    const t = matchLabTest(item.name);
    return [{ id: 'labPrice', route: t ? `/tools/lab-tests?test=${encodeURIComponent(t.id)}` : '/tools/lab-tests' }];
  }
  if (item.kind === 'doctor') return [{ id: 'visitPrep', route: '/tools/visit-prep' }];
  return [];
}

// ---------------------------------------------------------------- ranking and grouping the record

/** Drop the 'r:' / 's:' of a node id, so a graph node and a search hit for the same record meet. */
export const refOfId = (id: string) => id.replace(/^[rs]:/, '');

/**
 * The record's hits for a search, best first, at most `max`. Items the knowledge base already found (passages
 * of documents, records of things named) keep a floor score, so a document that says the words is found even
 * when its title doesn't. Things beat their own records with the same name; suggestions and ended things rank lower.
 */
export function rankRecord(items: readonly SearchItem[], text: string, o: { max?: number; ownWords?: Iterable<string> } = {}): RecordHit[] {
  const ex = expandQuery(text, o.ownWords ?? ownWordsOf(items));
  if (!ex.words.length || ex.phrase.length < 2) return [];
  const best = new Map<string, RecordHit>();
  for (const it of items) {
    if (SKIP_KINDS.has(it.kind) || !it.name.trim()) continue;
    const group = groupOfKind(it.kind, it.layer);
    let score = scoreName(it.name, ex);
    if (!score && it.snippet && ex.words.every((w) => fold(it.snippet ?? '').includes(w))) score = 45;
    if (!score && ex.group === group) score = 60;
    if (it.kbRank != null) score = Math.max(score, 46 - Math.min(it.kbRank, 20));
    if (!score) continue;
    score += (it.layer === 'thing' ? 3 : 0) - (it.suggested ? 8 : 0) - (it.ended ? 2 : 0) - (group === 'notes' ? 3 : 0);
    const key = refOfId(it.id);
    const prev = best.get(key);
    const hit: RecordHit = { ...it, group, score, actions: actionsFor(it) };
    if (!prev) best.set(key, hit);
    else best.set(key, { ...(prev.score >= hit.score ? prev : hit), route: prev.route ?? hit.route, snippet: prev.snippet ?? hit.snippet, value: prev.value ?? hit.value, valueDate: prev.valueDate ?? hit.valueDate, score: Math.max(prev.score, hit.score) });
  }
  // One row per name in a group (the thing, not each of its records); documents keep each file.
  const rows = [...best.values()].sort((a, b) => b.score - a.score || (b.date ?? '').localeCompare(a.date ?? '') || a.name.length - b.name.length);
  const seenName = new Set<string>();
  const out: RecordHit[] = [];
  for (const h of rows) {
    if (h.group !== 'documents') {
      const k = `${h.group}|${fold(h.name)}`;
      if (seenName.has(k)) continue;
      seenName.add(k);
    }
    out.push(h);
    if (out.length >= (o.max ?? 40)) break;
  }
  return out;
}

/** Hits in groups, in GROUP_ORDER; each group keeps the hits' order. Empty groups are left out. */
export function groupHits(hits: readonly RecordHit[]): GroupedHits {
  return GROUP_ORDER.map((group) => ({ group, hits: hits.filter((h) => h.group === group) })).filter((g) => g.hits.length > 0);
}

/** Groups by their best hit's score (an exact lab before a fuzzy medicine), ties in GROUP_ORDER. */
export function groupHitsByBest(hits: readonly RecordHit[]): GroupedHits {
  const gs = groupHits(hits);
  const top = (g: GroupedHits[number]) => Math.max(...g.hits.map((h) => h.score));
  return gs.sort((a, b) => top(b) - top(a) || GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
}

/** Put the on-phone model's order (rerankSearch) on the hits: its ids first in its order, the rest after. */
export function applyRerank(hits: readonly RecordHit[], order: readonly string[] | null): RecordHit[] {
  if (!order?.length) return [...hits];
  const at = new Map(order.map((id, i) => [id, i]));
  return [...hits].sort((a, b) => (at.get(a.id) ?? 1e6) - (at.get(b.id) ?? 1e6));
}

// ---------------------------------------------------------------- lab values

export type LabLatest = { key: string; name: string; text: string; unit: string | null; date: string | null; sensitive: boolean; reportId: string | null };

/** Put each lab's latest value on the lab things and records of the same test; labs not in the graph become items. */
export function withLabValues(items: readonly SearchItem[], labs: readonly LabLatest[]): SearchItem[] {
  const idOf = (name: string) => matchLabName(name) ?? fold(name);
  const byTest = new Map<string, LabLatest>();
  for (const l of labs) {
    byTest.set(idOf(l.name || l.key), l);
    byTest.set(fold(l.key), l);
  }
  const used = new Set<LabLatest>();
  const out = items.map((it) => {
    if (!LAB_KINDS.has(it.kind)) return it;
    const l = byTest.get(idOf(it.name)) ?? byTest.get(fold(it.name));
    if (!l) return it;
    used.add(l);
    return { ...it, value: [l.text, l.unit].filter(Boolean).join(' '), valueDate: l.date, sensitive: it.sensitive || l.sensitive };
  });
  for (const l of labs) {
    if (used.has(l) || !(l.name || l.key)) continue;
    out.push({
      id: `lab:${l.key}`,
      kind: 'lab_result',
      name: l.name || l.key,
      layer: 'record',
      date: l.date,
      ended: null,
      sensitive: l.sensitive,
      suggested: false,
      value: [l.text, l.unit].filter(Boolean).join(' '),
      valueDate: l.date,
      route: l.reportId ? `/tools/lab-report?id=${encodeURIComponent(l.reportId)}` : '/tools/lab-results',
    });
  }
  return out;
}

// ---------------------------------------------------------------- tools

export type ToolDoc = { id: string; name: string; text: string };

/** The app's tools for the words, best first: the name before the description, typos forgiven in names. */
export function rankTools(tools: readonly ToolDoc[], text: string, max = 8): string[] {
  const words = fold(text).split(' ').filter(Boolean);
  const kept = searchWords(text);
  if (!words.length || fold(text).length < 2) return [];
  const phrase = kept.join(' ');
  const scored: [ToolDoc, number][] = [];
  for (const t of tools) {
    const n = fold(t.name);
    const parts = n.split(' ');
    const body = fold(`${t.name} ${t.text}`);
    let s = 0;
    if (n === phrase) s = 100;
    else if (n.startsWith(phrase) || prefixOfSome(phrase, parts)) s = 90;
    else if (kept.every((w) => prefixOfSome(w, parts))) s = 80;
    else if (kept.every((w) => body.includes(w))) s = 55;
    else if (kept.every((w) => prefixOfSome(w, parts) || closeToSome(w, parts))) s = 45;
    else if (kept.every((w) => sameAs(w).some((a) => body.includes(fold(a))) || body.includes(w))) s = 35;
    if (s) scored.push([t, s]);
  }
  return scored
    .sort((a, b) => b[1] - a[1] || a[0].name.length - b[0].name.length)
    .slice(0, max)
    .map(([t]) => t.id);
}

// ---------------------------------------------------------------- recent searches and suggestions

export const RECENT_MAX = 8;
/** Recent searches are a screen setting (graph-coverage: setting), one list per person. Never health data. */
export const recentKey = (person: string) => `hsl-search-recent-${person}`;

const PRIVATE_EXTRA = /\b(prenatal|prenatales|antenatal|gestational|gestacional|postpartum|posparto|embarazo|ansent|genetic|genetics|genetico|genetica|jenetik|brca|dna|adn|carrier screen)\b/;
/** True when the words of a search are private (HIV, STI, pregnancy, genetic, drug screen). */
export const isPrivateQuery = (q: string): boolean => isSensitiveName(q) || PRIVATE_EXTRA.test(fold(q));

/**
 * The recent list after a search. A private search, or one that found a private record (`sensitive`), is never
 * kept, and taking it out of the list if it was there.
 */
export function addRecentSearch(list: readonly string[], q: string, o: { sensitive?: boolean } = {}): string[] {
  const t = q.trim().replace(/\s+/g, ' ').slice(0, 60);
  const k = fold(t);
  const rest = list.filter((x) => fold(x) !== k);
  if (k.length < 2 || o.sensitive || isPrivateQuery(t)) return rest.slice(0, RECENT_MAX);
  return [t, ...rest].slice(0, RECENT_MAX);
}

/** The saved list as shown: anything private dropped, at most RECENT_MAX. */
export const cleanRecents = (list: unknown): string[] =>
  Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && x.trim().length >= 2 && !isPrivateQuery(x)).slice(0, RECENT_MAX) : [];

/** A few things to try: one of the person's own medicines, conditions, labs and doctors (never private ones). */
export function suggestionsFrom(items: readonly SearchItem[], max = 4): string[] {
  const out: string[] = [];
  for (const g of ['medicines', 'labs', 'conditions', 'care'] as HitGroup[]) {
    const it = items.find((i) => i.layer === 'thing' && !i.sensitive && !i.suggested && !i.ended && groupOfKind(i.kind, i.layer) === g && i.name.length <= 30 && !isPrivateQuery(i.name));
    if (it && !out.includes(it.name)) out.push(it.name);
    if (out.length >= max) break;
  }
  return out;
}
