// Checks the knowledge-base test set (scripts/kb-testset): rows, proof quotes and questions.
// Run: bun scripts/kb-testset-selftest.ts   (exits non-zero on any problem)
import { KB, KB_TODAY } from './kb-testset/generate';
import { KB_QUESTIONS } from './kb-testset/questions';
// The part-2 people (Walter, Joan, Nina) are checked with the rest; their questions point at rows that exist.
import { KB_HELDOUT2, KB_QUESTIONS2 } from './kb-testset/questions2';

declare const process: { exit(code: number): never };
const t0 = performance.now();
let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => (c ? pass++ : fails.push(m));

const DOC_KINDS = new Set(['pill_bottle', 'lab_report', 'bill', 'insurance_card', 'visit_audio', 'visit_notes', 'other']);
const SOURCES = new Set(['typed', 'interview', 'photo', 'barcode', 'chat', 'ai', 'healthkit', 'migrated', 'other']);
const NO_STATUS = new Set(['people', 'provenance']);
const people = new Set((KB.people ?? []).map((r) => r.id));
ok(people.has('rosa') && people.has('leo'), 'people rosa and leo exist');

// ---- rows
const byRef = new Map<string, Record<string, any>>();
for (const [table, rows] of Object.entries(KB)) {
  const ids = new Set<string>();
  for (const r of rows) {
    const ref = `${table}:${r.id}`;
    ok(typeof r.id === 'string' && r.id.length > 0, `${ref}: has an id`);
    ok(!ids.has(r.id), `${ref}: id unique in ${table}`);
    ids.add(r.id);
    byRef.set(ref, r);
    ok(typeof r.created_at === 'number' && Number.isFinite(r.created_at), `${ref}: created_at is ms`);
    if (table !== 'provenance') ok(typeof r.updated_at === 'number', `${ref}: updated_at is ms`);
    if (table !== 'people') ok(people.has(r.person_id), `${ref}: person_id ${r.person_id} is a person`);
    if (!NO_STATUS.has(table)) ok(r.status === 'confirmed' || r.status === 'suggested', `${ref}: status`);
    if ('source' in r && table !== 'provenance') ok(SOURCES.has(r.source), `${ref}: source ${r.source} allowed`);
    ok(r.created_at <= Date.UTC(2026, 11, 16), `${ref}: not saved after ${KB_TODAY}`);
  }
}
const personOf = (ref: string) => {
  const r = byRef.get(ref);
  if (!r) return undefined;
  return ref.startsWith('people:') ? r.id : r.person_id;
};
// documents
for (const d of KB.documents) {
  ok(DOC_KINDS.has(d.kind), `documents:${d.id}: kind ${d.kind}`);
  ok(typeof d.extracted_text === 'string' && d.extracted_text.trim().length > 20, `documents:${d.id}: has text`);
  ok(d.keep_file === 0, `documents:${d.id}: keep_file 0`);
  ok(!!d.title && !!d.subkind && !!d.file_path, `documents:${d.id}: title, subkind, file_path`);
  ok(!/\(\d{3}\) (?!555-)\d{3}-\d{4}|\b1-8\d\d-(?!555-)\d{3}-\d{4}/.test(d.extracted_text), `documents:${d.id}: only 555 phone numbers`);
}
// links between rows
const fk = (table: string, col: string, target: string) => {
  for (const r of KB[table] ?? []) {
    const v = r[col];
    if (v == null) continue;
    const ref = `${target}:${v}`;
    ok(byRef.has(ref), `${table}:${r.id}.${col} -> ${ref} exists`);
    ok(personOf(ref) === r.person_id, `${table}:${r.id}.${col} -> ${ref} same person`);
  }
};
fk('medications', 'prescriber_id', 'care_contacts');
fk('medications', 'pharmacy_id', 'care_contacts');
fk('med_prices', 'medication_id', 'medications');
fk('prescriptions', 'medication_id', 'medications');
fk('prescriptions', 'prescriber_id', 'care_contacts');
fk('prescriptions', 'pharmacy_id', 'care_contacts');
fk('prescriptions', 'document_id', 'documents');
fk('contact_events', 'contact_id', 'care_contacts');
fk('contact_events', 'document_id', 'documents');
fk('visit_summaries', 'event_id', 'contact_events');
fk('lab_results', 'report_id', 'lab_reports');
fk('lab_results', 'lab_id', 'care_contacts');
fk('lab_results', 'supersedes_id', 'lab_results');
fk('lab_reports', 'supersedes_report_id', 'lab_reports');
fk('bills', 'from_contact_id', 'care_contacts');
fk('bills', 'document_id', 'documents');
fk('bills', 'eob_id', 'bills');
fk('bills', 'coverage_id', 'coverages');
fk('care_orders', 'from_contact_id', 'care_contacts');
fk('care_orders', 'to_contact_id', 'care_contacts');
for (const r of KB.lab_reports) for (const id of JSON.parse(r.document_ids ?? '[]')) ok(personOf(`documents:${id}`) === r.person_id, `lab_reports:${r.id}: document ${id} exists, same person`);

