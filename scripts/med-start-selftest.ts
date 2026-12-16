// "When did you start taking this?": the words a person types → a date, and what each reader makes of a month-only date.
// Made-up rows only. Run: bun scripts/med-start-selftest.ts
import { editText, readStart, showPartial, startQuote } from '../src/lib/med-start-input';
import { partialRange } from '../src/lib/partial-date';
import { saysStarted, startStated } from '../src/lib/health-graph/med-start';
import { fallRiskMeds } from '../src/lib/fall-risk-meds';
import { changeAfterMed } from '../src/lib/tremor';
import { addMonths } from '../src/lib/care-rules';
import you from '../src/i18n/you';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? pass++ : (fail++, console.log('FAIL', m)));
const now = new Date(2026, 11, 16, 10);

const reads: [string, string | null][] = [
  ['March 2024', '2024-03'], ['mar 2024', '2024-03'], ['2024', '2024'], ['3/5/2024', '2024-03-05'], ['03/2024', '2024-03'], ['2024-03', '2024-03'], ['2024-03-05', '2024-03-05'],
  ['last July', '2026-07'], ['today', '2026-12-16'], ['yesterday', '2026-12-15'], ['2 years ago', '2024'], ['3 months ago', '2026-09'], ['about 2 weeks ago', '2026-12'],
  ['marzo de 2024', '2024-03'], ['hace 3 meses', '2026-09'], ['hace 2 semanas', '2026-12'], ['mas 2024', '2024-03'], ['sa gen 3 mwa', '2026-09'],
  ['', null], ['  ', null], ['not sure', null], ["I don’t know", null], ["I'm not sure", null], ['no sé', null], ['mwen pa konnen', null],
];
for (const [s, want] of reads) {
  const r = readStart(s, now);
  ok(r.date === want && !r.problem, `"${s}" → ${want} (got ${JSON.stringify(r)})`);
}
for (const s of ['a while back', 'when I was a kid', '13/45/2024', 'abc']) ok(readStart(s, now).problem === 'unreadable', `"${s}" is asked again, never guessed`);
ok(readStart('2027', now).problem === 'future' && readStart('January 2027', now).problem === 'future' && readStart('2026-12-17', now).problem === 'future', 'a start in the future is asked again');
ok(readStart('2026', now).date === '2026' && readStart('December 2026', now).date === '2026-12', 'this year and this month are fine');
ok(readStart('2025', now, '2024-06-01').problem === 'after_stop' && readStart('June 2024', now, '2024-06-01').date === '2024-06', 'never after the date it was stopped');

// The saved words make it a stated start, for exactly that date.
for (const d of ['2024', '2024-03', '2024-03-05']) ok(saysStarted(startQuote(d), d) && startStated({ raw_text: 'Lisinopril', started_on: d }, [{ quote: startQuote(d) }], () => ''), `the person's answer is a real start: ${d}`);
ok(!startStated({ raw_text: 'Lisinopril', started_on: '2025-01' }, [{ quote: startQuote('2024-03') }], () => ''), 'a changed date needs its own answer');
ok(!startStated({ raw_text: 'Lisinopril', started_on: null }, [{ quote: startQuote('2024-03') }], () => ''), 'a cleared date is no start');

ok(showPartial('2024-03', 'en-US') === 'March 2024' && showPartial('2024', 'en-US') === '2024' && showPartial('2024-03-01', 'en-US') === 'March 1, 2024', 'shown only as exact as it is');
ok(JSON.stringify(partialRange('2024-02')) === JSON.stringify({ from: '2024-02-01', to: '2024-02-29' }) && partialRange('soon') === null, 'the days a month can mean');

for (const l of ['en-US', 'es-US', 'ht']) for (const d of ['2024', '2024-03', '2024-03-05', '2025-12-31']) ok(readStart(editText(d, l)).date === d, `editing without a change keeps ${d} (${l})`);

// Fall risk: a blood pressure medicine counts as new when the month it was started in could be recent.
const bp = (startedOn: string) => fallRiskMeds([{ name: 'Lisinopril 10 mg', startedOn }], now.getTime()).length;
ok(bp('2026-12') === 1 && bp('2026-12-10') === 1 && bp('2024-03') === 0 && bp('2026') === 0, 'fall risk reads a month, and makes nothing of only a year');

// Shaking: checks inside the start month are neither before nor after.
const at = (s: string) => Date.parse(`${s}T12:00:00`);
const c = (s: string, rmsMg: number) => ({ at: at(s), rmsMg }) as never;
const rise = [c('2026-08-20', 4), c('2026-08-28', 4), c('2026-09-10', 4), c('2026-10-05', 12), c('2026-10-12', 12)];
const m = changeAfterMed(rise, [{ name: 'X', startedOn: '2026-09' }]);
ok(m?.med === 'X' && m.before === 4 && m.after === 12, 'shaking: a month-only start is compared around that month');
ok(changeAfterMed(rise, [{ name: 'X', startedOn: '2026' }]) === null, 'shaking: only a year says nothing');

ok(addMonths('2024-03', 1) === '2024-04-01' && addMonths('2024', 1) === '2024-02-01', 'care rules count from a month-only date');

const keys = ['f_started_on', 'startPlaceholder', 'startHint', 'startRead', 'startedOn', 'startAsk', 'startAskLabel', 'start_unreadable', 'start_future', 'start_after_stop'];
for (const lang of ['en', 'es', 'ht']) ok(keys.every((k) => (you as never as Record<string, Record<string, string>>)[lang]?.[k]), `${lang}: every phrase is there`);

console.log(`med-start: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
