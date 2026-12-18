/**
 * pocket-graph schema (graph-db-v3.md §3, lane WP2). Synthetic data only. Checks:
 *  1. defineSchema: refuses contradictory schemas; the generic rules (layers, codes, props, kinds at the ends,
 *     origins, same family, self links, proof, cardinality with whileCurrent, symmetric rels, aiRels), on a
 *     made-up field-notes schema.
 *  2. checkDerived: 'throw' throws with every violation; 'quarantine' moves misfits (and edges to them) into
 *     DerivedGraph.quarantine with stable ids, and leaves the rest untouched.
 *  3. The health schema merges today's rules: every LINK_RULES pair, STORED_RELS and APPROVED_RELS fit; the
 *     health-meaning rels are approved-only and never offered to the AI; known-bad fixtures are caught.
 *  4. Everything today's derivation makes (graph/links buildEdges + kb/build buildKb, mapped to v3 nodes and
 *     edges as WP3 will save them) fits the health schema, on the kb test set, the graph test set and the 10x
 *     scale set. Any misfit is printed: it is either a schema gap or a derivation bug.
 * Run: bun scripts/pg-schema-selftest.ts   (PG_SCHEMA_VERBOSE=1 prints every misfit)
 */
import { healthPlugin } from '@/lib/health-graph/plugin';
import { nodeFeatures } from '@/lib/pocket-graph/learn/features';
import { BP_ESTIMATE_VITAL, SPO2_ESTIMATE_VITAL } from '@/lib/camera-estimates';
import { checkTime } from '@/lib/vital-numbers';
import { prepare } from '@/lib/health-graph/records';
import { derive } from '@/lib/pocket-graph/derive/derive';
import { spotCondition } from '@/lib/graph-gap-rows';
import { woundVital } from '@/lib/depth-math';
import { buildPoints, iso, type Point, type Snapshot } from '@/lib/graph/points';
import { approvedPoints, buildEdges, libraryRef, APPROVED_RELS, STORED_RELS, type Edge } from '@/lib/graph/links';
import { LIBRARY } from '@/lib/library';
import { LINK_RULES, codeOf } from '@/lib/graph/integrity';
import { buildKb } from '@/lib/kb/build';
import { defineSchema, checkDerived, relFits, SchemaDefinitionError, SchemaViolationError, violationText } from '@/lib/pocket-graph/schema';
import { edgeId, nodeId, type DerivedGraph, type GEdge, type GNode, type Origin } from '@/lib/pocket-graph/core/model';
import type { Schema, Violation } from '@/lib/pocket-graph/core/schema';
import { APPROVED_KIND, REVIEW_KIND_NAMES, HEALTH_MEANING_RELS, HEALTH_SCHEMA, RECORD_KINDS, THING_KINDS, approvedKind, healthSchema, type PointKind } from '@/lib/health-graph/schema';
import type { PointKind as SkillsPointKind } from '@/lib/skills';
import { KB } from './kb-testset/generate';
import { FIXTURE } from './graph-testset/fixture';
import { scaleKb } from './kb-scale/generate';

declare const process: { env: Record<string, string | undefined>; exit(code: number): never };
const T0 = performance.now();
let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => (c ? pass++ : fails.push(m));
const throws = (f: () => unknown, test: (e: unknown) => boolean = () => true) => {
  try {
    f();
    return false;
  } catch (e) {
    return test(e);
  }
};

// PointKind is one type in two places (skills.ts re-exports the schema's): both directions must assign.
const _pk1: PointKind = 'lab_result' as SkillsPointKind;
const _pk2: SkillsPointKind = 'lab_result' as PointKind;
void _pk1;
void _pk2;

// ---------- helpers: v3 nodes and edges ----------

let tick = 1;
const node = (scope: string | null, layer: GNode['layer'], kind: string, key: string, o: Partial<GNode> = {}): GNode => ({
  id: nodeId(scope, layer, key),
  scope,
  layer,
  kind,
  key,
  name: key,
  code_system: null,
  code: null,
  state: 'current',
  first_on: null,
  last_on: null,
  ended: null,
  sensitive: false,
  suggested: false,
  props: {},
  origin: `record:${key}` as Origin,
  run_id: null,
  h: String(tick++),
  updated_at: 0,
  ...o,
});
const edge = (scope: string | null, a: string, rel: string, b: string, origin: Origin, o: Partial<GEdge> = {}): GEdge => ({
  id: edgeId(a, rel, b),
  scope,
  a,
  rel,
  b,
  confidence: 1,
  weight: 1,
  suggested: false,
  valid_from: null,
  valid_until: null,
  last_seen: null,
  sensitive: false,
  origin,
  run_id: null,
  h: String(tick++),
  updated_at: 0,
  ...o,
});
const graph = (scope: string | null, nodes: GNode[], edges: GEdge[], proofs: DerivedGraph['proofs'] = []): DerivedGraph => ({
  scope,
  nodes,
  names: nodes.map((n) => ({ node_id: n.id, scope, name: n.name })),
  edges,
  proofs,
  passages: [],
  mentions: [],
  quarantine: [],
});

// ---------- 1. defineSchema, generic (a made-up field-notes app) ----------

const FIELD: Schema = {
  name: 'field-notes',
  rev: '1',
  kinds: {
    person: { layer: ['thing', 'record'] },
    place: { layer: 'thing', props: { region: { type: 'string', indexed: true, enum: ['north', 'south'] } } },
    plant: { layer: 'thing', codes: ['species'] },
    note: { layer: ['record', 'source'], props: { day: { type: 'day' }, stars: { type: 'number' }, done: { type: 'boolean' } } },
    trip: { layer: 'record', props: { km: { type: 'number' } }, required: ['km'] },
    hut: { layer: 'thing' },
  },
  rels: {
    is: { from: '*', to: ['person', 'place', 'plant'], card: { out: 'one' }, madeBy: ['record', 'rule'] },
    mentions: { from: ['note'], to: '*', madeBy: ['rule'], proof: 'required' },
    'lives at': { from: ['person'], to: ['place', 'hut'], temporal: true, card: { out: 'one', whileCurrent: true }, madeBy: ['record', 'decision'] },
    'grows at': { from: ['plant'], to: ['place'], madeBy: ['rule', 'decision', 'ai'], aiMay: 'suggest' },
    'seen near': { from: ['plant'], to: ['place', 'hut'], madeBy: ['rule', 'ai'], aiMay: 'suggest' },
    'same as': { from: '*', to: '*', symmetric: true, sameFamily: [['place', 'hut']], madeBy: ['rule', 'decision'] },
    'walked with': { from: ['person'], to: ['person'], symmetric: true, madeBy: ['record'] },
    'surveyed by': { from: ['place'], to: ['person'], madeBy: ['approved'] },
  },
};
const fc = defineSchema(FIELD);
ok(fc.onViolation === 'throw', 'default onViolation is throw');
ok(defineSchema(FIELD, { onViolation: 'quarantine' }).onViolation === 'quarantine', 'onViolation option is kept');
ok(fc.kind('plant')?.codes?.[0] === 'species' && fc.rel('mentions')?.proof === 'required' && !fc.kind('nope'), 'kind() and rel() read the schema');

