import AsyncStorage from '@/lib/store';
import { useSyncExternalStore } from 'react';

import { dayKey } from '@/lib/easter-eggs';

/**
 * Which hidden surprises already showed, the retro day and the night card's last night. Settings and screen state
 * only (no health data), kept on this phone: the records the surprises count live in the health graph.
 */
const KEY = 'hsl-eggs-v1';
type EggState = { done: Record<string, number>; retro?: string; night?: string };
let state: EggState = { done: {} };
let loaded = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

const ready: Promise<void> = AsyncStorage.getItem(KEY)
  .then((s) => {
    if (s) {
      const v = JSON.parse(s) as Partial<EggState>;
      state = { done: v.done ?? {}, retro: v.retro, night: v.night };
    }
  })
  .catch(() => {})
  .finally(() => {
    loaded = true;
    emit();
  });

const save = (next: EggState) => {
  state = next;
  emit();
  AsyncStorage.setItem(KEY, JSON.stringify(state)).catch(() => {});
};

/** True the first time for this flag (and marks it), false after that. */
export async function once(flag: string): Promise<boolean> {
  await ready;
  if (state.done[flag]) return false;
  save({ ...state, done: { ...state.done, [flag]: Date.now() } });
  return true;
}

export async function seen(flag: string): Promise<boolean> {
  await ready;
  return !!state.done[flag];
}

/** Mark a flag without showing anything (a milestone first noticed long after it was passed). */
export async function markSeen(flag: string): Promise<void> {
  await ready;
  if (!state.done[flag]) save({ ...state, done: { ...state.done, [flag]: Date.now() } });
}

/* ------------------------------ retro (egg 7): on for the rest of the phone's day ------------------------------ */

export const retroOnToday = () => loaded && state.retro === dayKey(new Date());
export const setRetro = (on: boolean) => save({ ...state, retro: on ? dayKey(new Date()) : undefined });
const sub = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
export const useRetro = () => useSyncExternalStore(sub, retroOnToday, () => false);

/* ------------------------------ night card (egg 5): at most once a night ------------------------------ */

const nightSeen = () => !loaded || state.night === dayKey(new Date());
export const useNightSeen = () => useSyncExternalStore(sub, nightSeen, () => true);
export const setNightSeen = () => save({ ...state, night: dayKey(new Date()) });
