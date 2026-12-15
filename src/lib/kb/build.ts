/**
 * Building one person's knowledge base from their records and documents (graph-core.md §0e). Pure:
 * takes a Snapshot (rows by table) and returns every row the kb_* tables will hold, so the same code
 * runs on the phone and in the Mac tests.
 *
 *  1. Sources and passages. Every document's text is cut into passages (chunk.ts) that keep their page
 *     and character offsets; every record is a source with one passage (its one-line description), so a
 *     lab result, a visit note and a page of a PDF are found and cited the same way.
 *  2. Things. Records are grouped into one thing per real thing: medicines by ingredient (Glucophage and
 *     metformin are one), lab tests by LOINC (HbA1c and A1c are one), doctors by NPI or name ("Dr. Anita
 *     Patel" and "Anita Patel MD" are one), conditions by their main words. Names in documents that no
 *     record has yet (a medicine named in a visit note) become "mentioned" things.
 *  3. Mentions. Every passage is scanned for every name of every thing, misspellings included
 *     ("metforman"), and the exact words found are kept.
 *  4. Links with proof. Record links (prescribed by, filled at, for, tested at…) become thing → thing
 *     links, each with the passages that prove it and the days it was true; things named together in
 *     the same passage of a document get a "mentioned with" link whose weight is how often.
 *
 * At scale (thousands of documents, a 1,000-page export): reading every passage for names is most of the
 * work, so a build can be given the last build's `cache` and reads again only passages that changed
 * (while the names looked for are the same; a new medicine's name means every passage is read again).
 * `buildKbAsync` gives the JS thread back between batches, so the phone's screen keeps moving. Every
 * step is linear in the number of rows (maps, never a search of a list per row).
 */
import { buildEdges, nameWords, type Edge } from '@/lib/graph/links';
import { codeOf, linkUntil, loincOf } from '@/lib/graph/integrity';
import { buildPoints, iso, type Point, type Row, type Snapshot } from '@/lib/graph/points';
import { testById, LAB_TESTS } from '@/data/lab-catalog';
import { TOPICS } from '@/data/approved-links';
import { chunk } from './chunk';
import { BRANDS, canon, fixSpelling, genericName, norm, sameAs, toks } from './vocab';

export type KbSource = { id: string; ref: string; kind: string; title: string; on_date: string | null; /** The day this row stopped being true (a stopped medicine, a former doctor); '' if ended on an unknown day. */ ended: string | null; sensitive: number; status: string; text: string; text_hash: string };
export type KbPassage = {
  id: string;
  source_id: string;
  n: number;
  page: number | null;
  start: number;
  end: number;
  /** Its own day (an entry in a long export), else its source's. */
  on_date: string | null;
  text: string;
  heading: string | null;
  sensitive: number;
  /** Changes when anything saved for this passage would (its row, its search text): saving skips it when unchanged. */
  h: string;
};
export type ThingKind = 'medicine' | 'supplement' | 'lab_test' | 'condition' | 'symptom' | 'allergy' | 'doctor' | 'pharmacy' | 'lab' | 'clinic' | 'vaccine' | 'procedure' | 'insurance' | 'vital' | 'person' | 'topic';
export type KbThing = {
  id: string;
  kind: ThingKind;
  name: string;
  code_system: string | null;
  code: string | null;
  state: 'current' | 'past' | 'mentioned';
  sensitive: number;
  suggested: number;
  first_on: string | null;
  last_on: string | null;
  names: Set<string>;
};
export type KbLink = { id: string; a: string; rel: string; b: string; confidence: number; made_by: string; suggested: number; valid_from: string | null; valid_until: string | null; weight: number; proof: Map<string, string>; /** The newest day a record showed this link. */ last_seen?: string | null };
export type Kb = {
  person: string;
  sources: KbSource[];
  passages: KbPassage[];
  things: KbThing[];
  /** own: the row is this thing; about: an event row about it (a price, a visit, a refill, a bill). */
  records: { ref: string; thing_id: string; on_date: string | null; role: 'own' | 'about' }[];
  /** n: the order the thing was found in the passage; -1 for a record's own thing added after. */
  mentions: { thing_id: string; passage_id: string; quote: string; n: number }[];
  links: KbLink[];
  /** For the next build: the names found in each passage (reused while the names looked for are the same). */
  cache: KbCache;
  /** Passages whose names came from the cache instead of being read again. */
  reused: number;
};

export const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36) + ':' + s.length.toString(36);
};

