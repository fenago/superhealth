import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { createContext, PropsWithChildren, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Platform, Text, View } from 'react-native';

import { Button } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';

const KEY = 'hsl-lock';
type Ctx = { enabled: boolean; supported: boolean; setEnabled: (on: boolean) => Promise<boolean> };
const LockCtx = createContext<Ctx>({ enabled: false, supported: false, setEnabled: async () => false });

async function check(prompt: string) {
  const r = await LocalAuthentication.authenticateAsync({ promptMessage: prompt, disableDeviceFallback: false });
  return r.success;
}

function lockAndAsk(setLocked: (v: boolean) => void) {
  setLocked(true);
  check('Unlock Super Health').then((ok) => ok && setLocked(false));
}

/** Optional Face ID / Touch ID / passcode lock over the whole app, so others can't read your info. */
export function LockProvider({ children }: PropsWithChildren) {
  const c = useTheme();
  const [enabled, setEnabledState] = useState(false);
  const [supported, setSupported] = useState(false);
  const [locked, setLocked] = useState(false);
  const leftAt = useRef(0);


  useEffect(() => {
    if (Platform.OS === 'web') return;
    (async () => {
      const ok = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
      setSupported(ok);
      const on = (await AsyncStorage.getItem(KEY)) === '1';
      setEnabledState(on && ok);
      if (on && ok) lockAndAsk(setLocked);
    })().catch(() => {});
  }, []);

  // Lock again when the app has been in the background for more than a minute.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') leftAt.current = Date.now();
      if (s === 'active' && enabled && leftAt.current && Date.now() - leftAt.current > 60_000) lockAndAsk(setLocked);
    });
    return () => sub.remove();
  }, [enabled]);


  const setEnabled = async (on: boolean) => {
    if (!(await check(on ? 'Turn on the app lock' : 'Turn off the app lock'))) return false;
    setEnabledState(on);
    await AsyncStorage.setItem(KEY, on ? '1' : '0').catch(() => {});
    return true;
  };

  return (
    <LockCtx.Provider value={{ enabled, supported, setEnabled }}>
      {children}
      {locked ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.background, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32 }}>
          <Text style={{ fontSize: 44 }}>🔒</Text>
          <Text style={{ color: c.text, fontSize: 22, fontWeight: '800' }}>Super Health is locked</Text>
          <Text style={{ color: c.textSecondary, fontSize: 15, textAlign: 'center' }}>Your list and health info are hidden until you unlock.</Text>
          <Button title="Unlock" onPress={() => lockAndAsk(setLocked)} />
        </View>
      ) : null}
    </LockCtx.Provider>
  );
}

export const useLock = () => useContext(LockCtx);
