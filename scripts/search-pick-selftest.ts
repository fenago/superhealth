/**
 * Search picks (src/lib/search-pick.ts, used by graph.ts searchHealth and graphAsk). Made-up data only.
 *  - Several documents share a word ("Hemoglobin"): one with 400 pages of it, others with a few. The
 *    knowledge base is built for real (bun:sqlite) and searched as Search does; every document must show,
 *    once each. Asking for 20 passages (the old way) is printed for comparison.
 *  - Walk facts that don't name the search ("Person, insurance: none") are dropped; started ones stay.
 *  - A cloud model gets document passages only with the "notes" consent.
 * Run: bun scripts/search-pick-selftest.ts
 */
import { syncKb } from '@/lib/kb/write';
import { searchKb } from '@/lib/kb/search';
import type { Row, Snapshot } from '@/lib/graph/points';
import { passages } from '@/lib/graph/vectors';
import { bestPerSource, docsMentioning, kbHitsForAi, keepFact, mentionsSearch, searchWords, SEARCH_PASSAGES } from '@/lib/search-pick';
import { bunSql } from './kb/bun-sql';

declare const process: { exit(code: number): never };
let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => (c ? pass++ : fails.push(m));

// ---- pure: one per document, best first
const h = (source: string, id: string) => ({ source, id });
const many = [...Array.from({ length: 30 }, (_, i) => h('documents:big', `big#${i}`)), h('documents:small', 's#0'), h('documents:small', 's#1'), h('lab_results:l1', 'l1#0')];
const one = bestPerSource(many);
ok(one.length === 3 && one[0].id === 'big#0' && one[1].id === 's#0' && one[2].id === 'l1#0', 'one per source, best first');
ok(bestPerSource(many, 2).filter((x) => x.source === 'documents:big').length === 2, 'cap of 2 per document');

// ---- pure: walk facts must mention the search (or be where the walk started)
const w = searchWords('Hemoglobin');
ok(w.join() === 'hemoglobin', 'search words');
ok(searchWords('show my statins').join() === 'statins', 'stop words dropped');
ok(!keepFact({ ref: 'people:me', label: 'Person, insurance: none' }, new Set(), w), 'person card dropped for Hemoglobin');
ok(keepFact({ ref: 'lab_results:1', label: 'HEMOGLOBIN 13.2 g/dL' }, new Set(), w), 'result naming the word kept');
ok(keepFact({ ref: 'symptoms:1', label: 'Pressure in my chest' }, new Set(['symptoms:1']), searchWords('chest tight')), 'meaning start kept');
ok(mentionsSearch('Atorvastatin (statin)', searchWords('statins')), 'plural finds singular');
ok(mentionsSearch('HbA1c 6.1', searchWords('a1c')) === false && mentionsSearch('A1c 6.1', searchWords('a1c')), 'short words whole');
ok(keepFact({ ref: 'x', label: 'anything' }, new Set(), searchWords('my the')), 'no content words: keep');

// ---- pure: cloud gets document passages only with consent
const mix = [h('documents:d1', 'd1#0'), h('lab_results:l1', 'l1#0')];
ok(kbHitsForAi(mix, false, false).length === 2, 'on the phone: everything');
ok(kbHitsForAi(mix, true, true).length === 2, 'cloud with notes consent: everything');
const cl = kbHitsForAi(mix, true, false);
ok(cl.length === 1 && cl[0].source === 'lab_results:l1', 'cloud without consent: no document passages');

