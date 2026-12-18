/** The hidden surprises' pure logic (src/lib/easter-eggs.ts) and their words. bun scripts/easter-eggs-selftest.ts */
/* eslint-disable @typescript-eslint/no-require-imports */
import eggs from '../src/i18n/eggs';
import {
  averageBpm,
  breathPhase,
  breathTotal,
  CALM,
  FOUNDERS,
  FOUR_7_8,
  gasTanks,
  graphMilestone,
  heartbeats,
  inNightWindow,
  isAreYouDoctor,
  isKonami,
  isShake,
  isWhoMadeYou,
  joinNames,
  roundBig,
  SHAKE_START,
  type ShakeState,
} from '../src/lib/easter-eggs';

declare const process: { exit(code: number): never };
const fs: { readFileSync(p: string, e: string): string } = require('node:fs');

let pass = 0;
let fail = 0;
const ok = (n: string, v: unknown) => (v ? pass++ : (fail++, console.log('FAIL', n)));

/* ---- 2. who made you ---- */
for (const s of [
  'Who made you?',
  'who built this app',
  'Who created you',
  'who made super health',
  'hey, who made this app?',
  'Who are your founders?',
  'who is behind this app',
  'whos behind super health',
  '¿Quién te hizo?',
  'quien te creo',
  '¿Quién hizo esta app?',
  'Quiénes son los fundadores de Super Health?',
  'Kiyès ki fè ou?',
  'ki moun ki fè app sa a',
  'Ki moun ki kreye ou?',
])
  ok(`who made: ${s}`, isWhoMadeYou(s));
for (const s of ['who made my medicine', 'who made you take metformin', 'what made my sugar go up', 'who should I see for my knee', 'who makes generic lisinopril', 'quien hizo mi receta', 'ki moun ki fè tès san an', 'made you a list', ''])
  ok(`not who made: ${s}`, !isWhoMadeYou(s));

/* ---- 10. are you a doctor ---- */
for (const s of ['Are you a doctor?', 'are you a real doctor', 'r u a doctor', 'you a doctor?', 'Are you an actual doctor or a bot?', 'am I talking to a doctor', '¿Eres doctor?', '¿Es usted médico?', 'eres un medico de verdad', 'Èske ou se yon doktè?', 'ou se dokte', 'ok are you a doctor'])
  ok(`are you a doctor: ${s}`, isAreYouDoctor(s));
for (const s of ['do I need a doctor', 'find a doctor', 'find me a doctor near me', 'are you sure I need a doctor', 'should I see a doctor', 'call my doctor', 'necesito un doctor', 'kote mwen ka jwenn yon doktè', 'my doctor said my A1C is high'])
  ok(`not are you a doctor: ${s}`, !isAreYouDoctor(s));

/* ---- 7. konami ---- */
for (const s of ['konami', 'Konami code', 'up up down down', 'Up up down down left right left right b a', '↑↑↓↓←→←→BA', 'arriba arriba abajo abajo']) ok(`konami: ${s}`, isKonami(s));
for (const s of ['up', 'down', 'blood pressure up', 'konamy', 'sugar up down']) ok(`not konami: ${s}`, !isKonami(s));

/* ---- 1. shake ---- */
{
  let st: ShakeState = SHAKE_START;
  let shakes = 0;
  // Still phone: 1 g for 10 seconds.
  for (let t = 0; t < 10_000; t += 60) {
    const r = isShake(st, { x: 0, y: 0, z: -1, t });
    st = r.st;
    if (r.shake) shakes++;
  }
  ok('a still phone is not a shake', shakes === 0);
  // One bump is not a shake.
  st = SHAKE_START;
  for (const [g, t] of [[2.5, 100], [1, 160], [1, 220]] as const) {
    const r = isShake(st, { x: g, y: 0, z: 0, t });
    st = r.st;
    if (r.shake) shakes++;
  }
  ok('one bump is not a shake', shakes === 0);
  // Three hard jolts in under a second: a shake, then a rest.
  st = SHAKE_START;
  const seen: number[] = [];
  for (let t = 0; t < 3000; t += 60) {
    const g = t % 300 === 0 ? 2.6 : 0.9;
    const r = isShake(st, { x: g, y: 0.2, z: 0.1, t });
    st = r.st;
    if (r.shake) seen.push(t);
  }
  ok('three jolts are a shake', seen.length === 1);
}

