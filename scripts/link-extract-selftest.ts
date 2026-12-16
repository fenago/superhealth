/**
 * Links read from visit notes (graph-db-v3.md §6c, lane WP7c): src/lib/health-graph/extract-links.ts and the
 * generic grounding in src/lib/pocket-graph/ground. Synthetic notes only (scripts/link-extract-testset).
 *
 *   bun scripts/link-extract-selftest.ts
 *       no model needed, < 2 s: grounding units, privacy (cloud never sees a private line), cache, the low-priority
 *       job (stops when busy, at the limit, on Stop), an oracle model plus made-up links (all must be dropped), and
 *       the recorded Gemma answers (recorded.json) replayed through grounding, with the floors.
 *   READER_BENCH_MODEL=gemma4-e4b READER_BENCH_URL=http://127.0.0.1:9379/v1 bun scripts/link-extract-selftest.ts
 *       also asks the local Gemma 4 on every note, scores it, and saves its answers to recorded.json.
 *
 * Floors (after grounding): precision ≥ 0.9, zero health-meaning links kept, zero links across notes (every
 * kept end is a thing of that note or the note itself). Recall is reported, with a low floor that catches breakage.
 */
import { NOTES, type L, type TestNote } from './link-extract-testset/notes';
import { localModel } from './reader-testset/local-model';
import {
  PROMPT_REV,
  LINK_SYSTEM,
  REL_CUES,
  cacheKey,
  emptyCounts,
  extractLinks,
  groundAnswer,
  linkPrompt,
  memoryCache,
  parseLinks,
  runLinkJob,
  skipReason,
  withoutSensitive,
  type FoundLink,
  type LinkCounts,
  type NotePassage,
} from '@/lib/health-graph/extract-links';
import { HEALTH_MEANING_RELS, healthSchema } from '@/lib/health-graph/schema';
import { groundLink, cueIn, sentenceAround, nameIn as coreNameIn, fold as coreFold, findQuote } from '@/lib/pocket-graph/ground';
import { fold as readerFold, findQuote as readerFindQuote, nameIn as readerNameIn } from '@/lib/reader/ground';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readFileSync, writeFileSync, existsSync } = require('node:fs') as {
  readFileSync(p: string, enc: 'utf8'): string;
  writeFileSync(p: string, data: string): void;
  existsSync(p: string): boolean;
};

declare const process: { env: Record<string, string | undefined>; exit(code: number): never };
const T0 = performance.now();
let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => (c ? pass++ : fails.push(m));
const RECORDED = new URL('./link-extract-testset/recorded.json', import.meta.url).pathname;

const passageOf = (n: TestNote): NotePassage => ({ id: `p:${n.id}`, h: `h:${n.id}`, text: n.text, sensitive: !!n.sensitive, source: { key: 'note', kind: 'visit_summary' } });
const k = (l: L | FoundLink) => (Array.isArray(l) ? l.join('|') : `${l.a_key}|${l.rel}|${l.b_key}`);
/** The sentence that names the item and says the relation (what a careful model would quote). */
const sentenceWith = (text: string, names: readonly string[], rel: string) => {
  let first = '';
  for (const n of names) {
    const low = text.toLowerCase();
    for (let i = low.indexOf(n.toLowerCase()); i >= 0; i = low.indexOf(n.toLowerCase(), i + 1)) {
      const sn = sentenceAround(text, i, i + n.length).text.trim();
      first ||= sn;
      if (cueIn(sn, REL_CUES[rel].cues)) return sn;
    }
  }
  return first || text;
};

// ---------- 1. generic grounding ----------

