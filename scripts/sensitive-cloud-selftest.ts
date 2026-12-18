/**
 * "Let my own cloud AI see sensitive results" (src/lib/sensitive-cloud.ts). Synthetic data only.
 * Default OFF strips sensitive results from what a cloud AI gets; ON lets them through; OFF again strips
 * at once. The phone (Gemma) always sees everything. Run: bun scripts/sensitive-cloud-selftest.ts
 */
/* eslint-disable @typescript-eslint/no-require-imports */
declare const process: { exit(code: number): never };
type BunMock = { mock: { module: (id: string, f: () => unknown) => void } };
const { mock } = require('bun:test') as BunMock;

// The app's settings store, in memory (starts empty: a new install).
const kv = new Map<string, string>();
mock.module('@/lib/store', () => ({
  default: {
    getItem: async (k: string) => kv.get(k) ?? null,
    setItem: async (k: string, v: string) => void kv.set(k, v),
    removeItem: async (k: string) => void kv.delete(k),
  },
}));
mock.module('@/lib/ai', () => ({ aiState: () => ({}), aiReady: () => false, usingCloud: () => true, parseJSON: () => null, runAI: async () => '' }));

const gate = require('@/lib/sensitive-cloud') as typeof import('@/lib/sensitive-cloud');
const { checkLabText, withoutSensitive } = require('@/lib/reader/labs') as typeof import('@/lib/reader/labs');
const { forAI } = require('@/lib/lab-words-core') as typeof import('@/lib/lab-words-core');
const { walk, PRIVATE_HIDDEN } = require('@/lib/graph/walk') as typeof import('@/lib/graph/walk');
const { buildPoints } = require('@/lib/graph/points') as typeof import('@/lib/graph/points');
const { withoutSensitive: profileWithout } = require('@/lib/ai-profile') as typeof import('@/lib/ai-profile');
const { photoPlanForCloud } = require('@/lib/photo-privacy') as typeof import('@/lib/photo-privacy');
const { guardCloudPhotos } = require('@/lib/photo-guard') as typeof import('@/lib/photo-guard');
const lw = require('@/lib/lab-words') as typeof import('@/lib/lab-words');

let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string) => (c ? pass++ : (fail++, console.log('FAIL', m)));

const REPORT = ['Patient: Rosa Test', 'Glucose 98 mg/dL 70-99', 'HIV-1/2 Antigen and Antibodies NON-REACTIVE', 'hCG, Quantitative 3 mIU/mL', 'Cholesterol, Total 182 mg/dL'].join('\n');
const PRIVATE = /HIV|hCG/;

/** What a cloud AI would get from each place that strips, with the gate as it is now. */
async function sentToCloud() {
  const hide = gate.hideSensitiveFor(true);
  let asked = '';
  await checkLabText(REPORT, [], async (_s, user) => ((asked = user), '{"results":[]}'), { cloud: hide });
  const fileText = hide ? withoutSensitive(REPORT) : REPORT; // tools/lab-photo.tsx, a file's text
  const topics = forAI([{ title: 'HIV screening', sensitive: true }, { title: 'Blood pressure screening', sensitive: false }], hide); // recommended_screenings
  const prof = hide ? profileWithout({ meds: ['Biktarvy', 'Metformin'], conditions: ['HIV', 'Type 2 diabetes'] }) : { meds: ['Biktarvy', 'Metformin'], conditions: ['HIV', 'Type 2 diabetes'] }; // ai.ts withProfile
  const snap = {
    people: [{ id: 'me', name: 'Rosa Test' }],
    lab_results: [
      { id: 'l1', person_id: 'me', test_key: 'hiv', name: 'HIV-1/2 Antigen and Antibodies', value_text: 'non-reactive', observed_on: '2026-11-02', created_at: 1, updated_at: 1 },
      { id: 'l2', person_id: 'me', test_key: 'glucose', name: 'Glucose', value_text: '98', observed_on: '2026-11-02', created_at: 1, updated_at: 1 },
    ],
  } as never;
  const w = walk({ question: 'Was my HIV test ok?', person: 'me', points: buildPoints(snap), approved: [], edges: [], cloud: true, hideSensitive: hide, notesAllowed: true, today: '2026-12-15' }); // graph.ts graphAsk
  return {
    hide,
    audience: gate.audienceFor(true),
    labCheck: asked,
    fileText,
    topics: topics.map((x) => x.title).join(' | '),
    profile: [...(prof.meds ?? []), ...(prof.conditions ?? [])].join(' | '),
    walkFacts: w.facts.map((f) => f.text).join(' | '),
    walkHidden: w.prompt.includes(PRIVATE_HIDDEN),
  };
}

