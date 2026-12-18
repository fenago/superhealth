import { useSyncExternalStore } from 'react';

import AsyncStorage from '@/lib/store';

/** Whether the small "Report a problem" button floats on every screen (More can hide it). */
const KEY = 'hsl-report-button';
let on = true;
const subs = new Set<() => void>();
AsyncStorage.getItem(KEY)
  .then((v) => {
    on = v !== '0';
    subs.forEach((f) => f());
  })
  .catch(() => {});

export async function setReportFlag(v: boolean) {
  on = v;
  subs.forEach((f) => f());
  await AsyncStorage.setItem(KEY, v ? '1' : '0');
}
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
export const useReportFlag = () => useSyncExternalStore(subscribe, () => on);
