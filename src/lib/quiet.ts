import { useSyncExternalStore } from 'react';

import AsyncStorage from '@/lib/store';

/**
 * Ask once. "Not now" on any ask quiets that kind of ask everywhere for two weeks, so the same thing is never
 * asked again on the next card or a minute later. Screen state only (when to ask), never health data.
 * - profile: the profile basics, the one-question invite and the profile check-in
 * - health: connecting Apple Health or Health Connect
 * - checks: "Time for a quick check"
 */
export type QuietTopic = 'profile' | 'health' | 'checks';
export const QUIET_DAYS = 14;
const KEY = 'hsl-quiet-v1';

let until: Partial<Record<QuietTopic, number>> = {};
let loaded = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

AsyncStorage.getItem(KEY)
  .then((s) => {
    if (s) until = { ...JSON.parse(s), ...until };
  })
  .catch(() => {})
  .finally(() => {
    loaded = true;
    emit();
  });

/** Is this kind of ask quiet right now? */
export const isQuiet = (topic: QuietTopic, now = Date.now()) => (until[topic] ?? 0) > now;

/** "Not now": quiet this kind of ask everywhere for two weeks. */
export function quiet(topic: QuietTopic, days = QUIET_DAYS) {
  until = { ...until, [topic]: Date.now() + days * 86_400_000 };
  emit();
  return AsyncStorage.setItem(KEY, JSON.stringify(until)).catch(() => {});
}

/** For tests and for "ask me again" controls. */
export function unquiet(topic: QuietTopic) {
  const { [topic]: _gone, ...rest } = until;
  until = rest;
  emit();
  return AsyncStorage.setItem(KEY, JSON.stringify(until)).catch(() => {});
}

/** True while the kind of ask is quiet, or until the saved state is read (so nothing flashes and then hides). */
export function useQuiet(topic: QuietTopic): boolean {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => !loaded || isQuiet(topic),
    () => false,
  );
}