// provenance: the quote is a real substring of its document
const text = new Map(KB.documents.map((d) => [d.id, String(d.extracted_text)]));
for (const p of KB.provenance) {
  const ent = `${p.entity_table}:${p.entity_id}`;
  ok(byRef.has(ent), `provenance ${p.id}: entity ${ent} exists`);
  ok(personOf(ent) === p.person_id, `provenance ${p.id}: entity same person`);
  ok(text.has(p.document_id), `provenance ${p.id}: document ${p.document_id} exists`);
  ok(personOf(`documents:${p.document_id}`) === p.person_id, `provenance ${p.id}: document same person`);
  ok(typeof p.quote === 'string' && p.quote.length > 3 && (text.get(p.document_id) ?? '').includes(p.quote), `provenance ${p.id}: quote is in ${p.document_id}: ${JSON.stringify(p.quote)}`);
  ok(p.decision === 'accepted', `provenance ${p.id}: decision accepted`);
}

// story checks
const a1c = KB.lab_results.filter((r) => r.test_key === 'a1c' && r.person_id === 'rosa' && !String(r.id).startsWith('lr-va')).sort((a, b) => a.observed_on.localeCompare(b.observed_on));
ok(a1c[0]?.value === 8.9 && a1c[a1c.length - 1]?.value === 6.8, 'A1c story 8.9 -> 6.8');
ok(a1c.some((r, i) => i > 0 && r.value > a1c[i - 1].value), 'A1c story has a bump');
const med = (id: string) => byRef.get(`medications:${id}`)!;
ok(med('med-lisinopril').stopped_on === '2024-04-16' && med('med-losartan').started_on === '2024-04-16', 'lisinopril -> losartan 2024');
ok(med('med-metformin500').stopped_on === med('med-metformin1000').started_on, 'metformin 500 -> 1000');
ok(med('med-glargine').started_on.startsWith('2025'), 'insulin glargine started 2025');
ok(byRef.get('care_contacts:cc-ruiz')!.active === 0 && !!byRef.get('care_contacts:cc-ruiz')!.ended_on, 'old doctor inactive with ended_on');
ok(KB.lab_results.some((r) => r.result_status === 'corrected' && r.supersedes_id), 'one corrected lab');
ok(KB.lab_results.filter((r) => r.sensitive === 1).length >= 2, 'sensitive results present');
const bb = text.get('doc-va-bluebutton') ?? '';
ok(bb.split('\n').length >= 2500, `Blue Button is long (${bb.split('\n').length} lines)`);
ok(KB.documents.length >= 300, `300+ documents (${KB.documents.length})`);

