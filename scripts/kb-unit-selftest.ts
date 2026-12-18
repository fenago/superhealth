/** Small checks for the knowledge base's parts (src/lib/kb). Synthetic data only. Run: bun scripts/kb-unit-selftest.ts */
import { chunk } from '@/lib/kb/chunk';
import { canon, fixSpelling, genericName, sameAs } from '@/lib/kb/vocab';
import { buildKb } from '@/lib/kb/build';
import { writeKb } from '@/lib/kb/write';
import { searchKb, askedKind } from '@/lib/kb/search';
import { checkCitations, kbSources, numberedSources, unnumberedLines, valuesIn } from '@/lib/kb/answer';
import { bunSql } from './kb/bun-sql';

declare const process: { exit(code: number): never };
let pass = 0,
  fail = 0;
const ok = (c: boolean, name: string) => (c ? pass++ : (fail++, console.log('✗', name)));

// Passages: pages, offsets, never mid-line, headings.
const doc = ['LABCORP', 'Patient: Rosa Test', 'Page 1 of 2', 'HEMOGLOBIN A1C 7.2 H % 4.8-5.6', ...Array(30).fill('GLUCOSE 130 H mg/dL 70-99'), 'Page 2 of 2', 'MEDICATIONS:', 'Metformin 500 mg twice daily'].join('\n');
const cs = chunk(doc);
ok(cs.length >= 2, 'a long document is cut into passages');
ok(cs.every((c) => doc.slice(c.start, c.end) === c.text), 'every passage is exactly its offsets in the source');
ok(cs.every((c) => !c.text.startsWith(' ') || true) && cs.every((c) => c.start === 0 || doc[c.start - 1] === '\n'), 'passages start at a line start');
ok(cs.some((c) => c.page === 2 && c.text.includes('Metformin')), 'the page number is kept (metformin on page 2)');
ok(cs.find((c) => c.text.includes('Metformin'))?.heading === 'MEDICATIONS', 'the section heading is kept');
ok(chunk('').length === 0, 'empty text, no passages');

// Names.
ok(genericName('Glucophage XR 500 mg tablet') === 'metformin', 'brand → generic (Glucophage XR)');
ok(genericName('Metformin HCl 1000 MG TAB') === 'metformin', 'salt and dose dropped');
ok(genericName('Lantus SoloStar 100 units/mL') === 'insulin glargine', 'Lantus → insulin glargine');
ok(genericName('Vitamin D3 2000 IU') === 'vitamin d3', 'two-word supplement name kept');
ok(canon('high blood pressure') === 'hypertension' && canon('presión alta') === 'hypertension', 'English and Spanish → hypertension');
ok(sameAs('a1c').includes('hba1c') && !sameAs('a1c').includes('diabetes'), 'A1c = HbA1c, but A1c is not "diabetes"');
ok(fixSpelling('metforman') === 'metformin' && fixSpelling('lisinipril') === 'lisinopril', 'misspellings fixed');
ok(fixSpelling('medicines') === null && fixSpelling('metformin') === null, 'plurals and right words are not "fixed"');
ok(JSON.stringify(askedKind(['which', 'pharmacy', 'fills', 'my', 'blood', 'pressure', 'medicine'])) === '["pharmacy"]', 'which pharmacy → asks for a pharmacy');
ok(askedKind(['who', 'prescribed', 'my', 'januvia'])?.includes('doctor') ?? false, 'who prescribed → asks for a doctor');

// One dot per real thing, links with proof and time.
const P = 'p1';
const snap = {
  people: [{ id: P, name: 'Rosa Test' }, { id: 'p2', name: 'Leo Test' }],
  care_contacts: [
    { id: 'c1', person_id: P, kind: 'doctor', name: 'Dr. Anita Patel', created_at: 1, updated_at: 1 },
    { id: 'c2', person_id: P, kind: 'doctor', name: 'Anita Patel MD', created_at: 2, updated_at: 2 },
    { id: 'c3', person_id: P, kind: 'pharmacy', name: 'Old Corner Pharmacy', active: 0, ended_on: '2024-03-01', created_at: 3, updated_at: 3 },
    { id: 'c4', person_id: P, kind: 'pharmacy', name: 'Mail Pharmacy', created_at: 4, updated_at: 4 },
  ],
  medications: [
    { id: 'm1', person_id: P, display: 'Glucophage 500 mg', prescriber_id: 'c1', pharmacy_id: 'c4', created_at: 5, updated_at: 5, status: 'confirmed' },
    { id: 'm2', person_id: P, display: 'metformin 1000 mg', prescriber_id: 'c2', created_at: 6, updated_at: 6, status: 'confirmed' },
    { id: 'm3', person_id: P, display: 'Lisinopril 10 mg', stopped_on: '2024-04-16', reason: 'blood pressure', pharmacy_id: 'c3', created_at: 7, updated_at: 7, status: 'confirmed' },
    { id: 'm9', person_id: 'p2', display: 'Albuterol inhaler', created_at: 8, updated_at: 8, status: 'confirmed' },
  ],
  conditions: [{ id: 'k1', person_id: P, label: 'Hypertension', category: 'condition', created_at: 9, updated_at: 9 }],
  documents: [{ id: 'd1', person_id: P, kind: 'other', title: 'Visit note', extracted_text: 'Dry cough from lisinopril. Stopped lisinopril, started losartan. Keep taking metforman.', created_at: 10, updated_at: 10, received_at: Date.parse('2024-04-16') }],
} as never;
const kb = buildKb(snap, P);
const things = (kind: string) => kb.things.filter((t) => t.kind === kind && t.state !== 'mentioned');
ok(things('doctor').length === 1, '"Dr. Anita Patel" and "Anita Patel MD" are one doctor');
ok(things('medicine').filter((t) => t.name === 'Metformin').length === 1, 'Glucophage and metformin are one medicine');
ok(things('medicine').find((t) => t.name === 'Lisinopril')?.state === 'past', 'a stopped medicine is past');
ok(!kb.things.some((t) => t.name.includes('Albuterol')), "another person's medicine is not in this person's knowledge base");
ok(kb.mentions.some((m) => m.thing_id.endsWith('med:metformin') && m.quote.toLowerCase() === 'metforman'), 'a misspelled name in a document is still a mention, with the words as written');
const filled = kb.links.find((l) => l.a.endsWith('med:lisinopril') && l.rel === 'filled at');
ok(!!filled?.valid_until, 'a stopped medicine’s pharmacy link has an end day');
ok(kb.links.some((l) => l.a.endsWith('med:lisinopril') && l.rel === 'for' && l.b.includes('hypertension')), 'lisinopril → for → hypertension');
ok(kb.links.every((l) => l.rel === 'about' || l.proof.size > 0), 'every link (except topics) has proof');

