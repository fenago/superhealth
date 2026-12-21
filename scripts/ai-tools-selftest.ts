// @ts-nocheck -- a bun script: checked by running it, not by the app's tsc.
// What Gemma on the phone is handed for a question: which tools are described (ai-tools.ts), what code checks first
// (ai-prefetch.ts), and that the person's own records still fit the smallest phone window (8K).
// Run: bun scripts/ai-tools-selftest.ts
import { chat, harness } from './chat-harness';
import { readTools } from './read-tools';
import { fitForPhone, phoneBudget } from '@/lib/ai-fit';
import { checksFor, prefetch } from '@/lib/ai-prefetch';
import { PROFILE_HEADER } from '@/lib/ai-profile';
import { hideToolText, MAX_TOOLS, PICKABLE_TOOLS, pickTools, recordChecks, TOOL_ROOM, toolBlock, withChecks, withTools } from '@/lib/ai-tools';
import { numberedSources } from '@/lib/kb/answer';
import { matchLabTest } from '@/lib/lab-name';

let pass = 0;
let fail = 0;
const ok = (c, what, got = '') => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL', what, got);
  }
};
const TOOLS = readTools();
const by = new Map(TOOLS.map((t) => [t.name, t]));
const isTest = (n) => !!matchLabTest(n);

// ---- every tool can still be reached, and only a few go with a question
ok(TOOLS.length >= 30, 'all tools read', TOOLS.length);
for (const t of TOOLS) ok(PICKABLE_TOOLS.includes(t.name), `a question can reach ${t.name}`);
for (const n of PICKABLE_TOOLS) ok(by.has(n), `${n} is a real tool`);

const PICKS = [
  ['Do I need anything for my balance check?', 'phone_check_changes'],
  ['What did my doctor say last time?', 'search_health_history'],
  ['What is lupus?', 'health_topic'],
  ['¿Hay una farmacia cerca?', 'find_care_nearby'],
  ['Is there something cheaper instead of Eliquis?', 'cheaper_in_family'],
  ['My mom had breast cancer', 'family_screenings'],
  ['Which blood tests should I order?', 'lab_tests_for_me'],
  ['Èske gen klinik toupre m?', 'find_care'],
];
for (const [q, want] of PICKS) ok(pickTools(q).includes(want), `${q} → ${want}`, pickTools(q));
let biggest = 0;
for (const q of [...PICKS.map((p) => p[0]), 'What do my last A1c, blood pressure, sleep, steps and weight say, and what should I ask about my medicine cost, insurance and vaccines?']) {
  const names = pickTools(q);
  ok(names.length <= MAX_TOOLS, `at most ${MAX_TOOLS}: ${q}`, names.length);
  biggest = Math.max(biggest, toolBlock(names.map((n) => by.get(n))).length);
}
ok(biggest < 2200, 'the tool text stays short', biggest);
ok(!pickTools('How many steps today?', { done: ['get_steps'] }).includes('get_steps'), 'a tool already run is not offered again');
ok(withTools(`a\n\n${PROFILE_HEADER}\nb`, 'TOOLS', PROFILE_HEADER).indexOf('TOOLS') < 5, 'tools sit before the profile');
ok(/facts\n\nCHECKED\n\nAnswer this now/.test(withChecks('facts\n\nAnswer this now, and only this: "q"', 'CHECKED')), 'checks sit right before the question');
ok(hideToolText('```tool\n{"name":"x"') === '' && hideToolText('Hi ```tool\n{}\n``` there').includes('there'), 'tool text is never shown');
ok(hideToolText('```chart\n{"a":1}\n```').includes('chart'), 'charts are kept');

// ---- what code checks first
const names = (q, o = {}) => checksFor(q, { isTest, ...o }).map((c) => `${c.name}:${c.args.medicine ?? c.args.name ?? c.args.test ?? c.args.need ?? c.args.specialty ?? c.args.kind ?? ''}`);
const CHECKS = [
  ['How many steps did I take today?', 'get_steps:'],
  ['How much does atorvastatin 20 mg cost?', 'price_lookup:atorvastatin'],
  ['¿Cuánto cuesta la metformina?', 'price_lookup:metformin'],
  ['I paid $45 for lisinopril 10 mg, is that fair?', 'fair_price:lisinopril'],
  ['Has Zantac been recalled?', 'check_drug_recalls:zantac'],
  ['Is there a free clinic near me?', 'find_care:doctor'],
  ['Can you find me a cardiologist?', 'find_doctor:cardiology'],
  ['Do I qualify for Medicaid?', 'check_coverage:'],
  ['What vaccines am I due for?', 'recommended_screenings:'],
  ['What is my blood pressure like?', 'get_saved_readings:'],
  ['Am I allergic to penicillin?', 'find_in_records:penicillin'],
  ['¿Soy alérgica a la penicilina?', 'find_in_records:penicilina'],
  ['Am I still taking metformin?', 'find_in_records:metformin'],
  ['Do I have high blood pressure?', 'find_in_records:high blood pressure'],
  ['Is my A1c normal?', 'check_result_range:a1c'],
  ['How are my kidneys?', 'check_result_range:eGFR'],
  ['¿Cómo están mis riñones?', 'check_result_range:eGFR'],
];
for (const [q, want] of CHECKS) ok(names(q).includes(want), `${q} → ${want}`, names(q));
ok(names('What about 90 pills, what would that cost?', { about: 'How much is metformin?' }).includes('price_lookup:metformin'), 'a follow-up uses the medicine before it');
for (const q of ['Hi, how are you?', 'My knee hurts', 'What are the steps to appeal a bill?', 'Thank you', 'Why is my doctor worried?', 'What should I eat for breakfast?', 'I walk my dog to feel better, is that enough for my heart? '])
  ok(!names(q).some((n) => !/^get_steps/.test(n)), `nothing to check: ${q}`, names(q));
