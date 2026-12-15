/**
 * What kind of file was picked, and whether its words look like a health paper. Pure (bun tests).
 */
import type { ImportKind } from './store';

/** From the name, the MIME type and the first bytes (a PDF or a zip says what it is in its first bytes). */
export function importKind(name: string, mime?: string | null, head?: Uint8Array | null): ImportKind {
  const n = (name || '').toLowerCase();
  const m = (mime || '').toLowerCase();
  const b = head ?? new Uint8Array(0);
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf';
  if (m === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (n.endsWith('.docx') || m.includes('wordprocessingml')) return 'docx';
  if (n.endsWith('.doc') || m === 'application/msword') return 'doc';
  if (m.startsWith('image/') || /\.(jpe?g|png|heic|heif|webp|gif|tiff?)$/.test(n)) return 'photo';
  if (n.endsWith('.json') || m.includes('json')) return 'json';
  if (b[0] === 0x50 && b[1] === 0x4b) return n.endsWith('.zip') ? 'other' : 'docx';
  if (m.startsWith('text/') || /\.(txt|text|csv|tsv|md|xml|html?|rtf|log|ccd|ccda|hl7)$/.test(n)) return 'text';
  if (b[0] === 0x7b || b[0] === 0x5b) return 'json';
  return 'other';
}

/** The MIME types the many-files picker offers. */
export const PICK_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'application/json',
  'application/fhir+json',
  'text/plain',
  'text/*',
  'image/*',
];

// Words found on almost any health paper, in English, Spanish and Haitian Creole. Generous on purpose:
// a file is turned away only when NONE of these appear in it.
const HEALTH_RE = new RegExp(
  '\\b(' +
    [
      'patient', 'doctor', 'dr\\.?', 'md', 'nurse', 'clinic', 'hospital', 'pharmacy', 'medic\\w*', 'health\\w*', 'lab', 'labs', 'laboratory', 'test', 'tests',
      'result\\w*', 'blood', 'urine', 'diagnos\\w*', 'visit', 'appointment', 'prescri\\w*', 'rx', 'mg', 'mcg', 'ml', 'dose', 'tablet\\w*', 'capsule\\w*',
      'refill\\w*', 'allerg\\w*', 'vaccin\\w*', 'immuniz\\w*', 'insurance', 'medicaid', 'medicare', 'claim', 'copay', 'deductible', 'symptom\\w*',
      'condition\\w*', 'surgery', 'procedure', 'x-ray', 'mri', 'ct', 'scan', 'specimen', 'reference', 'range', 'glucose', 'a1c', 'cholesterol',
      'pressure', 'pulse', 'weight', 'discharge', 'referral', 'provider', 'npi', 'icd', 'cpt', 'loinc', 'fhir', 'va', 'veteran\\w*',
      'paciente', 'm[eé]dic\\w*', 'cl[ií]nica', 'farmacia', 'receta', 'resultado\\w*', 'sangre', 'cita', 'seguro', 'salud', 'vacuna\\w*',
      'pasyan', 'dokt[eè]', 'lopital', 'famasi', 'medikaman', 'sante', 'rezilta', 'tès', 'san',
    ].join('|') +
    ')\\b',
  'i',
);

/** True when the text has at least one health word. */
export const looksHealth = (text: string) => HEALTH_RE.test(text);

/** Letters or digits in a text, stopping at `enough`. */
export function wordChars(text: string, enough = 20): number {
  let n = 0;
  for (let i = 0; i < text.length && n < enough; i++) {
    const c = text.charCodeAt(i);
    if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c > 191) n++;
  }
  return n;
}

/** "12.4 MB" */
export function sizeWords(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 ** 2).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
