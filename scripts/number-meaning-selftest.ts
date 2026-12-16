/** Every number a check saves has words, a unit, and honest ranges; the person's usual is worked out fairly. bun scripts/number-meaning-selftest.ts */
// @ts-expect-error node's own module, no types here
import { readFileSync } from 'node:fs';

import words from '../src/i18n/numbers';
import { BASELINE_VITALS } from '../src/lib/health-graph/learn';
import { ALL_MEANING_KEYS, barFor, meaningKey, normFor, placeOf, STEADY_NOTE, trusted, urgentFor, usualFor, type ReadingRow } from '../src/lib/number-meaning';

let pass = 0;
let fail = 0;
const ok = (name: string, v: unknown) => (v ? pass++ : (fail++, console.log('FAIL', name)));
const eq = (name: string, a: unknown, b: unknown) => ok(`${name}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`, JSON.stringify(a) === JSON.stringify(b));

// Every reading has a name, a number-with-unit and a what-it-is line, in all three languages.
for (const k of ALL_MEANING_KEYS)
  for (const [lang, dict] of Object.entries(words) as [string, Record<string, string>][]) {
    ok(`${lang} n_${k}`, dict[`n_${k}`]);
    ok(`${lang} v_${k} has {n} and a unit`, dict[`v_${k}`]?.includes('{n}') && dict[`v_${k}`].replace('{n}', '').trim().length > 0);
    ok(`${lang} w_${k}`, (dict[`w_${k}`]?.length ?? 0) > 20);
  }
for (const lang of ['es', 'ht'] as const) eq(`${lang} has every line`, Object.keys(words.en).filter((k) => !(k in words[lang])), []);

// Every reading shown in My Care's phone checks has words, and the names the checks really save are covered.
const pc = readFileSync('src/components/phone-checks.tsx', 'utf8');
for (const m of pc.matchAll(/(?:vital|also): '([^']+)'/g)) ok(`My Care row: ${m[1]}`, meaningKey(m[1]));
for (const n of ['Resting heart rate', 'Outdoor walking speed', 'FEV1 (phone estimate)', 'Voice: pitch steadiness (jitter)', 'Range: left knee', 'Smallest print read', 'Contrast sensitivity', 'Leg volume', 'Posture: forward head', 'Blood pressure (camera estimate)', 'Blood oxygen (camera estimate)', 'Possible breathing pauses overnight']) ok(`saved name: ${n}`, meaningKey(n));
ok('baseline list still there', BASELINE_VITALS.length > 10);
eq('unknown name', meaningKey('Something else'), null);
eq('variability is not heart rate', meaningKey('Heart rate variability'), 'hrv');

// Ranges and where a number falls.
const heart = normFor('heart')!;
eq('94 beats', placeOf(94, null, heart), 'inRange');
eq('100 beats', placeOf(100, null, heart), 'inRange');
eq('101 beats', placeOf(101, null, heart), 'above');
eq('59 beats', placeOf(59, null, heart), 'below');
const bp = normFor('bp')!;
eq('118/76', placeOf(118, 76, bp), 'inRange');
eq('118/85', placeOf(118, 85, bp), 'above');
eq('120/70', placeOf(120, 70, bp), 'above');
eq('85/58', placeOf(85, 58, bp), 'below');
eq('tug 12 s', placeOf(12, null, normFor('tug')!), 'above');
eq('tug 11.9 s', placeOf(11.9, null, normFor('tug')!), 'inRange');
eq('recovery 12', placeOf(12, null, normFor('hrr')!), 'below');
eq('fasting sugar 110', placeOf(110, null, normFor('sugar', {}, 'fasting')!), 'above');
eq('sugar after eating 110', placeOf(110, null, normFor('sugar', {}, 'after eating')!), 'inRange');
eq('no adult range for a child', normFor('heart', { age: 9 }), null);
eq('chair stands need age and sex', normFor('chair', { age: 45, sex: 'F' }), null);
ok('chair stands at 70', normFor('chair', { age: 70, sex: 'F' })?.personal);
eq('phone scores claim no normal', ['hrv', 'sway', 'shake', 'spiral', 'reaction', 'pitch', 'pef', 'pupil'].map((k) => normFor(k)), Array(8).fill(null));
for (const v of [20, 60, 94, 100, 190]) {
  const b = barFor(v, heart);
  ok(`bar ${v}`, b.from >= 0 && b.to <= 1 && b.from < b.to && b.dot >= 0 && b.dot <= 1 && (b.dot >= b.from && b.dot <= b.to) === (placeOf(v, null, heart) === 'inRange'));
}

