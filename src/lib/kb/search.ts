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
import { canon, fixSpelling, isKnownPhrase, norm, sameAs, toks, BRANDS } from './vocab';
import { kbVectorGen, type Sql } from './store';
import type { KbEmbedder } from './write';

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
};
export type KbThingHit = { id: string; kind: string; name: string; state: string; first_on: string | null; last_on: string | null; matched: string };
export type KbLinkHit = { a: string; aName: string; rel: string; b: string; bName: string; until: string | null; confidence: number; proof: string[] };
export type KbResult = { hits: KbHit[]; things: KbThingHit[]; links: KbLinkHit[]; /** Things of the kind asked for, reached by links (which pharmacy: the pharmacy). */ answers: { id: string; kind: string; name: string }[]; covered: boolean; missing: string[]; fixed: Record<string, string>; timing: Record<string, number> };

export type KbQuery = { person: string; question: string; today: string; cloud?: boolean; embedder?: KbEmbedder | null; k?: number };

const STOP = new Set(
  (
    'a an and are as at be been being by can could did do does doing for from had has have how i if in into is it its me my mine of on or our should so than that the their them then there these they this those to too up was we were what when where which who whom why will with would you your ' +
    'about any anything all ever get got give tell show find know need want please list much many some file record records on there here also still just now current currently today' +
    ' cual cuales que como cuando donde quien mi mis el la los las un una de del en es fue y o por para con se lo le me tengo tiene' +
    ' ki kisa kote kile mwen m nan pou yo li se te ak sou'
  ).split(' '),
);
/** Words that only say "when", handled by the time rules, not searched. */
const TIME = /^(last|latest|recent|most|newest|first|earliest|since|before|after|ago|now|current|currently|today|ultimo|ultima|denye|year|years|month|months)$/;
const RRF_K = 60;
/** At most this many of the first hits are kept for the parts of a multi-step question or a trend. */
const PIN_MAX = 6;