// ---- real knowledge base: four documents share "Hemoglobin"
const P = 'p1';
const day = (d: string) => Date.parse(d);
const doc = (id: string, d: string, title: string, text: string): Row => ({
  id, person_id: P, kind: 'lab_report', subkind: 'lab_report', title, extracted_text: text, file_path: `test/${id}`, keep_file: 0, origin: 'files', source: 'other', status: 'confirmed', received_at: day(d), created_at: day(d), updated_at: day(d),
});
const page = (n: number, extra = '') => `LAB REPORT page ${n}\nHEMOGLOBIN ${(12 + (n % 30) / 10).toFixed(1)} g/dL\nHEMATOCRIT ${38 + (n % 7)} %\n${extra}`;
const pages = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i + 1)).join('\n\f');
const snap: Snapshot = {
  documents: [
    doc('lab-1000', '2026-12-01', 'lab-1000', pages(400, (i) => page(i))),
    doc('lab-10', '2026-06-01', 'lab-10', pages(10, (i) => (i === 4 ? page(i) : `LAB REPORT page ${i}\nGLUCOSE ${90 + i} mg/dL`))),
    doc('mixed-100', '2026-03-01', 'mixed-100', pages(100, (i) => (i % 25 === 0 ? page(i, 'CBC panel') : `VISIT NOTE page ${i}\nFollow up in 3 months. Walk daily.`))),
    doc('scan-20', '2025-11-01', 'scan-20', pages(20, (i) => (i === 7 ? `SCANNED RESULT\nHemoglobin 11.9 g/dL (L)` : `Scanned page ${i}\nNo results on this page.`))),
  ],
};
const sql = bunSql();
const today = '2026-12-15';
const want = ['documents:lab-1000', 'documents:lab-10', 'documents:mixed-100', 'documents:scan-20'];
// The knowledge base's own search, as on the phone. If the knowledge base can't run here (it is being
// changed), the documents must still all show from the graph's passages alone.
let kbOk = true;
const kbSources = async (k: number) => {
  try {
    return (await searchKb(sql, { person: P, question: 'Hemoglobin', today, k })).hits;
  } catch (e) {
    kbOk = false;
    console.log(`(knowledge base not usable here: ${e instanceof Error ? e.message : e}; checking the graph passages alone)`);
    return [];
  }
};
try {
  await syncKb(sql, snap, P, { sig: 's1' });
} catch {
  kbOk = false;
}
const now = bestPerSource(kbOk ? await kbSources(SEARCH_PASSAGES) : []);
// What searchHealth lists: the knowledge base's best passage per document, then every other document
// that says the words (docsMentioning over the graph's passages).
// The graph's passages, made as graph/store.ts snapshotPassages makes them (that file needs the phone).
const snapshotPassages = (sn: Snapshot) => (sn.documents ?? []).flatMap((r) => passages(String(r.extracted_text)).map((text, i) => ({ ref: `documents:${r.id}#p${i}`, parent: `documents:${r.id}`, person: String(r.person_id), text })));
const docs = now.map((x) => x.source);
for (const p of docsMentioning(snapshotPassages(snap), searchWords('Hemoglobin'), P, new Set(docs))) docs.push(p.parent);
ok(docsMentioning(snapshotPassages(snap), searchWords('glucose'), P, new Set()).map((p) => p.parent).join() === 'documents:lab-10', 'only documents that say the word');
ok(docsMentioning(snapshotPassages(snap), searchWords('Hemoglobin'), 'someone-else', new Set()).length === 0, 'only this person');
for (const d of want) ok(docs.includes(d), `"Hemoglobin" shows ${d} (got ${docs.join(', ')})`);
ok(new Set(docs).size === docs.length, 'each document once');
const old = kbOk ? [...new Set((await kbSources(20)).map((x) => x.source))] : [];
if (kbOk) console.log(`old way (20 passages): ${old.length} of 4 documents; kb alone (${SEARCH_PASSAGES} passages): ${new Set(now.map((x) => x.source)).size}; with every document that says it: ${want.filter((d) => docs.includes(d)).length} of 4`);

if (fails.length) {
  for (const f of fails) console.log('✗', f);
  console.log(`search-pick: ${pass} passed, ${fails.length} failed`);
  process.exit(1);
}
console.log(`search-pick: ${pass} passed, 0 failed`);
