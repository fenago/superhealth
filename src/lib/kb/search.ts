/**
 * Searching one person's knowledge base (graph-core.md §0e), the way NotebookLM finds what to answer
 * from: several ways of finding, each giving a ranked list, combined with reciprocal rank fusion (each
 * list adds 1 / (60 + rank)), so no hand-tuned weights decide between words and meaning.
 *
 *  1. Things named in the question ("A1C", "Januvia", "Dr. Patel", "metforman"), with spelling fixes,
 *     brand ↔ generic and other names → their records (newest first) and the passages that name them.
 *  2. Exact words: FTS5 BM25 over every passage, with the question's words widened the same way.
 *  3. Meaning: EmbeddingGemma vectors, when the phone has them.
 *  4. The graph: from the named things, one and two steps along links (recursive SQL), with the
 *     passages that prove each link ("which pharmacy fills my blood pressure medicine").
 * Time words ("last", "since 2022", "now", "in 2022") reorder or filter what was found. Only the one
 * person's rows are read. With `cloud`, private passages (HIV, STD, pregnancy, drug screens) never
 * leave, and are not called missing either.
 */
import { benchSwitches } from '@/lib/bench-switches';
import { canon, fixSpelling, isKnownPhrase, isSensitiveName, isToc, norm, sameAs, toks, BRANDS, CLASS_WORDS, KNOWN_WORDS } from './vocab';
import { kbVectorGen, type Sql } from './store';
import { nearWordPassages } from './trigram';
import type { KbEmbedder } from './write';
import { graphOf, planPins } from './plan';
export { isToc };

/** A link's first three proof passages, in the order derive gave them. */
/** A reading read out of a pasted log (graph/logged-readings.ts docReadings): the log itself is the source. */
/** Links made by rule between a person's care team and what they look after (health-graph plugin). */
const RULE_PEOPLE_RELS = new Set(['treats', 'works at']);
const WHO_ASK = /\b(who|whom|which|what (doctor|clinic|specialist)|quien|qui[eé]n|cu[aá]l|qu[eé] (m[eé]dico|doctor)|ki moun|ki dokt[eè])\b/;
const COPIED = /\bfrom (the )?pasted logs?\b/;
const PROOF_SQL = 'SELECT passage_id FROM pg_proof WHERE edge_id = ? ORDER BY rowid LIMIT 3';
/** A record's or source's kind as the search reads it: a document's subkind, else its kind. */
const SRC_KIND = "COALESCE(json_extract(s.props, '$.subkind'), s.kind)";
/**
 * The person's rows by the thing they are (`is`, role own) or are about (`about`), with their source node:
 * what kb_records joined with kb_sources was (graph-db-v3.md WP3b). Thing → topic "about" links are left out.
 */
const RECS = `(SELECT e.scope AS person_id, s.key AS ref, e.b AS thing_id, e.valid_from AS on_date, CASE e.rel WHEN 'is' THEN 'own' ELSE 'about' END AS role,
  's:' || s.key AS sid, s.ended AS ended, ${SRC_KIND} AS kind
  FROM pg_edges e JOIN pg_nodes s ON s.id = e.a WHERE e.rel IN ('is', 'about') AND substr(e.a, 1, 2) = 'r:')`;

export type KbHit = {
  id: string; // passage id
  source: string; // record or document ref, e.g. 'lab_results:l1' or 'documents:d7'
  title: string;
  kind: string;
  date: string | null;
  page: number | null;
  start: number;
  end: number;
  text: string;
  score: number;
  why: ('thing' | 'words' | 'meaning' | 'link')[];
  /** The exact words in the passage that matched (for highlighting). */
  quote?: string;
  sensitive: boolean;
  /** A suspected diagnosis ("possible, not confirmed") or a row the person has not confirmed: never present it as fact. */
  unconfirmed?: boolean;
};
export type KbThingHit = { id: string; kind: string; name: string; state: string; first_on: string | null; last_on: string | null; matched: string };
export type KbLinkHit = { a: string; aName: string; rel: string; b: string; bName: string; until: string | null; confidence: number; proof: string[] };
export type KbResult = { hits: KbHit[]; things: KbThingHit[]; links: KbLinkHit[]; /** Things of the kind asked for, reached by links (which pharmacy: the pharmacy). */ answers: { id: string; kind: string; name: string }[]; covered: boolean; /** Why `covered` is false when it is not just "nothing matched": 'other person' (the question is about a relative or someone else), 'private' (a private topic asked for a cloud AI). */ reason?: 'other person' | 'private'; missing: string[]; fixed: Record<string, string>; timing: Record<string, number> };

export type KbQuery = { person: string; question: string; today: string; cloud?: boolean; embedder?: KbEmbedder | null; k?: number };

const STOP = new Set(
  (
    'a an and are as at be been being by can could did do does doing for from had has have how i if in into is it its me my mine of on or our should so than that the their them then there these they this those to too up was we were what when where which who whom why will with would you your ' +
    'about any anything all ever get got give tell show find know need want please list much many some file record records on there here also still just now current currently today' +
    // Contractions, read without the apostrophe: "what's" was searched as a word and nothing matched it.
    ' whats whos wheres whens hows im ive id dont doesnt didnt isnt arent wasnt cant wont shouldnt' +
    ' cual cuales que como cuando donde quien mi mis el la los las un una de del en es fue y o por para con se lo le me tengo tiene' +
    ' ki kisa kote kile mwen m nan pou yo li se te ak sou'
  ).split(' '),
);
/**
 * Words that ask how something is ("is my thyroid level better?"), never a topic of their own: "Nothing found about:
 * level, better" made the model answer "not better" while the result had come back inside its range.
 */
const NOT_A_TOPIC = /^(better|worse|level|levels|number|numbers|value|values|result|results|reading|readings|high|higher|low|lower|normal|good|bad|okay|ok|fine|change|changed|changing|improving|improved|going|mejor|peor|nivel|niveles|resultado|resultados|pi bon|pi mal|nivo|january|february|march|april|may|june|july|august|september|october|november|december|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)$/;
/** Words that only say "when", handled by the time rules, not searched. */
const TIME = /^(last|latest|recent|most|newest|first|earliest|since|before|after|ago|now|current|currently|today|ultimo|ultima|denye|year|years|month|months)$/;
const RRF_K = 60;
/** At most this many of the first hits are kept for the parts of a multi-step question or a trend. */
const PIN_MAX = 6;

export async function searchKb(sql: Sql, q: KbQuery): Promise<KbResult> {
  // A private topic asked for a cloud AI ("am I pregnant", "my HIV test"): nothing leaves, not even
  // rows that only hint at it (a prenatal vitamin); the on-phone answer handles it.
  if (q.cloud && isPrivateText(q.question)) return { hits: [], things: [], links: [], answers: [], covered: false, reason: 'private', missing: [], fixed: {}, timing: { total: 0 } };
  const r = await searchKb0(sql, q);
  return q.cloud ? cloudSafe(sql, q.person, r) : r;
}

