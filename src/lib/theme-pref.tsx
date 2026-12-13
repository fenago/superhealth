import AsyncStorage from '@/lib/store';
import { createContext, PropsWithChildren, useContext, useEffect, useState } from 'react';
import { AccessibilityInfo, Appearance, Platform, useWindowDimensions } from 'react-native';

import { useColorScheme } from '@/hooks/use-color-scheme';

export type ThemePref = 'system' | 'light' | 'dark';
type Scheme = 'light' | 'dark';
const KEY = 'hsl-theme';

/** Text size at or above this (iOS "Extra Extra Extra Large" and up) counts as "larger text". */
const LARGE_TEXT = 1.3;

type Ctx = {
  pref: ThemePref;
  setPref: (p: ThemePref) => void;
  scheme: Scheme;
  /** True when "System" picked light because Reduce Transparency or larger text is on. */
  calmLight: boolean;
};
const ThemeCtx = createContext<Ctx>({ pref: 'system', setPref: () => {}, scheme: 'light', calmLight: false });

/**
 * The scheme the app is drawing right now, for style constants that can't call a hook
 * (`OnScene`, `sceneShadow` in scene.tsx). Updated on every provider render.
 */
let active: Scheme = 'light';
export const activeScheme = (): Scheme => active;
/** Idempotent: the same inputs always write the same value, so calling it while rendering is safe. */
const remember = (s: Scheme) => {
  active = s;
};

/** Reduce Transparency (iOS). Read here directly so this file stays free of UI imports. */
function useReduceTransparencyFlag() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    AccessibilityInfo.isReduceTransparencyEnabled().then(setOn).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setOn);
    return () => sub.remove();
  }, []);
  return on;
}

/**
 * Light, Dark or System. Saved on this phone only.
 * - Light / Dark: always that.
 * - System: follows the phone, except it picks the calm light look when Reduce Transparency
 *   or larger text is on (easier to read: solid paper surfaces, no moving video).
 */
export function ThemePrefProvider({ children }: PropsWithChildren) {
  const [pref, setPrefState] = useState<ThemePref>('system');
  const system = useColorScheme();
  const { fontScale } = useWindowDimensions();
  const reduceTransparency = useReduceTransparencyFlag();

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((v) => {
        if (v === 'light' || v === 'dark' || v === 'system') setPrefState(v);
      })
      .catch(() => {});
  }, []);

  const setPref = (p: ThemePref) => {
    setPrefState(p);
    AsyncStorage.setItem(KEY, p).catch(() => {});
  };

  const calmLight = pref === 'system' && (reduceTransparency || fontScale >= LARGE_TEXT);
  const scheme: Scheme = pref === 'light' || pref === 'dark' ? pref : calmLight ? 'light' : system === 'dark' ? 'dark' : 'light';
  // Written during render (not in an effect) so children that read OnScene in this same render see it.
  remember(scheme);

  // Native parts (tab bar, headers, alerts, keyboard) follow the app. Only force a scheme when the app
  // chose one; "auto" otherwise, so `useColorScheme` keeps reporting the phone's real setting.
  const override = pref !== 'system' ? pref : calmLight ? 'light' : 'auto';
  useEffect(() => {
    if (Platform.OS !== 'web') Appearance.setColorScheme(override);
  }, [override]);

  return <ThemeCtx.Provider value={{ pref, setPref, scheme, calmLight }}>{children}</ThemeCtx.Provider>;
}

export const useThemePref = () => useContext(ThemeCtx);
