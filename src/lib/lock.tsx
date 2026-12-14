import AsyncStorage from '@/lib/store';
import * as LocalAuthentication from 'expo-local-authentication';
import { SymbolView } from 'expo-symbols';
import { createContext, PropsWithChildren, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Modal, Platform, Text, View } from 'react-native';

import { Button } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';

const KEY = 'hsl-lock';
const RELOCK_AFTER = 60_000;
type Ctx = { enabled: boolean; supported: boolean; method: string; setEnabled: (on: boolean) => Promise<boolean> };
const LockCtx = createContext<Ctx>({ enabled: false, supported: false, method: 'Face ID', setEnabled: async () => false });

// The system Face ID sheet makes the app briefly "inactive". This flag stops that from being read as
// leaving the app, which used to start a loop of prompts.
let authenticating = false;
async function check(prompt: string) {
  if (authenticating) return false;
  authenticating = true;
  try {
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: prompt, disableDeviceFallback: false, cancelLabel: 'Not now' });
    return r.success;
  } catch {
    return false;
  } finally {
    // iOS sends "active" a moment after the sheet closes; let that pass first.
    setTimeout(() => {
      authenticating = false;
    }, 800);
  }
}

/**
 * Family profiles stay behind the lock (version 2, Phase 6): with the app lock on, opening another
 * person's health asks for Face ID or a fingerprint first. True when it may open (or the lock is off).
 */
export async function unlockPerson(prompt: string): Promise<boolean> {
  if (Platform.OS === 'web') return true;
  if ((await AsyncStorage.getItem(KEY).catch(() => null)) !== '1') return true;
  return check(prompt);
}

/** Optional Face ID / Touch ID / fingerprint / passcode lock over the whole app. */
export function LockProvider({ children }: PropsWithChildren) {
  const c = useTheme();
  const [enabled, setEnabledState] = useState(false);
  const [supported, setSupported] = useState(false);
  const [method, setMethod] = useState(Platform.OS === 'ios' ? 'Face ID' : 'fingerprint');
  // null = still checking, so private info never flashes before the lock appears.
  const [locked, setLocked] = useState<boolean | null>(Platform.OS === 'web' ? false : null);
  const [cover, setCover] = useState(false);
  const leftAt = useRef(0);
  const enabledRef = useRef(false);

  const unlock = async () => {
    if (await check('Unlock Super Health')) setLocked(false);
  };

  useEffect(() => {
    if (Platform.OS === 'web') return;
    (async () => {
      const ok = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
      setSupported(ok);
      const types = await LocalAuthentication.supportedAuthenticationTypesAsync().catch(() => [] as LocalAuthentication.AuthenticationType[]);
      const T = LocalAuthentication.AuthenticationType;
      if (types.includes(T.FACIAL_RECOGNITION)) setMethod(Platform.OS === 'ios' ? 'Face ID' : 'face unlock');
      else if (types.includes(T.FINGERPRINT)) setMethod(Platform.OS === 'ios' ? 'Touch ID' : 'fingerprint');
      const on = ok && (await AsyncStorage.getItem(KEY)) === '1';
      enabledRef.current = on;
      setEnabledState(on);
      setLocked(on);
      if (on) unlock();
    })().catch(() => setLocked(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lock again only after a real trip away from the app of more than a minute.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (authenticating) return;
      if (s !== 'active') {
        if (enabledRef.current) setCover(true); // hide info in the app switcher
        if (s === 'background' && !leftAt.current) leftAt.current = Date.now();
        return;
      }
      setCover(false);
      const away = leftAt.current ? Date.now() - leftAt.current : 0;
      leftAt.current = 0;
      if (enabledRef.current && away > RELOCK_AFTER) {
        setLocked(true);
        unlock();
      }
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setEnabled = async (on: boolean) => {
    if (!(await check(on ? 'Turn on the app lock' : 'Turn off the app lock'))) return false;
    enabledRef.current = on;
    setEnabledState(on);
    await AsyncStorage.setItem(KEY, on ? '1' : '0').catch(() => {});
    return true;
  };

  const hidden = locked !== false;
  return (
    <LockCtx.Provider value={{ enabled, supported, method, setEnabled }}>
      {children}
      {cover && !hidden ? <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.background }} /> : null}
      {/* While we check whether the lock is on: a plain cover, not a native modal. A modal that presents
          and dismisses at every launch, racing the tab bar and the welcome screens, is what froze new installs. */}
      {locked === null ? <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 1000, elevation: 1000, backgroundColor: c.background }} /> : null}
      <Modal visible={locked === true} animationType="none" presentationStyle="fullScreen" onRequestClose={() => {}}>
        <View style={{ flex: 1, backgroundColor: c.background, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32 }}>
          {locked ? (
            <>
              <SymbolView name={{ ios: 'lock.fill', android: 'lock' }} size={48} tintColor={c.accent} />
              <Text style={{ color: c.text, fontSize: 24, fontWeight: '700' }}>Super Health is locked</Text>
              <Text style={{ color: c.textSecondary, fontSize: 16, textAlign: 'center' }}>Your health info stays hidden until you unlock.</Text>
              <Button title={`Unlock with ${method}`} onPress={unlock} />
            </>
          ) : null}
        </View>
      </Modal>
    </LockCtx.Provider>
  );
}

export const useLock = () => useContext(LockCtx);
