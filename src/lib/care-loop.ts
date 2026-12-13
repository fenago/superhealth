import { useSyncExternalStore } from 'react';

import type { CareId } from '@/lib/care-costs';
import AsyncStorage from '@/lib/store';

/**
 * "The loop closes" (imagineer.md D2): the last "Where to go" answer, kept on the phone, so Home can
 * ask "How did it go?" one to three days later. Only the kind of problem and place are saved.
 */
export type LastTriage = {
  t: number;
  /** Problem id from triage (e.g. "cold"), and the place we suggested. */
  problem: string;
  place: CareId;
  /** Set once the person answered or closed the card, so it never asks twice. */
  closed?: boolean;
};

const KEY = 'hsl-last-triage';
const DAY = 24 * 60 * 60 * 1000;

let last: LastTriage | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

AsyncStorage.getItem(KEY)
  .then((s) => {
    last = s ? (JSON.parse(s) as LastTriage) : null;
    emit();
  })
  .catch(() => {});

async function write(v: LastTriage | null) {
  last = v;
  emit();
  await (v ? AsyncStorage.setItem(KEY, JSON.stringify(v)) : AsyncStorage.removeItem(KEY)).catch(() => {});
}

/** Remember a new triage result (replaces the old one). */
export const saveTriage = (problem: string, place: CareId) => write({ t: Date.now(), problem, place });

/** Stop asking about the last result. */
export const closeTriage = () => (last ? write({ ...last, closed: true }) : Promise.resolve());

/** Show the check-in from 1 day until 3 days after the result, once. */
export const checkInDue = (r: LastTriage | null, now = Date.now()) => !!r && !r.closed && now - r.t >= DAY && now - r.t <= 3 * DAY;

export function useLastTriage() {
  return useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => {
        subs.delete(l);
      };
    },
    () => last,
  );
}
