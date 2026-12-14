/**
 * Checks for the on-phone lab report readers other than Labcorp's patient report:
 * Quest (Jason Health, Ulta, Walk-In Lab…), Labcorp's table, Sonora Quest, Mayo Clinic Laboratories
 * and Epic MyChart (src/lib/lab-parse*.ts). Run: bun scripts/lab-readers-selftest.ts
 *
 * Every report below is MADE UP in the layout of a public sample report: made-up people, IDs and
 * values. scripts/fixtures/ocr-quest-scan.json is Apple Vision (the same banded reading as
 * modules/lab-ocr/ios) on a picture of the made-up Quest report sold through Jason Health.
 * Never put a real report here.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
(require('bun:test') as { mock: { module: (id: string, f: () => unknown) => void } }).mock.module('@/lib/store', () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
const { parseLabReport, parseLabReports } = require('@/lib/lab-parse') as typeof import('@/lib/lab-parse');
const { parseTail, splitNameValue, sellerOf, specimenOf, isUnit } = require('@/lib/lab-parse-common') as typeof import('@/lib/lab-parse-common');
const { cleanRow, possiblyMissed } = require('@/lib/lab-import') as typeof import('@/lib/lab-import');
const { ocrText } = require('@/lib/ocr-layout') as typeof import('@/lib/ocr-layout');
const questScan = require('./fixtures/ocr-quest-scan.json') as import('@/lib/ocr-layout').OcrBox[][];

let passed = 0;
let failed = 0;
function check(name: string, ok: unknown, detail?: unknown) {
  if (ok) passed++;
  else {
    failed++;
    console.error(`✗ ${name}`, detail === undefined ? '' : `\n  ${JSON.stringify(detail)}`);
  }
}
type Row = import('@/lib/lab-import').ReviewRow;
const find = (rows: Row[], name: string) => rows.find((r) => r.name.toLowerCase() === name.toLowerCase());
const is = (r: Row | undefined, value: string, range: string, unit: string, flag = '') =>
  !!r && r.value === value && r.range === range && r.unit === unit && r.flag === flag;

/* ------------------------------ pieces ------------------------------ */
check('unit: mg/dL', isUnit('mg/dL'));
check('unit: x10(9)/L', isUnit('× 10(9)/L'));
check('not a unit: SEROLOGY', !isUnit('SEROLOGY'));
check('tail: Quest flag, range, unit, lab', JSON.stringify(parseTail('H 4.20-5.80 Million/uL AT')) === JSON.stringify({ flag: 'H', range: '4.20-5.80', unit: 'Million/uL', lab: 'AT' }));
check('tail: words in a range', parseTail('< OR = 4.0 ng/mL')?.range === '< OR = 4.0');
check('tail: Sonora consistency', parseTail('H <250 ng/mL INCONSISTENT SL')?.consistency === 'inconsistent');
check('tail: MyChart unit first, flag last', JSON.stringify(parseTail('mmol/L 3.5 - 5.1 mmol/L High')) === JSON.stringify({ flag: 'High', range: '3.5 - 5.1', unit: 'mmol/L', lab: '' }));
check('tail: Mayo reference value', parseTail('g/dL Reference Value 11.6–15.0')?.range === '11.6–15.0');
const sars = splitNameValue('SARS CoV 2 AB IGG NEGATIVE');
check('a number inside a name is not the result', sars?.name === 'SARS CoV 2 AB IGG' && sars.value === 'NEGATIVE', sars);
check('word result and word range', splitNameValue('WBC Esterase Negative Negative')?.tail.range === 'Negative');
check('seller: Jason Health', sellerOf('Client Information JASON HEALTH Client #') === 'Jason Health');
check('seller: Ulta Lab Tests', sellerOf('ordered through Ulta Lab Tests') === 'Ulta Lab Tests');
check('specimen: Ser/Plas', specimenOf('Sodium, Ser/Plas') === 'serum/plasma');
check('specimen: urine panel', specimenOf('Protein', 'URINALYSIS, COMPLETE') === 'urine');