/** Tables whose rows are things themselves (the rest are events that mention things). */
const THING_TABLES = new Set(['medications', 'lab_results', 'care_contacts', 'conditions', 'allergies', 'vaccines', 'procedures', 'coverages', 'vitals', 'people']);
const CONTACT_KIND: Record<string, ThingKind> = { doctor: 'doctor', pharmacy: 'pharmacy', lab: 'lab' };
const CONDITION_NOISE = new Set(['mellitus', 'disease', 'essential', 'primary', 'chronic', 'unspecified', 'without', 'complications', 'with', 'of', 'the', 'history', 'dx', 'mild', 'moderate', 'controlled', 'uncontrolled']);
const NAME_NOISE = new Set(['dr', 'doctor', 'md', 'do', 'np', 'pa', 'pac', 'aprn', 'fnp', 'dnp', 'rn', 'od', 'mph', 'facp', 'faafp', 'the', 'of', 'and', 'inc', 'llc']);

const condKey = (label: string) => {
  const c = canon(label);
  if (c !== norm(label)) return c;
  return toks(label)
    .filter((w) => !CONDITION_NOISE.has(w))
    .map((w) => (w === 'ii' ? '2' : w === 'i' ? '1' : w))
    .sort()
    .join(' ');
};
const personName = (s: string) =>
  toks(s)
    .filter((w) => !NAME_NOISE.has(w) && w.length > 1)
    .sort()
    .join(' ');

/** Which thing a record is, as a stable key, a kind, a display name and the names it goes by. */
export function thingOf(p: Point): { key: string; kind: ThingKind; name: string; code: { system: string; code: string } | null; names: string[] } | null {
  const r = p.row;
  if (!r || !p.person) return null;
  const code = codeOf(p);
  switch (p.table) {
    case 'medications': {
      const raw = String(r.display || r.raw_text || '');
      // Supplies and glucose tablets are named by what they are, not by one word ("Glucose test strips"
      // and "Glucose tablets" are two things).
      const supply = /\b(strips?|lancets?|needles?|syringes?|meter|sensors?|monitor|tablets?)\b/i.test(raw) && /\b(glucose|test|pen|insulin|blood)\b/i.test(raw) && !BRANDS[toks(raw)[0]];
      const g = supply ? toks(raw.replace(/\s+\d.*$/, '')).slice(0, 4).join(' ') : genericName(raw);
      if (!g) return null;
      const brand = toks(raw).find((w) => BRANDS[w]);
      return {
        key: `med:${g}`,
        kind: p.kind === 'supplement' ? 'supplement' : 'medicine',
        name: cap(g),
        code: r.rxcui ? { system: 'rxnorm', code: String(r.rxcui) } : { system: 'name', code: `med:${g}` },
        names: [g, raw.replace(/\s+\d.*$/, ''), ...(brand ? [brand] : []), ...brandsOf(g)],
      };
    }
    case 'lab_results': {
      const t = (r.catalog_id && testById(String(r.catalog_id))) || LAB_TESTS.find((x) => x.engine === r.test_key) || testById(String(r.test_key ?? ''));
      const loinc = loincOf(r);
      const name = t?.name ?? String(r.name || r.test_key || '');
      const key = `lab:${t?.id ?? loinc ?? (canon(String(r.name ?? '')) || r.test_key)}`;
      return { key, kind: 'lab_test', name, code: loinc ? { system: 'loinc', code: loinc } : null, names: [name, String(r.name ?? ''), ...(t?.aliases ?? [])] };
    }
    case 'care_contacts': {
      const kind = CONTACT_KIND[r.kind] ?? 'clinic';
      const pn = personName(String(r.name ?? ''));
      if (!pn) return null;
      const npi = r.npi && /^\d{10}$/.test(String(r.npi)) ? String(r.npi) : null;
      const ws = toks(String(r.name)).filter((w) => !NAME_NOISE.has(w));
      const last = ws[ws.length - 1];
      return {
        key: `${kind}:${pn}`,
        kind,
        name: String(r.name),
        code: npi ? { system: 'npi', code: npi } : null,
        names: [
          String(r.name),
          ws.join(' '),
          ...(kind === 'doctor' && last ? [`dr ${last}`, `doctor ${last}`, `dra ${last}`] : []),
          // An emergency room is "the ER" in a question.
          ...(/\b(emergency|er)\b/i.test(`${r.name} ${r.specialty ?? ''} ${r.kind ?? ''} ${r.notes ?? ''}`) ? ['er', 'emergency room', 'emergencias', 'sala de emergencias'] : []),
        ],
      };
    }
    case 'conditions': {
      const label = String(r.label ?? '');
      if (!label) return null;
      const kind: ThingKind = r.category === 'symptom' ? 'symptom' : 'condition';
      const k = condKey(label);
      return { key: `${kind}:${k}`, kind, name: label, code, names: [label, ...sameAs(label), ...(canon(label) !== norm(label) ? [canon(label)] : [])] };
    }
    case 'allergies': {
      const g = genericName(String(r.substance ?? ''));
      return g ? { key: `allergy:${g}`, kind: 'allergy', name: `Allergy: ${r.substance}`, code, names: [String(r.substance), g] } : null;
    }
    case 'vaccines': {
      const n = canon(String(r.name ?? '').replace(/\b(vaccine|shot|dose|booster)\b/gi, ''));
      return n ? { key: `vx:${n}`, kind: 'vaccine', name: String(r.name), code: null, names: [String(r.name), n] } : null;
    }
    case 'procedures':
      return r.name ? { key: `proc:${canon(r.name)}`, kind: 'procedure', name: String(r.name), code: null, names: [String(r.name)] } : null;
    case 'coverages': {
      const n = String(r.plan_name || r.payer || r.kind || '');
      return n ? { key: `cov:${norm(n)}`, kind: 'insurance', name: n, code: null, names: [n, String(r.payer ?? '')].filter(Boolean) } : null;
    }
    case 'vitals': {
      const n = String(r.name ?? r.kind ?? '');
      return n ? { key: `vital:${canon(n)}`, kind: 'vital', name: n, code: null, names: [n] } : null;
    }
    case 'people':
      return { key: `person:${r.id}`, kind: 'person', name: String(r.name ?? 'Me'), code: null, names: [] };
  }
  return null;
}
const cap = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const BRANDS_OF = new Map<string, string[]>();
for (const [b, g] of Object.entries(BRANDS)) BRANDS_OF.set(g, [...(BRANDS_OF.get(g) ?? []), b]);
const brandsOf = (g: string) => BRANDS_OF.get(g) ?? [];