const bad = (patch: (s: Schema) => void, word: RegExp, name: string) => {
  const s = JSON.parse(JSON.stringify(FIELD)) as Schema;
  patch(s);
  ok(
    throws(
      () => defineSchema(s),
      (e) => e instanceof SchemaDefinitionError && e.problems.some((p) => word.test(p)),
    ),
    `defineSchema refuses: ${name}`,
  );
};
bad((s) => ((s.rels.mentions as unknown as { to: string[] }).to = ['ghost']), /unknown kind "ghost"/, 'a rel naming an unknown kind');
bad((s) => ((s.rels['grows at'] as unknown as { madeBy: string[] }).madeBy = ['rule']), /aiMay is set but 'ai'/, "aiMay without 'ai' in madeBy");
bad((s) => delete (s.rels['lives at'] as { temporal?: boolean }).temporal, /whileCurrent needs temporal/, 'whileCurrent without temporal');
bad((s) => ((s.kinds.trip as unknown as { required: string[] }).required = ['miles']), /required prop "miles"/, 'a required prop not declared');
bad((s) => ((s.kinds.hut as { layer: string }).layer = 'cloud'), /unknown layer/, 'an unknown layer');
bad((s) => ((s.rels.is as unknown as { madeBy: string[] }).madeBy = []), /madeBy is empty/, 'empty madeBy');
bad((s) => ((s.rels['walked with'] as unknown as { to: string[] }).to = ['place']), /symmetric needs the same kinds/, 'symmetric with different ends');
bad((s) => ((s.rels['same as'] as unknown as { sameFamily: string[][] }).sameFamily = [['place', 'cave']]), /sameFamily names unknown kind "cave"/, 'a family naming an unknown kind');
bad((s) => ((s.kinds.note as { props: Record<string, { type: string }> }).props.day.type = 'date'), /unknown type "date"/, 'an unknown prop type');
bad((s) => (s.rev = ''), /rev is empty/, 'an empty rev');

const S = 'p1';
const ada = node(S, 'thing', 'person', 'person:ada');
const ben = node(S, 'thing', 'person', 'person:ben');
const ridge = node(S, 'thing', 'place', 'place:ridge', { props: { region: 'north' } });
const hut = node(S, 'thing', 'hut', 'hut:red');
const fern = node(S, 'thing', 'plant', 'plant:fern', { code_system: 'species', code: 'f-1' });
const note = node(S, 'source', 'note', 'notes:n1', { props: { day: '2025-04', stars: 3, done: true } });
const trip = node(S, 'record', 'trip', 'trips:t1', { props: { km: 12 } });
const kindsF = new Map([ada, ben, ridge, hut, fern, note, trip].map((n) => [n.id, n.kind]));
const kf = (id: string) => kindsF.get(id);
const rule = (v: Violation | null) => v?.rule ?? null;

for (const n of [ada, ridge, hut, fern, note, trip]) ok(fc.checkNode(n) === null, `node fits: ${n.key}`);
ok(rule(fc.checkNode({ ...ada, kind: 'ghost' })) === 'unknown_kind', 'unknown kind');
ok(rule(fc.checkNode({ ...trip, layer: 'thing' })) === 'wrong_layer', 'wrong layer');
ok(rule(fc.checkNode({ ...ridge, code_system: 'species', code: 'x' })) === 'bad_code_system', 'a code system the kind may not carry');
ok(rule(fc.checkNode({ ...fern, code_system: 'genus' })) === 'bad_code_system', 'an unknown code system');
ok(rule(fc.checkNode({ ...fern, code_system: null })) === 'bad_code_system', 'a code without a system');
ok(rule(fc.checkNode({ ...trip, props: {} })) === 'missing_prop', 'missing required prop');
ok(rule(fc.checkNode({ ...trip, props: { km: null } })) === 'missing_prop', 'required prop null');
ok(rule(fc.checkNode({ ...ridge, props: { region: 'east' } })) === 'bad_prop', 'a value outside a closed list');
ok(rule(fc.checkNode({ ...note, props: { day: '15/06/2024' } })) === 'bad_prop', 'a day that is not ISO');
ok(rule(fc.checkNode({ ...note, props: { day: '2024-13-01' } })) === 'bad_prop', 'a day with month 13');
ok(rule(fc.checkNode({ ...note, props: { stars: '3' } })) === 'bad_prop', 'a number given as text');
ok(rule(fc.checkNode({ ...note, props: { stars: Number.NaN } })) === 'bad_prop', 'NaN is not a number');
ok(rule(fc.checkNode({ ...note, props: { done: 1 } })) === 'bad_prop', 'a boolean given as 1');
ok(fc.checkNode({ ...note, props: { other: 'x' } }) === null, 'undeclared props are allowed (plug-ins add display props)');
ok(rule(fc.checkNode({ ...ada, origin: 'nonsense' as Origin })) === 'origin_not_allowed', 'a node with no parseable origin');

