/**
 * Checks for reading scanned reports on the phone (src/lib/ocr-layout.ts and the Labcorp reader).
 * Run: bun scripts/ocr-selftest.ts
 *
 * scripts/fixtures/ocr-labcorp-scan.json is what Apple Vision (the same calls as
 * modules/lab-ocr/ios) returned for a picture-only PDF of the SYNTHETIC Labcorp fixture in
 * lab-parse-selftest.ts: a made-up patient and made-up values. Never put a real report here.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
(require('bun:test') as { mock: { module: (id: string, f: () => unknown) => void } }).mock.module('@/lib/store', () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
const { ocrClean, ocrRows, ocrText } = require('@/lib/ocr-layout') as typeof import('@/lib/ocr-layout');
const { parseLabcorp } = require('@/lib/lab-parse-labcorp') as typeof import('@/lib/lab-parse-labcorp');
const scan = require('./fixtures/ocr-labcorp-scan.json') as import('@/lib/ocr-layout').OcrBox[][];

let failed = 0;
let passed = 0;
function check(name: string, ok: unknown, detail?: unknown) {
  if (ok) passed++;
  else {
    failed++;
    console.error(`✗ ${name}`, detail === undefined ? '' : `\n  ${JSON.stringify(detail)}`);
  }
}
const box = (text: string, x: number, y: number, w = 0.1, h = 0.012) => ({ text, x, y, w, h });

// Rows: same height → one row, left to right; slightly crooked pieces still join.
const rows = ocrRows([box('6.2 5.9', 0.33, 0.2), box('WBC', 0.05, 0.201), box('3.4-10.8', 0.8, 0.203), box('Hemoglobin', 0.05, 0.22)]);
check('rows group by height', rows.length === 2 && rows[0].map((b) => b.text).join('|') === 'WBC|6.2 5.9|3.4-10.8', rows);
check('empty input', ocrRows([]).length === 0 && ocrText([]) === '');

// A table row is written like the PDF reader writes it: name, lab code, values.
const trimmed = (t: string) => t.split('\n').map((l) => l.trim()).join('\n');
const t1 = trimmed(ocrText([[box('Glucose', 0.05, 0.3), box('01', 0.28, 0.3, 0.02), box('112 High 101* 10/16/2020', 0.31, 0.3, 0.3), box('mg/dL', 0.68, 0.3), box('70-99', 0.8, 0.3)]]));
check('row with code', t1 === 'Glucose\n01\n112 High 101* 10/16/2020 mg/dL 70-99', t1);
const t2 = trimmed(ocrText([[box('Glucose 01', 0.05, 0.3, 0.25), box('112', 0.33, 0.3)]]));
check('name and code read as one piece', t2 === 'Glucose\n01\n112', t2);
const t3 = trimmed(ocrText([[box('Date Collected:', 0.05, 0.1, 0.15), box('03/04/2024', 0.21, 0.1)]]));
const t3i = ocrText([[box('Date Collected:', 0.1, 0.1, 0.15), box('03/04/2024', 0.3, 0.1)]]);
check('a line keeps its left edge as spaces (one per 2% of the page)', t3i.startsWith('     Date'), t3i);
check('a label line stays one line', t3 === 'Date Collected: 03/04/2024', t3);
const t4 = ocrText([[box('Please Note:', 0.05, 0.1, 0.15), box('Prediabetes: 5.7 - 6.4', 0.5, 0.1, 0.3)]]);
check('a note stays one line', !t4.includes('\n'), t4);

// Look-alike letters and unit misreads.
check('cyrillic E in a unit', ocrClean('x10Е3/uL') === 'x10E3/uL', ocrClean('x10Е3/uL'));
check('raised Labcorp code read as °1', ocrClean('Specific Gravity °1') === 'Specific Gravity 01', ocrClean('Specific Gravity °1'));
check('times sign', ocrClean('×10E3/uL') === 'x10E3/uL', ocrClean('×10E3/uL'));
check('ulU/mL', ocrClean('2.100 ulU/mL') === '2.100 uIU/mL', ocrClean('2.100 ulU/mL'));
check('Russian words untouched', ocrClean('Тест') === 'Тест', ocrClean('Тест'));
// Misreads measured on synthetic lab photos (scripts/lab-photo-bench-selftest.ts).
check('mg/aL → mg/dL', ocrClean('65-99 mg/aL') === '65-99 mg/dL', ocrClean('65-99 mg/aL'));
check('mmoI/L → mmol/L', ocrClean('mmoI/L') === 'mmol/L' && ocrClean('mmoV/L') === 'mmol/L', [ocrClean('mmoI/L'), ocrClean('mmoV/L')]);
check('TU/L → IU/L', ocrClean('48 TU/L') === '48 IU/L', ocrClean('48 TU/L'));
check('stray letters after a number or unit', ocrClean('20-32ł') === '20-32' && ocrClean('mg/dłął') === 'mg/dL', [ocrClean('20-32ł'), ocrClean('mg/dłął')]);
check('Polish words untouched', ocrClean('Łódź') === 'Łódź', ocrClean('Łódź'));
{
  // A page photographed at a tilt: each result stays on its own test's line.
  const s = 0.05;
  const box = (text: string, x: number, y: number, w = 0.08) => ({ text, x, y: y + s * (x + w / 2), w, h: 0.012 });
  const tilted = ['GLUCOSE', 'SODIUM', 'POTASSIUM', 'CHLORIDE', 'CALCIUM'].flatMap((n, i) => [box(n, 0.1, 0.3 + i * 0.02, 0.12), box(String(90 + i), 0.45, 0.3 + i * 0.02, 0.03), box('65-99 mg/dL', 0.65, 0.3 + i * 0.02, 0.1)]);
  const rows = ocrRows(tilted);
  check('tilted page: rows kept together', rows.length === 5 && rows.every((r, i) => r.length === 3 && r[1].text === String(90 + i)), rows.map((r) => r.map((b) => b.text).join(' ')));
}

// The reader takes a name followed by values when OCR missed the lab code, without inventing one.
const noCode = parseLabcorp(`TESTER, PAT DOB: 01/02/1970 Patient Report
Patient ID: 000111222 Age: 55
Specimen ID: 000-000-0000-0 Sex: Male Ordering Physician: J SAMPLE
Date Collected: 03/04/2024 Date Received: 03/04/2024 Date Reported: 03/05/2024
Date Collected: 03/04/2024
Lipid Panel
Test Current Result and Flag Previous Result and Date Units Reference Interval
Cholesterol, Total
210 High 190 10/16/2020 mg/dL 100-199
Performing Labs
01: XX - Labcorp Sampletown`);
const chol = noCode?.rows.find((r) => r.name === 'Cholesterol, Total');
check('name then values, no code', chol?.value === '210' && chol.flag === 'H' && chol.range === '100-199' && !chol.labCode && !chol.calculated, noCode?.rows);

// The real Vision output for the synthetic scan.
const text = ocrText(scan);
const p = parseLabcorp(text);
check('scan: Labcorp found', !!p && p.confidence >= 1, p?.confidence);
check('scan: date', p?.meta.collected === '2024-03-04', p?.meta);
check('scan: at least 19 of 22 results', (p?.rows.length ?? 0) >= 19, p?.rows.length);
const v = (n: string) => p?.rows.find((r) => r.name === n);
check('scan: Vitamin D low', v('Vitamin D, 25-Hydroxy')?.value === '24.0' && v('Vitamin D, 25-Hydroxy')?.flag === 'L', v('Vitamin D, 25-Hydroxy'));
check('scan: ALT high', v('ALT (SGPT)')?.value === '48' && v('ALT (SGPT)')?.unit === 'IU/L', v('ALT (SGPT)'));
check('scan: TSH unit fixed', v('TSH')?.unit === 'uIU/mL', v('TSH'));
check('scan: no invented lab codes', (p?.rows ?? []).every((r) => !r.labCode || /^\d{2}$/.test(r.labCode)));

console.log(failed ? `✗ OCR self-test: ${passed} passed, ${failed} failed` : `✓ OCR self-test: ${passed} passed, 0 failed`);
if (failed) process.exit(1);
