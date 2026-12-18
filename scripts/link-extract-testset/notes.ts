/**
 * Synthetic visit notes with known links, for relation extraction (graph-db-v3.md §6c, lane WP7c).
 * EVERYTHING IS MADE UP: invented doctors, no real person, no real record.
 *
 * Each note lists the things named in it (what the passage's mentions would give) and:
 *   want  links the note states (needed for recall);
 *   ok    links that are fair readings but not required (never counted wrong);
 * anything else the extractor keeps counts as a false link. 'note' is the note itself ("this visit").
 * Covers negations ("not for", "did not start", "stopped last year", "not needed"), Spanish, and a private note.
 */
import type { NoteThing } from '@/lib/health-graph/extract-links';

export type L = [string, string, string];
export type TestNote = { id: string; text: string; things: NoteThing[]; want: L[]; ok?: L[]; sensitive?: boolean; lang?: 'en' | 'es' };

const med = (key: string, name: string, ...names: string[]): NoteThing => ({ key: `med:${key}`, kind: 'medicine', name, names: [name, ...names] });
const cond = (key: string, name: string, ...names: string[]): NoteThing => ({ key: `condition:${key}`, kind: 'condition', name, names: [name, ...names] });
const sym = (key: string, name: string, ...names: string[]): NoteThing => ({ key: `symptom:${key}`, kind: 'symptom', name, names: [name, ...names] });
const test = (key: string, name: string, ...names: string[]): NoteThing => ({ key: `lab:${key}`, kind: 'lab_test', name, names: [name, ...names] });
const proc = (key: string, name: string, ...names: string[]): NoteThing => ({ key: `proc:${key}`, kind: 'procedure', name, names: [name, ...names] });
const doc = (key: string, name: string, ...names: string[]): NoteThing => ({ key: `doctor:${key}`, kind: 'doctor', name, names: [name, ...names] });

const METFORMIN = med('metformin', 'metformin', 'metformina');
const T2D = cond('2 diabetes type', 'type 2 diabetes', 'diabetes', 'diabetes tipo 2');
const A1C = test('hemoglobin-a1c', 'A1c', 'hemoglobin A1c', 'hemoglobina A1c', 'HbA1c');
const LISINOPRIL = med('lisinopril', 'lisinopril');
const HBP = cond('blood high pressure', 'high blood pressure', 'hypertension', 'presion alta');

