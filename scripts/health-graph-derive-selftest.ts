/**
 * The health plug-in's derive (graph-db-v3.md WP3, §11 B1–B3; graph-ontology-review.md), synthetic data only:
 *  - B1: a document's day is the day of care, never the birth date printed in its header;
 *  - B2: "for" is confirmed only on an exact match; a shared word is a suggestion; common words make nothing;
 *  - B3: a lab result is tested at its own lab, else its report's lab, else the clinic that issued its document;
 *    one place per result;
 *  - family history is its own kind and never a "for" target; diet notes are facts with no thing;
 *  - "Do I have diabetes?" with family history only has no diabetes condition;
 *  - Warfarin "blood thinner" and Lisinopril "blood pressure" with High blood pressure: Lisinopril only;
 *  - "Stopped ibuprofen. CKD stage 3" in a visit note: ibuprofen is not "for" kidney disease;
 *  - allergy type and severity on the allergy thing; price cents, checked day and source; "allergic to";
 *    "part of" a panel; proof for every rel that needs it; the test sets and the approved layer derive with
 *    nothing in quarantine.
 * Run: bun scripts/health-graph-derive-selftest.ts
 */
import { KB } from './kb-testset/generate';
import { FIXTURE } from './graph-testset/fixture';
import { derive } from '@/lib/pocket-graph/derive/derive';
import { applyDecisions } from '@/lib/pocket-graph/decisions/apply';
import type { Decision } from '@/lib/pocket-graph/core/decisions';
import type { DerivedGraph, GEdge, GNode } from '@/lib/pocket-graph/core/model';
import { healthPlugin } from '@/lib/health-graph/plugin';
import { healthSchema } from '@/lib/health-graph/schema';
import { approvedGraph } from '@/lib/health-graph/approved';
import { dayIn } from '@/lib/health-graph/dates';
import { reasonMatch, condInfo } from '@/lib/health-graph/derive';
import type { Snapshot } from '@/lib/graph/points';

declare const process: { exit(n: number): never };
let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => (c ? pass++ : fails.push(m));
const t0 = performance.now();
const sc = healthSchema('quarantine');

