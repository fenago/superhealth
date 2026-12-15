/**
 * Lab report texts in each layout the phone reads with no AI (src/lib/lab-parse*.ts), with the rows a
 * careful person would copy out. MADE UP: the patient is "Rosa Test", every ID, value and address is
 * invented, and layouts follow public SAMPLE reports. Never put a real report here.
 *
 * Each row's `date` is the report's collection date (that is what a saved lab result is dated by).
 * The same texts are the input for the AI lab reader (lab-import.ts) when a local model is set.
 */
import type { Want } from './score';

export type Layout = 'labcorp' | 'labcorp_table' | 'quest' | 'sonora' | 'mayo' | 'mychart';
export type LabCase = { id: string; layout: Layout; text: string; want: Want[]; status?: 'final' | 'corrected' | 'preliminary' };

/** One lab row: value, unit, range and flag exactly as printed ('' = must be empty), dated by the report. */
const lab = (date: string) => (name: string, value: string, unit: string, range: string, flag = '', aliases?: string[]): Want => ({
  kind: 'lab',
  name,
  aliases,
  fields: { value, unit, range, flag, date },
});
const A1C = ['hba1c', 'hemoglobin a1c', 'a1c', 'glycohemoglobin'];

/* ------------------------------ Labcorp patient report ------------------------------ */
const LC_HEAD = `TEST, ROSA DOB: 05/06/1968 Patient Report
Patient ID: 000222333 Age: 58 Account Number: 99990001
Specimen ID: 000-000-0042-0 Sex: Female Ordering Physician: A EXAMPLE`;
const LC_FOOT = (n: number, of: number, kind = 'Final') => `Date Issued and Reported: 09/15/26 1530 ET ${kind} Report Page ${n} of ${of}
©2026 Laboratory Corporation of America® Holdings
All Rights Reserved - Enterprise Report Version 1.00
This document contains private and confidential health information protected by state and federal law.
If you have received this document in error, please call 800-000-0000`;

const lc1 = lab('2026-09-14');
const LABCORP_CMP = `${LC_HEAD}
Date Collected: 09/14/2026 Date Received: 09/14/2026 Date Reported: 09/15/2026 Fasting: Yes
Ordered Items: Comp. Metabolic Panel (14); Hemoglobin A1c; C-Reactive Protein, Quant
Date Collected: 09/14/2026
Comp. Metabolic Panel (14)
Test Current Result and Flag Previous Result and Date Units Reference Interval
Glucose
01
131 High 118 03/02/2026 mg/dL 70-99
BUN
01
14 mg/dL 8-27
Creatinine
01
1.02 High mg/dL 0.57-1.00
eGFR 61 mL/min/1.73 >59
Sodium
01
138 mmol/L 134-144
Potassium
01
3.3 Low mmol/L 3.5-5.2
${LC_FOOT(1, 2)}
${LC_HEAD}
Date Collected: 09/14/2026
Comp. Metabolic Panel (14) (Cont.)
Chloride
01
101 mmol/L 96-106
Calcium
01
9.4 mg/dL 8.7-10.3
ALT (SGPT)
01
22 IU/L 0-32
Hemoglobin A1c
Test Current Result and Flag Previous Result and Date Units Reference Interval
Hemoglobin A1c
01
7.4 High 6.9 03/02/2026 % 4.8-5.6
Please Note:
Prediabetes: 5.7 - 6.4
Diabetes: >6.4
C-Reactive Protein, Quant
Test Current Result and Flag Previous Result and Date Units Reference Interval
C-Reactive Protein, Quant
01
<1 mg/L 0-10
Performing Labs
01: ZZ - Labcorp Sample Site, 1 Made Up Road, Nowhere, ZZ 00000-0000 Dir: A Sample, MD
${LC_FOOT(2, 2)}`;

