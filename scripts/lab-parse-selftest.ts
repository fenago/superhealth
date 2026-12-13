/**
 * Fixture tests for the Labcorp report reader (src/lib/lab-parse-labcorp.ts) and the lab-import
 * helpers. Pure functions only. Run: bun scripts/lab-parse-selftest.ts
 *
 * The fixture is SYNTHETIC: it copies the layout of a Labcorp "Patient Report" as pdfText reads it,
 * with a made-up patient, made-up IDs and made-up values. Never paste a real report here.
 *
 * Optional: bun scripts/lab-parse-selftest.ts /path/to/report.pdf
 * reads a real PDF on this computer and prints COUNTS ONLY (no names, IDs or values).
 */
import type { ReviewRow } from '@/lib/lab-import';
/* eslint-disable @typescript-eslint/no-require-imports */
// ranges.ts imports the app's storage (React Native); these checks never touch it, so it is stubbed.
const mem = new Map<string, string>();
(require('bun:test') as { mock: { module: (id: string, f: () => unknown) => void } }).mock.module('@/lib/store', () => ({
  default: { getItem: async (k: string) => mem.get(k) ?? null, setItem: async (k: string, v: string) => void mem.set(k, v), removeItem: async (k: string) => void mem.delete(k) },
}));
const { bloodTypeOf, cleanRow, mergeParsed, previousRow } = require('@/lib/lab-import') as typeof import('@/lib/lab-import');
const { isLabcorp, parseLabcorp, parseValueLine } = require('@/lib/lab-parse-labcorp') as typeof import('@/lib/lab-parse-labcorp');
const { LAB_TESTS, matchTest, qualStatus, catalogRange, sameUnit, testById } = require('@/data/lab-catalog') as typeof import('@/data/lab-catalog');