const ce = (e: GEdge, proof = false) => rule(fc.checkEdge(e, kf(e.a) ?? '?', kf(e.b) ?? '?', proof));
ok(ce(edge(S, trip.id, 'is', ada.id, 'record:trips:t1')) === null, 'edge fits');
ok(ce(edge(S, ada.id, 'flies to', ridge.id, 'rule:x')) === 'unknown_rel', 'unknown rel');
ok(ce(edge(S, ada.id, 'walked with', ada.id, 'record:x')) === 'self_link', 'self link');
ok(ce(edge(S, fern.id, 'grows at', ridge.id, 'record:x')) === 'origin_not_allowed', 'an origin type the rel does not allow');
ok(ce(edge(S, ada.id, 'lives at', ridge.id, 'ai:gemma@1')) === 'origin_not_allowed', 'the AI may not make a rel without ai in madeBy');
ok(ce(edge(S, ridge.id, 'surveyed by', ada.id, 'rule:x')) === 'origin_not_allowed', 'an approved-only rel made by a rule');
ok(ce(edge(S, ridge.id, 'surveyed by', ada.id, 'bogus' as Origin)) === 'origin_not_allowed', 'an edge with no parseable origin');
ok(ce(edge(S, ridge.id, 'lives at', hut.id, 'record:x')) === 'wrong_kind_from', 'wrong kind at the start');
ok(ce(edge(S, ada.id, 'lives at', fern.id, 'record:x')) === 'wrong_kind_to', 'wrong kind at the end');
ok(ce(edge(S, ridge.id, 'same as', hut.id, 'rule:x')) === null, 'same as within a family');
ok(ce(edge(S, ada.id, 'same as', ben.id, 'rule:x')) === null, 'same as: the same kind is always one family');
ok(ce(edge(S, ridge.id, 'same as', fern.id, 'rule:x')) === 'same_family', 'same as across families');
ok(ce(edge(S, note.id, 'mentions', fern.id, 'rule:x')) === 'proof_required', 'proof required and missing');
ok(ce(edge(S, note.id, 'mentions', fern.id, 'rule:x'), true) === null, 'proof required and present');
ok(ce(edge(S, ben.id, 'walked with', ada.id, 'record:x')) === null, 'a symmetric rel fits either way');
ok(rule(fc.checkEdge(edge(S, ada.id, 'walked with', ridge.id, 'record:x'), 'person', 'place', false)) === 'wrong_kind_to', 'a symmetric rel still checks kinds');

// Cardinality: one current home; an ended one or a suggested one is fine; the kept one is the person's fix.
const home1 = edge(S, ada.id, 'lives at', ridge.id, 'record:people:ada', { last_seen: '2024-01' });
const home2 = edge(S, ada.id, 'lives at', hut.id, 'decision:d1', { last_seen: '2023-01' });
const cv = fc.checkCardinality([home1, home2], kf);
ok(cv.length === 1 && cv[0].rule === 'cardinality' && cv[0].id === home1.id, `two current homes: one violation, the person's own fix kept (${cv.map((v) => v.id)})`);
ok(fc.checkCardinality([home1, { ...home2, valid_until: '2023-06' }], kf).length === 0, 'an ended second home is history, not a violation');
ok(fc.checkCardinality([home1, { ...home2, valid_until: 'ended' }], kf).length === 0, "ended on an unknown day ('ended') counts as ended");
ok(fc.checkCardinality([home1, { ...home2, suggested: true }], kf).length === 0, 'a suggested edge never breaks a cardinality');
const is1 = edge(S, trip.id, 'is', ada.id, 'record:x', { valid_until: '2020' });
const is2 = edge(S, trip.id, 'is', ben.id, 'record:x');
ok(fc.checkCardinality([is1, is2], kf).length === 1, 'without whileCurrent, ended edges count too');
const third = edge(S, ada.id, 'lives at', node(S, 'thing', 'place', 'place:vale').id, 'record:x', { last_seen: '2022' });
ok(fc.checkCardinality([home1, home2, third], kf).length === 2, 'three current homes: two violations');

ok(JSON.stringify(fc.aiRels('plant', 'place')) === JSON.stringify(['grows at', 'seen near']), `aiRels(plant, place) (${fc.aiRels('plant', 'place')})`);
ok(JSON.stringify(fc.aiRels('plant', 'hut')) === JSON.stringify(['seen near']), 'aiRels(plant, hut)');
ok(fc.aiRels('place', 'plant').length === 0 && fc.aiRels('person', 'place').length === 0, 'aiRels: direction matters, non-AI rels never offered');
ok(relFits(fc, 'same as', 'hut', 'place') && !relFits(fc, 'same as', 'hut', 'plant') && relFits(fc, 'walked with', 'person', 'person'), 'relFits');

// ---------- 2. checkDerived ----------

