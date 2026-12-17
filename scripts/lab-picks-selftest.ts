/** Which lab tests are offered, and why. Made-up people only. bun scripts/lab-picks-selftest.ts */
import { pickLabs } from '@/lib/lab-picks';

let pass = 0, fail = 0;
const ok = (name: string, c: boolean, got?: unknown) => (c ? pass++ : (fail++, console.log('FAIL', name, JSON.stringify(got))));
const T = '2026-12-16';
const big = (p: ReturnType<typeof pickLabs>, id: string) => p.big.find((x) => x.id === id)!;

const nobody = pickLabs({ person: {} }, T, 'en');
ok('the three big tests always show', nobody.big.map((x) => x.id).join() === 'full,genes,heart' && nobody.big.every((x) => x.price > 0 && /^https:\/\/www\.ondemand\.labcorp\.com\/lab-tests\//.test(x.url)), nobody.big);
ok('an empty record gets no recommendation', !nobody.due.length && nobody.big.every((x) => !x.good) && !nobody.knows, nobody);

const fifty = pickLabs({ person: { age: 52, sex: 'male' }, conditions: ['High blood pressure'], labs: {} }, T, 'en');
ok('52, no labs: due tests with a reason and a price', fifty.due.length >= 2 && fifty.due.every((d) => d.because && d.why && d.price > 0 && d.url.startsWith('https://')), fifty.due);
ok('no test twice', new Set(fifty.due.map((d) => d.part)).size === fifty.due.length);
ok('many due: the full checkup fits', big(fifty, 'full').good && big(fifty, 'full').because.length > 0, big(fifty, 'full'));

const d = '2026-11-20';
const done = pickLabs({ person: { age: 52, sex: 'male' }, labs: Object.fromEntries(['a1c', 'glu', 'ldl', 'hdl', 'tg', 'chol', 'egfr', 'hgb', 'creatinine', 'lipoprotein-a', 'hepatitis-c-antibody', 'u-urine-albumin-creatinine-ratio'].map((k) => [k, { last: d, value: 5 }])) }, T, 'en');
ok('everything done last month: nothing due', !done.due.length && !big(done, 'full').good && !big(done, 'heart').good, done);

const dad = pickLabs({ person: { age: 35, sex: 'female' }, family: ['heart-early'] }, T, 'en');
ok('early heart disease in the family: heart test fits, and says why', big(dad, 'heart').good && /heart disease/.test(big(dad, 'heart').because[0]), big(dad, 'heart'));
const mom = pickLabs({ person: { age: 35, sex: 'female' }, family: ['breast'] }, T, 'en');
ok('cancer in the family: counselor first, never "good fit"', big(mom, 'genes').ask && !big(mom, 'genes').good && big(mom, 'genes').because.length === 1, big(mom, 'genes'));

const all = [fifty, dad, mom, pickLabs({ person: { age: 25, sex: 'female' }, risks: ['sti-risk', 'hiv-risk', 'sexually-active'] }, T, 'en')];
ok('private tests (HIV, STI) are never pushed', all.every((p) => p.due.every((x) => !/sti|hiv|syphilis|chlamydia/i.test(x.part + x.name))), all.map((p) => p.due.map((x) => x.part)));
for (const lang of ['es', 'ht'] as const) ok(`reasons in ${lang}`, pickLabs({ person: { age: 52, sex: 'male' } }, T, lang).due.every((x) => x.because && !/You are|We have/.test(x.because)));
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