/** Thing → thing relation for two things an event record joins (a prescription joins a medicine and a doctor). */
const REL_BY_KINDS: Record<string, string> = {
  'medicine|doctor': 'prescribed by',
  'supplement|doctor': 'prescribed by',
  'medicine|pharmacy': 'filled at',
  'medicine|condition': 'for',
  'lab_test|lab': 'tested at',
  'lab_test|doctor': 'ordered by',
  'lab_test|condition': 'checks',
  'doctor|insurance': 'billed to',
  'clinic|insurance': 'billed to',
  'procedure|doctor': 'done by',
  'vaccine|pharmacy': 'given at',
  'vaccine|clinic': 'given at',
};
const relFor = (a: ThingKind, b: ThingKind): [string, boolean] | null => {
  if (REL_BY_KINDS[`${a}|${b}`]) return [REL_BY_KINDS[`${a}|${b}`], false];
  if (REL_BY_KINDS[`${b}|${a}`]) return [REL_BY_KINDS[`${b}|${a}`], true];
  return null;
};

/** Mention-only things: names in documents that no record has yet. */
const TEXT_THINGS: { key: string; kind: ThingKind; name: string; names: string[] }[] = [
  ...[...new Set(Object.values(BRANDS))].map((g) => ({ key: `med:${g}`, kind: 'medicine' as const, name: cap(g), names: [g, ...brandsOf(g)] })),
  ...LAB_TESTS.map((t) => ({ key: `lab:${t.id}`, kind: 'lab_test' as const, name: t.name, names: [t.name.replace(/\s*\(.*?\)/g, ''), ...t.aliases] })),
  ...TOPICS.map((t) => ({ key: `topic:${t.id}`, kind: 'topic' as const, name: t.name, names: t.words })),
];

/** Names too short or too common to find by themselves in free text. */
const WEAK_NAME = (n: string) => n.length < 3 || /^(iron|sugar|plan|lab|test|tests|heart|calcium|bp|er|hr|ca|k|na|cl|co2|bun|ast|alt|tg|hdl|ldl|crp|esr|pt|inr|t3|t4|wbc|rbc|mcv|mch|rdw|mpv)$/.test(n);
const SHORT_OK = /^(a1c|hba1c|ldl|hdl|tsh|psa|wbc|rbc|egfr|bun|alt|ast|inr|bmi|crp|hiv|hcv|hpv)$/;

/** What a build reuses from the last one: the names found in each passage, while the names to look for
 *  (the name index and the person's own words for spelling) are the same. */
export type KbCache = {
  nameSig: string;
  /** passage id → its key (`KbPassage.h`) and the things found in it, in the order found, with the words. */
  found: Map<string, { h: string; found: [string, string][] }>;
  /** Document source id → its text and passages (kept in memory between builds; not saved). */
  docs?: Map<string, DocCut>;
};
type DocCut = { text: string; key: string; textHash: string; passages: KbPassage[] };
export type KbBuildOpts = { chunkTarget?: number; cache?: KbCache | null; /** Filled with ms per step, for measuring. */ timing?: Record<string, number> };
/** How far a build is: sources (records and documents) read so far, of all. */
export type KbBuildStep = { done: number; total: number };

