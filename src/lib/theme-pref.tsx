import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, PropsWithChildren, useContext, useEffect, useState } from 'react';
import { Appearance, Platform } from 'react-native';

import { useColorScheme } from '@/hooks/use-color-scheme';

export type ThemePref = 'system' | 'light' | 'dark';
const KEY = 'hsl-theme';

type Ctx = { pref: ThemePref; setPref: (p: ThemePref) => void; scheme: 'light' | 'dark' };
const ThemeCtx = createContext<Ctx>({ pref: 'system', setPref: () => {}, scheme: 'light' });

/** Light, Dark or System (follows the phone). Saved on this phone only. */
export function ThemePrefProvider({ children }: PropsWithChildren) {
  const [pref, setPrefState] = useState<ThemePref>('system');
  const system = useColorScheme();

  const apply = (p: ThemePref) => {
    // Lets native parts (tab bar, headers, alerts, keyboard) follow the app's choice too.
    if (Platform.OS !== 'web') Appearance.setColorScheme(p === 'system' ? 'auto' : p);
  };

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((v) => {
        if (v === 'light' || v === 'dark' || v === 'system') {
          setPrefState(v);
          apply(v);
        }
      })
      .catch(() => {});
  }, []);

  const setPref = (p: ThemePref) => {
    setPrefState(p);
    apply(p);
    AsyncStorage.setItem(KEY, p).catch(() => {});
  };

  // The app always uses the TIDE scenery (white text on a calm, moving scene), so native parts stay dark too.
  void system;
  const scheme = 'dark' as const;
  useEffect(() => {
    if (Platform.OS !== 'web') Appearance.setColorScheme('dark');
  }, [pref]);
  return <ThemeCtx.Provider value={{ pref, setPref, scheme }}>{children}</ThemeCtx.Provider>;
}

export const useThemePref = () => useContext(ThemeCtx);