const g = graph(
  S,
  [ada, ben, ridge, hut, fern, note, trip, { ...node(S, 'thing', 'ghost', 'ghost:1') }],
  [
    edge(S, trip.id, 'is', ada.id, 'record:trips:t1'),
    home1,
    home2,
    edge(S, note.id, 'mentions', fern.id, 'rule:mentions'),
    edge(S, note.id, 'mentions', ridge.id, 'rule:mentions'),
    edge(S, fern.id, 'grows at', ridge.id, 'ai:gemma@1', { suggested: true }),
    edge(S, ridge.id, 'same as', fern.id, 'rule:x'),
    edge(S, note.id, 'mentions', nodeId(S, 'thing', 'ghost:1'), 'rule:mentions'),
    edge(S, ada.id, 'walked with', 'a:shared-page', 'record:x'),
  ],
  [{ edge_id: edgeId(note.id, 'mentions', fern.id), passage_id: 'p1', quote: 'fern' }],
);
const thrown = (() => {
  try {
    checkDerived(fc, g);
    return null;
  } catch (e) {
    return e;
  }
})();
ok(thrown instanceof SchemaViolationError && thrown.violations.length === 6, `throw mode throws with every violation (${(thrown as SchemaViolationError)?.violations?.map((v) => v.rule)})`);
const qd = checkDerived(fc, g, { onViolation: 'quarantine', run_id: 'run-1', now: () => 42, kindOf: (id) => (id === 'a:shared-page' ? 'place' : undefined) });
const qRules = qd.graph.quarantine.map((q) => `${q.target}:${q.rule}`).sort();
ok(
  JSON.stringify(qRules) === JSON.stringify(['edge:cardinality', 'edge:proof_required', 'edge:same_family', 'edge:unknown_kind', 'edge:wrong_kind_to', 'node:unknown_kind']),
  `quarantine mode sets aside each misfit (${qRules})`,
);
ok(qd.graph.nodes.length === 7 && !qd.graph.nodes.some((n) => n.kind === 'ghost'), 'the misfit node is out of nodes');
ok(!qd.graph.names.some((x) => x.node_id === nodeId(S, 'thing', 'ghost:1')), 'its names are out too');
ok(qd.graph.edges.length === 4, `the fitting edges stay (${qd.graph.edges.length})`);
ok(qd.graph.quarantine.every((q) => q.run_id === 'run-1' && q.at === 42 && q.scope === S && q.origin === q.item.origin), 'quarantine rows carry run, time, scope, origin');
const again = checkDerived(fc, g, { onViolation: 'quarantine', kindOf: (id) => (id === 'a:shared-page' ? 'place' : undefined) });
ok(JSON.stringify(again.graph.quarantine.map((q) => q.id)) === JSON.stringify(qd.graph.quarantine.map((q) => q.id)), 'quarantine ids are stable across rebuilds');
ok(qd.graph.proofs.length === 1, 'proofs of kept edges stay');
const clean = graph(S, [ada, ridge], [edge(S, ada.id, 'lives at', ridge.id, 'record:x')]);
ok(checkDerived(fc, clean).graph === clean, 'a clean graph comes back as it is');
ok(/doesn't fit/.test(violationText(fc, { rule: 'wrong_kind_to', target: 'edge', id: 'x', message: '' }, { aKind: 'person', bKind: 'plant', rel: 'lives at' })), 'violationText says it in plain words');

// ---------- 3. the health schema ----------

const hc = healthSchema('throw');
ok(healthSchema('throw') === hc, 'healthSchema is compiled once per mode');
ok(healthSchema('quarantine').onViolation === 'quarantine', 'healthSchema in quarantine mode');
ok(/^h1-/.test(HEALTH_SCHEMA.rev), 'rev follows the content');
for (const k of [...RECORD_KINDS, ...THING_KINDS, ...Object.values(APPROVED_KIND)]) ok(!!hc.kind(k), `kind ${k} is in the schema`);

// Every older-graph link rule still fits (graph/integrity.ts LINK_RULES); 'approved' meant any approved page.
// "for" is split by start kind (ontology review §4; the migration renames stored rows the same way), and only
// joins a reason (condition, symptom): the old wider pairs land in quarantine for the person to check.
const APPROVED_KINDS = [...new Set(Object.values(APPROVED_KIND))];
const expand = (ks: readonly string[] | '*') => (ks === '*' ? ['medicine', 'document', 'lab_result'] : ks.flatMap((x) => (x === 'approved' ? APPROVED_KINDS : [x])));
const forRel = (a: string) => (['lab_result', 'lab_report', 'order'].includes(a) ? 'test for' : ['visit', 'visit_summary', 'procedure'].includes(a) ? 'visit for' : a === 'bill' ? 'for visit' : 'for');
const oldForQuarantined: string[] = [];
for (const [rel, kinds] of Object.entries(LINK_RULES))
  for (const a of expand(kinds.a))
    for (const b of expand(kinds.b)) {
      if (rel === 'same as' && a !== b) continue; // the family rule, below
      if (rel === 'can use' && !['price', 'place'].includes(b)) continue; // narrowed: only programs and prices are "used"
      if (rel === 'for') {
        const nr = forRel(a);
        if (relFits(hc, nr, a, b)) pass++;
        else oldForQuarantined.push(`${a}→${b}`);
        continue;
      }
      ok(relFits(hc, rel, a, b), `LINK_RULES ${a} "${rel}" ${b} fits the health schema`);
    }
ok(oldForQuarantined.every((x) => !/→(condition|symptom)$/.test(x) || /^(vaccine|bill)→/.test(x)), `old "for" pairs that no longer fit are non-reasons, vaccines or bills (bill → 'for visit') (${oldForQuarantined.length}: ${oldForQuarantined.filter((x) => /→(condition|symptom)$/.test(x))})`);
for (const rel of [...STORED_RELS, ...APPROVED_RELS]) ok(!!hc.rel(rel), `stored / approved rel "${rel}" is in the schema`);
ok(
  (APPROVED_RELS as readonly string[]).every((x) => HEALTH_MEANING_RELS.includes(x)) && JSON.stringify([...HEALTH_MEANING_RELS].sort()) === JSON.stringify(['can affect test', 'contraindicated with', 'cross reacts with', 'interacts with', 'matters for', 'monitors']),
  `the approved-only rels are APPROVED_RELS plus the review's (${HEALTH_MEANING_RELS})`,
);
ok(HEALTH_MEANING_RELS.every((x) => hc.rel(x)?.proof === 'required'), 'every health-meaning rel needs its source');
ok(!hc.rel('checks'), "'checks' is dropped (test for + approved monitors)");
for (const [ph, kind] of Object.entries(REVIEW_KIND_NAMES)) ok(!!hc.kind(kind) && ([] as readonly string[]).concat(hc.kind(kind)!.layer).includes('approved'), `review placeholder ${ph} is kind ${kind} in the approved layer`);
for (const c of ['icd10', 'snomed', 'cpt', 'ndc']) ok(Object.values(HEALTH_SCHEMA.kinds).some((d) => d.codes?.includes(c)), `code system ${c} is allowed somewhere`);
const allKinds = Object.keys(HEALTH_SCHEMA.kinds);
let aiHealth = 0;
for (const a of allKinds) for (const b of allKinds) for (const r of hc.aiRels(a, b)) if (HEALTH_MEANING_RELS.includes(r) || !hc.rel(r)?.madeBy.includes('ai')) aiHealth++;
ok(aiHealth === 0, 'the AI is never offered a health-meaning rel');
const aiAll = new Set(allKinds.flatMap((a) => allKinds.flatMap((b) => hc.aiRels(a, b))));
const AI_EXPECTED = ['for', 'ordered', 'referral for', 'referred to', 'side effect of', 'started at', 'stopped at', 'stopped because', 'switched to', 'test for', 'visit for'];
ok(JSON.stringify([...aiAll].sort()) === JSON.stringify(AI_EXPECTED), `AI rels are the §6c + review list (${[...aiAll].sort()})`);
for (const never of ['allergic to', 'covered by', 'price of', 'price at', 'part of', 'same as', 'prescribed by', 'filled at']) ok(!aiAll.has(never), `the AI is never offered "${never}"`);
ok(hc.aiRels('medicine', 'condition').includes('for') && hc.aiRels('medicine', 'symptom').includes('stopped because'), 'aiRels(medicine, condition|symptom)');
ok(hc.aiRels('visit_summary', 'lab_test').includes('ordered') && hc.aiRels('document', 'doctor').includes('referred to'), 'aiRels(visit, lab test|doctor)');
ok(hc.aiRels('medicine', 'doctor').length === 0 && hc.aiRels('pharmacy', 'medicine').length === 0, 'no AI rel for prescriber or pharmacy');
ok(hc.aiRels('medicine', 'family_history').length === 0, 'nothing is ever "for" a family member\'s illness');

// Known-bad fixtures (they must be caught).
const P = 'rosa';
const med = node(P, 'record', 'medicine', 'medications:m1');
const medT = node(P, 'thing', 'medicine', 'med:lisinopril', { code_system: 'rxnorm', code: '29046' });
const pharm = node(P, 'record', 'pharmacy', 'care_contacts:ph1');
const doc1 = node(P, 'record', 'doctor', 'care_contacts:d1');
const doc2 = node(P, 'record', 'doctor', 'care_contacts:d2');
const cond = node(P, 'record', 'condition', 'conditions:c1');
const labT = node(null, 'approved', 'lab_test', 'lab:hemoglobin-a1c');
const drugG = node(null, 'approved', 'drug_group', 'drug:statins');
const hk = new Map([med, medT, pharm, doc1, doc2, cond, labT, drugG].map((n) => [n.id, n.kind]));
const he = (e: GEdge, proof = false) => rule(hc.checkEdge(e, hk.get(e.a)!, hk.get(e.b)!, proof));
ok(he(edge(P, med.id, 'prescribed by', doc1.id, 'record:medications:m1')) === null, 'medicine prescribed by a doctor fits');
ok(he(edge(P, med.id, 'prescribed by', pharm.id, 'record:medications:m1')) === 'wrong_kind_to', 'a pharmacy as the prescriber is caught');
ok(he(edge(P, med.id, 'filled at', doc1.id, 'record:medications:m1')) === 'wrong_kind_to', 'a doctor as the pharmacy is caught');
ok(he(edge(P, med.id, 'for', cond.id, 'ai:gemma4-e4b@1', { suggested: true }), true) === null, 'an AI "for" suggestion with its quote fits');
ok(he(edge(P, med.id, 'for', cond.id, 'ai:gemma4-e4b@1')) === 'origin_not_allowed', 'a confirmed (not suggested) ai: edge is refused');
ok(he(edge(P, med.id, 'prescribed by', doc1.id, 'ai:gemma4-e4b@1', { suggested: true })) === 'origin_not_allowed', 'the AI may not set a prescriber');
ok(he(edge(null, drugG.id, 'interacts with', medT.id, 'ai:gemma4-e4b@1')) === 'origin_not_allowed', 'the AI may not make "interacts with"');
ok(he(edge(null, labT.id, 'monitors', drugG.id, 'rule:x')) === 'origin_not_allowed', 'a rule may not make "monitors"');
ok(he(edge(null, labT.id, 'monitors', drugG.id, 'decision:d1')) === 'origin_not_allowed', 'a person may not make "monitors"');
ok(he(edge(null, labT.id, 'monitors', drugG.id, 'approved:2026-12'), true) === null, 'approved content makes "monitors", with its source');
ok(he(edge(null, labT.id, 'monitors', drugG.id, 'approved:2026-12')) === 'proof_required', '"monitors" without its source is caught');
ok(he(edge(P, med.id, 'same as', pharm.id, 'rule:same')) === 'same_family', 'a medicine "same as" a pharmacy is caught');
ok(he(edge(P, doc1.id, 'same as', pharm.id, 'rule:same')) === null, 'two care places may be the same');
ok(he(edge(P, medT.id, 'mentioned with', doc1.id, 'rule:mentions')) === 'proof_required', '"mentioned with" needs its passage');
ok(he(edge(P, med.id, 'checks', cond.id, 'record:x')) === 'unknown_rel', "'checks' is refused");
ok(rule(hc.checkNode({ ...medT, code_system: 'loinc' })) === 'bad_code_system', 'a medicine with a LOINC code is caught');
ok(hc.checkNode({ ...medT, code_system: 'ndc', code: '0093-7180' }) === null, 'a medicine may carry an NDC');
ok(rule(hc.checkNode({ ...node(P, 'record', 'lab_result', 'lab_results:r1'), props: { observed_on: '10/02/2026' } })) === 'bad_prop', 'a lab result day that is not ISO is caught');
ok(rule(hc.checkNode(node(P, 'thing', 'lab_result', 'lab:x'))) === 'wrong_layer', 'a lab result as a thing is caught');
ok(rule(hc.checkNode(node(P, 'group', 'group', 'g:1'))) === 'missing_prop', 'a group without its recipe is caught');

// graph-ontology-review.md §4 fixtures.
const fhx = node(P, 'thing', 'family_history', 'fhx:diabetes', { code_system: 'name', code: 'fhx:diabetes' });
const condT = node(P, 'thing', 'condition', 'condition:diabetes');
const symT = node(P, 'thing', 'symptom', 'symptom:cough');
const seller = node(P, 'thing', 'seller', 'seller:medpost', { props: { sells: 'medicine' } });
const order = node(P, 'record', 'order', 'care_orders:o1');
const panel = node(P, 'thing', 'lab_panel', 'panel:cmp');
const labTT = node(P, 'thing', 'lab_test', 'lab:glucose');
const price = node(P, 'record', 'price', 'med_prices:p1', { props: { cents: 1299, checked_on: '2026-12-01', source: 'medpost.example' } });
const allergyN = node(P, 'thing', 'allergy', 'allergy:lisinopril', { props: { type: 'side_effect', severity: 'mild' } });
const rk = new Map([fhx, condT, symT, seller, order, panel, labTT, price, allergyN, med, medT, doc1].map((n) => [n.id, n.kind]));
const re = (e: GEdge, proof = false) => rule(hc.checkEdge(e, rk.get(e.a)!, rk.get(e.b)!, proof));
ok(re(edge(P, fhx.id, 'same as', condT.id, 'rule:same')) === 'same_family', "a family history 'same as' the person's condition is caught");
ok(re(edge(P, medT.id, 'for', fhx.id, 'record:x'), true) === 'wrong_kind_to', "a medicine 'for' a family member's illness is caught");
ok(re(edge(P, med.id, 'for', condT.id, 'ai:gemma4-e4b@1', { suggested: true })) === 'proof_required', "an AI 'for' without its quote is caught");
ok(re(edge(P, symT.id, 'side effect of', medT.id, 'rule:timing', { suggested: true }), true) === 'origin_not_allowed', "a rule-made 'side effect of' is caught (timing is not evidence)");
ok(re(edge(P, symT.id, 'side effect of', medT.id, 'ai:gemma4-e4b@1', { suggested: true }), true) === null, "an AI 'side effect of' suggestion with its quote fits");
ok(re(edge(P, order.id, 'ordered by', seller.id, 'record:x')) === 'wrong_kind_to', "a seller as 'ordered by' is caught");
ok(re(edge(P, order.id, 'test for', condT.id, 'record:care_orders:o1'), true) === null, "an order 'test for' a condition fits");
ok(re(edge(P, order.id, 'for', condT.id, 'record:care_orders:o1'), true) === 'wrong_kind_from', "an order uses 'test for', not 'for'");
ok(re(edge(P, labTT.id, 'part of', panel.id, 'approved:x')) === null, "a lab test 'part of' a panel fits");
ok(re(edge(P, price.id, 'price of', panel.id, 'record:x')) === null && re(edge(P, price.id, 'price at', seller.id, 'record:x')) === null, "a price of a panel, at a seller, fits");
ok(re(edge(P, allergyN.id, 'allergic to', medT.id, 'record:allergies:a1')) === null, "'allergic to' from the allergies row fits");
ok(re(edge(P, allergyN.id, 'allergic to', medT.id, 'ai:gemma4-e4b@1', { suggested: true })) === 'origin_not_allowed', "the AI may not make 'allergic to'");
ok(rule(hc.checkNode({ ...price, props: { cents: 1299, source: 'medpost.example' } })) === 'missing_prop', 'a price without checked_on is caught');
ok(rule(hc.checkNode({ ...price, props: { cents: 1299, checked_on: '2026-12-01' } })) === 'missing_prop', 'a price without its source is caught');
ok(rule(hc.checkNode({ ...allergyN, props: {} })) === 'missing_prop', 'an allergy without its type is caught');
ok(rule(hc.checkNode({ ...allergyN, props: { type: 'side_effect', severity: 'awful' } })) === 'bad_prop', 'an allergy severity outside the list is caught');
ok(rule(hc.checkNode(node(P, 'thing', 'relative', 'rel:mother'))) === 'missing_prop', 'a relative without the relation is caught');
const twoAllergens = [edge(P, allergyN.id, 'allergic to', medT.id, 'record:a'), edge(P, allergyN.id, 'allergic to', med.id, 'record:b')];
ok(hc.checkCardinality(twoAllergens, (id) => rk.get(id)).length === 1, "one allergy row is 'allergic to' one thing");
const twoPrescribers = [edge(P, med.id, 'prescribed by', doc1.id, 'record:medications:m1', { last_seen: '2026-01' }), edge(P, med.id, 'prescribed by', doc2.id, 'rule:text', { last_seen: '2025-01' })];
ok(hc.checkCardinality(twoPrescribers, (id) => hk.get(id)).length === 1, 'two current prescribers: a finding');
ok(hc.checkCardinality([twoPrescribers[0], { ...twoPrescribers[1], valid_until: '2025-06' }], (id) => hk.get(id)).length === 0, 'a former prescriber is history');

// ---------- 4. today's derivation, mapped to v3, fits the health schema ----------

const ORIGIN_OF: Record<Edge['by'], (e: Edge) => Origin> = {
  db: (e) => `record:${e.a}`,
  rule: (e) => `rule:${e.rel.replace(/\s+/g, '-')}`,
  approved: () => 'approved:links',
  person: () => 'decision:person',
  builder: () => 'rule:builder',
  migrated: () => 'decision:migrated',
};
const KB_ORIGIN: Record<string, Origin> = { mentions: 'rule:mentioned-with', builder: 'rule:topic-words' };

type Misfit = { set: string; v: Violation; what: string };
const findings: string[] = [];
function checkSet(name: string, snap: Snapshot): { misfits: Misfit[]; nodes: number; edges: number; ms: number } {
  const t = performance.now();
  const points = buildPoints(snap);
  // The points the graph adds itself: each recent watch reading and the monthly averages (records.ts prepare).
  const have = new Set(points.map((p) => p.ref));
  for (const who of snap.people ?? []) for (const p of prepare(snap, who.id).points) if (!have.has(p.ref)) have.add(p.ref), points.push(p);
  const approved = approvedPoints();
  const all = buildEdges(snap, [...points, ...approved]);
  const byRef = new Map<string, Point>([...points, ...approved].map((p) => [p.ref, p]));
  const sc = healthSchema('quarantine');
  const misfits: Misfit[] = [];
  let nn = 0;
  let ne = 0;
  // Approved pages: one shared graph (scope null).
  // Approved price pages carry the library's price, checked day and url (what WP3 must copy).
  const lib = new Map(LIBRARY.map((it) => [libraryRef(it), it]));
  const apProps = (ref: string): GNode['props'] => {
    const it = lib.get(ref);
    return it && approvedKind(ref) === 'price' ? { cents: it.price ? Math.round(it.price.low * 100) : null, checked_on: it.checked, source: it.url } : {};
  };
  const apNodes = approved.map((p) => node(null, 'approved', approvedKind(p.ref) ?? 'approved', p.ref, { name: p.label, origin: 'approved:library', sensitive: p.sensitive, props: apProps(p.ref) }));
  const apKind = new Map(apNodes.map((n) => [n.id, n.kind]));
  const refId = (ref: string, scope: string) => (byRef.get(ref)?.table === 'approved' || approvedKind(ref) ? nodeId(null, 'approved', ref) : nodeId(scope, byRef.get(ref)?.table === 'documents' ? 'source' : 'record', ref));
  const toEdge = (e: Edge, scope: string | null): GEdge =>
    edge(scope, refId(e.a, scope ?? ''), e.rel, refId(e.b, scope ?? ''), ORIGIN_OF[e.by](e), { suggested: !!e.suggested, valid_until: e.until ?? null });
  const describe = (gr: DerivedGraph, kindOf: (id: string) => string | undefined) => (v: Violation) => {
    if (v.target === 'node') {
      const n = gr.nodes.find((x) => x.id === v.id);
      return `${n?.layer} ${n?.kind} ${n?.key}`;
    }
    const e = gr.edges.find((x) => x.id === v.id)!;
    return `${kindOf(e.a)} "${e.rel}" ${kindOf(e.b)}  (${e.a} → ${e.b}, ${e.origin})`;
  };
  // A rel that needs proof gets the record's own words (its reason field, an approved link's note): WP3's ownPassage.
  const proofFor = (gEdges: GEdge[], src: Edge[]): DerivedGraph['proofs'] =>
    gEdges.flatMap((e, i) => (sc.rel(e.rel)?.proof === 'required' ? [{ edge_id: e.id, passage_id: `own:${e.a}`, quote: src[i].note ?? src[i].a }] : []));
  const apSrc = all.filter((e) => e.by === 'approved');
  const apEdges = apSrc.map((e) => toEdge(e, null));
  const apGraph = graph(null, apNodes, apEdges, proofFor(apEdges, apSrc));
  const apRes = checkDerived(sc, apGraph);
  for (const v of apRes.violations) misfits.push({ set: name, v, what: describe(apGraph, (id) => apKind.get(id))(v) });
  nn += apNodes.length;
  ne += apEdges.length;

  for (const person of (snap.people ?? []).map((p) => String(p.id))) {
    const mine = points.filter((p) => p.person === person);
    const kb = buildKb(snap, person);
    const nodes: GNode[] = mine.map((p) => {
      const c = codeOf(p);
      const r: Record<string, unknown> = p.row ?? {};
      const props: GNode['props'] = {};
      if (p.table === 'allergies') {
        // WP3 copies type and severity; a row with no type reads as an allergy (the safe side).
        props.type = String(r.type || 'allergy');
        for (const f of ['severity', 'category', 'verified', 'reaction']) if (r[f]) props[f] = String(r[f]);
      }
      if (p.table === 'med_prices') {
        props.cents = typeof r.price_cents === 'number' ? r.price_cents : null;
        props.checked_on = iso(r.checked_at);
        props.source = r.source ? String(r.source) : r.seller ? String(r.seller) : null;
      }
      if (p.table === 'lab_results') {
        if (typeof r.value === 'number') props.value = r.value;
        if (r.unit) props.unit = String(r.unit);
        if (r.flag) props.flag = String(r.flag);
        if (iso(r.observed_on)) props.observed_on = iso(r.observed_on);
      }
      return node(person, p.table === 'documents' ? 'source' : 'record', p.kind, p.ref, {
        name: p.label,
        code_system: c?.system ?? null,
        code: c?.code ?? null,
        sensitive: p.sensitive,
        suggested: p.suggested,
        first_on: p.date,
        props,
      });
    });
    const prefix = `t:${person}:`;
    const thingId = new Map<string, string>();
    // A thing carries its own row's props where the schema asks (an allergy's type and severity).
    const recProps = new Map(nodes.map((n) => [n.key, n.props]));
    const ownProps = new Map<string, GNode['props']>();
    for (const r of kb.records) if (r.role === 'own' && r.ref.startsWith('allergies:') && !ownProps.has(r.thing_id)) ownProps.set(r.thing_id, recProps.get(r.ref) ?? {});
    for (const th of kb.things) {
      const key = th.id.slice(prefix.length);
      const n = node(person, 'thing', th.kind, key, {
        props: th.kind === 'allergy' ? (ownProps.get(th.id) ?? { type: 'allergy' }) : {}, name: th.name, code_system: th.code_system, code: th.code, state: th.state, sensitive: !!th.sensitive, first_on: th.first_on, last_on: th.last_on, origin: 'rule:things' });
      thingId.set(th.id, n.id);
      nodes.push(n);
    }
    const mineRefs = new Set(mine.map((p) => p.ref));
    const mySrc = all.filter((e) => e.by !== 'approved' && (mineRefs.has(e.a) || mineRefs.has(e.b)));
    const edges: GEdge[] = mySrc.map((e) => toEdge(e, person));
    const recProofs = proofFor(edges, mySrc);
    for (const r of kb.records) {
      const a = refId(r.ref, person);
      edges.push(edge(person, a, r.role === 'own' ? 'is' : 'about', thingId.get(r.thing_id)!, `record:${r.ref}`, { valid_from: r.on_date }));
    }
    const proofs: DerivedGraph['proofs'] = [...recProofs];
    for (const l of kb.links) {
      const e = edge(person, thingId.get(l.a)!, l.rel, thingId.get(l.b)!, KB_ORIGIN[l.made_by] ?? `record:kb:${l.made_by}`, {
        confidence: l.confidence,
        weight: l.weight,
        suggested: !!l.suggested,
        valid_from: l.valid_from,
        valid_until: l.valid_until,
        last_seen: l.last_seen ?? null,
      });
      edges.push(e);
      for (const [pid, quote] of l.proof) proofs.push({ edge_id: e.id, passage_id: pid, quote });
    }
    // The same edge made twice (a record edge and its kb twin) is one row in v3.
    const seen = new Set<string>();
    const uniq = edges.filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)));
    const gr = graph(person, nodes, uniq, proofs);
    const kinds = new Map(nodes.map((n) => [n.id, n.kind]));
    const kindOf = (id: string) => kinds.get(id) ?? apKind.get(id);
    const res = checkDerived(sc, gr, { kindOf: (id) => apKind.get(id) });
    for (const v of res.violations) misfits.push({ set: `${name}/${person}`, v, what: describe(gr, kindOf)(v) });
    nn += nodes.length;
    ne += uniq.length;
  }
  // Findings the schema can't see by kinds alone (graph-ontology-review §0): what derive (WP3) must change.
  const fhx = points.filter((p) => p.table === 'conditions' && p.row?.category === 'family_history');
  const fhxRefs = new Set(fhx.map((p) => p.ref));
  const forFhx = all.filter((e) => e.rel === 'for' && fhxRefs.has(e.b));
  const wordFor = all.filter((e) => e.rel === 'for' && e.by === 'rule' && !e.suggested);
  findings.push(
    `${name}: ${fhx.length} family-history row(s) derived as kind '${fhx[0]?.kind ?? 'condition'}' (must be family_history); ${forFhx.length} "for" link(s) to them; ${wordFor.length} rule-made "for" link(s) saved as confirmed (must be suggested unless the reason equals the condition)`,
  );
  return { misfits, nodes: nn, edges: ne, ms: Math.round(performance.now() - t) };
}

