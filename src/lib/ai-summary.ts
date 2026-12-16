/**
 * Chat summaries: the prompt and the strict parser (pure, testable with bun).
 * The runner that calls the AI and saves rows is ai-learn.ts. Design: docs/ai-v2.md.
 *
 * A summary is 3 to 5 short lines about the person (not about the AI), plus up to 5 suggested
 * facts. Facts are only things the person said about themselves or the person they care for.
 * Nothing here is ever saved as confirmed: every fact becomes a 'suggested' row that waits for a yes.
 */
import { aiLanguageName } from '@/lib/languages';
import { looksLikeMedicine } from '@/lib/med-name';
import { ANY_INPUT_LANGUAGE } from '@/lib/ai-language';

export type NoticedKind = 'med' | 'allergy' | 'condition' | 'lab' | 'goal' | 'worry' | 'money' | 'life' | 'symptom' | 'care' | 'insurance' | 'other'
  // Added for the care team and blood type (noticed.ts): a doctor goes to care_contacts, blood type to people.blood_type on yes.
  | 'doctor'
  | 'blood'
  // A personal thing that changes how to help ("I work nights", "scared of needles") → loose_facts with a category.
  | 'personal'
  // Someone who isn't a doctor (lab patient services, billing, front desk): care_contacts with role 'staff'.
  | 'contact';
export const NOTICED_KINDS: NoticedKind[] = ['med', 'allergy', 'condition', 'lab', 'goal', 'worry', 'money', 'life', 'symptom', 'care', 'insurance', 'other'];
export type Promise3 = 'doctor' | 'medicine' | 'labs';

export type ProposedFact = {
  kind: NoticedKind;
  text: string;
  promise?: Promise3;
  /** Lab facts only: the app's test key, the number and its unit, as printed. */
  test?: string;
  value?: number;
  unit?: string;
  /** Doctor facts only: their role or specialty as said ("cardiologist"), and a phone if said. */
  role?: string;
  phone?: string;
  /** Personal facts only: fear | preference | lifestyle | caregiving | access | goal | other. */
  category?: string;
  /** Lab facts said in words: the value as said ("negative", "7.0"), the test name as said, the date (YYYY-MM-DD or YYYY-MM). */
  valueText?: string;
  name?: string;
  date?: string;
  /** Contacts: company, department, phone extension, email. */
  org?: string;
  dept?: string;
  ext?: string;
  email?: string;
};
export type ChatSummary = { summary: string; facts: ProposedFact[] };
export type Turn = { role: 'me' | 'ai'; text: string };

/** Lab keys the app knows (Engine.LAB_IDS); anything else is dropped. */
export const LAB_KEYS = ['a1c', 'glu', 'ldl', 'hdl', 'tg', 'apob', 'lpa', 'sbp', 'dbp', 'cac', 'crp', 'tt', 'psa', 'vitd', 'egfr'];