eq('urgent', [urgentFor('sugar', 62, null), urgentFor('sugar', 310, null), urgentFor('bp', 184, 90), urgentFor('bp', 150, 121), urgentFor('oxygen', 88, null), urgentFor('temp', 103.4, null), urgentFor('heart', 34, null), urgentFor('heart', 150, null)], ['u_sugarLow', 'u_sugarHigh', 'u_bp', 'u_bp', 'u_oxygen', 'u_temp', 'u_heart', 'u_heart']);
eq('not urgent', [urgentFor('sugar', 110, null), urgentFor('bp', 134, 78), urgentFor('heart', 94, null), urgentFor('heart', 55, null), urgentFor('spo2est', 85, null), urgentFor('pulse', 10, null)], Array(6).fill(null));

// The person's own usual.
const DAY = 86_400_000;
const T0 = Date.parse('2026-12-16T12:00:00');
const row = (v: string, daysAgo: number, o: Partial<ReadingRow> = {}): ReadingRow => ({ id: `${v}-${daysAgo}`, name: 'Heart rate', value_text: v, measured_at: T0 - daysAgo * DAY, context: `fingertip camera check, ${STEADY_NOTE}`, ...o });
const past = [row('70', 1), row('72', 3), row('74', 5), row('71', 7), row('73', 9)];
eq('usual 72, 94 is higher', usualFor(row('94', 0), past), { n: 5, mid: 72, lo: 70, hi: 74, change: 'higher' });
eq('73 is the same', (usualFor(row('73', 0), past) as { change: string }).change, 'same');
eq('two earlier readings: one more', usualFor(row('94', 0), past.slice(0, 2)), { n: 2, need: 1 });
eq('first reading', usualFor(row('94', 0), []), { n: 0, need: 3 });
eq('never counts itself or later ones', usualFor(row('70', 1), past), { n: 4, mid: 72.5 > 72 ? 73 : 72, lo: 71, hi: 74, change: 'same' });
eq('one odd reading does not stretch it', usualFor(row('94', 0), [...past, row('120', 11)]), { n: 6, mid: 72.5 > 72 ? 73 : 72, lo: 70, hi: 74, change: 'higher' });
const old = [1, 2, 3].map((d) => row('46', d, { id: `o${d}`, context: 'resting, face camera check (signal 41%)' }));
eq('old made-up camera readings are left out', usualFor(row('72', 0), old), { n: 0, need: 3 });
ok('cuff pulse counts', trusted(row('70', 1, { context: 'from the blood pressure cuff' })));
eq('older than 6 months is left out', usualFor(row('72', 0), [row('60', 200), row('61', 210), row('62', 220)]), { n: 0, need: 3 });
eq('decimals kept', usualFor({ ...row('1.20', 0), name: 'Walking speed' }, ['1.10', '1.15', '1.20'].map((v, i) => ({ ...row(v, i + 1), name: 'Walking speed' }))), { n: 3, mid: 1.15, lo: 1.1, hi: 1.2, change: 'same' });
eq('fasting only with fasting', usualFor(row('95', 0, { name: 'Blood sugar', context: 'fasting' }), [1, 2, 3].map((d) => row('150', d, { id: `s${d}`, name: 'Blood sugar', context: 'after eating' }))), { n: 0, need: 3 });

console.log(`number meaning: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
