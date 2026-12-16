import { useEffect, useState } from 'react';

import type { Audience } from '@/lib/pocket-graph/core/query';
import AsyncStorage from '@/lib/store';

/**
 * "Let my own cloud AI see sensitive results" (Foundation: privacy). One switch, OFF by default.
 *
 * Sensitive results (HIV, STD, pregnancy, drug screens: the lab catalog's `sensitive` flag and
 * sensitive.ts) are kept out of everything sent to the person's OWN cloud AI key (Google, Anthropic
 * or Ollama) unless they turn this on. Gemma on the phone always sees everything; nothing changes there.
 *
 * What this switch never changes, on or off: sensitive results never appear in notifications or on
 * Home, are never asked about in check-ins, never go in a URL and never go to any Super Health server.
 * It does not replace the per-kind cloud consent (consent.ts): a sensitive lab still needs the kind
 * it belongs to ("list", "health", "notes") to be allowed for that key.
 *
 * Only the person's tap in AI settings (tools/ai-settings.tsx, after a confirm sheet) turns it on.
 * No AI tool, skill or background job may call `setSensitiveToCloud`. Turning it off takes effect at
 * once: the in-memory value changes before the save. Until the saved value is read, it counts as OFF.
 * Kept on this phone only (the app's encrypted settings store).
 */
export const SENSITIVE_CLOUD_KEY = 'hsl-sensitive-to-cloud-v1';

let allowed = false;
/** Set once the person changed it this session, so a slow first read can't undo their tap. */
let touched = false;
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

export const sensitiveCloudReady: Promise<void> = AsyncStorage.getItem(SENSITIVE_CLOUD_KEY)
  .then((v) => {
    if (touched) return;
    allowed = v === '1';
    notify();
  })
  .catch(() => {});

/** True only when the person turned on "Let my own cloud AI see sensitive results". */
export const sensitiveToCloudAllowed = (): boolean => allowed;

/**
 * Should sensitive results be left out of what goes to this AI? `toCloud`: the call goes to the
 * person's own cloud key. On the phone the answer is always false (Gemma sees everything).
 */
export const hideSensitiveFor = (toCloud: boolean): boolean => toCloud && !allowed;

/**
 * The pocket-graph `audience` for a call (pocket-graph/core/query.ts): 'cloud' removes sensitive rows in
 * SQL. A cloud AI the person let see sensitive results reads like the phone does ('device').
 * Use it wherever an Ask is built: `audience: audienceFor(usingCloud(aiState()))`.
 */
export const audienceFor = (toCloud: boolean): Audience => (hideSensitiveFor(toCloud) ? 'cloud' : 'device');

/**
 * Only for the person's own tap in AI settings. `by` is a reminder in every call site: no AI, skill,
 * voice action or background job may turn this on.
 */
export async function setSensitiveToCloud(on: boolean, by: 'person-tap'): Promise<void> {
  if (by !== 'person-tap') return;
  touched = true;
  allowed = on; // in effect now, before the save finishes
  notify();
  if (on) await AsyncStorage.setItem(SENSITIVE_CLOUD_KEY, '1');
  else await AsyncStorage.removeItem(SENSITIVE_CLOUD_KEY);
}

/** The switch's value for a screen, kept in step. */
export function useSensitiveToCloud(): boolean {
  const [v, setV] = useState(allowed);
  useEffect(() => {
    const f = () => setV(allowed);
    subs.add(f);
    sensitiveCloudReady.then(f);
    return () => {
      subs.delete(f);
    };
  }, []);
  return v;
}