const verbose = !!process.env.PG_SCHEMA_VERBOSE;
const sets: [string, Snapshot][] = [
  ['kb-testset', KB],
  ['graph-testset', FIXTURE as unknown as Snapshot],
  ['kb-scale 10x', scaleKb(10)],
];
for (const [name, snap] of sets) {
  const r = checkSet(name, snap);
  const byKind = new Map<string, Misfit[]>();
  for (const m of r.misfits) {
    const k = `${m.v.rule}: ${m.what.replace(/\s+\(.*$/, '')}`;
    byKind.set(k, [...(byKind.get(k) ?? []), m]);
  }
  console.log(`${name}: ${r.nodes} nodes, ${r.edges} edges checked in ${r.ms} ms; ${r.misfits.length} misfit(s)`);
  for (const [k, ms] of byKind) {
    console.log(`  ${ms.length}× ${k}`);
    for (const m of ms.slice(0, verbose ? 1e9 : 2)) console.log(`     e.g. ${m.set} ${m.what} — ${m.v.message}`);
  }
  ok(r.misfits.length === 0, `${name}: everything today's derivation makes fits the health schema (${r.misfits.length} misfits)`);
}

console.log('derivation findings for WP3 (reported, not failed):');
for (const f of findings) console.log(`  ${f}`);