const P = 'p1';
const base = { person_id: P, created_at: '2026-01-02T10:00:00Z', updated_at: '2026-01-02T10:00:00Z' };
const SNAP: Snapshot = {
  people: [{ id: P, name: 'Test Person', birth_year: 1972, dob: '1972-05-06' }],
  conditions: [
    { ...base, id: 'c-htn', label: 'High blood pressure', category: 'condition', since: '2020-01-01' },
    { ...base, id: 'c-ckd', label: 'CKD stage 3', category: 'condition', code: 'N18.3', since: '2024-01-01' },
    { ...base, id: 'c-fhx', label: 'Type 2 diabetes', category: 'family_history', note: 'mother' },
    { ...base, id: 'c-diet', label: 'Low salt diet', category: 'diet' },
    // FHIR verificationStatus provisional: saved as suspected.
    { ...base, id: 'c-gout', label: 'Gout', category: 'condition', clinical_status: 'suspected', since: '2025-02-01' },
  ],
  medications: [
    { ...base, id: 'm-warf', display: 'Warfarin 5 mg', reason: 'blood thinner', started_on: '2024-02-01' },
    { ...base, id: 'm-lis', display: 'Lisinopril 10 mg', reason: 'blood pressure', started_on: '2021-03-01' },
    { ...base, id: 'm-los', display: 'Losartan 50 mg', reason: 'high blood pressure', started_on: '2025-03-01' },
    { ...base, id: 'm-allo', display: 'Allopurinol 100 mg', reason: 'gout', started_on: '2025-02-02' },
    { ...base, id: 'm-ibu', display: 'Ibuprofen 400 mg', kind: 'otc', started_on: '2023-01-01', stopped_on: '2024-06-01' },
  ],
  allergies: [{ ...base, id: 'a-sulfa', substance: 'Sulfamethoxazole', type: 'allergy', severity: 'severe', reaction: 'hives' }],
  care_contacts: [
    { ...base, id: 'cc-quest', name: 'Quest Diagnostics', kind: 'lab' },
    { ...base, id: 'cc-labcorp', name: 'Labcorp', kind: 'lab' },
    { ...base, id: 'cc-va', name: 'Gulf Palms VA Clinic', kind: 'clinic' },
    { ...base, id: 'cc-pharm', name: 'Sunbelt Pharmacy', kind: 'pharmacy' },
  ],
  visit_summaries: [{ ...base, id: 'vs-1', visited_on: '2024-06-01', doctor: 'Dr. Test', summary: 'Stopped ibuprofen. CKD stage 3.', found: 'CKD stage 3' }],
  care_orders: [
    { ...base, id: 'ord-lab', kind: 'lab', what: 'Basic metabolic panel to check CKD stage 3', reason: 'CKD stage 3', ordered_on: '2024-06-01', state: 'open' },
    { ...base, id: 'ord-ref', kind: 'referral', what: 'Nephrology', reason: 'CKD stage 3', ordered_on: '2024-06-01', state: 'open' },
    { ...base, id: 'ord-none', kind: 'lab', what: 'Lipid panel', ordered_on: '2024-06-01', state: 'open' },
  ],
  lab_reports: [{ ...base, id: 'rep-1', lab_name: 'Quest Diagnostics', collected_on: '2025-01-14' }],
  lab_results: [
    { ...base, id: 'lr-own', name: 'Creatinine', test_key: 'creatinine', value: 1.4, unit: 'mg/dL', observed_on: '2025-01-14', lab_id: 'cc-labcorp', report_id: 'rep-1', panel: 'Comprehensive Metabolic Panel' },
    { ...base, id: 'lr-rep', name: 'eGFR', test_key: 'egfr', value: 52, unit: 'mL/min', observed_on: '2025-01-14', report_id: 'rep-1', panel: 'Comprehensive Metabolic Panel' },
    { ...base, id: 'lr-va', name: 'LDL Cholesterol', test_key: 'ldl', value: 90, unit: 'mg/dL', observed_on: '2025-06-18', document_id: 'doc-va' },
  ],
  med_prices: [{ ...base, id: 'mp-1', medication_id: 'm-lis', seller: 'Sunbelt Pharmacy', price_cents: 400, checked_at: '2025-05-01T00:00:00Z' }],
  documents: [
    { ...base, id: 'doc-lab', title: 'Lab report', created_at: '2025-01-20T00:00:00Z', extracted_text: 'PATIENT: Test Person   DOB: 05/06/1972\nCollected: 01/14/2025  Reported: 01/15/2025\nCreatinine 1.4 mg/dL\neGFR 52' },
    { ...base, id: 'doc-va', title: 'VA Blue Button report', created_at: '2025-07-01T00:00:00Z', extracted_text: 'My HealtheVet\nName: TEST PERSON\nDate of Birth: 05/06/1972\nFacility: GULF PALMS VA CLINIC\nReport date: 06/20/2025\nLDL CHOLESTEROL 90 mg/dL 06/18/2025' },
  ],
  provenance: [{ id: 'pv-1', entity_table: 'lab_results', entity_id: 'lr-va', document_id: 'doc-va', decision: 'accepted' }],
} as unknown as Snapshot;

const g = derive(healthPlugin, SNAP, P).graph;
const byId = new Map(g.nodes.map((n) => [n.id, n]));
const rec = (ref: string) => g.nodes.find((n) => n.key === ref && (n.layer === 'record' || n.layer === 'source'));
const thingOf = (ref: string) => {
  const r = rec(ref);
  const e = r && g.edges.find((x) => x.a === r.id && x.rel === 'is');
  return e ? byId.get(e.b) : undefined;
};
const edgesOf = (a: GNode | undefined, rel: string) => (a ? g.edges.filter((e) => e.a === a.id && e.rel === rel) : []);
const forTo = (a: GNode | undefined, b: GNode | undefined) => (a && b ? g.edges.filter((e) => e.rel === 'for' && e.a === a.id && e.b === b.id) : []);

