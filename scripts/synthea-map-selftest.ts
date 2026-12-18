/**
 * Synthea converter self-test (gnn-build-50.md §2d-§2e, package L2), on a tiny CSV fixture written here (never
 * the pilot data):
 *  - reading: dead people skipped, quoted fields with commas, rows grouped by person;
 *  - mapping: digits out of names, semantic tags out of descriptions, disorder → condition, finding → symptom,
 *    social finding → fact, situation → no row, SNOMED codes dropped, repeated diagnoses and prescriptions
 *    collapsed, RxNorm kept, prescriber from the encounter, emergency → ER, one lab report per encounter,
 *    devices / imaging / claims counted;
 *  - gold labels: exactly the expected "for" and "visit for" links; a reason with no condition is counted;
 *  - the app's real tables: no column dropped on insert; the health derive: nothing in schema quarantine, and
 *    every visible gold link is derived;
 *  - noise: labels kept when reasons are blanked, the note names the reason, family history never "for",
 *    duplicates give same-thing pairs with node ids, OCR changes names, partial dates, same seed → same output.
 * Run: bun scripts/synthea-map-selftest.ts
 */
import { convertPerson, loadPeople, loadRefs } from '../training/health-gnn/synthea/convert';
import { mapPerson } from '../training/health-gnn/synthea/map';
import { DEFAULT_NOISE, NO_NOISE, ocrNoise, rng, type NoiseOpts } from '../training/health-gnn/synthea/noise';
import { splitCsv } from '../training/health-gnn/synthea/csv';
import { DROPPED } from './blind-eval/db';

declare const process: { exit(n: number): never };
declare const require: (m: string) => unknown;
const { mkdtempSync, writeFileSync } = require('node:fs') as { mkdtempSync(p: string): string; writeFileSync(p: string, d: string): void };
const { tmpdir } = require('node:os') as { tmpdir(): string };
const join = (...xs: string[]) => xs.join('/');
let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => (c ? pass++ : fails.push(m));
const t0 = performance.now();