/* ------------------------------ Quest (text PDF) ------------------------------ */
const QUEST = `Report Status: Final
TESTER, JORDAN
Patient Information
Specimen Information
Client Information
DOB: 02/03/1975 AGE: 51
Gender: F
Fasting: Y
Patient ID: ZZ1234567
Specimen: TQ123456X
Requisition: 7654321
Lab Ref #: TQ123456X
Collected: 03/14/2026 / 08:05 EDT
Received: 03/14/2026 / 21:40 EDT
Reported: 03/16/2026 / 06:12 EDT
Client #: 99887766
JASON HEALTH
Quest, Quest Diagnostics, the associated logo and all associated Quest Diagnostics marks are the trademarks of Quest Diagnostics.
Test Name In Range Out Of Range Reference Range Lab
LIPID PANEL, STANDARD
CHOLESTEROL, TOTAL 212 H <200 mg/dL EZ
HDL CHOLESTEROL 58 > OR = 50 mg/dL EZ
TRIGLYCERIDES 96 <150 mg/dL EZ
LDL-CHOLESTEROL 133 H mg/dL (calc) EZ
Reference range: <100
Desirable range <100 mg/dL for primary prevention.
HEMOGLOBIN A1c
5.9 H <5.7 % EZ
TSH 1.84 0.40-4.50 mIU/L EZ
SARS CoV 2 SEROLOGY EZ
(COVID 19) AB (IGG), IA
SARS CoV 2 AB IGG NEGATIVE
REFERENCE RANGE: NEGATIVE
PERFORMING SITE:
EZ QUEST DIAGNOSTICS SAMPLE SITE, 100 MADE UP ROAD, NOWHERE, ZZ 00000-0000 Laboratory Director: A SAMPLE,MD, CLIA: 00D0000000
PAGE 1 OF 1`;
const q = parseLabReport(QUEST)!;
check('Quest: read exactly', q?.confidence === 1 && q.rows.length === 7, q?.rows.map((r) => r.name));
check('Quest: format, lab, seller', q.meta.details?.format === 'quest' && q.meta.lab === 'Quest Diagnostics' && q.meta.details?.seller === 'Jason Health', q.meta.details);
check('Quest: dates and IDs', q.meta.collected === '2026-03-14' && q.meta.details?.reportedAt === '2026-03-16 06:12 EDT' && q.meta.details?.specimenId === 'TQ123456X' && q.meta.details?.orderNumber === 'TQ123456X' && q.meta.details?.fasting === 'Yes', q.meta.details);
check('Quest: out-of-range value with H', is(find(q.rows, 'CHOLESTEROL, TOTAL'), '212', '<200', 'mg/dL', 'H'));
check('Quest: words in the range', is(find(q.rows, 'HDL CHOLESTEROL'), '58', '> OR = 50', 'mg/dL'));
check('Quest: panel', find(q.rows, 'TRIGLYCERIDES')?.panel === 'LIPID PANEL, STANDARD');
check('Quest: range from the note under it', find(q.rows, 'LDL-CHOLESTEROL')?.range === '<100' && /Desirable/.test(find(q.rows, 'LDL-CHOLESTEROL')?.note ?? ''));
check('Quest: name on its own line', is(find(q.rows, 'HEMOGLOBIN A1c'), '5.9', '<5.7', '%', 'H'));
check('Quest: a note closes the panel', find(q.rows, 'TSH')?.panel === '');
const sarsRow = find(q.rows, 'SARS CoV 2 AB IGG');
check('Quest: word result, its range, its panel', sarsRow?.value === 'NEGATIVE' && sarsRow.range === 'NEGATIVE' && sarsRow.panel === 'SARS CoV 2 SEROLOGY (COVID 19) AB (IGG), IA', sarsRow);
check('Quest: performing site', q.meta.details?.performingLabs?.[0]?.code === 'EZ');
check('Quest: the "< OR =" range is understood', cleanRow(find(q.rows, 'HDL CHOLESTEROL')!).ref_low === 50);

/* ------------------------------ Quest (scanned, read on the phone) ------------------------------ */
const qs = parseLabReport(ocrText(questScan))!;
check('Quest scan: every result', qs?.rows.length === 11, qs?.rows.map((r) => `${r.name}=${r.value}`));
check('Quest scan: seller from the client box', qs.meta.details?.seller === 'Jason Health');
check('Quest scan: values', is(find(qs.rows, 'HDL CHOLESTEROL'), '58', '> OR = 50', 'mg/dL') && is(find(qs.rows, 'FERRITIN'), '61', '16-232', 'ng/mL') && is(find(qs.rows, 'TSH'), '1.84', '0.40-4.50', 'mIU/L'), qs.rows);
check('Quest scan: indented tests stay in their panel, the next test does not', find(qs.rows, 'TRIGLYCERIDES')?.panel === 'LIPID PANEL, STANDARD' && find(qs.rows, 'TSH')?.panel === '' && find(qs.rows, 'FERRITIN')?.panel === '');
check('Quest scan: urine tests marked urine', find(qs.rows, 'PROTEIN')?.specimen === 'urine' && find(qs.rows, 'PROTEIN')?.flag === 'A');

