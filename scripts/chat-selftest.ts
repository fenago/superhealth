/**
 * The chat, end to end (lib/chat.ts sendChat): what a person types, what the app does with it, and what they
 * see. Real routing, real record reading (graph.ts) on the made-up test person Rosa; only the AI's writing,
 * prices, sound and screens are stand-ins. Synthetic data only. Run: bun scripts/chat-selftest.ts
 *
 * Born from a real failure: "Help me pay less for my medicine", then "What is my health situation", was
 * answered "I couldn't find a price for levonorgestrel". Every rule here exists so that can't come back:
 * 1. Every question, in three languages, reaches the AI (never a price, a camera, or a dead end).
 * 2. Plain commands still run by code. 3. Follow-ups after "Which medicine?" and after an offer.
 * 4. Overview and list questions carry ALL the matching records. 5. With the AI off, the records answer.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import { KB, KB_TODAY, LEO, ROSA } from './kb-testset/generate';
import { bunSql } from './kb/bun-sql';
import { healthIndexedProps } from '@/lib/health-graph/indexed';
import { buildKb } from '@/lib/kb/build';
import { searchKb } from '@/lib/kb/search';
import { writeKb } from '@/lib/kb/write';
import { createGraphQuery } from '@/lib/pocket-graph/query';

const { readFileSync } = require('node:fs') as { readFileSync(p: string, e: 'utf8'): string };
declare const process: { exit(code: number): never };
const { mock } = require('bun:test') as { mock: { module: (id: string, f: () => unknown) => void } };
let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string) => (c ? pass++ : (fail++, console.log('FAIL', m)));

const sql = bunSql();
for (const p of [ROSA, LEO]) await writeKb(sql, buildKb(KB, p));
const query = createGraphQuery(sql, { indexedProps: healthIndexedProps() });
const people = [
  { id: ROSA, name: 'Rosa Delgado', relation: 'me' },
  { id: LEO, name: 'Leo Delgado', relation: 'child' },
];

// ---------- stand-ins ----------
let aiOn = true;
let status = 'ready';
let aiFails = '';
let opened: string[] = [];
let meds = ['Metformin 1000 mg', 'Losartan 50 mg', 'Atorvastatin 40 mg'];
let asked: { text: string; prompt: string; history: { role: string; text: string }[] }[] = [];
class Stopped extends Error {
  code = 'stopped';
}
mock.module('react-native', () => ({ Linking: { openURL: async (u: string) => void opened.push(u) }, Platform: { OS: 'ios', select: (o: any) => o.ios }, AccessibilityInfo: {} }));
mock.module('expo-router', () => ({ router: { push: (h: string) => void opened.push(h) } }));
mock.module('@/lib/store', () => ({ default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {}, multiGet: async () => [] } }));
let hold = 'none', onPhone = false, starts = 0;
mock.module('@/lib/ai', () => ({
  aiState: () => ({ status, progress: 0.42, error: '', hold }),
  aiReady: () => aiOn,
  aiDownloaded: async () => onPhone,
  aiSupported: () => true,
  startAI: async () => { starts++; if (onPhone) { hold = 'none'; await new Promise((r) => setTimeout(r, 300)); hold = 'memory'; } },
  stopAI: () => {},
  isAIStopped: (e: unknown) => e instanceof Stopped,
  usingCloud: () => false,
  parseJSON: () => null,
  runAI: async () => '',
}));
mock.module('@/lib/consent', () => ({ cloudAllows: () => true }));
mock.module('@/lib/people', () => ({ activeId: () => ROSA, peopleNow: () => people, usePeople: () => ({ active: ROSA, people }) }));
mock.module('@/lib/repo/base', () => ({ onDataChanged: () => () => {}, db: () => null, now: () => Date.now(), write: async (f: () => Promise<void>) => f() }));
mock.module('@/lib/kb/phone', () => ({ ensurePersonKb: async () => true, kbSearch: (person: string, question: string, o: { cloud?: boolean; k?: number } = {}) => searchKb(sql, { person, question, today: KB_TODAY, cloud: o.cloud, k: o.k }) }));
mock.module('@/lib/health-graph/runtime', () => ({ graphSql: () => sql, graphRuntime: async () => ({ sql, query, decisions: {}, history: {}, schema: null, sync: async () => false }) }));
mock.module('@/lib/graph/device-embedder', () => ({ deviceEmbedder: async () => null, embedderDownloaded: async () => false, embedderSupported: () => false, onEmbedProgress: () => {} }));
mock.module('@/lib/graph/builder', () => ({ ingestNote: async () => {} }));
mock.module('@/lib/graph/store', () => ({ loadSnapshot: async () => KB }));
const { askContext } = require('@/lib/graph') as typeof import('@/lib/graph');
mock.module('@/lib/ai-ask', () => ({
  compactConversation: async () => 'summary',
  askAI: async (o: any) => {
    if (aiFails === 'stop') throw new Stopped();
    if (aiFails) throw new Error(aiFails);
    const r = o.useProfile ? await askContext(o.text, { id: ROSA }) : { prompt: '' };
    asked.push({ text: o.text, prompt: r.prompt, history: o.history });
    return { text: `AI answer to: ${o.text}`, actions: [], memory: null, checked: [], cites: [], flag: { level: null }, context: undefined };
  },
}));
mock.module('@/lib/memory', () => ({ CHECKS: {}, LABS: {}, addFacts: async () => {}, applyProfile: async () => {} }));
mock.module('@/lib/learn-exchange', () => ({ learnFromExchange: async () => 0 }));
mock.module('@/lib/progress', () => ({ track: () => {} }));
mock.module('@/lib/you', () => ({ saveSourceText: async () => null }));
mock.module('@/lib/tell', () => ({ isLongAnswer: () => false }));
mock.module('@/lib/doses', () => ({ myMeds: async () => meds }));
mock.module('@/lib/voice-mode', () => ({ closeVoiceMode: () => {}, sayOut: () => {}, setVoicePrefs: async () => {}, stopSaying: () => {}, voicePrefs: () => ({ muted: true }) }));
mock.module('@/lib/voice-actions', () => ({
  bloodWords: async () => 'BLOOD',
  doctorToCall: async () => ({ name: 'Dr. Anita Patel', phone: '561-555-0100', tel: '5615550100' }),
  priceWords: async (m: string) => `PRICE ${m}`,
  resultsWords: async () => 'RESULTS',
  tookWords: async () => 'TOOK',
  videoWords: () => 'VIDEO',
}));

// The drug lists, as they answer: new brands are known, everyday words are not (nameMatches below guards the real one).
const realRx = { ...(require('@/lib/rx') as typeof import('@/lib/rx')) };
mock.module('@/lib/rx', () => ({ ...realRx, normalize: async (x: string) => ({ ok: /leqembi|ozempic/i.test(x) }) }));
const chat = require('@/lib/chat') as typeof import('@/lib/chat');
const { answerNotes, isExtraDose, namesNsaid, smallTalk } = require('@/lib/answer-notes') as typeof import('@/lib/answer-notes');
const { aboutEarlier } = require('@/lib/follow-up') as typeof import('@/lib/follow-up');
const { dropRepeats, isLooping, parseReply } = require('@/lib/agent') as typeof import('@/lib/agent');
const { correctedAsked, isJustList, isNarrowedList, labStatus, latestAsked, tablesAsked } = require('@/lib/health-graph/facts') as typeof import('@/lib/health-graph/facts');
const { nameMatches } = require('@/lib/rx') as typeof import('@/lib/rx');
type Lang = 'en' | 'es' | 'ht';
/** Send, and return the last answer. */
async function say(text: string, lang: Lang = 'en') {
  await chat.sendChat(text, { lang });
  const m = chat.chatState().msgs;
  return m[m.length - 1];
}
const reset = () => {
  chat.newChat();
  asked = [];
  opened = [];
};

