// The resource library and approved links: the rules, the files in public-data/, and how they join the graph.
import { buildLibrary, itemProblem, linkProblem, validApproved, validLibrary, applyLibrary, LIBRARY } from '../src/lib/library';
import { APPROVED_LINKS } from '../src/data/approved-links';
import { buildPoints } from '../src/lib/graph/points';
import { approvedPoints, buildEdges } from '../src/lib/graph/links';
import { walk } from '../src/lib/graph/walk';
import { FIXTURE, TODAY } from './graph-testset/fixture';

declare const process: { exit(code: number): never };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readFileSync } = require('node:fs') as { readFileSync: (f: string, e: string) => string };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? pass++ : (fail++, console.log('FAIL', m)));

const items = buildLibrary();
ok(items.length >= 10, `built library has items (${items.length})`);
for (const x of items) ok(!itemProblem(x), `item ${x.id}: ${itemProblem(x)}`);
ok(new Set(items.map((x) => x.id)).size === items.length, 'item ids are unique');
for (const l of APPROVED_LINKS) ok(!linkProblem(l), `approved link: ${linkProblem(l)}`);

// The rules catch what they should.
const good = items[0];
ok(itemProblem({ ...good, url: 'http://example.com' }), 'rejects a non-https link');
ok(itemProblem({ ...good, what: 'You should take this every day.' }), 'rejects medical advice');
ok(itemProblem({ ...good, checked: 'last week' }), 'rejects a missing checked date');
ok(itemProblem({ ...good, about: ['lab:a1c; DROP'] }), 'rejects a bad ref');
ok(linkProblem({ a: 'drug:statin', rel: 'treats', b: 'topic:heart', note: 'x', source: 'y' }), 'rejects a link kind outside the approved list');
ok(!applyLibrary({ version: 1, updated: '2099-01-01', items: [{ ...good, url: 'javascript:alert(1)' }, good, good] }), 'a bad downloaded file is ignored');
ok(LIBRARY.length === items.length, 'and the library in use is unchanged');

// The files in public-data/ (the phone downloads these).
const lib = JSON.parse(readFileSync('public-data/library.json', 'utf8'));
ok(validLibrary(lib), 'public-data/library.json is valid');
const links = JSON.parse(readFileSync('public-data/approved-links.json', 'utf8'));
ok(validApproved(links), 'public-data/approved-links.json is valid');
ok(links.links.length === APPROVED_LINKS.length, 'approved-links.json matches the app (rebuild with --links in a reviewed pull request)');

// Joined to the graph.
const points = buildPoints(FIXTURE);
const approved = approvedPoints();
const edges = buildEdges(FIXTURE, [...points, ...approved]);
ok(approved.some((p) => p.ref === 'price:lab-a1c'), 'lab offers are approved points');
ok(edges.some((e) => e.a === 'price:lab-a1c' && e.rel === 'about' && e.b === 'lab:hemoglobin-a1c'), 'the A1c offer is about the A1c test');
ok(edges.some((e) => e.a === 'people:rosa' && e.rel === 'can use' && e.b === 'place:chc-finder'), 'no insurance: health centers link to Rosa');
ok(!edges.some((e) => e.a === 'people:leo' && e.b === 'place:chc-finder'), 'Leo has Medicaid: no link');
const cost = walk({ question: 'What will my A1c recheck cost without insurance?', person: 'rosa', points, approved, edges, today: TODAY });
ok(cost.background.some((f) => f.ref === 'price:lab-a1c' && /\$33/.test(f.text)), 'the A1c cost question finds the $33 offer');
const doc = walk({ question: 'I have no insurance. Where can I see a doctor cheaply?', person: 'rosa', points, approved, edges, today: TODAY });
ok(doc.background[0]?.ref === 'place:chc-finder', 'the cheap doctor question finds health centers first');
ok(!cost.refs.includes('place:cdc-testing'), 'the A1c question does not pull HIV/STI testing');

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
