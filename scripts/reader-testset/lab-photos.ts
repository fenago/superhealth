/**
 * Harder lab inputs: the text the phone's text recognition (ocr.ts) gives for PHOTOS of lab pages, and
 * layouts no layout reader knows. Read by the rules (reader/labs.ts readLabRules: a known layout, else
 * row by row) and, with a local model, by the AI and the cross-check (scripts/reader-bench-selftest.ts).
 *
 * `want` is what a careful person would copy off the PAPER (the true values), not the scan's slips:
 * a scan's "l3l" is 131. MADE UP: patient "Rosa Test", every value and clinic invented.
 */
import { LAB_CASES } from './lab-reports';
import type { Want } from './score';

export type PhotoCase = { id: string; text: string; want: Want[]; note: string };

const lab = (date: string) => (name: string, value: string, unit: string, range: string, flag = '', aliases?: string[]): Want => ({
  kind: 'lab',
  name,
  aliases,
  fields: { value, unit, range, flag, date },
});
const A1C = ['hba1c', 'hemoglobin a1c', 'a1c', 'glycohemoglobin'];

/** The Labcorp CMP page, photographed: numbers with the usual slips (l for 1, O for 0, a decimal comma). */
const labcorpCmp = LAB_CASES[0];
const SCANNED_LABCORP = labcorpCmp.text
  .replace('131 High 118', 'l3l High 118')
  .replace('1.02 High mg/dL', '1.O2 High mg/dL')
  .replace('9.4 mg/dL 8.7-10.3', '9,4 mg/dL 8.7-10.3')
  .replace('101 mmol/L 96-106', '1Ol mmol/L 96-106')
  .replace('22 IU/L 0-32', '22 IU/L O-32');

const c2 = lab('2026-10-02');
const CLINIC_UNKNOWN = `SUNRISE COMMUNITY CLINIC - LABORATORY
Patient: TEST, ROSA        DOB 05/06/1968
Collected 10/02/2026 08:10     Reported 10/02/2026 14:22
TEST                 RESULT   FLAG  UNITS     REF RANGE
Gluc0se, fasting      l12      H    mg/dL     70-99
Hemoglobin A1c        6.9      H    %         4.0-5.6
Creatinine            0.88          mg/dL     0.50-1.10
Potassium             4,1           mmol/L    3.5-5.1
TSH                   2.31          uIU/mL    0.45-4.50
Vitamin B12           l85      L    pg/mL     200-900
Results reviewed by A. Example, MD`;

const c3 = lab('2026-10-20');
const COLUMNS_SPLIT = `RIVERBEND HEALTH LAB
Collected: 10/20/2026
BASIC METABOLIC PANEL
Test
Glucose
Sodium
Potassium
Chloride
Calcium
Result
95
141
3.2 L
104
9.1
Units
mg/dL
mmol/L
mmol/L
mmol/L
mg/dL
Reference
65-99
134-144
3.5-5.2
96-106
8.7-10.3`;

const c4 = lab('2026-11-03');
const DISCHARGE_PIPES = `DISCHARGE SUMMARY - LABS
Collected: 11/03/2026 06:00
Na 138 (135-145) | K 3.2 L (3.5-5.0) | Cr 1.4 H (0.6-1.2)
Hgb 10.9 L (12.0-16.0) | Plt 212 (150-400) | WBC 8.4 (4.0-11.0)
Plan: recheck potassium in 1 week.`;

const c5 = lab('2026-11-12');
const TWO_COLUMN_PAGE = `OAKVIEW FAMILY MEDICINE - LAB SUMMARY
Date collected: 11/12/2026
Glucose 95 mg/dL 65-99          TSH 1.9 uIU/mL 0.45-4.50
LDL Cholesterol 162 H mg/dL 0-99          HDL Cholesterol 41 mg/dL >39
Triglycerides 188 H mg/dL 0-149          Vitamin D, 25-OH 18 L ng/mL 30-100`;

export const PHOTO_CASES: PhotoCase[] = [
  {
    id: 'photo: Labcorp page, scan slips in numbers (l3l, 1.O2, 9,4, 1Ol, O-32)',
    note: 'known layout, messy OCR',
    text: SCANNED_LABCORP,
    want: labcorpCmp.want,
  },
  {
    id: 'photo: clinic layout no reader knows, scan slips (Gluc0se, l12, 4,1, l85)',
    note: 'unknown layout + messy OCR',
    text: CLINIC_UNKNOWN,
    want: [
      c2('Glucose, fasting', '112', 'mg/dL', '70-99', 'H', ['glucose', 'fasting glucose', 'gluc0se fasting']),
      c2('Hemoglobin A1c', '6.9', '%', '4.0-5.6', 'H', A1C),
      c2('Creatinine', '0.88', 'mg/dL', '0.50-1.10'),
      c2('Potassium', '4.1', 'mmol/L', '3.5-5.1'),
      c2('TSH', '2.31', 'uIU/mL', '0.45-4.50'),
      c2('Vitamin B12', '185', 'pg/mL', '200-900', 'L', ['b12']),
    ],
  },
  {
    id: 'photo: columns read one after another (names, then results, then units)',
    note: 'rotated / split columns',
    text: COLUMNS_SPLIT,
    want: [
      c3('Glucose', '95', 'mg/dL', '65-99'),
      c3('Sodium', '141', 'mmol/L', '134-144'),
      c3('Potassium', '3.2', 'mmol/L', '3.5-5.2', 'L'),
      c3('Chloride', '104', 'mmol/L', '96-106'),
      c3('Calcium', '9.1', 'mg/dL', '8.7-10.3'),
    ],
  },
  {
    id: 'discharge note: short names, several results per line, no units',
    note: 'layout the rules do not know',
    text: DISCHARGE_PIPES,
    want: [
      c4('Na', '138', '', '135-145', '', ['sodium']),
      c4('K', '3.2', '', '3.5-5.0', 'L', ['potassium']),
      c4('Cr', '1.4', '', '0.6-1.2', 'H', ['creatinine']),
      c4('Hgb', '10.9', '', '12.0-16.0', 'L', ['hemoglobin']),
      c4('Plt', '212', '', '150-400', '', ['platelets', 'platelet count']),
      c4('WBC', '8.4', '', '4.0-11.0', '', ['white blood cell count']),
    ],
  },
  {
    id: 'photo: a two-column page (two tests on each line)',
    note: 'split columns',
    text: TWO_COLUMN_PAGE,
    want: [
      c5('Glucose', '95', 'mg/dL', '65-99'),
      c5('TSH', '1.9', 'uIU/mL', '0.45-4.50'),
      c5('LDL Cholesterol', '162', 'mg/dL', '0-99', 'H', ['ldl']),
      c5('HDL Cholesterol', '41', 'mg/dL', '>39', '', ['hdl']),
      c5('Triglycerides', '188', 'mg/dL', '0-149', 'H'),
      c5('Vitamin D, 25-OH', '18', 'ng/mL', '30-100', 'L', ['vitamin d', 'vitamin d 25 hydroxy', 'vitamin d 25 oh']),
    ],
  },
];
