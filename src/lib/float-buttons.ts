import { usePathname } from 'expo-router';
import { useEffect, useSyncExternalStore } from 'react';
import { AccessibilityInfo, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { useReportFlag } from '@/lib/report-flag';
import { FAB_SPACE, useVoicePrefs } from '@/lib/voice-mode';

/**
 * The two floating buttons (chat, and "Report a problem" above it) must never sit on something the person wants to
 * tap. They tuck away while a page scrolls down and come back when it scrolls up or reaches its end, where pages
 * keep room for them (useFloatSpace). They stay off the setup screens, whose own buttons are at the bottom; there
 * "Report a problem" is in the top row. With a screen reader on they never tuck away.
 */
let tucked = false;
let reader = false;
let lastY = 0;
let moved = 0;
const subs = new Set<() => void>();
const set = (v: boolean) => {
  if (v === tucked) return;
  tucked = v;
  subs.forEach((f) => f());
};
AccessibilityInfo.isScreenReaderEnabled?.()
  .then((v) => (reader = v))
  .catch(() => {});
AccessibilityInfo.addEventListener?.('screenReaderChanged', (v) => {
  reader = v;
  if (v) set(false);
});

/** For a page's onScroll. */
export function onFloatScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
  const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
  const y = contentOffset.y;
  const dy = y - lastY;
  lastY = y;
  if (reader || y <= 8 || y + layoutMeasurement.height >= contentSize.height - 12) {
    moved = 0;
    return set(false);
  }
  // A small shake of the finger changes nothing.
  moved = Math.sign(dy) === Math.sign(moved) ? moved + dy : dy;
  if (moved > 16) set(true);
  else if (moved < -16) set(false);
}

/** Setup screens: their Next, Back and Skip are where the buttons would float. */
export const isSetup = (path: string) => path === '/start' || path === '/tools/interview';

/** Should the floating buttons show right now? */
export function useFloatShown(): boolean {
  const path = usePathname();
  const t = useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => tucked, () => false);
  // A new page starts with them showing.
  useEffect(() => {
    lastY = 0;
    moved = 0;
    set(false);
  }, [path]);
  return !t && !isSetup(path);
}

/** Extra room at the end of a page so its last lines scroll clear of both buttons. */
export function useFloatSpace(): number {
  const { fab } = useVoicePrefs();
  return (fab ? FAB_SPACE : 0) + (useReportFlag() ? 44 : 0);
}