// ---- B1: dates.
ok(rec('documents:doc-lab')?.first_on === '2025-01-14', `a lab report's day is its collection day, not the birth date (${rec('documents:doc-lab')?.first_on})`);
ok(rec('documents:doc-va')?.first_on !== '1972-05-06', `a VA export is not dated by the birth date (${rec('documents:doc-va')?.first_on})`);
ok(!g.passages.some((p) => p.on_date === '1972-05-06'), 'no passage is dated on the birth date');
ok(dayIn('DOB: 05/06/1972  Collected: 01/14/2025', { birth: '1972-05-06' }) === '2025-01-14', 'dayIn skips the date of birth');
ok(dayIn('Fecha de nacimiento: 06/05/1972. Fecha: 14/01/2025', { birth: '1972-05-06' }) !== '1972-05-06', 'dayIn skips a Spanish birth-date label');

// ---- Family history, facts, "Do I have diabetes?".
const fhx = thingOf('conditions:c-fhx');
ok(fhx?.kind === 'family_history' && fhx.key.startsWith('fhx:'), `family history is its own kind (${fhx?.kind} ${fhx?.key})`);
ok(!g.nodes.some((n) => n.layer === 'thing' && (n.kind === 'condition' || n.kind === 'symptom') && /diabetes/i.test(n.name)), 'with family history only, there is no diabetes condition of their own');
ok(!g.edges.some((e) => e.rel.endsWith('for') && e.b === fhx?.id), 'nothing is "for" a family history');
ok(rec('conditions:c-diet')?.kind === 'fact' && !thingOf('conditions:c-diet'), 'a diet note is a fact with no thing');

// ---- B2: "for".
const htn = thingOf('conditions:c-htn');
const ckd = thingOf('conditions:c-ckd');
ok(forTo(thingOf('medications:m-warf'), htn).length === 0, 'Warfarin ("blood thinner") is not "for" high blood pressure');
ok(forTo(thingOf('medications:m-lis'), htn).length === 1, 'Lisinopril ("blood pressure") is "for" high blood pressure');
ok(forTo(thingOf('medications:m-los'), htn).some((e) => !e.suggested), 'Losartan ("high blood pressure") is confirmed "for" high blood pressure');
ok(forTo(thingOf('medications:m-ibu'), ckd).length === 0, 'ibuprofen named in a note about CKD is not "for" kidney disease');
const visitFor = edgesOf(rec('visit_summaries:vs-1'), 'visit for');
ok(visitFor.some((e) => e.b === rec('conditions:c-ckd')?.id), 'the visit note\'s findings make it a visit "for" CKD');
ok(edgesOf(rec('care_orders:ord-lab'), 'test for').some((e) => e.b === rec('conditions:c-ckd')?.id), 'a lab order with a stated reason is a "test for" it (care_orders.reason)');
ok(edgesOf(rec('care_orders:ord-ref'), 'referral for').some((e) => e.b === rec('conditions:c-ckd')?.id), 'a referral with a stated reason is a "referral for" it');
ok(!g.edges.some((e) => e.a === rec('care_orders:ord-none')?.id && e.rel.endsWith(' for')), 'an order with no reason is "for" nothing');
// ---- A suspected (unconfirmed) diagnosis.
const gout = thingOf('conditions:c-gout');
ok(gout?.props?.clinical_status === 'suspected' && rec('conditions:c-gout')?.props?.clinical_status === 'suspected', `a suspected condition carries clinical_status (${gout?.props?.clinical_status})`);
const allo = forTo(thingOf('medications:m-allo'), gout);
ok(allo.length > 0 && allo.every((e) => e.suggested), `a medicine "for" a suspected condition is only a suggestion (${allo.map((e) => e.suggested)})`);
ok(!g.edges.some((e) => ['for', 'test for', 'referral for', 'visit for'].includes(e.rel) && e.b === gout?.id && !e.suggested), 'nothing is confirmed "for" a suspected-only condition');
ok(/possible, not confirmed/.test(g.passages.find((p) => p.source_id === rec('conditions:c-gout')?.id)?.text ?? ''), 'its words say it is not confirmed (search and answers can tell)');
ok(!htn?.props?.clinical_status, 'a condition with no status has none');
{
  // A later visit confirms it: one confirmed record makes the thing confirmed.
  const s2: Snapshot = { ...SNAP, conditions: [...SNAP.conditions!, { ...base, id: 'c-gout2', label: 'Gout', category: 'condition', clinical_status: 'active', since: '2025-04-01' }] };
  const g2 = derive(healthPlugin, s2, P).graph;
  const t2 = g2.nodes.find((n) => n.layer === 'thing' && n.kind === 'condition' && n.name === 'Gout');
  ok(t2?.props?.clinical_status === 'active', `a confirmed record makes the condition confirmed (${t2?.props?.clinical_status})`);
}
const ruleFor = g.edges.filter((e) => e.rel === 'for' && e.origin.startsWith('rule:'));
ok(ruleFor.every((e) => e.suggested), `every rule-made "for" is a suggestion (${ruleFor.filter((e) => !e.suggested).length} confirmed)`);
const ci = condInfo({ id: 'x', label: 'Type 2 diabetes', code: 'E11.9' }, []);
ok(reasonMatch('E11.9', ci) === 'exact', 'a printed ICD code is an exact match');
ok(reasonMatch('diabetes', ci) === 'exact' || reasonMatch('diabetes', ci) === 'loose', 'a distinctive word matches');
ok(reasonMatch('blood sugar test', ci) === null, 'common words alone match nothing');