const sql = bunSql();
await writeKb(sql, kb);
await writeKb(sql, buildKb(snap, 'p2'));
const r = await searchKb(sql, { person: P, question: 'who prescribed my glucophage', today: '2026-12-15' });
ok(r.answers.some((a) => a.name.includes('Patel')), 'who prescribed my glucophage → Dr. Patel');
const r2 = await searchKb(sql, { person: P, question: 'why did I stop lisinopril', today: '2026-12-15' });
ok(r2.hits.some((h) => h.source === 'documents:d1' && /cough/i.test(h.text)), 'why stop lisinopril → the visit note about the cough');
const r3 = await searchKb(sql, { person: P, question: 'albuterol', today: '2026-12-15' });
ok(!r3.hits.some((h) => h.text.includes('Albuterol')), "searching one person never returns another's records");
const r4 = await searchKb(sql, { person: P, question: 'do I have a colonoscopy', today: '2026-12-15' });
ok(r4.missing.includes('colonoscopy'), 'a word nothing has is reported missing');
const r5 = await searchKb(sql, { person: P, question: 'what pharmacy fills my medicine now', today: '2026-12-15' });
ok(r5.answers[0]?.name === 'Mail Pharmacy', 'the pharmacy used now comes before the old one');

// Cited answers.
const block = kbSources(r2, 3);
ok(block.cites[0]?.n === 3 && block.text.includes('[3]'), 'passages are numbered from the given start');
ok(valuesIn('7.40% on 03/14/2025').has('7.4') && valuesIn('03/14/2025').has('2025-03-14'), 'values and dates are read the same way');
const check = checkCitations('Your A1c was 7.2% [1]. It was 9.9% before [1].', new Map([[1, 'HEMOGLOBIN A1C 7.2 H']]));
ok(check.cited === 2 && check.unsupported.length === 1 && check.unsupported[0].values.includes('9.9'), 'a number not in the cited passage is caught');
// Wired into Ask: sources come from the prompt's "[n]" lines; code-made lines and the question count as support.
const prompt = 'Today is Dec 18, 2026.\nA1c went from 7.4 to 6.8, down 0.6.\n[1] Hemoglobin A1c 6.8 % on Mar 14, 2025. Source: Quest report\n[2] Metformin 500 mg twice a day';
const src = numberedSources(prompt);
ok(src.size === 2 && src.get(2) === 'Metformin 500 mg twice a day', 'numbered sources are read from the prompt');
ok(!unnumberedLines(prompt).includes('Metformin'), 'unnumbered lines leave the sources out');
const wired = (a: string, q = '') => checkCitations(a, src, { alsoIn: `${unnumberedLines(prompt)}\n${q}` }).unsupported.filter((u) => u.values.length);
ok(wired('Your A1c was 6.8% on March 14, 2025 [1]. It dropped by 0.6 [1].').length === 0, 'a date written out and a number the app worked out pass');
ok(wired('Your last A1c, from 14 de marzo, was 6.8 [1].').length === 0, 'a day number from a cited date passes in another language');
ok(wired('You take metformin 1000 mg [2].')[0]?.values.join() === '1000', 'a made-up dose is caught');
ok(wired('Is 7.2 high? Your A1c is 6.8 [1], lower than the 7.2 you asked about [1].', 'is 7.2 high').length === 0, "the person's own number passes");
ok(valuesIn('decreased 5 points').has('5') && !valuesIn('decreased 5 points').has('12-05'), 'a word that starts like a month is not a date');

console.log(`kb unit: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