ok(readerFold === coreFold && readerFindQuote === findQuote, 'reader/ground re-exports the pocket-graph functions (one copy)');
ok(readerNameIn('Hemoglobin A1c test', 'HEMOGLOBIN A1C 7.4') && !readerNameIn('Glucose serum', 'serum potassium 4.1'), 'reader nameIn keeps its stop words (serum, test)');
ok(coreNameIn('metformin', 'Started metformin 500 mg') && !coreNameIn('metformin', 'Started lisinopril'), 'core nameIn works without the app stop words');
ok(cueIn('Se inició insulina', ['inici*']) === 'inici*' && cueIn('Started it', ['start*']) && !cueIn('restart', ['start*']), 'cueIn: word starts, accents off, not inside a word');
ok(cueIn('it is not for that', ['not for']) === 'not for' && !cueIn('notfor', ['not for']), 'cueIn: phrases as whole words');
const s1 = 'Visit today. Started metformin 500 mg for diabetes. Recheck A1c 7.4 in 3 months.';
ok(sentenceAround(s1, s1.indexOf('metformin'), s1.indexOf('metformin') + 3).text === ' Started metformin 500 mg for diabetes', 'sentenceAround: one sentence');
ok(sentenceAround(s1, s1.indexOf('A1c'), s1.indexOf('A1c') + 3).text.includes('7.4 in 3 months'), 'sentenceAround: a decimal point does not end a sentence');
const gl = (quote: string, a: string[] | 'source', b: string[] | 'source', rel: string) =>
  groundLink({ text: s1, quote, a: a === 'source' ? 'source' : { names: a }, b: b === 'source' ? 'source' : { names: b }, cue: REL_CUES[rel] });
ok(gl('Started metformin 500 mg for diabetes', ['metformin'], ['diabetes'], 'for').ok, 'groundLink keeps a stated link');
ok(gl('Started metfornin 5OO mg for diabetes', ['metformin'], ['diabetes'], 'for').ok, 'groundLink forgives scan slips in the quote');
ok(!gl('Started metformin 500 mg for diabetes', ['metformin'], ['diabetes'], 'stopped at').ok, 'groundLink: no cue, no link');
const r1 = gl('Patient started on warfarin', ['warfarin'], 'source', 'started at');
ok(!r1.ok && r1.reason === 'no-quote', 'groundLink: a quote not on the text is dropped');
const r2 = gl('Started metformin 500 mg for diabetes', ['metformin'], ['hypertension'], 'for');
ok(!r2.ok && r2.reason === 'no-b', 'groundLink: an end not named in the sentence is dropped');
const r3 = groundLink({ text: 'Metformin is not for weight loss.', quote: 'Metformin is not for weight loss', a: { names: ['metformin'] }, b: { names: ['weight loss'] }, cue: REL_CUES.for });
ok(!r3.ok && r3.reason === 'denied', 'groundLink: a denied link ("not for") is dropped');
ok(groundLink({ text: s1, quote: 'Recheck A1c 7.4 in 3 months', a: 'source', b: { names: ['A1c'] }, cue: REL_CUES.ordered }).ok, 'groundLink: "this visit" needs no name');

// ---------- 2. parsing, eligibility, privacy ----------

ok(parseLinks('```json\n{"links":[{"a":"x","rel":"For","b":"y","quote":"q"}]}\n```')?.[0]?.rel === 'for', 'parseLinks: fenced JSON, rel folded');
ok(parseLinks('[{"a":"x","rel":"for","b":"y","quote":"q"}]')?.length === 1, 'parseLinks: a bare array');
ok(parseLinks('I think metformin is for diabetes.') === null, 'parseLinks: prose is not JSON');
const n1 = NOTES[0];
const p1 = passageOf(n1);
ok(skipReason(p1, n1.things, { cloud: false }) === null, 'a visit note is read');
ok(skipReason({ ...p1, source: { key: 'r', kind: 'lab_report' } }, n1.things, { cloud: false }) === 'not-a-note', 'lab reports are never read (the readers own them)');
ok(skipReason(p1, n1.things, { cloud: true }, false) === 'no-notes-consent', 'cloud without the notes consent: skipped');
const priv = NOTES.find((n) => n.sensitive)!;
ok(skipReason(passageOf(priv), priv.things, { cloud: true }, true) === 'private', 'cloud: a private passage is never sent');
ok(!withoutSensitive('Started metformin.\nHIV test ordered.\nPrEP started.').match(/HIV|PrEP/) && withoutSensitive('Started metformin.\nHIV test ordered.').includes('metformin'), 'withoutSensitive drops only private lines');