// ---- B3: tested at.
const at = (ref: string) => edgesOf(rec(ref), 'tested at').map((e) => byId.get(e.b)?.key);
ok(JSON.stringify(at('lab_results:lr-own')) === JSON.stringify(['care_contacts:cc-labcorp']), `own lab first (${at('lab_results:lr-own')})`);
ok(JSON.stringify(at('lab_results:lr-rep')) === JSON.stringify(['care_contacts:cc-quest']), `else the report's lab (${at('lab_results:lr-rep')})`);
ok(JSON.stringify(at('lab_results:lr-va')) === JSON.stringify(['care_contacts:cc-va']), `else the clinic that issued the document (${at('lab_results:lr-va')})`);

// ---- Props and the rels of the ontology review.
const allergy = thingOf('allergies:a-sulfa');
ok(allergy?.props.type === 'allergy' && allergy.props.severity === 'severe', `allergy type and severity on the thing (${JSON.stringify(allergy?.props)})`);
ok(edgesOf(allergy, 'allergic to').length === 1, 'an allergy is "allergic to" its substance');
const price = rec('med_prices:mp-1');
ok(price?.props.cents === 400 && price.props.checked_on === '2025-05-01' && !!price.props.source, `price props (${JSON.stringify(price?.props)})`);
ok(edgesOf(price, 'price at').length === 1, 'a price is "price at" its seller');
const creat = thingOf('lab_results:lr-own');
ok(edgesOf(creat, 'part of').some((e) => byId.get(e.b)?.kind === 'lab_panel'), 'a lab test is "part of" its panel');
ok(!g.edges.some((e) => e.rel === 'tested at' && byId.get(e.b)?.kind === 'lab_panel'), 'a panel is never a place');

// ---- Proof, quarantine, one place per result: here, in both test sets, and in the approved layer.
const check = (name: string, gr: DerivedGraph) => {
  const proofs = new Set(gr.proofs.map((p) => p.edge_id));
  const need = gr.edges.filter((e: GEdge) => sc.rel(e.rel)?.proof === 'required');
  ok(need.every((e) => proofs.has(e.id)), `${name}: every rel that needs proof has it (${need.filter((e) => !proofs.has(e.id)).length} without)`);
  ok(gr.quarantine.length === 0, `${name}: nothing in quarantine (${gr.quarantine.slice(0, 3).map((q) => q.message).join('; ')})`);
  const n = new Map<string, number>();
  for (const e of gr.edges) if (e.rel === 'tested at' && e.a.startsWith('r:')) n.set(e.a, (n.get(e.a) ?? 0) + 1);
  ok([...n.values()].every((x) => x === 1), `${name}: one place per lab result`);
};
check('fixture', g);
for (const p of (KB.people ?? []).map((x) => String(x.id))) check(`kb-testset/${p}`, derive(healthPlugin, KB, p).graph);
for (const p of ((FIXTURE as unknown as Snapshot).people ?? []).map((x) => String(x.id))) check(`graph-testset/${p}`, derive(healthPlugin, FIXTURE as unknown as Snapshot, p).graph);
const ap = approvedGraph();
check('approved', ap);
ok(ap.nodes.some((n) => n.kind === 'lab_panel' && n.key.startsWith('panel:')), "approved panels use the 'panel:' prefix");
ok(ap.nodes.filter((n) => n.kind === 'price').every((n) => 'cents' in n.props && !!n.props.checked_on && !!n.props.source), 'approved prices carry cents, checked day and source');
ok(!ap.nodes.some((n) => n.kind.startsWith('approved')), 'approved kinds are the person\'s kinds (no approved_* names)');

