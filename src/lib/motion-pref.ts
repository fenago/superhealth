import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

/**
 * "Moving backgrounds" in More. On by default. Off: the scenery, glows and entrance effects hold
 * still, like the phone's own Reduce Motion setting.
 */
const KEY = 'hsl-motion';
let on = true;
const subs = new Set<() => void>();

AsyncStorage.getItem(KEY)
  .then((v) => {
    on = v !== '0';
    subs.forEach((s) => s());
  })
  .catch(() => {});

export async function setMotion(v: boolean) {
  on = v;
  subs.forEach((s) => s());
  await AsyncStorage.setItem(KEY, v ? '1' : '0');
}

export const motionOn = () => on;

export const subscribeMotion = (cb: () => void) => {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
};

export function useMotion() {
  return useSyncExternalStore(subscribeMotion, motionOn, () => true);
}