/* ------------------------------ Labcorp table ------------------------------ */
const LCT = `General Comments and Additional Information
Fasting: No Total Vol: Source:
Result Name
Flag
Result
Range/Units
Status
Lab
003772 Urinalysis, Complete
Specific Gravity 1.021 1.005-1.030 Final 01
pH 6.0 5.0-7.5 Final 01
Appearance Abnormal Cloudy Clear Final 01
Protein Trace Negative/Trace Final 01
Urobilinogen,Semi-Qn 0.2 0.2-1.0 / mg/dL Final 01
Microscopic Examination See below: Final 01
333328 Microscopic Examination
WBC 0-5 0 - 5 / /hpf Final 01
RBC Abnormal 3-10 0 - 2 / /hpf Final 01
008847 Urine Culture, Routine
Urine Culture, Routine Final report Final 01
997870 Result
Result 1 Final 01
No growth after 18-24 hours.
Labcorp
Patient Name:
Specimen ID: 999-000-1111-0
Collection Date/Time: 02/02/2026 0915
Result Status: Final
Page 1 of 1`;
const lt = parseLabReport(LCT)!;
check('Labcorp table: read exactly', lt?.confidence === 1 && lt.meta.details?.format === 'labcorp_table' && lt.rows.length === 8, lt?.rows.map((r) => r.name));
check('Labcorp table: unit after " / "', is(find(lt.rows, 'Urobilinogen,Semi-Qn'), '0.2', '0.2-1.0', 'mg/dL'));
check('Labcorp table: flag word before the value', is(find(lt.rows, 'RBC'), '3-10', '0 - 2', '/hpf', 'A') && find(lt.rows, 'RBC')?.panel === 'Microscopic Examination');
check('Labcorp table: word result flagged', find(lt.rows, 'Appearance')?.value === 'Cloudy' && find(lt.rows, 'Appearance')?.flagText === 'Abnormal');
check('Labcorp table: culture result is the note', find(lt.rows, 'Result')?.value === 'No growth after 18-24 hours.' && find(lt.rows, 'Result')?.panel === 'Urine Culture, Routine');
check('Labcorp table: date and specimen', lt.meta.collected === '2026-02-02' && lt.meta.details?.specimenId === '999-000-1111-0');

/* ------------------------------ Sonora Quest (drug monitoring) ------------------------------ */
const SON = `Report Status FINAL
Sonora Quest Laboratories
Pat Sample, MD
Order #: 0000001 / ZZ00000001
Account: 12345 Collected: 01/05/2026 09:00 AM DOB: 01/01/1960 Age: 66Y
ID/MR#: Received: 01/06/2026 09:41 AM Sex: M
Reported: 01/06/2026 10:49 AM Patient Phone:
TEST RESULTS REF RANGE/CUTOFF UNITS PL
TOXICOLOGY DRUG MONITORING
PDM Profile 4, with Conf and medMATCH, Ur
Prescribed Drug 1 Sampledrug(TM)
Opiates Screen POSITIVE <100 ng/mL SL
Morphine 400 H <100 ng/mL CONSISTENT SL
Oxycodone 350 H <100
ng/mL INCONSISTENT SL
Opiates Comments SEE COMMENT* SL
Benzodiazepines NEGATIVE <100 ng/mL SL
Creatinine 80.0 > or = 20.0 mg/dL SL
*Prescribed Drugs,
L=Low, H=High, C=Critical Abnormal, CL=Critical Low, CH=Critical High, *=Comment
Page 1 of 2`;
const so = parseLabReport(SON)!;
check('Sonora: read exactly', so?.confidence === 1 && so.meta.details?.format === 'sonora' && so.rows.length === 5, so?.rows.map((r) => r.name));
check('Sonora: every drug result is sensitive', so.rows.every((r) => r.sensitive));
check('Sonora: consistent / inconsistent', find(so.rows, 'Morphine')?.consistency === 'consistent' && find(so.rows, 'Oxycodone')?.consistency === 'inconsistent');
check('Sonora: a row broken over two lines', is(find(so.rows, 'Oxycodone'), '350', '<100', 'ng/mL', 'H'));
check('Sonora: "> or =" range', find(so.rows, 'Creatinine')?.range === '> or = 20.0');
check('Sonora: header', so.meta.collected === '2026-01-05' && so.meta.doctor === 'Pat Sample, MD' && so.meta.details?.orderNumber === '0000001' && /Sampledrug/.test(so.meta.details?.comments ?? ''), so.meta);
check('Sonora: urine from the panel', find(so.rows, 'Morphine')?.specimen === 'urine');
check('Sonora: saved as sensitive', cleanRow(find(so.rows, 'Morphine')!).reader_sensitive === 1 && cleanRow(find(so.rows, 'Morphine')!).consistency === 'consistent');