const sent: string[] = [];
const spy = async (_s: string, user: string) => {
  sent.push(user);
  return '{"links":[]}';
};
const mixed: NotePassage = { ...p1, id: 'p:mixed', h: 'h:mixed', text: 'Started metformin for diabetes.\nHIV screen ordered.' };
await extractLinks(mixed, [...n1.things, { key: 'lab:hiv', kind: 'lab_test', name: 'HIV screen', names: ['HIV screen'] }], { ask: spy, model: 'cloud-x', cloud: true, notesConsent: true, scope: 'rosa', run_id: 'r1' });
ok(sent.length === 1 && !/HIV/i.test(sent[0]), 'cloud: the private line and the private thing are not in what is sent');
await extractLinks(passageOf(priv), priv.things, { ask: spy, model: 'cloud-x', cloud: true, notesConsent: true, scope: 'rosa', run_id: 'r1' });
ok(sent.length === 1, 'cloud: a private note is never asked at all');
ok(skipReason(passageOf(priv), priv.things, { cloud: true, hideSensitive: false }, true) === null, 'cloud the person let see sensitive results (sensitive-cloud.ts): the private note is read');
await extractLinks(mixed, [...n1.things, { key: 'lab:hiv', kind: 'lab_test', name: 'HIV screen', names: ['HIV screen'] }], { ask: spy, model: 'cloud-x', cloud: true, hideSensitive: false, notesConsent: true, scope: 'rosa', run_id: 'r1' });
ok(sent.length === 2 && /HIV/.test(sent[1]), 'cloud with the opt-in: nothing is stripped');
ok(skipReason(passageOf(priv), priv.things, { cloud: false }) === null, 'Gemma on the phone reads private notes');

// ---------- 3. oracle model + made-up links: grounding keeps the true ones, drops every invention ----------

const oracle = (n: TestNote) => {
  const nameOf = (key: string) => (key === 'note' ? 'THIS VISIT' : n.things.find((t) => t.key === key)!.name);
  const namesOf = (key: string) => (key === 'note' ? [] : n.things.find((t) => t.key === key)!.names);
  const links = n.want.map(([a, rel, b]) => ({ a: nameOf(a), rel, b: nameOf(b), quote: sentenceWith(n.text, a === 'note' ? namesOf(b) : namesOf(a), rel) }));
  const t0 = n.things[0];
  const t1 = n.things[1] ?? n.things[0];
  const lies = [
    { a: t0.name, rel: 'started at', b: 'THIS VISIT', quote: `Patient was started on ${t0.name} 20 mg yesterday by another clinic` }, // not on the text
    { a: 'warfarin', rel: 'for', b: t1.name, quote: n.text.slice(0, 40) }, // not an item of the note
    { a: t0.name, rel: 'interacts with', b: t1.name, quote: n.text.slice(0, 40) }, // health meaning: never from the AI
    { a: t0.name, rel: 'prescribed by', b: t1.name, quote: n.text.slice(0, 40) }, // not an AI rel
  ];
  return JSON.stringify({ links: [...links, ...lies] });
};
// Negated or discussed links, as a model that reads too eagerly would give them (all must be dropped).
const EAGER: Record<string, { a: string; rel: string; b: string; quote: string }[]> = {
  'n04-not-for-weight': [
    { a: 'metformin', rel: 'for', b: 'weight loss', quote: 'Metformin is not for weight loss and we did not start it' },
    { a: 'metformin', rel: 'started at', b: 'THIS VISIT', quote: 'we did not start it' },
  ],
  'n06-es-diarrea': [{ a: 'sitagliptin', rel: 'started at', b: 'THIS VISIT', quote: 'No se inició sitagliptina' }],
  'n09-no-changes': [{ a: 'metformin', rel: 'started at', b: 'THIS VISIT', quote: 'Continue metformin and lisinopril' }],
  'n10-stopped-last-year': [{ a: 'aspirin', rel: 'stopped at', b: 'THIS VISIT', quote: 'Aspirin 81 mg was stopped by cardiology last year' }],
  'n14-not-needed': [{ a: 'THIS VISIT', rel: 'ordered', b: 'lipid panel', quote: 'Lipid panel not needed today' }],
  'n16-declined': [{ a: 'atorvastatin', rel: 'started at', b: 'THIS VISIT', quote: 'Will consider starting atorvastatin next visit' }],
  'n18-es-presion': [{ a: 'THIS VISIT', rel: 'ordered', b: 'panel metabólico', quote: 'No es necesario repetir el panel metabólico' }],
};