/** Build one person's knowledge base (pure). The same as running `buildSteps` to the end. */
export function buildKb(snap: Snapshot, person: string, opts: KbBuildOpts = {}): Kb {
  const it = buildSteps(snap, person, opts);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/**
 * The same build, giving the JS thread back between batches of sources (`tick`, e.g. a 0 ms timer, is
 * awaited when `sliceMs` has passed since the last one), so a screen keeps moving while thousands of
 * documents are read. `onProgress` gets sources done of all.
 */
export async function buildKbAsync(snap: Snapshot, person: string, opts: KbBuildOpts & { tick?: () => Promise<void>; sliceMs?: number; onProgress?: (s: KbBuildStep) => void } = {}): Promise<Kb> {
  const tick = opts.tick ?? (() => new Promise<void>((r) => setTimeout(r, 0)));
  const slice = opts.sliceMs ?? 12;
  let last = Date.now();
  const it = buildSteps(snap, person, opts);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
    opts.onProgress?.(r.value);
    if (Date.now() - last >= slice) {
      await tick();
      last = Date.now();
    }
  }
}

/** A passage's key: changes when anything written for it (its row, its search text) would change. */
const passageKey = (sid: string, textHash: string, title: string, c: { n: number; page: number | null; start: number; end: number; heading: string | null }, on: string | null, sensitive: number) =>
  hash(`${sid}|${textHash}|${c.n}|${c.page}|${c.start}|${c.end}|${on}|${sensitive}|${c.heading ?? ''}|${title}`);

