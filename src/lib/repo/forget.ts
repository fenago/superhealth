/* eslint-disable @typescript-eslint/no-require-imports */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { closeDBForErase, dbAvailable, ENC_DB, KEY_ITEM, KEY_OPTIONS, PLAIN_DB } from '@/lib/db';

/**
 * Forget everything stored on this phone's database, with nothing left behind:
 * 1. close the database and keep it closed until the app restarts,
 * 2. delete the database files (encrypted and any old plaintext one, with their -wal/-shm),
 * 3. delete the encryption key from the Keychain (crypto-shred: any copy of the file is now unreadable),
 * 4. clear the raw AsyncStorage (pre-database copy and anything else in it),
 * 5. delete saved health photos and files (health/, journal/), files waiting to be read, and every backup copy.
 *
 * The caller (privacy.ts eraseEverything) also cancels notifications, the geofence, widgets, the
 * Google key and the session, then restarts the app. Returns false if any step failed; every step runs.
 */
export async function forgetEverything(): Promise<boolean> {
  let ok = true;
  const step = async (f: () => unknown) => {
    try {
      await f();
    } catch (e) {
      console.warn('forgetEverything step failed', e);
      ok = false;
    }
  };

  const SQLite = closeDBForErase();
  if (SQLite) {
    for (const name of [ENC_DB, PLAIN_DB]) {
      try {
        SQLite.deleteDatabaseSync(name);
      } catch (e) {
        // "not found" is fine; anything else is a failure.
        if (!/not ?found|no such|does not exist|doesn't exist/i.test(String(e))) {
          console.warn(`Could not delete ${name}`, e);
          ok = false;
        }
      }
    }
  }
  await step(async () => {
    if (!dbAvailable) return;
    const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
    await SecureStore.deleteItemAsync(KEY_ITEM, KEY_OPTIONS);
  });
  await step(() => AsyncStorage.clear());
  await step(async () => {
    if (!dbAvailable) return;
    const { Directory, Paths } = require('expo-file-system') as typeof import('expo-file-system');
    const dir = new Directory(Paths.document, 'health');
    if (dir.exists) dir.delete();
    (require('@/lib/repo/db-swap') as typeof import('@/lib/repo/db-swap')).eraseCopies();
  });
  return ok;
}
