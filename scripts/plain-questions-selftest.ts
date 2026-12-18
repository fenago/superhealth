/**
 * Plain questions in every search box: people type sentences, not names. "What is my cholesterol?" must find
 * Cholesterol; "my meds", "blood pressure", a Spanish question, a misspelling-free lowercase word. Each line here
 * is something a real person typed (or would). Add a line whenever a search box surprises someone.
 *
 * Covers the map's search box (graph-tools focus.searchThings) and when it offers Ask (looksLikeQuestion).
 * Search over the whole record (kb) has its own measured test sets: kb-selftest and the blind eval.
 *
 * Run: bun scripts/plain-questions-selftest.ts
 */
import { groupOf, indexGraph, looksLikeQuestion, searchThings, searchWords } from '@/lib/graph-tools/focus';
import type { ToolGraph, ToolNode } from '@/lib/graph-tools/types';

declare const process: { exit(code: number): never };

let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => (c ? pass++ : fails.push(m));

const node = (id: string, kind: string, name: string, o: Partial<ToolNode> = {}): ToolNode => ({ id, key: id, layer: 'thing', kind, group: groupOf(kind), name, date: null, ended: null, sensitive: false, suggested: false, person: 'p1', ...o });
const nodes = [
  node('chol', 'lab', 'Cholesterol'),
  node('ldl', 'lab', 'LDL Cholesterol'),
  node('a1c', 'lab', 'Hemoglobin A1c'),
  node('bp', 'condition', 'High blood pressure'),
  node('dm', 'condition', 'High blood sugar, prediabetes or diabetes'),
  node('met', 'medicine', 'Metformin'),
  node('lis', 'medicine', 'Lisinopril'),
  node('patel', 'doctor', 'Dr. Anita Patel'),
  node('pharm', 'pharmacy', 'Sunbelt Pharmacy'),
  node('flu', 'immunization', 'Flu shot'),
  node('hiv', 'lab', 'HIV screen', { sensitive: true }),
  node('me', 'person', 'Rosa'),
];
const g: ToolGraph = { person: 'p1', nodes, edges: [], documents: 0, at: 0 };
const ix = indexGraph(g);
const top = (q: string, n = 3) => searchThings(ix, q, 8).slice(0, n).map((x) => x.id);

// What people type → what must be in the first three results.
const CASES: [string, string][] = [
  ['What is my cholesterol?', 'chol'],
  ['what is my cholesterol', 'chol'],
  ['my cholesterol', 'chol'],
  ['cholesterol', 'chol'],
  ['Cholesterol?', 'chol'],
  ['CHOLESTEROL', 'chol'],
  ['my ldl', 'ldl'],
  ['what was my LDL', 'ldl'],
  ['show me my a1c', 'a1c'],
  ['What is my A1C?', 'a1c'],
  ['blood pressure', 'bp'],
  ['do I have high blood pressure?', 'bp'],
  ['my blood sugar', 'dm'],
  ['metformin', 'met'],
  ['how much metformin do I take?', 'met'],
  ['when did I start lisinopril', 'lis'],
  ['who is dr patel', 'patel'],
  ['my doctor patel', 'patel'],
  ['which pharmacy', 'pharm'],
  ['when was my last flu shot?', 'flu'],
  ['¿Cuál es mi colesterol?', 'chol'],
  ['mi colesterol', 'chol'],
  ['Kisa kolestewòl mwen ye?', 'chol'],
  ['Quel est mon cholestérol ?', 'chol'],
  ['presión alta', 'bp'],
  ['¿Tengo la presión alta?', 'bp'],
  ['tansyon wo', 'bp'],
  ['glucophage', 'met'],
  ['am I still on glucophage?', 'met'],
  ['mi azúcar', 'dm'],
  ['vacuna de la gripe', 'flu'],
];
for (const [q, want] of CASES) ok(top(q).includes(want), `"${q}" → ${want} (got ${top(q).join(', ') || 'nothing'})`);

// A question, not a name, offers Ask (the whole record answers it); a plain name does not.
for (const q of ['What is my cholesterol?', 'how much metformin do I take', 'when was my last flu shot?']) ok(looksLikeQuestion(q), `Ask offered for "${q}"`);
for (const q of ['metformin', 'cholesterol', 'dr patel']) ok(!looksLikeQuestion(q), `no Ask for the name "${q}"`);

// Filler words go; content stays. All-filler input still searches (never an empty search).
ok(searchWords('What is my cholesterol?').join(' ') === 'cholesterol', 'filler words dropped');
ok(searchWords('what is my').length > 0, 'all-filler input still searches');

// Never: the person themself as a result; a private result unless shown; nothing for gibberish.
ok(!top('rosa').includes('me'), 'the person is not a result');
ok(!top('my hiv test').includes('hiv') && searchThings(ix, 'my hiv test', 8, true).some((x) => x.id === 'hiv'), 'private only when shown');
ok(top('zzqx flarp').length === 0, 'gibberish finds nothing');

if (fails.length) {
  console.log(`plain questions: ${pass} passed, ${fails.length} failed`);
  for (const f of fails) console.log(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`✓ plain questions: ${pass} passed, 0 failed`);