let failed = 0;
let passed = 0;
function check(name: string, ok: unknown, detail?: unknown) {
  if (ok) passed++;
  else {
    failed++;
    console.error(`✗ ${name}`, detail === undefined ? '' : `\n  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
  }
}

const HEAD = `TESTER, PAT DOB: 01/02/1970 Patient Report
Patient ID: 000111222 Age: 55 Account Number: 99990000
Specimen ID: 000-000-0000-0 Sex: Male Ordering Physician: J SAMPLE`;
const FOOT = (n: number) => `Date Issued and Reported: 03/05/24 1530 ET Final Report Page ${n} of 3
©2024 Laboratory Corporation of America® Holdings
All Rights Reserved - Enterprise Report Version 1.00
This document contains private and confidential health information protected by state and federal law.
If you have received this document in error, please call 800-000-0000`;

export const FIXTURE = `${HEAD}
Date Collected: 03/04/2024 Date Received: 03/04/2024 Date Reported: 03/05/2024 Fasting: Not Given
Ordered Items: CBC With Differential/Platelet; Comp. Metabolic Panel (14); Lipid Panel; Albumin/Creatinine Ratio,Urine;
Hemoglobin A1c; TSH; Prostate-Specific Ag; Vitamin D, 25-Hydroxy; Thyroxine (T4)
Date Collected: 03/04/2024
CBC With Differential/Platelet
Test Current Result and Flag Previous Result and Date Units Reference Interval
WBC
01
6.2 5.9 10/16/2020 x10E3/uL 3.4-10.8
Hemoglobin
01
14.8 15.1 10/16/2020 g/dL 13.0-17.7
Platelets
01
250 240 10/16/2020 x10E3/uL 150-450
Neutrophils
01
55 60 10/16/2020 % Not Estab.
Comp. Metabolic Panel (14)
Test Current Result and Flag Previous Result and Date Units Reference Interval
Glucose
01
112 High 101* 10/16/2020 mg/dL 70-99
eGFR 98 mL/min/1.73 >59
BUN/Creatinine Ratio 16 15 10/16/2020 9-20
Sodium
01
140 139 10/16/2020 mmol/L 134-144
Albumin
01
5.1 High 4.8* 10/16/2020 g/dL 3.8-4.9
Globulin, Total 2.4 2.6 10/16/2020 g/dL 1.5-4.5
${FOOT(1)}
${HEAD}
Date Collected: 03/04/2024
Comp. Metabolic Panel (14) (Cont.)
ALT (SGPT)
01
48 High 40 10/16/2020 IU/L 0-44
* Previous Reference Intervals: (Glucose: 65-99 mg/dL), (Albumin: 3.5-5.5 g/dL)
Lipid Panel
Test Current Result and Flag Previous Result and Date Units Reference Interval
Cholesterol, Total
01
210 High 195 10/16/2020 mg/dL 100-199
HDL Cholesterol
01
45 50 10/16/2020 mg/dL >39
VLDL Cholesterol Cal 20 18 10/16/2020 mg/dL 5-40
LDL Chol Calc (NIH) 145 High 127 10/16/2020 mg/dL 0-99
Albumin/Creatinine Ratio,Urine
Test Current Result and Flag Previous Result and Date Units Reference Interval
Creatinine, Urine
01
120.5 mg/dL Not Estab.
Alb/Creat Ratio 6 mg/g creat 0-29
Normal: 0 - 29
Moderately increased: 30 - 300
Severely increased: >300
Hemoglobin A1c
Test Current Result and Flag Previous Result and Date Units Reference Interval
Hemoglobin A1c
01
6.0 High 5.8 10/16/2020 % 4.8-5.6
Please Note:
01
Prediabetes: 5.7 - 6.4
Diabetes: >6.4
TSH
Test Current Result and Flag Previous Result and Date Units Reference Interval
TSH
01
2.100 1.900 10/16/2020 uIU/mL 0.450-4.500
Prostate-Specific Ag
Test Current Result and Flag Previous Result and Date Units Reference Interval
Prostate Specific Ag
01
1.2 0.9 10/16/2020 ng/mL 0.0-4.0
Roche ECLIA methodology.
Values obtained with different assay methods or kits cannot be used
${FOOT(2)}
${HEAD}
Date Collected: 03/04/2024
Prostate-Specific Ag (Cont.)
interchangeably.
Vitamin D, 25-Hydroxy
Test Current Result and Flag Previous Result and Date Units Reference Interval
Vitamin D, 25-Hydroxy
01
24.0 Low 31.0 10/16/2020 ng/mL 30.0-100.0
Vitamin D deficiency has been defined as a level below 20 ng/mL (1,2).
2. Sample A, Sample B. J Clin Endo. 2011 Jul; 96(7):1911-30.
Thyroxine (T4)
Test Current Result and Flag Previous Result and Date Units Reference Interval
Thyroxine (T4)
01
7.5 7.9 10/16/2020 ug/dL 4.5-12.0
Disclaimer
The Previous Result is listed for the most recent test performed by Labcorp in the past 3 years.
Icon Legend
Out of Reference Range Critical or Alert
Performing Labs
01: XX - Labcorp Sampletown, 1 Test Way, Sampletown, FL 00000-0000 Dir: Jane Doe, MD
For inquiries, the physician may contact Branch: 800-000-0001 Lab: 800-000-0002
Patient Details
TESTER, PAT
1 Fake Street Apt 2,
FL, 00000
Phone: 555-000-0000
Date of Birth: 01/02/1970
Age: 55
Sex: Male
Patient ID: 000111222
Alternate Patient ID: 000111222
Physician Details
J SAMPLE
SAMPLE CARE MD PA
2 Clinic Rd, (Suite 3),
Sampletown, FL, 00000
Phone: 555-000-0009
Account Number: 99990000
Physician ID:
NPI: 1234567893
Specimen Details
Specimen ID: 000-000-0000-0
Control ID: L0000000001
Alternate Control Number: L0000000002
Date Collected: 03/04/2024 0915 Local
Date Received: 03/04/2024 1802 ET
Date Entered: 03/04/2024 1810 ET
Date Reported: 03/05/2024 1530 ET
${FOOT(3)}`;

// ---------------------------------------------------------------- value lines
{
  const v = parseValueLine('112 High 101* 10/16/2020 mg/dL 70-99');
  check('value line: value, flag, starred previous, date, unit, range', v?.value === '112' && v.flagText === 'High' && v.prev === '101' && v.prevStar && v.prevDate === '10/16/2020' && v.unit === 'mg/dL' && v.range === '70-99', v);
  check('value line: Not Estab. range, no previous', parseValueLine('120.5 mg/dL Not Estab.')?.range === 'Not Estab.');
  check('value line: rejects a citation', parseValueLine('2011 Jul; 96(7):1911-30.', true) === null);
  check('value line: qualitative', parseValueLine('Negative Negative 10/16/2020 Negative')?.value === 'Negative');
}

// ---------------------------------------------------------------- the whole synthetic report
const p = parseLabcorp(FIXTURE)!;
{
  check('detects Labcorp', isLabcorp(FIXTURE) && !!p);
  const names = p.rows.map((r) => r.name);
  const expect = [
    'WBC', 'Hemoglobin', 'Platelets', 'Neutrophils', 'Glucose', 'eGFR', 'BUN/Creatinine Ratio', 'Sodium', 'Albumin', 'Globulin, Total', 'ALT (SGPT)',
    'Cholesterol, Total', 'HDL Cholesterol', 'VLDL Cholesterol Cal', 'LDL Chol Calc (NIH)', 'Creatinine, Urine', 'Alb/Creat Ratio', 'Hemoglobin A1c', 'TSH',
    'Prostate Specific Ag', 'Vitamin D, 25-Hydroxy', 'Thyroxine (T4)',
  ];
  check(`every row found (${expect.length})`, JSON.stringify(names) === JSON.stringify(expect), names);
  check('confidence 1', p.confidence === 1, p.confidence);
  const by = (n: string) => p.rows.find((r) => r.name === n)!;
  check('panel kept across a page break (Cont.)', by('ALT (SGPT)').panel === 'Comp. Metabolic Panel (14)', by('ALT (SGPT)').panel);
  check('lab code on measured rows', by('WBC').labCode === '01' && !by('WBC').calculated);
  check('calculated rows have no code', by('eGFR').calculated && by('LDL Chol Calc (NIH)').calculated && by('Alb/Creat Ratio').calculated);
  check('eGFR unit and range', by('eGFR').unit === 'mL/min/1.73' && by('eGFR').range === '>59' && !by('eGFR').prev);
  check('ratio with no unit', by('BUN/Creatinine Ratio').unit === '' && by('BUN/Creatinine Ratio').range === '9-20' && by('BUN/Creatinine Ratio').prev === '15');
  check('two-word unit', by('Alb/Creat Ratio').unit === 'mg/g creat' && by('Alb/Creat Ratio').value === '6');
  check('flag word and letter', by('Glucose').flag === 'H' && by('Glucose').flagText === 'High' && by('Vitamin D, 25-Hydroxy').flag === 'L');
  check('previous with date', by('Glucose').prev === '101' && by('Glucose').prevDate === '2020-10-16');
  check('starred previous gets the footnoted interval', by('Glucose').prevStar && by('Glucose').prevRange === '65-99 mg/dL' && by('Albumin').prevRange === '3.5-5.5 g/dL');
  check('unstarred previous has no previous interval', !by('Sodium').prevStar && !by('Sodium').prevRange);
  check('ACR note', /Moderately increased: 30 - 300/.test(by('Alb/Creat Ratio').note ?? ''), by('Alb/Creat Ratio').note);
  check('A1c note without the lab code line', /Prediabetes/.test(by('Hemoglobin A1c').note ?? '') && !/\n01\n/.test(by('Hemoglobin A1c').note ?? ''), by('Hemoglobin A1c').note);
  check('PSA note continues after the page break', /Roche/.test(by('Prostate Specific Ag').note ?? '') && /interchangeably/.test(by('Prostate Specific Ag').note ?? ''), by('Prostate Specific Ag').note);
  check('vitamin D note keeps the citation as text', /1911-30/.test(by('Vitamin D, 25-Hydroxy').note ?? ''));
  check('disclaimer is not a note', !/Previous Result is listed/.test(by('Thyroxine (T4)').note ?? ''), by('Thyroxine (T4)').note);
  check('no page footer leaks into notes', !p.rows.some((r) => /Page \d of|Laboratory Corporation|confidential/i.test(r.note ?? '')));

  const d = p.meta.details!;
  check('collected date', p.meta.collected === '2024-03-04');
  check('lab and doctor', p.meta.lab === 'Labcorp' && p.meta.doctor === 'J SAMPLE');
  check('specimen, control, account, patient ids', d.specimenId === '000-000-0000-0' && d.controlId === 'L0000000001' && d.altControlId === 'L0000000002' && d.accountNumber === '99990000' && d.labPatientId === '000111222', d);
  check('times', d.collectedAt === '2024-03-04 09:15 Local' && d.receivedAt === '2024-03-04 18:02 ET' && d.enteredAt === '2024-03-04 18:10 ET' && d.reportedAt === '2024-03-05 15:30 ET', d);
  check('fasting, status, pages', d.fasting === 'Not Given' && d.status === 'final' && d.sourcePages === 3, d);
  check('ordered items', d.orderedItems?.length === 9 && d.orderedItems[8] === 'Thyroxine (T4)', d.orderedItems);
  check('performing lab', d.performingLabs?.[0]?.code === '01' && d.performingLabs[0].name === 'Labcorp Sampletown' && d.performingLabs[0].director === 'Jane Doe, MD' && /800-000-0002/.test(d.performingLabs[0].phone), d.performingLabs);
  check(
    'ordering provider',
    d.provider?.name === 'J SAMPLE' && d.provider.practice === 'SAMPLE CARE MD PA' && d.provider.npi === '1234567893' && d.provider.phone === '555-000-0009' && /Sampletown, FL, 00000/.test(d.provider.address),
    d.provider,
  );
  const pt = p.meta.patient!;
  check('patient details', pt.dob === '1970-01-02' && pt.phone === '555-000-0000' && /Fake Street/.test(pt.address ?? '') && /00000/.test(pt.address ?? ''), pt);
}

// ---------------------------------------------------------------- helpers
{
  const g = p.rows.find((r) => r.name === 'Glucose')!;
  const prev = previousRow(g)!;
  check('previous row: own date and value', prev.date === '2020-10-16' && prev.row.value === '101');
  check('previous row: uses the previous interval', prev.row.range === '65-99 mg/dL');
  check('previous row cleans to the same test', cleanRow(prev.row).test_key === cleanRow(g).test_key && cleanRow(g).test_key === 'glu');
  check('no previous → no row', previousRow(p.rows.find((r) => r.name === 'eGFR')!) === null);
  const c = cleanRow(g);
  check('clean row keeps lab code, flag word, previous interval', c.performing_lab_code === '01' && c.flag_text === 'High' && c.prev_ref_text === '65-99 mg/dL' && c.calculated === 0);
  check('clean row: calculated + note', cleanRow(p.rows.find((r) => r.name === 'Alb/Creat Ratio')!).calculated === 1 && !!cleanRow(p.rows.find((r) => r.name === 'Hemoglobin A1c')!).lab_note);

  const extra: ReviewRow = { id: 'x', panel: 'Other', name: 'Ferritin', value: '80', unit: 'ng/mL', range: '30-400', flag: '' };
  const dup: ReviewRow = { ...extra, id: 'y', name: 'glucose', value: '999' };
  const m = mergeParsed(p, { meta: { collected: '', lab: 'X', doctor: '' }, rows: [extra, dup] });
  check('merge: parser rows win, AI adds only new tests', m.rows.length === p.rows.length + 1 && m.rows.some((r) => r.name === 'Ferritin') && !m.rows.some((r) => r.value === '999'));

  const bt = (rows: [string, string][]) => bloodTypeOf(rows.map(([name, value]) => ({ name, value })));
  check('blood type: ABO + Rh rows', bt([['ABO Grouping', 'O'], ['Rh Type', 'Positive']]) === 'O+');
  check('blood type: one row', bt([['Blood Type', 'AB Negative']]) === 'AB-' && bt([['ABO/Rh', 'A Pos']]) === 'A+');
  check('blood type: none', bt([['Glucose', '90']]) === null && bt([['ABO Grouping', 'B']]) === null);
}

// ---------------------------------------------------------------- the lab test catalog
// Every row of the owner's list (specimen, panel, test line), copied from the CSV.
// prettier-ignore
const LIST_ROWS: [string, string, string][] = [
  ["blood", "CBC with Differential", "White Blood Cells (WBC)"],
  ["blood", "CBC with Differential", "Red Blood Cells (RBC)"],
  ["blood", "CBC with Differential", "Hemoglobin"],
  ["blood", "CBC with Differential", "Hematocrit"],
  ["blood", "CBC with Differential", "MCV (Mean Corpuscular Volume)"],
  ["blood", "CBC with Differential", "MCH (Mean Corpuscular Hemoglobin)"],
  ["blood", "CBC with Differential", "MCHC"],
  ["blood", "CBC with Differential", "RDW (Red Cell Distribution Width)"],
  ["blood", "CBC with Differential", "Platelets"],
  ["blood", "CBC with Differential", "MPV (Mean Platelet Volume)"],
  ["blood", "CBC with Differential", "Neutrophils"],
  ["blood", "CBC with Differential", "Lymphocytes"],
  ["blood", "CBC with Differential", "Monocytes"],
  ["blood", "CBC with Differential", "Eosinophils"],
  ["blood", "CBC with Differential", "Basophils"],
  ["blood", "CBC with Differential", "Immature Granulocytes"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "Glucose"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "BUN (Blood Urea Nitrogen)"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "Creatinine"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "eGFR (Estimated Glomerular Filtration Rate)"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "BUN/Creatinine Ratio"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "Sodium"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "Potassium"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "Chloride"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "Carbon Dioxide (CO2)"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "Calcium"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "Total Protein"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "Albumin"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "Globulin"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "A/G Ratio (Albumin/Globulin)"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "Bilirubin, Total"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "Alkaline Phosphatase (ALP)"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "AST (Aspartate Aminotransferase)"],
  ["blood", "CMP (Comprehensive Metabolic Panel)", "ALT (Alanine Aminotransferase)"],
  ["blood", "BMP (Basic Metabolic Panel)", "Glucose"],
  ["blood", "BMP (Basic Metabolic Panel)", "BUN (Blood Urea Nitrogen)"],
  ["blood", "BMP (Basic Metabolic Panel)", "Creatinine"],
  ["blood", "BMP (Basic Metabolic Panel)", "eGFR (Estimated Glomerular Filtration Rate)"],
  ["blood", "BMP (Basic Metabolic Panel)", "Sodium"],
  ["blood", "BMP (Basic Metabolic Panel)", "Potassium"],
  ["blood", "BMP (Basic Metabolic Panel)", "Chloride"],
  ["blood", "BMP (Basic Metabolic Panel)", "Carbon Dioxide (CO2)"],
  ["blood", "BMP (Basic Metabolic Panel)", "Calcium"],
  ["blood", "Lipid Panel", "Total Cholesterol"],
  ["blood", "Lipid Panel", "Triglycerides"],
  ["blood", "Lipid Panel", "HDL Cholesterol"],
  ["blood", "Lipid Panel", "LDL Cholesterol"],
  ["blood", "Lipid Panel", "VLDL Cholesterol"],
  ["blood", "Lipid Panel", "Non-HDL Cholesterol"],
  ["blood", "Lipid Panel", "Cholesterol/HDL Ratio"],
  ["blood", "Advanced Heart Risk", "Apolipoprotein B (ApoB)"],
  ["blood", "Advanced Heart Risk", "Lipoprotein(a)"],
  ["blood", "Advanced Heart Risk", "hs-CRP (High-Sensitivity C-Reactive Protein)"],
  ["blood", "Advanced Heart Risk", "Homocysteine"],
  ["blood", "Heart Strain / Heart Attack Tests", "Troponin"],
  ["blood", "Heart Strain / Heart Attack Tests", "BNP / NT-proBNP"],
  ["blood", "Diabetes Panel", "Hemoglobin A1c"],
  ["blood", "Diabetes Panel", "Estimated Average Glucose (eAG)"],
  ["blood", "Diabetes Panel", "Glucose"],
  ["blood", "Diabetes Panel", "Insulin, Fasting"],
  ["blood", "Diabetes Panel", "C-Peptide"],
  ["blood", "Thyroid Panel", "TSH (Thyroid Stimulating Hormone)"],
  ["blood", "Thyroid Panel", "Free T4"],
  ["blood", "Thyroid Panel", "Free T3"],
  ["blood", "Thyroid Panel", "Total T4"],
  ["blood", "Thyroid Panel", "TPO Antibodies"],
  ["blood", "Thyroid Panel", "Thyroglobulin Antibodies"],
  ["blood", "Iron Panel with Ferritin", "Iron, Serum"],
  ["blood", "Iron Panel with Ferritin", "TIBC (Total Iron Binding Capacity)"],
  ["blood", "Iron Panel with Ferritin", "UIBC"],
  ["blood", "Iron Panel with Ferritin", "Iron Saturation"],
  ["blood", "Iron Panel with Ferritin", "Ferritin"],
  ["blood", "Vitamins & Minerals", "Vitamin D, 25-Hydroxy"],
  ["blood", "Vitamins & Minerals", "Vitamin B12"],
  ["blood", "Vitamins & Minerals", "Folate"],
  ["blood", "Vitamins & Minerals", "Magnesium"],
  ["blood", "Vitamins & Minerals", "Phosphorus"],
  ["blood", "Liver Panel (Hepatic Function)", "Albumin"],
  ["blood", "Liver Panel (Hepatic Function)", "Total Protein"],
  ["blood", "Liver Panel (Hepatic Function)", "Bilirubin, Total"],
  ["blood", "Liver Panel (Hepatic Function)", "Bilirubin, Direct"],
  ["blood", "Liver Panel (Hepatic Function)", "Alkaline Phosphatase (ALP)"],
  ["blood", "Liver Panel (Hepatic Function)", "AST (Aspartate Aminotransferase)"],
  ["blood", "Liver Panel (Hepatic Function)", "ALT (Alanine Aminotransferase)"],
  ["blood", "Liver Panel (Hepatic Function)", "GGT (Gamma-Glutamyl Transferase)"],
  ["blood", "Kidney Panel (Renal Function)", "BUN (Blood Urea Nitrogen)"],
  ["blood", "Kidney Panel (Renal Function)", "Creatinine"],
  ["blood", "Kidney Panel (Renal Function)", "eGFR (Estimated Glomerular Filtration Rate)"],
  ["blood", "Kidney Panel (Renal Function)", "Sodium"],
  ["blood", "Kidney Panel (Renal Function)", "Potassium"],
  ["blood", "Kidney Panel (Renal Function)", "Chloride"],
  ["blood", "Kidney Panel (Renal Function)", "Carbon Dioxide (CO2)"],
  ["blood", "Kidney Panel (Renal Function)", "Calcium"],
  ["blood", "Kidney Panel (Renal Function)", "Phosphorus"],
  ["blood", "Kidney Panel (Renal Function)", "Albumin"],
  ["blood", "Kidney Panel (Renal Function)", "Glucose"],
  ["blood", "Kidney Panel (Renal Function)", "Uric Acid"],
  ["blood", "Pancreas Enzymes", "Amylase"],
  ["blood", "Pancreas Enzymes", "Lipase"],
  ["blood", "Men's Hormone Panel", "Testosterone, Total"],
  ["blood", "Men's Hormone Panel", "Testosterone, Free"],
  ["blood", "Men's Hormone Panel", "SHBG (Sex Hormone Binding Globulin)"],
  ["blood", "Men's Hormone Panel", "Estradiol"],
  ["blood", "Men's Hormone Panel", "LH (Luteinizing Hormone)"],
  ["blood", "Men's Hormone Panel", "FSH (Follicle Stimulating Hormone)"],
  ["blood", "Men's Hormone Panel", "Prolactin"],
  ["blood", "Men's Hormone Panel", "PSA (Prostate Specific Antigen)"],
  ["blood", "Women's Hormone Panel", "Estradiol"],
  ["blood", "Women's Hormone Panel", "FSH (Follicle Stimulating Hormone)"],
  ["blood", "Women's Hormone Panel", "LH (Luteinizing Hormone)"],
  ["blood", "Women's Hormone Panel", "Progesterone"],
  ["blood", "Women's Hormone Panel", "Prolactin"],
  ["blood", "Women's Hormone Panel", "Testosterone, Total"],
  ["blood", "Women's Hormone Panel", "DHEA-Sulfate"],
  ["blood", "Women's Hormone Panel", "SHBG (Sex Hormone Binding Globulin)"],
  ["blood", "Women's Hormone Panel", "hCG, Quantitative (blood pregnancy)"],
  ["blood", "Adrenal / Stress Hormone", "Cortisol, AM"],
  ["blood", "Adrenal / Stress Hormone", "DHEA-Sulfate"],
  ["blood", "Inflammation & Autoimmune", "CRP (C-Reactive Protein)"],
  ["blood", "Inflammation & Autoimmune", "ESR (Sed Rate)"],
  ["blood", "Inflammation & Autoimmune", "ANA (Antinuclear Antibodies)"],
  ["blood", "Inflammation & Autoimmune", "Rheumatoid Factor (RF)"],
  ["blood", "Clotting Panel", "PT (Prothrombin Time)"],
  ["blood", "Clotting Panel", "INR"],
  ["blood", "Clotting Panel", "PTT (Partial Thromboplastin Time)"],
  ["blood", "Clotting Panel", "Fibrinogen"],
  ["blood", "Clotting Panel", "D-Dimer"],
  ["blood", "STD / Infection Screen (Blood)", "HIV-1/2 Antigen/Antibody"],
  ["blood", "STD / Infection Screen (Blood)", "Syphilis (RPR or Treponemal Ab)"],
  ["blood", "STD / Infection Screen (Blood)", "Hepatitis B Surface Antigen"],
  ["blood", "STD / Infection Screen (Blood)", "Hepatitis B Surface Antibody"],
  ["blood", "STD / Infection Screen (Blood)", "Hepatitis C Antibody"],
  ["blood", "STD / Infection Screen (Blood)", "Herpes (HSV-1/HSV-2 IgG)"],
  ["blood", "Hepatitis Panel", "Hepatitis A Antibody"],
  ["blood", "Hepatitis Panel", "Hepatitis B Surface Antigen"],
  ["blood", "Hepatitis Panel", "Hepatitis B Surface Antibody"],
  ["blood", "Hepatitis Panel", "Hepatitis C Antibody"],
  ["blood", "Other Common Blood Tests", "Blood Type (ABO and Rh)"],
  ["blood", "Other Common Blood Tests", "IgE, Total"],
  ["blood", "Other Common Blood Tests", "Lead, Blood"],
  ["blood", "Other Common Blood Tests", "Uric Acid"],
  ["urine", "Urinalysis (UA) – Dipstick", "Color"],
  ["urine", "Urinalysis (UA) – Dipstick", "Appearance (Clarity)"],
  ["urine", "Urinalysis (UA) – Dipstick", "Specific Gravity"],
  ["urine", "Urinalysis (UA) – Dipstick", "pH"],
  ["urine", "Urinalysis (UA) – Dipstick", "Protein"],
  ["urine", "Urinalysis (UA) – Dipstick", "Glucose"],
  ["urine", "Urinalysis (UA) – Dipstick", "Ketones"],
  ["urine", "Urinalysis (UA) – Dipstick", "Blood (Occult Blood)"],
  ["urine", "Urinalysis (UA) – Dipstick", "Bilirubin"],
  ["urine", "Urinalysis (UA) – Dipstick", "Urobilinogen"],
  ["urine", "Urinalysis (UA) – Dipstick", "Nitrite"],
  ["urine", "Urinalysis (UA) – Dipstick", "Leukocyte Esterase"],
  ["urine", "Urinalysis – Microscopic", "WBC (urine)"],
  ["urine", "Urinalysis – Microscopic", "RBC (urine)"],
  ["urine", "Urinalysis – Microscopic", "Epithelial Cells"],
  ["urine", "Urinalysis – Microscopic", "Casts"],
  ["urine", "Urinalysis – Microscopic", "Crystals"],
  ["urine", "Urinalysis – Microscopic", "Bacteria"],
  ["urine", "Urinalysis – Microscopic", "Yeast"],
  ["urine", "Urinalysis – Microscopic", "Mucus"],
  ["urine", "Other Urine Tests", "Urine Albumin/Creatinine Ratio (UACR)"],
  ["urine", "Other Urine Tests", "Urine Culture"],
  ["urine", "Other Urine Tests", "Urine Pregnancy Test (hCG)"],
  ["urine", "Other Urine Tests", "24-Hour Urine Protein"],
  ["urine", "Other Urine Tests", "Urine Drug Screen (each drug class)"],
  ["urine", "Other Urine Tests", "Chlamydia & Gonorrhea (NAAT)"],
  ["urine", "Other Urine Tests", "Trichomonas (NAAT)"],
  ["stool", "Stool (Poop) Tests", "FIT (Fecal Immunochemical Test)"],
  ["stool", "Stool (Poop) Tests", "Stool DNA Test (e.g., Cologuard)"],
  ["stool", "Stool (Poop) Tests", "H. pylori Stool Antigen"],
  ["stool", "Stool (Poop) Tests", "Stool Culture / GI Pathogen Panel"],
  ["stool", "Stool (Poop) Tests", "C. difficile Toxin"],
  ["stool", "Stool (Poop) Tests", "Ova & Parasites (O&P)"],
  ["stool", "Stool (Poop) Tests", "Calprotectin"],
  ["swab", "Swab Tests", "Rapid Strep Test"],
  ["swab", "Swab Tests", "Influenza A/B"],
  ["swab", "Swab Tests", "COVID-19 (PCR or Antigen)"],
  ["swab", "Swab Tests", "RSV"],
  ["swab", "Swab Tests", "Pap Test (Cervical Cytology)"],
  ["swab", "Swab Tests", "HPV Test"],
];
{
  check('list has 181 rows', LIST_ROWS.length === 181, LIST_ROWS.length);
  const missing = LIST_ROWS.filter(([sp, panel, test]) => !LAB_TESTS.some((t) => t.specimen === sp && t.name === test && t.panels.includes(panel)));
  check('every list row is in the catalog (test + specimen + panel)', missing.length === 0, missing);
  const ids = LAB_TESTS.map((t) => t.id);
  check('catalog ids are unique', new Set(ids).size === ids.length);
  check('list rows match back to their own test', LIST_ROWS.every(([sp, panel, test]) => matchTest(test, { panel, specimen: sp as 'blood' })?.name === test), LIST_ROWS.filter(([sp, panel, test]) => matchTest(test, { panel, specimen: sp as 'blood' })?.name !== test));
  const unmapped = p.rows.filter((r) => !matchTest(r.name, { panel: r.panel })).map((r) => r.name);
  check('every synthetic Labcorp line maps to a catalog test', unmapped.length === 0, unmapped);
  const m = (n: string, panel = '') => matchTest(n, { panel })?.id;
  check('Labcorp spellings', m('LDL Chol Calc (NIH)') === 'ldl-cholesterol' && m('Carbon Dioxide, Total') === 'carbon-dioxide' && m('Prostate Specific Ag') === 'psa' && m('Vitamin D, 25-Hydroxy') === 'vitamin-d-25-hydroxy' && m('Alb/Creat Ratio', 'Albumin/Creatinine Ratio,Urine') === 'u-urine-albumin-creatinine-ratio', [m('LDL Chol Calc (NIH)'), m('Carbon Dioxide, Total'), m('Prostate Specific Ag'), m('Alb/Creat Ratio', 'Albumin/Creatinine Ratio,Urine')]);
  check('word order: Protein, Total', m('Protein, Total') === 'total-protein' && m('Cholesterol, Total') === 'total-cholesterol');
  check('specimen decides: urine glucose vs blood glucose', m('Glucose', 'Urinalysis (UA)') === 'u-glucose' && m('Glucose', 'Comp. Metabolic Panel (14)') === 'glucose' && m('Creatinine, Urine') === 'u-creatinine');
  check('absolute counts', m('Neutrophils (Absolute)') === 'neutrophils' && m('Baso (Absolute)') === 'basophils' && m('Immature Grans (Abs)') === 'immature-granulocytes');
  check('Quest spellings', m('LDL-Cholesterol') === 'ldl-cholesterol' && m('T4, Free') === 'free-t4' && m('PSA, Total') === 'psa');
  check('a urine line never borrows a blood test', matchTest('Sodium, Urine') === null);
  check('engine ids kept', ['a1c', 'glu', 'ldl', 'hdl', 'tg', 'chol', 'egfr', 'tsh', 'vitd', 'b12', 'k', 'na', 'hgb', 'apob', 'lpa', 'crp', 'tt', 'psa'].every((k) => LAB_TESTS.some((t) => t.engine === k)));
  const a1c = testById('hemoglobin-a1c')!;
  check('ranges: under X', a1c.range.high === 5.7 && a1c.range.low == null);
  check('ranges: sex-specific', catalogRange(testById('hemoglobin')!, 'F')?.low === 11.1 && catalogRange(testById('hemoglobin')!, null) === null);
  check('ranges: X or higher', testById('egfr')!.range.low === 60);
  check('ranges: varies', testById('lh')!.range.varies === true && catalogRange(testById('lh')!, 'F') === null);
  check('qualitative', qualStatus(testById('u-protein'), 'Negative') === 'expected' && qualStatus(testById('u-protein'), 'Trace') === 'unexpected' && qualStatus(testById('hiv-1-2-antigen-antibody'), 'Non Reactive') === 'expected');
  check('text type: culture, Pap', testById('u-urine-culture')!.resultType === 'text' && testById('sw-pap-test')!.resultType === 'text');
  check('sensitive tests marked', ['hiv-1-2-antigen-antibody', 'syphilis', 'u-urine-drug-screen', 'u-urine-pregnancy-test', 'hcg-quantitative', 'u-chlamydia-gonorrhea'].every((id) => testById(id)?.sensitive));
  check('never "You have…"', LAB_TESTS.every((t) => !/^you have/i.test(t.ifHigh) && !/^you have/i.test(t.ifLow)), LAB_TESTS.filter((t) => /^you have/i.test(t.ifHigh)).map((t) => t.id));
  check('units: spelling differences', sameUnit('x10E3/uL', 'x10³/µL') && sameUnit('mL/min/1.73', 'mL/min/1.73m²') && sameUnit('IU/L', 'U/L') && !sameUnit('%', 'x10³/µL'));
}

// ---------------------------------------------------------------- not Labcorp
check('other text is not Labcorp', parseLabcorp('Quest Diagnostics\nTest Name In Range Out Of Range Reference Range Lab') === null);

// ---------------------------------------------------------------- optional: a real PDF, counts only
const path = typeof process !== 'undefined' ? process.argv[2] : undefined;
if (path) {
  const { readFileSync } = require('node:fs') as { readFileSync: (f: string) => Uint8Array };
  const { pdfText } = require('@/lib/doc-text') as typeof import('@/lib/doc-text');
  const real = parseLabcorp(pdfText(new Uint8Array(readFileSync(path))));
  if (!real) console.log('real PDF: not read as Labcorp');
  else {
    const panels = new Map<string, number>();
    for (const r of real.rows) panels.set(r.panel, (panels.get(r.panel) ?? 0) + 1);
    const d = real.meta.details ?? {};
    const has = (k: string, v: unknown) => `${k}:${v ? 'yes' : 'no'}`;
    console.log(`real PDF: ${real.rows.length} rows, confidence ${real.confidence}, unparsed lines ${real.unparsed}`);
    console.log(`  mapped to the catalog: ${real.rows.filter((r) => matchTest(r.name, { panel: r.panel })).length} of ${real.rows.length}`);
    console.log(`  per panel: ${[...panels.values()].join(', ')} (${panels.size} panels)`);
    console.log(
      `  with previous: ${real.rows.filter((r) => r.prev).length}, starred: ${real.rows.filter((r) => r.prevStar).length} (interval found: ${real.rows.filter((r) => r.prevStar && r.prevRange).length}), calculated: ${real.rows.filter((r) => r.calculated).length}, with note: ${real.rows.filter((r) => r.note).length}, flagged: ${real.rows.filter((r) => r.flag).length}, no unit: ${real.rows.filter((r) => !r.unit).length}, no range: ${real.rows.filter((r) => !r.range).length}`,
    );
    console.log(
      '  ' +
        [
          has('collected', real.meta.collected),
          has('specimen', d.specimenId),
          has('control', d.controlId),
          has('altControl', d.altControlId),
          has('account', d.accountNumber),
          has('patientId', d.labPatientId),
          has('collectedTime', /\d:\d/.test(d.collectedAt ?? '')),
          has('received', d.receivedAt),
          has('entered', d.enteredAt),
          has('reported', d.reportedAt),
          has('fasting', d.fasting),
          `ordered:${d.orderedItems?.length ?? 0}`,
          `status:${d.status ?? '-'}`,
          `pages:${d.sourcePages ?? '-'}`,
          `performingLabs:${d.performingLabs?.length ?? 0}`,
          has('labDirector', d.performingLabs?.[0]?.director),
          has('labPhone', d.performingLabs?.[0]?.phone),
          has('doctor', d.provider?.name),
          has('practice', d.provider?.practice),
          has('drAddress', d.provider?.address),
          has('drPhone', d.provider?.phone),
          has('npi10', /^\d{10}$/.test(d.provider?.npi ?? '')),
          has('ptAddress', real.meta.patient?.address),
          has('ptPhone', real.meta.patient?.phone),
          has('ptDob', real.meta.patient?.dob),
        ].join(' '),
    );
  }
}

/* ---------------- Urgent results (M4): critical flags and the critical-value table ---------------- */
{
  const { isUrgentResult, urgentTag } = require('@/lib/lab-urgent') as typeof import('@/lib/lab-urgent');
  check('urgent: potassium 6.9 flagged HH → URGENT', urgentTag({ catalogId: 'potassium', value: 6.9, unit: 'mmol/L', flag: 'HH' }) === '; URGENT');
  check('urgent: potassium 6.9 with no flag → URGENT (table)', isUrgentResult({ catalogId: 'potassium', value: 6.9, flag: null }));
  check('urgent: potassium 5.4 flagged H → not urgent', !isUrgentResult({ catalogId: 'potassium', value: 5.4, flag: 'H' }));
  check('urgent: potassium 2.7 → urgent', isUrgentResult({ catalogId: 'potassium', value: 2.7 }));
  check('urgent: sodium 118 / 162 → urgent', isUrgentResult({ catalogId: 'sodium', value: 118 }) && isUrgentResult({ catalogId: 'sodium', value: 162 }));
  check('urgent: sodium 130 → not urgent', !isUrgentResult({ catalogId: 'sodium', value: 130 }));
  check('urgent: glucose 50 / 410 → urgent', isUrgentResult({ catalogId: 'glucose', value: 50 }) && isUrgentResult({ catalogId: 'glucose', value: 410 }));
  check('urgent: glucose 2.5 mmol/L (45 mg/dL) → urgent', isUrgentResult({ catalogId: 'glucose', value: 2.5, unit: 'mmol/L' }));
  check('urgent: hemoglobin 6.5 → urgent; 9 → not', isUrgentResult({ catalogId: 'hemoglobin', value: 6.5 }) && !isUrgentResult({ catalogId: 'hemoglobin', value: 9 }));
  check('urgent: platelets 15 and 15000 → urgent', isUrgentResult({ catalogId: 'platelets', value: 15 }) && isUrgentResult({ catalogId: 'platelets', value: 15000 }));
  check('urgent: INR 5.5 → urgent; 3 → not', isUrgentResult({ catalogId: 'inr', value: 5.5 }) && !isUrgentResult({ catalogId: 'inr', value: 3 }));
  check('urgent: calcium 6.2 / 13.5 → urgent', isUrgentResult({ catalogId: 'calcium', value: 6.2 }) && isUrgentResult({ catalogId: 'calcium', value: 13.5 }));
  check('urgent: troponin above range → urgent', isUrgentResult({ catalogId: 'troponin', value: 40, position: 'above' }) && !isUrgentResult({ catalogId: 'troponin', value: 3, position: 'in' }));
  check('urgent: critical flags (LL, C, CRIT, PANIC, *)', ['LL', 'C', 'CRIT', 'panic', '*'].every((f) => isUrgentResult({ catalogId: 'ldl-cholesterol', value: 100, flag: f })));
  check('urgent: plain H/L flags are not urgent', !isUrgentResult({ catalogId: 'ldl-cholesterol', value: 190, flag: 'H' }) && urgentTag({ catalogId: 'ldl-cholesterol', value: 190, flag: 'H' }) === '');
  // M5: pregnancy tests never say "Pregnant." or "Not pregnant." alone.
  const hcg = testById('hcg-quantitative');
  const upt = testById('u-urine-pregnancy-test');
  check('pregnancy: hCG wording says "usually" and 911', /usually means pregnancy/.test(hcg?.ifHigh ?? '') && /911/.test(hcg?.ifHigh ?? '') && /Test again/.test(hcg?.ifLow ?? ''), hcg);
  check('pregnancy: urine test wording says "usually"', /usually means pregnancy/.test(upt?.ifHigh ?? ''), upt);
  check('pregnancy: no bare "Pregnant." anywhere', !LAB_TESTS.some((t) => /(^|\. )(Not )?[Pp]regnant\./.test(`${t.ifHigh} ${t.ifLow}`)));
  check('catalog: no "Infection is present."', !LAB_TESTS.some((t) => /Infection is present/.test(t.ifHigh)));
  check('catalog: troponin says 911', /call 911/.test(testById('troponin')?.ifHigh ?? ''));
  check('catalog: potassium very high/low line', /call your doctor today/.test(testById('potassium')?.ifHigh ?? ''));
}

console.log(`${passed} passed, ${failed} failed`);
if (failed) throw new Error(`${failed} lab parser checks failed`);