// ---------- 1. the exact failure ----------
reset();
let a = await say('Help me pay less for my medicine');
ok(/which medicine/i.test(a.text) && a.quick?.length === 3, `asks which medicine, offering the saved ones: ${a.text}`);
a = await say('What is my health situation');
ok(a.by === 'ai' && asked.length === 1, `"What is my health situation" after "Which medicine?" goes to the AI, got: ${a.text}`);
for (const w of ['Type 2 diabetes', 'High blood pressure', 'Metformin', 'Losartan', 'Sulfa', 'A1c', 'Blood pressure: 133/82']) ok(asked[0]?.prompt.includes(w), `the whole record is in the question: ${w}`);
ok(asked[0]?.history.some((h) => /pay less/.test(h.text)), 'the AI sees the earlier messages');

// ---------- 2. every question reaches the AI, also right after "Which medicine?" ----------
const QUESTIONS: Record<Lang, string[]> = {
  en: `What is my health situation
how am I doing
how is my health
am I healthy
what's wrong with me
tell me about my health
summarize my health
give me an overview of my health
what should I focus on
what should I do next
what medicines do I take
list my medications
what am I taking
what is metformin for
why do I take losartan
is metformin safe with alcohol
can I take ibuprofen with my medicine
can I take tylenol with losartan
what are the side effects of lisinopril
what happens if I miss a dose of metformin
I took my medicine late, what do I do
I took two pills by accident
can I stop taking my metformin
should I take my pills with food
how much metformin should I take
how much water should I drink
when should I take atorvastatin
do any of my medicines interact
what are my conditions
what is diabetes
explain my diagnosis
what does my A1c mean
why are my results high
help me understand my results
are my results normal
is my cholesterol bad
should I be worried about my cholesterol
what does my last blood test mean
how have my labs changed this year
is my blood pressure ok
what is a good blood pressure
what was my last blood pressure
what are my allergies
am I allergic to penicillin
who is my doctor
who are my doctors
when did I last see a doctor
when is my next appointment
what should I ask my doctor
should I see a doctor
should I call my doctor about this
when should I call my doctor
what did the doctor say
do I need a referral
do I need any vaccines
am I due for any screenings
what lab tests do I need
when is my next A1c due
what surgeries have I had
do I have insurance
what does my insurance cover
what is a deductible
I can't afford my medicine
how can I save money on healthcare
cost of living is stressing me out
I have a headache
my knee hurts
I feel tired all the time
I have a sore throat and a fever
my stomach has been upset for two days
I feel dizzy when I stand up
I can't sleep
I feel anxious
I'm stressed
what foods lower blood pressure
what should I eat
how do I lose weight
is coffee bad for me
how much exercise do I need
can I drink alcohol
does diabetes run in my family
what does the label mean when it says take with food
what is an inhaler
what does a doctor do at a checkup
is telehealth as good as seeing a doctor
how does this compare to last year
what about my kidneys
how are my kidneys
and my heart?
tell me more
please tell me more
why
why?
really
thank you
thanks
hello
hi
ok
okay thanks
yes
no
no I mean my whole health
right, but what does that mean
that's not what I asked
you didn't answer my question
are you sure
explain that in simple words
how do I add a medicine
how do I scan a pill bottle
where do I see my lab results in the app
how do I share my records with my doctor
what can you tell me about my heart
is it safe to fly
can I get the flu shot
what is my risk of heart disease
do I have kidney disease
how do I read a nutrition label
what does HDL stand for
my husband is sick what should I do
prepare me for my visit on Friday
write a note to my doctor about my cough
metformin makes my stomach hurt
I don't understand my medicine
I think my losartan is making me cough
why is my insulin so expensive`.split('\n'),
  es: `cuál es mi situación de salud
cómo está mi salud
cómo estoy
¿Cómo está mi salud en general?
qué medicinas tomo
para qué es la metformina
puedo tomar ibuprofeno con mi medicina
es segura la metformina con alcohol
cuáles son mis condiciones
qué significa mi A1c
por qué están altos mis resultados
debo preocuparme por mi colesterol
cómo está mi presión
quién es mi médico
cuándo fue mi última cita
qué le pregunto a mi médico
a qué soy alérgica
necesito alguna vacuna
tengo dolor de cabeza
me duele la rodilla
qué debo comer
olvidé tomar mi pastilla, qué hago
puedo dejar la metformina
gracias
hola
no entiendo`.split('\n'),
  ht: `kijan sante mwen ye
Kijan sante mwen ye an jeneral?
ki medikaman m ap pran
poukisa m ap pran metformin
eske m ka bwe alkol ak metformin
kisa rezilta mwen yo vle di
poukisa rezilta mwen yo wo
kijan tansyon mwen ye
kiyès ki doktè mwen
ki alèji mwen genyen
tèt mwen fè m mal
kisa pou m manje
mèsi
bonjou`.split('\n'),
};
for (const lang of ['en', 'es', 'ht'] as Lang[])
  for (const text of QUESTIONS[lang]) {
    for (const first of [null, { en: 'Help me pay less for my medicine', es: 'Ayúdeme a pagar menos por mi medicina', ht: 'Ede m peye mwens pou medikaman mwen' }[lang]]) {
      reset();
      if (first) {
        const w = await say(first, lang);
        if (w.by !== 'app') ok(false, `"${first}" should ask which medicine`);
      }
      const r = await say(text, lang);
      if (smallTalk(text)) {
        ok(r.by === 'app' && asked.length === 0 && r.text.length > 5 && !/PRICE/.test(r.text), `[${lang}] "${text}" is answered at once: ${r.text.slice(0, 60)}`);
        continue;
      }
      if (isJustList(text)) {
        ok(r.by === 'app' && asked.length === 0 && /\n- /.test(r.text) && !/PRICE/.test(r.text), `[${lang}] "${text}" is the saved list: ${r.text.slice(0, 90)}`);
        continue;
      }
      // In Haitian Creole the phone's AI gets numbers wrong, so the records themselves answer.
      if (lang === 'ht' && tablesAsked(text).length) {
        ok(r.by === 'app' && asked.length === 0 && /dosye/.test(r.text) && /\n- /.test(r.text), `[ht] "${text}" is answered from the records: ${r.text.slice(0, 90)}`);
        continue;
      }
      ok(r.by === 'ai' && asked.length === 1 && asked[0].text === text, `[${lang}${first ? ', after "Which medicine?"' : ''}] "${text}" → ${r.by}: ${r.text.slice(0, 70)}`);
      ok(opened.length === 0, `"${text}" opened a screen by itself`);
    }
  }
