/**
 * The check-in's AI questions: with the AI on (the on-phone model, or the person's own key), up to 2
 * clarifying questions about what's new in the record, the kind the rules can't think of ("you saved
 * a high glucose and said you're often thirsty: more than usual lately?"). Each comes with 2 to 4
 * tap answers and the short note each answer saves. Never about sensitive things, never advice.
 *
 * The checking of its answer is in checkin-ai-parse.ts (tested in scripts/care-selftest.ts). aiCheckInQuestions calls the AI and never throws: no AI,
 * a slow AI or a bad answer gives no questions, and the rule questions go on alone.
 */
import { aiReady, aiState, parseJSON, runAI } from '@/lib/ai';
import { aiLanguageName } from '@/lib/languages';
import type { CheckQ } from '@/lib/profile-checkin';
import { fromAI } from '@/lib/checkin-ai-parse';

const SYSTEM = 'You help a health app keep a person’s profile accurate by asking short, friendly questions. JSON only. Never diagnose, never give advice, never invent facts.';
const timeout = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

/**
 * Ask the AI for up to `n` more questions about `recent` (short lines about what's new, sensitive
 * ones already left out). `already` are the questions being asked anyway, so it doesn't repeat them.
 */
export async function aiCheckInQuestions(recent: string[], already: string[], lang: string, n = 2): Promise<CheckQ[]> {
  if (n <= 0 || !recent.length || !aiReady(aiState())) return [];
  const prompt = `New in this person's health record lately:
${recent.slice(0, 12).map((l) => `- ${l}`).join('\n')}

Already being asked (don't repeat these):
${already.map((l) => `- ${l}`).join('\n') || '- (none)'}

Write up to ${n} short clarifying questions about these new things that would help keep the profile accurate (how something is going, what a doctor said, what changed). Each question is answered with one tap: give 2 to 4 short answers. For each answer give "fact": a short note about the person to save if they pick it, written like "Feels more thirsty than usual lately", or "" when there's nothing to save.
Never ask about HIV, sexual health, pregnancy, drug tests or self-harm. Never diagnose or give advice. Write in ${aiLanguageName(lang)}.
JSON only: {"questions":[{"q":"...?","options":[{"label":"...","fact":"..."}]}]}`;
  try {
    const out = await timeout(runAI([{ type: 'text', text: prompt }], undefined, undefined, SYSTEM, { profile: true, tools: false }), 45_000);
    return fromAI(parseJSON(out), n);
  } catch (e) {
    console.warn('check-in AI questions failed', e);
    return [];
  }
}