export function summaryPrompt(turns: Turn[], lang: string = 'en'): string {
  const transcript = turns
    .map((t) => `${t.role === 'me' ? 'Person' : 'Helper'}: ${t.text.replace(/```[\s\S]*?(```|$)/g, '').trim().slice(0, 600)}`)
    .join('\n')
    .slice(-6000);
  return `Read this chat between a person and the Super Health helper. Write what the app should remember about the person.
${ANY_INPUT_LANGUAGE}
Reply with ONLY a JSON object, no other text:
{"summary":["3 to 5 short lines in ${aiLanguageName(lang)}, about the person and what they need, not about the helper"],
 "facts":[{"kind":"med|allergy|condition|lab|goal|worry|money|life|symptom|care|insurance|other","text":"short, under 15 words","promise":"doctor|medicine|labs"}]}
Rules:
- Facts are only things the person said about themselves or the person they care for. Never guesses, never things the helper said.
- "condition" only when they said a doctor diagnosed it. If they said "might", "maybe" or "my doctor thinks", use kind "worry" and start the text with "Possible:".
- "lab" only for a number they read from a report: add "test" (one of ${LAB_KEYS.join(', ')}), "value" (a number) and "unit".
- "med": the medicine name and strength as they said it, for example "metformin 500 mg".
- Money worries are useful: "Can't afford her inhaler" (kind "money", promise "medicine").
- Up to 5 facts. Leave "facts" empty if there is nothing new. Never diagnose. Never add advice.
- If the chat was about an emergency or a crisis, reply {"summary":[],"facts":[]}.

Chat:
${transcript}`;
}

const json = (raw: string): any => {
  const a = raw.indexOf('{');
  const b = raw.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    return JSON.parse(raw.slice(a, b + 1));
  } catch {
    return null;
  }
};
const clean = (s: unknown, max: number) =>
  typeof s === 'string'
    ? s
        .replace(/[\r\n]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
    : '';
/** Wording that sounds like a diagnosis or advice is never saved as a fact. */
const UNSAFE = /\b(you have|you should|take \d|stop taking|diagnos)/i;

/** Validate a model reply. Returns null when it isn't usable (then nothing is saved). */
export function parseSummary(raw: string): ChatSummary | null {
  const j = json(raw);
  if (!j || typeof j !== 'object') return null;
  const lines = (Array.isArray(j.summary) ? j.summary : typeof j.summary === 'string' ? j.summary.split('\n') : [])
    .map((l: unknown) => clean(l, 160).replace(/^[-*•]\s*/, ''))
    .filter(Boolean)
    .slice(0, 5);
  const facts: ProposedFact[] = [];
  const seen = new Set<string>();
  for (const f of Array.isArray(j.facts) ? j.facts : []) {
    if (!f || typeof f !== 'object') continue;
    let kind = String(f.kind ?? '').toLowerCase() as NoticedKind;
    let text = clean(f.text, 120);
    if (!NOTICED_KINDS.includes(kind) || text.length < 3 || UNSAFE.test(text)) continue;
    // A question or a sentence ("What's going on with my overall health") is never a medicine.
    if (kind === 'med' && !looksLikeMedicine(text)) continue;
    // Unsure diagnoses never become a condition (B-083).
    if (kind === 'condition' && /\b(possible|might|maybe|may have|thinks|quiz[aá]s|tal vez|petèt)\b/i.test(text)) {
      kind = 'worry';
      if (!/^possible:/i.test(text)) text = `Possible: ${text}`;
    }
    const fact: ProposedFact = { kind, text };
    if (f.promise === 'doctor' || f.promise === 'medicine' || f.promise === 'labs') fact.promise = f.promise;
    if (kind === 'lab') {
      const test = String(f.test ?? '').toLowerCase();
      const value = typeof f.value === 'number' ? f.value : Number(String(f.value ?? '').replace(',', '.'));
      if (!LAB_KEYS.includes(test) || !Number.isFinite(value)) continue;
      Object.assign(fact, { test, value, unit: clean(f.unit, 12) || undefined, promise: 'labs' });
    }
    const key = `${kind}:${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    facts.push(fact);
    if (facts.length >= 5) break;
  }
  if (!lines.length && !facts.length) return null;
  return { summary: lines.join('\n'), facts };
}

/** Turn the chat's own "memory" suggestions (agent.ts) into proposed facts, with no model call. */
export function factsFromMemoryBlock(m: { profile?: { meds?: string[] | string; allergy?: string; labs?: Record<string, number | string> }; facts: { kind: string; text: string }[] }): ProposedFact[] {
  const out: ProposedFact[] = [];
  const p = m.profile ?? {};
  const meds = Array.isArray(p.meds) ? p.meds : p.meds ? String(p.meds).split(',') : [];
  for (const x of meds) if (x.trim() && looksLikeMedicine(x)) out.push({ kind: 'med', text: clean(x, 120), promise: 'medicine' });
  if (p.allergy) for (const a of String(p.allergy).split(',')) if (a.trim()) out.push({ kind: 'allergy', text: clean(a, 80) });
  for (const [k, v] of Object.entries(p.labs ?? {})) {
    const value = Number(v);
    if (LAB_KEYS.includes(k) && Number.isFinite(value)) out.push({ kind: 'lab', text: `${k.toUpperCase()} ${value}`, test: k, value, promise: 'labs' });
  }
  for (const f of m.facts) {
    const kind = (NOTICED_KINDS.includes(f.kind as NoticedKind) ? f.kind : 'other') as NoticedKind;
    const text = clean(f.text, 120);
    if (text && !UNSAFE.test(text)) out.push({ kind: kind === 'condition' && /^possible:/i.test(text) ? 'worry' : kind, text });
  }
  return out.slice(0, 8);
}

/** Days a worry or symptom stays in the inbox before it quietly expires. */
export const EXPIRES_DAYS: Partial<Record<NoticedKind, number>> = { worry: 60, symptom: 60 };
