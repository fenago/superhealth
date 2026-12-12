import AsyncStorage from '@react-native-async-storage/async-storage';
import { Accelerometer } from 'expo-sensors';
import { Platform } from 'react-native';

/**
 * Fall check-in. While Super Health is open, the motion sensor watches for the pattern of a fall:
 * a moment of free fall (near 0 g), a hard impact (over ~2.5 g), then the phone lying still.
 * Then the app asks "Are you OK?" out loud and, with no answer, gets help ready.
 * Phones can only do this reliably while the app is open; it is a helper, not a medical alert device.
 */
export const FALL_KEY = 'hsl-fall-on';
export const fallSupported = Platform.OS !== 'web';

export const fallOn = async () => (await AsyncStorage.getItem(FALL_KEY)) === '1';
export async function setFallOn(on: boolean) {
  await AsyncStorage.setItem(FALL_KEY, on ? '1' : '0');
  listeners.forEach((l) => l());
}

const listeners = new Set<() => void>();
export function onFallSetting(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

let triggerTest: (() => void) | null = null;
export const setTestHandler = (fn: (() => void) | null) => {
  triggerTest = fn;
};
/** Show the check-in now, to practice. */
export const testFall = () => triggerTest?.();

/** Start watching. Calls onFall when free fall → impact → stillness is seen. Returns stop(). */
export function watchFalls(onFall: () => void): () => void {
  Accelerometer.setUpdateInterval(50);
  let freeAt = 0;
  let impactAt = 0;
  let still: number[] = [];
  const sub = Accelerometer.addListener(({ x, y, z }) => {
    const g = Math.sqrt(x * x + y * y + z * z);
    const now = Date.now();
    if (g < 0.35) freeAt = now;
    if (freeAt && now - freeAt < 1000 && g > 2.5) {
      impactAt = now;
      freeAt = 0;
      still = [];
    }
    if (impactAt) {
      const since = now - impactAt;
      if (since > 500 && since < 3500) still.push(g);
      if (since >= 3500) {
        const avg = still.reduce((a, b) => a + b, 0) / Math.max(1, still.length);
        const spread = Math.max(...still) - Math.min(...still);
        impactAt = 0;
        if (still.length > 20 && Math.abs(avg - 1) < 0.25 && spread < 0.5) onFall();
      }
    }
  });
  return () => sub.remove();
}