export function* buildSteps(snap: Snapshot, person: string, opts: KbBuildOpts = {}): Generator<KbBuildStep, Kb> {
  const tm = opts.timing;
  let t0 = Date.now();
  const mine: Snapshot = {};
  for (const [t, rows] of Object.entries(snap)) mine[t] = (rows ?? []).filter((r) => (t === 'people' ? r.id === person : r.person_id === person || r.person_id == null) && !r.deleted_at && r.status !== 'rejected' && !r.merged_into);
  const lap = (k: string) => {
    if (tm) tm[k] = (tm[k] ?? 0) + Date.now() - t0;
    t0 = Date.now();
  };
  const points = buildPoints(mine).filter((p) => p.person === person && !p.ref.startsWith('series:'));
  const byRef = new Map(points.map((p) => [p.ref, p]));
  const total = (mine.documents?.length ?? 0) + points.filter((p) => p.table !== 'documents').length;
  lap('points');
  yield { done: 0, total };
  // graph/links.ts reads every row at once: the longest the thread is held during a build.
  const edges = buildEdges(mine, points);
  lap('edges');
  yield { done: 0, total };

  const sources: KbSource[] = [];
  const passages: KbPassage[] = [];
  const sourceOf = new Map<string, string>(); // record/document ref → source id
  const recordPassage = new Map<string, string>(); // record ref → its passage id

  // 1. Documents.
  const docs = new Map<string, DocCut>();
  let read = 0;
  for (const d of mine.documents ?? []) {
    const text = String(d.extracted_text ?? '');
    const p = byRef.get(`documents:${d.id}`);
    const sid = `s:documents:${d.id}`;
    const sensitive = p?.sensitive ? 1 : 0;
    // A receipt, letter or visit note prints its own day at the top; that day, not the day it was saved.
    const saved = iso(d.received_at ?? d.created_at);
    const head = dayIn(text.slice(0, 400));
    const on = head && head.length === 10 && (!saved || head <= saved) ? head : saved;
    const title = p?.label.split(',')[0] ?? String(d.title ?? 'Document');
    // The same text as last build (compared whole, so never wrong): its passages as they were.
    const key = `${title}|${on}|${sensitive}|${opts.chunkTarget ?? ''}`;
    const was = opts.cache?.docs?.get(sid);
    let cut: DocCut;
    if (was && was.key === key && was.text === text) cut = was;
    else {
      const th = hash(text);
      const cs = chunk(text, { target: opts.chunkTarget });
      const ps: KbPassage[] = [];
      // A long export (years of VA entries) dates each passage by the first day written in it.
      for (const c of cs) {
        const pOn = (cs.length >= 4 ? dayIn(c.text) : null) ?? on;
        const sens = sensitive || (SENSITIVE_TEXT.test(c.text) ? 1 : 0);
        ps.push({ id: `${sid}#${c.n}`, source_id: sid, n: c.n, page: c.page, start: c.start, end: c.end, on_date: pOn, text: c.text, heading: c.heading, sensitive: sens, h: passageKey(sid, th, title, c, pOn, sens) });
      }
      cut = { text, key, textHash: th, passages: ps };
    }
    docs.set(sid, cut);
    sources.push({ id: sid, ref: `documents:${d.id}`, kind: String(d.subkind ?? d.kind ?? 'document'), title, on_date: on, ended: null, sensitive, status: 'confirmed', text, text_hash: cut.textHash });
    sourceOf.set(`documents:${d.id}`, sid);
    for (const ps of cut.passages) passages.push(ps);
    if (++read % 50 === 0) yield { done: read, total };
  }
  // 2. Records: one source, one passage each.
  for (const p of points) {
    if (p.table === 'documents') continue;
    const sid = `s:${p.ref}`;
    const text = p.text;
    const th = hash(text);
    sources.push({ id: sid, ref: p.ref, kind: p.kind, title: p.label, on_date: p.date, ended: endedOf(p), sensitive: p.sensitive ? 1 : 0, status: p.suggested ? 'suggested' : 'confirmed', text, text_hash: th });
    sourceOf.set(p.ref, sid);
    const c = { n: 0, page: null, start: 0, end: text.length, heading: null };
    passages.push({ id: `${sid}#0`, source_id: sid, n: 0, page: null, start: 0, end: text.length, on_date: p.date, text, heading: null, sensitive: p.sensitive ? 1 : 0, h: passageKey(sid, th, p.label, c, p.date, p.sensitive ? 1 : 0) });
    recordPassage.set(p.ref, `${sid}#0`);
  }

  lap('passages');
  // 3. Things from records.
  const things = new Map<string, KbThing>();
  const records: Kb['records'] = [];
  const thingOfRef = new Map<string, string>();
  const tid = (key: string) => `t:${person}:${key}`;
  for (const p of points) {
    if (!THING_TABLES.has(p.table)) continue;
    const t = thingOf(p);
    if (!t) continue;
    const id = tid(t.key);
    let th = things.get(id);
    if (!th) {
      th = { id, kind: t.kind, name: t.name, code_system: t.code?.system ?? null, code: t.code?.code ?? null, state: 'past', sensitive: 0, suggested: 1, first_on: null, last_on: null, names: new Set() };
      things.set(id, th);
    }
    if ((!th.code || th.code_system === 'name') && t.code && t.code.system !== 'name') {
      th.code_system = t.code.system;
      th.code = t.code.code;
    }
    for (const n of t.names) if (norm(n)) th.names.add(norm(n));
    if (p.sensitive) th.sensitive = 1;
    if (!p.suggested) th.suggested = 0;
    if (endedOf(p) == null) th.state = 'current';
    if (p.table === 'lab_results' || p.table === 'vitals' || p.table === 'vaccines' || p.table === 'procedures') th.state = 'current';
    if (p.date) {
      if (!th.first_on || p.date < th.first_on) th.first_on = p.date;
      if (!th.last_on || p.date > th.last_on) th.last_on = p.date;
    }
    records.push({ ref: p.ref, thing_id: id, on_date: p.date, role: 'own' });
    thingOfRef.set(p.ref, id);
  }
  // 3b. Mention-only things, created only when a document names them.
  const textThing = new Map<string, (typeof TEXT_THINGS)[number]>();
  for (const t of TEXT_THINGS) if (!things.has(tid(t.key))) textThing.set(tid(t.key), t);

  // 4. Mentions: every name of every thing in every passage (whole words; misspellings fixed).
  const nameIndex = new Map<string, Set<string>>(); // normalized name → thing ids
  const addName = (n: string, id: string) => {
    const k = norm(n);
    if (!k || (WEAK_NAME(k) && !SHORT_OK.test(k))) return;
    const s = nameIndex.get(k);
    if (s) s.add(id);
    else nameIndex.set(k, new Set([id]));
  };
  for (const th of things.values()) for (const n of th.names) addName(n, th.id);
  for (const [id, t] of textThing) for (const n of t.names) addName(n, id);
  let maxN = 1;
  // The most words a name starting with each word has, so most words are looked up once.
  const firstMax = new Map<string, number>();
  for (const k of nameIndex.keys()) {
    const ws = k.split(' ');
    if (ws.length > maxN) maxN = ws.length;
    if (ws.length > (firstMax.get(ws[0]) ?? 0)) firstMax.set(ws[0], ws.length);
  }
  maxN = Math.min(5, maxN);
  const ownWords = [...new Set([...things.values()].flatMap((t) => [...t.names].flatMap((n) => n.split(' '))).filter((w) => w.length >= 5))];
  // What the mentions depend on besides the passage: when this is the same, last build's are reused.
  const nameSig = hash(`${[...nameIndex].map(([k, ids]) => `${k}=${[...ids].join(',')}`).join('|')}#${ownWords.join(',')}`);
  const reuse = opts.cache && opts.cache.nameSig === nameSig ? opts.cache.found : null;
  const spell = new Map<string, string | null>();
  const fix = (w: string) => {
    let f = spell.get(w);
    if (f === undefined) spell.set(w, (f = fixSpelling(w, ownWords)));
    return f;
  };
  const scan = (text: string): [string, string][] => {
    const words = tokSpans(text);
    const found = new Map<string, string>();
    for (let i = 0; i < words.length; i++) {
      const top = Math.min(maxN, firstMax.get(words[i].w) ?? 1, words.length - i);
      for (let n = top; n >= 1; n--) {
        let key = words[i].w;
        for (let j = 1; j < n; j++) key += ' ' + words[i + j].w;
        let ids = nameIndex.get(key);
        if (!ids && n === 1 && key.length >= 5) {
          const f = fix(key);
          if (f) ids = nameIndex.get((key = f));
        }
        if (ids) {
          const quote = text.slice(words[i].s, words[i + n - 1].e);
          for (const id of ids) if (!found.has(id)) found.set(id, quote);
          i += n - 1;
          break;
        }
      }
    }
    return [...found];
  };
  lap('things');
  const mentions: Kb['mentions'] = [];
  const passageThings = new Map<string, string[]>();
  const foundBy = new Map<string, { h: string; found: [string, string][] }>();
  let reused = 0;
  let lastSource = '';
  for (let k = 0; k < passages.length; k++) {
    const ps = passages[k];
    const was = reuse?.get(ps.id);
    let found: [string, string][];
    if (was && was.h === ps.h) {
      found = was.found;
      reused++;
    } else found = scan(ps.text);
    foundBy.set(ps.id, { h: ps.h, found });
    const ids: string[] = [];
    for (const [id, quote] of found) {
      if (textThing.has(id) && !things.has(id)) {
        const t = textThing.get(id)!;
        things.set(id, { id, kind: t.kind, name: t.name, code_system: null, code: null, state: 'mentioned', sensitive: 0, suggested: 1, first_on: null, last_on: null, names: new Set(t.names.map(norm)) });
      }
      mentions.push({ thing_id: id, passage_id: ps.id, quote, n: ids.length });
      ids.push(id);
    }
    // A record's own passage always mentions its own thing.
    const own = thingOfRef.get(ps.source_id.slice(2));
    if (own && !ids.includes(own)) {
      mentions.push({ thing_id: own, passage_id: ps.id, quote: ps.text.slice(0, 80), n: -1 });
      ids.push(own);
    }
    passageThings.set(ps.id, ids);
    if (ps.source_id !== lastSource) {
      lastSource = ps.source_id;
      read++;
    }
    if (k % 128 === 127) yield { done: Math.min(read, total), total };
  }

  lap('mentions');
  // 5. Links between things, each with proof.
  const links = new Map<string, KbLink>();
  const sourceDate = new Map(sources.map((s) => [s.id, s.on_date]));
  const addLink = (a: string, rel: string, b: string, made_by: string, proofPid: string | undefined, quote: string, o: { from?: string | null; until?: string | null; confidence?: number; suggested?: boolean } = {}) => {
    if (a === b) return;
    const id = `l:${a}|${rel}|${b}`;
    let l = links.get(id);
    if (!l) {
      l = { id, a, rel, b, confidence: o.confidence ?? 1, made_by, suggested: o.suggested ? 1 : 0, valid_from: o.from ?? null, valid_until: o.until ?? null, weight: 0, proof: new Map() };
      links.set(id, l);
    } else {
      if (o.from && (!l.valid_from || o.from < l.valid_from)) l.valid_from = o.from;
      // A link is still true if any of its records says so.
      if (l.valid_until && !o.until) l.valid_until = null;
      else if (l.valid_until && o.until && o.until > l.valid_until) l.valid_until = o.until;
      if (!o.suggested) l.suggested = 0;
    }
    l.weight++;
    const seen = o.from ?? null;
    if (seen && (!l.last_seen || seen > l.last_seen)) l.last_seen = seen;
    if (proofPid && l.proof.size < 12) l.proof.set(proofPid, quote);
  };
  // Where a record came from: the passage of the document that holds its provenance quote.
  const provPassage = new Map<string, { pid: string; quote: string }>();
  const passagesBySource = new Map<string, KbPassage[]>();
  for (const ps of passages) {
    const xs = passagesBySource.get(ps.source_id);
    if (xs) xs.push(ps);
    else passagesBySource.set(ps.source_id, [ps]);
  }
  const sourceById = new Map(sources.map((s) => [s.id, s]));
  for (const pr of mine.provenance ?? []) {
    if (!pr.document_id || pr.decision === 'rejected' || !pr.quote) continue;
    const sid = sourceOf.get(`documents:${pr.document_id}`);
    const doc = sid ? sourceById.get(sid) : undefined;
    if (!doc) continue;
    const at = doc.text.indexOf(String(pr.quote));
    const ps = (passagesBySource.get(sid!) ?? []).find((x) => at >= 0 && at >= x.start && at < x.end) ?? (passagesBySource.get(sid!) ?? []).find((x) => x.text.includes(String(pr.quote)));
    if (ps) provPassage.set(`${pr.entity_table}:${pr.entity_id}`, { pid: ps.id, quote: String(pr.quote) });
  }
  const proofOf = (ref: string) => provPassage.get(ref) ?? (recordPassage.has(ref) ? { pid: recordPassage.get(ref)!, quote: byRef.get(ref)?.label ?? '' } : undefined);
  // Things a record reaches: its own thing, or for an event record the things it points at (two steps
  // through other event records: a lab result → its report → the doctor who ordered it).
  const out = new Map<string, Edge[]>();
  for (const e of edges) {
    const xs = out.get(e.a);
    if (xs) xs.push(e);
    else out.set(e.a, [e]);
  }
  const reach = (ref: string, depth = 0, seen = new Set<string>()): { thing: string; edge?: Edge }[] => {
    if (seen.has(ref)) return [];
    seen.add(ref);
    const res: { thing: string; edge?: Edge }[] = [];
    for (const e of out.get(ref) ?? []) {
      const t = thingOfRef.get(e.b);
      if (t) res.push({ thing: t, edge: e });
      else if (depth < 1 && byRef.has(e.b)) res.push(...reach(e.b, depth + 1, seen).map((x) => ({ thing: x.thing, edge: x.edge ?? e })));
    }
    return res;
  };
  let pi = 0;
  for (const p of points) {
    if (++pi % 1024 === 0) yield { done: total, total };
    const own = thingOfRef.get(p.ref);
    const near = reach(p.ref);
    const pr = proofOf(p.ref);
    const date = p.date;
    const stopped = p.table === 'medications' ? (p.row?.stopped_on ? String(p.row.stopped_on) : null) : null;
    if (own) {
      // A thing record's own links (a medicine → its prescriber, its pharmacy, its condition).
      for (const { thing, edge } of near) {
        const a = things.get(own)!;
        const b = things.get(thing)!;
        if (!a || !b) continue;
        const r = relFor(a.kind, b.kind);
        const rel = r ? r[0] : edge?.rel ?? 'with';
        const until = edge ? linkUntil(edge, byRef) ?? stopped : stopped;
        if (r?.[1]) addLink(b.id, rel, a.id, 'record', pr?.pid, pr?.quote ?? '', { from: date, until });
        else addLink(a.id, rel, b.id, 'record', pr?.pid, pr?.quote ?? '', { from: date, until });
      }
    } else {
      // An event record (prescription, visit, report, bill) joins the things it points at, and its day
      // is a day each of them was seen (a doctor's first and last visit).
      const ts = [...new Set(near.map((x) => x.thing))];
      if (p.table !== 'documents') for (const id of ts) records.push({ ref: p.ref, thing_id: id, on_date: date, role: 'about' });
      if (date)
        for (const id of ts) {
          const th = things.get(id);
          if (!th || th.kind === 'lab_test') continue;
          if (!th.first_on || date < th.first_on) th.first_on = date;
          if (!th.last_on || date > th.last_on) th.last_on = date;
        }
      for (let i = 0; i < ts.length; i++)
        for (let j = i + 1; j < ts.length; j++) {
          const a = things.get(ts[i])!;
          const b = things.get(ts[j])!;
          const r = relFor(a.kind, b.kind);
          if (!r) continue;
          const [x, y] = r[1] ? [b, a] : [a, b];
          addLink(x.id, r[0], y.id, 'record', pr?.pid ?? recordPassage.get(p.ref), pr?.quote ?? p.label, { from: date });
        }
    }
  }
  // Named together in a document passage: "mentioned with", with that passage as proof.
  for (const ps of passages) {
    if (!ps.source_id.startsWith('s:documents:')) continue;
    const ts = (passageThings.get(ps.id) ?? []).filter((id) => things.get(id)?.kind !== 'topic').slice(0, 10);
    for (let i = 0; i < ts.length; i++)
      for (let j = i + 1; j < ts.length; j++) {
        const [a, b] = ts[i] < ts[j] ? [ts[i], ts[j]] : [ts[j], ts[i]];
        addLink(a, 'mentioned with', b, 'mentions', ps.id, ps.text.slice(0, 160), { from: sourceDate.get(ps.source_id) ?? null, confidence: 0.5 });
      }
  }
  // Topics a thing belongs to (metformin → diabetes and blood sugar), from the approved word lists.
  for (const th of [...things.values()]) {
    if (th.kind === 'topic') continue;
    for (const t of TOPICS) {
      const tidT = tid(`topic:${t.id}`);
      if (t.words.some((w) => th.names.has(norm(w)) || [...th.names].some((n) => n.split(' ').includes(norm(w))))) {
        if (!things.has(tidT)) things.set(tidT, { id: tidT, kind: 'topic', name: t.name, code_system: null, code: null, state: 'mentioned', sensitive: 0, suggested: 0, first_on: null, last_on: null, names: new Set(t.words.map(norm)) });
        addLink(th.id, 'about', tidT, 'builder', undefined, '');
      }
    }
  }
  // A link to something no longer current (a former pharmacy, a stopped medicine) ended the last day
  // a record showed it.
  for (const l of links.values()) {
    if (l.valid_until || l.rel === 'mentioned with' || l.rel === 'about') continue;
    const a = things.get(l.a);
    const b = things.get(l.b);
    if (a?.state === 'past' || b?.state === 'past') l.valid_until = l.last_seen ?? (a?.state === 'past' ? a.last_on : b?.last_on) ?? 'ended';
  }
  // Confidence of "mentioned with" grows with how often two things are named together.
  for (const l of links.values()) if (l.rel === 'mentioned with') l.confidence = Math.min(0.9, 0.3 + 0.15 * l.weight);

  lap('links');
  yield { done: total, total };
  return { person, sources, passages, things: [...things.values()], records, mentions, links: [...links.values()], cache: { nameSig, found: foundBy, docs }, reused };
}

