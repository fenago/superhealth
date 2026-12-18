/**
 * One document per file, words in parts (src/lib/repo/doc-parts.ts): save, read one part, read in
 * order, the whole text, the same file twice, a crash mid-save leaving nothing, delete taking the parts,
 * the knowledge base's whole-text fill, and passage offsets pointing at the right part.
 * bun:sqlite with the app's real tables; made-up text only. Run: bun scripts/doc-parts-selftest.ts
 */
import { chunk } from '@/lib/kb/chunk';
import { textHash } from '@/lib/repo/backfill';
import { documentFullText, documentTextParts, fillFullTexts, partAt, partCount, partsOf, partText, saveParted, type DocPart, type PartsSql } from '@/lib/repo/doc-parts';
import { NEW_TABLES_DDL, V1_DDL, V2_DDL } from '@/lib/repo/schema';
import { bunSql } from './kb/bun-sql';

declare const process: { exit(code: number): never };
let pass = 0,
  fail = 0;
const ok = (c: boolean, name: string) => (c ? pass++ : (fail++, console.log('✗', name)));

const s = bunSql();
s.db.exec('PRAGMA foreign_keys = ON');
s.db.exec(V1_DDL);
s.db.exec(V2_DDL);
s.db.exec('ALTER TABLE documents ADD COLUMN text_hash TEXT');
s.db.exec(NEW_TABLES_DDL);
s.db.exec(NEW_TABLES_DDL); // idempotent
s.db.exec("INSERT INTO people (id, name, relation, created_at, updated_at) VALUES ('p1', 'Test', 'other', 1, 1)");
const sql = s as unknown as PartsSql;

let n = 0;
const insertDoc = (id: string) => async (first: string) => {
  await sql.run("INSERT INTO documents (id, person_id, kind, file_path, extracted_text, created_at, updated_at) VALUES (?, 'p1', 'other', '', ?, ?, ?)", id, first, ++n, n);
};
async function* gen(ps: DocPart[], boom = -1): AsyncGenerator<DocPart> {
  for (let i = 0; i < ps.length; i++) {
    if (i === boom) throw new Error('crash');
    yield ps[i];
  }
}

// A made-up 1,000-page export: pages split by form feeds, cut into parts at page ends.
const pages = Array.from({ length: 30 }, (_, i) => `Page ${i + 1} visit note. Glucose ${90 + i} mg/dL. Marker M${i + 1}.`);
const whole = pages.join('\n\f');
const cuts = [0, 10, 20, 30].map((p) => pages.slice(0, p).join('\n\f').length);
const parts: DocPart[] = [
  { text: whole.slice(0, cuts[1]), pageFrom: 1, pageTo: 10 },
  { text: whole.slice(cuts[1], cuts[2]), pageFrom: 11, pageTo: 20 },
  { text: whole.slice(cuts[2]), pageFrom: 21, pageTo: 30 },
];
ok(parts.map((p) => p.text).join('') === whole, 'test parts join to the whole text');

const r1 = await saveParted(sql, { id: 'd1', personId: 'p1', insert: insertDoc('d1'), hash: textHash }, parts[0], gen(parts.slice(1)));
ok(r1.id === 'd1' && !r1.existed && r1.parts === 3, 'saved as one document with 3 parts');
const docs = await sql.all<{ id: string }>('SELECT id FROM documents');
ok(docs.length === 1, 'one documents row (the list shows one row)');
const info = await partsOf(sql, 'd1');
ok(info.length === 3 && info[1].start === parts[0].text.length && info[2].start === parts[0].text.length + parts[1].text.length, 'each part knows where it starts in the whole text');
ok(info[1].pageFrom === 11 && info[2].pageTo === 30 && info[0].pageFrom === 1, 'and its pages');
ok((await partCount(sql, 'd1')) === 3 && (await partCount(sql, 'nope')) === 0, 'part count');
ok((await partText(sql, 'd1', 1)) === parts[1].text && (await partText(sql, 'd1', 0)) === parts[0].text && (await partText(sql, 'd1', 9)) === null, 'one part at a time');
const seq: string[] = [];
for await (const t of documentTextParts(sql, 'd1')) seq.push(t);
ok(seq.length === 3 && seq.join('') === whole, 'read in order, one part at a time');
ok((await documentFullText(sql, 'd1')) === whole, 'the whole text');

