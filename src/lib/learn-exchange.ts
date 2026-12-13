import type { ProposedFact } from '@/lib/ai-summary';
import { dbAvailable } from '@/lib/db';
import { labKeyOrSlug } from '@/lib/lab-name';
import { classifyLooseFact } from '@/lib/care-parse';
import { BLOOD_NAME, extractExchange, type Found } from '@/lib/extract';
import { propose } from '@/lib/noticed';
import { detectRedFlags } from '@/lib/red-flags';

/**
 * Learn from every conversation (owner request): after each AI exchange (Ask tab, hub agents, the
 * Tell and Visit flows) a light pass reads what the person said, with the answer as context, and
 * spots profile facts: doctors ("my cardiologist Dr. Patel"), medicines, conditions, allergies,
 * blood type and appointments.
 *
 * Nothing is saved silently. Facts go to the "I noticed" inbox as suggestions (noticed.ts propose),
 * which skips anything already saved, already waiting, or turned down before ("Not right" is never
 * asked again). The screen shows a small "I noticed 2 things for your profile" chip to confirm.
 *
 * Light on purpose: rules always run (no AI); the AI pass runs only when the message sounds like it is
 * about the person themself, and uses the same engine they chose (Gemma on the phone, or their own key)
 * with the profile on. A message with emergency or crisis words is never learned from.
 */
const PERSONAL =
  /\b(my|i|i'm|i've|i'd|me|mine|we|our|mi|mis|tengo|tomo|soy|estoy|me dijo|mwen|m ap|m'|pran)\b|\b(dr|dra|doctor|doctora|dokt[eè])\b\.?/i;

export function looksPersonal(text: string): boolean {
  return text.trim().length >= 8 && PERSONAL.test(text);
}

const APPOINTMENT = /\b(appointment|appt|visit|follow[- ]?up|check[- ]?up|cita|consulta|randevou|vizit)\b/i;

/** Found items → inbox suggestions. Only the kinds the inbox can hold. */
export function toProposals(items: Found[]): ProposedFact[] {
  const out: ProposedFact[] = [];
  for (const f of items) {
    switch (f.type) {
      case 'provider':
        out.push({ kind: 'doctor', text: f.name, role: f.detail, phone: f.phone, promise: 'doctor' });
        break;
      case 'medication':
        out.push({ kind: 'med', text: [f.name, f.detail].filter(Boolean).join(' '), promise: 'medicine' });
        break;
      case 'condition':
        out.push({ kind: 'condition', text: f.name });
        break;
      case 'allergy':
        out.push({ kind: 'allergy', text: f.name });
        break;
      case 'vital':
        if (f.name === BLOOD_NAME && f.value) out.push({ kind: 'blood', text: f.value });
        break;
      case 'lab': {
        // A result said in words ("my A1c was 7.0", "hep C test negative"): the name as said, matched to a test.
        if (!f.value) break;
        const n = parseFloat(f.value.replace(',', '.'));
        const num = /^\d/.test(f.value) && Number.isFinite(n);
        out.push({ kind: 'lab', text: f.name, test: labKeyOrSlug(f.name), name: f.name, value: num ? n : undefined, valueText: f.value, unit: f.detail, date: f.date, promise: 'labs' });
        break;
      }
      case 'contact':
        out.push({ kind: 'contact', text: f.name, role: f.detail, org: f.org, dept: f.dept, phone: f.phone, ext: f.ext, email: f.email });
        break;
      case 'fact': {
        if (APPOINTMENT.test(f.name)) {
          out.push({ kind: 'care', text: f.date ? `${f.name} (${f.date})` : f.name, promise: 'doctor' });
          break;
        }
        // Personal things that change how to help: fears, preferences, lifestyle, caregiving, access, goals.
        const cat = f.detail && f.detail !== 'other' ? f.detail : classifyLooseFact(f.name);
        if (cat !== 'other') out.push({ kind: 'personal', text: f.name, category: cat });
        break;
      }
    }
  }
  return out.slice(0, 6);
}

const FIRST_PERSON = /\b(i|i'm|i've|my|me|mi|yo|tengo|soy|mwen|m)\b/i;
/** Without the AI: first-person sentences about fears, preferences, lifestyle, caregiving, access or goals. */
export function personalByRules(text: string): Found[] {
  return text
    .replace(/([.!?])\s+/g, '$1\n')
    .split(/\n+/)
    .map((x) => x.trim())
    .filter((x) => x.length >= 8 && x.length <= 200 && FIRST_PERSON.test(x) && !/\?\s*$/.test(x))
    .filter((x) => classifyLooseFact(x) !== 'other')
    .slice(0, 3)
    .map((x, i) => ({ key: `p${i}`, type: 'fact' as const, name: x.replace(/[.!]+$/, ''), detail: classifyLooseFact(x), on: true }));
}

/**
 * Call after an answer is shown. Returns how many new things wait in the inbox (0 when nothing new).
 * Never throws.
 */
export async function learnFromExchange(
  personId: string,
  question: string,
  answer: string,
  opts: { flagged?: boolean; source?: 'chat' | 'interview'; ref?: string } = {},
): Promise<number> {
  try {
    if (!dbAvailable || !question.trim() || opts.flagged || detectRedFlags(question).level) return 0;
    const personal = looksPersonal(question);
    if (!personal) return 0;
    const found = await extractExchange(question, answer, { useAI: true });
    // The AI may miss personal notes; the rules add first-person ones it didn't list.
    const seen = new Set(found.filter((f) => f.type === 'fact').map((f) => f.name.toLowerCase()));
    const facts = toProposals([...found, ...personalByRules(question).filter((f) => !seen.has(f.name.toLowerCase()))]);
    if (!facts.length) return 0;
    const added = await propose(personId, facts, { source: opts.source ?? 'chat', source_ref: opts.ref ?? `exchange:${Date.now().toString(36)}` });
    return added.length;
  } catch (e) {
    console.warn('learnFromExchange failed', e);
    return 0;
  }
}