// ---- questions
const CATS = ['lookup', 'trend', 'multihop', 'temporal', 'synonym', 'misspelling', 'spanish', 'document', 'notcovered', 'private', 'isolation'];
ok(KB_QUESTIONS.length >= 180, `180+ questions (${KB_QUESTIONS.length})`);
const qids = new Set<string>();
for (const q of KB_QUESTIONS) {
  ok(!qids.has(q.id), `${q.id}: question id unique`);
  qids.add(q.id);
  ok(CATS.includes(q.cat), `${q.id}: category ${q.cat}`);
  const who = q.person ?? 'rosa';
  for (const r of q.records ?? []) ok(byRef.has(r) && personOf(r) === who, `${q.id}: record ${r} exists and belongs to ${who}`);
  for (const r of q.never ?? []) ok(byRef.has(r), `${q.id}: never ${r} exists`);
  for (const r of q.never ?? []) ok(!(q.records ?? []).includes(r), `${q.id}: ${r} is not both needed and never`);
  for (const p of q.passages ?? []) {
    const id = p.doc.replace(/^documents:/, '');
    ok(p.doc.startsWith('documents:') && text.has(id), `${q.id}: passage doc ${p.doc} exists`);
    ok(personOf(`documents:${id}`) === who, `${q.id}: passage doc ${p.doc} belongs to ${who}`);
    ok(p.has.length >= 4 && (text.get(id) ?? '').includes(p.has), `${q.id}: passage text is in ${p.doc}: ${JSON.stringify(p.has)}`);
  }
  if (q.notCovered) ok(!(q.records?.length || q.passages?.length), `${q.id}: not-covered needs nothing`);
  else ok((q.records?.length ?? 0) + (q.passages?.length ?? 0) > 0, `${q.id}: has an answer (records or passages)`);
  if (q.cloudHidden) ok((q.records ?? []).some((r) => byRef.get(r)?.sensitive === 1) || (q.passages ?? []).length > 0, `${q.id}: private question points at sensitive data`);
}
for (const c of CATS) ok(KB_QUESTIONS.some((q) => q.cat === c), `has ${c} questions`);
// Part-2 questions: every ref exists and belongs to the asking person; every passage string is in its document.
for (const q of [...KB_QUESTIONS2, ...KB_HELDOUT2]) {
  for (const r of [...(q.records ?? []), ...(q.never ?? []), ...(q.before ?? []), ...(q.cloudRecords ?? [])]) ok(personOf(r) === q.person, `${q.id}: ${r} exists and is ${q.person}'s`);
  for (const p of [...(q.passages ?? []), ...(q.neverPassages ?? [])]) {
    const d = KB.documents.find((x) => `documents:${x.id}` === p.doc);
    ok(!!d && d.person_id === q.person && String(d.extracted_text).includes(p.has), `${q.id}: passage text is in ${p.doc}: ${JSON.stringify(p.has)}`);
  }
  ok(!!q.notCovered === !((q.records?.length ?? 0) + (q.passages?.length ?? 0)), `${q.id}: not-covered exactly when it has no answer`);
}

// ---- counts
const ms = performance.now() - t0;
console.log(`KB test set (today ${KB_TODAY})`);
console.log(`documents: ${KB.documents.length} (rosa ${KB.documents.filter((d) => d.person_id === 'rosa').length}, leo ${KB.documents.filter((d) => d.person_id === 'leo').length}); Blue Button ${bb.split('\n').length} lines; total text ${Math.round([...text.values()].reduce((s, t) => s + t.length, 0) / 1024)} KB`);
const sub: Record<string, number> = {};
for (const d of KB.documents) sub[d.subkind] = (sub[d.subkind] ?? 0) + 1;
console.log('documents by subkind:', Object.entries(sub).map(([k, v]) => `${k} ${v}`).join(', '));
console.log('rows:', Object.entries(KB).map(([t, r]) => `${t} ${r.length}`).join(', '));
const qc: Record<string, number> = {};
for (const q of KB_QUESTIONS) qc[q.cat] = (qc[q.cat] ?? 0) + 1;
console.log(`questions: ${KB_QUESTIONS.length} —`, Object.entries(qc).map(([k, v]) => `${k} ${v}`).join(', '));
console.log(`checks: ${pass} passed, ${fails.length} failed (${ms.toFixed(0)} ms)`);
for (const f of fails.slice(0, 60)) console.log('FAIL', f);
if (fails.length) process.exit(1);
