/**
 * Long-file ingestion (synthetic data only): a VA-style report must be saved whole, private test lines
 * are read on the phone, exact words deep in the file are found, and a cloud AI never sees private
 * results nor says "you were never tested". Run: bun scripts/ingest-selftest.ts
 */
import { lastHeading, parseItems, privateLabLines, rangeOf } from '@/lib/said-rules';
import { literalPassages, walk, PRIVATE_HIDDEN } from '@/lib/graph/walk';
import { passages } from '@/lib/graph/vectors';
import { phoneAnswerFor, phoneBudget, phoneWindowFor, PHONE_PROMPT_CAP } from '@/lib/ai-fit';
import { buildPoints } from '@/lib/graph/points';
import type { Passage } from '@/lib/graph/store';

let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string) => (c ? pass++ : (fail++, console.log('FAIL', m)));

// A made-up report: 300 filler sections, a chlamydia result early and a gonorrhea result near the end.
const filler = (i: number) => `Section ${i}. Vital signs taken at the clinic. Blood pressure 120/80. Patient reports doing well. Follow up in three months as planned.`;
const lines: string[] = [];
for (let i = 0; i < 300; i++) {
  lines.push(filler(i));
  if (i === 20) lines.push('Test name: CHLAMYDIA TRACHOMATIS RNA, TMA', 'Result: NOT DETECTED', 'Collected: 03/14/2025');
  if (i === 280) lines.push('NEISSERIA GONORRHOEAE RNA, TMA    NOT DETECTED    03/14/2025');
}
const report = lines.join('\n');
ok(report.length > 40_000, 'report is long (past the old 20,000 cut)');

// 1. Private lines, on the phone.
const priv = privateLabLines(report.split('\n'));
ok(priv.length === 2, `two private results read (got ${priv.length}: ${priv.map((p) => p.name).join(' | ')})`);
ok(priv.some((p) => /chlamydia/i.test(p.name) && p.value === 'not detected' && p.date === '2025-03-14'), 'chlamydia result, next-line value and date');
ok(priv.some((p) => /gonorrh/i.test(p.name) && p.value === 'not detected'), 'gonorrhea result on the same line');
ok(privateLabLines(['Blood pressure 120/80', 'Result: NEGATIVE']).length === 0, 'no private result without a private name');

// 2. Exact words deep in the file.
const ps: Passage[] = passages(report).map((t, i) => ({ ref: `documents:d1#p${i}`, parent: 'documents:d1', person: 'me', text: t }));
const hit = literalPassages('Was I tested for gonorrhea?', ps);
ok(hit.length >= 1 && /gonorrh/i.test(hit[0].text), 'finds the gonorrhea line near the end');
ok(literalPassages('Was I tested for syphilis?', ps).length === 0, 'nothing for a test not in the file');
ok(literalPassages('blood pressure clinic', ps).length === 0, 'words in every section are not "found"');

// 3. The walk: private for cloud, honest on the phone.
const snap = {
  people: [{ id: 'me', name: 'Test Person' }],
  documents: [{ id: 'd1', person_id: 'me', kind: 'other', title: 'VA Blue Button report', extracted_text: report, created_at: 1, updated_at: 1 }],
  lab_results: [{ id: 'l1', person_id: 'me', test_key: 'chlamydia', name: 'Chlamydia trachomatis RNA', value_text: 'not detected', observed_on: '2025-03-14', created_at: 1, updated_at: 1 }],
} as never;
const points = buildPoints(snap);
const lab = points.find((p) => p.ref === 'lab_results:l1');
ok(!!lab && lab.sensitive, 'a chlamydia result with no flag is private by its name');
const base = { person: 'me', points, approved: [], edges: [], passages: ps, today: '2026-12-14' };
const phone = walk({ ...base, question: 'Was I tested for gonorrhea?' });
ok(phone.passages.some((p) => /gonorrh/i.test(p.text)), 'on the phone: the gonorrhea passage reaches the AI');
ok(!phone.missing.some((w) => w.startsWith('gonorr')), 'on the phone: gonorrhea is not called missing');
const phone2 = walk({ ...base, question: 'Was I tested for syphilis?' });
ok(phone2.missing.some((w) => w.startsWith('syphil')) || !phone2.covered, 'on the phone: syphilis is said to be not in the records');
const cloud = walk({ ...base, question: 'Was I tested for gonorrhea or chlamydia?', cloud: true });
ok(!cloud.passages.some((p) => /gonorrh|chlamyd/i.test(p.text)), 'cloud: no private passage');
ok(!cloud.facts.some((f) => /chlamyd/i.test(f.text)), 'cloud: no private lab fact');
ok(cloud.prompt.includes(PRIVATE_HIDDEN), 'cloud: told not to say yes or no');
ok(cloud.missing.length === 0, 'cloud: nothing called missing');

// 4. A reply cut off mid-list keeps its complete items and asks for a re-read.
const cut = parseItems('{"items":[{"t":"lab","name":"A1C","value":"5.6"},{"t":"lab","name":"LDL","value":"1');
ok(!!cut && cut.cut && cut.items.length === 1, 'cut reply: one complete item kept, marked cut');
const whole = parseItems('Here you go: {"items":[{"t":"condition","name":"Asthma"}]}');
ok(!!whole && !whole.cut && whole.items.length === 1, 'whole reply parsed');
ok(parseItems('sorry, I cannot') === null, 'no JSON at all is a failure');

