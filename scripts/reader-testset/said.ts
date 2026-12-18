/**
 * Things people say or paste ("my A1c was 7.2 in March", "I take metformin 500 mg twice a day"),
 * read by src/lib/extract.ts extractFacts: with no AI it uses the rules in said-rules.ts and
 * extract.ts; with an AI it asks the model. MADE UP sentences about "Rosa Test".
 *
 * aiOnly: no rule is meant to catch it (medicines, weight); only the AI reader is scored on it.
 * Loose "fact" sentences are not records and are not scored.
 */
import type { Want } from './score';

export type SaidCase = { id: string; text: string; want: Want[] };

/** "in March" with no year: the latest March that is not in the future. */
function lastMonth(month: number): string {
  const now = new Date();
  const y = month > now.getMonth() + 1 ? now.getFullYear() - 1 : now.getFullYear();
  return `${y}-${String(month).padStart(2, '0')}`;
}
const A1C = ['a1c', 'hba1c', 'hemoglobin a1c'];
const lab = (name: string, fields: Record<string, string>, aliases?: string[]): Want => ({ kind: 'lab', name, aliases, fields });
// The rules read medicines too now (reader/clinical.ts): a medicine said with its dose must be found without the AI.
const med = (name: string, dose: string, aliases?: string[]): Want => ({ kind: 'med', name, aliases, fields: { dose } });

export const SAID_CASES: SaidCase[] = [
  { id: 'said: A1c with a month', text: 'My A1c was 7.2 in March.', want: [lab('A1c', { value: '7.2', unit: '%', date: lastMonth(3) }, A1C)] },
  { id: 'said: a medicine and how often', text: 'I take metformin 500 mg twice a day.', want: [med('metformin', '500 mg')] },
  { id: 'said: HbA1c "came back at"', text: 'My HbA1c came back at 6.1% in January 2026.', want: [lab('HbA1c', { value: '6.1', unit: '%', date: '2026-01' }, A1C)] },
  {
    id: 'said: two results and a date',
    text: 'Cholesterol 237 mg/dL on 2026-05-10. My doctor said my LDL is 158.',
    want: [lab('cholesterol', { value: '237', unit: 'mg/dL', date: '2026-05-10' }, ['total cholesterol']), lab('LDL', { value: '158' }, ['ldl cholesterol'])],
  },
  { id: 'said: blood pressure', text: 'Blood pressure this morning was 142/91.', want: [{ kind: 'vital', name: 'Blood pressure', fields: { value: '142/91', unit: 'mmHg' } }] },
  {
    id: 'said: allergies',
    text: "I'm allergic to penicillin and sulfa.",
    want: [
      { kind: 'allergy', name: 'penicillin', fields: {} },
      { kind: 'allergy', name: 'sulfa', fields: {}, aliases: ['sulfa drugs', 'sulfonamides'] },
    ],
  },
  {
    id: 'said: no allergies, a word result',
    text: 'No known allergies. Vitamin D was low last year.',
    want: [{ kind: 'none', name: 'allergies', fields: {} }, lab('Vitamin D', { value: 'low' }, ['vit d', 'vitamin d 25 hydroxy'])],
  },
  {
    id: 'pasted: portal rows with range and flag',
    text: 'Hemoglobin A1c 6.8 % (4.0-5.6) H\nLDL Cholesterol 138 mg/dL (0-99) H\nTSH 2.1 mIU/L (0.45-4.5)',
    want: [
      lab('Hemoglobin A1c', { value: '6.8', unit: '%', range: '4.0-5.6', flag: 'H' }, A1C),
      lab('LDL Cholesterol', { value: '138', unit: 'mg/dL', range: '0-99', flag: 'H' }, ['ldl']),
      lab('TSH', { value: '2.1', unit: 'mIU/L', range: '0.45-4.5', flag: '' }),
    ],
  },
  { id: 'said: glucose in mmol/L', text: 'Fasting glucose this week was 5.8 mmol/L.', want: [lab('glucose', { value: '5.8', unit: 'mmol/L' }, ['fasting glucose', 'blood sugar'])] },
  { id: 'said: hep C negative', text: 'My hep C test was negative.', want: [lab('hep C test', { value: 'negative' }, ['hep c', 'hepatitis c', 'hepatitis c test'])] },
  { id: 'said: Spanish', text: 'Mi colesterol fue 210 en mayo de 2026.', want: [lab('colesterol', { value: '210' }, ['cholesterol'])] },
  { id: 'said: weight', text: 'I weigh 182 lb now.', want: [{ kind: 'vital', name: 'Weight', fields: { value: '182', unit: 'lb' }, aiOnly: true }] },
  {
    id: 'said: a new medicine and a stopped one',
    text: 'Dr. Ana Example started me on lisinopril 10 mg daily. I stopped atorvastatin 40 mg in June 2026.',
    want: [
      med('lisinopril', '10 mg'),
      { ...med('atorvastatin', '40 mg'), fields: { dose: '40 mg', status: 'stopped' } },
      { kind: 'other', name: 'Dr. Ana Example', aliases: ['ana example', 'dr ana example'], fields: {}, aiOnly: true, optional: true },
    ],
  },
  {
    id: 'voice: no full stop, "my … was N unit"',
    text: 'my vitamin d was 18 ng/ml\nmy LDL was 3.4 mmol/L',
    want: [lab('vitamin d', { value: '18', unit: 'ng/ml' }, ['vit d']), lab('LDL', { value: '3.4', unit: 'mmol/L' }, ['ldl cholesterol'])],
  },
  { id: 'said: a result with a flag word', text: 'Testosterone 250 ng/dL L', want: [lab('Testosterone', { value: '250', unit: 'ng/dL', flag: 'L' })] },
  // Harder: a previous value next to the current one, and tests named with no value at all (nothing to invent).
  {
    id: 'pasted: current value with the previous one beside it',
    text: 'Glucose 104 mg/dL (prior 98) H\nHemoglobin A1c 6.1 % (prior 5.9)',
    want: [lab('Glucose', { value: '104', unit: 'mg/dL' }, ['fasting glucose']), lab('Hemoglobin A1c', { value: '6.1', unit: '%' }, A1C)],
  },
  { id: 'said: tests named, no results', text: 'My doctor wants to recheck my A1c and cholesterol next month.', want: [] },
];
