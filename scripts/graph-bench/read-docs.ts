/**
 * Free text into the graph, the way the app does it: every saved note, voice note, photo's words and report of the
 * made-up people goes through the app's own readers, and the rows they save are written to a file. The graph
 * benchmark then builds the graph from the notes plus those rows (BENCH_NOTES_ONLY=1 BENCH_READ_FILE=<file>), so
 * links.ts and run.ts measure what talk, paste and Magic Snap put in the graph.
 *
 *   bun scripts/graph-bench/read-docs.ts <out.json> [--ai] [--who rosa]
 *
 * Paths, by the kind of document (the app's own routes):
 *   lab report    → the lab importer's rules reader (reader/labs.ts readLabRules): a report row and its results
 *   pill bottle   → Magic Snap's label reader (snap-parse.ts parseLabelText): the medicine, as Snap saves it
 *   anything else → "paste or talk" (extract.ts extractFacts, rules only, or with the AI with --ai), then the save
 *                   plan (found-plan.ts planFound, what saveFound saves when every item is kept)
 * --ai sends each piece to the local Gemma (127.0.0.1:8765), cached by the server. Synthetic data only.
 */
import { harness, NOTES_ONLY } from '../chat-harness';
import { KB } from '../kb-testset/generate';
import type { Found } from '@/lib/extract';

declare const Bun: { argv: string[]; write(p: string, s: string): Promise<number>; file: (p: string) => { text: () => Promise<string>; exists: () => Promise<boolean> }; CryptoHasher: new (alg: string) => { update(s: string): { digest(enc: 'hex'): string } } };
declare const process: { env: Record<string, string | undefined>; exit(n: number): never };
type R = Record<string, any>;
const args = Bun.argv.slice(2);
const out = args[0];
const useAI = args.includes('--ai');
// --old: bottles and lab reports saved as before (the medicine alone; no lab, pharmacy or doctor contacts).
const OLD = args.includes('--old');
const who = args.includes('--who') ? args[args.indexOf('--who') + 1] : null;
if (!out || !NOTES_ONLY) {
  console.error('usage: BENCH_NOTES_ONLY=1 bun scripts/graph-bench/read-docs.ts <out.json> [--ai] [--who rosa]');
  process.exit(1);
}
const { extractFacts } = require('@/lib/extract') as typeof import('@/lib/extract');
const { planFound, sameDoctor, samePlace } = require('@/lib/found-plan') as typeof import('@/lib/found-plan');
const { extractChecked } = require('@/lib/reader/said') as typeof import('@/lib/reader/said');
const { readLabRules } = require('@/lib/reader/labs') as typeof import('@/lib/reader/labs');
const { parseLabelText } = require('@/lib/snap-parse') as typeof import('@/lib/snap-parse');
const { cleanRow } = require('@/lib/lab-import') as typeof import('@/lib/lab-import');
const { bottleFound, labContacts } = require('@/lib/found-plan') as typeof import('@/lib/found-plan');
const { TODAY } = require('../chat-harness') as typeof import('../chat-harness');

// The ceiling test (with --ai and BENCH_MODEL_FILE=answers.json): the same prompts answered by another model, from
// that file keyed by a hash of system + prompt; unanswered prompts go to <file>.pending.json (see run.ts).
const MODEL_FILE = process.env.BENCH_MODEL_FILE;
const modelAnswers: Record<string, string> = MODEL_FILE && (await Bun.file(MODEL_FILE).exists()) ? JSON.parse(await Bun.file(MODEL_FILE).text()) : {};
const pending: Record<string, { system: string; prompt: string }> = {};
const promptKey = (system: string, prompt: string) => new Bun.CryptoHasher('sha1').update(`${system}\n\u0000\n${prompt}`).digest('hex').slice(0, 16);
if (useAI)
  harness.model = async (system, prompt) => {
    if (MODEL_FILE) {
      const k = promptKey(system, prompt);
      if (modelAnswers[k] != null) return modelAnswers[k];
      pending[k] = { system, prompt };
      return '';
    }
    const r = await fetch('http://127.0.0.1:8765', { method: 'POST', body: JSON.stringify({ system, prompt }) });
    return String(((await r.json()) as { text?: string }).text ?? '');
  };

