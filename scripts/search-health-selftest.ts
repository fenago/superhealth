// Self-test for src/lib/search-health.ts ("Search my health"). Run: bun scripts/search-health-selftest.ts
import { FEATURES } from '../src/lib/features';
import {
  actionsFor,
  addRecentSearch,
  applyRerank,
  cleanRecents,
  expandQuery,
  groupHits,
  rankRecord,
  rankTools,
  suggestionsFrom,
  withLabValues,
  type SearchItem,
} from '../src/lib/search-health';

declare const process: { exit(code: number): never };

let pass = 0;
let fail = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) pass++;
  else {
    fail++;
    console.log('FAIL', msg);
  }
};

const item = (id: string, kind: string, name: string, o: Partial<SearchItem> = {}): SearchItem => ({ id, kind, name, layer: 'thing', date: null, ended: null, sensitive: false, suggested: false, ...o });
const ITEMS: SearchItem[] = [
  item('t:ozempic', 'medicine', 'Ozempic'),
  item('r:medications:m1', 'medicine', 'Ozempic', { layer: 'record', date: '2026-03-01' }),
  item('t:metformin', 'medicine', 'Metformin 500 mg'),
  item('t:lisinopril', 'medicine', 'Lisinopril', { ended: '2025-01-01' }),
  item('t:dm2', 'condition', 'Type 2 diabetes'),
  item('t:htn', 'condition', 'High blood pressure'),
  item('t:pcn', 'allergy', 'Penicillin'),
  item('t:okafor', 'doctor', 'Dr. Amara Okafor'),
  item('t:cvs', 'pharmacy', 'CVS Pharmacy'),
  item('t:a1c', 'lab_test', 'Hemoglobin A1c'),
  item('t:ldl', 'lab_test', 'LDL cholesterol'),
  item('t:hiv', 'lab_test', 'HIV-1/2 antibody', { sensitive: true }),
  item('t:bp', 'vital', 'Blood pressure'),
  item('r:visit_summaries:v1', 'visit_summary', 'Visit with Dr. Okafor', { layer: 'record', date: '2026-05-02' }),
  item('s:documents:d1', 'document', 'Quest report May 2026', { layer: 'source', date: '2026-05-01' }),
  item('r:loose_facts:f1', 'fact', 'Worried about her A1C', { layer: 'record' }),
  item('t:me', 'person', 'Maria'),
];
const top = (q: string) => rankRecord(ITEMS, q)[0];

// Exact, typo, brand → generic.
ok(top('Ozempic')?.id === 't:ozempic', `exact: Ozempic → its thing first (got ${top('Ozempic')?.id})`);
ok(rankRecord(ITEMS, 'Ozempic').filter((h) => h.name === 'Ozempic').length === 1, 'one row per name: the thing, not also its record');
ok(top('ozempik')?.id === 't:ozempic', `typo: ozempik → Ozempic (got ${top('ozempik')?.id})`);
ok(expandQuery('ozempik').fixed.ozempik === 'ozempic', 'typo is reported as a spelling fix');
ok(top('semaglutide')?.id === 't:ozempic', `generic → brand: semaglutide → Ozempic (got ${top('semaglutide')?.id})`);
const sema = [...ITEMS, item('t:sema', 'medicine', 'Semaglutide 0.5 mg pen')];
ok(rankRecord(sema, 'wegovy').some((h) => h.id === 't:sema'), 'brand → generic: Wegovy finds Semaglutide');
ok(top('glucophage')?.id === 't:metformin', `brand → generic: Glucophage → Metformin (got ${top('glucophage')?.id})`);
ok(top('metforman')?.id === 't:metformin', 'typo: metforman → Metformin');

// A lab name, a doctor name.
ok(top('a1c')?.id === 't:a1c', `lab: a1c → Hemoglobin A1c (got ${top('a1c')?.id})`);
ok(top('hba1c')?.id === 't:a1c', `lab: HbA1c → Hemoglobin A1c (got ${top('hba1c')?.id})`);
ok(top('okafor')?.group === 'care' && top('okafor')?.id === 't:okafor', `doctor: okafor → Dr. Okafor first (got ${top('okafor')?.id})`);
ok(rankRecord(ITEMS, 'okafor').some((h) => h.group === 'visits'), 'doctor: the visit with them is found too');
ok(top('okafr')?.id === 't:okafor', `doctor typo: okafr → Dr. Okafor (got ${top('okafr')?.id})`);
ok(top('cvs')?.group === 'care', 'pharmacy is in the care team group');
ok(rankRecord(ITEMS, 'presión alta').slice(0, 2).some((h) => h.id === 't:htn'), `Spanish: presión alta → High blood pressure (got ${top('presion alta')?.id})`);
ok(top('penicilin')?.id === 't:pcn' || top('penicillin')?.id === 't:pcn', 'allergy is found');
ok(rankRecord(ITEMS, 'my medicines').filter((h) => h.group === 'medicines').length === 3, 'asking for a group lists that group');
ok(rankRecord(ITEMS, 'Maria').length === 0, 'the person themself is not a hit');
ok(rankRecord(ITEMS, 'a').length === 0, 'one letter finds nothing');

