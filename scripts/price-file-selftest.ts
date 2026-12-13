/** Self-test for the weekly price file: shape check, applying it in place, refusing bad or older files. */
import { getLabTest, LAB_TESTS } from '@/data/lab-tests';
import { CARE_COSTS, PRICES_CHECKED, TELE, teleVars } from '@/lib/care-costs';
import { applyPrices, believable, currentPrices, pricesDate, validPriceFile } from '@/lib/price-file';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readFileSync } = require('node:fs') as { readFileSync: (f: string, enc: 'utf8') => string };
declare const process: { exit(code: number): never };

let pass = 0, fail = 0;
const check = (name: string, ok: boolean) => (ok ? pass++ : (fail++, console.log('✗', name)));

const file = JSON.parse(readFileSync('public-data/prices.json', 'utf8'));
check('published file is valid', validPriceFile(file));
check('published file has every built-in test', LAB_TESTS.every((t) => file.labs.some((x: any) => x.id === t.id)));
check('built-in prices are valid', validPriceFile(currentPrices('2026-12-13')));
check('stool kit test exists', getLabTest('fit')?.offers.length === 2);

const f = currentPrices('2027-01-05');
f.labs[0].offers[0].price = 31;
f.tele.circleSelf = 125;
f.care.urgent.high = 260;
f.labs.push({ id: 'ferritin', name: 'Ferritin (iron stores)', offers: [{ lab: 'jason', name: 'Ferritin', price: 28, url: 'https://www.jasonhealth.com/test/457-ferritin' }], noDoctorOrder: true, checked: '2027-01-05', results: [] } as any);
check('applies a newer file', applyPrices(f));
check('lab price changes in place', LAB_TESTS[0].offers[0].price === 31);
check('new test appears', getLabTest('ferritin')?.name === 'Ferritin (iron stores)');
check('video price changes', TELE.circleSelf === 125 && teleVars().circleSelf === '$125');
check('care cost changes in place', CARE_COSTS.urgent.high === 260);
check('checked month follows the file', PRICES_CHECKED === 'Jan 2027' && pricesDate() === '2027-01-05');
check('older file ignored', !applyPrices(currentPrices('2026-12-01')));
const bad = currentPrices('2027-02-01');
bad.labs[0].offers[0].url = 'javascript:alert(1)';
check('bad link refused', !applyPrices(bad));
const bad2: any = currentPrices('2027-02-01');
bad2.tele.sesame = -5;
check('bad price refused', !applyPrices(bad2));
check('garbage refused', !applyPrices({ version: 2 }) && !applyPrices(null) && !applyPrices('x'));
check('price still as before after refusals', LAB_TESTS[0].offers[0].price === 31);

check('believable: small change', believable(49, 44));
check('believable: misread refused', !believable(49, 4.9) && !believable(49, 490));

console.log(`price file self-test: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