const ms = Math.round(performance.now() - T0);
// A wound's measured size stays linked "for" its skin spot (snap-store.ts woundToRecords), with its proof.
{
  const at = Date.parse('2026-12-01T12:00:00Z');
  const base = { person_id: 'p', status: 'confirmed', created_at: at, updated_at: at };
  const snap = {
    people: [{ id: 'p', name: 'Test', ...base }],
    conditions: [{ id: 'c1', ...spotCondition('s1', { kind: 'wound', area: 'arm', side: 'left' } as never, at), ...base }],
    vitals: [{ id: 'v1', ...woundVital('ph1', { areaMm2: 120, lengthMm: 12, widthMm: 10, method: 'depth' } as never, at), ...base }],
    graph_links: [{ id: 'l1', a_ref: 'vitals:v1', rel: 'for', b_ref: 'conditions:c1', made_by: 'person', ...base }],
  };
  const g = derive(healthPlugin, snap as never, 'p', { schema: healthSchema('quarantine'), onViolation: 'quarantine' }).graph;
  const e = g.edges.find((x) => x.a === 'r:vitals:v1' && x.rel === 'for' && x.b === 'r:conditions:c1');
  ok(!!e && g.proofs.some((x) => x.edge_id === e.id) && !g.quarantine.length, `a wound size keeps its link to the skin spot (${g.quarantine.map((q) => q.message).join('; ')})`);
}