// ---------- the fixture ----------
const P1 = 'aaaaaaaa-0000-0000-0000-000000000001';
const P2 = 'aaaaaaaa-0000-0000-0000-000000000002';
const P3 = 'aaaaaaaa-0000-0000-0000-000000000003';
const E = (n: number) => `eeeeeeee-0000-0000-0000-00000000000${n}`;
const FX: Record<string, string[]> = {
  patients: [
    'Id,BIRTHDATE,DEATHDATE,SSN,DRIVERS,PASSPORT,PREFIX,FIRST,MIDDLE,LAST,SUFFIX,MAIDEN,MARITAL,RACE,ETHNICITY,GENDER,BIRTHPLACE,ADDRESS,CITY,STATE,COUNTY,FIPS,ZIP,LAT,LON,HEALTHCARE_EXPENSES,HEALTHCARE_COVERAGE,INCOME',
    `${P3},1940-01-01,2020-01-01,999-00-0003,,,Mr.,Gone12,,Away34,,,M,white,nonhispanic,M,X,1 A St,Town,Massachusetts,C,1,01000,0,0,0,0,0`,
    `${P1},1960-04-02,,999-00-0001,,,Mrs.,Ana123,B,Lopez456,,,M,white,hispanic,F,"Boston, Massachusetts, US",2 B St,Boston,Massachusetts,Suffolk County,1,02110,0,0,0,0,50000`,
    `${P2},2018-07-09,,999-00-0002,,,,Theo7,,Lopez456,,,,white,hispanic,M,X,2 B St,Boston,Massachusetts,Suffolk County,1,02110,0,0,0,0,50000`,
  ],
  organizations: ['Id,NAME,ADDRESS,CITY,STATE,ZIP,LAT,LON,PHONE,REVENUE,UTILIZATION,NPI', 'O1,Harbor Family Clinic,10 Main Street,Boston,MA,02110,0,0,617-555-0100 Or 617-555-0100,0,0,1111111111'],
  providers: [
    'Id,ORGANIZATION,NAME,GENDER,SPECIALITY,ADDRESS,CITY,STATE,ZIP,LAT,LON,ENCOUNTERS,PROCEDURES,NPI',
    'PR1,O1,Gabriel934 Reilly981,M,GENERAL PRACTICE,10 Main Street,Boston,MA,02110,0,0,0,0,9999999991',
  ],
  payers: [
    'Id,NAME,OWNERSHIP,ADDRESS,CITY,STATE_HEADQUARTERED,ZIP,PHONE,AMOUNT_COVERED,AMOUNT_UNCOVERED,REVENUE,COVERED_ENCOUNTERS,UNCOVERED_ENCOUNTERS,COVERED_MEDICATIONS,UNCOVERED_MEDICATIONS,COVERED_PROCEDURES,UNCOVERED_PROCEDURES,COVERED_IMMUNIZATIONS,UNCOVERED_IMMUNIZATIONS,UNIQUE_CUSTOMERS,QOLS_AVG,MEMBER_MONTHS',
    'PAY1,Blue Harbor Health,PRIVATE,,,,,,0,0,0,0,0,0,0,0,0,0,0,0,0,0',
  ],
  encounters: [
    'Id,START,STOP,PATIENT,ORGANIZATION,PROVIDER,PAYER,ENCOUNTERCLASS,CODE,DESCRIPTION,BASE_ENCOUNTER_COST,TOTAL_CLAIM_COST,PAYER_COVERAGE,REASONCODE,REASONDESCRIPTION',
    `${E(1)},2015-03-01T10:00:00Z,2015-03-01T10:30:00Z,${P1},O1,PR1,PAY1,wellness,162673000,"General examination of patient, routine (procedure)",120.00,200.00,100.00,,`,
    `${E(2)},2019-02-10T09:00:00Z,2019-02-10T09:30:00Z,${P1},O1,PR1,PAY1,ambulatory,185345009,Encounter for symptom (procedure),90.00,150.00,50.00,10509002,Acute bronchitis (disorder)`,
    `${E(3)},2022-11-20T22:00:00Z,2022-11-21T01:00:00Z,${P1},O1,PR1,PAY1,emergency,50849002,Emergency room admission (procedure),500.00,900.00,400.00,10509002,Acute bronchitis (disorder)`,
    `${E(4)},2024-05-05T10:00:00Z,2024-05-05T10:20:00Z,${P2},O1,PR1,PAY1,wellness,410620009,Well child visit (procedure),100.00,100.00,100.00,,`,
  ],
  conditions: [
    'START,STOP,PATIENT,ENCOUNTER,SYSTEM,CODE,DESCRIPTION',
    `2015-03-01,,${P1},${E(1)},SNOMED-CT,59621000,Essential hypertension (disorder)`,
    `2019-02-10,2019-03-01,${P1},${E(2)},SNOMED-CT,10509002,Acute bronchitis (disorder)`,
    `2022-11-20,2022-12-10,${P1},${E(3)},SNOMED-CT,10509002,Acute bronchitis (disorder)`,
    `2019-02-10,,${P1},${E(2)},SNOMED-CT,82423001,Chronic pain (finding)`,
    `2015-03-01,2015-03-01,${P1},${E(1)},SNOMED-CT,314529007,Medication review due (situation)`,
    `2015-03-01,,${P1},${E(1)},SNOMED-CT,160903007,Full-time employment (finding)`,
  ],
  medications: [
    'START,STOP,PATIENT,PAYER,ENCOUNTER,CODE,DESCRIPTION,BASE_COST,PAYER_COVERAGE,DISPENSES,TOTALCOST,REASONCODE,REASONDESCRIPTION',
    `2015-03-01T10:20:00Z,2016-03-01T10:20:00Z,${P1},PAY1,${E(1)},314076,lisinopril 10 MG Oral Tablet,10,5,12,120,59621000,Essential hypertension (disorder)`,
    `2016-03-01T10:20:00Z,,${P1},PAY1,${E(1)},314076,lisinopril 10 MG Oral Tablet,10,5,12,120,59621000,Essential hypertension (disorder)`,
    `2019-02-10T09:20:00Z,2019-02-24T09:20:00Z,${P1},PAY1,${E(2)},313782,Acetaminophen 325 MG Oral Tablet,5,0,1,5,10509002,Acute bronchitis (disorder)`,
    `2019-02-10T09:25:00Z,2019-02-20T09:25:00Z,${P1},PAY1,${E(2)},308182,Amoxicillin 250 MG Oral Capsule,5,0,1,5,444814009,Viral sinusitis (disorder)`,
  ],
  observations: [
    'DATE,PATIENT,ENCOUNTER,CATEGORY,CODE,DESCRIPTION,VALUE,UNITS,TYPE',
    `2015-03-01T10:10:00Z,${P1},${E(1)},laboratory,4548-4,Hemoglobin A1c/Hemoglobin.total in Blood,5.6,%,numeric`,
    `2015-03-01T10:10:00Z,${P1},${E(1)},laboratory,2339-0,Glucose [Mass/volume] in Blood,92,mg/dL,numeric`,
    `2015-03-01T10:05:00Z,${P1},${E(1)},vital-signs,8480-6,Systolic Blood Pressure,142,mm[Hg],numeric`,
    `2015-03-01T10:05:00Z,${P1},${E(1)},survey,72166-2,Tobacco smoking status,Never smoked tobacco (finding),,text`,
  ],
  procedures: [
    'START,STOP,PATIENT,ENCOUNTER,SYSTEM,CODE,DESCRIPTION,BASE_COST,REASONCODE,REASONDESCRIPTION',
    `2019-02-10T09:10:00Z,2019-02-10T09:20:00Z,${P1},${E(2)},SNOMED-CT,127783003,Spirometry (procedure),80,10509002,Acute bronchitis (disorder)`,
  ],
  immunizations: [
    'DATE,PATIENT,ENCOUNTER,CODE,DESCRIPTION,BASE_COST',
    `2015-03-01T10:15:00Z,${P1},${E(1)},140,"Influenza, seasonal, injectable, preservative free",136`,
    `2024-05-05T10:10:00Z,${P2},${E(4)},20,DTaP,136`,
  ],
  allergies: [
    'START,STOP,PATIENT,ENCOUNTER,CODE,SYSTEM,DESCRIPTION,TYPE,CATEGORY,REACTION1,DESCRIPTION1,SEVERITY1,REACTION2,DESCRIPTION2,SEVERITY2',
    `2015-03-01,,${P1},${E(1)},300913006,SNOMED-CT,Shellfish (substance),allergy,food,247472004,Wheal (finding),MODERATE,,,`,
  ],
  careplans: [
    'Id,START,STOP,PATIENT,ENCOUNTER,CODE,DESCRIPTION,REASONCODE,REASONDESCRIPTION',
    `CP1,2015-03-01,,${P1},${E(1)},443402002,Lifestyle education regarding hypertension (procedure),59621000,Essential hypertension (disorder)`,
  ],
  payer_transitions: [
    'PATIENT,MEMBERID,START_DATE,END_DATE,PAYER,SECONDARY_PAYER,PLAN_OWNERSHIP,OWNER_NAME',
    `${P1},M1,2010-01-01T00:00:00Z,2020-01-01T00:00:00Z,PAY1,,Self,Ana Lopez`,
    `${P1},M2,2020-01-01T00:00:00Z,2030-01-01T00:00:00Z,PAY1,,Self,Ana Lopez`,
  ],
  devices: ['START,STOP,PATIENT,ENCOUNTER,CODE,DESCRIPTION,UDI', `2022-11-20T22:00:00Z,,${P1},${E(3)},706180003,Respiratory nebulizer (physical object),(01)1`],
  imaging_studies: [
    'Id,DATE,PATIENT,ENCOUNTER,SERIES_UID,BODYSITE_CODE,BODYSITE_DESCRIPTION,MODALITY_CODE,MODALITY_DESCRIPTION,INSTANCE_UID,SOP_CODE,SOP_DESCRIPTION,PROCEDURE_CODE',
    `I1,2022-11-20T23:00:00Z,${P1},${E(3)},1.2,51185008,Thoracic structure (body structure),DX,Digital Radiography,1.3,1.2.840,Digital X-Ray,399208008`,
  ],
  claims: ['Id,PATIENTID,PROVIDERID', `C1,${P1},PR1`, `C2,${P1},PR1`],
};
const dir = mkdtempSync(join(tmpdir(), 'synthea-fx-'));
for (const [f, ls] of Object.entries(FX)) writeFileSync(join(dir, `${f}.csv`), ls.join('\n') + '\n');

