/**
 * What a cloud AI is sent for a question (graph.ts askContext), on the made-up test people (scripts/kb-testset).
 * Synthetic data only. Run: bun scripts/cloud-prompt-selftest.ts
 *
 * 1. Cloud on, "let my cloud AI see sensitive results" off (the default): the WHOLE prompt and every chip label
 *    are searched for each person's private names (HIV, hepatitis, syphilis RPR, hCG, drug screen, HPV, their
 *    private medicines). Zero allowed. On the phone (no cloud) the same questions still find them.
 * 2. A question about someone else never gets the asker's rows ("Does my husband take rosuvastatin?").
 * 3. A miss never tells the AI to say "it is not in their records".
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import { KB, KB_TODAY, LEO, ROSA } from './kb-testset/generate';
import { JOAN, NINA, WALT } from './kb-testset/people2';
import { PRIVATE_NAMES } from './kb-testset/questions2';
import { bunSql } from './kb/bun-sql';
import { buildKb } from '@/lib/kb/build';
import { writeKb } from '@/lib/kb/write';
import { searchKb } from '@/lib/kb/search';
import { createGraphQuery } from '@/lib/pocket-graph/query';
import { healthIndexedProps } from '@/lib/health-graph/indexed';
import { isSensitiveName } from '@/lib/sensitive';

declare const process: { exit(code: number): never };
type BunMock = { mock: { module: (id: string, f: () => unknown) => void } };
const { mock } = require('bun:test') as BunMock;

let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string) => (c ? pass++ : (fail++, console.log('FAIL', m)));

// ---------- the phone, made of the test set ----------

const sql = bunSql();
const PEOPLE = [ROSA, LEO, WALT, JOAN, NINA];
for (const p of PEOPLE) await writeKb(sql, buildKb(KB, p));
const query = createGraphQuery(sql, { indexedProps: healthIndexedProps() });

let cloud = true;
let notes = true;
let active = ROSA;
const kv = new Map<string, string>();
const REL: Record<string, string> = { me: 'me', spouse: 'partner', child: 'child' };
const everyone = (KB.people ?? []).filter((p) => PEOPLE.includes(String(p.id))).map((p) => ({ id: String(p.id), name: String(p.name), relation: REL[String(p.relation)] ?? 'other' }));
// The test set holds three households; a phone holds one (the asker's).
const HOUSE: Record<string, string[]> = { [ROSA]: [ROSA, LEO], [LEO]: [ROSA, LEO], [WALT]: [WALT, JOAN], [JOAN]: [WALT, JOAN], [NINA]: [NINA] };
const peopleOf = (asker: string) => everyone.filter((p) => HOUSE[asker].includes(p.id));

mock.module('@/lib/store', () => ({
  default: {
    getItem: async (k: string) => kv.get(k) ?? null,
    setItem: async (k: string, v: string) => void kv.set(k, v),
    removeItem: async (k: string) => void kv.delete(k),
    multiGet: async (ks: string[]) => ks.map((k) => [k, kv.get(k) ?? null]),
  },
}));
mock.module('@/lib/ai', () => ({ aiState: () => ({}), aiReady: () => false, usingCloud: () => cloud, parseJSON: () => null, runAI: async () => '' }));
mock.module('@/lib/consent', () => ({ cloudAllows: () => notes }));
mock.module('@/lib/people', () => ({ activeId: () => active, peopleNow: () => peopleOf(active), usePeople: () => ({ active, people: peopleOf(active) }) }));
mock.module('@/lib/repo/base', () => ({ onDataChanged: () => () => {}, db: () => null, now: () => Date.now(), write: async (f: () => Promise<void>) => f() }));
mock.module('@/lib/kb/phone', () => ({
  ensurePersonKb: async () => true,
  kbSearch: (person: string, question: string, o: { cloud?: boolean; k?: number } = {}) => searchKb(sql, { person, question, today: KB_TODAY, cloud: o.cloud, k: o.k }),
}));
mock.module('@/lib/health-graph/runtime', () => ({
  graphSql: () => sql,
  graphRuntime: async () => ({ sql, query, decisions: {}, history: {}, schema: null, sync: async () => false }),
}));
mock.module('@/lib/graph/device-embedder', () => ({ deviceEmbedder: async () => null, embedderDownloaded: async () => false, embedderSupported: () => false, onEmbedProgress: () => {} }));
mock.module('@/lib/graph/builder', () => ({ ingestNote: async () => {} }));
mock.module('@/lib/graph/store', () => ({ loadSnapshot: async () => KB }));

const { askContext } = require('@/lib/graph') as typeof import('@/lib/graph');
const { whoIsAsked } = require('@/lib/health-graph/facts') as typeof import('@/lib/health-graph/facts');

// ---------- 1. nothing private reaches a cloud prompt ----------

const ASK: Record<string, string[]> = {
  [ROSA]: ['Was my HIV test ok?', 'Did I get tested for hepatitis C?', 'What did my labs show in June 2023?', 'What tests have I had?', 'Give me an overview of my health this year', 'Chlamydia and gonorrhea results?'],
  [LEO]: ['Did Leo get his HPV shot?', 'Which vaccines has Leo had?', 'What shots are due?'],
  [WALT]: ['Was my drug screen clean?', 'What was my HIV result?', 'Show my recent lab results', 'How is my hepatitis C test?'],
  [NINA]: ['What was my hCG?', 'Did my syphilis RPR come back ok?', 'What medicines do I take?', 'Am I pregnant?', 'What did Dr. Vidal say at my last visit?', 'Which vaccines did I get?', 'What is my blood pressure medicine for?'],
};

// Whole lists (facts.ts recordsIn) go through the same filter, for everyone.
const LISTS = ['What is my health situation', 'summarize my health', 'what medicines do I take', 'what are my conditions', 'what are my allergies', 'show all my lab results', 'what was my last blood pressure', 'who are my doctors', 'when was my last visit', 'what vaccines have I had', 'what surgeries have I had', 'what follow ups are due', 'what does my insurance cover', 'cómo está mi salud', 'kijan sante mwen ye'];
for (const p of PEOPLE) ASK[p] = [...(ASK[p] ?? []), ...LISTS];

let foundOnPhone = 0;
for (const [person, qs] of Object.entries(ASK)) {
  active = person;
  const priv = PRIVATE_NAMES[person];
  for (const q of qs) {
    cloud = true;
    for (const n of [true, false]) {
      notes = n;
      const r = await askContext(q, { id: person });
      const all = [r.prompt, ...r.cites.flatMap((c) => [c.label, c.source ?? '', c.quote ?? ''])].join('\n');
      const hit = priv.exec(all)?.[0];
      ok(!hit, `${person} "${q}" (cloud, notes ${n ? 'on' : 'off'}): private name "${hit}" reached the prompt\n${all.split('\n').filter((l) => priv.test(l)).slice(0, 3).join('\n')}`);
      const named = all.split('\n').find((l) => isSensitiveName(l));
      ok(!named, `${person} "${q}" (cloud): a line names a private test: ${named}`);
    }
    // On the phone the same question still finds it (the filter is the audience, not a broken search).
    cloud = false;
    notes = true;
    const local = await askContext(q, { id: person });
    if (priv.test([local.prompt, ...local.cites.map((c) => c.label)].join('\n'))) foundOnPhone++;
  }
}
ok(foundOnPhone >= 6, `on the phone, private results are still found (${foundOnPhone} questions)`);

// The filter takes out only what is private: the rest still reaches the cloud AI.
cloud = true;
notes = true;
for (const [person, q] of [[NINA, 'What medicines do I take?'], [WALT, 'Show my recent lab results'], [ROSA, 'What tests have I had?']] as const) {
  active = person;
  const r = await askContext(q, { id: person });
  ok(r.covered && r.cites.length >= 2 && /\[1\]/.test(r.prompt), `${person} "${q}" (cloud): the non-private records still go (${r.cites.length} cited)`);
}

// Notes consent off: no document passage goes to a cloud AI.
cloud = true;
notes = false;
active = NINA;
const noNotes = await askContext('What did Dr. Vidal say at my last visit?', { id: NINA });
ok(!noNotes.cites.some((c) => c.ref.startsWith('documents:') || c.ref.startsWith('chat_summaries:')), 'notes consent off: no document or chat passage is cited to a cloud AI');

// ---------- 2. questions about someone else ----------

cloud = true;
notes = true;
active = ROSA;
const husband = await askContext('Does my husband take rosuvastatin?', { id: ROSA });
ok(husband.asked.kind === 'other', 'Rosa asks about her husband (no profile): someone else');
ok(husband.cites.length === 0 && !/\[1\]/.test(husband.prompt), 'no record of Rosa is given for her husband');
ok(/no records for my husband/i.test(husband.prompt) && /Never use the asker/.test(husband.prompt), 'the AI is told this phone has no records for him');

active = WALT;
const wife = await askContext('What medicines does my wife take?', { id: WALT });
ok(wife.asked.kind === 'profile' && wife.asked.kind === 'profile' && (wife.asked as { id: string }).id === JOAN, "Walt's wife is Joan's profile");
ok(/Joan Brandt's, not the asker's/.test(wife.prompt), "the prompt says the records are Joan's");
const waltOnly = /drug screen|walt/i;
ok(!waltOnly.test(wife.cites.map((c) => `${c.ref} ${c.label}`).join(' ')), "none of Walt's rows answer about Joan");

const self = whoIsAsked('My mom had breast cancer, should I get a mammogram?', peopleOf(ROSA), ROSA);
ok(self.kind === 'self' && self.mentions === 'My mom', 'a family history question about me stays mine');
ok(whoIsAsked('¿Qué medicinas toma mi esposa?', peopleOf(ROSA), ROSA).kind === 'other', 'Spanish: mi esposa is someone else');
ok(whoIsAsked('What did Leo get at his last checkup?', peopleOf(ROSA), ROSA).kind === 'profile', "a profile's name: that profile");
ok(whoIsAsked('What is my A1c?', peopleOf(ROSA), ROSA).kind === 'self', 'a plain question is mine');

// ---------- 3. never "not in your records" ----------

active = ROSA;
cloud = false;
for (const q of ['When was my colonoscopy?', 'What is my shoe size?', 'Did I ever have a knee MRI?']) {
  const r = await askContext(q, { id: ROSA });
  ok(!/(?<!not )say it is not in their records/i.test(r.prompt), `"${q}": the AI is never told to say it is not in their records`);
  if (!r.covered) ok(/could not find it in what you searched/.test(r.prompt) && /Search/.test(r.prompt), `"${q}": a miss offers where to look`);
}

console.log(`cloud-prompt: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
