import { learningAllowed, learnPrefs, type LearnPrefs } from '@/lib/learn-prefs';
import { detectRedFlags } from '@/lib/red-flags';

/**
 * Should an exchange be read for profile facts at all? Pure (scripts/care-selftest.ts), and the
 * first thing learnFromExchange checks, so when it says no nothing is extracted or queued.
 *
 * - "Learn about me" is off, paused, or off for this source (chats; Tell/Visit count as pasted text)
 * - an emergency or crisis message (never learned from)
 * - not about the person ("what is a normal A1c?")
 */
const PERSONAL =
  /\b(my|i|i'm|i've|i'd|me|mine|we|our|mi|mis|tengo|tomo|soy|estoy|me dijo|mwen|m ap|m'|pran)\b|\b(dr|dra|doctor|doctora|dokt[eè])\b\.?/i;

export function looksPersonal(text: string): boolean {
  return text.trim().length >= 8 && PERSONAL.test(text);
}

export type GateNo = 'learning_off' | 'empty' | 'flagged' | 'not_personal';
export function exchangeGate(
  question: string,
  opts: { flagged?: boolean; source?: 'chat' | 'interview' } = {},
  prefs: LearnPrefs = learnPrefs(),
  at = Date.now(),
): GateNo | null {
  if (!learningAllowed(opts.source === 'interview' ? 'pastes' : 'chats', prefs, at)) return 'learning_off';
  if (!question.trim()) return 'empty';
  if (opts.flagged || detectRedFlags(question).level) return 'flagged';
  if (!looksPersonal(question)) return 'not_personal';
  return null;
}
