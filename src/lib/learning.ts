import { useSyncExternalStore } from 'react';

import { DEFAULT_LEARN, learnPrefs, registerLearnLoader, setLearnCache, subscribeLearn, type LearnPrefs } from '@/lib/learn-prefs';
import AsyncStorage from '@/lib/store';

/**
 * Loads and saves the "Learn about me" switches (pure rules: learn-prefs.ts). Stored in the app's
 * settings store (kv on phones). Loaded once at import so every gate sees the saved choice.
 */
const KEY = 'hsl-learn-prefs';

async function load() {
  try {
    const v = await AsyncStorage.getItem(KEY);
    if (v) setLearnCache({ ...DEFAULT_LEARN, ...(JSON.parse(v) as Partial<LearnPrefs>) });
  } catch {}
}
registerLearnLoader(load());

/** Change some switches. Turning check-ins off (or pausing) cancels the check-in notifications. */
export async function setLearnPrefs(patch: Partial<LearnPrefs>): Promise<void> {
  const before = learnPrefs();
  setLearnCache(patch);
  const p = learnPrefs();
  await AsyncStorage.setItem(KEY, JSON.stringify(p)).catch(() => {});
  const checkinsOn = (x: LearnPrefs) => x.on && x.checkins && x.pausedUntil <= Date.now();
  if (checkinsOn(before) && !checkinsOn(p)) {
    try {
      const [{ cancelCheckInNotice }, { peopleNow }] = await Promise.all([import('@/lib/profile-checkin'), import('@/lib/people')]);
      for (const person of peopleNow()) await cancelCheckInNotice(person.id);
    } catch {}
  }
}
export const pauseLearning24h = () => setLearnPrefs({ pausedUntil: Date.now() + 24 * 3_600_000 });
export const resumeLearning = () => setLearnPrefs({ pausedUntil: 0 });

/** The switches, live. */
export function useLearnPrefs(): LearnPrefs {
  return useSyncExternalStore(subscribeLearn, learnPrefs, learnPrefs);
}

/** The onboarding card that introduces "Learn about me" is shown once. */
const INTRO = 'hsl-learn-intro-seen';
export const learnIntroSeen = async () => (await AsyncStorage.getItem(INTRO).catch(() => null)) === '1';
export const markLearnIntroSeen = () => AsyncStorage.setItem(INTRO, '1').catch(() => {});
