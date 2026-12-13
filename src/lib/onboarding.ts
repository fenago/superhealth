import { useSyncExternalStore } from 'react';

import { ACK } from '@/lib/consent';
import type { Lang } from '@/lib/i18n';
import type { useMemory } from '@/lib/memory';
import AsyncStorage from '@/lib/store';

/**
 * "Let's make Super Health yours": the short first-run story (src/app/(home)/start.tsx) and the
 * six profile basics it asks for. Home's "Finish your profile" card counts the same six.
 * Everything stays on this phone.
 */
export type StartStep = 'lang' | 'insurance' | 'meds' | 'conditions' | 'zip' | 'care';
export const START_STEPS: StartStep[] = ['lang', 'insurance', 'meds', 'conditions', 'zip', 'care'];

const DONE_KEY = 'hsl-start-done-v1';
const ANSWERED_KEY = 'hsl-start-answered-v1';
const ZIP_KEY = 'hsl-zip';

type State = { loaded: boolean; done: boolean; answered: StartStep[]; zip: string };
let state: State = { loaded: false, done: false, answered: [], zip: '' };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};

Promise.all([AsyncStorage.getItem(DONE_KEY), AsyncStorage.getItem(ANSWERED_KEY), AsyncStorage.getItem(ZIP_KEY)])
  .then(([d, a, z]) => set({ loaded: true, done: d === '1', answered: a ? (JSON.parse(a) as StartStep[]) : [], zip: z ?? '' }))
  .catch(() => set({ loaded: true }));

export function useStart(): State {
  return useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => subs.delete(l);
    },
    () => state,
    () => state,
  );
}

/** The story was finished or skipped: don't open it on its own again. Also retires the old welcome card. */
export function markStartDone() {
  set({ done: true });
  AsyncStorage.setItem(DONE_KEY, '1').catch(() => {});
  AsyncStorage.setItem(ACK.firstRun, '1').catch(() => {});
}

/** The person answered this step (even "none"), so it counts toward the six. */
export function markAnswered(step: StartStep) {
  if (state.answered.includes(step)) return;
  const answered = [...state.answered, step];
  set({ answered });
  AsyncStorage.setItem(ANSWERED_KEY, JSON.stringify(answered)).catch(() => {});
}

export function saveZip(zip: string) {
  const z = zip.replace(/\D/g, '').slice(0, 5);
  if (z.length !== 5) return;
  set({ zip: z });
  AsyncStorage.setItem(ZIP_KEY, z).catch(() => {});
}

/** Which of the six basics are known, from the answers and from what the app already learned. */
export function startProgress(mem: ReturnType<typeof useMemory>, s: State, lang: Lang): { done: StartStep[]; missing: StartStep[] } {
  const f = mem.form;
  const has = (k: string) => mem.facts.some((x) => x.kind === k);
  const known: Record<StartStep, boolean> = {
    lang: lang !== 'en' || s.answered.includes('lang'),
    insurance: f.on.includes('i_none') || f.on.includes('i_under') || has('insurance') || s.answered.includes('insurance'),
    meds: !!f.meds || has('med') || s.answered.includes('meds'),
    conditions: f.on.some((x) => x.startsWith('c_')) || has('condition') || s.answered.includes('conditions'),
    zip: !!s.zip,
    care: f.on.includes('s_kids') || f.on.includes('s_care') || s.answered.includes('care'),
  };
  return { done: START_STEPS.filter((x) => known[x]), missing: START_STEPS.filter((x) => !known[x]) };
}