const lc2 = lab('2026-10-01');
const LABCORP_UA_CORRECTED = `${LC_HEAD}
Date Collected: 10/01/2026 Date Received: 10/01/2026 Date Reported: 10/02/2026 Fasting: Not Given
Ordered Items: Urinalysis, Complete
Date Collected: 10/01/2026
Urinalysis, Complete
Test Current Result and Flag Previous Result and Date Units Reference Interval
Specific Gravity
01
1.024 1.005-1.030
pH
01
5.5 5.0-7.5
Color
01
Yellow Yellow
• Appearance 01 Cloudy Abnormal Clear
Glucose
01
Negative Negative
• Protein
01
1+ Abnormal Negative/Trace
Ketones
01
Negative Negative
• WBC Esterase
01
Trace Abnormal Negative
Performing Labs
01: ZZ - Labcorp Sample Site, 1 Made Up Road, Nowhere, ZZ 00000-0000 Dir: A Sample, MD
${LC_FOOT(1, 1, 'Corrected')}`;

const lc3 = lab('2026-07-20');
const LABCORP_CBC_LIPID = `${LC_HEAD}
Date Collected: 07/20/2026 Date Received: 07/20/2026 Date Reported: 07/21/2026 Fasting: Yes
Ordered Items: CBC With Differential/Platelet; Lipid Panel
Date Collected: 07/20/2026
CBC With Differential/Platelet
Test Current Result and Flag Previous Result and Date Units Reference Interval
WBC
01
11.6 High x10E3/uL 3.4-10.8
RBC
01
4.31 x10E6/uL 3.77-5.28
Hemoglobin
01
12.9 g/dL 11.1-15.9
Platelets
01
388 x10E3/uL 150-450
Lymphs
01
24 % Not Estab.
Lipid Panel
Test Current Result and Flag Previous Result and Date Units Reference Interval
Cholesterol, Total
01
244 High mg/dL 100-199
Triglycerides
01
>1000 High mg/dL 0-149
HDL Cholesterol
01
38 Low mg/dL >39
LDL Chol Calc (NIH) 152 High mg/dL 0-99
Performing Labs
01: ZZ - Labcorp Sample Site, 1 Made Up Road, Nowhere, ZZ 00000-0000 Dir: A Sample, MD
${LC_FOOT(1, 1)}`;

/* ------------------------------ Labcorp table (as sellers pass it on) ------------------------------ */
const lt1 = lab('2026-05-11');
const LCT_CHEM = `General Comments and Additional Information
Fasting: Yes Total Vol: Source:
Result Name
Flag
Result
Range/Units
Status
Lab
322758 Basic Metabolic Panel (8)
Glucose High 102 65-99 / mg/dL Final 01
Sodium 140 134-144 / mmol/L Final 01
Potassium Low 3.4 3.5-5.2 / mmol/L Final 01
001453 Hemoglobin A1c
Hemoglobin A1c High 6.6 4.8-5.6 / % Final 01
081950 Vitamin D, 25-Hydroxy
Vitamin D, 25-Hydroxy Low 21.4 30.0-100.0 / ng/mL Final 01
007625 Lead, Blood (Adult)
Lead, Blood (Adult) <1.0 0.0-3.4 / ug/dL Final 01
144050 HCV Ab
HCV Ab Non Reactive Non Reactive Final 01
Labcorp
Patient Name:
Specimen ID: 999-000-2222-0
Collection Date/Time: 05/11/2026 0830
Result Status: Final
Page 1 of 1`;

const lt2 = lab('2026-06-03');
const LCT_PAGEBREAK = `Result Name
Flag
Result
Range/Units
Status
Lab
005009 CBC With Differential/Platelet
WBC 7.1 3.4-10.8 / x10E3/uL Final 01
Hemoglobin Low 10.8 11.1-15.9 / g/dL Final 01
Hematocrit Low 33.0 34.0-46.6 / % Final 01
Labcorp
Patient Name:
Specimen ID: 999-000-3333-0
Collection Date/Time: 06/03/2026 0915
Result Status: Final
Page 1 of 2
Result Name
Flag
Result
Range/Units
Status
Lab
005009 CBC With Differential/Platelet
Platelets 301 150-450 / x10E3/uL Final 01
Neutrophils (Absolute) 4.2 1.4-7.0 / x10E3/uL Final 01
004465 Ferritin
Ferritin Low 9 15-150 / ng/mL Final 01
Labcorp
Result Status: Final
Page 2 of 2`;