/* ------------------------------ Mayo Clinic Laboratories ------------------------------ */
const MAYO = `Laboratory Service Report
Patient ID ZZ00000001 Patient Name SAMPLE, PAT Birth Date 1970-01-01 Gender F Age 56
Order Number ZZ00000001 Client Order Number ZZ00000001 Ordering Physician DOCTOR, SAMPLE Report Notes
Collected 07 Feb 2026 15:00
CBC with Differential, B
Hemoglobin MCR
15.6 g/dL Reference Value 11.6–15.0
High
Leukocytes MCR
6.1 × 10(9)/L Reference Value 3.4–9.6
Platelet Count MCR
120 × 10(9)/L Reference Value 157–371
Low
Neutrophils MCR
SeeComment x10(9)/L Reference Value 1.56–6.45
Auto-diff results not valid. See manual differential.
Received: 08 Feb 2026 04:56 Reported: 08 Feb 2026 05:02
Performing Site Legend
MCR Mayo Clinic Laboratories - Rochester Main Campus 200 First Street SW, Rochester, MN 55905 Sample Director M.D. 00D0000000`;
const mo = parseLabReport(MAYO)!;
check('Mayo: read exactly', mo?.confidence === 1 && mo.meta.details?.format === 'mayo' && mo.rows.length === 4, mo?.rows.map((r) => r.name));
check('Mayo: value with unit, reference value, flag word below', is(find(mo.rows, 'Hemoglobin'), '15.6', '11.6–15.0', 'g/dL', 'H'));
check('Mayo: x10(9)/L unit', find(mo.rows, 'Leukocytes')?.unit === '× 10(9)/L' && find(mo.rows, 'Platelet Count')?.flag === 'L');
check('Mayo: blood from ", B"', find(mo.rows, 'Hemoglobin')?.specimen === 'blood' && find(mo.rows, 'Hemoglobin')?.panel === 'CBC with Differential, B');
check('Mayo: dates and doctor', mo.meta.collected === '2026-02-07' && mo.meta.details?.reportedAt === '2026-02-08 05:02' && mo.meta.doctor === 'DOCTOR, SAMPLE', mo.meta);
check('Mayo: the en-dash range is understood', cleanRow(find(mo.rows, 'Hemoglobin')!).ref_high === 15);

/* ------------------------------ Epic MyChart ------------------------------ */
const MYC = `MyChart
BASIC METABOLIC PANEL
Component Your Value Standard Range Flag
Sodium, Ser/Plas 139 mmol/L 135 - 145 mmol/L
Potassium, Ser/Plas 5.4 mmol/L 3.5 - 5.1 mmol/L High
Glucose 92 mg/dL 70 - 99 mg/dL
Creatinine 0.84 mg/dL 0.60 - 1.10 mg/dL
Collected on Mar 3, 2026 8:15 AM
Resulted on Mar 3, 2026 2:40 PM
Lab: Sample Health Laboratory
Hemoglobin A1c
Normal range: 4.0 - 5.6 %
Value
6.1 % (H)`;
const my = parseLabReport(MYC)!;
check('MyChart: read exactly', my?.confidence === 1 && my.meta.details?.format === 'mychart' && my.rows.length === 5, my?.rows.map((r) => r.name));
check('MyChart: table row', is(find(my.rows, 'Sodium, Ser/Plas'), '139', '135 - 145', 'mmol/L') && find(my.rows, 'Sodium, Ser/Plas')?.specimen === 'serum/plasma');
check('MyChart: flag at the end', find(my.rows, 'Potassium, Ser/Plas')?.flag === 'H');
check('MyChart: panel from above the table', find(my.rows, 'Glucose')?.panel === 'BASIC METABOLIC PANEL');
check('MyChart: block form', is(find(my.rows, 'Hemoglobin A1c'), '6.1', '4.0 - 5.6', '%', 'H'), find(my.rows, 'Hemoglobin A1c'));
check('MyChart: dates and lab', my.meta.collected === '2026-03-03' && my.meta.details?.reportedAt === '2026-03-03 14:40' && my.meta.lab === 'Sample Health Laboratory', my.meta);

