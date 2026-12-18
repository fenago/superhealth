import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

/**
 * Check logs: what the camera or the health store gave the app and how the app decided, so a check that fails on a
 * real phone can be worked out afterwards (bun scripts/replay-check-log.ts <file>). Kept only on this phone, the last
 * few, and they go nowhere unless the person sends one with the share sheet.
 *
 * In a log: color averages, camera settings, movement, timing, the numbers behind the decision, phone model and app
 * version. Never in a log: pictures, names, accounts or anything else from the health record.
 */
export type CheckKind = 'finger' | 'face' | 'health-data';
const KEEP = 4;

export const phoneFacts = () => ({
  app: `${Constants.expoConfig?.version ?? '?'} (${Platform.OS === 'ios' ? (Constants.platform?.ios?.buildNumber ?? Constants.expoConfig?.ios?.buildNumber ?? '?') : (Constants.expoConfig?.android?.versionCode ?? '?')})`,
  phone: Device.modelId ?? Device.modelName ?? '?',
  model: Device.modelName ?? '?',
  system: `${Platform.OS} ${Device.osVersion ?? ''}`.trim(),
});

const folder = () => new Directory(Paths.cache, 'check-logs');

/** Saves one log and drops the oldest. Returns its address, or null when it couldn't be saved. Never throws. */
export function saveCheckLog(kind: CheckKind, data: Record<string, unknown>): string | null {
  if (Platform.OS === 'web') return null;
  try {
    const dir = folder();
    if (!dir.exists) dir.create({ intermediates: true });
    const at = new Date();
    const name = `superhealth-${kind}-${at.toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    const file = new File(dir, name);
    file.create({ overwrite: true });
    file.write(JSON.stringify({ log: 1, kind, at: at.toISOString(), ...phoneFacts(), ...data }));
    const all = dir.list().filter((f): f is File => f instanceof File).sort((a, b) => (a.name < b.name ? 1 : -1));
    // Newest first by the time in the name, whichever check it came from.
    const time = (f: File) => f.name.replace(/^superhealth-[a-z-]*?-(?=\d{4}-)/, '');
    for (const old of all.sort((a, b) => (time(a) < time(b) ? 1 : -1)).slice(KEEP)) old.delete();
    return file.uri;
  } catch (e) {
    console.warn('check log', e);
    return null;
  }
}

/** The newest check log, if it was made in the last half hour: the one a problem report is most likely about. */
export function lastCheckLog(): { uri: string } | null {
  if (Platform.OS === 'web') return null;
  try {
    const dir = folder();
    if (!dir.exists) return null;
    const at = (f: File) => new Date(`${f.name.replace(/^superhealth-[a-z-]*?-(?=\d{4}-)/, '').slice(0, 19).replace(/^(.{10})-(..)-(..)-(..)$/, '$1T$2:$3:$4')}Z`).getTime();
    const f = dir.list().filter((x): x is File => x instanceof File).sort((a, b) => at(b) - at(a))[0];
    return f && Date.now() - at(f) < 30 * 60_000 ? { uri: f.uri } : null;
  } catch {
    return null;
  }
}

/** Opens the phone's share sheet, so the person picks who gets it. */
export async function shareCheckLog(uri: string, title: string): Promise<boolean> {
  const Sharing = require('expo-sharing') as typeof import('expo-sharing');
  if (!(await Sharing.isAvailableAsync())) return false;
  await Sharing.shareAsync(uri, { mimeType: 'application/json', UTI: 'public.json', dialogTitle: title });
  return true;
}

/** Numbers short enough to keep the file small, exact enough to run the math again. */
export const short = (v: number, places = 3) => (Number.isFinite(v) ? Math.round(v * 10 ** places) / 10 ** places : -1);