// ---- Synthea-found bugs (made-up rows): no fuzzy merges, no row-made "same as" between things, 0 quarantine.
{
  const b2 = { person_id: P, created_at: 1, updated_at: 1 };
  const S: Snapshot = {
    people: [{ id: P, name: 'Test Person' }],
    allergies: [
      { ...b2, id: 'al-nut', substance: 'Tree nut', type: 'allergy', severity: 'severe', reaction: 'anaphylaxis', category: 'food' },
      { ...b2, id: 'al-pol', substance: 'Tree pollen', type: 'allergy', severity: 'mild', category: 'environment' },
    ],
    conditions: [
      { ...b2, id: 'ck1', label: 'Chronic kidney disease stage 1', category: 'condition', code: '431855005', since: '2019-01-01' },
      { ...b2, id: 'ck3', label: 'Chronic kidney disease stage 3', category: 'condition', code: '433144002', since: '2023-01-01' },
    ],
    care_contacts: [
      { ...b2, id: 'cl1', name: 'Bayview Family Clinic', kind: 'clinic' },
      { ...b2, id: 'cl2', name: 'Bayview Family Clinic Suite 210', kind: 'clinic' },
      { ...b2, id: 'dr1', name: 'Dr. Ana Testa', kind: 'doctor' },
      { ...b2, id: 'dr2', name: 'Dr. Ben Sample', kind: 'doctor' },
    ],
    medications: [
      { ...b2, id: 'mc', display: 'Acetaminophen 300 MG / Hydrocodone Bitartrate 5 MG Oral Tablet', started_on: '2024-01-01' },
      { ...b2, id: 'ma', display: 'Acetaminophen 325 MG Oral Tablet', started_on: '2024-02-01' },
      { ...b2, id: 'mx1', display: 'Examplopril 10 mg', prescriber_id: 'dr1', started_on: '2022-01-01' },
      { ...b2, id: 'mx2', display: 'Examplopril 10 mg', prescriber_id: 'dr2', started_on: '2024-05-01' },
    ],
  };
  const out = derive(healthPlugin, S, P, { schema: sc });
  const G = out.graph;
  const thing = (ref: string) => {
    const r = G.nodes.find((n) => n.layer === 'record' && n.key === ref);
    const e = r && G.edges.find((x) => x.rel === 'is' && x.a === r.id);
    return e ? G.nodes.find((n) => n.id === e.b) : undefined;
  };
  ok(!!thing('allergies:al-nut') && thing('allergies:al-nut')?.id !== thing('allergies:al-pol')?.id, `a tree nut and a tree pollen allergy are two things (${thing('allergies:al-nut')?.key} / ${thing('allergies:al-pol')?.key})`);
  ok(thing('conditions:ck1')?.id !== thing('conditions:ck3')?.id, 'two stages of a disease are two things');
  ok(!G.edges.some((e) => e.rel === 'same as' && [thing('conditions:ck1')?.id, thing('conditions:ck3')?.id].includes(e.a)), 'two stages are never "same as"');
  ok(thing('medications:mc')?.key === 'med:acetaminophen+hydrocodone' && thing('medications:ma')?.key !== thing('medications:mc')?.key, `a combination product is keyed on all its ingredients (${thing('medications:mc')?.key})`);
  ok(!G.edges.some((e) => e.rel === 'same as' && G.nodes.find((n) => n.id === e.a)?.layer === 'thing' && e.origin.startsWith('record:')), 'no row-made "same as" between things (clinic with a suite number)');
  const pres = G.edges.filter((e) => e.rel === 'prescribed by' && e.a === thing('medications:mx1')?.id);
  ok(pres.length === 2 && pres.filter((e) => !e.valid_until).length === 1, `two prescribers: the newest is current, the older one ended (${pres.map((e) => e.valid_until)})`);
  ok(G.quarantine.length === 0, `nothing quarantined (${G.quarantine.map((q) => q.message).join('; ')})`);
}