/* ------------------------------ Quest (also Jason Health and other sellers) ------------------------------ */
const QUEST_HEAD = (status: string, collected: string) => `Report Status: ${status}
TEST, ROSA
Patient Information
Specimen Information
Client Information
DOB: 05/06/1968 AGE: 58
Gender: F
Fasting: Y
Patient ID: ZZ7654321
Specimen: TQ998877X
Requisition: 1112223
Lab Ref #: TQ998877X
Collected: ${collected} / 07:45 EDT
Received: ${collected} / 20:10 EDT
Reported: ${collected} / 23:30 EDT
Client #: 11223344
JASON HEALTH
Quest, Quest Diagnostics, the associated logo and all associated Quest Diagnostics marks are the trademarks of Quest Diagnostics.`;
const QUEST_SITE = `PERFORMING SITE:
EZ QUEST DIAGNOSTICS SAMPLE SITE, 100 MADE UP ROAD, NOWHERE, ZZ 00000-0000 Laboratory Director: A SAMPLE,MD, CLIA: 00D0000000`;

const q1 = lab('2026-06-02');
const QUEST_CBC_PAGEBREAK = `${QUEST_HEAD('Final', '06/02/2026')}
Test Name In Range Out Of Range Reference Range Lab
CBC (INCLUDES DIFF/PLT)
WHITE BLOOD CELL COUNT 6.8 3.8-10.8 Thousand/uL EZ
RED BLOOD CELL COUNT 4.02 3.80-5.10 Million/uL EZ
HEMOGLOBIN 11.4 L 11.7-15.5 g/dL EZ
PLATELET COUNT 410 H 140-400 Thousand/uL EZ
PAGE 1 OF 2
Report Status: Final
TEST, ROSA
Test Name In Range Out Of Range Reference Range Lab
HEMOGLOBIN A1c 6.2 H <5.7 % EZ
C-REACTIVE PROTEIN <0.5 <8.0 mg/L EZ
HEPATITIS C ANTIBODY NON-REACTIVE NON-REACTIVE EZ
URIC ACID 5.1 2.5-7.0 mg/dL EZ
${QUEST_SITE}
PAGE 2 OF 2`;

const q2 = lab('2026-08-20');
const QUEST_LIPID_CORRECTED = `${QUEST_HEAD('Corrected', '08/20/2026')}
Test Name In Range Out Of Range Reference Range Lab
LIPID PANEL, STANDARD
CHOLESTEROL, TOTAL 241 H <200 mg/dL EZ
HDL CHOLESTEROL 44 L > OR = 50 mg/dL EZ
TRIGLYCERIDES 188 H <150 mg/dL EZ
LDL-CHOLESTEROL 160 H mg/dL (calc) EZ
Reference range: <100
Desirable range <100 mg/dL for primary prevention.
TSH
2.10 0.40-4.50 mIU/L EZ
VITAMIN D, 25-OH, TOTAL 18 L 30-100 ng/mL EZ
CORRECTED ON 08/22/2026: PREVIOUSLY REPORTED AS 28.
${QUEST_SITE}
PAGE 1 OF 1`;

const q3 = lab('2026-04-09');
const QUEST_URINE = `${QUEST_HEAD('Final', '04/09/2026')}
Test Name In Range Out Of Range Reference Range Lab
URINALYSIS, COMPLETE
COLOR YELLOW YELLOW EZ
APPEARANCE CLOUDY A CLEAR EZ
SPECIFIC GRAVITY 1.018 1.001-1.035 EZ
GLUCOSE NEGATIVE NEGATIVE EZ
PROTEIN TRACE A NEGATIVE EZ
NITRITE NEGATIVE NEGATIVE EZ
${QUEST_SITE}
PAGE 1 OF 1`;

