/* eslint-disable @typescript-eslint/no-require-imports */
import AsyncStorage from '@/lib/store';
import { loadStoredDrugData, refreshDrugData } from '@/lib/drug-refresh';
import { loadStoredPrices, refreshPrices } from '@/lib/price-file';
import { loadStoredLabcorp, refreshLabcorp } from '@/lib/labcorp-ondemand';
import { setRxClassStore } from '@/lib/rxclass';
import { loadStoredLibrary, rebuildLibrary, refreshLibrary } from '@/lib/library';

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
  // The weekly lab, video-visit and care price file (small, one file for everyone).
  await loadStoredPrices(AsyncStorage);
  // Labcorp OnDemand's full test list with prices (same weekly job, same repository).
  await loadStoredLabcorp(AsyncStorage);
  // The resource library and approved health links (library.ts), from the same GitHub repository.
  await loadStoredLibrary(AsyncStorage);
  if (await onWifi()) {
    await refreshPrices(AsyncStorage);
    await refreshLabcorp(AsyncStorage);
    rebuildLibrary();
    await refreshLibrary(AsyncStorage);
    await refreshDrugData(AsyncStorage);
  }
}