async function searchKb0(sql: Sql, q: KbQuery): Promise<KbResult> {
  const t0 = Date.now();
  const timing: Record<string, number> = {};
  const k = q.k ?? 12;
  // "My OB's phone": the possessive comes off before the apostrophe does ("obs" matched nothing). "What's" stays a stop word.
  const raw = toks(q.question.replace(/([A-Za-z]{2,})['’]s\b/g, (m, w: string) => (/^(what|who|where|when|how|that|there|here|it|let)$/i.test(w) ? m : w)));
  const nq = norm(q.question);
  const years = raw.filter((w) => /^(19|20)\d\d$/.test(w));
  const wantNewest = raw.some((w) => /^(last|latest|recent|newest|ultimo|ultima|denye)$/.test(w)) || /most recent/.test(norm(q.question));
  const wantCurrent = raw.some((w) => /^(now|current|currently|today|ahora|actual)$/.test(w)) || /\b(do i|am i) (take|taking|on)\b/.test(norm(q.question));
  const since = /\bsince\b|\bdesde\b|\bafter\b/.test(norm(q.question)) ? years[0] : null;
  const mm = MONTH_RE.exec(norm(q.question));
  // A month with no year ("my medicine list from December") is the last one before today.
  const mOnly = !mm ? MONTH_ONLY_RE.exec(norm(q.question)) : null;
  const lastMonth = (w: string) => {
    const n = monthNo(w);
    const y = Number(q.today.slice(0, 4)) - (n > Number(q.today.slice(5, 7)) ? 1 : 0);
    return `${y}-${String(n).padStart(2, '0')}`;
  };
  const inMonth = !since && mm ? `${mm[2]}-${String(monthNo(mm[1])).padStart(2, '0')}` : !since && mOnly ? lastMonth(mOnly[1]) : null;
  const inYear = !since && years.length === 1 ? years[0] : null;
  // The asked time as [from, to] prefixes of ISO days ('2022', '2022-06').
  let period: [string, string] | null = inMonth ? [inMonth, inMonth] : inYear ? [inYear, inYear] : since ? [since, '9'] : null;
  // "This year" is today's year.
  if (!period && /\b(this year|este ano)\b/.test(norm(q.question))) period = [q.today.slice(0, 4), q.today.slice(0, 4)];
  const within = (d: string | null) => !period || (!!d && d.slice(0, period[0].length) >= period[0] && d.slice(0, period[1].length) <= period[1]);
  // A row true over a span (a medicine taken, a doctor seen) is in the time when the spans overlap.
  const overlaps = (start: string | null, ended: string | null) => !period || ((!start || start.slice(0, period[1].length) <= period[1]) && (ended == null || ended === '' || ended.slice(0, period[0].length) >= period[0]));
  const inTimeRow = (kind: string, start: string | null, ended: string | null) => (SPAN_KINDS.has(kind) ? overlaps(start, ended) : within(start));
  const history = raw.some((w) => /^(stop|stopped|stopping|why|before|used|first|old|former|previous|past|start|started|history|ever|change|changed|switch|switched|was|were|did)$/.test(w));
  const wantNext = raw.some((w) => /^(next|upcoming|coming|proxima|proximo|pwochen)$/.test(w));
  const wantFirst = raw.some((w) => /^(first|earliest|primera|primer|premye)$/.test(w)) && !wantNewest;
  const wantTrend = raw.some((w) => /^(change|changed|changes|trend|trends|better|worse|improve|improved|improving|over|history)$/.test(w)) || /\bhow (have|has) (my|the)\b.*\bbeen\b/.test(norm(q.question));
  const wantKind = askedKind(raw);
  const noteAsk = NOTE_ASK.test(nq);
  let doseNote: { rows: Set<string>; notes: Set<string> } | null = null;
  const answers: { id: string; kind: string; name: string }[] = [];

  // Names of this person's things.
  const nameRows = await sql.all<{ thing_id: string; name: string }>('SELECT node_id AS thing_id, name FROM pg_names WHERE scope = ?', q.person);
  // Another person ("my wife", "mi mamá", "madanm mwen", "Joan's knee"): never the owner's own rows.
  const other = await otherPerson(sql, q, nameRows);
  if (other) return other;
  const names = new Map<string, Set<string>>();
  for (const r of nameRows) names.set(r.name, new Set([...(names.get(r.name) ?? []), r.thing_id]));
  const own = [...new Set(nameRows.flatMap((r) => r.name.split(' ')).filter((w) => w.length >= 5))];
  const drNames = [...new Set(nameRows.filter((r) => /^(dr|dra|doctor) |\bmd$/.test(r.name)).flatMap((r) => r.name.split(' ')).filter((w) => w.length >= 4 && !/^(dr|dra|doctor|md)$/.test(w)))];

  // Spelling: fix words that are not known and not in the person's names.
  const fixed: Record<string, string> = {};
  const words = raw.map((w, i) => {
    if (STOP.has(w) || /\d/.test(w) || names.has(w)) return w;
    // A name after "Dr." fixes only to a doctor's name ("dr okafr" → okafor; "Dr. Patel" is not "panel").
    const afterDr = /^(dr|dra|doctor|doctora|dokte)$/.test(raw[i - 1] ?? '');
    const f0 = fixSpelling(w, afterDr ? drNames : own);
    const f = afterDr && f0 && !drNames.includes(f0) ? null : f0;
    if (f) fixed[w] = f;
    return f ?? w;
  });
  const monthWords = new Set(mm ? toks(mm[0]) : mOnly ? [mOnly[1]] : []);
  const content = words.filter((w) => !STOP.has(w) && !TIME.test(w) && !/^(19|20)\d\d$/.test(w) && !monthWords.has(w));

  // 1. Things named in the question: longest word runs first, then their other names.
  const matched = new Map<string, string>(); // thing id → the question words
  const used = new Set<number>();
  const phrases: string[] = [];
  for (let n = Math.min(5, words.length); n >= 1; n--)
    for (let i = 0; i + n <= words.length; i++) {
      if ([...Array(n).keys()].some((j) => used.has(i + j))) continue;
      const phrase = words.slice(i, i + n).join(' ');
      if (n === 1 && (STOP.has(phrase) || TIME.test(phrase))) continue;
      // A plural ("sugars", "exams") is looked up as the word too.
      const one = n === 1 && phrase.length >= 5 && /[^s]s$/.test(phrase) ? phrase.slice(0, -1) : '';
      const cands = [phrase, canon(phrase), ...sameAs(phrase), BRANDS[phrase] ?? '', ...(one ? [one, ...sameAs(one)] : [])].filter(Boolean);
      let hit = false;
      for (const c of cands)
        for (const id of names.get(norm(c)) ?? []) {
          if (!matched.has(id)) matched.set(id, phrase);
          hit = true;
        }
      // A known phrase ("blood work", "blood type", "eye doctor") is used up even with no thing, so
      // "blood" alone doesn't then match "occult blood".
      if (!hit && n >= 2 && isKnownPhrase(phrase)) {
        phrases.push(phrase);
        hit = true;
      }
      if (hit) for (let j = 0; j < n; j++) used.add(i + j);
    }
  // Part of a thing's name, for words nothing else took: two words of a medicine's name ("test strips"
  // of "Glucose Test Strips Accu-Chek"), or the last word of a short symptom or condition ("cough" of
  // "Dry cough").
  const free = (i: number) => i < words.length && !used.has(i) && !STOP.has(words[i]) && !TIME.test(words[i]) && !/\d/.test(words[i]);
  const part = new Map<string, { idx: number[]; one: boolean }>();
  for (const [nm, ids] of names) {
    const nt = nm.split(' ');
    for (let i = 0; i < words.length; i++) {
      if (!free(i)) continue;
      if (free(i + 1) && words[i].length >= 4 && words[i + 1].length >= 4 && ` ${nm} `.includes(` ${words[i]} ${words[i + 1]} `)) for (const id of ids) part.set(id, { idx: [i, i + 1], one: false });
      const w = words[i].length >= 6 && /[^s]s$/.test(words[i]) ? words[i].slice(0, -1) : words[i];
      if (w.length >= 5 && nt.length >= 2 && nt.length <= 3 && nt[nt.length - 1] === w) for (const id of ids) if (!part.has(id)) part.set(id, { idx: [i], one: true });
    }
  }
  if (part.size) {
    const ks = await sql.all<{ id: string; kind: string }>(`SELECT id, kind FROM pg_nodes WHERE scope = ? AND layer = 'thing' AND state <> 'mentioned' AND id IN (${[...part.keys()].map(() => '?').join(',')})`, q.person, ...part.keys());
    for (const { id, kind } of ks) {
      const p = part.get(id)!;
      if (p.one ? !['symptom', 'condition'].includes(kind) : !['medicine', 'supplement'].includes(kind)) continue;
      if (p.idx.some((i) => used.has(i) && ![...matched.entries()].some(([x, ph]) => ph === p.idx.map((j) => words[j]).join(' ') && x !== id))) continue;
      matched.set(id, p.idx.map((j) => words[j]).join(' '));
    }
    for (const p of part.values()) if ([...matched.values()].includes(p.idx.map((j) => words[j]).join(' '))) p.idx.forEach((i) => used.add(i));
  }
  // Two doctors share the words asked ("Dr. Hale"): the kind of doctor asked ("the kidney doctor", "in
  // cardiology") picks one.
  const byPhrase = new Map<string, string[]>();
  for (const [id, ph] of matched) byPhrase.set(ph, [...(byPhrase.get(ph) ?? []), id]);
  for (const [ph, ids] of byPhrase) {
    if (ids.length < 2) continue;
    const hints = content.filter((w) => !ph.split(' ').includes(w) && !/^(doctor|dr|say|said|tell|told|visit|time|last)$/.test(w)).flatMap((w) => [w, ...sameAs(w)]).map(norm).filter((w) => w.length >= 3);
    if (!hints.length) continue;
    const docs = await sql.all<{ id: string; text: string }>(
      `SELECT r.thing_id AS id, group_concat(p.text, ' ') AS text FROM ${RECS} r JOIN pg_passages p ON p.id = r.sid || '#0' WHERE r.person_id = ? AND r.role = 'own' AND r.thing_id IN (${ids.map(() => '?').join(',')}) GROUP BY r.thing_id`,
      q.person,
      ...ids,
    );
    const fit = docs.filter((d) => hints.some((h) => ` ${norm(d.text)} `.includes(` ${h} `))).map((d) => d.id);
    if (fit.length && fit.length < ids.length) for (const id of ids) if (!fit.includes(id)) matched.delete(id);
  }
  const thingRows = matched.size
    ? await sql.all<{ id: string; kind: string; name: string; state: string; first_on: string | null; last_on: string | null }>(`SELECT id, kind, name, state, first_on, last_on FROM pg_nodes WHERE scope = ? AND layer = 'thing' AND id IN (${[...matched.keys()].map(() => '?').join(',')})`, q.person, ...matched.keys())
    : [];
  // A topic ("diabetes") is a doorway, not an answer: real things outrank it when both are named.
  const things: KbThingHit[] = thingRows.map((t) => ({ ...t, matched: matched.get(t.id)! }));
  const real = things.filter((t) => t.kind !== 'topic');
  // "Since I started atorvastatin", "when I started Januvia": the time is the day that medicine started.
  const startMed = !years.length && /\b(since|after|when|before|antes)\b/.test(norm(q.question)) && real.length > 1 ? real.find((t) => (t.kind === 'medicine' || t.kind === 'supplement') && t.first_on) : undefined;
  const anchor = startMed?.first_on ?? null;
  const nearAnchor = !!anchor && /\bwhen\b/.test(norm(q.question));
  // "Right before I started insulin": the values before that day (the last one is pinned below).
  const beforeAnchor = !!anchor && !nearAnchor && /\b(before|antes)\b/.test(norm(q.question));
  if (anchor && !nearAnchor && !beforeAnchor && !period) period = [anchor.slice(0, 7), '9'];
  timing.things = Date.now() - t0;

  const lists: { name: KbHit['why'][number]; ids: string[]; weight?: number }[] = [];

  // Question words that are not the named things ("at the VA", "Lantus order delayed").
  const extraWords = content.filter((w) => w.length >= 2 && ![...matched.values(), ...phrases].some((m) => m.split(' ').includes(w)) && !ABOUT_KINDS.some(([re]) => re.test(w)) && !KIND_WORDS.some(([re]) => re.test(w)));
  const extraAll = [...new Set(extraWords.flatMap((w) => [w, ...sameAs(w)]).map(norm))];
  const hasExtra = (text: string) => extraAll.length > 0 && extraAll.some((w) => ` ${norm(text)} `.includes(` ${w} `));
  // 1b. Records of the named things (their own rows, then rows about them: a price, a visit, a refill),
  // newest first or within the asked time, and the passages that name them.
  let inTimeFound = !period;
  type R = { pid: string; on_date: string | null; ended: string | null; kind: string; role: string; thing_id: string; text: string };
  let recs: R[] = [];
  let ment: { pid: string; on_date: string | null; text: string }[] = [];
  if (things.length) {
    const ids = (real.length ? real : things).map((t) => t.id);
    const marks = ids.map(() => '?').join(',');
    recs = await sql.all<R>(
      `SELECT r.sid || '#0' AS pid, r.on_date, r.ended, r.kind, r.role, r.thing_id, p.text FROM ${RECS} r JOIN pg_passages p ON p.id = r.sid || '#0'
        WHERE r.person_id = ? AND r.thing_id IN (${marks}) ORDER BY r.on_date DESC, r.ref, r.thing_id LIMIT 400`,
      q.person,
      ...ids,
    );
    ment = await sql.all<{ pid: string; on_date: string | null; text: string }>(
      // The 200 newest document passages naming them, picked from the mentions' own index, then their words.
      `SELECT x.pid, x.on_date, p.text FROM (
         SELECT m.passage_id AS pid, m.day AS on_date, m.node_id AS t FROM pg_mentions m
          WHERE m.node_id IN (${marks}) AND m.doc = 1 AND m.scope = ? ORDER BY m.day DESC, m.node_id, m.passage_id LIMIT 200
       ) x JOIN pg_passages p ON p.id = x.pid ORDER BY x.on_date DESC, x.t, x.pid`,
      ...ids,
      q.person,
    );
    const ok = (r: R) => inTimeRow(r.kind, r.on_date, r.ended) && !(wantCurrent && r.ended != null);
    // The medicine the time hangs on is not filtered by that time.
    const okFor = (r: R & { thing_id: string }) => r.thing_id === startMed?.id || ok(r);
    let own = recs.filter((r) => r.role === 'own' && okFor(r));
    if (wantFirst) own.reverse();
    // "When I started Januvia": the other things' rows nearest that day.
    if (nearAnchor) {
      const at = Date.parse(anchor!.length === 7 ? `${anchor}-15` : anchor!);
      const dist = (r: R) => (r.on_date ? Math.abs(Date.parse(r.on_date.length === 7 ? `${r.on_date}-15` : r.on_date) - at) : 9e15);
      own = [...own].sort((a, b) => (a.thing_id === startMed!.id ? -1 : b.thing_id === startMed!.id ? 1 : dist(a) - dist(b)));
    }
    // Rows that also hold the question's other words ("A1c at the VA") first.
    if (extraWords.length) own = [...own.filter((r) => hasExtra(r.text)), ...own.filter((r) => !hasExtra(r.text))];
    // Readings read out of a pasted log after the rest: the log's own passage stands for them (lk21, tr07, tr13).
    if (own.some((r) => COPIED.test(r.text))) own = [...own.filter((r) => !COPIED.test(r.text)), ...own.filter((r) => COPIED.test(r.text))];
    // A trend needs both ends: newest, oldest, next newest, next oldest…
    if (wantTrend && own.length > 2) own = own.map((_, i) => own[i % 2 ? own.length - 1 - (i >> 1) : i >> 1]);
    // Stopped rows (metformin 500 before 1000) after the ones still true, unless the question looks back.
    if (!history && !period) own = [...own.filter((r) => r.ended == null), ...own.filter((r) => r.ended != null)];
    // The named things' own records are the answer to most questions: this list counts twice.
    lists.push({ name: 'thing', ids: own.map((r) => r.pid), weight: 3 });
    // Rows about them, the kinds the question asks about first ("cost" → prices and bills).
    const wantKinds = new Set(raw.flatMap((w) => ABOUT_KINDS.find(([re]) => re.test(w))?.[1] ?? []));
    const about = recs.filter((r) => r.role === 'about' && okFor(r) && (!wantKinds.size || wantKinds.has(r.kind) || !recs.some((x) => x.role === 'about' && wantKinds.has(x.kind))));
    if (wantFirst) about.reverse();
    const aboutOrder = [...about.filter((r) => wantKinds.has(r.kind) && hasExtra(r.text)), ...about.filter((r) => wantKinds.has(r.kind) && !hasExtra(r.text)), ...about.filter((r) => !wantKinds.has(r.kind))];
    if (aboutOrder.length) lists.push({ name: 'thing', ids: aboutOrder.map((r) => r.pid), weight: wantKinds.size ? 2 : 1 });
    // Documents that name more of the asked things come first.
    const count = new Map<string, number>();
    for (const m of ment) if (within(m.on_date)) count.set(m.pid, (count.get(m.pid) ?? 0) + 1 + (hasExtra(m.text) ? 1 : 0));
    let docs = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([pid]) => pid);
    if (wantTrend && docs.length > 2) {
      // Both ends of a trend: by date, newest and oldest alternating.
      const day = new Map(ment.map((m) => [m.pid, m.on_date ?? '']));
      const byDay = [...docs].sort((a, b) => (day.get(b)! < day.get(a)! ? -1 : 1));
      docs = byDay.map((_, i) => byDay[i % 2 ? byDay.length - 1 - (i >> 1) : i >> 1]);
    }
    lists.push({ name: 'thing', ids: docs });
    inTimeFound = own.length + about.length + count.size > 0;
    // "What replaced my warfarin", "what did they switch my Lasix to": medicines started near the day the
    // named one stopped, the ones for the same reason first.
    if (REPLACE_ASK.test(nq)) {
      const stopped = recs.filter((r) => r.role === 'own' && r.ended && /^\d{4}-\d{2}/.test(r.ended));
      const out: { pid: string; d: number }[] = [];
      for (const st of stopped.slice(0, 3)) {
        const at = Date.parse(st.ended!.length === 7 ? `${st.ended}-15` : st.ended!);
        const from = new Date(at - 60 * 864e5).toISOString().slice(0, 10);
        const to = new Date(at + 60 * 864e5).toISOString().slice(0, 10);
        const why = reasonOf(st.text);
        const cands = await sql.all<{ pid: string; thing_id: string; on_date: string; text: string }>(
          `SELECT r.sid || '#0' AS pid, r.thing_id, r.on_date, p.text FROM ${RECS} r JOIN pg_passages p ON p.id = r.sid || '#0'
            WHERE r.person_id = ? AND r.role = 'own' AND r.kind IN ('medicine', 'supplement') AND r.on_date >= ? AND r.on_date <= ? LIMIT 50`,
          q.person,
          from,
          to,
        );
        for (const c of cands)
          if (!ids.includes(c.thing_id)) out.push({ pid: c.pid, d: Math.abs(Date.parse(c.on_date) - at) / 864e5 - (why && reasonOf(c.text) === why ? 1000 : 0) });
      }
      if (out.length) lists.push({ name: 'link', ids: [...new Set(out.sort((a, b) => a.d - b.d).map((x) => x.pid))], weight: 4 });
    }
    // A later note that changes a medicine's dose ("increase torsemide to 40 mg") ranks with its row.
    const meds = recs.filter((r) => r.role === 'own' && (r.kind === 'medicine' || r.kind === 'supplement') && r.ended == null);
    if (meds.length && (wantCurrent || DOSE_ASK.test(nq))) {
      const start = meds.map((r) => r.on_date ?? '').sort()[0];
      const changed = ment.filter((m) => (m.on_date ?? '') >= start && DOSE_CHANGE.test(norm(m.text))).sort((a, b) => ((b.on_date ?? '') > (a.on_date ?? '') ? 1 : -1));
      if (changed.length) {
        lists.push({ name: 'thing', ids: [...new Set(changed.map((m) => m.pid))], weight: 0.5 });
        doseNote = { rows: new Set(meds.map((r) => r.pid)), notes: new Set(changed.map((m) => m.pid)) };
      }
    }
  }
  timing.records = Date.now() - t0;

  // 2. Exact words (FTS5, BM25), with other names of each word and word pair.
  const terms = new Set<string>();
  for (const w of content) {
    terms.add(w);
    for (const s of sameAs(w)) terms.add(s);
    if (BRANDS[w]) terms.add(BRANDS[w]);
  }
  for (let i = 0; i + 1 < content.length; i++) for (const s of sameAs(`${content[i]} ${content[i + 1]}`)) terms.add(s);
  for (const t of things) terms.add(t.name.toLowerCase());
  for (const ph of phrases) for (const x of [ph, ...sameAs(ph)]) terms.add(x);
  const ftsTerms = [...terms].map((t) => norm(t)).filter((t) => t && !STOP.has(t));
  const missing: string[] = [];
  if (ftsTerms.length) {
    const match = ftsTerms.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
    const rows = await sql.all<{ ref: string }>('SELECT ref FROM pg_fts WHERE pg_fts MATCH ? AND scope = ? ORDER BY bm25(pg_fts) LIMIT 60', match, q.person);
    // After the best 60: the best passage of each other document with these words, so one document's many
    // passages cannot hide the others (search-pick-selftest: four documents sharing one word all show).
    const perDoc = await sql.all<{ ref: string }>(
      `WITH m AS MATERIALIZED (SELECT ref, bm25(pg_fts) AS b FROM pg_fts WHERE pg_fts MATCH ? AND scope = ?)
       SELECT m.ref, min(m.b) AS b FROM m JOIN pg_passages p ON p.id = m.ref GROUP BY p.source_node ORDER BY b LIMIT 40`,
      match,
      q.person,
    );
    lists.push({ name: 'words', ids: [...new Set([...rows.map((r) => r.ref), ...perDoc.map((r) => r.ref)])] });
    // "What did the doctor say", "when should I recheck", "why did they stop": the answer is often only in a
    // note, so the notes with these words get their own list instead of losing to structured rows.
    if (noteAsk) {
      const notes = [...rows, ...perDoc].map((r) => r.ref).filter((ref) => ref.startsWith('s:documents:'));
      if (notes.length) lists.push({ name: 'words', ids: [...new Set(notes)].slice(0, 15), weight: 1 });
    }
    // A question word that nothing has (not as a word, not as a thing): "colonoscopy".
    for (const ph of phrases) {
      const alts = [ph, ...sameAs(ph)].map((t) => `"${norm(t)}"`).join(' OR ');
      const has = await sql.all<{ n: number }>(`SELECT count(*) AS n FROM (SELECT 1 FROM pg_fts WHERE pg_fts MATCH ? AND scope = ? LIMIT 1)`, alts, q.person);
      if (!has[0]?.n) missing.push(ph);
    }
    for (const w of content) {
      if (w.length < 3 || NOT_A_TOPIC.test(w) || [...matched.values(), ...phrases].some((m) => m.split(' ').includes(w))) continue;
      const alts = [w, ...sameAs(w), BRANDS[w] ?? ''].filter(Boolean).map((t) => `"${norm(t)}"`).join(' OR ');
      const has = await sql.all<{ n: number }>(`SELECT count(*) AS n FROM (SELECT 1 FROM pg_fts WHERE pg_fts MATCH ? AND scope = ? LIMIT 1)`, alts, q.person);
      if (!has[0]?.n) missing.push(w);
    }
    // A word the exact index doesn't have: look for near spellings in their own passages (trigram index), so a
    // misspelling or a name typed another way still finds its note, and "not in your records" isn't said wrongly.
    for (const w of [...missing]) {
      if (w.includes(' ')) continue;
      const near = await nearWordPassages(sql, q.person, w);
      if (!near.length) continue;
      lists.push({ name: 'words', ids: near, weight: 1 });
      missing.splice(missing.indexOf(w), 1);
    }
  }
  timing.words = Date.now() - t0;

  // 3. Meaning (EmbeddingGemma), when the vectors are there.
  if (q.embedder) {
    const qv = await q.embedder.embedQuery(q.question);
    lists.push({ name: 'meaning', ids: nearest(await vectorsOf(sql, q.person, q.embedder.model), qv, 0.12, 40) });
    timing.meaning = Date.now() - t0;
  }

  // 4. The graph: links one and two steps out from the named things, with their proof passages.
  const links: KbLinkHit[] = [];
  if (real.length) {
    const ids = real.map((t) => t.id);
    // A second step only when the question names more than the things and how it asks ("which pharmacy
    // fills…" asks one step; "…and where do they come from" more).
    const extra = extraWords.length > 0;
    // One step out from the named things, and a second step only when the question asks about more.
    type L = { id: string; a: string; rel: string; b: string; valid_until: string | null; confidence: number; weight: number; depth: number };
    const step = async (from: string[], depth: number, skipMentioned: boolean): Promise<L[]> => {
      if (!from.length) return [];
      const m = from.map(() => '?').join(',');
      const cond = skipMentioned ? "AND rel NOT IN ('mentioned with', 'about')" : "AND rel <> 'about'";
      const ls = await sql.all<Omit<L, 'depth'>>(
        `SELECT id, a, rel, b, valid_until, confidence, weight FROM pg_edges WHERE scope = ? AND a IN (${m}) AND substr(b, 1, 2) = 't:' ${cond}
         UNION SELECT id, a, rel, b, valid_until, confidence, weight FROM pg_edges WHERE scope = ? AND b IN (${m}) AND substr(a, 1, 2) = 't:' ${cond} LIMIT 4000`,
        q.person,
        ...from,
        q.person,
        ...from,
      );
      return ls.map((l) => ({ ...l, depth }));
    };
    const first = await step(ids, 0, false);
    const near = [...new Set(first.filter((l) => l.rel !== 'mentioned with').flatMap((l) => [l.a, l.b]))].filter((x) => !ids.includes(x));
    const second = extra ? await step(near, 1, true) : [];
    const seenL = new Set<string>();
    // Real links first (one step, then two), then the ten strongest "mentioned with".
    const byStrength = (x: L, y: L) => y.confidence - x.confidence || y.weight - x.weight;
    const typed = first.filter((l) => l.rel !== 'mentioned with').sort(byStrength);
    const named = first.filter((l) => l.rel === 'mentioned with').sort(byStrength).slice(0, 10);
    const rows = [...typed, ...second.sort(byStrength), ...named].filter((l) => !seenL.has(l.id) && seenL.add(l.id)).slice(0, 60);
    const nameOf = new Map<string, string>();
    const kindOf = new Map<string, string>();
    const allIds = [...new Set(rows.flatMap((r) => [r.a, r.b]))];
    if (allIds.length)
      for (const t of await sql.all<{ id: string; name: string; kind: string }>(`SELECT id, name, kind FROM pg_nodes WHERE id IN (${allIds.map(() => '?').join(',')})`, ...allIds)) {
        nameOf.set(t.id, t.name);
        kindOf.set(t.id, t.kind);
      }
    const proofIds: string[] = [];
    const asked: { id: string; score: number; proof: string[] }[] = [];
    for (const r of rows) {
      const proof = (await sql.all<{ passage_id: string }>(PROOF_SQL, r.id)).map((x) => x.passage_id);
      const ended = !!r.valid_until && r.valid_until < q.today;
      links.push({ a: r.a, aName: nameOf.get(r.a) ?? r.a, rel: r.rel, b: r.b, bName: nameOf.get(r.b) ?? r.b, until: r.valid_until, confidence: r.confidence, proof });
      // Two steps out only when the question asks about more than the named things ("which pharmacy").
      // Asking which pharmacy or doctor, with no year: what is true now (an ended link's proof stays out).
      if (!((wantCurrent || (wantKind && !years.length)) && ended) && (r.depth === 0 || extra)) proofIds.push(...proof);
      // The kind of thing asked for ("which pharmacy", "who prescribed"): things of that kind on these links.
      for (const end of [r.a, r.b])
        // "Treats" and "works at" (made by rule) answer "which doctor" / "who", not a place word ("my blood pressure at
        // the doctor", dc48-57).
        if (wantKind && wantKind.includes(kindOf.get(end) ?? '') && !ids.includes(end) && r.rel !== 'mentioned with' && (!RULE_PEOPLE_RELS.has(r.rel) || WHO_ASK.test(nq)))
          asked.push({ id: end, score: r.confidence * (ended && !years.length ? 0.4 : 1) * (r.depth === 0 ? 1 : 0.8), proof: ids.includes(r.a) || ids.includes(r.b) || r.depth === 1 ? proof : [] });
    }
    lists.push({ name: 'link', ids: [...new Set(proofIds)] });
    if (asked.length) {
      // Each asked-for thing: its own record first, then the passages that prove the link.
      const best = new Map<string, { score: number; proof: string[] }>();
      for (const x of asked) {
        const b = best.get(x.id);
        best.set(x.id, { score: Math.max(x.score, b?.score ?? 0), proof: [...new Set([...(b?.proof ?? []), ...x.proof])] });
      }
      const order = [...best.entries()].sort((a, b) => b[1].score - a[1].score);
      const out: string[] = [];
      for (const [id, v] of order) {
        const own = await sql.all<{ pid: string }>(`SELECT r.sid || '#0' AS pid FROM ${RECS} r WHERE r.person_id = ? AND r.thing_id = ? AND r.role = 'own' ORDER BY (r.ended IS NULL) DESC, r.on_date DESC LIMIT 2`, q.person, id);
        out.push(...own.map((o) => o.pid), ...v.proof);
      }
      // What was asked for counts three times: it is the answer, the named things are only the way there.
      lists.push({ name: 'link', ids: [...new Set(out)], weight: 4 });
      answers.push(...order.map(([id]) => ({ id, kind: kindOf.get(id)!, name: nameOf.get(id)! })));
    }
  }
  // Only a kind is named ("who was my doctor in 2022", "what medicines do I take", "lab results from
  // June 2023"): the person's things of that kind, the ones true at the asked time first.
  if (wantKind && !real.length) {
    const m = wantKind.map(() => '?').join(',');
    const ts = await sql.all<{ id: string; kind: string; name: string; state: string; first_on: string | null; last_on: string | null }>(
      `SELECT id, kind, name, state, first_on, last_on FROM pg_nodes WHERE scope = ? AND layer = 'thing' AND kind IN (${m}) AND state <> 'mentioned'`,
      q.person,
      ...wantKind,
    );
    type R = { thing_id: string; pid: string; on_date: string | null; ended: string | null; kind: string; text: string };
    const recs = ts.length
      ? await sql.all<R>(
          `SELECT r.thing_id, r.sid || '#0' AS pid, r.on_date, r.ended, r.kind, p.text FROM ${RECS} r JOIN pg_passages p ON p.id = r.sid || '#0'
            WHERE r.person_id = ? AND r.role = 'own' AND r.thing_id IN (${ts.map(() => '?').join(',')}) ORDER BY r.on_date DESC, r.ref, r.thing_id LIMIT 2000`,
          q.person,
          ...ts.map((t) => t.id),
        )
      : [];
    const byThing = new Map<string, R[]>();
    for (const r of recs) byThing.set(r.thing_id, [...(byThing.get(r.thing_id) ?? []), r]);
    // Other words in the question narrow it ("eye doctor" → the ophthalmologist, "primary doctor").
    const kindRe = KIND_WORDS.map(([re]) => re);
    const qual = content.filter((w) => !kindRe.some((re) => re.test(w)) && !/^(result|results|test|tests|work|take|taking|use|using|see|go|going)$/.test(w));
    const pairs = content.slice(0, -1).map((w, i) => `${w} ${content[i + 1]}`).filter(isKnownPhrase);
    const qualAll = [...new Set([...qual, ...pairs].flatMap((w) => [w, ...sameAs(w)]).map(norm))].filter((w) => w.length >= 2);
    const textOf = (id: string) => ` ${norm((byThing.get(id) ?? []).map((r) => r.text).join(' '))} ${norm(ts.find((t) => t.id === id)?.name ?? '')} `;
    // One link away: "the medicines my endocrinologist started". The specialty is the doctor's, not the
    // medicine's: the doctors whose own records say it, and the things of the asked kind linked to them.
    const viaDoc = new Set<string>();
    const docsSaying: { id: string; kind: string; name: string }[] = [];
    const specQ = qual.filter((w) => SPECIALTY.test(w));
    if (specQ.length && !wantKind?.includes('doctor') && !ts.some((t) => qualAll.some((w) => textOf(t.id).includes(` ${w} `)))) {
      const specAll = [...new Set(specQ.flatMap((w) => [w, ...sameAs(w)]).map(norm))].filter((w) => w.length >= 3);
      const docs = await sql.all<{ id: string; kind: string; name: string; text: string }>(
        `SELECT n.id, n.kind, n.name, group_concat(p.text, ' ') AS text FROM pg_nodes n
           JOIN ${RECS} r ON r.thing_id = n.id AND r.person_id = n.scope AND r.role = 'own' JOIN pg_passages p ON p.id = r.sid || '#0'
          WHERE n.scope = ? AND n.layer = 'thing' AND n.kind IN ('doctor', 'clinic') GROUP BY n.id`,
        q.person,
      );
      // A specialty word stem ("endocrinolog") matches "endocrinology" and "endocrinologist".
      const stems = specAll.map((w) => w.replace(/(ist|ists|y|ies|o|a)$/, ''));
      for (const d of docs) if (stems.some((st) => st.length >= 4 && norm(d.text).includes(st))) docsSaying.push({ id: d.id, kind: d.kind, name: d.name });
      if (docsSaying.length) {
        const ids = docsSaying.map((d) => d.id);
        const es = await sql.all<{ a: string; b: string }>(
          `SELECT a, b FROM pg_edges WHERE scope = ? AND rel != 'mentioned with' AND (a IN (${ids.map(() => '?').join(',')}) OR b IN (${ids.map(() => '?').join(',')}))`,
          q.person,
          ...ids,
          ...ids,
        );
        for (const e of es) viaDoc.add(ids.includes(e.a) ? e.b : e.a);
      }
    }
    const says = (id: string) => viaDoc.has(id) || qualAll.some((w) => textOf(id).includes(` ${w} `));
    const anySays = ts.some((t) => says(t.id));
    // A known kind of doctor nobody is ("who is my dentist"): not in the records.
    if (qual.length && !anySays) for (const w of qual) if (SPECIALTY.test(w)) missing.push(w);
    const inTime = (id: string) => (byThing.get(id) ?? []).filter((r) => inTimeRow(r.kind, r.on_date, r.ended) && !(wantCurrent && r.ended != null));
    const rank = (t: (typeof ts)[number]) => (says(t.id) ? 4 : 0) + (inTime(t.id).length ? 2 : 0) + (period ? 0 : t.state === 'current' ? 1 : 0) + (t.last_on ? Number(t.last_on.slice(0, 4)) / 1e4 : 0);
    const order = ts
      .filter((t) => (!period && !wantCurrent) || inTime(t.id).length)
      .filter((t) => !qual.length || !anySays || says(t.id))
      .sort((a, b) => rank(b) - rank(a))
      .slice(0, 10);
    const out: string[] = [];
    for (const t of order) out.push(...(inTime(t.id).length ? inTime(t.id) : (byThing.get(t.id) ?? [])).slice(0, period ? 3 : 2).map((r) => r.pid));
    if (out.length) lists.push({ name: 'thing', ids: [...new Set(out)], weight: 3 });
    // "What did the eye doctor say", "who referred me": their visits, orders… as asked.
    const wantKinds = new Set(raw.flatMap((w) => ABOUT_KINDS.find(([re]) => re.test(w))?.[1] ?? []));
    if (wantKinds.size && order.length) {
      const ab = await sql.all<{ pid: string; on_date: string | null; ended: string | null; kind: string }>(
        `SELECT r.sid || '#0' AS pid, r.on_date, r.ended, r.kind FROM ${RECS} r
          WHERE r.person_id = ? AND r.role = 'about' AND r.thing_id IN (${order.map(() => '?').join(',')}) ORDER BY r.on_date ${wantFirst ? 'ASC' : 'DESC'}, r.ref, r.thing_id LIMIT 1000`,
        q.person,
        ...order.map((t) => t.id),
      );
      const fit = ab.filter((r) => wantKinds.has(r.kind) && inTimeRow(r.kind, r.on_date, r.ended) && (!r.on_date || r.on_date <= q.today || wantNext));
      if (fit.length) lists.push({ name: 'thing', ids: [...new Set(fit.map((r) => r.pid))], weight: 2 });
    }
    else if (period) inTimeFound = false;
    answers.push(...(anySays ? docsSaying : []), ...order.map((t) => ({ id: t.id, kind: t.kind, name: t.name })));
  }
  // 5. Multi-step questions and trends: each part the question asks (who, where, why, when, what it costs,
  // which medicine) and each named thing keeps a place in the first few hits, and a trend keeps its oldest,
  // newest, highest, lowest and middle values. The planner (kb/plan.ts) builds these pin groups over the
  // graph query layer (graph-db-v3.md §6a); search.ts only ranks.
  const pins: string[][] = [];
  const planned = await planPins(graphOf(sql), { question: q.question, today: q.today, raw, content, extraWords, things: real, period, startMed, nearAnchor, beforeAnchor, wantKind }, { scope: q.person, audience: q.cloud ? 'cloud' : 'device' }); if (planned.length && benchSwitches.graphSearch) pins.splice(0, pins.length, ...planned);
  timing.graph = Date.now() - t0;

  // Fuse: reciprocal rank fusion over every list.
  const score = new Map<string, number>();
  const why = new Map<string, Set<KbHit['why'][number]>>();
  for (const l of lists) {
    if (!benchSwitches.graphSearch && (l.name === 'thing' || l.name === 'link')) continue;
    l.ids.forEach((id, rank) => {
      score.set(id, (score.get(id) ?? 0) + (l.weight ?? 1) / (RRF_K + rank + 1));
      why.set(id, new Set([...(why.get(id) ?? []), l.name]));
    });
  }
  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, Math.max(k * 4, 40));
  if (!ranked.length) timing.total = Date.now() - t0;
  if (!ranked.length) return { hits: [], things, links, answers, covered: false, missing: content.length ? content : raw, fixed, timing };
  // The pinned passages (at most five tried per part) are read too, even when fusion ranked them low.
  const pinIds = [...new Set(pins.flatMap((g) => g.slice(0, 8)))].filter((id) => !score.has(id) || !ranked.some(([x]) => x === id));
  const ids = [...ranked.map(([id]) => id), ...pinIds];
  const rows = await sql.all<{ id: string; text: string; page: number | null; pos_start: number; pos_end: number; sensitive: number; ref: string; title: string; kind: string; on_date: string | null; ended: string | null; suggested: number }>(
    `SELECT p.id, p.text, p.page, p.pos_start, p.pos_end, p.sensitive, s.key AS ref, s.name AS title, ${SRC_KIND} AS kind, COALESCE(p.on_date, s.first_on) AS on_date, s.ended, s.suggested
       FROM pg_passages p JOIN pg_nodes s ON s.id = p.source_node
      WHERE p.scope = ? AND p.id IN (${ids.map(() => '?').join(',')})`,
    q.person,
    ...ids,
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  let hits: KbHit[] = [];
  const askToc = /\b(contents|include|includes|included|sections?|index)\b/.test(norm(q.question));
  const toc = new Set<string>();
  for (const [id, s] of [...ranked, ...pinIds.map((id) => [id, score.get(id) ?? 0] as [string, number])]) {
    const r = byId.get(id);
    if (!r) continue;
    if (q.cloud && r.sensitive) continue;
    let sc = s;
    // A suspected diagnosis or an unconfirmed row comes after what is confirmed, and is marked.
    const unconfirmed = !!r.suggested || /\bpossible, not confirmed\b/i.test(r.text);
    if (unconfirmed) sc *= 0.7;
    // "Now": a stopped medicine or a doctor they no longer see sinks; without "now" it still comes after
    // what is true, unless the question looks back ("why did I stop", "in 2022").
    if (r.ended != null) sc *= wantCurrent ? 0.15 : !history && !period ? 0.5 : 1;
    // The asked time: rows in it first.
    if (period) sc *= inTimeRow(r.kind, r.on_date, r.ended) ? 1.5 : 0.5;
    // "Last" / "latest": among records, newer first.
    // Newer records first among equals, more so when "last" or "latest" is asked.
    // A table of contents or a list of a report's sections is not a reading or an answer (tr13: the VA
    // report's "Report Includes" list took a trend's place).
    if (!askToc && isToc(r.text)) {
      sc *= 0.2;
      toc.add(id);
    }
    // A reading read out of a pasted log is the log's own content: the log's passage stands for it in a ranked list
    // (the latest and change-over-time helpers walk every reading in the graph anyway), so it never crowds out a
    // clinic reading or the log itself (lk21, tr07, tr13).
    if (r.ref.includes(':doclog-') || COPIED.test(r.text)) sc *= 0.4;
    // The question's own words beyond the named things ("home" blood pressure readings, "at the VA").
    if (extraAll.length && real.length && r.ref.startsWith('documents:') && extraAll.some((w) => ` ${norm(r.text)} `.includes(` ${w} `))) sc *= wantTrend ? 2.5 : 1;
    if (r.on_date && !period) sc *= wantFirst ? 1 + 0.15 * (1 - recency(r.on_date, q.today)) : 1 + (wantNewest ? 0.15 : 0.04) * recency(r.on_date, q.today);
    hits.push({ id, source: r.ref, title: r.title, kind: r.kind, date: r.on_date, page: r.page, start: r.pos_start, end: r.pos_end, text: r.text, score: sc, why: [...(why.get(id) ?? [])], sensitive: !!r.sensitive, quote: quoteIn(r.text, [...terms, ...things.map((t) => t.matched)]), ...(unconfirmed ? { unconfirmed: true } : {}) });
  }
  hits.sort((a, b) => b.score - a.score);
  // Tables of contents last.
  if (toc.size) hits = [...hits.filter((h) => !toc.has(h.id)), ...hits.filter((h) => toc.has(h.id))];
  if (pins.length) {
    // Each part's first usable passage goes first, in the order of the parts; then the rest by score.
    // A part already answered near the top keeps the passage ranking chose for it ("what did I pay for
    // losartan": the price it ranked first, not the newest price).
    const at = new Map(hits.map((h, i) => [h.id, i]));
    const byHit = new Map(hits.map((h) => [h.id, h]));
    const placed = new Set<KbHit>();
    for (const g of pins) {
      if (placed.size >= PIN_MAX) break;
      const cands = g.slice(0, 8).map((id) => byHit.get(id)).filter((x): x is KbHit => !!x && !placed.has(x) && !toc.has(x.id));
      const near = cands.filter((x) => at.get(x.id)! < k).sort((a, b) => at.get(a.id)! - at.get(b.id)!);
      const h = near[0] ?? cands[0];
      if (h) placed.add(h);
    }
    hits = [...placed, ...hits.filter((h) => !placed.has(h))];
  }
  // A note question gets the note passage that says the most of what was asked near the top.
  // Not when a visit summary or a note is already near the top, or the question has several parts.
  if (noteAsk && pins.length < 2 && !hits.slice(0, 3).some((h) => h.source.startsWith('documents:') || h.kind === 'visit_summary' || h.kind === 'visit')) {
    const qv = content.filter((w) => !NOTE_GENERIC.test(w) && w.length >= 3).map((w) => [w, ...sameAs(w), ...(BRANDS[w] ? [BRANDS[w]] : [])].map(norm));
    // "Why": a note that gives a reason ("ran out … because of the cost") beats one that only repeats the number.
    const askWhy = /\b(why|por que|poukisa|reason|cause|caused)\b/.test(nq);
    const overlap = (t: string) => {
      const x = ` ${norm(t)} `;
      return qv.filter((vs) => vs.some((v) => v && x.includes(` ${v} `))).length + (askWhy && REASON.test(x) ? 2 : 0);
    };
    let best: KbHit | null = null;
    let bestN = 0;
    for (const h of hits.slice(0, 40)) {
      if (!h.source.startsWith('documents:') || toc.has(h.id)) continue;
      const o = overlap(h.text);
      if (o > bestN) {
        best = h;
        bestN = o;
      }
    }
    const at = best ? hits.indexOf(best) : -1;
    if (best && at > 1 && bestN >= Math.min(2, qv.length)) {
      hits.splice(at, 1);
      hits.splice(overlap(hits[0].text) ? 1 : 0, 0, best);
    }
  }
  // The newest note that changed a medicine's dose goes right after that medicine's row.
  if (doseNote) {
    const i = hits.findIndex((h) => doseNote!.rows.has(h.id));
    const j = hits.findIndex((h) => doseNote!.notes.has(h.id));
    if (i >= 0 && j > i + 1) hits.splice(i + 1, 0, ...hits.splice(j, 1));
  }
  // Repeats: the same result said as a record, a portal email and a lab report, many times over, took every
  // place and left out the note that said why. At most REPEAT_MAX documents of one title (dates and numbers taken
  // out: "New test results: HbA1c and other labs") before the others; the rest wait at the end.
  {
    const max = wantTrend || /\b(all|every|list|history|todos|todas)\b/.test(nq) ? REPEAT_MAX + 2 : REPEAT_MAX;
    const seen = new Map<string, number>();
    const keep: KbHit[] = [];
    const later: KbHit[] = [];
    for (const h of hits) {
      const g = repeatKey(h);
      const n = (seen.get(g) ?? 0) + 1;
      seen.set(g, n);
      (n > max && keep.length < k * 2 ? later : keep).push(h);
    }
    hits = [...keep, ...later];
  }
  hits = hits.slice(0, k);
  // Covered: a named thing, or passages found by words or meaning for every content word.
  // An asked time with nothing in it ("my A1c in 2019") is not covered.
  if (period && !inTimeFound && !hits.some((h) => within(h.date))) missing.push(inMonth ?? inYear ?? since ?? '');
  // A distinctive word nothing has ("colonoscopy", "metformin", "Dr. Patel", "PSA"): not in the records,
  // even when other words of the question matched something.
  const capNames = new Set([...q.question.matchAll(/(?:^|[^A-Za-z])([A-Z][a-z]{2,})\b/g)].filter((m) => (m.index ?? 0) > 0).map((m) => norm(m[1])));
  const fixedTo = new Set(Object.values(fixed));
  const distinctive = (w: string) => KNOWN_WORDS.has(w) || !!BRANDS[w] || w in CLASS_WORDS || isKnownPhrase(w) || SPECIALTY.test(w) || HEALTH_WORD.test(w) || fixedTo.has(w) || capNames.has(w);
  // "Phone number", "address", "fax": a detail of the thing found (a doctor reached by their role), not a word to find.
  if (things.length || answers.length) for (const w of [...missing]) if (/^(phone|number|numbers|address|fax|email|hours|call|contact|telefono|numero|direccion|nimewo|adres)$/.test(w)) missing.splice(missing.indexOf(w), 1);
  const unknownAsked = missing.filter(distinctive);
  const covered = hits.length > 0 && !unknownAsked.length && (real.length > 0 || answers.length > 0 || missing.length < Math.max(1, content.length)) && !(period && missing.includes(inMonth ?? inYear ?? since ?? ''));
  timing.total = Date.now() - t0;
  return { hits, things, links, answers, covered, missing: q.cloud ? [] : missing, fixed, timing };
}

/**
 * Words that make a row private beyond the shared name check (lib/sensitive.ts): pregnancy care that does
 * not say "pregnant" (a prenatal vitamin, gestational blood pressure).
 */
const PRIVATE_EXTRA = /\b(prenatal|prenatales|antenatal|gestational|gestacional|postpartum|posparto|obstetric care|embarazo|ansent)\b/;
export const isPrivateText = (s: string | null | undefined): boolean => !!s && (isSensitiveName(s) || PRIVATE_EXTRA.test(norm(s)));

/**
 * What may go to a cloud AI (graph-db-v3.md: the query layer's audience 'cloud'): passages that are marked
 * sensitive or read as private, rows of private things or for a private condition (labetalol "for high
 * blood pressure in pregnancy"), and the names of those things in `things`, `answers` and `links` all stay
 * on the phone. A thing is private when it is marked, its name is private, or one of its own rows is.
 */
async function cloudSafe(sql: Sql, person: string, r: KbResult): Promise<KbResult> {
  const t0 = Date.now();
  const all = await sql.all<{ id: string; name: string; sensitive: number }>("SELECT id, name, sensitive FROM pg_nodes WHERE scope = ? AND layer = 'thing'", person);
  const p0 = new Set(all.filter((t) => t.sensitive || isPrivateText(t.name)).map((t) => t.id));
  // Rows (records) of private things, or for or about them.
  const ask = [...new Set([...r.things.map((t) => t.id), ...r.answers.map((a) => a.id), ...r.links.flatMap((l) => [l.a, l.b])])].filter((id) => !p0.has(id));
  const recPriv = new Set<string>();
  const marks = (xs: unknown[]) => xs.map(() => '?').join(',');
  if (p0.size) {
    const rows = await sql.all<{ a: string }>(`SELECT DISTINCT a FROM pg_edges WHERE scope = ? AND rel IN ('is', 'about', 'for') AND substr(a, 1, 2) = 'r:' AND b IN (${marks([...p0])})`, person, ...p0);
    for (const x of rows) recPriv.add(x.a);
  }
  // Things in the answer whose own rows read as private become private too.
  const priv = new Set(p0);
  if (ask.length) {
    const own = await sql.all<{ t: string; a: string; text: string; sensitive: number }>(
      `SELECT e.b AS t, e.a AS a, p.text, p.sensitive FROM pg_edges e JOIN pg_nodes s ON s.id = e.a JOIN pg_passages p ON p.id = 's:' || s.key || '#0'
        WHERE e.scope = ? AND e.rel = 'is' AND e.b IN (${marks(ask)})`,
      person,
      ...ask,
    );
    for (const o of own)
      if (o.sensitive || recPriv.has(o.a) || isPrivateText(o.text)) {
        priv.add(o.t);
        recPriv.add(o.a);
      }
  }
  // Passages: their own flag and words, and their source's.
  const hitIds = r.hits.map((h) => h.id);
  const src = hitIds.length ? await sql.all<{ id: string; source_node: string }>(`SELECT id, source_node FROM pg_passages WHERE id IN (${marks(hitIds)})`, ...hitIds) : [];
  const srcOf = new Map(src.map((x) => [x.id, x.source_node]));
  const hits = r.hits.filter((h) => !h.sensitive && !isPrivateText(h.text) && !isPrivateText(h.title) && !recPriv.has(srcOf.get(h.id) ?? ''));
  const keepHit = new Set(hits.map((h) => h.id));
  const proofIds = [...new Set(r.links.flatMap((l) => l.proof))].filter((id) => !keepHit.has(id));
  const proofOk = new Set(keepHit);
  if (proofIds.length)
    for (const x of await sql.all<{ id: string; text: string; sensitive: number }>(`SELECT id, text, sensitive FROM pg_passages WHERE id IN (${marks(proofIds)})`, ...proofIds)) if (!x.sensitive && !isPrivateText(x.text)) proofOk.add(x.id);
  const okName = (id: string, name: string) => !priv.has(id) && !isPrivateText(name);
  const things = r.things.filter((t) => okName(t.id, t.name));
  const answers = r.answers.filter((a) => okName(a.id, a.name));
  const links = r.links.filter((l) => okName(l.a, l.aName) && okName(l.b, l.bName)).map((l) => ({ ...l, proof: l.proof.filter((id) => proofOk.has(id)) }));
  return { ...r, hits, things, answers, links, covered: r.covered && hits.length > 0, missing: [], timing: { ...r.timing, cloud: Date.now() - t0 } };
}

/**
 * Every node of a person that stays on the phone, and the names of the private things, by the same rule as
 * cloudSafe: marked or read as private, for or about something private, or the same thing as a row that is ("Labetalol", when one
 * of its rows says it is for blood pressure in pregnancy). For what doesn't come from a search: whole lists and group summaries.
 */
export async function privateNodes(sql: Sql, person: string): Promise<{ ids: Set<string>; names: string[] }> {
  const things = await sql.all<{ id: string; name: string; sensitive: number }>("SELECT id, name, sensitive FROM pg_nodes WHERE scope = ? AND layer = 'thing'", person);
  const about = new Set(things.filter((t) => t.sensitive || isPrivateText(t.name)).map((t) => t.id));
  const rows = await sql.all<{ id: string; name: string; sensitive: number; text: string | null; ps: number | null }>(
    "SELECT n.id, n.name, n.sensitive, p.text, p.sensitive AS ps FROM pg_nodes n LEFT JOIN pg_passages p ON p.id = 's:' || n.key || '#0' WHERE n.scope = ? AND n.layer = 'record'",
    person,
  );
  const priv = new Set(rows.filter((r) => r.sensitive || r.ps || isPrivateText(r.name) || isPrivateText(r.text)).map((r) => r.id));
  const edges = await sql.all<{ a: string; rel: string; b: string }>("SELECT a, rel, b FROM pg_edges WHERE scope = ? AND rel IN ('is', 'about', 'for') AND substr(a, 1, 2) = 'r:'", person);
  for (const e of edges) if (about.has(e.b)) priv.add(e.a);
  // A medicine, condition or test whose own rows are all the same thing: one private row makes it private.
  const same = new Set(edges.filter((e) => e.rel === 'is' && priv.has(e.a) && /^r:(medications|conditions|prescriptions|lab_results)/.test(e.a)).map((e) => e.b));
  for (const e of edges) if (e.rel === 'is' && same.has(e.b)) priv.add(e.a);
  for (const id of [...about, ...same]) priv.add(id);
  return { ids: priv, names: things.filter((t) => priv.has(t.id) && t.name.length > 2).map((t) => t.name) };
}

/** The kind of thing a question asks for: "which pharmacy…", "who prescribed…", "what medicine…". */
const KIND_WORDS: [RegExp, string[]][] = [
  [/^(pharmacy|pharmacies|drugstore|farmacia|famasi|fills?|filled)$/, ['pharmacy']],
  [/^(doctor|doctors|physician|prescriber|prescribed|prescribe|provider|medico|doctora|dokte|specialist|gave|give|gives|referred)$/, ['doctor', 'clinic']],
  [/^(allergy|allergies|allergic|alergia|alergica|alergico|aleji)$/, ['allergy']],
  [/^(lab|labs|laboratory|laboratorio)$/, ['lab']],
  [/^(medicine|medicines|medication|medications|meds|pill|pills|drug|drugs|medicina|medicamento|medikaman)$/, ['medicine', 'supplement']],
  [/^(insurance|coverage|seguro|asirans)$/, ['insurance']],
  [/^(clinic|hospital|clinica)$/, ['clinic']],
];
export function askedKind(words: string[]): string[] | null {
  const k = askedKind0(words);
  // "lab results", "lab tests", "blood work": the tests, not the lab.
  if (k?.[0] === 'lab') {
    const i = words.findIndex((w) => /^(lab|labs|laboratory|laboratorio)$/.test(w));
    if (/^(result|results|test|tests|value|values|numbers|resultados)$/.test(words[i + 1] ?? '')) return ['lab_test'];
  }
  return k;
}
function askedKind0(all: string[]): string[] | null {
  // "drug screen", "drug test": a test, not a medicine.
  const words = all.filter((w, i) => !(/^drugs?$/.test(w) && /^(screen|screens|test|tests|testing)$/.test(all[i + 1] ?? '')));
  // The kind word right after which/what/who, else "who", else the first kind word.
  for (let i = 0; i < words.length; i++) {
    if (!/^(which|what|who|whose|que|cual|ki|kisa)$/.test(words[i])) continue;
    for (const w of words.slice(i + 1, i + 3)) for (const [re, kinds] of KIND_WORDS) if (re.test(w)) return kinds;
  }
  if (words.includes('who')) return ['doctor', 'clinic'];
  // A kind of doctor ("what did the ophthalmologist say").
  if (words.some((w) => SPECIALTY.test(w) || w === 'ophthalmologist')) return ['doctor', 'clinic'];
  for (const w of words) for (const [re, kinds] of KIND_WORDS) if (re.test(w)) return kinds;
  return null;
}

/** 0..1: how recent a day is within the last five years. */
const recency = (d: string, today: string) => {
  const days = (Date.parse(today) - Date.parse(d.length === 7 ? `${d}-15` : d.length === 4 ? `${d}-06-30` : d)) / 864e5;
  return Number.isFinite(days) ? Math.max(0, 1 - days / 1826) : 0;
};

/** The first span of the passage that holds one of the words, a little widened, for highlighting. */
export function quoteIn(text: string, words: string[]): string | undefined {
  const low = norm(text);
  for (const w of words.map(norm).filter((x) => x.length >= 2).sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[^a-z0-9]+')}([^a-z0-9]|$)`, 'i');
    const m = re.exec(text.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    if (m && low.includes(w)) {
      const lineStart = text.lastIndexOf('\n', m.index) + 1;
      let lineEnd = text.indexOf('\n', m.index + m[0].length);
      if (lineEnd < 0) lineEnd = text.length;
      return text.slice(lineStart, Math.min(lineEnd, lineStart + 220)).trim();
    }
  }
  return undefined;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTH_RE = new RegExp(`\\b(${[...MONTHS, ...MESES, 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec'].join('|')}) (?:of |de |del )?((?:19|20)\\d\\d)\\b`);
const MONTH_ONLY_RE = new RegExp(`\\b(?:in|from|of|en|de|last) (${[...MONTHS, ...MESES].join('|')})\\b`);
const monthNo = (w: string) => {
  const i = MONTHS.findIndex((m) => m.startsWith(w.slice(0, 3)));
  return i >= 0 ? i + 1 : MESES.indexOf(w) + 1;
};
/** Rows true over a span of time (taken, seen, had), not on one day. */
const SPAN_KINDS = new Set(['medicine', 'supplement', 'pharmacy', 'doctor', 'clinic', 'lab', 'condition', 'allergy', 'coverage', 'insurance', 'prescription']);
/** Question words → the kinds of rows about a thing they ask for ("cost" → its prices and bills). */
const ABOUT_KINDS: [RegExp, string[]][] = [
  [/^(price|prices|cost|costs|pay|paid|copay|precio|costo|pago|cuanto|cuesta|pri|spend)$/, ['price', 'bill']],
  [/^(bill|bills|invoice|owe|charged|factura)$/, ['bill']],
  [/^(refill|refills|rx|prescription|receta|due)$/, ['prescription']],
  [/^(visit|visits|say|said|appointment|note|notes|find|found|cita|consulta|exam|exams)$/, ['visit_summary', 'visit']],
  [/^(order|ordered|request|requested|referral|referred|refer|authorization|denied|approved)$/, ['order']],
];
/** Questions whose answer is often only in a note: what the doctor said, advice, limits, rechecks, why. */
/** Words that give a reason, for "why" questions. */
const REASON = / (because|due to|ran out|run out|missed|gap|cost|afford|expensive|side effects?|stopped|could not|couldnt|porque|debido|se acabo|kout|paske) /;
/** The most passages of one kind before the others (see the repeats step in searchKb). */
const REPEAT_MAX = 2;
/** What makes two passages repeats of each other: a record's first words, or a document title without its dates and numbers. */
function repeatKey(h: KbHit): string {
  // Records are the facts themselves and are never held back; only documents that repeat one template are.
  if (!h.source.startsWith('documents:')) return `r|${h.id}`;
  return `d|${norm(h.title ?? '').replace(/\b\d+\b/g, ' ').replace(/\s+/g, ' ').trim()}`;
}
const NOTE_ASK = /\b(say|said|says|tell(?! me about)|told|advice|advise|instructions?|recheck|repeat|why|limit|limits|allowed|avoid|should|how (?:much|many) \w+ (?:can|should|may) i|diet|foods?|dijo|dijeron|dice|evitar|debo|repetir|por que|poukisa|di|refe|evite)\b/;
const NOTE_GENERIC = /^(doctor|doctors|dr|say|said|says|tell|told|should|visit|visits|time|need|did|day|dia|dijo|di|dokte|they|them)$/;
/** "What replaced…", "switched to", "instead of". */
const REPLACE_ASK = /\b(replac\w*|switch\w*|instead|in place of|changed? (?:it |me |them )?(?:to|over)|cambi\w* (?:a|por)|reemplaz\w*|ranplase|chanje)\b/;
const DOSE_ASK = /\b(dose|dosage|dosis|doz|strength)\b/;
const DOSE_CHANGE = /\b(increase|increased|decrease|decreased|raise|raised|lower|lowered|reduce|reduced|was \d|from \d+(?: \d+)? ?(?:mg|mcg|units?)? to|subio|bajo|aumento|aumentar|cambio)\b/;
/** The reason a medicine row gives ("…, for heart failure (fluid), prescribed by…"). */
const reasonOf = (text: string) => / for ([^,.]+)/.exec(text)?.[1]?.trim().toLowerCase() ?? '';
/** Health words that name a test, procedure or illness ("colonoscopy", "mammogram", "biopsy", "apnea"). */
const HEALTH_WORD = /(oscopy|ogram|ography|ectomy|plasty|otomy|biops|surger|mri|ultrasound|xray|scan|vaccin|syndrome|itis$|osis$|emia$|cancer|tumor|disease|disorder|infection|fracture|apnea|transplant|dialysis|chemo|radiation|pacemaker|stent|implant|psa|pap)/;
/** Kinds of doctor: asking for one nobody in the records is → "not in your records". */
const SPECIALTY = /(^ob$|^obgyn$|dentist|dental|dentista|logist|logo|iatrist|podiatr|chiropract|therapist|surgeon|optometr|dermat|cardio|neuro|ortho|pediatr|gyn|urolog|obstetr|midwife|audiolog)/;

/**
 * One person's meaning-numbers in one block of memory, read from pg_vectors once and kept until they
 * change (kbVectorGen, or a different count), instead of reading every vector on every question.
 * Rows keep the order SQLite gives them, so ties sort exactly as before.
 */
type VecBlock = { refs: string[]; data: Float32Array; off: Int32Array; len: Int32Array };
const vecCache = new WeakMap<Sql, { key: string; block: VecBlock }>();
/** Let go of the in-memory vectors (the app went to the background); they are read again when asked. */
export function forgetVectors(sql: Sql) {
  vecCache.delete(sql);
}
export async function vectorsOf(sql: Sql, person: string, model: string): Promise<VecBlock> {
  const n = (await sql.all<{ n: number }>('SELECT count(*) AS n FROM pg_vectors WHERE scope = ? AND model = ?', person, model))[0]?.n ?? 0;
  const key = `${kbVectorGen.n}|${person}|${model}|${n}`;
  const had = vecCache.get(sql);
  if (had?.key === key) return had.block;
  vecCache.delete(sql);
  const rows = await sql.all<{ ref: string; vec: Uint8Array }>('SELECT ref, vec FROM pg_vectors WHERE scope = ? AND model = ?', person, model);
  const off = new Int32Array(rows.length);
  const len = new Int32Array(rows.length);
  let total = 0;
  for (let i = 0; i < rows.length; i++) {
    off[i] = total;
    len[i] = rows[i].vec.byteLength >> 2;
    total += len[i];
  }
  const data = new Float32Array(total);
  const bytes = new Uint8Array(data.buffer);
  // Copied byte for byte (a blob need not start on a 4-byte boundary).
  for (let i = 0; i < rows.length; i++) bytes.set(rows[i].vec.subarray(0, len[i] << 2), off[i] << 2);
  const block = { refs: rows.map((r) => r.ref), data, off, len };
  vecCache.set(sql, { key, block });
  return block;
}

/** The passages nearest the question: within `within` of the best score, best first, at most `max`. */
export function nearest(b: VecBlock, qv: Float32Array, within: number, max: number): string[] {
  const n = b.refs.length;
  const sc = new Float64Array(n);
  const d = b.data;
  let top = -Infinity;
  for (let r = 0; r < n; r++) {
    const o = b.off[r];
    const m = Math.min(b.len[r], qv.length);
    let s = 0;
    for (let i = 0; i < m; i++) s += d[o + i] * qv[i];
    sc[r] = s;
    if (s > top) top = s;
  }
  if (!n) return [];
  // Only the few near the top are sorted (stable: ties keep their order).
  const near: number[] = [];
  for (let r = 0; r < n; r++) if (sc[r] >= top - within) near.push(r);
  near.sort((x, y) => sc[y] - sc[x]);
  return near.slice(0, max).map((r) => b.refs[r]);
}

/* ---------- other people ---------- */

/** Family words (English, Spanish, Haitian Creole) → the words a record uses for that relative. */
const RELATIVES: [RegExp, string[]][] = [
  [/^(wife|esposa|madanm)$/, ['wife', 'spouse', 'esposa', 'madanm', 'partner']],
  [/^(husband|esposo|marido|mari)$/, ['husband', 'spouse', 'esposo', 'marido', 'mari', 'partner']],
  [/^(spouse|partner|pareja)$/, ['spouse', 'partner', 'wife', 'husband', 'pareja']],
  [/^(mother|mom|mum|mama|mommy|madre|manman)$/, ['mother', 'mom', 'mama', 'madre', 'manman', 'maternal']],
  [/^(father|dad|daddy|papa|padre)$/, ['father', 'dad', 'papa', 'padre', 'paternal']],
  [/^(son|sons|hijo|hijos)$/, ['son', 'hijo']],
  [/^(daughter|daughters|hija|hijas)$/, ['daughter', 'hija']],
  [/^(child|children|kid|kids|pitit)$/, ['child', 'children', 'son', 'daughter', 'kid', 'pitit']],
  [/^(brother|brothers|hermano|hermanos|fre)$/, ['brother', 'hermano', 'fre', 'sibling']],
  [/^(sister|sisters|hermana|hermanas)$/, ['sister', 'hermana', 'sibling']],
  [/^(grandmother|grandma|granny|abuela|grann)$/, ['grandmother', 'grandma', 'abuela', 'grann']],
  [/^(grandfather|grandpa|abuelo|granpapa)$/, ['grandfather', 'grandpa', 'abuelo', 'granpapa']],
  [/^(aunt|tia|matant)$/, ['aunt', 'tia', 'matant']],
  [/^(uncle|tio|tonton)$/, ['uncle', 'tio', 'tonton']],
  [/^(cousin|prima|primo|kouzen)$/, ['cousin', 'primo', 'prima', 'kouzen']],
  [/^(boyfriend|girlfriend|novio|novia|fiance|fiancee)$/, ['boyfriend', 'girlfriend', 'novio', 'novia', 'fiance', 'partner']],
];
const relOf = (w: string) => RELATIVES.find(([re]) => re.test(w))?.[1] ?? null;
const POSSESSIVE = /^(my|our|mi|mis|nuestra|nuestro|nuestras|nuestros)$/;
/** Words a question about someone else may use that say nothing about what is asked. */
const OTHER_STOP = /^(take|takes|taking|took|have|has|had|use|uses|using|on|toma|toman|tiene|pran|genyen|gen|does|do|is|was|were|did)$/;

/**
 * A question about another person: a family word after "my" ("my wife", "mi mamá"), before "mwen"
 * ("madanm mwen"), or someone's name ("Joan's knee", "Is Joan on…" when the records call Joan a relative).
 * Only lines of the records that name that relative and also say what was asked answer it (family history
 * stays family history); otherwise `covered` is false with reason 'other person'. Null: about the owner.
 */
async function otherPerson(sql: Sql, q: KbQuery, nameRows: { name: string }[]): Promise<KbResult | null> {
  const t0 = Date.now();
  const w = toks(q.question);
  let rel: string[] | null = null;
  let at = -1;
  for (let i = 0; i < w.length && !rel; i++) {
    const r = relOf(w[i]) ?? (/s$/.test(w[i]) ? relOf(w[i].slice(0, -1)) : null);
    if (!r) continue;
    // "my wife", "my son's", "mi mamá", "madanm mwen", "pitit gason mwen".
    if ((i > 0 && POSSESSIVE.test(w[i - 1])) || /^(mwen|m)$/.test(w[i + 1] ?? '') || (/^(gason|fi)$/.test(w[i + 1] ?? '') && /^(mwen|m)$/.test(w[i + 2] ?? ''))) {
      rel = r;
      at = i;
    }
  }
  let named: string | null = null;
  if (!rel) {
    // Someone's name: "Joan's …", or a capitalized name the records call a relative ("wife Joan").
    const caps = [...q.question.matchAll(/(^|[^A-Za-z.])([A-Z][a-z]{2,})(['’]s)?\b/g)].filter((m) => (m.index ?? 0) > 0 || !!m[3]);
    if (!caps.length) return null;
    const owner = await sql.all<{ name: string }>("SELECT name FROM pg_nodes WHERE scope = ? AND layer = 'thing' AND kind = 'person'", q.person);
    const mine = new Set([...owner, ...nameRows].flatMap((r) => toks(r.name)));
    for (const m of caps) {
      const x = norm(m[2]);
      const before = q.question.slice(Math.max(0, (m.index ?? 0) - 5), m.index ?? 0);
      // "What's my kidney number" is not about a person called What.
      if (/^(what|who|where|when|how|that|there|here|it|he|she|let|today|everything|nothing)$/.test(x)) continue;
      if (mine.has(x) || /\bdr\.?\s*$/i.test(before) || KNOWN_WORDS.has(x) || BRANDS[x] || isKnownPhrase(x) || MONTH_WORDS.has(x) || x.length < 3) continue;
      if (m[3]) {
        named = x;
        break;
      }
      // A bare name: another person only when the records name them next to a family word.
      const ps = await sql.all<{ text: string }>('SELECT p.text FROM pg_fts f JOIN pg_passages p ON p.id = f.ref WHERE pg_fts MATCH ? AND f.scope = ? LIMIT 20', `"${x}"`, q.person);
      const fam = RELATIVES.flatMap(([, v]) => v);
      const nearFamily = (l: string) => {
        const t = ` ${norm(l)} `;
        return t.includes(` ${x} `) && fam.some((f) => t.includes(` ${f} `));
      };
      if (ps.some((p) => p.text.split('\n').some(nearFamily))) {
        named = x;
        break;
      }
    }
    if (!named) return null;
  }
  const who = [...(rel ?? []), ...(named ? [named] : [])];
  // What is asked about them: the other words, widened ("blood thinner" → warfarin, apixaban…).
  const asked = w.filter((x, i) => i !== at && !STOP.has(x) && !TIME.test(x) && !OTHER_STOP.test(x) && !POSSESSIVE.test(x) && !/^(mwen|m|gason|fi)$/.test(x) && !who.includes(x) && x !== named && !relOf(x) && !(x.endsWith('s') && relOf(x.slice(0, -1))));
  const pairs = asked.slice(0, -1).map((x, i) => `${x} ${asked[i + 1]}`).filter((x) => isKnownPhrase(x));
  const askedAll = [...new Set([...asked, ...pairs].flatMap((x) => [x, ...sameAs(x), ...(BRANDS[x] ? [BRANDS[x]] : [])]).map(norm))].filter((x) => x.length >= 3);
  const found: string[] = [];
  if (askedAll.length) {
    const answersAsked = (l: string) => {
      const t = ` ${norm(l)} `;
      return who.some((x) => t.includes(` ${x} `)) && askedAll.some((x) => t.includes(` ${x} `));
    };
    const match = who.map((x) => `"${x}"`).join(' OR ');
    const ps = await sql.all<{ id: string; text: string }>('SELECT p.id, p.text FROM pg_fts f JOIN pg_passages p ON p.id = f.ref WHERE pg_fts MATCH ? AND f.scope = ? ORDER BY bm25(pg_fts) LIMIT 60', match, q.person);
    for (const p of ps)
      if (p.text.split(/\n|(?<=\.)\s/).some(answersAsked)) found.push(p.id);
  }
  const hits = found.length ? (await hitsOf(sql, q.person, found, askedAll)).slice(0, q.k ?? 12) : [];
  const covered = hits.length > 0;
  return { hits, things: [], links: [], answers: [], covered, ...(covered ? {} : { reason: 'other person' as const }), missing: covered ? [] : asked, fixed: {}, timing: { total: Date.now() - t0 } };
}

/** Passages as hits, in the order given. */
async function hitsOf(sql: Sql, person: string, ids: string[], words: string[]): Promise<KbHit[]> {
  if (!ids.length) return [];
  const rows = await sql.all<{ id: string; text: string; page: number | null; pos_start: number; pos_end: number; sensitive: number; ref: string; title: string; kind: string; on_date: string | null }>(
    `SELECT p.id, p.text, p.page, p.pos_start, p.pos_end, p.sensitive, s.key AS ref, s.name AS title, ${SRC_KIND} AS kind, COALESCE(p.on_date, s.first_on) AS on_date
       FROM pg_passages p JOIN pg_nodes s ON s.id = p.source_node WHERE p.scope = ? AND p.id IN (${ids.map(() => '?').join(',')})`,
    person,
    ...ids,
  );
  const by = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id, i) => {
    const r = by.get(id);
    return r ? [{ id, source: r.ref, title: r.title, kind: r.kind, date: r.on_date, page: r.page, start: r.pos_start, end: r.pos_end, text: r.text, score: 1 / (i + 1), why: ['words' as const], sensitive: !!r.sensitive, quote: quoteIn(r.text, words) }] : [];
  });
}
const MONTH_WORDS = new Set(['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);
