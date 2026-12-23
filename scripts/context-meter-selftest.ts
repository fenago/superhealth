/** The chat's context meter: what was sent to the AI is split into the right parts, and none of it is lost. Run: bun scripts/context-meter-selftest.ts */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { mock } = require('bun:test') as { mock: { module: (n: string, f: () => unknown) => void } };
mock.module('@/lib/store', () => ({ default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} } }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { CLOUD_CONTEXT, CONTEXT_PARTS, contextUse, phoneWindow, splitSent, withConversation } = require('@/lib/ai-context') as typeof import('@/lib/ai-context');
const { fitForPhone, LEFT_OUT } = require('@/lib/ai-fit') as typeof import('@/lib/ai-fit');
const { PROFILE_HEADER } = require('@/lib/ai-profile') as typeof import('@/lib/ai-profile');
const { withChecks } = require('@/lib/ai-tools') as typeof import('@/lib/ai-tools');
const { curateModels } = require('@/lib/model-pick') as typeof import('@/lib/model-pick');

declare const process: { exit(code: number): never };
let passed = 0;
let failed = 0;
const check = (name: string, ok: unknown, detail?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.error(`✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail));
  }
};

const q = 'Can I eat rice?';
const system = `Answer in plain words.\n\n${PROFILE_HEADER}\n- Medicines: Metformin`;
const graph = 'Facts from their record:\n[1] A1c 7.1\n[2] Glucose 140';
const convo = `Conversation so far:\nPerson: ${q}\nAssistant: A small bowl.\n\n`;
const close = `\n\nAnswer this now, and only this: "${q}"`;
const looked = 'Checked just now:\n- glucose: 132';
const full = withChecks(`${graph}\n\n${convo}Person: ${q}\n\nSkills: food label${close}`, looked);

const a = splitSent({ system, text: full, where: 'phone' }, q, [looked], 'Yes, half a cup.');
check('instructions', a.instructions === 'Answer in plain words.', a.instructions);
check('profile', a.profile.startsWith(PROFILE_HEADER) && a.profile.includes('Metformin'));
check('records only hold records', a.records === graph, a.records);
check('conversation keeps the same question asked before', a.conversation.includes('A small bowl.') && a.conversation.includes(q), a.conversation);
check('checks', a.checks === looked);
check('question', a.question.startsWith(`Person: ${q}`) && a.question.includes('Skills') && !a.question.includes('132'), a.question);
check('answer', a.answer === 'Yes, half a cup.');

const u = contextUse(a, 'phone');
check('used is the sum of the parts', u.used === CONTEXT_PARTS.reduce((n, p) => n + u.parts[p], 0));
const sentLetters = system.length + full.length + a.answer.length;
check('nothing sent is missing from the count', Math.abs(u.used * 3 - sentLetters) < 40, [u.used * 3, sentLetters]);
check('phone window', u.limit === phoneWindow() && !u.trimmed);

const plain = splitSent({ system: 'Hi', text: q, where: 'google' }, q, [], 'ok');
check('a first question with no records', plain.question === q && !plain.records && !plain.conversation && !plain.profile);
check('cloud window', contextUse(plain, 'google').limit === CLOUD_CONTEXT.google);
const noTalk = splitSent({ system: 'Hi', text: `${graph}\n\n${q}${close}`, where: 'google' }, q, ['weather: {"f":80}'], 'ok');
check('records without a conversation', noTalk.records === graph && noTalk.question.startsWith(q), noTalk);
check('a check that came after the question still counts', noTalk.checks.includes('80'));

// Trimmed on the phone: the meter shows what was sent, not what was found.
const long = `${Array.from({ length: 400 }, (_, i) => `[${i}] Glucose ${100 + i} mg/dL on day ${i}`).join('\n')}\n\n${convo}Person: ${q}${close}`;
const f = fitForPhone(system, long, 4000);
const cut = contextUse(splitSent({ system: f.system, text: f.text, where: 'phone' }, q, [], 'ok'), 'phone');
check('trimmed is said', cut.trimmed && f.text.includes(LEFT_OUT));
check('trimmed count is what was sent', cut.used * 3 < 4200, cut.used * 3);
check('trimmed question is whole', cut.texts.question.startsWith(`Person: ${q}`), cut.texts.question.slice(0, 80));

const c = withConversation(u, 'They asked about rice.');
check('compact swaps the conversation', c.texts.conversation === 'They asked about rice.' && c.used === CONTEXT_PARTS.reduce((n, p) => n + c.parts[p], 0) && c.used < u.used);

const m = curateModels('google', [{ id: 'gemini-9-flash', name: 'Gemini 9 Flash', methods: ['generateContent'], window: 555_000 }]);
check('the window the provider gives is kept', m.all[0]?.window === 555_000 && m.choices[0]?.window === 555_000, m);

console.log(`${failed ? '✗' : '✓'} context meter: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
