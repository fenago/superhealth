import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

/**
 * Simple mode, for grandparents or anyone who wants less on screen: four big buttons, extra-large
 * text, everything read aloud. A family member can turn it on from More > Simple mode and pick
 * who "Call family" rings.
 */
const KEY = 'hsl-simple';
let on = false;
const subs = new Set<(v: boolean) => void>();

AsyncStorage.getItem(KEY)
  .then((v) => {
    on = v === '1';
    subs.forEach((s) => s(on));
  })
  .catch(() => {});

export async function setSimple(v: boolean) {
  on = v;
  subs.forEach((s) => s(on));
  await AsyncStorage.setItem(KEY, v ? '1' : '0');
}

const subscribe = (cb: () => void) => {
  const f = () => cb();
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};

export function useSimple() {
  return useSyncExternalStore(subscribe, () => on);
}