// 5. Section headings carry into the next piece ("discontinued" may be the only clue).
ok(lastHeading('Metformin 500 mg\nINACTIVE / DISCONTINUED MEDICATIONS\nLisinopril') === 'INACTIVE / DISCONTINUED MEDICATIONS', 'caps heading found');
ok(lastHeading('Allergies:\nPenicillin') === 'Allergies', 'colon heading found');
ok(lastHeading('Patient reports doing well today.') === undefined, 'a sentence is not a heading');

// 6. Printed ranges become numbers.
ok(JSON.stringify(rangeOf('70-99')) === '{"ref_low":70,"ref_high":99}', 'range 70-99');
ok(JSON.stringify(rangeOf('<200 mg/dL')) === '{"ref_high":200}', 'range <200');
ok(JSON.stringify(rangeOf('>39')) === '{"ref_low":39}', 'range >39');
ok(JSON.stringify(rangeOf('Negative')) === '{}', 'word range has no numbers');

// 7. The phone's window follows its RAM.
ok(phoneWindowFor(5.9, 'e2b') === 8192, '6 GB iPhone: 8K');
ok(phoneWindowFor(null, 'e2b') === 8192, 'unknown RAM: 8K');
ok(phoneWindowFor(7.5, 'e2b') === 16384 && phoneWindowFor(7.5, 'e4b') === 8192, '8 GB iPhone: 16K small model, 8K big');
ok(phoneWindowFor(11.6, 'e2b') === 32768, '12 GB: 32K');
ok(phoneWindowFor(16, 'e2b') === 32768 && phoneWindowFor(16, 'e4b') === 16384, '16 GB: 32K small model, 16K big');
ok(phoneAnswerFor(8192) === 1024 && phoneAnswerFor(32768) === 2048, 'longer replies on bigger windows');
const big = phoneBudget(Math.min(131072, PHONE_PROMPT_CAP + 2048), 2048, 0);
const small = phoneBudget(8192, 1024, 0);
ok(big > small && big < phoneBudget(131072, 2048, 0) / 4, 'a 128K window still sends a capped prompt (answers stay quick)');

// Medicine names and list words (My Care showed "ozempic", "Rosuvastatin Lee" and a "medicines" dot).
{
  const { niceMedName, isGenericMed } = await import('@/lib/said-rules');
  ok(niceMedName('ozempic') === 'Ozempic', 'lowercase drug name is capitalized');
  ok(niceMedName('ROSUVASTATIN 10 MG') === 'Rosuvastatin 10 mg', 'all-caps label is capitalized');
  ok(niceMedName('NovoLog') === 'NovoLog', 'mixed case kept');
  ok(niceMedName('Rosuvastatin Lee', ['Ernie Lee']) === 'Rosuvastatin', 'person name taken off a bottle label');
  ok(niceMedName('Lee', ['Lee']) === 'Lee', 'name alone is never emptied');
  ok(isGenericMed('medicines') && isGenericMed('My meds') && !isGenericMed('Vitamin D'), '"medicines" is a list word');
  const { buildMap } = await import('@/lib/graph/map');
  const pt = (ref: string, kind: string, row: Record<string, unknown>) => ({ ref, table: 'x', kind, person: 'p1', label: String(row.name ?? ref), text: '', sensitive: false, suggested: false, row });
  const m = buildMap({
    person: 'p1',
    today: '2026-12-14',
    points: [pt('people:p1', 'person', { name: 'Sam Lee' }), pt('medications:1', 'medicine', { name: 'ozempic' }), pt('medications:2', 'medicine', { name: 'Ozempic' }), pt('medications:3', 'medicine', { name: 'medicines' }), pt('medications:4', 'medicine', { name: 'Rosuvastatin Lee' }), pt('lab_results:1', 'lab_result', { name: 'A1c', value: 7 }), pt('documents:9', 'document', { name: 'Report' })] as never,
    edges: [
      { a: 'medications:1', b: 'documents:9', rel: 'came from' },
      { a: 'lab_results:1', b: 'documents:9', rel: 'came from' },
    ] as never,
  });
  const names = m.nodes.map((n) => n.short);
  ok(names.filter((n) => n === 'Ozempic').length === 1 && !names.some((n) => /^medicines$/i.test(n)), 'one Ozempic dot, no "medicines" dot');
  ok(names.includes('Rosuvastatin'), 'person name off the map label');
  ok(m.links.some((l) => l.kind === 'shared' && /Report/.test(l.via ?? '')), 'shared link through the report');
}

// Lab tables read without the AI (screenshots of a portal): the whole name, the range and the flag.
{
  const { labsByRules } = await import('@/lib/said-rules');
  const rows = labsByRules('LIPID PANEL\nCholesterol, Total 212 mg/dL (100-199) H\nLDL Cholesterol 138 mg/dL (0-99) H\nHDL Cholesterol 48 mg/dL (>39)\nHemoglobin A1c 6.1 % (4.8-5.6) H') as any[];
  const by = (n: string) => rows.find((r) => r.name === n);
  ok(by('LDL Cholesterol')?.value === '138' && by('LDL Cholesterol')?.flag === 'high' && by('LDL Cholesterol')?.range === '0-99', 'LDL keeps its full name, range and flag');
  ok(by('HDL Cholesterol')?.value === '48' && by('HDL Cholesterol')?.range === '>39', 'HDL keeps its name and range');
  ok(by('Cholesterol, Total')?.value === '212', 'total cholesterol read');
  ok(!rows.some((r) => r.name === 'Cholesterol' && (r.value === '138' || r.value === '48')), 'no LDL or HDL value saved as plain cholesterol');
  ok(rows.length === 4, `four rows, no doubles (got ${rows.length})`);
}

console.log(`ingest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