// "I have no allergies" reaches the person node for the model, and goes away as soon as a record says otherwise.
{
  const at = Date.parse('2026-12-01T12:00:00Z');
  const base = { person_id: 'p', status: 'confirmed', created_at: at, updated_at: at };
  const noneOf = (more: object) => {
    const snap = { people: [{ id: 'p', name: 'Test', ...base }], record_none: ['allergies', 'meds', 'conditions'].map((what) => ({ id: `none-${what}`, what, person_id: 'p', created_at: at })), ...more };
    const g = derive(healthPlugin, snap as never, 'p', { schema: healthSchema('quarantine'), onViolation: 'quarantine' }).graph;
    const people = g.nodes.filter((n) => n.kind === 'person');
    ok(people.length === 2 && !g.quarantine.length && people.every((n) => (n.props?.none ?? '') === (people[0].props?.none ?? '')), 'none answers: the same on the person record and thing, nothing turned away');
    const bits = (none: unknown) => {
      const out = new Float32Array(256).fill(-1);
      nodeFeatures({ ...people[0], props: { none } } as never, new Set(), [0], 20000, out, 0, ['allergies', 'medicines', 'conditions']);
      return Array.from(out.slice(0, out.indexOf(-1))).slice(-3).join('');
    };
    ok(bits('allergies,conditions') === '101' && bits(['allergies', 'conditions']) === '101' && bits(undefined) === '000', 'none answers: the model reads the saved text and a list the same');
    return String(people[0].props?.none ?? '');
  };
  ok(noneOf({}) === 'allergies,medicines,conditions', 'none answers: all three');
  ok(noneOf({ allergies: [{ id: 'a1', substance: 'Penicillin', ...base }] }) === 'medicines,conditions', 'none answers: an allergy on file drops "no allergies"');
  ok(noneOf({ medications: [{ id: 'm1', raw_text: 'Lisinopril', ...base, status: 'suggested' }] }) === 'allergies,conditions', 'none answers: even a suggested medicine drops "no medicines"');
  ok(noneOf({ conditions: [{ id: 'c1', label: 'Asthma', category: 'condition', ...base }] }) === 'allergies,medicines', 'none answers: a condition drops "no conditions"');
  ok(noneOf({ conditions: [{ id: 'c1', label: 'Family history: asthma', category: 'family_history', ...base }] }) === 'allergies,medicines,conditions', "none answers: a relative's condition does not");
}