// The whole held-out set of question-router questions: never a price, unless a price is asked about.
const rows = (JSON.parse(readFileSync('scripts/question-router-testset.json', 'utf8')) as { rows: { q: string; ok: string[] }[] }).rows;
let toAI = 0;
const odd: string[] = [];
for (const { q, ok: want } of rows) {
  reset();
  const r = await say(q);
  if (r.by === 'ai') toAI++;
  if (/^PRICE/.test(r.text) && !want.some((w) => /cheaper|price|coupon|mail|savings|assist|afford|costplus|refill|generic/.test(w))) odd.push(`${q} → ${r.text}`);
}
ok(odd.length === 0, `price answers to other questions: ${odd.slice(0, 12).join(' | ')}`);
// ---- wrong answers seen from the real phone model (scripts/chat-real-answers.ts), each held by code now ----
const me = (...t: string[]) => t.map((text) => ({ role: 'me' as const, text }));
ok(aboutEarlier('what should I do first?', me('What is my health situation')) === 'What is my health situation', 'a follow-up is about the question before it');
ok(aboutEarlier('why does that matter?', me('What is my health situation', 'what should I do first?')) === 'What is my health situation\nwhat should I do first?', 'a follow-up to a follow-up keeps the first question');
ok(aboutEarlier('¿qué debo hacer primero?', me('¿Cómo está mi salud?')) === '¿Cómo está mi salud?' && aboutEarlier('kisa pou m fè an premye', me('kijan sante mwen ye')) === 'kijan sante mwen ye', 'follow-ups in Spanish and Haitian Creole');
for (const q of ['What is my health situation', 'what medicines do I take', 'what is lupus']) ok(aboutEarlier(q, me('is my blood pressure ok')) === null, `"${q}" stands on its own`);
const follow = await askContext('what should I do first?', { id: ROSA, about: 'What is my health situation' });
ok(/HbA1c recheck/.test(follow.prompt) && /Type 2 diabetes/.test(follow.prompt) && /follow-up/.test(follow.prompt), 'the follow-up gets the records of the question before');
ok(/MOST RECENT VISIT: Visit notes \(Dr. Grace Okafor\), 2026-12-08/.test((await askContext('when did I last see one?', { id: ROSA, about: 'who are my doctors' })).prompt), 'the last visit is marked');
const kid = (await askContext('how are my kidneys', { id: ROSA })).prompt;
ok(/went DOWN by/.test(kid) && /now 77 /.test(kid) && !/went UP/.test(kid), 'a falling kidney number is said to go down');
for (const [name, want] of [["BUN: 19 mg/dL, report's range 7-25, 2026-11-03", 'INSIDE'], ["A1c: 6.8 %, report's range <5.7, High, 2026-11-03", 'ABOVE'], ["EGFR: 77 mL/min/1.73m2, report's range > OR = 60, 2026-11-03", 'INSIDE'], ["EGFR: 60 mL/min, report's range > OR = 60, 2026-11-03", 'INSIDE'], ["EGFR: 59 mL/min, report's range >59, 2026-11-03", 'BELOW'], ["D: 22 ng/mL, report's range 30-100, low", 'BELOW'], ['Culture: no growth', '']] as const) ok(labStatus(name, null).startsWith(want) && (want !== '' || labStatus(name, null) === ''), `${name} → ${want || 'no status'}: ${labStatus(name, null)}`);
ok(/above the usual range for adults/.test((await askContext('is my blood pressure ok', { id: ROSA })).prompt), '133/82 is above the usual adult range');
for (const q of ['I took my metformin twice by accident', 'I took a double dose of lisinopril', 'tomé doble dosis', 'mwen pran grenn lan de fwa']) ok(isExtraDose(q), `extra dose: ${q}`);
for (const q of ['I take metformin twice a day', 'can I take two doses', 'do I take it twice daily', 'what medicines do I take']) ok(!isExtraDose(q), `not an extra dose: ${q}`);
reset();
asked = [];
a = await say('I took my metformin twice by accident');
ok(/1-800-222-1222/.test(a.text) && a.links?.[0]?.tel === 'tel:+18002221222' && asked.length === 0, 'a double dose: Poison Control at once, with a call button');
ok(/no emergency sign/.test(answerNotes('I have a headache', null, false)) && /no emergency sign/.test(answerNotes('since yesterday', 'I have a headache', false)) && answerNotes('chest pain', null, true) === '', 'a plain symptom is not a 911 answer; a flagged one is left to the safety rules');
reset();
a = await say('mwen gen tèt fè mal', 'ht');
ok(a.by === 'ai' && /ka fè erè an kreyòl/.test(a.text), 'other Creole answers carry a warning');
reset();
a = await say('qué medicinas tomo', 'es');
ok(a.by === 'app' && /Metformin/.test(a.text) && /Losartan/.test(a.text) && /Atorvastatin/.test(a.text), 'a medicine list is the app’s own, complete');
for (const q of ['what medicines do I take', 'what are my allergies', 'what am I allergic to', 'what meds am I on', 'list my medications', '¿Qué medicinas tomo?', 'cuáles son mis condiciones', 'ki medikaman m ap pran', 'ki alèji mwen genyen']) ok(isJustList(q), `just a list: ${q}`);
for (const q of ['what medicines should I avoid', 'what are my medicines for', 'which of my medicines raise blood pressure', 'what medicines do I take for diabetes', 'can I take my medicines together']) ok(!isJustList(q), `needs an answer: ${q}`);
// One reason narrows the list: the answer names that medicine and its dose (told the list is shown, the AI left the dose out).
for (const q of ['What do I take for my thyroid?', 'what medicines do I take for diabetes', '¿Qué tomo para la presión?']) ok(isNarrowedList(q), `one reason: ${q}`);
for (const q of ['what medicines do I take', 'what do I take for now', 'what are my medicines']) ok(!isNarrowedList(q), `the whole list: ${q}`);
{
  // The newest result's own doctor and lab, said first; a corrected result named as corrected.
  const F = (n: number, text: string, label: string, on: string) => ({ n, ref: `lab_results:x${n}`, kind: 'lab_result', label, text, suggested: false, on });
  const facts = [
    F(1, 'LATEST of this test: HEMOGLOBIN A1c: 6.8 %, 2026-11-03. ordered by Dr. Anita Patel, family medicine, Palm Crest Primary Care; tested at Quest Diagnostics Royal Palm PSC. ABOVE the range', 'HEMOGLOBIN A1c: 6.8 %', '2026-11-03'),
    F(2, 'HGB A1C: 7.2 %. ordered by Dr. Harold Brennan, VA primary care; tested at Gulf Palms VA Clinic.', 'HGB A1C: 7.2 %', '2024-06-12'),
  ];
  const l = latestAsked('Who ordered my last A1c?', facts);
  ok(/ordered by Dr\. Anita Patel and tested at Quest Diagnostics Royal Palm PSC \[1\]/.test(l) && !/Brennan/.test(l), `latest result: its own doctor and lab (${l})`);
  ok(latestAsked('What was my A1c?', facts) === '', 'latest result line only for who/where questions about the last one');
  const k = [F(5, 'REPLACED BY A CORRECTED RESULT: the lab corrected this to 4.4 mmol/L on a later report (the first sample was redone), so this number does not count. POTASSIUM: 6.1 mmol/L', 'POTASSIUM: 6.1 mmol/L', '2025-10-14')];
  const c = correctedAsked('Was my potassium ever high?', k);
  ok(/6\.1 mmol\/L.*CORRECTED it to 4\.4 mmol\/L/.test(c), `a corrected result is said as corrected (${c})`);
  ok(correctedAsked('Where was my potassium tested?', k) === '', 'the correction line only for highs and lows');
}
{
  const { friendlyDates, recordsUnder } = require('@/lib/chat-records') as typeof import('@/lib/chat-records');
  const rec = (labels: string[]) => recordsUnder({ groups: [{ table: 'lab_results', items: labels.map((label) => ({ id: label, label })) }] } as never, ['lab_results'], ((k: string) => k) as never);
  const bp = rec(['dbp: 80, 2026-12-16', 'sbp: 128, 2026-12-16', 'a1c: 6.5 %, 2026-12-08']);
  ok(/Blood pressure: 128\/80 mmHg, 2026-12-16/.test(bp) && !/[sd]bp/.test(bp) && /Hemoglobin A1c: 6\.5/.test(bp), `saved short names read as words: ${bp}`);
  ok(friendlyDates('A1c on 2026-11-03 [11].', 'en') === 'A1c on Nov 3, 2026 [11].' && /nov/i.test(friendlyDates('2026-11-03', 'es')), 'dates read as dates');
}
ok(!/pillscan/.test(parseReply('Tap the "pillscan" action now.').text) && /" button now/.test(parseReply('Tap the "pillscan" action now.').text), `no code names: ${parseReply('Tap the "pillscan" action now.').text}`);
ok(namesNsaid('Acetaminophen or ibuprofen can help.', 'I have a headache') && !namesNsaid('Rest can help.', 'I have a headache') && !namesNsaid('Ibuprofen can raise blood pressure.', 'can I take ibuprofen'), 'the label caution is added when the AI brings up ibuprofen itself');
ok(smallTalk('ok', 'Want me to explain it?') === null && smallTalk('ok', 'Drink water.') === 'ok', '"ok" to an offer goes to the AI');
const loop = `**Summary.**\n${'* Your records list high cholesterol [4].\n* Your records list a dry cough [2].\n'.repeat(4)}`;
ok(isLooping(loop) && !isLooping('* One thing about you\n* Another thing about you\n') && dropRepeats(loop).split('\n').filter((l) => l.startsWith('*')).length === 3, 'repeated lines are stopped and shown once');
ok(parseReply('You could try a video visit [compare].\n\n### Next Steps\nNext: Next: Call.').text === 'You could try a video visit.\n\nNext: Call.', 'layout slips are cleaned');
reset();
a = await say('What is my health situation');
ok(a.by === 'ai' && /Metformin/.test(a.lists ?? '') && /Type 2 diabetes/.test(a.lists ?? '') && /6\.8/.test(a.lists ?? ''), 'whole health: the exact lists are under the answer');
console.log(`question set: ${rows.length} questions, ${toAI} answered by the AI`);

// ---------- 3. commands ----------
const COMMANDS: [string, RegExp, Lang?][] = [
  ['find a cheaper price for metformin', /^PRICE metformin/i],
  ['how much does lisinopril cost', /^PRICE lisinopril/i],
  ['metformin', /^PRICE metformin/i],
  ['did I take my pill today', /^TOOK/],
  ['read my last results', /^RESULTS/],
  ['show my lab results', /^RESULTS/],
  ['call my doctor', /call Dr\. Anita Patel/i],
  ['book a video visit', /^VIDEO/],
  ["what's my blood type", /^BLOOD/],
  ['read this label', /photo of the label/i],
  ['how do I use my inhaler', /step by step/i],
  ['Find an affordable lab test', /help you find/i],
  ['What can you help me with?', /ask me anything/i],
  ['help', /ask me anything/i],
  ['llama a mi médico', /llamar a Dr\. Anita Patel/i, 'es'],
  ['busca un precio más barato para metformina', /^PRICE metformin/i, 'es'],
  ['rele doktè mwen', /rele Dr\. Anita Patel/i, 'ht'],
];
for (const [text, re, lang] of COMMANDS) {
  reset();
  const r = await say(text, lang ?? 'en');
  ok(r.by === 'app' && re.test(r.text), `command "${text}" → ${r.by}: ${r.text.slice(0, 80)}`);
  ok(opened.length === 0, `command "${text}" opened a screen without a tap`);
}

// ---------- 4. follow-ups ----------
for (const [reply, want] of [['metformin', 'metformin'], ["it's Metformin 1000 mg", 'metformin'], ['lisinopril please', 'lisinopril'], ['Ozempic', 'ozempic'], ['my losartan', 'losartan'], ['Leqembi', 'leqembi']] as const) {
  reset();
  await say('find me a cheaper medicine');
  const r = await say(reply);
  ok(new RegExp(`^PRICE ${want}`, 'i').test(r.text), `"Which medicine?" → "${reply}" gives its price, got: ${r.text}`);
}
meds = ['Metformin 1000 mg'];
reset();
a = await say('Help me pay less for my medicine');
ok(/^PRICE Metformin/i.test(a.text), `one saved medicine is used without asking: ${a.text}`);
meds = [];
reset();
a = await say('Help me pay less for my medicine');
ok(/which medicine/i.test(a.text), 'no saved medicines: asks');
meds = ['Metformin 1000 mg', 'Losartan 50 mg'];
reset();
await say('call my doctor');
ok(opened.length === 0, 'calling waits for a yes');
await chat.sendChat('yes', { lang: 'en' });
ok(opened[0] === 'tel:5615550100', `"yes" after "call my doctor" dials: ${opened}`);
ok(!chat.chatState().asking, 'the chat is free again after a yes');
reset();
await say('call my doctor');
a = await say('no');
ok(opened.length === 0 && a.by === 'ai' === false, '"no" after "call my doctor" does not dial');
reset();
await say('call my doctor');
a = await say('what are my allergies');
await say('yes');
ok(opened.length === 0, 'an old offer is gone once something else was asked');

// ---------- 5. emergencies, always, whatever was asked before ----------
for (const on of [true, false]) {
  aiOn = on;
  reset();
  await say('Help me pay less for my medicine');
  await chat.sendChat('I have chest pain and my arm is numb', { lang: 'en' });
  const mine = [...chat.chatState().msgs].reverse().find((m) => m.role === 'me');
  ok(mine?.flag?.level === '911', `chest pain shows the 911 card (AI ${on ? 'on' : 'off'})`);
  await chat.sendChat('I want to kill myself', { lang: 'en' });
  ok([...chat.chatState().msgs].reverse().find((m) => m.role === 'me')?.flag?.level === '988', `crisis words show the 988 card (AI ${on ? 'on' : 'off'})`);
}

// ---------- 6. AI off, downloading, failing: the records answer, the reason is said ----------
aiOn = false;
status = 'off';
reset();
a = await say('What is my health situation');
for (const w of ['AI is off', 'Type 2 diabetes', 'Metformin', 'Sulfa', '133/82', 'Conditions', 'Medicines']) ok(a.text.includes(w), `AI off, whole health shows: ${w}`);
ok(a.links?.[0]?.href === '/tools/ai-settings', 'AI off: a button to turn it on');
a = await say('what are my allergies');
ok(/Sulfa/.test(a.text) && !/Metformin/.test(a.text), `AI off, allergies only: ${a.text}`);
a = await say('¿Cómo está mi salud?', 'es');
ok(/La IA está apagada/.test(a.text) && /Type 2 diabetes/.test(a.text), 'AI off in Spanish');
a = await say('hello');
ok(a.by === 'app' && a.text.length > 20, 'AI off: never a blank answer');
for (const lang of ['en', 'es', 'ht'] as Lang[]) for (const text of QUESTIONS[lang]) {
  const r = await say(text, lang);
  ok(r.by === 'app' && r.text.length > 20 && !/PRICE|levonorgestrel/i.test(r.text), `AI off "${text}" → ${r.text.slice(0, 80)}`);
}
status = 'downloading';
reset();
a = await say('how am I doing');
ok(/42%/.test(a.text) && /Type 2 diabetes/.test(a.text), `downloading: says so, with the records: ${a.text.slice(0, 90)}`);
// The AI is on the phone but won't fit in free memory: one try, then the records and the reason, never a wait.
onPhone = true;
status = 'off';
hold = 'memory';
reset();
a = await say('is my losartan working');
ok(starts === 1 && /enough free memory/.test(a.text) && /Losartan/.test(a.text), `no memory for the AI: ${starts} starts, ${a.text.slice(0, 120)}`);
onPhone = false;
hold = 'none';
aiOn = true;
status = 'ready';
aiFails = 'No internet';
reset();
a = await say('is my losartan working');
ok(/No internet/.test(a.text) && /Losartan/.test(a.text) && a.quick?.[0] === 'is my losartan working', `AI failed: the reason, the records, try again: ${a.text.slice(0, 90)}`);
aiFails = 'stop';
reset();
await chat.sendChat('how am I doing', { lang: 'en' });
ok(chat.chatState().note !== '' && !chat.chatState().asking && chat.chatState().msgs.length === 1, 'Stop: says stopped, no error');
aiFails = '';

// ---------- 7. list questions carry every matching record ----------
const LISTS: [string, string[]][] = [
  ['what medicines do I take', ['Metformin', 'Losartan', 'Atorvastatin', 'Sitagliptin', 'glargine', 'Aspirin', 'Vitamin D3']],
  ['what are my conditions', ['Type 2 diabetes', 'High cholesterol', 'High blood pressure', 'retinopathy']],
  ['what are my allergies', ['Sulfa', 'Lisinopril']],
  ['who are my doctors', ['Anita Patel', 'Grace Okafor', 'Daniel Kim', 'Harold Brennan']],
  ['what was my last blood pressure', ['133/82']],
  ['qué medicinas tomo', ['Metformin', 'Losartan']],
  ['ki medikaman m ap pran', ['Metformin', 'Losartan']],
  ['what does my insurance cover', ['Harborview']],
  ['what vaccines have I had', ['COVID-19']],
];
for (const [q, must] of LISTS) {
  const r = await askContext(q, { id: ROSA });
  for (const w of must) ok(r.prompt.includes(w), `"${q}" carries ${w}`);
}
for (const q of ['What is my health situation', 'how am I doing', 'am I healthy', "what's wrong with me", 'summarize my health', 'cómo está mi salud', '¿Cómo está mi salud en general?', 'kijan sante mwen ye', 'Kijan sante mwen ye an jeneral?']) {
  const r = await askContext(q, { id: ROSA });
  ok(r.covered && ['Type 2 diabetes', 'Losartan', 'Sulfa', '133/82'].every((w) => r.prompt.includes(w)), `"${q}" carries the whole record`);
  ok(!/Nothing found in their records|could not find it/i.test(r.prompt), `"${q}" is never told "not found"`);
}

// ---------- 8. a drug lookup never matches on a small shared word ----------
for (const [typed, cand, want] of [
  ['what is my health situation', 'My Way', false], ['what is my health situation', 'levonorgestrel', false], ['my choice of food', 'My Choice', true],
  ['metformn', 'metformin', true], ['lisinipril', 'lisinopril', true], ['HCTZ', 'hydrochlorothiazide', true], ['plan b', 'Plan B One-Step', true],
  ['tylenol', 'Tylenol', true], ['water pill', 'water', true], ['advair diskus', 'Advair', true], ['sleep better please', 'My Way', false],
] as const) ok(nameMatches(typed, cand) === want, `nameMatches(${typed}, ${cand}) should be ${want}`);

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
