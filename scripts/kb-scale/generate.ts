/**
 * Knowledge-base scale test set (graph-core.md §0e, "At scale"). EVERYTHING IS MADE UP: it takes the
 * invented test person of scripts/kb-testset (Rosa, five years of diabetes care) and multiplies her:
 *
 *   scaleKb(10)        10 copies of every one of her rows and documents, each copy moved back in time
 *                      (dates, years in the text) and with lab values nudged, so 10x the documents and
 *                      records of the same things (the same doctors and medicines, more history)
 *   exportDoc(1000)    one 1,000-page record export (about 3 MB of text, '\f' between pages)
 *   pasteDoc(5 << 20)  one 5 MB pasted text (no pages, long runs of notes and logs)
 *   addDocs(snap, n)   n new short documents (a bulk import arriving), for the incremental checks
 *
 * Deterministic (a seeded PRNG, fixed dates), so every run measures the same thing. No real names, IDs or
 * values: the names are the test set's invented ones, phone numbers are 555 numbers.
 */
import type { Row, Snapshot } from '@/lib/graph/points';
import { KB, ROSA } from '../kb-testset/generate';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY = 86_400_000;
const ISO = /^(\d{4})-(\d{2})(-(\d{2}))?/;
const shiftIso = (s: string, days: number) => {
  const m = ISO.exec(s);
  if (!m) return s;
  const t = Date.UTC(+m[1], +m[2] - 1, m[4] ? +m[4] : 1) - days * DAY;
  const d = new Date(t).toISOString();
  return (m[3] ? d.slice(0, 10) : d.slice(0, 7)) + s.slice(m[0].length);
};

/** Rosa's rows `times` over: copy 0 is the test set as it is; copy c is moved back c × 61 days. */
export function scaleKb(times: number): Snapshot {
  const out: Snapshot = {};
  const ids = new Set<string>();
  for (const [t, rows] of Object.entries(KB)) for (const r of rows ?? []) if (t !== 'people' && (r.person_id === ROSA)) ids.add(String(r.id));
  for (const [t, rows] of Object.entries(KB)) out[t] = [...(rows ?? [])];
  for (let c = 1; c < times; c++) {
    const rnd = mulberry32(1000 + c);
    const days = c * 61;
    const years = Math.floor(days / 365);
    const suf = (v: string) => (ids.has(v) ? `${v}~${c}` : v);
    for (const [t, rows] of Object.entries(KB)) {
      if (t === 'people') continue;
      for (const r of rows ?? []) {
        if (r.person_id !== ROSA) continue;
        const x = {} as Row;
        for (const [k, v] of Object.entries(r)) {
          if (k === 'id') x[k] = `${v}~${c}`;
          else if (k === 'person_id') x[k] = v;
          else if (typeof v === 'string' && (k.endsWith('_id') || k === 'id')) x[k] = suf(v);
          else if (k === 'document_ids' && typeof v === 'string') x[k] = JSON.stringify((JSON.parse(v) as string[]).map(suf));
          else if (typeof v === 'number' && (k.endsWith('_at') || k === 'at')) x[k] = v - days * DAY;
          else if (typeof v === 'string' && ISO.test(v) && /(_on|_at|date|day|period|_end|_start|visited)/.test(k)) x[k] = shiftIso(v, days);
          else if (k === 'value' && typeof v === 'number') x[k] = Math.round(v * (0.9 + rnd() * 0.2) * 10) / 10;
          else if (k === 'extracted_text' && typeof v === 'string') x[k] = years ? v.replace(/\b(20[12]\d)\b/g, (y) => String(+y - years)) : v;
          else x[k] = v;
        }
        out[t].push(x);
      }
    }
  }
  return out;
}

const MEDS = ['metformin 1000 mg', 'losartan 50 mg', 'atorvastatin 40 mg', 'insulin glargine 20 units', 'aspirin 81 mg', 'sitagliptin 100 mg', 'lisinopril 20 mg', 'vitamin D3 2000 IU'];
const LABS: [string, number, number, string][] = [
  ['HEMOGLOBIN A1C', 6.2, 9.1, '%'],
  ['GLUCOSE', 88, 190, 'mg/dL'],
  ['LDL CHOLESTEROL', 70, 165, 'mg/dL'],
  ['CREATININE', 0.7, 1.2, 'mg/dL'],
  ['EGFR', 68, 98, 'mL/min/1.73m2'],
  ['POTASSIUM', 3.6, 5.1, 'mmol/L'],
  ['TSH', 0.8, 3.9, 'uIU/mL'],
];
const NOTES = [
  'Patient reports good adherence to medicines. No low blood sugar episodes. Feet checked, no sores.',
  'Blood pressure at home mostly in the 120s over 70s. Walking 30 minutes most days.',
  'Discussed diet, fewer sugary drinks. Will recheck labs in three months.',
  'Eye exam up to date. No diabetic retinopathy seen. Return in one year.',
  'Refills sent to the mail-order pharmacy. Ninety day supply.',
  'Flu vaccine given today, left arm, no reaction.',
  'Mild cough for one week, no fever. Lungs clear. Rest and fluids.',
];
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const us = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;