// One fingertip check: every reading reaches the graph with its number, exact time, how it was taken, and the check it belongs to.
{
  const at = Date.parse('2026-12-16T06:20:00Z');
  const base = { person_id: 'p', status: 'confirmed', created_at: at, updated_at: at, measured_on: '2026-12-16', measured_at: at, source: 'other', source_detail: 'camera', device: 'iPhone 17 Pro' };
  const v = (id: string, name: string, value_text: string, unit: string, context: string) => ({ id, name, value_text, unit, context, ...base });
  const est = 'camera estimate, not reliable';
  const snap = {
    people: [{ id: 'p', name: 'Test', created_at: at }],
    vitals: [v('hr', 'Heart rate', '72', 'bpm', 'resting, fingertip camera check'), v('o2', SPO2_ESTIMATE_VITAL, '97', '%', est), v('bp', BP_ESTIMATE_VITAL, '121/78', 'mmHg', est), { ...v('late', 'Heart rate', '80', 'bpm', 'resting'), measured_at: at + 600_000 }],
  };
  const g = derive(healthPlugin, snap as never, 'p', { schema: healthSchema('quarantine'), onViolation: 'quarantine' }).graph;
  const n = (id: string) => g.nodes.find((x) => x.id === `r:vitals:${id}`)?.props ?? {};
  ok(!g.quarantine.length, `one check: nothing turned away (${g.quarantine.map((q) => q.message).join('; ')})`);
  ok(n('hr').value === 72 && n('o2').value === 97 && n('bp').value === 121 && n('bp').value2 === 78, 'one check: the numbers are kept, both of a blood pressure');
  ok(n('hr').measured_at === '2026-12-16T06:20:00.000Z' && n('hr').device === 'iPhone 17 Pro' && n('hr').tool === 'camera' && n('bp').context === est, 'one check: time, phone, tool and how it was taken are kept');
  ok(!!n('hr').check && n('hr').check === n('o2').check && n('hr').check === n('bp').check && n('late').check !== n('hr').check, 'one check: its readings belong together, a later check does not');
  ok(n('o2').estimate === true && n('bp').estimate === true && n('hr').estimate === undefined, 'one check: the estimates are marked as estimates');
  ok(g.passages.some((x) => /not reliable/.test(x.text) && /121\/78/.test(x.text)), 'one check: the words an answer can quote say it is not reliable');
  ok(checkTime('p|lung', 1000) === 1000 && checkTime('p|lung', 1400) === 1000 && checkTime('p|meter', 1500) === 1500 && checkTime('p|meter', 9000) === 9000, 'readings saved in a row by one tool share one time');
}

console.log(`pg-schema-selftest: ${pass} passed, ${fails.length} failed (${ms} ms)`);
for (const f of fails) console.log('✗', f);
process.exit(fails.length ? 1 : 0);
