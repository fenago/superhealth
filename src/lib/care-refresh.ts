/* eslint-disable @typescript-eslint/no-require-imports */
import { Platform } from 'react-native';

import { CARE_FILES, careFile, setCareFile, validCareFile, type CareFile, type CareFileName } from '@/lib/care-finder';
import AsyncStorage from '@/lib/store';

/**
 * Keeps the care finder's lists fresh (HRSA health centers, Care Compare ratings, ZIP centers).
 *
 * The app ships with a dated copy (src/data/care/). About once a month, in the background, it downloads
 * the newest committed copy of the same public files from the project's GitHub (like the AI persona),
 * checks it, and keeps it in the app's own folder. The request carries nothing about the person: it's
 * the same plain file for everyone. If anything fails, the bundled copy keeps working offline.
 * To publish new data: run scripts/fetch-hrsa.ts and scripts/fetch-care-compare.ts, then commit.
 */
export const CARE_DATA_URL = 'https://raw.githubusercontent.com/fenago/superhealth/HEAD/src/data/care/';
const CHECKED = 'care-data-checked';
const MONTH = 30 * 86_400_000;

type FS = typeof import('expo-file-system');
function fs(): FS | null {
  if (Platform.OS === 'web') return null;
  try {
    return require('expo-file-system') as FS;
  } catch {
    return null;
  }
}

function fileFor(F: FS, name: CareFileName) {
  const dir = new F.Directory(F.Paths.document, 'care');
  dir.create({ intermediates: true, idempotent: true });
  return new F.File(dir, name);
}

let loaded: Promise<void> | null = null;

/** Load any newer copies saved by an earlier refresh. Safe to call often; runs once. */
export function loadSavedCareData(): Promise<void> {
  if (loaded) return loaded;
  loaded = (async () => {
    const F = fs();
    if (!F) return;
    for (const name of CARE_FILES) {
      try {
        const f = fileFor(F, name);
        if (!f.exists) continue;
        const j = JSON.parse(await f.text()) as CareFile;
        if (validCareFile(name, j) && j.asOf >= careFile(name).asOf) setCareFile(name, j);
      } catch {
        // A damaged copy is ignored; the bundled list stays in use.
      }
    }
  })();
  return loaded;
}

let running = false;

/** Download newer lists when the last check was a month or more ago. Never throws. */
export async function refreshCareData(force = false): Promise<void> {
  const F = fs();
  if (!F || running) return;
  running = true;
  try {
    const last = Number(await AsyncStorage.getItem(CHECKED).catch(() => null)) || 0;
    if (!force && Date.now() - last < MONTH) return;
    for (const name of CARE_FILES) {
      try {
        const res = await fetch(CARE_DATA_URL + name);
        if (!res.ok) continue;
        const j = (await res.json()) as CareFile;
        if (!validCareFile(name, j) || j.asOf <= careFile(name).asOf) continue;
        await fileFor(F, name).write(JSON.stringify(j));
        setCareFile(name, j);
      } catch {
        // Try again next month; the current list keeps working.
      }
    }
    await AsyncStorage.setItem(CHECKED, String(Date.now())).catch(() => {});
  } finally {
    running = false;
  }
}

/** Before a search: load saved copies, and start the monthly check in the background. */
export async function prepareCareData(): Promise<void> {
  await loadSavedCareData();
  refreshCareData().catch(() => {});
}
