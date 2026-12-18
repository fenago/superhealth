import * as Speech from 'expo-speech';
import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

import { formatLang } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { ttsLocale } from '@/lib/languages';
import AsyncStorage from '@/lib/store';

/**
 * The spoken coach for every check: people are lying down, walking, or holding the phone away, where they can't read.
 * On by default, with a switch on each check. When a screen reader is on it does the talking, so two voices never mix.
 */
const KEY = 'hsl-voice-cues';
let on = true;
let reader = false;
let started = false;
const listeners = new Set<(v: boolean) => void>();

function begin() {
  if (started) return;
  started = true;
  AsyncStorage.getItem(KEY)
    .then((v) => {
      on = v !== 'off';
      listeners.forEach((f) => f(on));
    })
    .catch(() => {});
  AccessibilityInfo.isScreenReaderEnabled()
    .then((v) => (reader = v))
    .catch(() => {});
  AccessibilityInfo.addEventListener('screenReaderChanged', (v) => (reader = v));
}

/** Say it. `now`: cut off what is being said. `force`: the person asked to hear it. Resolves when it has been said (or wasn't). */
export function speakCue(text: string, lang: string, o: { now?: boolean; force?: boolean } = {}): Promise<void> {
  begin();
  const s = text.trim();
  if (!s || Platform.OS === 'web') return Promise.resolve();
  if (reader && !o.force) {
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibilityWithOptions(s, { queue: !o.now });
    else AccessibilityInfo.announceForAccessibility(s);
    return new Promise((r) => setTimeout(r, Math.min(6000, 400 + s.length * 60)));
  }
  if (!on && !o.force) return Promise.resolve();
  if (o.now) Speech.stop();
  return new Promise((done) => {
    // A voice that never reports back must not hold up a check.
    const late = setTimeout(done, 2500 + s.length * 90);
    const end = () => {
      clearTimeout(late);
      done();
    };
    Speech.speak(s, { language: ttsLocale(lang), rate: 0.97, onDone: end, onStopped: end, onError: end });
  });
}

/** The same, in the app's language, for code outside a screen. */
export const cue = (text: string, o?: { now?: boolean; force?: boolean }) => speakCue(text, formatLang(), o);

/** Voice for a check screen: `cue` says a line in the person's language. Stops talking when the screen closes. */
export function useCues() {
  const { lang } = useLang();
  useEffect(() => {
    begin();
    return () => {
      Speech.stop();
    };
  }, []);
  return useCallback((text: string, o?: { now?: boolean; force?: boolean }) => speakCue(text, lang, o), [lang]);
}

/** The voice switch. */
export function useVoiceOn(): [boolean, (v: boolean) => void] {
  const [v, setV] = useState(on);
  useEffect(() => {
    begin();
    const f = (x: boolean) => setV(x);
    listeners.add(f);
    return () => {
      listeners.delete(f);
    };
  }, []);
  const set = useCallback((x: boolean) => {
    on = x;
    if (!x) Speech.stop();
    listeners.forEach((f) => f(x));
    AsyncStorage.setItem(KEY, x ? 'on' : 'off').catch(() => {});
  }, []);
  return [v, set];
}