// A passage cited by Ask points at the right part and the right words.
const cs = chunk(whole);
const c25 = cs.find((c) => c.text.includes('M25'))!;
const at = partAt(info, c25.start);
const local = (await partText(sql, 'd1', at))!.slice(c25.start - info[at].start, c25.end - info[at].start);
ok(at === 2 && local === c25.text && c25.page === 25, 'a passage on page 25 is found in part 3, word for word');

// The same file again: one document.
const r2 = await saveParted(sql, { id: 'd2', personId: 'p1', insert: insertDoc('d2'), hash: textHash }, parts[0], gen(parts.slice(1)));
ok(r2.existed && r2.id === 'd1', 'the same parts again return the first document');
ok((await sql.all('SELECT id FROM documents')).length === 1 && (await sql.all("SELECT * FROM document_parts WHERE document_id = 'd2'")).length === 0, 'and leave nothing behind');

// A crash mid-save leaves nothing.
let threw = false;
try {
  await saveParted(sql, { id: 'd3', personId: 'p1', insert: insertDoc('d3'), hash: textHash }, { text: 'Other file start.' }, gen([{ text: 'two' }, { text: 'three' }], 1));
} catch {
  threw = true;
}
ok(threw && !(await sql.all("SELECT id FROM documents WHERE id = 'd3'")).length && !(await sql.all("SELECT * FROM document_parts WHERE document_id = 'd3'")).length, 'a crash mid-save leaves no half document');

// The knowledge base's fill: only parted rows get the whole text.
await insertDoc('d4')('A short note.');
const rows: { id: string; extracted_text: string | null }[] = [
  { id: 'd1', extracted_text: parts[0].text },
  { id: 'd4', extracted_text: 'A short note.' },
];
const filled = await fillFullTexts(sql, 'p1', rows);
ok(filled === 1 && rows[0].extracted_text === whole && rows[1].extracted_text === 'A short note.', 'the knowledge base gets the whole text of a parted document only');

// Deleting the document deletes its parts.
await sql.run("DELETE FROM documents WHERE id = 'd1'");
ok(!(await sql.all("SELECT * FROM document_parts WHERE document_id = 'd1'")).length, 'deleting a document deletes its parts');
// And deleting a person deletes everything.
await saveParted(sql, { id: 'd5', personId: 'p1', insert: insertDoc('d5'), hash: textHash }, parts[0], gen(parts.slice(1)));
await sql.run("DELETE FROM people WHERE id = 'p1'");
ok(!(await sql.all('SELECT * FROM document_parts')).length, 'erasing a person erases their document parts');

// Pages inside parts (lib/doc-pages.ts): the viewer's "Page N of M" and "Go to page".
{
  const { pageBlocks, pagesBefore, partForPage } = await import('@/lib/doc-pages');
  const piece = 'page five\n\fpage six\n\fpage seven';
  ok(pageBlocks(piece, 5).map((b) => `${b.page}:${b.text.trim()}`).join('|') === '5:page five|6:page six|7:page seven', 'blocks know their page');
  ok(pageBlocks('\n\fpage nine\n\fpage ten', 9).map((b) => b.page).join() === '9,10', 'a part starting at a page break starts on its first page');
  ok(pageBlocks('plain words', null).every((b) => b.page === null), 'plain text has no pages');
  ok(pageBlocks('x'.repeat(20000), 1).length >= 3 && pageBlocks('x'.repeat(20000), 1).every((b) => b.page === 1), 'a long page is cut into blocks, same page');
  ok(pagesBefore(piece, piece.indexOf('page seven')) === 2 && pagesBefore('\n\fa\n\fb', 5) === 1, 'pages before a point');
  const ps = [{ pageFrom: 1, pageTo: 400 }, { pageFrom: 401, pageTo: 800 }, { pageFrom: 801, pageTo: 1000 }];
  ok(partForPage(ps, 1) === 0 && partForPage(ps, 143) === 0 && partForPage(ps, 401) === 1 && partForPage(ps, 1000) === 2 && partForPage(ps, 5000) === 2, 'the part that holds a page');
}

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
