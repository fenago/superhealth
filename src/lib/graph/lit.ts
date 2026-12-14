/**
 * The dots the last answer used (My Care lights them up): what the super brain read for a question
 * (the packed facts) and which of those the answer cited. Kept in memory only, for one person.
 */
import { useSyncExternalStore } from 'react';

export type LastWalk = { person: string; question: string; read: string[]; used: string[]; at: number };
let last: LastWalk | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());

export function setLastWalk(w: LastWalk | null) {
  last = w;
  emit();
}
const get = () => last;
export const useLastWalk = () =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },
    get,
    get,
  );
