/**
 * Hands-free voice mode (intent routing) and the device coach (breath check, device matching).
 * Pure modules only. Run: bun scripts/voice-coach-selftest.ts
 */
import { BREATH, BreathTracker, classifyBreath, feedbackFor, type Level } from '@/lib/breath-audio';
import coachCatalog from '@/i18n/coach';
import { DEVICE_ORDER, DEVICES, deviceFromText } from '@/lib/technique';
import { dialable, sayPhone, speakable, voiceIntent, type VoiceIntent } from '@/lib/voice-intent';

let fails = 0;
let passes = 0;
const check = (name: string, ok: boolean, got?: unknown) => {
  if (ok) passes++;
  else fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` → ${JSON.stringify(got)}`}`);
};

/* ----------------------------- voice intents ----------------------------- */

type Want = { kind: VoiceIntent['kind']; med?: string; device?: string; route?: string };
const meds = ['Metformin 500 mg', 'Lisinopril 10 mg'];
const want = (said: string, w: Want) => {
  const got = voiceIntent(said, { meds });
  let ok = got.kind === w.kind;
  if (ok && w.med) ok = got.kind === 'cheaper' && (got.med ?? '').toLowerCase() === w.med;
  if (ok && w.device) ok = got.kind === 'technique' && got.device === w.device;
  if (ok && w.route) ok = got.kind === 'route' && got.route.kind === w.route;
  check(`"${said}" → ${w.kind}${w.med ? ` (${w.med})` : ''}${w.device ? ` (${w.device})` : ''}${w.route ? ` (${w.route})` : ''}`, ok, got);
};

// 15 in English
want('Did I take my pill?', { kind: 'took' });
want('Read my last results', { kind: 'results' });
want('Find a cheaper price for metformin', { kind: 'cheaper', med: 'metformin' });
want('Call my doctor', { kind: 'callDoctor' });
want('Book a video visit', { kind: 'bookVideo' });
want("What's my blood type?", { kind: 'bloodType' });
want('Read this label', { kind: 'readLabel' });
want('How do I use my inhaler?', { kind: 'technique', device: 'mdi' });
want('Repeat that', { kind: 'repeat' });
want('Slower please', { kind: 'slower' });
want('Yes', { kind: 'ask' });
want('No thanks', { kind: 'ask' });
want('I have a sore throat and a fever', { kind: 'ask' }); // symptoms go to the AI; offline they open the care check
want('I have chest pain and can’t breathe', { kind: 'emergency' });
want('Is it safe to drink coffee with my medicine?', { kind: 'ask' });

// 15 in Spanish
want('¿Ya me tomé la pastilla?', { kind: 'took' });
want('Lee mis últimos resultados', { kind: 'results' });
want('Busca un precio más barato para la metformina', { kind: 'cheaper', med: 'metformin' });
want('Llama a mi médico', { kind: 'callDoctor' });
want('Quiero una consulta por video', { kind: 'bookVideo' });
want('¿Cuál es mi tipo de sangre?', { kind: 'bloodType' });
want('Lee esta etiqueta', { kind: 'readLabel' });
want('¿Cómo uso mi inhalador?', { kind: 'technique', device: 'mdi' });
want('Repítelo', { kind: 'repeat' });
want('Más despacio', { kind: 'slower' });
want('Sí', { kind: 'ask' });
want('No gracias', { kind: 'ask' });
want('Me duele la garganta y tengo fiebre', { kind: 'ask' });
want('Quiero matarme', { kind: 'emergency' });
want('¿Cuánto cuesta un examen de colesterol?', { kind: 'route', route: 'labs' });

// A few in Haitian Creole
want('Eske m te pran grenn mwen?', { kind: 'took' });
want('Rele doktè m', { kind: 'callDoctor' });
want('Ki tip san mwen?', { kind: 'bloodType' });
want('Kanpe', { kind: 'stop' });

// Edge cases
want('Goodbye', { kind: 'stop' });
want('Call 911', { kind: 'emergency' });
// S14: 911 said as words, in all three languages.
want('nine one one', { kind: 'emergency' });
want('Call nine one one now', { kind: 'emergency' });
want('nueve uno uno', { kind: 'emergency' });
want('Llama al nueve uno uno', { kind: 'emergency' });
want('Rele nèf en en', { kind: 'emergency' });
want('lisinopril price', { kind: 'cheaper', med: 'lisinopril' });
want('How do I use my insulin pen', { kind: 'technique', device: 'insulinPen' });
const em = voiceIntent('I have chest pain and can’t breathe');
check('emergency is 911', em.kind === 'emergency' && em.flag.level === '911', em);
const cr = voiceIntent('Quiero matarme');
check('crisis is 988', cr.kind === 'emergency' && cr.flag.level === '988', cr);

// Speaking helpers
const sp = speakable('**Good news.** Your A1C is in range.\n\n```chart\n{"x":1}\n```\n- Ask your [doctor](https://x.y)');
check('speakable strips blocks and marks', !sp.includes('```') && !sp.includes('**') && !sp.includes('http') && sp.includes('Ask your doctor'), sp);
check('speakable cuts long text', speakable('One. '.repeat(400), 100).length <= 101);
check('dialable keeps digits', dialable('(305) 555-0123') === '3055550123', dialable('(305) 555-0123'));
check('dialable rejects short', dialable('12') === null);
check('sayPhone groups', sayPhone('305-555-0123') === '3 0 5, 5 5 5, 0 1 2 3', sayPhone('305-555-0123'));