// ---------- reading ----------
ok(splitCsv('a,"b, c",d').length === 3 && splitCsv('a,"b, c",d')[1] === 'b, c', 'a quoted field keeps its comma');
ok(splitCsv('a,"say ""hi""",b')[1] === 'say "hi"', 'doubled quotes unescape');
const refs = await loadRefs(dir);
const people = await loadPeople(dir, 10);
ok(people.length === 2 && people[0].patient.Id === P1 && people[1].patient.Id === P2, `dead people are skipped (${people.map((p) => p.patient.Id.slice(-1))})`);
const a = people[0];
ok(a.files.encounters.length === 3 && a.files.encounters[0].DESCRIPTION === 'General examination of patient, routine (procedure)', 'quoted encounter description read whole');
ok(people[1].files.medications.length === 0 && people[1].files.immunizations.length === 1, 'rows grouped by person');

// ---------- mapping ----------
const m = mapPerson(a, refs);
const R = m.rows;
const one = (t: string, f: (r: Record<string, unknown>) => boolean) => (R[t] ?? []).filter(f);
ok(R.people[0].name === 'Ana Lopez' && R.people[0].relation === 'me' && R.people[0].birth_year === 1960, `person name without digits (${R.people[0].name})`);
const doc = one('care_contacts', (r) => r.kind === 'doctor');
ok(doc.length === 1 && doc[0].name === 'Dr. Gabriel Reilly' && doc[0].practice === 'Harbor Family Clinic', `one doctor, digits removed (${doc.map((d) => d.name)})`);
ok(one('care_contacts', (r) => r.kind === 'clinic').length === 1, 'one clinic');
const htn = one('conditions', (r) => r.label === 'Essential hypertension');
ok(htn.length === 1 && htn[0].category === 'condition' && htn[0].clinical_status === 'active', 'disorder → condition, tag removed');
const bron = one('conditions', (r) => r.label === 'Acute bronchitis');
ok(
  bron.length === 1 && bron[0].since === '2019-02-10' && bron[0].resolved_on === '2022-12-10' && bron[0].clinical_status === 'resolved',
  `two bronchitis episodes → one row, first start, last stop (${JSON.stringify(bron[0])})`,
);
ok(one('conditions', (r) => r.label === 'Chronic pain')[0]?.category === 'symptom', 'finding → symptom');
ok(one('conditions', (r) => r.label === 'Full-time employment')[0]?.category === 'about', 'social finding → a fact (category about)');
ok(!one('conditions', (r) => /Medication review/.test(String(r.label))).length && m.extra['conditions.situation'] === 1, 'situation → no row, counted');
ok(
  R.conditions.every((r) => r.code == null),
  'no SNOMED code on any condition row',
);
const lis = one('medications', (r) => /lisinopril/i.test(String(r.display)));
ok(
  lis.length === 1 && lis[0].rxcui === '314076' && lis[0].started_on === '2015-03-01' && lis[0].stopped_on == null && lis[0].reason === 'Essential hypertension',
  `lisinopril: one open row, RxNorm kept, reason cleaned (${JSON.stringify(lis[0])})`,
);
ok(lis[0].prescriber_id === doc[0].id, "prescriber is the encounter's provider");
const ev = R.contact_events;
ok(ev.length === 3 && ev.filter((x) => x.kind === 'er').length === 1 && ev.every((x) => typeof x.at === 'number'), 'three visits, emergency → er, time in ms');
ok(ev.find((x) => x.kind === 'er')?.reason === 'Acute bronchitis', 'visit reason cleaned');
ok(
  R.lab_reports.length === 1 && R.lab_results.length === 2 && R.lab_reports[0].result_count === 2 && R.lab_results.every((x) => x.report_id === R.lab_reports[0].id),
  'one lab report per encounter with its two results',
);
ok(
  R.lab_results.some((x) => x.loinc === '4548-4' && x.value === 5.6 && x.unit === '%'),
  'lab value, unit and LOINC kept',
);
ok(R.lab_reports[0].ordering_doctor === 'Dr. Gabriel Reilly' && R.lab_reports[0].lab_name === 'Harbor Family Clinic', 'report names its doctor and place');
ok(R.vitals.length === 1 && R.vitals[0].value_text === '142' && m.extra['observations.survey'] === 1, 'vital kept; survey counted, not mapped');
ok(R.procedures.length === 1 && R.procedures[0].reason === 'Acute bronchitis' && R.procedures[0].name === 'Spirometry', 'procedure with its reason');
ok(R.vaccines.length === 1 && R.vaccines[0].name === 'Influenza, seasonal, injectable, preservative free', 'vaccine name with commas');
ok(R.allergies.length === 1 && R.allergies[0].substance === 'Shellfish' && R.allergies[0].category === 'food' && R.allergies[0].severity === 'moderate', 'allergy: substance, category, severity');
ok(R.facts.length === 1 && /Care plan: Lifestyle education regarding hypertension/.test(String(R.facts[0].text)), 'open care plan → a fact');
ok(R.coverages.length === 1 && R.coverages[0].member_id === 'M2' && R.coverages[0].payer === 'Blue Harbor Health', 'the current coverage only');
ok(m.extra.devices === 1 && m.extra.imaging_studies === 1 && m.extra.claims === 2, `devices, imaging, claims counted (${JSON.stringify(m.extra)})`);