/* ------------------------------ Sonora Quest ------------------------------ */
const SON_HEAD = (collected: string) => `Report Status FINAL
Sonora Quest Laboratories
Pat Example, MD
Order #: 0000077 / ZZ00000077
Account: 54321 Collected: ${collected} 08:00 AM DOB: 05/06/1968 Age: 58Y
ID/MR#: Received: ${collected} 01:41 PM Sex: F
Reported: ${collected} 06:49 PM Patient Phone:`;
const SON_TABLE = 'TEST RESULTS REF RANGE/CUTOFF UNITS PL';

const s1 = lab('2026-02-17');
const SONORA_CHEM = `${SON_HEAD('02/17/2026')}
${SON_TABLE}
CHEMISTRY
Glucose 105 H 65-99 mg/dL SL
Hemoglobin A1c 5.4 <5.7 % SL
eGFR 92 > OR = 60 mL/min/1.73m2 SL
Hepatitis B Surface Ag Nonreactive Nonreactive SL
Page 1 of 2
Report Status FINAL
${SON_TABLE}
LIPIDS
Cholesterol 182 <200 mg/dL SL
Triglycerides 74 <150 mg/dL SL
L=Low, H=High, C=Critical Abnormal, CL=Critical Low, CH=Critical High, *=Comment
Page 2 of 2`;

const s2 = lab('2026-01-08');
const SONORA_DRUGS = `${SON_HEAD('01/08/2026')}
${SON_TABLE}
TOXICOLOGY DRUG MONITORING
PDM Profile 4, with Conf and medMATCH, Ur
Prescribed Drug 1 Sampledrug(TM)
Opiates Screen POSITIVE <100 ng/mL SL
Hydrocodone 220 H <50 ng/mL CONSISTENT SL
Oxycodone 120 H <50
ng/mL INCONSISTENT SL
Benzodiazepines NEGATIVE <100 ng/mL SL
Creatinine 64.2 > or = 20.0 mg/dL SL
*Prescribed Drugs,
L=Low, H=High, C=Critical Abnormal, CL=Critical Low, CH=Critical High, *=Comment
Page 1 of 1`;

/* ------------------------------ Mayo Clinic Laboratories ------------------------------ */
const MAYO_HEAD = (collected: string) => `Laboratory Service Report
Patient ID ZZ00000077 Patient Name TEST, ROSA Birth Date 1968-05-06 Gender F Age 58
Order Number ZZ00000077 Client Order Number ZZ00000077 Ordering Physician EXAMPLE, ANA Report Notes
Collected ${collected}`;
const MAYO_FOOT = `Received: 13 Mar 2026 04:56 Reported: 13 Mar 2026 09:02
Performing Site Legend
MCR Mayo Clinic Laboratories - Rochester Main Campus 200 First Street SW, Rochester, MN 55905 Sample Director M.D. 00D0000000`;

const m1 = lab('2026-03-12');
const MAYO_CHEM = `${MAYO_HEAD('12 Mar 2026 08:30')}
Basic Metabolic Panel, S
Sodium, S MCR
141 mmol/L Reference Value 135–145
Potassium, S MCR
5.6 mmol/L Reference Value 3.6–5.2
High
Hemoglobin A1c, B MCR
6.8 % Reference Value 4.0–5.6
High
Troponin T, 5th Gen, P MCR
<6 ng/L Reference Value <=10
${MAYO_FOOT}`;

const m2 = lab('2026-03-12');
const MAYO_CBC_QUAL = `${MAYO_HEAD('12 Mar 2026 08:30')}
CBC with Differential, B
Leukocytes MCR
3.1 × 10(9)/L Reference Value 3.4–9.6
Low
Platelet Count MCR
212 × 10(9)/L Reference Value 157–371
Hepatitis Panel, S
Hepatitis C Virus Ab Screen, S MCR
Negative Reference Value Negative
${MAYO_FOOT}`;

/* ------------------------------ Epic MyChart ------------------------------ */
const my1 = lab('2026-11-03');
const MYCHART_TABLE = `MyChart
LIPID PANEL
Component Your Value Standard Range Flag
Cholesterol 212 mg/dL 0 - 199 mg/dL High
HDL 61 mg/dL >=40 mg/dL
LDL Calculated 128 mg/dL 0 - 99 mg/dL High
Triglycerides 115 mg/dL 0 - 149 mg/dL
Collected on Nov 3, 2026 8:15 AM
Resulted on Nov 3, 2026 2:40 PM
Lab: Sample Health Laboratory`;