/* ------------------------------ device match ------------------------------ */

const dev = (name: string, form: string, id: string | null) => check(`device "${name}${form ? ' / ' + form : ''}" → ${id}`, deviceFromText(name, form) === id, deviceFromText(name, form));
dev('Albuterol HFA 90 mcg', '', 'mdi');
dev('Ventolin', 'inhalation aerosol', 'mdi');
dev('Advair Diskus', '', 'dpi');
dev('Breo Ellipta', '', 'dpi');
dev('Lantus SoloStar', '', 'insulinPen');
dev('insulin glargine', 'pen injector', 'insulinPen');
dev('Latanoprost', 'ophthalmic solution', 'eyeDrops');
dev('Flonase', '', 'nasalSpray');
dev('fluticasone', 'nasal spray', 'nasalSpray');
dev('Narcan', 'nasal spray', null);
dev('EpiPen 0.3 mg', '', 'autoInjector');
dev('Metformin 500 mg', 'tablet', null);
dev('inhalador', '', 'mdi');
check('every device has steps and mistakes', DEVICE_ORDER.every((d) => DEVICES[d].steps.length >= 5 && DEVICES[d].mistakes.length >= 4));
check('MDI has a breath step and a 10 s hold', DEVICES.mdi.steps.some((s) => s.breath) && DEVICES.mdi.steps.some((s) => s.timer === 10));
check('pen holds the needle 10 s', DEVICES.insulinPen.steps.some((s) => s.timer === 10 && s.timerKind === 'needle'));
check('eye drops press the tear duct', DEVICES.eyeDrops.steps.some((s) => s.timerKind === 'duct'));
// S9: the auto-injector coach is for epinephrine only; GLP-1 pens are not insulin.
dev('Auvi-Q 0.3 mg', '', 'autoInjector');
dev('Symjepi', '', 'autoInjector');
dev('epinephrine 0.3 mg', 'auto-injector', 'autoInjector');
dev('Humira', 'auto-injector', null);
dev('sumatriptan', 'autoinjector', null);
dev('Ozempic 1 mg', 'pen injector', null);
dev('semaglutide', 'pen', null);
dev('Mounjaro 5 mg', '', null);
dev('Trulicity', 'pen', null);
dev('Victoza', 'pen', null);
dev('Humalog KwikPen', '', 'insulinPen');
// M3: epinephrine hold 10 s with the auto-injector timer; ER and second-dose words.
const ai5 = DEVICES.autoInjector.steps.find((s) => s.key === 'ai5');
check('epinephrine holds 10 s', ai5?.timer === 10 && ai5.timerKind === 'autoHold', ai5);
const coachEn = coachCatalog.en as Record<string, string>;
check('ai5 counts to 10 and mentions 3 seconds', /count to 10/.test(coachEn.ai5) && /3 seconds/.test(coachEn.ai5));
check('ai6 says ER, can come back, second injector', /ER/.test(coachEn.ai6) && /come back/.test(coachEn.ai6) && /second injector/.test(coachEn.ai6) && /911/.test(coachEn.ai6));
// S10: inhaler priming steps and mistake.
check('MDI starts with priming', DEVICES.mdi.steps[0].key === 'mdi0' && DEVICES.mdiSpacer.steps[0].key === 'sp0');
check('priming is a common mistake', DEVICES.mdi.mistakes.includes('mmPrime') && DEVICES.mdiSpacer.mistakes.includes('mmPrime'));
for (const lg of ['es', 'ht'] as const) {
  const c = coachCatalog[lg] as Record<string, string>;
  const keys = DEVICE_ORDER.flatMap((d) => [...DEVICES[d].steps.map((s) => s.key), ...DEVICES[d].mistakes]);
  const missing = keys.filter((k) => !c[k] || !coachEn[k]);
  check(`coach ${lg}: every step and mistake has words`, !missing.length, missing);
}