// Groups and order.
const g = groupHits(rankRecord(ITEMS, 'a1c'));
ok(g[0].group === 'labs' && g.some((x) => x.group === 'notes') && g[g.length - 1].group === 'notes', 'labs first, notes last');
const ended = rankRecord(ITEMS, 'lisinopril')[0];
ok(ended && !ended.actions.some((a) => a.id === 'refill'), 'a stopped medicine offers no refill');

// Actions tied to a hit.
const oz = top('Ozempic');
ok(oz?.actions.map((a) => a.id).join(',') === 'price,refill,remind', `Ozempic: Check price, Refill, Remind me (got ${oz?.actions.map((a) => a.id)})`);
ok(oz?.actions[0].route === '/tools/cheaper?q=Ozempic', 'Check price opens the price tool with the name');
ok(!oz?.actions.find((a) => a.id === 'remind')?.route.includes('Ozempic'), 'Remind me does not put the medicine name in a notification');
ok(actionsFor(item('t:a1c', 'lab_test', 'Hemoglobin A1c'))[0]?.route === '/tools/lab-tests?test=hemoglobin-a1c', 'a lab offers its price');
ok(actionsFor(item('t:okafor', 'doctor', 'Dr. Okafor'))[0]?.id === 'visitPrep', 'a doctor offers visit prep');
ok(actionsFor(item('s:documents:d1', 'document', 'Report', { layer: 'source' })).length === 0, 'a document has no actions');

// Documents by their words (the knowledge base found the passage).
const withDoc = [...ITEMS, item('r:documents:d9', 'document', 'Discharge papers', { layer: 'record', snippet: 'started on Jardiance 10 mg daily', kbRank: 0, route: '/document/d9?passage=p1' })];
const jard = rankRecord(withDoc, 'jardiance');
ok(jard[0]?.id === 'r:documents:d9' && jard[0].group === 'documents' && !!jard[0].snippet, 'a document found by its words shows with its passage');

// Lab values.
const labbed = withLabValues(ITEMS, [
  { key: 'a1c', name: 'HbA1c', text: '7.1', unit: '%', date: '2026-05-01', sensitive: false, reportId: 'rep1' },
  { key: 'tsh', name: 'TSH', text: '2.3', unit: 'mIU/L', date: '2026-04-01', sensitive: false, reportId: 'rep2' },
]);
const a1c = rankRecord(labbed, 'a1c')[0];
ok(a1c?.value === '7.1 %' && a1c.valueDate === '2026-05-01', `lab: latest value and date (got ${a1c?.value} ${a1c?.valueDate})`);
const tsh = rankRecord(labbed, 'tsh')[0];
ok(tsh?.id === 'lab:tsh' && tsh.route === '/tools/lab-report?id=rep2', 'a lab not in the graph is still found, opening its report');

// Re-rank (on-phone model).
const rr = applyRerank(rankRecord(ITEMS, 'okafor'), ['r:visit_summaries:v1']);
ok(rr[0].id === 'r:visit_summaries:v1', 'the model order is applied');
ok(applyRerank(rankRecord(ITEMS, 'okafor'), null)[0].id === 't:okafor', 'no model: same order');

// Sensitive: shown here, never in recents.
ok(rankRecord(ITEMS, 'hiv').some((h) => h.id === 't:hiv' && h.sensitive), 'a private record shows on the search screen');
ok(addRecentSearch([], 'HIV test').length === 0, 'a private search is not kept');
ok(addRecentSearch([], 'biktarvy').length === 0, 'a private medicine search is not kept');
ok(addRecentSearch([], 'my results', { sensitive: true }).length === 0, 'a search that found a private record is not kept');
ok(addRecentSearch(['my results'], 'my results', { sensitive: true }).length === 0, '…and is taken out if it was there');
ok(addRecentSearch([], 'pregnancy test').length === 0 && addRecentSearch([], 'genetic test').length === 0, 'pregnancy and genetic searches are not kept');
const r1 = addRecentSearch(addRecentSearch([], 'ozempic'), 'A1C');
ok(r1.join('|') === 'A1C|ozempic', 'newest first');
ok(addRecentSearch(r1, 'Ozempic').join('|') === 'Ozempic|A1C', 'no repeats');
ok(cleanRecents(['a1c', 'HIV test', 3, 'x']).join('|') === 'a1c', 'saved list is cleaned when read');
ok(!suggestionsFrom(ITEMS).some((s) => /hiv/i.test(s)) && suggestionsFrom(ITEMS)[0] === 'Ozempic', `suggestions: own things, never private (got ${suggestionsFrom(ITEMS)})`);

// Tools.
const tools = FEATURES.map((f) => ({ id: f.id, name: f.title, text: `${f.tagline} ${f.what ?? ''}` }));
const firstTool = (q: string) => rankTools(tools, q)[0];
const refillId = FEATURES.find((f) => f.route === '/tools/refills')?.id;
ok(!!refillId && rankTools(tools, 'refill').includes(refillId), `tool: refill → the refills tool (got ${rankTools(tools, 'refill')})`);
const remId = FEATURES.find((f) => f.route === '/tools/reminders')?.id;
ok(!!remId && rankTools(tools, 'reminders')[0] === remId, `tool: reminders first (got ${firstTool('reminders')})`);
ok(!!remId && rankTools(tools, 'remindrs').includes(remId), `tool typo: remindrs → reminders (got ${rankTools(tools, 'remindrs')})`);
ok(rankTools(tools, 'zzqx').length === 0, 'nothing for nonsense');

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