ok(recordChecks('What are my allergies?', isTest).length === 0, 'a whole list is not one name');

// ---- what the model is told
const told = async (checks, run) => prefetch(checks, run, undefined, 50);
const steps = await told([{ name: 'get_steps', args: {} }], async () => ({ today: 4210 }));
ok(/4210/.test(steps) && /copy the numbers exactly/.test(steps), 'the number is handed over');
const off = await told([{ name: 'get_steps', args: {} }], async () => ({ error: 'Not connected.' }));
ok(/could not check/.test(off) && /Never make up/.test(off), 'a failed check is said, never invented', off);
ok(/could not check/.test(await told([{ name: 'get_weather', args: {} }], () => new Promise(() => {}))), 'a slow check stops waiting');
ok((await told([{ name: 'get_weather', args: {}, quiet: true }], async () => ({ error: 'x' }))) === '', 'an extra for the brief fails quietly');
ok((await told([{ name: 'find_in_records', args: { kind: 'condition', name: 'an appointment' } }], async () => ({ found: false, answer: 'no' }))) === '', '"do I have an appointment" is not a missing condition');
ok(/not there/.test(await told([{ name: 'find_in_records', args: { kind: 'medicine', name: 'warfarin' } }], async () => ({ found: false, answer: 'not there' }))), 'a real medicine not on the list is said');
ok((await told([{ name: 'find_in_records', args: { kind: 'medicine', name: 'a diet' } }], async () => ({ found: false, answer: 'no' }))) === '', '"am I on a diet" is not a medicine');
const big = await told(['a', 'b', 'c'].map((name) => ({ name, args: {} })), async () => ({ x: 'y'.repeat(9000), visual: '```places\n{}\n```' }));
ok(big.length < 6200 && (big.match(/```places\n\{\}\n```/g) ?? []).length === 3, 'results are cut to fit, pictures stay whole', big.length);

// ---- Rosa's own facts in the smallest window (8K), where all 30 tool descriptions left 0 or 1
const { chatSystemPhone } = require('@/lib/persona');
const ASK = ['What was my last A1C?', 'What medicines am I taking?', 'Am I allergic to penicillin?', 'Can I take ibuprofen?', 'How are my kidneys?', 'When is my next appointment?'];
const rows = [];
for (const q of ASK) {
  let sys = '';
  let prompt = '';
  harness.model = async (s, p) => ((sys ||= s), (prompt ||= p), 'ok');
  chat.newChat();
  await chat.sendChat(q, { lang: 'en' });
  if (!prompt) {
    rows.push(`${q}: answered by code`);
    continue;
  }
  const all = Object.keys(numberedSources(prompt) instanceof Map ? Object.fromEntries(numberedSources(prompt)) : numberedSources(prompt)).length;
  const kept = (toolChars, s) => {
    const f = fitForPhone(s, prompt, phoneBudget(8192, 1024, toolChars));
    const n = numberedSources(f.text);
    return { n: n instanceof Map ? n.size : Object.keys(n).length, asks: f.text.includes(q) };
  };
  const before = kept(JSON.stringify(TOOLS).length, sys || chatSystemPhone('en'));
  // The worst case now: tools described, room kept for their answers, and the checks' results in front.
  const now = kept(TOOL_ROOM + 1200, withTools(sys || chatSystemPhone('en'), toolBlock(pickTools(q).map((n) => by.get(n))), PROFILE_HEADER));
  rows.push(`${q}: ${all} facts, 8K before ${before.n}, 8K now ${now.n}`);
  ok(now.asks, `the question itself survives: ${q}`);
  ok(now.n >= Math.min(all, 8), `the person's facts survive 8K: ${q}`, `${now.n} of ${all}`);
}
console.log(rows.join('\n'));
console.log(`ai-tools: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