export async function searchKb(sql: Sql, q: KbQuery): Promise<KbResult> {
  const t0 = Date.now();
  const timing: Record<string, number> = {};
  const k = q.k ?? 12;
  const raw = toks(q.question);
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
  const answers: { id: string; kind: string; name: string }[] = [];

  // Names of this person's things.
  const nameRows = await sql.all<{ thing_id: string; name: string }>('SELECT thing_id, name FROM kb_names WHERE person_id = ?', q.person);
  const names = new Map<string, Set<string>>();
  for (const r of nameRows) names.set(r.name, new Set([...(names.get(r.name) ?? []), r.thing_id]));
  const own = [...new Set(nameRows.flatMap((r) => r.name.split(' ')).filter((w) => w.length >= 5))];

  // Spelling: fix words that are not known and not in the person's names.
  const fixed: Record<string, string> = {};
  const words = raw.map((w) => {
    if (STOP.has(w) || /\d/.test(w) || names.has(w)) return w;
    const f = fixSpelling(w, own);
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
    const ks = await sql.all<{ id: string; kind: string }>(`SELECT id, kind FROM kb_things WHERE person_id = ? AND state <> 'mentioned' AND id IN (${[...part.keys()].map(() => '?').join(',')})`, q.person, ...part.keys());
    for (const { id, kind } of ks) {
      const p = part.get(id)!;
      if (p.one ? !['symptom', 'condition'].includes(kind) : !['medicine', 'supplement'].includes(kind)) continue;
      if (p.idx.some((i) => used.has(i) && ![...matched.entries()].some(([x, ph]) => ph === p.idx.map((j) => words[j]).join(' ') && x !== id))) continue;
      matched.set(id, p.idx.map((j) => words[j]).join(' '));
    }
    for (const p of part.values()) if ([...matched.values()].includes(p.idx.map((j) => words[j]).join(' '))) p.idx.forEach((i) => used.add(i));
  }
  const thingRows = matched.size
    ? await sql.all<{ id: string; kind: string; name: string; state: string; first_on: string | null; last_on: string | null }>(`SELECT id, kind, name, state, first_on, last_on FROM kb_things WHERE person_id = ? AND id IN (${[...matched.keys()].map(() => '?').join(',')})`, q.person, ...matched.keys())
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
      `SELECT s.id || '#0' AS pid, r.on_date, s.ended, s.kind, r.role, r.thing_id, p.text FROM kb_records r CROSS JOIN kb_sources s ON s.ref = r.ref AND s.person_id = r.person_id JOIN kb_passages p ON p.id = s.id || '#0'
        WHERE r.person_id = ? AND r.thing_id IN (${marks}) ORDER BY r.on_date DESC, r.ref, r.thing_id LIMIT 400`,
      q.person,
      ...ids,
    );
    ment = await sql.all<{ pid: string; on_date: string | null; text: string }>(
      // The 200 newest document passages naming them, picked from the mentions' own index, then their words.
      `SELECT x.pid, x.on_date, p.text FROM (
         SELECT m.passage_id AS pid, m.day AS on_date, m.thing_id AS t FROM kb_mentions m
          WHERE m.thing_id IN (${marks}) AND m.doc = 1 AND m.person_id = ? ORDER BY m.day DESC, m.thing_id, m.passage_id LIMIT 200
       ) x JOIN kb_passages p ON p.id = x.pid ORDER BY x.on_date DESC, x.t, x.pid`,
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
    const rows = await sql.all<{ ref: string }>('SELECT ref FROM kb_fts WHERE kb_fts MATCH ? AND person = ? ORDER BY bm25(kb_fts) LIMIT 60', match, q.person);
    lists.push({ name: 'words', ids: rows.map((r) => r.ref) });
    // A question word that nothing has (not as a word, not as a thing): "colonoscopy".
    for (const ph of phrases) {
      const alts = [ph, ...sameAs(ph)].map((t) => `"${norm(t)}"`).join(' OR ');
      const has = await sql.all<{ n: number }>(`SELECT count(*) AS n FROM (SELECT 1 FROM kb_fts WHERE kb_fts MATCH ? AND person = ? LIMIT 1)`, alts, q.person);
      if (!has[0]?.n) missing.push(ph);
    }
    for (const w of content) {
      if (w.length < 3 || [...matched.values(), ...phrases].some((m) => m.split(' ').includes(w))) continue;
      const alts = [w, ...sameAs(w), BRANDS[w] ?? ''].filter(Boolean).map((t) => `"${norm(t)}"`).join(' OR ');
      const has = await sql.all<{ n: number }>(`SELECT count(*) AS n FROM (SELECT 1 FROM kb_fts WHERE kb_fts MATCH ? AND person = ? LIMIT 1)`, alts, q.person);
      if (!has[0]?.n) missing.push(w);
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
        `SELECT id, a, rel, b, valid_until, confidence, weight FROM kb_links WHERE person_id = ? AND a IN (${m}) ${cond}
         UNION SELECT id, a, rel, b, valid_until, confidence, weight FROM kb_links WHERE person_id = ? AND b IN (${m}) ${cond} LIMIT 4000`,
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
      for (const t of await sql.all<{ id: string; name: string; kind: string }>(`SELECT id, name, kind FROM kb_things WHERE id IN (${allIds.map(() => '?').join(',')})`, ...allIds)) {
        nameOf.set(t.id, t.name);
        kindOf.set(t.id, t.kind);
      }
    const proofIds: string[] = [];
    const asked: { id: string; score: number; proof: string[] }[] = [];
    for (const r of rows) {
      const proof = (await sql.all<{ passage_id: string }>('SELECT passage_id FROM kb_proof WHERE link_id = ? LIMIT 3', r.id)).map((x) => x.passage_id);
      const ended = !!r.valid_until && r.valid_until < q.today;
      links.push({ a: r.a, aName: nameOf.get(r.a) ?? r.a, rel: r.rel, b: r.b, bName: nameOf.get(r.b) ?? r.b, until: r.valid_until, confidence: r.confidence, proof });
      // Two steps out only when the question asks about more than the named things ("which pharmacy").
      // Asking which pharmacy or doctor, with no year: what is true now (an ended link's proof stays out).
      if (!((wantCurrent || (wantKind && !years.length)) && ended) && (r.depth === 0 || extra)) proofIds.push(...proof);
      // The kind of thing asked for ("which pharmacy", "who prescribed"): things of that kind on these links.
      for (const end of [r.a, r.b])
        if (wantKind && wantKind.includes(kindOf.get(end) ?? '') && !ids.includes(end) && r.rel !== 'mentioned with')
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
        const own = await sql.all<{ pid: string }>("SELECT s.id || '#0' AS pid FROM kb_records r JOIN kb_sources s ON s.ref = r.ref AND s.person_id = r.person_id WHERE r.thing_id = ? AND r.role = 'own' ORDER BY (s.ended IS NULL) DESC, r.on_date DESC LIMIT 2", id);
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
      `SELECT id, kind, name, state, first_on, last_on FROM kb_things WHERE person_id = ? AND kind IN (${m}) AND state <> 'mentioned'`,
      q.person,
      ...wantKind,
    );
    type R = { thing_id: string; pid: string; on_date: string | null; ended: string | null; kind: string; text: string };
    const recs = ts.length
      ? await sql.all<R>(
          `SELECT r.thing_id, s.id || '#0' AS pid, r.on_date, s.ended, s.kind, p.text FROM kb_records r CROSS JOIN kb_sources s ON s.ref = r.ref AND s.person_id = r.person_id JOIN kb_passages p ON p.id = s.id || '#0'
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
    const says = (id: string) => qualAll.some((w) => textOf(id).includes(` ${w} `));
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
        `SELECT s.id || '#0' AS pid, r.on_date, s.ended, s.kind FROM kb_records r CROSS JOIN kb_sources s ON s.ref = r.ref AND s.person_id = r.person_id
          WHERE r.person_id = ? AND r.role = 'about' AND r.thing_id IN (${order.map(() => '?').join(',')}) ORDER BY r.on_date ${wantFirst ? 'ASC' : 'DESC'}, r.ref, r.thing_id LIMIT 1000`,
        q.person,
        ...order.map((t) => t.id),
      );
      const fit = ab.filter((r) => wantKinds.has(r.kind) && inTimeRow(r.kind, r.on_date, r.ended) && (!r.on_date || r.on_date <= q.today || wantNext));
      if (fit.length) lists.push({ name: 'thing', ids: [...new Set(fit.map((r) => r.pid))], weight: 2 });
    }
    else if (period) inTimeFound = false;
    answers.push(...order.map((t) => ({ id: t.id, kind: t.kind, name: t.name })));
  }
  // 5. Multi-step questions and trends. Fusion favors passages found many ways (a bill that names the
  // doctor and the medicine), which can push out the very rows a multi-step answer needs. So, after the
  // ranking, each part the question asks (who, where, why, when, what it costs, which medicine) and each
  // named thing keeps a place in the first few hits, and a trend keeps its oldest, newest, highest,
  // lowest and middle values. `pins` are groups of passage ids, one group per part: the group's passage
  // the ranking already put near the top, else its first, goes first (at most PIN_MAX), then the rest.
  const pins: string[][] = [];
  const qn = norm(q.question);
  const ROLE = Object.fromEntries(Object.entries(ROLE_RE).map(([r, re]) => [r, re.test(qn)])) as Record<keyof typeof ROLE_RE, boolean>;
  // "Who fills it" asks where, not who (unless who is asked again: "who prescribed them").
  if (/\bwho (fills?|filled|sends?|ships?)\b/.test(qn) && !/\b(prescribed|prescribes|prescriber|ordered|which doctor|what doctor)\b/.test(qn)) ROLE.who = false;
  const ROLE_KINDS: Record<string, string[]> = { who: ['doctor', 'clinic'], where: ['pharmacy', 'lab', 'clinic'], why: ['condition', 'symptom', 'allergy'], med: ['medicine', 'supplement'] };
  const stopAsked = /\b(stop|stopped|quit|deje|dejar|switch|switched|instead)\b/.test(qn);
  const firstAsked = wantFirst || /\b(started|start|began|begin|empece|primera|primer)\b/.test(qn);
  type T = KbThingHit;
  const isMed = (t: T) => t.kind === 'medicine' || t.kind === 'supplement';
  const medFirst = (t: T) => (isMed(t) ? 0 : 1);
  const subjects: T[] = real.filter((t) => t.kind !== 'lab_test' && t.kind !== 'vital').sort((a, b) => medFirst(a) - medFirst(b));
  // "The medicine I take for cholesterol": "cholesterol" named the test and the topic, but the condition
  // with that word is what holds the medicines.
  if (ROLE.med && !subjects.some(isMed) && content.length) {
    const words = new Set(content);
    const have = new Set(subjects.map((t) => t.id));
    for (const c of await sql.all<Omit<T, 'matched'>>("SELECT id, kind, name, state, first_on, last_on FROM kb_things WHERE person_id = ? AND kind IN ('condition', 'symptom') AND state <> 'mentioned'", q.person))
      if (!have.has(c.id) && toks(c.name).some((w) => w.length >= 5 && words.has(w))) subjects.push({ ...c, matched: '' });
  }
  // Of two named medicines, the one whose own row has the question's other words ("controller inhaler").
  const saysExtra = (id: string) => recs.some((r) => r.thing_id === id && r.role === 'own' && hasExtra(r.text));
  subjects.sort((a, b) => medFirst(a) - medFirst(b) || Number(saysExtra(b.id)) - Number(saysExtra(a.id)));
  const subjKinds = new Set(subjects.map((t) => t.kind));
  // "What did Dr. Patel change": a change asked of a doctor or a clinic is about their visits.
  if (!subjKinds.has('doctor') && !subjKinds.has('clinic')) ROLE.visit = false;
  const asked = (Object.keys(ROLE) as (keyof typeof ROLE_RE)[]).filter((r) => ROLE[r]);
  // Multi-step: two parts asked, or one part that is not the named thing itself ("who prescribed Januvia").
  // (The kind that counts is the main named thing's: "Allergy: Lisinopril" does not answer why lisinopril stopped.)
  const multi = subjects.length > 0 && asked.length > 0 && (asked.length >= 2 || asked.some((r) => !(ROLE_KINDS[r] ?? []).includes(subjects[0].kind)));
  if (multi) {
    // A condition or symptom with a medicine part ("the medicine for my blood pressure", "which medicine
    // was causing my cough"): the medicines for it (or named with it) are what the rest is about.
    let chain = subjects;
    const conds = subjects.filter((t) => t.kind === 'condition' || t.kind === 'symptom');
    if (!subjects.some(isMed) && conds.length && (ROLE.med || ROLE.who || ROLE.where || ROLE.cost)) {
      const m = conds.map(() => '?').join(',');
      const fl = await sql.all<{ a: string; valid_until: string | null }>(`SELECT a, valid_until FROM kb_links WHERE person_id = ? AND rel = 'for' AND b IN (${m}) ORDER BY (valid_until IS NULL) DESC, confidence DESC`, q.person, ...conds.map((c) => c.id));
      let meds = fl.filter((l) => history || years.length || l.valid_until == null).map((l) => l.a);
      // No "for" link: the medicines named in the condition's own rows ("Dry cough … from lisinopril").
      if (!meds.length)
        meds = (
          await sql.all<{ thing_id: string }>(
            `SELECT DISTINCT m.thing_id FROM kb_records r CROSS JOIN kb_sources s ON s.ref = r.ref AND s.person_id = r.person_id JOIN kb_mentions m ON m.passage_id = s.id || '#0' JOIN kb_things t ON t.id = m.thing_id
              WHERE r.person_id = ? AND r.role = 'own' AND r.thing_id IN (${m}) AND t.kind IN ('medicine', 'supplement')`,
            q.person,
            ...conds.map((c) => c.id),
          )
        ).map((x) => x.thing_id);
      if (meds.length) {
        const ts = await sql.all<Omit<T, 'matched'>>(`SELECT id, kind, name, state, first_on, last_on FROM kb_things WHERE id IN (${meds.map(() => '?').join(',')})`, ...meds);
        chain = [...meds.map((id) => ts.find((t) => t.id === id)).filter((t): t is Omit<T, 'matched'> => !!t).slice(0, 3).map((t) => ({ ...t, matched: '' })), ...conds];
      }
    }
    const chainIds = chain.map((t) => t.id);
    const mk = chainIds.map(() => '?').join(',');
    // Links of these things, and the own rows of everything at their other end.
    const ls = await sql.all<{ a: string; rel: string; b: string; valid_until: string | null; confidence: number }>(
      `SELECT a, rel, b, valid_until, confidence FROM kb_links WHERE person_id = ? AND rel NOT IN ('mentioned with', 'about') AND (a IN (${mk}) OR b IN (${mk}))`,
      q.person,
      ...chainIds,
      ...chainIds,
    );
    const ends = [...new Set(ls.flatMap((l) => [l.a, l.b]))];
    const all = [...new Set([...ends, ...chainIds])];
    const kinds = new Map((await sql.all<{ id: string; kind: string }>(`SELECT id, kind FROM kb_things WHERE id IN (${all.map(() => '?').join(',')})`, ...all)).map((t) => [t.id, t.kind]));
    type O = { thing_id: string; pid: string; on_date: string | null; ended: string | null; kind: string; role: string; text: string };
    const rows = await sql.all<O>(
      `SELECT r.thing_id, s.id || '#0' AS pid, r.on_date, s.ended, s.kind, r.role, p.text FROM kb_records r CROSS JOIN kb_sources s ON s.ref = r.ref AND s.person_id = r.person_id JOIN kb_passages p ON p.id = s.id || '#0'
        WHERE r.person_id = ? AND r.thing_id IN (${all.map(() => '?').join(',')}) ORDER BY r.on_date DESC, r.ref LIMIT 1500`,
      q.person,
      ...all,
    );
    const ownOf = (id: string) => {
      const os = rows.filter((r) => r.thing_id === id && r.role === 'own' && !(wantCurrent && r.ended != null));
      // The row still true first, unless the question looks back.
      return history ? os : [...os.filter((r) => r.ended == null), ...os.filter((r) => r.ended != null)];
    };
    const ended = (l: { valid_until: string | null }) => !!l.valid_until && l.valid_until < q.today;
    // The things of these kinds at the other end of a link: links of the main thing first, then links of
    // the part's own kind ("filled at" for where), then the link still true (the first one, when the
    // question asks who first prescribed it).
    const REL: Record<string, string[]> = { who: ['prescribed by', 'ordered by'], where: ['filled at', 'tested at'], why: ['for'] };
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
    // The visit when a medicine started (or stopped, when asked): the visit note of that day says why.
    const names = new Map<string, string[]>();
    for (const r of nameRows) names.set(r.thing_id, [...(names.get(r.thing_id) ?? []), r.name]);
    let visit: { pid: string; doctor: string; day: string } | null = null;
    const med = chain.find(isMed);
    if (med && (ROLE.why || ROLE.when || ROLE.who || stopAsked)) {
      const os = rows.filter((r) => r.thing_id === med.id && r.role === 'own' && r.on_date);
      const day = stopAsked ? os.map((r) => r.ended).filter((d): d is string => !!d).sort()[0] : os.map((r) => r.on_date!).sort()[0];
      if (day && day.length >= 7) {
        const at = Date.parse(day.length === 7 ? `${day}-15` : day);
        const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
        const vs = await sql.all<{ pid: string; thing_id: string; on_date: string; text: string }>(
          `SELECT s.id || '#0' AS pid, r.thing_id, r.on_date, p.text FROM kb_records r CROSS JOIN kb_sources s ON s.ref = r.ref AND s.person_id = r.person_id JOIN kb_passages p ON p.id = s.id || '#0'
            WHERE r.person_id = ? AND r.role = 'about' AND s.kind = 'visit_summary' AND r.on_date BETWEEN ? AND ? LIMIT 50`,
          q.person,
          iso(at - 21 * 864e5),
          iso(at + 21 * 864e5),
        );
        const said = (t: string) => (names.get(med.id) ?? [med.name]).some((n) => ` ${norm(t)} `.includes(` ${norm(n)} `));
        const best = vs.sort((x, y) => Number(said(y.text)) - Number(said(x.text)) || Math.abs(Date.parse(x.on_date) - at) - Math.abs(Date.parse(y.on_date) - at))[0];
        if (best && said(best.text)) visit = { pid: best.pid, doctor: best.thing_id, day: best.on_date };
      }
    }
    // Words that are neither the named things nor the parts asked ("why was my Lantus order delayed"):
    // the why is about them, not about what the medicine is for.
    const otherWords = extraWords.filter((w) => !/^(start|started|starting|stop|stopped|first|instead|why|when|who|which|doctor|medicine|deje|primera)$/.test(w) && !Object.values(ROLE_RE).some((re) => re.test(w)));
    const first = (id: string | undefined) => (id ? ownOf(id).map((r) => r.pid) : []);
    // Each part, in the order the question asks it.
    const order = asked.slice().sort((x, y) => qn.search(ROLE_RE[x]) - qn.search(ROLE_RE[y]));
    for (const r of order) {
      if (r === 'who') {
        const docs = across(ROLE_KINDS.who, REL.who);
        const ids = stopAsked && visit ? [visit.doctor, ...docs] : visit && firstAsked && !docs.length ? [visit.doctor] : docs;
        if (ids.length) pins.push(first(ids[0]));
        if (visit && stopAsked) pins.push([visit.pid]);
      } else if (r === 'where') {
        const ids = across(ROLE_KINDS.where, REL.where);
        if (ids.length) pins.push(first(ids[0]));
      } else if (r === 'why') {
        // Why it stopped: the visit that stopped it and its own row (with the reason); else what it is for.
        if (stopAsked && visit) pins.push(first(med?.id), [visit.pid]);
        else if (!otherWords.length) {
          const ids = across(ROLE_KINDS.why, REL.why);
          if (ids.length) pins.push(first(ids[0]));
          if (visit) pins.push([visit.pid]);
        }
      } else if (r === 'when') {
        // "When is my next refill due": its prescription or order, the one still open first.
        if (wantNext || /\bdue\b/.test(qn)) {
          const due = rows.filter((x) => chain.some((t) => t.id === x.thing_id && isMed(t)) && x.role === 'about' && (x.kind === 'prescription' || x.kind === 'order') && x.ended == null);
          if (due.length) pins.push(due.map((x) => x.pid));
        }
        // The named thing's own row holds its dates ("when did I stop lisinopril"); the visit says more.
        for (const t of chain.slice(0, 2)) pins.push(first(t.id));
        if (visit && (firstAsked || stopAsked)) pins.push([visit.pid]);
      } else if (r === 'med') {
        for (const t of chain.filter(isMed).slice(0, 2)) pins.push(first(t.id));
        // "What did they start instead": the medicine started the day this one stopped.
        if (stopAsked && visit) {
          const day = visit.day;
          const st = await sql.all<{ pid: string }>(
            `SELECT s.id || '#0' AS pid FROM kb_records r CROSS JOIN kb_sources s ON s.ref = r.ref AND s.person_id = r.person_id JOIN kb_things t ON t.id = r.thing_id
              WHERE r.person_id = ? AND r.role = 'own' AND r.on_date = ? AND t.kind IN ('medicine', 'supplement') AND r.thing_id <> ? LIMIT 3`,
            q.person,
            day,
            med!.id,
          );
          if (st.length) pins.push(st.map((x) => x.pid));
        }
      } else if (r === 'cost') {
        // Its prices or bills, the ones with the question's other words first; two for a visit's bills.
        for (const t of chain.slice(0, 3)) {
          const ps = rows.filter((x) => x.thing_id === t.id && x.role === 'about' && (x.kind === 'price' || x.kind === 'bill') && x.ended == null && within(x.on_date));
          const best = [...ps.filter((x) => hasExtra(x.text)), ...ps.filter((x) => !hasExtra(x.text))].map((x) => x.pid);
          if (best.length) pins.push(best);
          if (best.length > 1 && !isMed(t)) pins.push(best.slice(1));
        }
      }
      if (r === 'visit' || r === 'med' || r === 'when') {
        // A doctor's or a clinic's visit (the first, when asked; else the newest in the asked time), and
        // the medicines its note names, each by its row nearest that day.
        for (const t of chain.filter((t) => t.kind === 'doctor' || t.kind === 'clinic').slice(0, 1)) {
          const vs = rows.filter((x) => x.thing_id === t.id && x.role === 'about' && x.kind === 'visit_summary' && within(x.on_date)).sort((a, b) => ((a.on_date ?? '') < (b.on_date ?? '') ? -1 : 1));
          const v = wantFirst ? vs[0] : vs[vs.length - 1];
          if (!v) continue;
          pins.push([v.pid]);
          const named = await sql.all<{ thing_id: string }>("SELECT m.thing_id FROM kb_mentions m JOIN kb_things t ON t.id = m.thing_id WHERE m.passage_id = ? AND m.person_id = ? AND t.kind IN ('medicine', 'supplement')", v.pid, q.person);
          const own = named.length
            ? await sql.all<{ thing_id: string; pid: string; on_date: string | null }>(
                `SELECT r.thing_id, s.id || '#0' AS pid, r.on_date FROM kb_records r CROSS JOIN kb_sources s ON s.ref = r.ref AND s.person_id = r.person_id WHERE r.person_id = ? AND r.role = 'own' AND r.thing_id IN (${named.map(() => '?').join(',')})`,
                q.person,
                ...named.map((x) => x.thing_id),
              )
            : [];
          const at = Date.parse(v.on_date ?? q.today);
          const dist = (d: string | null) => (d ? Math.abs(Date.parse(d.length === 7 ? `${d}-15` : d) - at) : 9e15);
          for (const m of named.slice(0, 2)) pins.push(own.filter((o) => o.thing_id === m.thing_id).sort((a, b) => dist(a.on_date) - dist(b.on_date)).map((o) => o.pid));
          // Medicines this doctor or clinic gave.
          for (const id of across(['medicine', 'supplement']).slice(0, 1)) pins.push(first(id));
        }
      }
    }
    // Rows about them of the kinds the words ask for ("Rx number" → its prescription, "bill" → its bills).
    const wantAbout = new Set(raw.flatMap((w) => ABOUT_KINDS.find(([re]) => re.test(w))?.[1] ?? []));
    for (const t of chain.slice(0, 2)) {
      const ab = rows.filter((x) => x.thing_id === t.id && x.role === 'about' && wantAbout.has(x.kind) && x.ended == null && within(x.on_date));
      if (ab.length) pins.push([...ab.filter((x) => hasExtra(x.text)), ...ab.filter((x) => !hasExtra(x.text))].map((x) => x.pid));
    }
    // The named things themselves (the medicine, the condition) after the parts asked.
    for (const t of chain.slice(0, 3)) pins.push(first(t.id));
  }

  // The kind asked is the kind named ("what blood pressure medicine do I take now" names losartan
  // through its class): those things' own rows, the ones true at the asked time.
  if (!multi && wantKind && !wantTrend && real.some((t) => wantKind.includes(t.kind))) {
    for (const t of real.filter((t) => wantKind.includes(t.kind)).slice(0, 3)) {
      // (A stopped one only when the question looks back or names a time.)
      const os = recs.filter((r) => r.thing_id === t.id && r.role === 'own' && inTimeRow(r.kind, r.on_date, r.ended) && (r.ended == null || ((history || !!period) && !wantCurrent)));
      if (os.length) pins.push(os.map((r) => r.pid));
    }
  }
  // A trend ("how has my A1c changed since 2022"): the series' newest and oldest values in the asked
  // time, the newest and oldest documents that show it, its highest and lowest, then evenly spaced
  // middle values. "First under 7": the first value past the line. "Highest": the highest.
  const series = real.filter((t) => t.kind === 'lab_test' || t.kind === 'vital');
  const extreme = /\b(highest|lowest|peak|max|maximum|minimum|mas alto|mas bajo)\b/.exec(qn);
  // (A line only with a time asked: "what do I do if my sugar goes under 70" is not about a date.)
  const line = wantFirst || /\b(when|cuando)\b/.test(qn) ? /\b(under|below|less than|over|above|more than|menos de|mas de)\s+(\d+(?:\.\d+)?)\b/.exec(qn) : null;
  if (!multi && series.length && beforeAnchor) {
    const before = recs.filter((r) => r.role === 'own' && series.some((t) => t.id === r.thing_id) && r.on_date && r.on_date < anchor!).sort((a, b) => (a.on_date! < b.on_date! ? 1 : -1));
    if (before.length) pins.push([before[0].pid], recs.filter((r) => r.thing_id === startMed!.id && r.role === 'own').map((r) => r.pid));
  } else if (!multi && series.length && (wantTrend || extreme || line)) {
    const sIds = new Set(series.map((t) => t.id));
    let every = recs.filter((r) => r.role === 'own' && sIds.has(r.thing_id) && r.on_date);
    // "A1c at the VA": the rows that also say VA, or else the rows of the days that place has a report.
    if (extraWords.length && every.some((r) => hasExtra(r.text))) every = every.filter((r) => hasExtra(r.text));
    else if (extraWords.length) {
      const places = (await sql.all<{ id: string; name: string }>("SELECT id, name FROM kb_things WHERE person_id = ? AND kind IN ('lab', 'clinic', 'doctor', 'pharmacy')", q.person)).filter((t) => hasExtra(t.name));
      if (places.length) {
        const days = new Set((await sql.all<{ on_date: string }>(`SELECT DISTINCT on_date FROM kb_records WHERE person_id = ? AND thing_id IN (${places.map(() => '?').join(',')}) AND on_date IS NOT NULL`, q.person, ...places.map((t) => t.id))).map((d) => d.on_date));
        if (every.some((r) => days.has(r.on_date!))) every = every.filter((r) => days.has(r.on_date!));
      }
    }
    every.sort((a, b) => (a.on_date! < b.on_date! ? -1 : a.on_date! > b.on_date! ? 1 : 0));
    const rs = every.filter((r) => inTimeRow(r.kind, r.on_date, r.ended));
    const val = (r: R) => Number(/:\s*(-?\d+(?:\.\d+)?)/.exec(r.text)?.[1] ?? NaN);
    const byVal = rs.filter((r) => Number.isFinite(val(r))).sort((a, b) => val(a) - val(b));
    if (line) {
      const n = Number(line[2]);
      const below = /under|below|less|menos/.test(line[1]);
      const past = rs.filter((r) => (below ? val(r) < n : val(r) > n));
      if (past.length) pins.push([(wantFirst ? past[0] : past[past.length - 1]).pid]);
    } else if (extreme && !wantTrend) {
      const hi = /highest|peak|max|alto/.test(extreme[1]);
      if (byVal.length) pins.push([(hi ? byVal[byVal.length - 1] : byVal[0]).pid]);
    } else if (rs.length >= 2) {
      pins.push([rs[rs.length - 1].pid]);
      // "Since I started losartan": the last value before it, then the first after it.
      const before = anchor ? every.filter((r) => r.on_date! < anchor) : [];
      if (before.length) pins.push([before[before.length - 1].pid]);
      pins.push([rs[0].pid]);
      let ds = ment.filter((m) => m.on_date && within(m.on_date));
      if (extraWords.length && ds.some((m) => hasExtra(m.text))) ds = ds.filter((m) => hasExtra(m.text));
      else if (extraWords.length) {
        // "Home blood pressure readings": passages with the other words and a name of the series ("Home
        // BP log"), even when the series' name in them was too short to be found as a mention.
        const alt = (ws: string[]) => [...new Set(ws.flatMap((w) => [w, ...sameAs(w)]).map(norm).filter((w) => w.length >= 2))].map((w) => `"${w}"`).join(' OR ');
        const nm = series.flatMap((t) => [t.name, t.matched]);
        const found = await sql.all<{ pid: string; on_date: string | null; text: string }>(
          `SELECT f.ref AS pid, COALESCE(p.on_date, s.on_date) AS on_date, p.text FROM kb_fts f JOIN kb_passages p ON p.id = f.ref JOIN kb_sources s ON s.id = p.source_id WHERE kb_fts MATCH ? AND f.person = ? LIMIT 200`,
          `(${alt(extraWords)}) AND (${alt(nm)})`,
          q.person,
        );
        if (found.length) ds = found.filter((m) => m.on_date && within(m.on_date));
      }
      ds = [...ds].sort((a, b) => (a.on_date! < b.on_date! ? -1 : 1));
      if (ds.length) pins.push([ds[ds.length - 1].pid], [ds[0].pid]);
      if (byVal.length) pins.push([byVal[byVal.length - 1].pid], [byVal[0].pid]);
      for (const f of [1 / 3, 2 / 3]) pins.push([rs[Math.round(f * (rs.length - 1))].pid]);
    }
    if (startMed) pins.push(recs.filter((r) => r.thing_id === startMed.id && r.role === 'own').map((r) => r.pid));
  }
  timing.graph = Date.now() - t0;

  // Fuse: reciprocal rank fusion over every list.
  const score = new Map<string, number>();
  const why = new Map<string, Set<KbHit['why'][number]>>();
  for (const l of lists)
    l.ids.forEach((id, rank) => {
      score.set(id, (score.get(id) ?? 0) + (l.weight ?? 1) / (RRF_K + rank + 1));
      why.set(id, new Set([...(why.get(id) ?? []), l.name]));
    });
  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, Math.max(k * 4, 40));
  if (!ranked.length) timing.total = Date.now() - t0;
  if (!ranked.length) return { hits: [], things, links, answers, covered: false, missing: content.length ? content : raw, fixed, timing };
  // The pinned passages (at most five tried per part) are read too, even when fusion ranked them low.
  const pinIds = [...new Set(pins.flatMap((g) => g.slice(0, 8)))].filter((id) => !score.has(id) || !ranked.some(([x]) => x === id));
  const ids = [...ranked.map(([id]) => id), ...pinIds];
  const rows = await sql.all<{ id: string; text: string; page: number | null; pos_start: number; pos_end: number; sensitive: number; ref: string; title: string; kind: string; on_date: string | null; ended: string | null }>(
    `SELECT p.id, p.text, p.page, p.pos_start, p.pos_end, p.sensitive, s.ref, s.title, s.kind, COALESCE(p.on_date, s.on_date) AS on_date, s.ended
       FROM kb_passages p JOIN kb_sources s ON s.id = p.source_id
      WHERE p.person_id = ? AND p.id IN (${ids.map(() => '?').join(',')})`,
    q.person,
    ...ids,
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  let hits: KbHit[] = [];
  for (const [id, s] of [...ranked, ...pinIds.map((id) => [id, score.get(id) ?? 0] as [string, number])]) {
    const r = byId.get(id);
    if (!r) continue;
    if (q.cloud && r.sensitive) continue;
    let sc = s;
    // "Now": a stopped medicine or a doctor they no longer see sinks; without "now" it still comes after
    // what is true, unless the question looks back ("why did I stop", "in 2022").
    if (r.ended != null) sc *= wantCurrent ? 0.15 : !history && !period ? 0.5 : 1;
    // The asked time: rows in it first.
    if (period) sc *= inTimeRow(r.kind, r.on_date, r.ended) ? 1.5 : 0.5;
    // "Last" / "latest": among records, newer first.
    // Newer records first among equals, more so when "last" or "latest" is asked.
    if (r.on_date && !period) sc *= wantFirst ? 1 + 0.15 * (1 - recency(r.on_date, q.today)) : 1 + (wantNewest ? 0.15 : 0.04) * recency(r.on_date, q.today);
    hits.push({ id, source: r.ref, title: r.title, kind: r.kind, date: r.on_date, page: r.page, start: r.pos_start, end: r.pos_end, text: r.text, score: sc, why: [...(why.get(id) ?? [])], sensitive: !!r.sensitive, quote: quoteIn(r.text, [...terms, ...things.map((t) => t.matched)]) });
  }
  hits.sort((a, b) => b.score - a.score);
  if (pins.length) {
    // Each part's first usable passage goes first, in the order of the parts; then the rest by score.
    // A part already answered near the top keeps the passage ranking chose for it ("what did I pay for
    // losartan": the price it ranked first, not the newest price).
    const at = new Map(hits.map((h, i) => [h.id, i]));
    const byHit = new Map(hits.map((h) => [h.id, h]));
    const placed = new Set<KbHit>();
    for (const g of pins) {
      if (placed.size >= PIN_MAX) break;
      const cands = g.slice(0, 8).map((id) => byHit.get(id)).filter((x): x is KbHit => !!x && !placed.has(x));
      const near = cands.filter((x) => at.get(x.id)! < k).sort((a, b) => at.get(a.id)! - at.get(b.id)!);
      const h = near[0] ?? cands[0];
      if (h) placed.add(h);
    }
    hits = [...placed, ...hits.filter((h) => !placed.has(h))];
  }
  hits = hits.slice(0, k);
  // Covered: a named thing, or passages found by words or meaning for every content word.
  // An asked time with nothing in it ("my A1c in 2019") is not covered.
  if (period && !inTimeFound && !hits.some((h) => within(h.date))) missing.push(inMonth ?? inYear ?? since ?? '');
  const covered = hits.length > 0 && (real.length > 0 || missing.length < Math.max(1, content.length)) && !(period && missing.includes(inMonth ?? inYear ?? since ?? ''));
  timing.total = Date.now() - t0;
  return { hits, things, links, answers, covered, missing: q.cloud ? [] : missing, fixed, timing };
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
function askedKind0(words: string[]): string[] | null {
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
/** The parts of a multi-step question: who, where, why, when, what it costs, which medicine. */
const ROLE_RE = {
  who: /\b(who|whom|whose|quien|ki|prescribed|prescribes|prescriber|receto|recetaron|ordered|mando)\b|\b(which|what|que|cual) (doctor|medico|doctora|dokte|provider)\b/,
  where: /\b(where|donde|kote|pharmacy|farmacia|famasi|fills?|filled|sends?|ships?)\b|\bcome from\b/,
  why: /\b(why|reason|causing|caused)\b|\bpor que\b|\bpara que\b|\bfor what\b/,
  when: /\b(when|cuando|due)\b/,
  cost: /\b(cost|costs|pay|paid|price|prices|owe|cuesta|precio|copay)\b|\b(how much|cuanto)\b(?!.*\b(take|taking|took|units?|dose|unidades|tomo|weigh)\b)/,
  med: /\b(medicine|medicines|medication|medications|meds|drugs?|instead|medicina|medicamento)\b/,
  visit: /\b(change|changed|changes|cambio|cambiaron)\b/,
};
/** Kinds of doctor: asking for one nobody in the records is → "not in your records". */
const SPECIALTY = /(dentist|dental|dentista|logist|logo|iatrist|podiatr|chiropract|therapist|surgeon|optometr|dermat|cardio|neuro|ortho|pediatr|gyn|urolog|obstetr|midwife|audiolog)/;

/**
 * One person's meaning-numbers in one block of memory, read from kb_vectors once and kept until they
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
  const n = (await sql.all<{ n: number }>('SELECT count(*) AS n FROM kb_vectors WHERE person_id = ? AND model = ?', person, model))[0]?.n ?? 0;
  const key = `${kbVectorGen.n}|${person}|${model}|${n}`;
  const had = vecCache.get(sql);
  if (had?.key === key) return had.block;
  vecCache.delete(sql);
  const rows = await sql.all<{ ref: string; vec: Uint8Array }>('SELECT ref, vec FROM kb_vectors WHERE person_id = ? AND model = ?', person, model);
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