const my2 = lab('2026-10-27');
const MYCHART_BLOCKS = `MyChart
Collected on Oct 27, 2026 9:05 AM
HbA1c
Standard range: <5.7 %
Value
5.9 % (H)
Urine Culture
Normal range: No growth
Value
No growth
TSH
Normal range: 0.45 - 4.50 uIU/mL
Value
0.31 uIU/mL (L)`;

const lc4 = lab('2026-09-14');
const LABCORP_THYROID = `${LC_HEAD}
Date Collected: 09/14/2026 Date Received: 09/14/2026 Date Reported: 09/15/2026 Fasting: Yes
Ordered Items: Thyroid Panel With TSH; Vitamin B12; Hepatitis C Antibody; PSA
Date Collected: 09/14/2026
Thyroid Panel With TSH
Test Current Result and Flag Previous Result and Date Units Reference Interval
TSH
01
0.012 Low 0.450 03/02/2026 uIU/mL 0.450-4.500
Free T4
01
2.41 High 1.30* 03/02/2026 ng/dL 0.82-1.77
* Previous Reference Intervals: (Free T4: 0.82-1.77 ng/dL)
Vitamin B12
Test Current Result and Flag Previous Result and Date Units Reference Interval
Vitamin B12
01
>2000 High 980 03/02/2026 pg/mL 232-1245
Hep C Virus Ab
Test Current Result and Flag Previous Result and Date Units Reference Interval
Hep C Virus Ab
01
Non Reactive Non Reactive
PSA
Test Current Result and Flag Previous Result and Date Units Reference Interval
PSA
01
<0.1 ng/mL 0.0-4.0
Performing Labs
01: ZZ - Labcorp Sample Site, 1 Made Up Road, Nowhere, ZZ 00000-0000 Dir: A Sample, MD
${LC_FOOT(1, 1)}`;

const q4 = lab('2026-06-02');
const QUEST_UNITS = `${QUEST_HEAD('Final', '06/02/2026')}
Test Name In Range Out Of Range Reference Range Lab
VITAMIN B12 >2000 H 200-1100 pg/mL EZ
ALBUMIN/CREATININE RATIO, RANDOM URINE 4 <30 mg/g creat EZ
PSA, TOTAL <0.1 < OR = 4.0 ng/mL EZ
ABSOLUTE NEUTROPHILS 1350 L 1500-7800 cells/uL EZ
GLUCOSE 99 65-99 mg/dL EZ
Fasting reference interval
eGFR 58 L > OR = 60 mL/min/1.73m2 EZ
HEMOGLOBIN A1c 5.6 <5.7 % of total Hgb EZ
${QUEST_SITE}
PAGE 1 OF 1`;

const my3 = lab('2026-09-09');
const MYCHART_FLAGS = `MyChart
COMPREHENSIVE METABOLIC PANEL
Component Your Value Standard Range Flag
Sodium 133 mmol/L 135 - 145 mmol/L Low
Potassium 5.4 (H) mmol/L 3.5 - 5.1 mmol/L
Glucose 250 mg/dL 70 - 99 mg/dL Critical High
eGFR >60 mL/min/1.73m2 >60 mL/min/1.73m2
Collected on Sep 9, 2026 7:30 AM`;