// ---------- gold labels ----------
const ref = (t: string, rows: Record<string, unknown>[]) => `${t}:${rows[0]?.id}`;
const want = new Set([
  `for|${ref('medications', lis)}|${ref('conditions', htn)}`,
  `for|${ref(
    'medications',
    one('medications', (r) => /Acetaminophen/.test(String(r.display))),
  )}|${ref('conditions', bron)}`,
  ...ev.filter((x) => x.reason).map((x) => `visit for|contact_events:${x.id}|${ref('conditions', bron)}`),
  `visit for|procedures:${R.procedures[0].id}|${ref('conditions', bron)}`,
]);
const got = new Set(m.gold.links.map((l) => `${l.rel}|${l.a}|${l.b}`));
ok(want.size === 5 && got.size === want.size && [...want].every((x) => got.has(x)), `gold links exactly as expected (want ${[...want].join('; ')} got ${[...got].join('; ')})`);
ok(m.gold.reasons_unmatched === 1, "amoxicillin's reason (no such condition) is counted, not linked");

// ---------- the app's tables and derive, no noise ----------
DROPPED.clear();
const c0 = convertPerson(a, refs, 7, NO_NOISE);
ok(DROPPED.size === 0, `no column dropped on insert (${[...DROPPED]})`);
ok(c0.graph.quarantine.length === 0, `nothing in schema quarantine (${c0.graph.quarantine.map((q) => q.message).join('; ')})`);
ok(c0.labels.length === 5 && c0.labels.every((l) => l.a_node && l.b_node && l.target_kept && !l.hidden), 'every gold link resolves to record nodes');
ok(
  c0.labels.every((l) => l.derived),
  `every visible gold link is derived by the health plug-in (${c0.labels.filter((l) => !l.derived).map((l) => `${l.rel} ${l.a}`)})`,
);
ok(
  c0.graph.nodes.some((n) => n.layer === 'thing' && n.kind === 'medicine' && /lisinopril/i.test(n.name)),
  'lisinopril is a medicine thing',
);
const c0b = convertPerson(people[1], refs, 7, NO_NOISE);
ok(c0b.graph.quarantine.length === 0 && c0b.labels.length === 0, 'the child: no quarantine, no labels');