// ---- Decisions: derive applies them inline (merges and splits before names are looked for, so a split
// thing gets its own links and mentions). The pure applyDecisions (decisions/apply.ts) is the oracle here:
// the same nodes, and the same decisions applied or dormant.
{
  const base = derive(healthPlugin, KB, 'rosa').graph;
  const th = base.nodes.filter((n) => n.layer === 'thing');
  const k = (kind: string, i = 0) => th.filter((n) => n.kind === kind)[i]!.key;
  const keyOf = (id: string) => base.nodes.find((n) => n.id === id)!.key;
  const recOf = (key: string) => keyOf(base.edges.find((e) => e.rel === 'is' && e.b === th.find((n) => n.key === key)!.id)!.a);
  // A suggested link (a loose word match, or a doctor who may look after a condition by their specialty).
  const sug = (base.edges.find((e) => e.rel === 'for' && e.suggested) ?? base.edges.find((e) => e.suggested && e.origin.startsWith('rule:')))!;
  let seq = 0;
  const D = (b: object) => ({ ...b, id: `d${++seq}`, scope: 'rosa', seq, made_by: 'person', made_at: 1, undone_at: null, undoes: null }) as unknown as Decision;
  const ds = [
    D({ kind: 'rename', thing: k('condition'), name: 'Sugar diabetes' }),
    D({ kind: 'merge', into: k('medicine', 0), from: k('medicine', 1) }),
    D({ kind: 'confirm', target: { edge: { a: keyOf(sug.a), rel: sug.rel, b: keyOf(sug.b) } } }),
    D({ kind: 'not_mine', target: { record: recOf(k('vaccine')) } }),
    D({ kind: 'split', thing: k('lab_test'), records: [recOf(k('lab_test'))], name: 'Odd test' }),
    D({ kind: 'reject', target: { thing: k('doctor') } }),
    D({ kind: 'edge_add', edge: { a: 'documents:doc-va-bluebutton', rel: 'about', b: k('condition', 0) } }),
    D({ kind: 'edge_remove', edge: { a: 'nothing:here', rel: 'for', b: k('condition', 0) } }),
  ];
  const t1 = performance.now();
  const inl = derive(healthPlugin, KB, 'rosa', { decisions: ds });
  const tInline = performance.now() - t1;
  const pure = applyDecisions(base, ds, { symmetric: (r) => !!sc.rel(r)?.symmetric });
  const nodeSet = (gr: DerivedGraph) => new Set(gr.nodes.map((n) => `${n.layer}|${n.key}|${n.kind}|${n.name}|${n.suggested}`));
  const a = nodeSet(inl.graph);
  const b = nodeSet(pure.graph);
  ok(a.size === b.size && [...a].every((x) => b.has(x)), `decisions: derive and applyDecisions give the same nodes (${[...a].filter((x) => !b.has(x)).length} / ${[...b].filter((x) => !a.has(x)).length} differ)`);
  const pureDormant = pure.results.filter((r) => r.status === 'dormant').map((r) => r.id);
  ok(JSON.stringify(inl.dormant) === JSON.stringify(pureDormant), `decisions: the same ones dormant (${inl.dormant} vs ${pureDormant})`);
  const docEdge = inl.graph.edges.find((e) => e.origin === `decision:d7`);
  ok(!!docEdge && inl.graph.nodes.find((n) => n.id === docEdge.a)?.layer === 'source', 'an edge decision can name a document (source node)');
  const split = inl.graph.nodes.find((n) => n.key === 'split:d5')!;
  ok(inl.graph.edges.some((e) => e.a === split.id && e.rel === 'tested at'), 'a split thing gets its own derived links (inline only)');
  ok(tInline < 400, `decisions inline cost nothing extra (${tInline.toFixed(0)} ms build)`);
}

console.log(`health-graph-derive-selftest: ${pass} passed, ${fails.length} failed (${(performance.now() - t0).toFixed(0)} ms)`);
for (const f of fails) console.log(`✗ ${f}`);
if (fails.length) process.exit(1);
