/**
 * Pill-bottle label text, as the phone's text recognition (or the AI) copies it off a photo, with the
 * fields a careful person would read. Read with no AI by src/lib/snap-parse.ts parseLabelText, and by
 * the AI bottle reader (normalizeBottles on the model's JSON) when a local model is set.
 * MADE UP: patient "Rosa Test", invented Rx numbers, doctors and pharmacies' addresses.
 */
import type { Want } from './score';

export type BottleCase = { id: string; text: string; want: Want[] };

const bottle = (drug: string, fields: Record<string, string>, aliases?: string[]): Want => ({ kind: 'bottle', name: drug, aliases, fields });

export const BOTTLE_CASES: BottleCase[] = [
  {
    id: 'bottle: capitals, everything printed',
    text: `CVS pharmacy
123 MADE UP ST NOWHERE ZZ 00000
RX# 7654321-01
ROSA TEST
TAKE 1 TABLET BY MOUTH TWICE DAILY WITH MEALS
METFORMIN HCL 500MG TAB
QTY: 60   REFILLS: 3
DR. ANA EXAMPLE
FILLED 09/01/2026
DISCARD AFTER 09/01/2027`,
    want: [
      bottle('Metformin HCl', {
        strength: '500 mg',
        directions: 'TAKE 1 TABLET BY MOUTH TWICE DAILY WITH MEALS',
        rx: '7654321-01',
        quantity: '60',
        prescriber: 'Dr. Ana Example',
        filled: '2026-09-01',
        expires: '2027-09-01',
      }, ['metformin', 'metformin hydrochloride']),
    ],
  },
  {
    id: 'bottle: mixed case, short dates, "Prescriber: … MD"',
    text: `Walgreens Pharmacy #00000
Rosa Test
Atorvastatin Calcium 20 mg tablet
Take one tablet by mouth at bedtime
Rx 0123456
Qty 30
Prescriber: John Sample MD
Date Filled: 08/15/26
Use by 08/15/27`,
    want: [
      bottle('Atorvastatin Calcium', { strength: '20 mg', directions: 'Take one tablet by mouth at bedtime', rx: '0123456', quantity: '30', prescriber: 'Dr. John Sample', filled: '2026-08-15', expires: '2027-08-15' }, ['atorvastatin']),
    ],
  },
  {
    id: 'bottle: inhaler, strength per puff, month-only expiry',
    text: `ALBUTEROL HFA 90 MCG/ACT INHALER
INHALE 2 PUFFS BY MOUTH EVERY 4 HOURS AS NEEDED
Rx: 5550001
Qty: 1
Exp 03/2027
Publix Pharmacy`,
    want: [bottle('Albuterol Hfa', { strength: '90 mcg/act', rx: '5550001', quantity: '1', expires: '2027-03-31' }, ['albuterol', 'albuterol sulfate hfa'])],
  },
  {
    id: 'bottle: OCR noise, abbreviated directions',
    text: `RX 8889990
LISINOPRIL 10 MG TABS
TK 1 T PO QD
QTY 90
FILL DATE 1-15-26
Dr Kim Sample`,
    want: [bottle('Lisinopril', { strength: '10 mg', rx: '8889990', quantity: '90', filled: '2026-01-15', prescriber: 'Dr. Kim Sample' })],
  },
  {
    id: 'bottle: Spanish label',
    text: `Farmacia Ejemplo
AMOXICILINA 500 MG CAPSULAS
TOME 1 CAPSULA 3 VECES AL DIA POR 7 DIAS
Rx 4443332
Cant: 21
Surtido 10/02/2026`,
    want: [bottle('Amoxicilina', { strength: '500 mg', directions: 'TOME 1 CAPSULA 3 VECES AL DIA POR 7 DIAS', rx: '4443332', quantity: '21', filled: '2026-10-02' }, ['amoxicillin'])],
  },
  // Harder: what the phone's text recognition makes of a photo with glare (want = what the label says).
  {
    id: 'bottle: glare-garbled scan (5OO, 6O, M0UTH, 76S4321, O9/01)',
    text: `CVS pharm4cy
RX# 76S4321-01
ROSA TEST
TAKE 1 TABLET BY M0UTH TW1CE DAILY
METF0RMIN HCL 5OO MG TAB
QTY: 6O   REF|LLS: 3
DR. ANA EXAMPLE
FILLED O9/01/2026
D1SCARD AFTER O9/O1/2O27`,
    want: [bottle('Metformin HCl', { strength: '500 mg', rx: '7654321-01', quantity: '60', prescriber: 'Dr. Ana Example', filled: '2026-09-01', expires: '2027-09-01' }, ['metformin', 'metformin hydrochloride'])],
  },
  {
    id: 'bottle: glare hides the top half (no drug line until the end), extra numbers',
    text: `...ARMACY #04512  PH 555-0100
Rosa Test  DOB 05/06/1968
Take 1 capsule by mouth every morning
Qty 30   Refills 2   Days 30
Rx 3332221
Filled 11/02/2026
Omeprazole DR 20 mg capsule`,
    want: [bottle('Omeprazole Dr', { strength: '20 mg', rx: '3332221', quantity: '30', filled: '2026-11-02' }, ['omeprazole', 'omeprazole dr'])],
  },
];
