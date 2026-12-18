/** Offline checks for the doctor and pharmacy search words (no network). Run: bun scripts/npi-search-selftest.ts */
import { nppesUrl, pharmacyOrgNames, streetWords } from '../src/lib/npi';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) pass++;
  else {
    fail++;
    console.log(`✗ ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
};

eq('street after a chain', streetWords('Walgreens Sterling Road'), ['sterling']);
eq('street with "on"', streetWords('Walgreens on Stirling Rd'), ['stirling']);
eq('no street', streetWords('Walgreens'), []);
eq('CVS street with number', streetWords('CVS 2855 Main St'), ['2855', 'main']);
eq('own store with "on"', streetWords("Joe's Drugs on Hollywood Blvd"), ['hollywood']);
eq('chain org names', pharmacyOrgNames('my walgreens'), ['WALGREEN']);
const near = nppesUrl({ taxonomy: 'Pharmacy', zip: '33021', limit: 50 });
eq('near me sends only kind + ZIP', /taxonomy_description=Pharmacy/.test(near) && /postal_code=33021/.test(near) && !/first_name|last_name/.test(near), true);
eq('up to 200 a page', /limit=200/.test(nppesUrl({ org: 'WALGREEN', zip: '33', limit: 500 })), true);
eq('skip pages', /skip=400/.test(nppesUrl({ org: 'WALGREEN', zip: '33', limit: 200, skip: 400 })), true);

console.log(`${fail ? '✗' : '✓'} npi-search self-test: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