// ---------- noise ----------
const ALL: NoiseOpts = {
  ...DEFAULT_NOISE,
  partial: false,
  medReason: 1,
  visitReason: 1,
  inNote: 1,
  familyHistory: 1,
  familyAlsoOwn: 1,
  dupDoctor: 1,
  dupMedicine: 1,
  dupClinic: 0,
  ocrMed: 1,
  ocrLab: 1,
  partialDates: 0.5,
};
DROPPED.clear();
const c1 = convertPerson(a, refs, 7, ALL);
ok(DROPPED.size === 0, `noise adds no unknown column (${[...DROPPED]})`);
ok(c1.graph.quarantine.length === 0, `noise: nothing in schema quarantine (${c1.graph.quarantine.map((q) => q.message).join('; ')})`);
ok(c1.labels.length === 5 && c1.labels.filter((l) => l.rel === 'for').every((l) => l.hidden && l.in_note), 'blanked medicine reasons keep their labels, written into notes');
ok(
  c1.labels.filter((l) => l.rel === 'visit for' && l.a.startsWith('contact_events')).every((l) => l.hidden),
  'blanked visit reasons keep their labels',
);
const linked = new Set(c1.labels.filter((l) => l.rel === 'for').map((l) => l.a));
ok(
  c1.rows.medications.filter((x) => linked.has(`medications:${x.id}`)).every((x) => x.reason == null),
  'no linked medicine row keeps its reason',
);
const notes = c1.rows.documents ?? [];
ok(notes.length === 2 && notes.some((d) => /essential hypertension/i.test(String(d.extracted_text)) && /lisinopril/i.test(String(d.extracted_text))), 'a note names lisinopril and its reason');
ok(
  c1.labels.filter((l) => l.rel === 'for').every((l) => !l.derived),
  'hidden "for" links are not derived from the rows alone (the model\'s task)',
);
const fhx = c1.rows.conditions.find((x) => x.category === 'family_history');
ok(fhx && fhx.label === 'Essential hypertension' && fhx.relative, `family history of the person's own condition (${JSON.stringify(fhx)})`);
const fhxNode = c1.graph.nodes.find((n) => n.key === `conditions:${fhx?.id}`);
const fhxThing = c1.graph.edges.find((e) => e.a === fhxNode?.id && e.rel === 'is')?.b;
ok(
  fhxThing && !c1.graph.edges.some((e) => e.rel.endsWith('for') && e.b === fhxThing) && !c1.graph.edges.some((e) => e.rel === 'same as' && (e.a === fhxThing || e.b === fhxThing)),
  'family history: never "for", never "same as"',
);
ok(
  c1.pairs.some((p) => p.kind === 'never_same' && p.a_node && p.b_node),
  'a never-same pair with node ids',
);
ok(c1.pairs.filter((p) => p.kind === 'same').length === 2 && c1.pairs.every((p) => p.a_node && p.b_node), 'doctor and brand duplicates: same-thing pairs with node ids');
ok(
  c1.noise.events.some((e) => e.kind === 'duplicate.medicine' && /\/ (Zestril 10 MG|Tylenol 325 MG|Amoxil 250 MG)$/.test(e.detail ?? '')),
  `brand duplicate with its strength (${c1.noise.events.find((e) => e.kind === 'duplicate.medicine')?.detail})`,
);
ok(
  c1.rows.care_contacts.some((x) => x.name === 'Dr. G. Reilly' || x.name === 'Gabriel Reilly MD'),
  'doctor name variant',
);
ok(c1.noise.counts['ocr.medicine'] >= 1 && c1.rows.medications.some((x) => x.source === 'photo' && x.display === x.raw_text), 'OCR confusions on photo-read medicines');
const cut = Object.values(c1.rows)
  .flat()
  .filter((x) => Object.entries(x).some(([k, v]) => /_on$|^since$/.test(k) && typeof v === 'string' && /^\d{4}(-\d{2})?$/.test(v)));
