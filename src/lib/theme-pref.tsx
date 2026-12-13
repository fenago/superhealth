import AsyncStorage from '@/lib/store';
import { createContext, Fragment, PropsWithChildren, useContext, useEffect, useState } from 'react';
import { Appearance, Platform } from 'react-native';

import { useColorScheme } from '@/hooks/use-color-scheme';

export type ThemePref = 'system' | 'light' | 'dark';
// v2: choices saved by older builds (which defaulted to the phone's setting) are ignored, so everyone starts in Dark.
const KEY = 'hsl-theme-v2';

type Ctx = { pref: ThemePref; setPref: (p: ThemePref) => void; scheme: 'light' | 'dark' };
const ThemeCtx = createContext<Ctx>({ pref: 'dark', setPref: () => {}, scheme: 'dark' });

/**
 * The scheme in use right now, for module-level helpers that can't call hooks (OnScene, sceneShadow).
 * Kept in step by ThemePrefProvider; components that read it also re-render through useTheme().
 */
let currentPref: ThemePref = 'dark';
export const currentScheme = (): 'light' | 'dark' =>
  currentPref === 'system' ? (Appearance.getColorScheme() === 'light' ? 'light' : 'dark') : currentPref;

/** Appearance: Dark (default), Light, or Match my phone. Saved on this phone only. */
export function ThemePrefProvider({ children }: PropsWithChildren) {
  const [pref, setPrefState] = useState<ThemePref>('dark');
  const [loaded, setLoaded] = useState(false);
  const system = useColorScheme();

  const apply = (p: ThemePref) => {
    // Lets native parts (tab bar, headers, alerts, keyboard) follow the app's choice too.
    if (Platform.OS !== 'web') Appearance.setColorScheme(p === 'system' ? 'auto' : p);
  };

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((v) => {
        const p: ThemePref = v === 'light' || v === 'system' ? v : 'dark';
        currentPref = p;
        setPrefState(p);
        apply(p);
      })
      .catch(() => apply('dark'))
      .finally(() => setLoaded(true));
  }, []);

  const setPref = (p: ThemePref) => {
    currentPref = p;
    setPrefState(p);
    apply(p);
    AsyncStorage.setItem(KEY, p).catch(() => {});
  };

  const scheme: 'light' | 'dark' = pref === 'system' ? (system === 'light' ? 'light' : 'dark') : pref;
  // Wait for the saved choice (a few ms; the splash is still up) so the app doesn't flash dark then light.
  // Keyed on the scheme: a change re-mounts the screens so every color (OnScene, Frost, memoized
  // views) switches at once. Navigation state lives in the router's container, so you stay where you are.
  return (
    <ThemeCtx.Provider value={{ pref, setPref, scheme }}>
      {loaded ? <Fragment key={scheme}>{children}</Fragment> : null}
    </ThemeCtx.Provider>
  );
}

export const useThemePref = () => useContext(ThemeCtx);
