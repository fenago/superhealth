/* eslint-disable @typescript-eslint/no-require-imports */
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { cleanError, cleanMessage, type CleanError } from '@/lib/error-clean';
import AsyncStorage from '@/lib/store';

/**
 * Automatic error reports (Expo Observe), so a problem can be found even when nobody reports it.
 *
 * What goes to Expo: the error with every word that could be personal taken out (lib/error-clean.ts), where in the code
 * it happened, the app version, phone model and system, and how fast the app started. Never: anything from the health
 * record, what was typed or photographed, screen names, or an account.
 *
 * Expo Observe's own catching of errors is off, because it sends an error's text as it is. Errors reach it only
 * through `note` below. A crash's text is cleaned too, since the phone's own crash report quotes it.
 * The person can turn all of it off in More; the phone then deletes what was waiting and sends nothing.
 */
export type SeenError = CleanError & { at: number; where: string };

const KEY = 'hsl-error-reports';
const KEEP = 12;
const MOST = 40; // a start of the app never sends more than this many

type ObserveApi = typeof import('expo-observe').Observe;
/** Null on web and in an older build that doesn't have it. */
const api: ObserveApi | null = (() => {
  if (Platform.OS === 'web') return null;
  try {
    return (require('expo-observe') as typeof import('expo-observe')).Observe;
  } catch {
    return null;
  }
})();
try {
  // Right at load, before anything else can throw.
  api?.configure({ errorHandlingEnabled: false, networkTraces: false });
} catch {}

let on = true;
let installed = false;
const recent: SeenError[] = [];
const sent = new Set<string>();
const subs = new Set<() => void>();

/** The last errors on this phone, cleaned, newest first: shown in "Report a problem". */
export const recentErrors = (): SeenError[] => [...recent].reverse();

/**
 * Keeps and reports one error. `where` is a fixed label from the code ("health import"), never the person's words;
 * `part`: the names of the components that broke, sent as they are. Never throws.
 */
export function note(e: unknown, where: string, crash = false, part = ''): CleanError {
  const x = cleanError(e);
  try {
    const label = cleanMessage(where, 60) + (part ? ` ${part}` : '');
    recent.push({ ...x, at: Date.now(), where: label });
    if (recent.length > KEEP) recent.shift();
    const same = `${x.name}|${x.message}|${label}|${x.stack.split('\n')[0]}`;
    if (!on || !api || sent.has(same) || sent.size >= MOST) return x;
    sent.add(same);
    api.reportError(asError(x), { attributes: { where: label, crash } });
  } catch {}
  return x;
}

function asError(x: CleanError): Error {
  const err = new Error(x.message);
  err.name = x.name;
  err.stack = `${x.name}: ${x.message}\n${x.stack}`;
  return err;
}

/** Says that a problem report was made, by its number only, so it can be matched with the errors around it. */
export function noteReport(id: string) {
  try {
    if (on) api?.logEvent('problem.report', { attributes: { report: id } });
  } catch {}
}

/** Once, at the very start of the app (app/_layout.tsx). */
export function startErrorReports() {
  if (installed || Platform.OS === 'web') return;
  installed = true;
  AsyncStorage.getItem(KEY)
    .then((v) => {
      on = v !== '0';
      subs.forEach((f) => f());
      return api?.setConsent(on ? 'granted' : 'not-granted');
    })
    .catch(() => {});

  // Errors nobody caught. The cleaned one is passed on in a release, so the phone's crash report has no personal words.
  if (typeof ErrorUtils !== 'undefined') {
    const before = ErrorUtils.getGlobalHandler();
    ErrorUtils.setGlobalHandler((e, fatal) => {
      const x = note(e, fatal ? 'crash' : 'uncaught', !!fatal);
      before?.(__DEV__ ? e : asError(x), fatal);
    });
  }
  // Promises nobody caught fail in silence in a release, which is how a screen "just doesn't work".
  if (!__DEV__) {
    const hermes = (globalThis as { HermesInternal?: { enablePromiseRejectionTracker?: (o: object) => void } }).HermesInternal;
    hermes?.enablePromiseRejectionTracker?.({ allRejections: true, onUnhandled: (_id: number, e: unknown) => note(e, 'promise') });
  }
  // The app recovers from most failures with console.warn('what', error). Those count too.
  for (const level of ['warn', 'error'] as const) {
    const before = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      const e = args.find((a) => a instanceof Error);
      if (e) note(e, typeof args[0] === 'string' ? args[0] : 'app');
      before(...args);
    };
  }
}

/** Sends waiting reports now instead of when the app goes to the background. */
export const sendWaiting = () => api?.dispatchEvents().catch(() => {});

export async function setErrorReports(v: boolean) {
  on = v;
  subs.forEach((f) => f());
  await AsyncStorage.setItem(KEY, v ? '1' : '0');
  await api?.setConsent(v ? 'granted' : 'not-granted');
}
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
export const useErrorReports = () => useSyncExternalStore(subscribe, () => on);
