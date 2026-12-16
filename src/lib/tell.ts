import { aiReady, aiState, parseJSON, runAI } from '@/lib/ai';
import { looksLikeMedicine } from '@/lib/med-name';
import type { YouKind } from '@/lib/you';

/**
 * "Tell me about you": the questions, and turning a spoken or typed answer into suggestions.
 * The on-device AI (or the person's own key, whichever is chosen) pulls out the items when it is
 * ready; otherwise a plain word splitter does. Either way the result is only a suggestion that waits
 * in "Things I learned" for the person's yes. The AI is told to list only what was said, never guess.
 */
export type Topic = 'meds' | 'supplements' | 'conditions' | 'allergies' | 'doctor' | 'insurance' | 'language';
export const TOPICS: Topic[] = ['meds', 'supplements', 'conditions', 'allergies', 'doctor', 'insurance', 'language'];

export type Heard = { kind: YouKind; text: string; values: Record<string, string>; extra?: Record<string, unknown>; ref?: string };

const NONE = /^\s*(no+|none|nothing|nope|not really|n\/?a|i don'?t|ningun[oa]?|nada|no tengo|no tomo|okenn|anyen|non|pa gen(yen)?|mwen pa)\b[\s.!]*$/i;
const NONE_START = /^\s*(no|none|nothing|ningun[oa]?|nada|okenn|anyen|non|pa gen)\b/i;
/** "No", "none", "nada", "okenn"… on its own (a short answer that means nothing to add). */
export const saidNone = (a: string) => NONE.test(a) || (NONE_START.test(a) && a.trim().split(/\s+/).length <= 4);

/** Whole sentences that mean "none" for one topic ("I don't have allergies", "I don't take any medicines"). */
const NONE_SAID: Partial<Record<Topic, RegExp>> = {
  allergies:
    /\b(no (known )?(drug |food )?allergies|nkda|nka|not allergic|(i )?(don'?t|do not) have (any )?allergies|no (tengo|tiene) (ninguna )?alergias?|sin alergias|no soy al[eé]rgic[oa]|pa gen (okenn )?al[eè]ji|mwen pa gen al[eè]ji|m pa gen al[eè]ji)\b/i,
  meds: /\b((i )?(don'?t|do not) take (any )?(medicines?|meds|medications?|pills)|no (medicines?|meds|medications?)|not on any (medicines?|medications?)|no tomo (ning[uú]n )?medicamentos?|no tomo nada|mwen pa pran (okenn )?medikaman|m pa pran (okenn )?medikaman)\b/i,
  supplements: /\b((i )?(don'?t|do not) take (any )?(vitamins?|supplements?)|no (vitamins?|supplements?)|no tomo (vitaminas|suplementos)|mwen pa pran (okenn )?(vitamin|sipleman))\b/i,
  conditions:
    /\b((i )?(don'?t|do not) have any (health )?(conditions|problems)|no (health )?(conditions|problems)|i'?m (very )?healthy|no tengo (ninguna )?(condici[oó]n|enfermedad)(es)?|mwen pa gen (okenn )?pwoblèm sante)\b/i,
};
/** True when an answer to this topic means "none" (short "no", or a whole sentence that says so). */
export const meansNone = (topic: Topic, a: string) => saidNone(a) || !!NONE_SAID[topic]?.test(a);
/** The "none" mark a topic sets on the record, if any. */
export const noneOfTopic = (topic: Topic): 'meds' | 'conditions' | 'allergies' | null =>
  topic === 'meds' || topic === 'conditions' || topic === 'allergies' ? topic : null;
/** An answer long enough to be a pasted note or a ramble: read it whole with the extractor instead. */
export const isLongAnswer = (a: string) => a.trim().length > 220 || (a.match(/\n/g)?.length ?? 0) >= 2;

const LEAD =
  /^(i take|i'?m taking|i am taking|i use|i have|i'?ve got|i got|i'?m allergic to|i am allergic to|allergic to|my doctor is|my clinic is|i go to|i see|tomo|estoy tomando|uso|tengo|soy al[eé]rgic[oa] a|mi m[eé]dico es|mi doctor(a)? es|voy a|mwen pran|m pran|mwen gen|m gen|mwen fè alèji ak|doktè m se|mwen ale nan)\s+/i;

/** Split "metformin and lisinopril, plus vitamin D" into items, without the AI. */
export function splitAnswer(a: string): string[] {
  return a
    .replace(/\.$/, '')
    .split(/\s*(?:,|;|\n|\band\b|\bplus\b|\balso\b|\by\b|\bak\b|\bepi\b|\btambién\b)\s*/i)
    .map((x) => x.replace(LEAD, '').replace(/^(a|an|the|el|la|los|las|yon)\s+/i, '').trim())
    .filter((x) => x.length > 1 && !saidNone(x))
    .map((x) => x.slice(0, 80))
    .slice(0, 8);
}

const LANGS: [RegExp, string][] = [
  [/\b(english|ingl[eé]s|angl[eè]|anglais)\b/i, 'English'],
  [/\b(spanish|espa[nñ]ol|castellano|panyòl|espanyòl)\b/i, 'Spanish'],
  [/\b(creole|kr[eè]y[oò]l|criollo|haitian|ayisyen|krey[oò]l)\b/i, 'Haitian Creole'],
  [/\b(french|franc[eé]s|frans[eè]|fran[cç]ais)\b/i, 'French'],
  [/\b(portuguese|portugu[eê]s)\b/i, 'Portuguese'],
];

const THING: Record<'meds' | 'supplements' | 'conditions' | 'allergies' | 'doctor', string> = {
  meds: 'medicine they take (name and strength if said)',
  supplements: 'vitamin, mineral, herb or other supplement they take (name and strength if said)',
  conditions: 'health condition they have',
  allergies: 'thing they are allergic to (medicine or food)',
  doctor: 'doctor, clinic or health center they go to (the name)',
};

async function aiItems(topic: keyof typeof THING, question: string, answer: string): Promise<string[] | null> {
  if (!aiReady(aiState())) return null;
  const prompt = `Someone was asked: "${question}"
They answered: "${answer.slice(0, 600)}"
List each ${THING[topic]} that they said. Use their words, short. Do not guess, explain or add anything they did not say.
If they said none, or nothing that fits, use an empty list.
Reply with JSON only: {"items": ["..."]}`;
  try {
    const out = await Promise.race([
      runAI([{ type: 'text', text: prompt }], undefined, undefined, 'You pull short facts out of what a person said. You reply with JSON only.'),
      new Promise<string>((_, no) => setTimeout(() => no(new Error('timeout')), 25_000)),
    ]);
    const j = parseJSON<{ items?: unknown }>(out);
    if (!j || !Array.isArray(j.items)) return null;
    return j.items
      .map((x) => String(x ?? '').trim().slice(0, 80))
      .filter((x) => x.length > 1 && !saidNone(x))
      .slice(0, 8);
  } catch {
    return null;
  }
}

/**
 * What to suggest from one answer. `t` gives the saved wording for insurance and language facts.
 * Returns [] for "none" or nothing usable.
 */
export async function hear(
  topic: Topic,
  question: string,
  answer: string,
  t: (k: 'tellInsNone' | 'tellInsHas' | 'tellLangFact', v?: Record<string, string>) => string,
): Promise<Heard[]> {
  const a = answer.trim();
  if (!a) return [];
  if (topic === 'insurance') {
    const none = saidNone(a) || /\b(no (tengo|insurance)|uninsured|don'?t have|pa gen|sin seguro)\b/i.test(a);
    const text = none ? t('tellInsNone') : t('tellInsHas', { text: a.slice(0, 120) });
    return [{ kind: 'notes', text, values: { text }, extra: { kind: 'insurance', promise: 'doctor' }, ref: 'tell:insurance' }];
  }
  if (topic === 'language') {
    if (saidNone(a)) return [];
    const lang = LANGS.find(([re]) => re.test(a))?.[1] ?? a.slice(0, 40);
    const text = t('tellLangFact', { lang });
    return [{ kind: 'notes', text, values: { text }, extra: { kind: 'other' }, ref: 'tell:language' }];
  }
  if (meansNone(topic, a)) return [];
  const items = ((await aiItems(topic, question, a)) ?? splitAnswer(a)).filter(
    // A question or a sentence is never offered as a medicine (the repository refuses it too).
    (text) => (topic !== 'meds' && topic !== 'supplements') || looksLikeMedicine(text),
  );
  return items.map((text): Heard => {
    if (topic === 'meds') return { kind: 'meds', text, values: { raw_text: text } };
    // Vitamins and supplements are medicines with kind 'supplement' (graph-core.md §3).
    if (topic === 'supplements') return { kind: 'meds', text, values: { raw_text: text }, extra: { kind: 'supplement' } };
    if (topic === 'conditions') return { kind: 'conditions', text, values: { label: text } };
    if (topic === 'allergies') return { kind: 'allergies', text, values: { substance: text } };
    const clinic = /\b(clinic|cl[ií]nica|klinik|center|centro|sant|hospital|lopital)\b/i.test(text);
    return { kind: 'contacts', text, values: { name: text }, extra: { kind: clinic ? 'clinic' : 'doctor' } };
  });
}