ok((c1.noise.counts.partial_date ?? 0) > 0 && cut.length > 0, `partial dates made (${c1.noise.counts.partial_date}, ${cut.length} rows)`);
const c2 = convertPerson(a, refs, 7, ALL);
ok(JSON.stringify(c2.rows) === JSON.stringify(c1.rows) && JSON.stringify(c2.labels) === JSON.stringify(c1.labels), 'same seed → same rows and labels');
const c3 = convertPerson(a, refs, 8, ALL);
ok(JSON.stringify(c3.noise.events) !== JSON.stringify(c1.noise.events) || JSON.stringify(c3.rows) !== JSON.stringify(c1.rows), 'another seed → other noise');
const o = ocrNoise('METFORMIN Simvastatin', rng(3));
ok(o !== 'METFORMIN Simvastatin' && o.length >= 18, `OCR noise changes at least one character (${o})`);
const cp = convertPerson(a, refs, 7, { ...DEFAULT_NOISE });
ok(
  cp.labels.every((l) => !l.a_node || l.a_node.length > 0),
  'default noise (partial records) runs',
);

// Known health plug-in finding (reported, not a failure of this converter): a clinic written with and without a
// suite number makes a record-origin "same as" between the two clinic things, which the schema quarantines.
const cq = convertPerson(a, refs, 7, { ...ALL, dupClinic: 1 });
const sameQ = cq.graph.quarantine.filter((q) => q.message.includes('"same as"')).length;

const ms = performance.now() - t0;
console.log(`synthea-map-selftest: ${pass} passed, ${fails.length} failed (${ms.toFixed(0)} ms)`);
if (sameQ) console.log(`  note (health plug-in, not this converter): clinic+suite duplicate → ${sameQ} "same as" edge(s) in quarantine`);
for (const f of fails) console.log(`  FAIL ${f}`);
process.exit(fails.length ? 1 : 0);