type Score = { tp: number; fp: number; fn: number; wrong: string[]; missed: string[]; counts: LinkCounts; crossNote: number; health: number };
function score(answers: Record<string, string>): Score {
  const c = healthSchema('throw');
  const s: Score = { tp: 0, fp: 0, fn: 0, wrong: [], missed: [], counts: emptyCounts(), crossNote: 0, health: 0 };
  for (const n of NOTES) {
    const raw = answers[n.id];
    if (raw == null) continue;
    const g = groundAnswer(raw, n.text, n.things, { key: 'note', kind: 'visit_summary' }, c);
    for (const key of Object.keys(s.counts) as (keyof LinkCounts)[]) s.counts[key] += g.counts[key];
    const want = new Set(n.want.map(k));
    const okSet = new Set((n.ok ?? []).map(k));
    const mine = new Set(['note', ...n.things.map((t) => t.key)]);
    const got = new Set(g.links.map(k));
    for (const l of g.links) {
      if (!mine.has(l.a_key) || !mine.has(l.b_key)) s.crossNote++;
      if (HEALTH_MEANING_RELS.includes(l.rel)) s.health++;
      if (want.has(k(l))) s.tp++;
      else if (!okSet.has(k(l))) {
        s.fp++;
        s.wrong.push(`${n.id}: ${k(l)} — "${l.quote}"`);
      }
    }
    for (const w of n.want)
      if (!got.has(k(w))) {
        s.fn++;
        s.missed.push(`${n.id}: ${k(w)}`);
      }
  }
  return s;
}
const prec = (s: Score) => (s.tp + s.fp ? s.tp / (s.tp + s.fp) : 1);
const rec = (s: Score) => (s.tp + s.fn ? s.tp / (s.tp + s.fn) : 1);
const show = (name: string, s: Score) => {
  const c = s.counts;
  const dropped = c['no-quote'] + c['no-a'] + c['no-b'] + c['no-cue'] + c.denied + c.unknownEnd + c.relNotAllowed + c.healthMeaning;
  console.log(
    `${name}: precision ${prec(s).toFixed(2)}, recall ${rec(s).toFixed(2)} (${s.tp} right, ${s.fp} wrong, ${s.fn} missed); proposed ${c.proposed}, kept ${c.kept}, dropped ${dropped} ` +
      `(no quote ${c['no-quote']}, end not named ${c['no-a'] + c['no-b']}, no cue ${c['no-cue']}, denied ${c.denied}, unknown item ${c.unknownEnd}, rel not allowed ${c.relNotAllowed}, health-meaning ${c.healthMeaning}), bad JSON ${c.badJson}`,
  );
  for (const w of s.wrong) console.log(`   wrong  ${w}`);
  if (process.env.LINK_VERBOSE) for (const m of s.missed) console.log(`   missed ${m}`);
};

