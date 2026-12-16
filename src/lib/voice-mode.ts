import * as Speech from 'expo-speech';
import { useSyncExternalStore } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

import { announce } from '@/lib/haptics';
import type { Lang } from '@/lib/i18n';
import AsyncStorage from '@/lib/store';

/**
 * Hands-free voice: the setting (More > Hands-free voice), the slow speaking rate, whether the voice
 * sheet is open, and one way to say things out loud.
 *
 * Saying things: with VoiceOver or TalkBack on, the words go to the screen reader
 * (announceForAccessibility) instead of expo-speech, so nothing is spoken twice at once.
 */

const KEY = 'hsl-voice-mode';
/**
 * muted: the app shows its answers as text and does not talk out loud (the default; the Sound button).
 * fab: the chat button floating on every screen (on by default; More turns it off). `on` is the old
 * hands-free setting, no longer used.
 */
type Prefs = { on: boolean; slow: boolean; muted: boolean; fab: boolean };
let prefs: Prefs = { on: false, slow: false, muted: true, fab: true };
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());
const subscribe = (cb: () => void) => {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
};

AsyncStorage.getItem(KEY)
  .then((v) => {
    if (!v) return;
    const p = JSON.parse(v);
    prefs = { on: !!p.on, slow: !!p.slow, muted: p.muted !== false, fab: p.fab !== false };
    emit();
  })
  .catch(() => {});

export async function setVoicePrefs(patch: Partial<Prefs>) {
  prefs = { ...prefs, ...patch };
  emit();
  await AsyncStorage.setItem(KEY, JSON.stringify(prefs)).catch(() => {});
}
export const voicePrefs = () => prefs;
export const useVoicePrefs = () => useSyncExternalStore(subscribe, voicePrefs, voicePrefs);
/**
 * Extra room at the bottom of a scrolling screen so its last lines can scroll clear of the floating
 * chat button (components/voice-mode.tsx VoiceFab: 56 high, just above the tab bar). 0 when it is off.
 */
export const FAB_SPACE = 64;
export const useFabSpace = () => (useVoicePrefs().fab ? FAB_SPACE : 0);

/* ------------------------------ the voice sheet ------------------------------ */

let open = false;
let listenFirst = false;
/** Open the chat over the current screen. listen: start the mic at once (the mic buttons); otherwise type first. */
export function openVoiceMode(listen = false) {
  open = true;
  listenFirst = listen === true;
  emit();
}
/** Read once by the sheet when it opens. */
export function takeListenFirst() {
  const v = listenFirst;
  listenFirst = false;
  return v;
}
export function closeVoiceMode() {
  open = false;
  Speech.stop();
  emit();
}
const isOpen = () => open;
export const useVoiceOpen = () => useSyncExternalStore(subscribe, isOpen, isOpen);

/* ------------------------------ screen reader ------------------------------ */

let reader = false;
if (Platform.OS !== 'web') {
  AccessibilityInfo.isScreenReaderEnabled()
    .then((v) => {
      reader = v;
      emit();
    })
    .catch(() => {});
  AccessibilityInfo.addEventListener('screenReaderChanged', (v) => {
    reader = v;
    emit();
  });
}
export const screenReaderOn = () => reader;
export const useScreenReader = () => useSyncExternalStore(subscribe, screenReaderOn, screenReaderOn);

/* --------------------------------- speaking --------------------------------- */

/** Voices for the app's languages. Haitian Creole has no phone voice; French is the closest. */
export const SPEECH_LANG: Record<Lang, string> = { en: 'en-US', es: 'es-US', ht: 'fr-FR' };
export const RATE = { normal: 0.95, slow: 0.72 };

/**
 * Say `text` out loud in the app's language, at the person's speed. `onDone` runs when it has
 * finished (or, with a screen reader, after about the time it takes to read).
 */
export function sayOut(text: string, lang: Lang, onDone?: () => void) {
  const s = text.trim();
  if (!s) {
    onDone?.();
    return;
  }
  if (reader) {
    announce(s);
    if (onDone) setTimeout(onDone, Math.min(20000, 1200 + s.length * (prefs.slow ? 85 : 65)));
    return;
  }
  Speech.stop();
  let called = false;
  const done = () => {
    if (called) return;
    called = true;
    onDone?.();
  };
  Speech.speak(s, { language: SPEECH_LANG[lang], rate: prefs.slow ? RATE.slow : RATE.normal, onDone: done, onError: done });
}

export function stopSaying() {
  Speech.stop();
}