/* ---- 3 and 5. breathing ---- */
ok('calm is one minute', breathTotal(CALM) === 60);
ok('4-7-8 is four rounds of 19 s', breathTotal(FOUR_7_8) === 76);
{
  const a = breathPhase(CALM, 0);
  ok('starts breathing in, 4 left', !a.done && a.step === 'in' && a.left === 4 && a.round === 1);
  const b = breathPhase(CALM, 5);
  ok('then out', !b.done && b.step === 'out' && b.left === 5);
  const c = breathPhase(FOUR_7_8, 6);
  ok('4-7-8 holds after 4 s', !c.done && c.step === 'hold' && c.left === 5);
  const d = breathPhase(FOUR_7_8, 19 + 12);
  ok('round two breathes out', !d.done && d.step === 'out' && d.round === 2);
  ok('done after the last round', breathPhase(CALM, 60).done && breathPhase(FOUR_7_8, 76).done);
}

/* ---- 5. the night window ---- */
const at = (h: number, m = 0) => new Date(2026, 11, 17, h, m);
ok('1:59 is not night', !inNightWindow(at(1, 59)));
ok('2:00 is', inNightWindow(at(2, 0)));
ok('3:30 is', inNightWindow(at(3, 30)));
ok('4:59 is', inNightWindow(at(4, 59)));
ok('5:00 is not', !inNightWindow(at(5, 0)));
ok('11 p.m. is not', !inNightWindow(at(23, 0)));

/* ---- 6. heartbeats ---- */
const now = new Date(2026, 11, 17);
ok('no birth year, no number', heartbeats(null, 70, now) === null && heartbeats(undefined, 70, now) === null);
ok('impossible ages, no number', heartbeats(2027, 70, now) === null && heartbeats(1880, 70, now) === null);
{
  const n = heartbeats(1976, 70, now)!; // 50 years × 525,960 × 70
  ok('50 years at 70', n === 50 * 525_960 * 70);
  const r = roundBig(n);
  ok('said as about 1.8 billion', r.unit === 'billion' && r.n === 1.8);
  const kid = roundBig(heartbeats(2020, 95, now)!); // 6 years × 525,960 × 95 ≈ 300 million
  ok('a child: millions', kid.unit === 'million' && kid.n === 300);
}
ok('average of their pulse', averageBpm([60, 80]) === 70);
ok('nonsense readings left out', averageBpm([0, 400, 72, NaN]) === 72);
ok('no readings: 70', averageBpm([]) === 70);

/* ---- 4 and 9. milestones ---- */
ok('99 waits', graphMilestone(99) === 'wait');
ok('100 celebrates', graphMilestone(100) === 'celebrate');
ok('far past it on first look: skipped', graphMilestone(400) === 'skip');
ok('$100 is 2 tanks at $50', gasTanks(100) === 2);
ok('$130 is about 3', gasTanks(130) === 3);
ok('never 0 tanks', gasTanks(10) === 1);

/* ---- 2. the founders match the About us page ---- */
{
  const content = JSON.parse(fs.readFileSync('src/data/content.json', 'utf8')) as { sections: { id: string }[] };
  const about = JSON.stringify(content.sections.find((s) => s.id === 'about') ?? '');
  for (const name of FOUNDERS) ok(`founder on About us: ${name}`, about.includes(name));
  ok('five founders', FOUNDERS.length === 5);
  ok('names joined in English', joinNames(FOUNDERS, 'en').endsWith('Khalil Lyons and Shayla Webb'));
  ok('names joined in Spanish', joinNames(FOUNDERS, 'es').endsWith('Khalil Lyons y Shayla Webb'));
  ok('names joined in Creole', joinNames(FOUNDERS, 'ht').endsWith('Khalil Lyons ak Shayla Webb'));
}

/* ---- words: every line in all three languages; the answer keeps the promises, the family and the free version ---- */
{
  const keys = Object.keys(eggs.en) as (keyof typeof eggs.en)[];
  for (const k of keys) {
    ok(`es has ${k}`, !!eggs.es[k]);
    ok(`ht has ${k}`, !!eggs.ht[k]);
  }
  const who = [eggs.en.whoMade1, eggs.en.whoMade2, eggs.en.whoMade3, eggs.en.whoMade4].join(' ');
  for (const w of ['family', 'doctor', 'medicine', 'lab tests', 'free', 'blessings', 'curses']) ok(`who-made answer says "${w}"`, who.toLowerCase().includes(w));
  ok('not-a-doctor answer says no', eggs.en.notDoctor.startsWith('No'));
  ok('night card has 988', eggs.en.night988.includes('988') && eggs.es.night988!.includes('988') && eggs.ht.night988!.includes('988'));
  for (const lang of ['en', 'es', 'ht'] as const) ok(`${lang} whoMade1 has {names}`, (eggs[lang].whoMade1 ?? '').includes('{names}'));
}

console.log(fail ? `✗ ${fail} failed` : `✓ easter eggs: ${pass} passed`);
process.exit(fail ? 1 : 0);