/* ------------------------------- breath audio ------------------------------ */

/** A made-up series: `quiet` ms at the room level, then the breath shape, then quiet. 100 ms apart. */
function series(parts: [ms: number, db: number | ((i: number) => number)][]): Level[] {
  const out: Level[] = [];
  let t = 0;
  for (const [ms, db] of parts) {
    for (let i = 0; i < ms / 100; i++) {
      out.push({ t, db: typeof db === 'number' ? db : db(i) });
      t += 100;
    }
  }
  return out;
}
const ROOM = -55;
const noise = (base: number) => (i: number) => base + ((i * 7) % 5) - 2;

const slow = series([[1500, noise(ROOM)], [4000, noise(ROOM + 16)], [1500, noise(ROOM)]]);
const fast = series([[1500, noise(ROOM)], [800, noise(ROOM + 20)], [1500, noise(ROOM)]]);
const loud = series([[1500, noise(ROOM)], [3000, noise(ROOM + 36)], [1500, noise(ROOM)]]);
const short = series([[1500, noise(ROOM)], [2000, noise(ROOM + 15)], [1500, noise(ROOM)]]);
const whistle = series([[1500, noise(ROOM)], [1500, noise(ROOM + 14)], [300, ROOM + 34], [2000, noise(ROOM + 14)], [1500, noise(ROOM)]]);
const silent = series([[5000, noise(ROOM)]]);
const gappy = series([[1500, noise(ROOM)], [1800, noise(ROOM + 15)], [300, noise(ROOM)], [1800, noise(ROOM + 15)], [1500, noise(ROOM)]]);

const v = (name: string, lv: Level[], want: string) => {
  const r = classifyBreath(lv);
  check(`breath ${name} → ${want}`, r.verdict === want, r);
};
v('slow deep 4 s', slow, 'good');
v('fast 0.8 s', fast, 'tooFast');
v('very loud 3 s', loud, 'tooFast');
v('short 2 s', short, 'tooShort');
v('spacer whistle burst', whistle, 'whistle');
v('nothing heard', silent, 'none');
v('short gap inside one breath', gappy, 'good');
check('noisy room still finds the breath', classifyBreath(series([[1500, noise(-35)], [4000, noise(-35 + 16)], [1500, noise(-35)]])).verdict === 'good');
check('feedback: whistle → slower', feedbackFor('whistle') === 'slower');
check('feedback: tooShort → longer', feedbackFor('tooShort') === 'longer');
check('feedback: good → good', feedbackFor('good') === 'good');
check('feedback: none → null', feedbackFor('none') === null);

// The live tracker: calibrates, waits, hears the breath, then finishes after the quiet.
const tr = new BreathTracker(1000);
const phases = slow.map((l) => tr.push(l).phase);
check('tracker calibrates first', phases[0] === 'calibrating');
check('tracker hears breathing', phases.includes('breathing'));
const last = tr.push({ t: slow[slow.length - 1].t + 100, db: ROOM });
check('tracker finishes with good', last.phase === 'done' && last.result.verdict === 'good', last);
const tr2 = new BreathTracker(1000);
const live = loud.map((l) => tr2.push(l)).find((s) => s.phase === 'breathing');
check('tracker says slower live on a loud pull', live?.phase === 'breathing' && live.live === 'slower', live);
check('thresholds are sane', BREATH.fastMs < BREATH.minGoodMs && BREATH.whistleMaxMs < BREATH.fastMs);

console.log(fails ? `✗ Voice and coach self-test: ${passes} passed, ${fails} failed` : `✓ Voice and coach self-test: ${passes} passed, 0 failed`);
if (fails) process.exit(1);
