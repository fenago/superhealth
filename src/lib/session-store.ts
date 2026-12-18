import { useSyncExternalStore } from 'react';

/**
 * The one thing running right now (overnight check, walk test), so Home can show a docked bar
 * to get back to it. Lives in memory only: if the app is closed, the session is over anyway.
 */
export type Session = { kind: 'night' | 'walk' | 'sleepbreath'; label: string; since: number; route: string };

let current: Session | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function startSession(s: Omit<Session, 'since'> & { since?: number }) {
  current = { ...s, since: s.since ?? Date.now() };
  emit();
}

export function stopSession(kind?: Session['kind']) {
  if (kind && current?.kind !== kind) return;
  current = null;
  emit();
}

export const activeSession = () => current;

export function useSession(): Session | null {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => current,
    () => current,
  );
}
