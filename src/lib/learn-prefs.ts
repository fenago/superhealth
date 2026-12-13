/**
 * "Learn about me" switches (owner request, build 29). Pure: no storage, no React, so the gates in
 * learn-exchange, noticed, ai-learn and profile-checkin can be tested with bun. lib/learning.ts loads
 * and saves them (kv key hsl-learn-prefs) and registers the loader here.
 *
 * One master switch, on by default, plus four sources and a 24-hour pause. When a source is off,
 * nothing is extracted from it and nothing is queued in "I noticed". Adding things by hand and the
 * person's own lab import keep working, and the AI keeps using what is already saved.
 */
export type LearnSource = 'chats' | 'pastes' | 'photos' | 'checkins';
export type LearnPrefs = { on: boolean; chats: boolean; pastes: boolean; photos: boolean; checkins: boolean; pausedUntil: number };
export const DEFAULT_LEARN: LearnPrefs = { on: true, chats: true, pastes: true, photos: true, checkins: true, pausedUntil: 0 };
export const LEARN_SOURCES: LearnSource[] = ['chats', 'pastes', 'photos', 'checkins'];

let cache: LearnPrefs = { ...DEFAULT_LEARN };
let loader: Promise<unknown> | null = null;
const subs = new Set<() => void>();

export const learnPrefs = () => cache;
export function setLearnCache(p: Partial<LearnPrefs>) {
  cache = { ...cache, ...p };
  subs.forEach((f) => f());
}
export function subscribeLearn(f: () => void) {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}
/** lib/learning.ts registers the first load here, so gates wait for the saved switches. */
export function registerLearnLoader(p: Promise<unknown>) {
  loader = p;
}
export async function learnReady(): Promise<void> {
  if (loader) await loader.catch(() => {});
}

/** True when learning is paused right now (Pause for 24 hours). */
export const learnPaused = (p: LearnPrefs = cache, at = Date.now()) => p.pausedUntil > at;

/** May the app learn from this source right now? */
export function learningAllowed(kind: LearnSource, p: LearnPrefs = cache, at = Date.now()): boolean {
  return p.on && !learnPaused(p, at) && p[kind] !== false;
}
/** The same, after the saved switches are loaded. */
export async function learningAllowedNow(kind: LearnSource): Promise<boolean> {
  await learnReady();
  return learningAllowed(kind);
}
/** Which switch a fact's source channel falls under. */
export function learnSourceOf(source: string | null | undefined): LearnSource {
  return source === 'photo' || source === 'barcode' ? 'photos' : source === 'chat' || source === 'ai' ? 'chats' : 'pastes';
}
