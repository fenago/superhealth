import AsyncStorage, { appendToList, removeFromList } from '@/lib/store';
import { useSyncExternalStore } from 'react';
import { fmtMoney } from '@/lib/format';

/** Wins and money saved, kept on the phone, so the app can celebrate real progress. Each win is one row (entries, kind 'win'). */
export type Win = { t: number; text: string; saved?: number; emoji?: string; /** Show the banner low, just above the tab bar (not saved). */ low?: boolean };
const KEY = 'hsl-wins';
const MAX = 300;
let wins: Win[] = [];
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
AsyncStorage.getItem(KEY)
  .then((s) => {
    wins = s ? JSON.parse(s) : [];
    emit();
  })
  .catch(() => {});

let celebrateHook: ((w: Win) => void) | null = null;
/** The app root registers this to show confetti. */
export function onCelebrate(f: (w: Win) => void) {
  celebrateHook = f;
}

/** Record a win and throw confetti. */
export async function addWin(text: string, opts: { saved?: number; emoji?: string; quiet?: boolean } = {}) {
  const w: Win = { t: Date.now(), text, saved: opts.saved && opts.saved > 0 ? Math.round(opts.saved) : undefined, emoji: opts.emoji };
  wins = [...wins, w].slice(-MAX);
  emit();
  await appendToList(KEY, w, MAX).catch(() => {});
  if (!opts.quiet) celebrateHook?.(w);
  // Then see if this win earned a badge (after the confetti settles).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  setTimeout(() => require('@/lib/progress').checkBadges().catch(() => {}), 3600);
}

/** Confetti without saving anything. `low`: show it just above the tab bar, clear of the screen's top (greeting, SOS). */
export function celebrate(text: string, emoji = '🎉', opts: { low?: boolean } = {}) {
  celebrateHook?.({ t: Date.now(), text, emoji, ...(opts.low ? { low: true } : {}) });
}

export async function removeWin(t: number) {
  wins = wins.filter((w) => w.t !== t);
  emit();
  await removeFromList(KEY, t).catch(() => {});
}

export function useWins() {
  return useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => {
        subs.delete(l);
      };
    },
    () => wins,
  );
}

export const totalSaved = (ws: Win[], sinceMs = 0) => ws.filter((w) => w.t >= sinceMs && w.saved).reduce((a, w) => a + (w.saved ?? 0), 0);
export const startOfYear = () => new Date(new Date().getFullYear(), 0, 1).getTime();
export const money = (n: number) => fmtMoney(Math.round(n), undefined, { cents: false });