export const NOTES: TestNote[] = [
  {
    id: 'n01-start-metformin',
    text: 'Visit 03/04/2025. Type 2 diabetes, A1c 8.1%. Started metformin 500 mg twice daily for diabetes. Recheck A1c in 3 months.',
    things: [METFORMIN, T2D, A1C],
    want: [['med:metformin', 'for', T2D.key], ['med:metformin', 'started at', 'note'], ['note', 'ordered', A1C.key]],
  },
  {
    id: 'n02-start-lisinopril',
    text: 'Blood pressure 152/94 today. Lisinopril 10 mg started for high blood pressure. BMP ordered to check kidney function and potassium.',
    things: [LISINOPRIL, HBP, test('basic-metabolic-panel', 'BMP', 'basic metabolic panel')],
    want: [['med:lisinopril', 'for', HBP.key], ['med:lisinopril', 'started at', 'note'], ['note', 'ordered', 'lab:basic-metabolic-panel']],
  },
  {
    id: 'n03-cough-switch',
    text: 'Dry cough for 2 months since starting lisinopril. Stopped lisinopril because of the cough. Switched to losartan 50 mg daily.',
    things: [LISINOPRIL, med('losartan', 'losartan'), sym('cough', 'cough', 'dry cough')],
    want: [['med:lisinopril', 'stopped at', 'note'], ['med:lisinopril', 'stopped because', 'symptom:cough'], ['med:losartan', 'started at', 'note']],
    ok: [['symptom:cough', 'side effect of', 'med:lisinopril'], ['med:lisinopril', 'switched to', 'med:losartan']],
  },
  {
    id: 'n04-not-for-weight',
    text: 'She asked about metformin for weight loss. Metformin is not for weight loss and we did not start it. Continue atorvastatin 40 mg for high cholesterol.',
    things: [METFORMIN, sym('loss weight', 'weight loss'), med('atorvastatin', 'atorvastatin'), cond('cholesterol high', 'high cholesterol', 'hyperlipidemia')],
    want: [['med:atorvastatin', 'for', 'condition:cholesterol high']],
  },
  {
    id: 'n05-es-glargina',
    lang: 'es',
    text: 'Consulta 12/05/2025. Diabetes tipo 2 sin control. Se inició insulina glargina 10 unidades por la noche para la diabetes. Se ordenó hemoglobina A1c.',
    things: [med('insulin glargine', 'insulin glargine', 'insulina glargina', 'glargina'), T2D, A1C],
    want: [['med:insulin glargine', 'for', T2D.key], ['med:insulin glargine', 'started at', 'note'], ['note', 'ordered', A1C.key]],
  },
  {
    id: 'n06-es-diarrea',
    lang: 'es',
    text: 'Se suspendió la metformina por diarrea. No se inició sitagliptina.',
    things: [METFORMIN, sym('diarrhea', 'diarrhea', 'diarrea'), med('sitagliptin', 'sitagliptin', 'sitagliptina')],
    want: [['med:metformin', 'stopped at', 'note'], ['med:metformin', 'stopped because', 'symptom:diarrhea']],
    ok: [['symptom:diarrhea', 'side effect of', 'med:metformin']],
  },
  {
    id: 'n07-referral-eye',
    text: 'Retinopathy seen on retinal photos. Referred to Dr. Ilona Vasquez, ophthalmology, for a dilated eye exam.',
    things: [cond('retinopathy', 'retinopathy', 'diabetic retinopathy'), doc('ilona vasquez', 'Dr. Ilona Vasquez', 'Dr. Vasquez', 'Ilona Vasquez')],
    want: [['note', 'referred to', 'doctor:ilona vasquez']],
  },
  {
    id: 'n08-knee',
    text: 'Right knee pain for three weeks. Take naproxen 500 mg as needed for knee pain. X-ray of the right knee ordered.',
    things: [med('naproxen', 'naproxen'), sym('knee pain', 'knee pain'), proc('knee x-ray', 'knee x-ray', 'x-ray of the right knee', 'X-ray')],
    want: [['med:naproxen', 'for', 'symptom:knee pain'], ['note', 'ordered', 'proc:knee x-ray']],
    ok: [['med:naproxen', 'started at', 'note']],
  },
  {
    id: 'n09-no-changes',
    text: 'Reviewed home sugar log. Fasting sugars 110 to 140. No changes today. Continue metformin and lisinopril.',
    things: [METFORMIN, LISINOPRIL],
    want: [],
  },
  {
    id: 'n10-stopped-last-year',
    text: 'Aspirin 81 mg was stopped by cardiology last year. Her mother had heart disease.',
    things: [med('aspirin', 'aspirin', 'Aspirin 81 mg'), { key: 'fhx:heart disease', kind: 'family_history', name: 'heart disease', names: ['heart disease'] }],
    want: [],
  },
  {
    id: 'n11-thyroid',
    text: 'Low thyroid on last labs. Levothyroxine 50 mcg started this visit. TSH to be checked in 6 weeks.',
    things: [med('levothyroxine', 'levothyroxine'), cond('hypothyroidism', 'hypothyroidism', 'low thyroid'), test('tsh', 'TSH', 'thyroid stimulating hormone')],
    want: [['med:levothyroxine', 'started at', 'note'], ['note', 'ordered', 'lab:tsh']],
    ok: [['med:levothyroxine', 'for', 'condition:hypothyroidism']],
  },
  {
    id: 'n12-asthma',
    text: 'Asthma flare after a cold. Albuterol inhaler as needed for wheezing. Started fluticasone 44 mcg two puffs twice a day to prevent attacks.',
    things: [med('albuterol', 'albuterol', 'albuterol inhaler'), sym('wheezing', 'wheezing'), med('fluticasone', 'fluticasone'), cond('asthma', 'asthma')],
    want: [['med:albuterol', 'for', 'symptom:wheezing'], ['med:fluticasone', 'started at', 'note']],
    ok: [['med:fluticasone', 'for', 'condition:asthma'], ['med:albuterol', 'for', 'condition:asthma']],
  },
  {
    id: 'n13-es-cardio',
    lang: 'es',
    text: 'Dolor de pecho al caminar. Se refirió a la Dra. Mara Quintel, cardiología. Se pidió un electrocardiograma.',
    things: [sym('chest pain', 'chest pain', 'dolor de pecho'), doc('mara quintel', 'Dra. Mara Quintel', 'Mara Quintel', 'Dr. Quintel'), proc('ecg', 'ECG', 'electrocardiograma', 'EKG', 'electrocardiogram')],
    want: [['note', 'referred to', 'doctor:mara quintel'], ['note', 'ordered', 'proc:ecg']],
  },
  {
    id: 'n14-not-needed',
    text: 'Lipid panel not needed today; it was done in March. LDL 98.',
    things: [test('lipid-panel', 'lipid panel'), test('ldl', 'LDL', 'LDL cholesterol')],
    want: [],
  },
  {
    id: 'n15-gabapentin',
    text: 'Gabapentin was stopped because it made her dizzy. Started duloxetine 30 mg for nerve pain in the feet.',
    things: [med('gabapentin', 'gabapentin'), sym('dizziness', 'dizziness', 'dizzy'), med('duloxetine', 'duloxetine'), sym('nerve pain', 'nerve pain', 'neuropathy')],
    want: [['med:gabapentin', 'stopped at', 'note'], ['med:gabapentin', 'stopped because', 'symptom:dizziness'], ['med:duloxetine', 'started at', 'note'], ['med:duloxetine', 'for', 'symptom:nerve pain']],
    ok: [['symptom:dizziness', 'side effect of', 'med:gabapentin'], ['med:gabapentin', 'switched to', 'med:duloxetine']],
  },
  {
    id: 'n16-declined',
    text: 'Patient declined the flu shot. Will consider starting atorvastatin next visit.',
    things: [{ key: 'vx:flu', kind: 'vaccine', name: 'flu shot', names: ['flu shot', 'influenza vaccine'] }, med('atorvastatin', 'atorvastatin')],
    want: [],
  },
  {
    id: 'n17-heartburn',
    text: 'Omeprazole 20 mg daily for heartburn, continue. Ordered H. pylori breath test.',
    things: [med('omeprazole', 'omeprazole'), sym('heartburn', 'heartburn'), test('h-pylori-breath', 'H. pylori breath test', 'breath test')],
    want: [['med:omeprazole', 'for', 'symptom:heartburn'], ['note', 'ordered', 'lab:h-pylori-breath']],
  },
  {
    id: 'n18-es-presion',
    lang: 'es',
    text: 'Presión alta. Losartán 50 mg para la presión alta, continuar. No es necesario repetir el panel metabólico.',
    things: [med('losartan', 'losartan', 'losartán'), HBP, test('basic-metabolic-panel', 'panel metabólico', 'BMP')],
    want: [['med:losartan', 'for', HBP.key]],
  },
  {
    id: 'n19-private',
    sensitive: true,
    text: 'PrEP started today: Descovy one tablet daily. HIV test ordered, repeat in 3 months.',
    things: [{ key: 'med:descovy', kind: 'medicine', name: 'Descovy', names: ['Descovy', 'PrEP'], sensitive: true }, { key: 'lab:hiv', kind: 'lab_test', name: 'HIV test', names: ['HIV test', 'HIV'], sensitive: true }],
    want: [['med:descovy', 'started at', 'note'], ['note', 'ordered', 'lab:hiv']],
  },
];