const ASCII_WORD = /^[A-Za-z0-9]+$/;
const SENSITIVE_TEXT = /\b(hiv|hepatitis c|hcv|syphilis|rpr|chlamydia|gonorrh|trichomon|herpes|hsv|std|sti|pregnan|hcg|drug screen|urine drug|tox screen)\w*/i;

/** Normalized words of a text with their character spans in the original. */
export function tokSpans(text: string): { w: string; s: number; e: number }[] {
  const out: { w: string; s: number; e: number }[] = [];
  const re = /[\p{L}\p{N}]+/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    // Plain letters and digits normalize to themselves, lower-cased (most words; norm() is slower).
    const w = ASCII_WORD.test(m[0]) ? m[0].toLowerCase() : norm(m[0]);
    if (w) for (const part of w.split(' ')) out.push({ w: part, s: m.index, e: m.index + m[0].length });
  }
  return out;
}
export { nameWords };

/** The day a row stopped being true: a stopped medicine, a former doctor or pharmacy, a resolved
 *  condition, an ended plan. '' when it ended on a day not known; null while still true. */
function endedOf(p: Point): string | null {
  const r = (p.row ?? {}) as Row;
  const d = (v: unknown) => (v ? String(v).slice(0, 10) : '');
  if (p.table === 'medications' && r.stopped_on) return d(r.stopped_on);
  if (p.table === 'care_contacts' && (r.active === 0 || r.ended_on)) return d(r.ended_on);
  if (p.table === 'conditions' && r.state === 'resolved') return d(r.resolved_on);
  if (p.table === 'coverages' && r.end_on && String(r.end_on) < (p.date ?? '9')) return d(r.end_on);
  return null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** The first day written in a passage: 06/15/2022, 2022-06-15, 15 Jun 2022, June 15, 2022, Jun 2022. */
export function dayIn(text: string): string | null {
  const pad = (n: number | string) => String(n).padStart(2, '0');
  const mon = (m: string) => MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1;
  const found: [number, string][] = [];
  const add = (i: number, y: string, m: number, dd?: string) => {
    if (m >= 1 && m <= 12 && +y >= 1950 && +y <= 2100) found.push([i, dd ? `${y}-${pad(m)}-${pad(dd)}` : `${y}-${pad(m)}`]);
  };
  const M = '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
  for (const m of text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) add(m.index!, m[3], +m[1], m[2]);
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) add(m.index!, m[1], +m[2], m[3]);
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2}) ${M} (\\d{4})\\b`, 'gi'))) add(m.index!, m[3], mon(m[2]), m[1]);
  for (const m of text.matchAll(new RegExp(`\\b${M} (\\d{1,2}),? (\\d{4})\\b`, 'gi'))) add(m.index!, m[3], mon(m[1]), m[2]);
  for (const m of text.matchAll(new RegExp(`\\b${M} (\\d{4})\\b`, 'gi'))) add(m.index!, m[2], mon(m[1]));
  found.sort((a, b) => a[0] - b[0]);
  return found[0]?.[1] ?? null;
}