export const LAB_CASES: LabCase[] = [
  {
    id: 'labcorp: CMP over a page break, flags, A1c, "<1" result',
    layout: 'labcorp',
    text: LABCORP_CMP,
    status: 'final',
    want: [
      lc1('Glucose', '131', 'mg/dL', '70-99', 'H'),
      lc1('BUN', '14', 'mg/dL', '8-27'),
      lc1('Creatinine', '1.02', 'mg/dL', '0.57-1.00', 'H'),
      lc1('eGFR', '61', 'mL/min/1.73', '>59'),
      lc1('Sodium', '138', 'mmol/L', '134-144'),
      lc1('Potassium', '3.3', 'mmol/L', '3.5-5.2', 'L'),
      lc1('Chloride', '101', 'mmol/L', '96-106'),
      lc1('Calcium', '9.4', 'mg/dL', '8.7-10.3'),
      lc1('ALT (SGPT)', '22', 'IU/L', '0-32'),
      lc1('Hemoglobin A1c', '7.4', '%', '4.8-5.6', 'H', A1C),
      lc1('C-Reactive Protein, Quant', '<1', 'mg/L', '0-10'),
    ],
  },
  {
    id: 'labcorp: urinalysis, word results, a corrected report',
    layout: 'labcorp',
    text: LABCORP_UA_CORRECTED,
    status: 'corrected',
    want: [
      lc2('Specific Gravity', '1.024', '', '1.005-1.030'),
      lc2('pH', '5.5', '', '5.0-7.5'),
      lc2('Color', 'Yellow', '', 'Yellow'),
      lc2('Appearance', 'Cloudy', '', 'Clear', 'A'),
      lc2('Glucose', 'Negative', '', 'Negative'),
      lc2('Protein', '1+', '', 'Negative/Trace', 'A'),
      lc2('Ketones', 'Negative', '', 'Negative'),
      lc2('WBC Esterase', 'Trace', '', 'Negative', 'A'),
    ],
  },
  {
    id: 'labcorp: CBC units x10E3/uL and x10E6/uL, ">1000", calculated LDL',
    layout: 'labcorp',
    text: LABCORP_CBC_LIPID,
    status: 'final',
    want: [
      lc3('WBC', '11.6', 'x10E3/uL', '3.4-10.8', 'H'),
      lc3('RBC', '4.31', 'x10E6/uL', '3.77-5.28'),
      lc3('Hemoglobin', '12.9', 'g/dL', '11.1-15.9'),
      lc3('Platelets', '388', 'x10E3/uL', '150-450'),
      lc3('Lymphs', '24', '%', 'Not Estab.'),
      lc3('Cholesterol, Total', '244', 'mg/dL', '100-199', 'H'),
      lc3('Triglycerides', '>1000', 'mg/dL', '0-149', 'H'),
      lc3('HDL Cholesterol', '38', 'mg/dL', '>39', 'L'),
      lc3('LDL Chol Calc (NIH)', '152', 'mg/dL', '0-99', 'H'),
    ],
  },
  {
    id: 'labcorp table: flag before value, "<1.0", word result',
    layout: 'labcorp_table',
    text: LCT_CHEM,
    status: 'final',
    want: [
      lt1('Glucose', '102', 'mg/dL', '65-99', 'H'),
      lt1('Sodium', '140', 'mmol/L', '134-144'),
      lt1('Potassium', '3.4', 'mmol/L', '3.5-5.2', 'L'),
      lt1('Hemoglobin A1c', '6.6', '%', '4.8-5.6', 'H', A1C),
      lt1('Vitamin D, 25-Hydroxy', '21.4', 'ng/mL', '30.0-100.0', 'L'),
      lt1('Lead, Blood (Adult)', '<1.0', 'ug/dL', '0.0-3.4'),
      lt1('HCV Ab', 'Non Reactive', '', 'Non Reactive'),
    ],
  },
  {
    id: 'labcorp table: a page break mid-table',
    layout: 'labcorp_table',
    text: LCT_PAGEBREAK,
    want: [
      lt2('WBC', '7.1', 'x10E3/uL', '3.4-10.8'),
      lt2('Hemoglobin', '10.8', 'g/dL', '11.1-15.9', 'L'),
      lt2('Hematocrit', '33.0', '%', '34.0-46.6', 'L'),
      lt2('Platelets', '301', 'x10E3/uL', '150-450'),
      lt2('Neutrophils (Absolute)', '4.2', 'x10E3/uL', '1.4-7.0'),
      lt2('Ferritin', '9', 'ng/mL', '15-150', 'L'),
    ],
  },
  {
    id: 'quest: CBC with Thousand/uL, page break mid-table, "<0.5", word result',
    layout: 'quest',
    text: QUEST_CBC_PAGEBREAK,
    status: 'final',
    want: [
      q1('WHITE BLOOD CELL COUNT', '6.8', 'Thousand/uL', '3.8-10.8'),
      q1('RED BLOOD CELL COUNT', '4.02', 'Million/uL', '3.80-5.10'),
      q1('HEMOGLOBIN', '11.4', 'g/dL', '11.7-15.5', 'L'),
      q1('PLATELET COUNT', '410', 'Thousand/uL', '140-400', 'H'),
      q1('HEMOGLOBIN A1c', '6.2', '%', '<5.7', 'H', A1C),
      q1('C-REACTIVE PROTEIN', '<0.5', 'mg/L', '<8.0'),
      q1('HEPATITIS C ANTIBODY', 'NON-REACTIVE', '', 'NON-REACTIVE'),
      q1('URIC ACID', '5.1', 'mg/dL', '2.5-7.0'),
    ],
  },
  {
    id: 'quest: corrected lipid report, "> OR =" range, name and value on two lines',
    layout: 'quest',
    text: QUEST_LIPID_CORRECTED,
    status: 'corrected',
    want: [
      q2('CHOLESTEROL, TOTAL', '241', 'mg/dL', '<200', 'H'),
      q2('HDL CHOLESTEROL', '44', 'mg/dL', '> OR = 50', 'L'),
      q2('TRIGLYCERIDES', '188', 'mg/dL', '<150', 'H'),
      // The unit column says "mg/dL (calc)"; the range is printed on the line under it.
      { kind: 'lab', name: 'LDL-CHOLESTEROL', fields: { value: '160', range: '<100', flag: 'H', date: '2026-08-20' } },
      q2('TSH', '2.10', 'mIU/L', '0.40-4.50'),
      // The corrected value, not the one it replaced.
      q2('VITAMIN D, 25-OH, TOTAL', '18', 'ng/mL', '30-100', 'L'),
    ],
  },
  {
    id: 'quest: urinalysis, word results with A flags',
    layout: 'quest',
    text: QUEST_URINE,
    status: 'final',
    want: [
      q3('COLOR', 'YELLOW', '', 'YELLOW'),
      q3('APPEARANCE', 'CLOUDY', '', 'CLEAR', 'A'),
      q3('SPECIFIC GRAVITY', '1.018', '', '1.001-1.035'),
      q3('GLUCOSE', 'NEGATIVE', '', 'NEGATIVE'),
      q3('PROTEIN', 'TRACE', '', 'NEGATIVE', 'A'),
      q3('NITRITE', 'NEGATIVE', '', 'NEGATIVE'),
    ],
  },
  {
    id: 'sonora: chemistry over a page break, "> OR =" range, word result',
    layout: 'sonora',
    text: SONORA_CHEM,
    status: 'final',
    want: [
      s1('Glucose', '105', 'mg/dL', '65-99', 'H'),
      s1('Hemoglobin A1c', '5.4', '%', '<5.7', '', A1C),
      s1('eGFR', '92', 'mL/min/1.73m2', '> OR = 60'),
      s1('Hepatitis B Surface Ag', 'Nonreactive', '', 'Nonreactive'),
      s1('Cholesterol', '182', 'mg/dL', '<200'),
      s1('Triglycerides', '74', 'mg/dL', '<150'),
    ],
  },
  {
    id: 'sonora: drug monitoring, a row broken over two lines',
    layout: 'sonora',
    text: SONORA_DRUGS,
    status: 'final',
    want: [
      s2('Opiates Screen', 'POSITIVE', 'ng/mL', '<100'),
      s2('Hydrocodone', '220', 'ng/mL', '<50', 'H'),
      s2('Oxycodone', '120', 'ng/mL', '<50', 'H'),
      s2('Benzodiazepines', 'NEGATIVE', 'ng/mL', '<100'),
      s2('Creatinine', '64.2', 'mg/dL', '> or = 20.0'),
    ],
  },
  {
    id: 'mayo: chemistry, flag word on the next line, "<6"',
    layout: 'mayo',
    text: MAYO_CHEM,
    want: [
      m1('Sodium, S', '141', 'mmol/L', '135-145', '', ['sodium']),
      m1('Potassium, S', '5.6', 'mmol/L', '3.6-5.2', 'H', ['potassium']),
      m1('Hemoglobin A1c, B', '6.8', '%', '4.0-5.6', 'H', A1C),
      m1('Troponin T, 5th Gen, P', '<6', 'ng/L', '<=10', '', ['troponin t']),
    ],
  },
  {
    id: 'mayo: CBC with x10(9)/L, a word result',
    layout: 'mayo',
    text: MAYO_CBC_QUAL,
    want: [
      m2('Leukocytes', '3.1', '× 10(9)/L', '3.4-9.6', 'L'),
      m2('Platelet Count', '212', '× 10(9)/L', '157-371'),
      m2('Hepatitis C Virus Ab Screen, S', 'Negative', '', 'Negative', '', ['hepatitis c virus ab screen']),
    ],
  },
  {
    id: 'mychart: table with the flag word last, ">=40"',
    layout: 'mychart',
    text: MYCHART_TABLE,
    want: [
      my1('Cholesterol', '212', 'mg/dL', '0 - 199', 'H'),
      my1('HDL', '61', 'mg/dL', '>=40'),
      my1('LDL Calculated', '128', 'mg/dL', '0 - 99', 'H'),
      my1('Triglycerides', '115', 'mg/dL', '0 - 149'),
    ],
  },
  {
    id: 'mychart: one test per block, HbA1c naming, a word result',
    layout: 'mychart',
    text: MYCHART_BLOCKS,
    want: [
      my2('HbA1c', '5.9', '%', '<5.7', 'H', A1C),
      my2('Urine Culture', 'No growth', '', 'No growth'),
      my2('TSH', '0.31', 'uIU/mL', '0.45 - 4.50', 'L'),
    ],
  },
  {
    id: 'labcorp: ">2000", "<0.1", previous result with *, word result',
    layout: 'labcorp',
    text: LABCORP_THYROID,
    status: 'final',
    want: [
      lc4('TSH', '0.012', 'uIU/mL', '0.450-4.500', 'L'),
      lc4('Free T4', '2.41', 'ng/dL', '0.82-1.77', 'H'),
      lc4('Vitamin B12', '>2000', 'pg/mL', '232-1245', 'H'),
      lc4('Hep C Virus Ab', 'Non Reactive', '', 'Non Reactive'),
      lc4('PSA', '<0.1', 'ng/mL', '0.0-4.0'),
    ],
  },
  {
    id: 'quest: comparators on both sides, units with words ("% of total Hgb", "mg/g creat")',
    layout: 'quest',
    text: QUEST_UNITS,
    status: 'final',
    want: [
      q4('VITAMIN B12', '>2000', 'pg/mL', '200-1100', 'H'),
      q4('ALBUMIN/CREATININE RATIO, RANDOM URINE', '4', 'mg/g creat', '<30'),
      q4('PSA, TOTAL', '<0.1', 'ng/mL', '< OR = 4.0'),
      q4('ABSOLUTE NEUTROPHILS', '1350', 'cells/uL', '1500-7800', 'L'),
      q4('GLUCOSE', '99', 'mg/dL', '65-99'),
      q4('eGFR', '58', 'mL/min/1.73m2', '> OR = 60', 'L'),
      q4('HEMOGLOBIN A1c', '5.6', '% of total Hgb', '<5.7', '', A1C),
    ],
  },
  {
    id: 'mychart: "(H)" after the value, "Critical High", ">60" value and range',
    layout: 'mychart',
    text: MYCHART_FLAGS,
    want: [
      my3('Sodium', '133', 'mmol/L', '135 - 145', 'L'),
      my3('Potassium', '5.4', 'mmol/L', '3.5 - 5.1', 'H'),
      my3('Glucose', '250', 'mg/dL', '70 - 99', 'H'),
      my3('eGFR', '>60', 'mL/min/1.73m2', '>60'),
    ],
  },
];
