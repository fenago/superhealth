/**
 * Makes the small test set the hidden graph test screen runs on the phone (src/app/(home,you,map,more)/graph-test.tsx).
 *
 *   bun scripts/make-device-testset.ts          writes assets/graph-test/device-testset.json
 *
 * EVERYTHING IS MADE UP. It takes the invented test people of scripts/kb-testset (Rosa and her son Leo) and
 * keeps a small part: every record row, but only the documents the chosen questions need plus a few others
 * (no document over 30 KB, so the 3,000-line export stays out), and their provenance rows. About 60 questions,
 * spread over every category. Deterministic: the same file every run.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import { KB, KB_TODAY } from './kb-testset/generate';
import { KB_QUESTIONS, type KbQ } from './kb-testset/questions';
import type { Row, Snapshot } from '@/lib/graph/points';

const fs: { writeFileSync(p: string, d: string): void; mkdirSync(p: string, o: { recursive: boolean }): void } = require('node:fs');
declare const process: { exit(code: number): never };

const OUT_DIR = 'assets/graph-test';
const OUT = `${OUT_DIR}/device-testset.json`;
const MAX_DOC = 30_000;
const EXTRA_DOCS = 24;
/** How many questions to keep from each category (about 60 in all). */
const PER_CAT: Record<KbQ['cat'], number> = { lookup: 7, trend: 4, multihop: 6, temporal: 8, synonym: 6, misspelling: 4, spanish: 4, document: 8, notcovered: 5, private: 3, isolation: 5 };

const docSize = new Map((KB.documents ?? []).map((d) => [`documents:${d.id}`, String(d.extracted_text ?? '').length]));
const docsOf = (q: KbQ) => [...(q.records ?? []).filter((r) => r.startsWith('documents:')), ...(q.passages ?? []).map((p) => p.doc)];
const fits = (q: KbQ) => docsOf(q).every((d) => (docSize.get(d) ?? 0) <= MAX_DOC);

// Every k-th question of each category that fits, so each kind of question is covered.
const picked: KbQ[] = [];
for (const [cat, n] of Object.entries(PER_CAT) as [KbQ['cat'], number][]) {
  const pool = KB_QUESTIONS.filter((q) => q.cat === cat && fits(q));
  const step = Math.max(1, Math.floor(pool.length / n));
  for (let i = 0; i < pool.length && picked.filter((q) => q.cat === cat).length < n; i += step) picked.push(pool[i]);
}

const want = new Set(picked.flatMap(docsOf));
// A few more small documents, so search has something to pass over.
const extra = (KB.documents ?? [])
  .filter((d) => !want.has(`documents:${d.id}`) && String(d.extracted_text ?? '').length <= 4_000)
  .filter((_, i) => i % 7 === 0)
  .slice(0, EXTRA_DOCS);
for (const d of extra) want.add(`documents:${d.id}`);

const snapshot: Snapshot = {};
for (const [table, rows] of Object.entries(KB) as [string, Row[]][]) {
  if (table === 'documents') snapshot[table] = rows.filter((d) => want.has(`documents:${d.id}`));
  else if (table === 'provenance') snapshot[table] = rows.filter((p) => !p.document_id || want.has(`documents:${p.document_id}`));
  else snapshot[table] = rows;
}

// Checks: every wanted ref is in the snapshot, and nothing looks like a real phone number.
const refs = new Set(Object.entries(snapshot).flatMap(([t, rows]) => rows.map((r) => `${t}:${r.id}`)));
const bad = picked.flatMap((q) => [...(q.records ?? []), ...(q.passages ?? []).map((p) => p.doc)].filter((r) => !refs.has(r)).map((r) => `${q.id}: ${r}`));
const text = JSON.stringify(snapshot);
const phones = text.match(/\(\d{3}\) (?!555-)\d{3}-\d{4}/g) ?? [];
if (bad.length || phones.length) {
  console.log('FAIL', bad.slice(0, 10), phones.slice(0, 5));
  process.exit(1);
}

const out = {
  note: 'Synthetic test data (scripts/kb-testset). Every person, doctor, place and value is made up. Made by scripts/make-device-testset.ts.',
  version: 1,
  today: KB_TODAY,
  people: (snapshot.people ?? []).map((p) => p.id),
  questions: picked.map((q) => ({ id: q.id, q: q.q, cat: q.cat, person: q.person ?? 'rosa', records: q.records, passages: q.passages, never: q.never, notCovered: q.notCovered, cloudHidden: q.cloudHidden })),
  snapshot,
};
fs.mkdirSync(OUT_DIR, { recursive: true });
const json = JSON.stringify(out);
fs.writeFileSync(OUT, json);
console.log(`${OUT}: ${picked.length} questions, ${snapshot.documents.length} documents, ${refs.size} rows, ${Math.round(json.length / 1024)} KB`);
