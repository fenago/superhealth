/* eslint-disable @typescript-eslint/no-require-imports */
import AsyncStorage from '@/lib/store';
import { loadStoredDrugData, refreshDrugData } from '@/lib/drug-refresh';
import { setRxClassStore } from '@/lib/rxclass';

/**
 * At startup, well after the first screen (src/app/_layout.tsx): use the newest medicine lists saved on
 * the phone, then download any list that is due, on Wi-Fi only (the Cost Plus list is about 4 MB).
 * Whole lists only, so nothing about the person or their medicines is sent.
 */
async function onWifi(): Promise<boolean> {
  try {
    const N = require('expo-network') as typeof import('expo-network');
    const s = await N.getNetworkStateAsync();
    return s.isConnected !== false && (s.type === N.NetworkStateType.WIFI || s.type === N.NetworkStateType.ETHERNET);
  } catch {
    return false;
  }
}

export async function drugDataAtStartup(): Promise<void> {
  setRxClassStore(AsyncStorage);
  await loadStoredDrugData(AsyncStorage);
  if (await onWifi()) await refreshDrugData(AsyncStorage);
}