const stripped = (r: Awaited<ReturnType<typeof sentToCloud>>, label: string) => {
  ok(r.hide && r.audience === 'cloud', `${label}: hide is on and the graph audience is 'cloud'`);
  ok(!PRIVATE.test(r.labCheck) && /Glucose/.test(r.labCheck), `${label}: lab check sent without the private lines`);
  ok(!PRIVATE.test(r.fileText) && /Cholesterol/.test(r.fileText), `${label}: file text sent without the private lines`);
  ok(!/HIV/.test(r.topics) && /Blood pressure/.test(r.topics), `${label}: private prevention topic left out`);
  ok(!/Biktarvy|HIV/.test(r.profile) && /Metformin/.test(r.profile), `${label}: profile without private medicine and condition`);
  ok(!/HIV/i.test(r.walkFacts) && r.walkHidden, `${label}: graph walk hides the HIV result and says it is private`);
};

(async () => {
  await gate.sensitiveCloudReady;

  // 1. A new install: OFF. The phone is never affected.
  ok(gate.sensitiveToCloudAllowed() === false, 'default: off');
  ok(gate.hideSensitiveFor(false) === false && gate.audienceFor(false) === 'device', 'on the phone nothing is hidden, either way');
  stripped(await sentToCloud(), 'default off');

  // 2. Only the person's tap turns it on.
  await gate.setSensitiveToCloud(true, 'ai' as never);
  ok(gate.sensitiveToCloudAllowed() === false && !kv.size, 'anything but the person tap is ignored');
  await gate.setSensitiveToCloud(true, 'person-tap');
  ok(gate.sensitiveToCloudAllowed() === true && kv.get(gate.SENSITIVE_CLOUD_KEY) === '1', 'on: saved in the settings store');
  const on = await sentToCloud();
  ok(!on.hide && on.audience === 'device', 'on: nothing hidden, graph audience reads like the phone');
  ok(/HIV/.test(on.labCheck) && /hCG/.test(on.labCheck), 'on: lab check gets the private lines');
  ok(/HIV/.test(on.fileText), 'on: file text includes the private lines');
  ok(/HIV screening/.test(on.topics), 'on: private prevention topic included');
  ok(/Biktarvy/.test(on.profile) && /HIV/.test(on.profile), 'on: profile includes the private medicine and condition');
  ok(/HIV/i.test(on.walkFacts) && !on.walkHidden, 'on: graph walk includes the HIV result');

  // 3. Off again: in effect at once (no wait for the save), and the saved value is gone.
  const saving = gate.setSensitiveToCloud(false, 'person-tap');
  ok(gate.sensitiveToCloudAllowed() === false, 'off again: in effect before the save finishes');
  await saving;
  ok(!kv.has(gate.SENSITIVE_CLOUD_KEY), 'off again: removed from the settings store');
  stripped(await sentToCloud(), 'off again');

  // 4. Photos to a cloud key (photo-privacy.ts): read on the phone first.
  const shown = photoPlanForCloud(true, REPORT);
  ok(shown.kind === 'text' && !PRIVATE.test(shown.text) && /Glucose/.test(shown.text), 'photo with a private test: the phone reading goes, without those lines');
  ok(photoPlanForCloud(true, 'Glucose 98 mg/dL\nCholesterol 182').kind === 'image', 'photo with nothing private: the picture may go');
  ok(photoPlanForCloud(true, null).kind === 'ask' && photoPlanForCloud(true, '  ').kind === 'ask', 'photo the phone could not read: ask the person');
  ok(photoPlanForCloud(false, REPORT).kind === 'image', 'setting on (nothing hidden): the picture goes as before');

  ok(photoPlanForCloud(true, null, 'scene').kind === 'image' && photoPlanForCloud(true, 'HIV RAPID TEST', 'scene').kind === 'ask', 'scene photo: goes unless a private word is on it, then ask');

  // 4b. The one guard every cloud call with a picture passes (photo-guard.ts, run by ai.ts).
  type Part = import('@/lib/ai').Part;
  const photo: Part[] = [{ type: 'image', path: 'file:///bill.jpg' }, { type: 'text', text: 'Read this.' }];
  let asked = 0;
  const askWith = (c: 'phone' | 'send' | 'cancel') => async () => (asked++, c);
  const words = await guardCloudPhotos(photo, { hide: true, phoneReady: false, ocr: async () => REPORT, ask: askWith('send') });
  ok(words.kind === 'send' && !words.parts.some((x) => x.type === 'image') && words.parts.some((x) => x.type === 'text' && /Glucose/.test(x.text) && !PRIVATE.test(x.text)) && asked === 0, 'document with a private test: words without private lines, no picture, no question');
  const plain = await guardCloudPhotos(photo, { hide: true, phoneReady: false, ocr: async () => 'Amount due $40', ask: askWith('cancel') });
  ok(plain.kind === 'send' && plain.parts[0].type === 'image' && asked === 0, 'document with nothing private: the picture goes');
  const stop = await guardCloudPhotos(photo, { hide: true, phoneReady: true, ocr: async () => null, ask: askWith('cancel') });
  ok(stop.kind === 'cancel' && asked === 1, 'unreadable photo, person taps Stop: nothing sent');
  const phone = await guardCloudPhotos(photo, { hide: true, phoneReady: true, ocr: async () => null, ask: askWith('phone') });
  ok(phone.kind === 'phone', 'unreadable photo, Read on my phone only: goes to Gemma');
  const noPhone = await guardCloudPhotos(photo, { hide: true, phoneReady: false, ocr: async () => null, ask: askWith('phone') });
  ok(noPhone.kind === 'cancel', 'phone-only chosen but Gemma not ready: nothing sent');
  const sent = await guardCloudPhotos(photo, { hide: true, phoneReady: true, ocr: async () => null, ask: askWith('send') });
  ok(sent.kind === 'send' && sent.parts[0].type === 'image', 'unreadable photo, person taps Send: the picture goes');
  const before = asked;
  const allowedPhoto = await guardCloudPhotos(photo, { hide: false, phoneReady: false, ocr: async () => { throw new Error('should not read'); }, ask: askWith('cancel') });
  ok(allowedPhoto.kind === 'send' && allowedPhoto.parts[0].type === 'image' && asked === before, 'setting on: no reading, no question, picture goes');
  const failClosed = await guardCloudPhotos(photo, { hide: true, phoneReady: false, ocr: async () => null });
  ok(failClosed.kind === 'cancel', 'no sheet available (tests, web): fails closed');

  // 5. A private code never goes in a web address, on any engine (lab-words.ts explainCode).
  const g = globalThis as { fetch: unknown };
  const realFetch = g.fetch;
  const urls: string[] = [];
  g.fetch = async (u: string) => {
    urls.push(String(u));
    return { ok: true, json: async () => ({}), text: async () => '' };
  };
  const hiv = await lw.explainCode({ system: 'loinc', code: '56888-1' }, 'en');
  const hcv = await lw.explainCode({ system: 'icd10', code: 'B18.2' }, 'en');
  ok(hiv === null && hcv === null && !urls.some((u) => /56888-1|B18/.test(u)), 'private LOINC and ICD-10 codes: no lookup, nothing fetched');
  await lw.explainCode({ system: 'loinc', code: '4548-4' }, 'en').catch(() => null);
  ok(urls.some((u) => /4548-4/.test(u)), 'an ordinary code (A1c) is still looked up');
  g.fetch = realFetch;

  console.log(`${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