const TABLE: Record<string, string> = { meds: 'medications', conditions: 'conditions', allergies: 'allergies', labs: 'lab_results', contacts: 'care_contacts', procedures: 'procedures', vaccines: 'vaccines', vitals: 'vitals', loose: 'loose_facts' };
const rows: Record<string, R[]> = {};
let seq = 0;
const put = (table: string, person: string, doc: R, row: R) => {
  const r: R = { id: `read-${++seq}`, person_id: person, status: 'confirmed', created_at: Date.parse(`${String(doc.created_at ?? TODAY).slice(0, 10)}T12:00:00Z`) || 0, document_id: doc.id, ...row };
  r.updated_at = r.created_at;
  (rows[table] ??= []).push(r);
  return r.id as string;
};
const docDay = (d: R) => {
  const t = Number(d.created_at);
  return Number.isFinite(t) && t > 0 ? new Date(t).toISOString().slice(0, 10) : TODAY;
};

const docs = ((KB as R).documents as R[]).filter((d) => d.extracted_text && (!who || d.person_id === who)).sort((a, b) => Number(a.created_at) - Number(b.created_at));
const cur = new Map<string, Parameters<typeof planFound>[1]>();
const counts: Record<string, number> = {};
let pieces = 0;
const t0 = Date.now();
for (const [i, d] of docs.entries()) {
  const p = String(d.person_id);
  const text = String(d.extracted_text);
  const kind = String(d.kind ?? 'other');
  counts[kind] = (counts[kind] ?? 0) + 1;
  let items: Found[];
  if (kind === 'lab_report') {
    // The lab importer: the report and its results (lab-store.ts), then the lab and the ordering doctor as contacts.
    const r = readLabRules(text);
    if (!r.rows.length) continue;
    const rep = put('lab_reports', p, d, { collected_on: r.meta?.collected || null, lab_name: r.meta?.lab || null, ordering_doctor: r.meta?.doctor || null, document_ids: JSON.stringify([d.id]), result_count: r.rows.length, source: 'other', source_detail: 'pdf' });
    // The importer's own row (lab-import.ts cleanRow), as it saves it.
    if (!cur.has(p)) cur.set(p, {});
    for (const x of r.rows) {
      const row = { ...cleanRow(x), report_id: rep, observed_on: r.dates[x.id] || r.meta?.collected || null, source: 'other', source_detail: 'pdf' };
      const id = put('lab_results', p, d, row);
      // What saveFound sees of it later (you.ts loadYou): a result a later note repeats is matched to it.
      (cur.get(p)!.labs ??= []).push({ id, title: row.name, values: { test_key: row.test_key, name: row.name, catalog_id: row.catalog_id ?? '', value_text: row.value_text, observed_on: row.observed_on ?? '' } });
    }
    items = OLD ? [] : labContacts(r.meta?.lab ?? '', r.meta?.doctor ?? '');
  } else if (kind === 'pill_bottle') {
    // Magic Snap on a pill bottle (snap.tsx): the label's medicine, its pharmacy and prescriber.
    const b = parseLabelText(text);
    if (!b?.drug) continue;
    if (OLD) {
      const name = b.strength ? `${b.drug} ${b.strength}` : b.drug;
      if (!(rows.medications ?? []).some((m) => m.person_id === p && String(m.raw_text).toLowerCase() === name.toLowerCase())) put('medications', p, d, { raw_text: name, display: name, dose_text: b.directions ?? null, source: 'scan' });
      continue;
    }
    items = bottleFound(b);
  } else {
    // Talk and paste read with the rules, then check with the AI when there is one (you/tell.tsx).
    const res = useAI ? await extractChecked(text) : await extractFacts(text, { rulesOnly: true, docDate: docDay(d) });
    pieces += res.chunks;
    items = res.items;
  }
  items = items.map((f) => ({ ...f, on: f.on !== false }));
  if (!cur.has(p)) cur.set(p, {});
  const plan = planFound(items, cur.get(p)!, { source: 'pasted', ref: `doc:${d.id}`, label: String(d.title ?? 'Saved note'), today: TODAY, saidAt: new Date(`${docDay(d)}T12:00:00Z`) });
  // The plan's steps, as saveFound runs them (you.ts).
  for (const op of plan) {
    if (op.t === 'add') {
      const prescriber = op.prescriber ? (rows.care_contacts ?? []).find((c) => c.person_id === p && c.kind === 'doctor' && sameDoctor(c.name, op.prescriber)) : undefined;
      const pharmacy = op.pharmacy ? (rows.care_contacts ?? []).find((c) => c.person_id === p && c.kind === 'pharmacy' && samePlace(c.name, op.pharmacy)) : undefined;
      put(TABLE[op.kind], p, d, { id: op.ref, ...op.values, ...op.extra, ...(prescriber ? { prescriber_id: prescriber.id } : {}), ...(pharmacy ? { pharmacy_id: pharmacy.id } : {}) });
    } else if (op.t === 'update') {
      const t = (rows[TABLE[op.kind]] ?? []).find((x) => x.id === op.id);
      const byName = (kind: string, n?: string) => (n ? (rows.care_contacts ?? []).find((c) => c.person_id === p && c.kind === kind && (kind === 'doctor' ? sameDoctor(c.name, n) : samePlace(c.name, n))) : undefined);
      if (t) Object.assign(t, op.values, op.prescriber && !t.prescriber_id ? { prescriber_id: byName('doctor', op.prescriber)?.id ?? null } : {}, op.pharmacy && !t.pharmacy_id ? { pharmacy_id: byName('pharmacy', op.pharmacy)?.id ?? null } : {});
    } else if (op.t === 'stop') {
      const m = (rows.medications ?? []).find((x) => x.id === op.id);
      if (m) Object.assign(m, { stopped_on: op.on, taking: 'no', ...(op.reason ? { stop_reason: op.reason } : {}) });
    } else if (op.t === 'visit') put('visit_summaries', p, d, { visited_on: op.visitedOn, summary: op.summary, doctor: op.doctor ?? null, found: op.found ? JSON.stringify(op.found) : null });
    else if (op.t === 'appointment') {
      // As saveFound saves it (you.ts): a booked visit or lab draw.
      const who = op.with ? (rows.care_contacts ?? []).find((c) => c.person_id === p && (sameDoctor(c.name, op.with) || samePlace(c.name, op.with))) : undefined;
      put('contact_events', p, d, { id: op.ref, kind: op.kind, at: Date.parse(`${op.on}T12:00:00Z`), state: 'scheduled', reason: op.reason, location: op.location ?? null, contact_id: who?.id ?? null, notes: op.phone ? `Phone ${op.phone}` : null });
    } else if (op.t === 'order') {
      const from = op.from ? (rows.care_contacts ?? []).find((c) => c.person_id === p && c.kind === 'doctor' && sameDoctor(c.name, op.from)) : undefined;
      put('care_orders', p, d, { id: op.ref, kind: op.kind, what: op.what, ordered_on: op.orderedOn ?? null, due_by: op.dueBy ?? null, state: op.state, from_contact_id: from?.id ?? null, status: 'confirmed' });
    } else if (op.t === 'order_state') {
      const o = (rows.care_orders ?? []).find((x) => x.id === op.id);
      if (o) o.state = op.state;
    } else if (op.t === 'bill') {
      put('bills', p, d, { id: op.ref, kind: op.kind, from_text: op.from, service_on: op.serviceOn ?? null, due_on: op.dueOn ?? null, you_owe_cents: op.oweCents ?? null, billed_cents: op.billedCents ?? null, insurance_paid_cents: op.planCents ?? null, state: op.state, status: 'confirmed' });
    }
  }
  if (useAI) console.error(`  ${i + 1}/${docs.length} ${d.id} (${Math.round((Date.now() - t0) / 1000)} s)`);
}
await Bun.write(out, JSON.stringify(rows));
if (MODEL_FILE) {
  await Bun.write(`${MODEL_FILE}.pending.json`, JSON.stringify(pending, null, 1));
  console.error(`${Object.keys(pending).length} prompts still need an answer → ${MODEL_FILE}.pending.json`);
}
console.log(`read ${docs.length} documents (${Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(', ')})${useAI ? `, ${pieces} pieces to the AI` : ''}`);
console.log(`rows: ${Object.entries(rows).map(([t, r]) => `${t} ${r.length}`).join(', ')}`);
process.exit(0);