const oracleAnswers = Object.fromEntries(NOTES.map((n) => [n.id, oracle(n)]));
const os = score(oracleAnswers);
ok(prec(os) === 1 && rec(os) === 1, `oracle: every stated link survives grounding, every invention is dropped (p ${prec(os).toFixed(2)} r ${rec(os).toFixed(2)}; missed ${os.missed}; wrong ${os.wrong})`);
const wantN = NOTES.reduce((a, n) => a + n.want.length, 0);
ok(os.counts.kept === wantN && os.counts.unknownEnd >= NOTES.length && os.counts.healthMeaning === NOTES.length && os.counts['no-quote'] + os.counts.relNotAllowed >= 2 * NOTES.length, `oracle: invented quotes, items, health-meaning and wrong rels are all dropped and counted (${JSON.stringify(os.counts)})`);
const eager = score(Object.fromEntries(Object.entries(EAGER).map(([id, links]) => [id, JSON.stringify({ links })])));
ok(eager.tp === 0 && eager.fp === 0 && eager.counts.kept === 0, `negated and discussed links are all dropped (${eager.wrong})`);
ok(eager.counts.denied + eager.counts['no-cue'] === eager.counts.proposed, `…as denied or with no word for it (${eager.counts.denied} denied, ${eager.counts['no-cue']} no cue, of ${eager.counts.proposed})`);

// ---------- 4. suggestions, cache, the low-priority job ----------

let asks = 0;
const oracleAsk = async (_s: string, user: string) => {
  asks++;
  const n = NOTES.find((x) => user.includes(x.text))!;
  return oracle(n);
};
const cache = memoryCache();
const deps = { ask: oracleAsk, model: 'gemma4-e4b', cloud: false, scope: 'rosa', run_id: 'run-7', cache, now: () => 5 };
const e1 = await extractLinks(p1, n1.things, deps);
ok(e1.suggestions.length === 3 && e1.suggestions.every((s) => s.origin === `ai:gemma4-e4b@${PROMPT_REV}` && s.run_id === 'run-7' && s.passage_id === p1.id && s.scope === 'rosa' && s.quote.length > 5), 'suggestions carry origin ai:<model>@<rev>, run, passage, quote');
const c = healthSchema('throw');
const kindOfKey = (key: string) => (key === 'note' ? 'visit_summary' : n1.things.find((t) => t.key === key)!.kind);
ok(e1.suggestions.every((s) => c.aiRels(kindOfKey(s.a_key), kindOfKey(s.b_key)).includes(s.rel)), 'every suggestion is a rel the schema lets the AI suggest');
const e2 = await extractLinks(p1, n1.things, deps);
ok(asks === 1 && e2.counts.cached === 1 && JSON.stringify(e2.suggestions.map((s) => s.id)) === JSON.stringify(e1.suggestions.map((s) => s.id)), 'cache: the same passage is never asked again; suggestion ids are stable');
await extractLinks({ ...p1, h: 'h:changed' }, n1.things, deps);
ok(asks === 2, 'cache: a changed passage is asked again');
ok(cacheKey(p1, n1.things, { model: 'a', cloud: false }) !== cacheKey(p1, n1.things, { model: 'b', cloud: false }), 'cache key follows the model');

