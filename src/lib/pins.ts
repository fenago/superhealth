import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

/** Tools the person hearted. They show first in Home's "Now for you". Stays on the phone. */
const KEY = 'hsl-pins';
let pins: string[] = [];
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

AsyncStorage.getItem(KEY)
  .then((s) => {
    if (s) {
      pins = JSON.parse(s);
      emit();
    }
  })
  .catch(() => {});

export async function togglePin(id: string) {
  pins = pins.includes(id) ? pins.filter((x) => x !== id) : [id, ...pins];
  emit();
  await AsyncStorage.setItem(KEY, JSON.stringify(pins)).catch(() => {});
}

export const isPinned = (id: string) => pins.includes(id);

export function usePins(): string[] {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => pins,
    () => pins,
  );
}