/* ------------------------------ two Labcorp reports in one file ------------------------------ */
// Made up: a normal urinalysis, then an abnormal one from a second sample, in one PDF.
const LC_HEAD = (spec: string, day: string) => `Sample Patient, 000001 DOB: 02/02/1990 Patient Report • labcorp
Patient ID: Age: 36 Account Number: 00000001
Specimen ID: ${spec} Sex: Female Ordering Physician:
Date Collected: 04/${day}/2026 Date Received: 04/${day}/2026 Date Reported: 04/${day}/2026 Fasting: Not Given
Ordered Items: Urinalysis, Complete
Date Collected: 04/${day}/2026
Urinalysis, Complete
Test Current Result and Flag Previous Result and Date Units Reference Interval`;
const LC2 = `${LC_HEAD('000-000-0001-0', '01')}
Specific Gravity
01
1.015 1.005-1.030
WBC Esterase
01
Negative Negative
Protein
01
Negative Negative/Trace
Glucose
01
Negative Negative
Bacteria 01 None seen None seen/Few
Performing Labs
01: ZZ - Labcorp Sample Site, 1 Made Up Road, Nowhere, ZZ 00000-0000 Dir: A Sample, MD
©2026 Laboratory Corporation of America® Holdings
${LC_HEAD('000-000-0002-0', '09')}
• Appearance 01 Cloudy Abnormal Clear
• WBC Esterase
01
2+ Abnormal Negative
• Protein
01
1+ Abnormal Negative/Trace
• RBC 01
3-10 Abnormal /hpf 0-2
• Casts 01 Present Abnormal /lpf None seen
Crystal Type 01 Calcium Oxalate N/A
Performing Labs
01: ZZ - Labcorp Sample Site, 1 Made Up Road, Nowhere, ZZ 00000-0000 Dir: A Sample, MD`;
const two = parseLabReports(LC2);
check('two reports: both read, each with its own date and sample', two.length === 2 && two[0].report.meta.collected === '2026-04-01' && two[1].report.meta.collected === '2026-04-09' && two[1].report.meta.details?.specimenId === '000-000-0002-0', two.map((x) => [x.report.meta.collected, x.report.rows.length]));
const ab = two[1]?.report.rows ?? [];
check('second report: urine counts "2+" and "3-10"', is(find(ab, 'WBC Esterase'), '2+', 'Negative', '', 'A') && is(find(ab, 'RBC'), '3-10', '0-2', '/hpf', 'A'), ab);
check('second report: name, code and word value on one line', is(find(ab, 'Appearance'), 'Cloudy', 'Clear', '', 'A') && is(find(ab, 'Casts'), 'Present', 'None seen', '/lpf', 'A'), ab);
check('second report: word value with no flag', find(ab, 'Crystal Type')?.value === 'Calcium Oxalate');
check('second report: bullets are not part of the name', ab.every((r) => !r.name.startsWith('•')));
check('one report: a list of one', parseLabReports(MYC).length === 1);
check('check-these-lines: no read values, addresses or header labels', possiblyMissed(LC2, [...two[0].report.rows, ...ab]).length <= 2, possiblyMissed(LC2, [...two[0].report.rows, ...ab]));

/* ------------------------------ not a known layout ------------------------------ */
check('unknown layout: left to the AI', parseLabReport('Dear patient, your results are ready. Glucose was fine.') === null);

console.log(failed ? `✗ Lab readers self-test: ${passed} passed, ${failed} failed` : `✓ Lab readers self-test: ${passed} passed, 0 failed`);
if (failed) process.exit(1);
