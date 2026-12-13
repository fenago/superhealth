import type { Found } from '@/lib/extract';
import { isLooseCategory } from '@/lib/care-parse';
import { matchLabTest } from '@/lib/lab-name';

/**
 * The fact editor's model (components/fact-editor.tsx): which fields each kind has, and how a found
 * item, an "I noticed" suggestion or a saved row maps to and from the editor. Pure except the savers
 * at the bottom, which go through the repo and keep what the source said in provenance
 * (extractor 'edited-by-person').
 */
export type FactKind = 'medicine' | 'lab' | 'allergy' | 'condition' | 'contact' | 'fact' | 'blood' | 'appointment';
/** Field values as typed. Booleans are '1' or ''. */
export type FactValue = Record<string, string>;

export const FACT_FIELDS: Record<FactKind, { fields: string[]; required: string[] }> = {
  medicine: { fields: ['name', 'dose', 'often', 'times'], required: ['name'] },
  lab: { fields: ['testId', 'name', 'value', 'unit', 'date', 'qual'], required: ['name'] },
  allergy: { fields: ['name', 'reaction', 'severity'], required: ['name'] },
  condition: { fields: ['name', 'since', 'resolved'], required: ['name'] },
  contact: { fields: ['name', 'role', 'org', 'phone', 'ext', 'email'], required: ['name'] },
  fact: { fields: ['text', 'category'], required: ['text'] },
  blood: { fields: ['blood'], required: ['blood'] },
  appointment: { fields: ['name', 'date', 'time'], required: ['name'] },
};

/** extract.ts BLOOD_NAME (not imported: extract pulls in the AI engine). */
const BLOOD_NAME = 'Blood type';
const APPOINTMENT = /\b(appointment|appt|visit|follow[- ]?up|check[- ]?up|cita|consulta|randevou|vizit)\b/i;
const NUM = /^[<>≤≥]?=?\s*-?\d+([.,]\d+)?$/;

/** Which editor a found item opens, or null (none-answers, insurance and the like keep just the switch). */
export function foundKind(f: Found): FactKind | null {
  switch (f.type) {
    case 'medication':
      return 'medicine';
    case 'lab':
      return 'lab';
    case 'allergy':
      return 'allergy';
    case 'condition':
      return 'condition';
    case 'provider':
    case 'contact':
      return 'contact';
    case 'vital':
      return f.name === BLOOD_NAME ? 'blood' : null;
    case 'fact':
      return APPOINTMENT.test(f.name) ? 'appointment' : 'fact';
    default:
      return null;
  }
}

/** The words as found, for provenance and "It said: …". */
export function foundQuote(f: Found): string {
  return [f.name, f.value, f.detail, f.how, f.date].filter(Boolean).join(' ').slice(0, 300);
}

export function foundToValue(f: Found): FactValue {
  switch (foundKind(f)) {
    case 'medicine':
      return { name: f.name, dose: f.detail ?? '', often: f.how ?? '', times: '' };
    case 'lab': {
      const num = NUM.test((f.value ?? '').trim());
      return { testId: f.testId ?? matchLabTest(f.name)?.id ?? '', name: f.name, value: num ? (f.value ?? '') : '', qual: num ? '' : (f.value ?? ''), unit: f.detail ?? '', date: f.date ?? '' };
    }
    case 'allergy':
      return { name: f.name, reaction: f.detail ?? '', severity: '' };
    case 'condition':
      return { name: f.name, since: f.date ?? '', resolved: f.resolved ? '1' : '' };
    case 'contact':
      return { name: f.name, role: f.detail ?? '', org: f.org ?? '', phone: f.phone ?? '', ext: f.ext ?? '', email: f.email ?? '' };
    case 'blood':
      return { blood: f.value ?? '' };
    case 'appointment':
      return { name: f.name, date: f.date ?? '', time: '' };
    default:
      return { text: f.name, category: isLooseCategory(f.detail) ? f.detail! : 'other' };
  }
}

/** The person's fix, back onto the found item. The first fix keeps the original words in `quote`. */
export function valueToFound(f: Found, v: FactValue): Found {
  const tr = (k: string) => (v[k] ?? '').trim();
  const quote = f.quote ?? foundQuote(f);
  const base = { ...f, quote, on: true };
  switch (foundKind(f)) {
    case 'medicine':
      return { ...base, name: tr('name'), detail: tr('dose') || undefined, how: [tr('often'), tr('times')].filter(Boolean).join(', ') || undefined };
    case 'lab':
      return { ...base, name: tr('name'), testId: tr('testId') || undefined, value: tr('value') || tr('qual'), detail: tr('unit') || undefined, date: tr('date') || undefined };
    case 'allergy':
      return { ...base, name: tr('name'), detail: [tr('reaction'), tr('severity')].filter(Boolean).join(', ') || undefined };
    case 'condition':
      return { ...base, name: tr('name'), date: tr('since') || undefined, resolved: !!tr('resolved') };
    case 'contact':
      return { ...base, name: tr('name'), detail: tr('role') || undefined, org: tr('org') || undefined, phone: tr('phone') || undefined, ext: tr('ext') || undefined, email: tr('email') || undefined };
    case 'blood':
      return { ...base, value: tr('blood') };
    case 'appointment':
      return { ...base, name: tr('name'), date: [tr('date'), tr('time')].filter(Boolean).join(' ') || undefined };
    default:
      return { ...base, name: tr('text'), detail: tr('category') || undefined };
  }
}

/** A one-line label of an edited value (lists, VoiceOver, Undo). */
export function valueLine(kind: FactKind, v: FactValue): string {
  const j = (...x: (string | undefined)[]) => x.filter((s) => s && s.trim()).join(' ');
  switch (kind) {
    case 'medicine':
      return j(v.name, v.dose, v.often);
    case 'lab':
      return j(v.name, v.value || v.qual, v.unit);
    case 'allergy':
      return j(v.name, v.reaction);
    case 'fact':
      return v.text ?? '';
    case 'blood':
      return v.blood ?? '';
    default:
      return j(v.name, v.date);
  }
}