const items = NOTES.filter((n) => !n.sensitive).map((n) => ({ passage: passageOf(n), things: n.things }));
asks = 0;
const all = await runLinkJob(items, { ...deps, cache: memoryCache(), limit: 100 });
ok(all.stopped === 'done' && all.done === items.length && asks === items.length - 0, `job: reads every note (${all.done}/${items.length}, asked ${asks})`);
asks = 0;
const lim = await runLinkJob(items, { ...deps, cache: memoryCache() });
ok(lim.stopped === 'done' || (lim.stopped === 'limit' && asks === 20), `job: at most 20 AI calls per idle window (${asks})`);
let calls = 0;
const busyRun = await runLinkJob(items, { ...deps, cache: memoryCache(), busy: () => ++calls > 2 });
ok(busyRun.stopped === 'busy' && busyRun.done === 2, `job: stops as soon as the person uses the AI (${busyRun.stopped}, ${busyRun.done})`);
const stopping = async () => {
  throw Object.assign(new Error('Stopped.'), { code: 'stopped' });
};
const stoppedRun = await runLinkJob(items, { ...deps, ask: stopping, cache: memoryCache() });
ok(stoppedRun.stopped === 'ai-stopped' && stoppedRun.done === 0, 'job: a stopped AI call ends the run quietly');
const ac = new AbortController();
ac.abort();
ok((await runLinkJob(items, { ...deps, cache: memoryCache(), signal: ac.signal })).stopped === 'aborted', 'job: Stop before it starts');
ok(LINK_SYSTEM.length + linkPrompt(n1.text, n1.things, ['for', 'ordered']).length < 3000, 'the prompt is small (fits Gemma on the phone)');

// ---------- 5. Gemma: recorded answers (always) and a live run (with a local model) ----------

type Recorded = { model: string; prompt_rev: string; at: string; answers: Record<string, string>; ms: Record<string, number> };
const floors = (name: string, s: Score) => {
  ok(prec(s) >= 0.9, `${name}: precision after grounding ≥ 0.9 (${prec(s).toFixed(2)})`);
  ok(s.health === 0 && s.counts.kept >= 0, `${name}: zero health-meaning links kept`);
  ok(s.crossNote === 0, `${name}: zero links across notes`);
  ok(rec(s) >= 0.5, `${name}: recall ≥ 0.5 (${rec(s).toFixed(2)}; reported, low floor)`);
};
const lm = await localModel();
if ('ask' in lm) {
  const answers: Record<string, string> = {};
  const ms: Record<string, number> = {};
  const rels = (n: TestNote) => [...new Set(n.things.flatMap((a) => [...n.things.flatMap((b) => c.aiRels(a.kind, b.kind)), ...c.aiRels(a.kind, 'visit_summary'), ...c.aiRels('visit_summary', a.kind)]))].filter((r) => REL_CUES[r]).sort();
  for (const n of NOTES) {
    const t = performance.now();
    answers[n.id] = await lm.ask(LINK_SYSTEM, linkPrompt(n.text, n.things, rels(n)));
    ms[n.id] = Math.round(performance.now() - t);
  }
  const rec0: Recorded = { model: lm.model, prompt_rev: PROMPT_REV, at: new Date().toISOString().slice(0, 10), answers, ms };
  writeFileSync(RECORDED, JSON.stringify(rec0, null, 1) + '\n');
  const live = score(answers);
  const times = Object.values(ms).sort((a, b) => a - b);
  show(`live ${lm.model}`, live);
  console.log(`   time per note: median ${times[Math.floor(times.length / 2)]} ms, max ${times[times.length - 1]} ms (saved to recorded.json)`);
  floors(`live ${lm.model}`, live);
} else console.log(`live Gemma: skipped (${lm.skip})`);

if (existsSync(RECORDED)) {
  const r = JSON.parse(readFileSync(RECORDED, 'utf8')) as Recorded;
  if (r.prompt_rev !== PROMPT_REV) console.log(`recorded.json is for prompt ${r.prompt_rev}, not ${PROMPT_REV}: re-record with a local model`);
  ok(r.prompt_rev === PROMPT_REV, 'recorded answers match the prompt revision');
  ok(NOTES.every((n) => typeof r.answers[n.id] === 'string'), 'recorded answers cover every note');
  const s = score(r.answers);
  show(`recorded ${r.model} (${r.at})`, s);
  floors(`recorded ${r.model}`, s);
} else ok(false, 'recorded.json exists (run once with a local model)');

const ms = Math.round(performance.now() - T0);
console.log(`link-extract-selftest: ${pass} passed, ${fails.length} failed (${ms} ms)`);
for (const f of fails) console.log('✗', f);
process.exit(fails.length ? 1 : 0);