/** A long record export: `pages` pages of dated entries (labs, medicines, notes), '\f' between pages. */
export function exportText(pages: number, seed = 7): string {
  const rnd = mulberry32(seed);
  const out: string[] = [];
  let t = Date.UTC(2001, 0, 3);
  for (let p = 1; p <= pages; p++) {
    const lines = [`MADE-UP HEALTH SYSTEM RECORD EXPORT (TEST DATA)          Page ${p} of ${pages}`, 'Patient: TEST, ROSA   DOB: 01/01/1972', ''];
    while (lines.join('\n').length < 2900) {
      t += Math.floor(rnd() * 6 + 1) * DAY;
      const d = us(iso(t));
      const k = rnd();
      if (k < 0.45) {
        const [n, lo, hi, u] = LABS[Math.floor(rnd() * LABS.length)];
        const v = lo + rnd() * (hi - lo);
        lines.push(`${d}  LAB  ${n.padEnd(18)} ${v.toFixed(hi < 20 ? 1 : 0).padStart(6)} ${u}   Ordering: BRENNAN,HAROLD`);
      } else if (k < 0.7) {
        lines.push(`${d}  MED  ${MEDS[Math.floor(rnd() * MEDS.length)]} by mouth daily  Qty 90  Refills 3  Status: ACTIVE`);
      } else {
        lines.push(`${d}  NOTE  PRIMARY CARE`, `   ${NOTES[Math.floor(rnd() * NOTES.length)]}`, '');
      }
    }
    out.push(lines.join('\n'));
  }
  return out.join('\n\f');
}

/** A pasted text of about `bytes` characters: home logs and notes, no pages. */
export function pasteText(bytes: number, seed = 11): string {
  const rnd = mulberry32(seed);
  const out: string[] = [];
  let n = 0;
  let t = Date.UTC(2010, 0, 1);
  while (n < bytes) {
    t += DAY;
    const d = iso(t);
    const l =
      rnd() < 0.5
        ? `${d} fasting sugar ${Math.floor(90 + rnd() * 90)} after breakfast ${Math.floor(120 + rnd() * 100)} took metformin and losartan bp ${Math.floor(115 + rnd() * 30)}/${Math.floor(70 + rnd() * 20)}`
        : `${d} ${NOTES[Math.floor(rnd() * NOTES.length)]}`;
    out.push(l);
    n += l.length + 1;
  }
  return out.join('\n');
}

const docRow = (id: string, day: string, text: string, o: { kind: string; subkind: string; title: string }): Row => ({
  id,
  person_id: ROSA,
  kind: o.kind,
  subkind: o.subkind,
  title: o.title,
  extracted_text: text,
  file_path: `test/${id}`,
  keep_file: 0,
  origin: 'files',
  source: 'other',
  status: 'confirmed',
  received_at: Date.parse(day),
  created_at: Date.parse(day),
  updated_at: Date.parse(day),
});

/** A copy of the snapshot with one more document. */
export function withDoc(snap: Snapshot, row: Row): Snapshot {
  return { ...snap, documents: [...(snap.documents ?? []), row] };
}
export const exportDoc = (pages = 1000) => docRow('doc-scale-export', '2026-11-30', exportText(pages), { kind: 'other', subkind: 'pdf', title: 'Health system record export (test)' });
export const pasteDoc = (bytes = 5 << 20) => docRow('doc-scale-paste', '2026-12-01', pasteText(bytes), { kind: 'other', subkind: 'paste', title: 'Pasted home log (test)' });

/** `n` new short documents arriving at once (a bulk import), each a visit note or a lab page. */
export function addDocs(snap: Snapshot, n: number, tag = 'new'): Snapshot {
  const rnd = mulberry32(99 + n);
  const rows: Row[] = [];
  for (let i = 0; i < n; i++) {
    const day = iso(Date.UTC(2026, 11, 1) + i * DAY);
    const text =
      i % 2
        ? `VISIT NOTE ${us(day)}\nDr. Anita Patel\n${NOTES[i % NOTES.length]}\nContinue metformin 1000 mg twice daily and losartan 50 mg daily.`
        : `LAB REPORT ${us(day)}\nHEMOGLOBIN A1C ${(6 + rnd() * 2).toFixed(1)} %\nGLUCOSE ${Math.floor(90 + rnd() * 60)} mg/dL\nLDL CHOLESTEROL ${Math.floor(70 + rnd() * 60)} mg/dL`;
    rows.push(docRow(`doc-${tag}-${i}`, day, text, { kind: i % 2 ? 'visit_notes' : 'lab_report', subkind: i % 2 ? 'visit_notes' : 'lab_report', title: i % 2 ? `Visit note ${us(day)}` : `Lab report ${us(day)}` }));
  }
  return { ...snap, documents: [...(snap.documents ?? []), ...rows] };
}
