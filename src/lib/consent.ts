import AsyncStorage from '@/lib/store';
import { useEffect, useState } from 'react';

/** One-time acknowledgements, kept on this phone only. Bump a key's version to ask again. */
export const ACK = { firstRun: 'hsl-ack-first-run-v1', meds: 'hsl-ack-meds-v1' } as const;

export function useAck(key: string) {
  const [done, setDone] = useState<boolean | null>(null);
  useEffect(() => {
    AsyncStorage.getItem(key)
      .then((v) => setDone(v === '1'))
      .catch(() => setDone(false));
  }, [key]);
  const accept = () => {
    setDone(true);
    AsyncStorage.setItem(key, '1').catch(() => {});
  };
  return { done, accept };
}

/**
 * Consent for sending data to a cloud AI, only when the person uses their OWN key (docs/ai-v2.md).
 * The default AI, Gemma 4 on the phone, sends nothing anywhere and needs no consent.
 * Each key has its own consent, with the same five switches:
 * - 'google':    the person's Google AI key, for bigger Gemma models (and Gemini)
 * - 'anthropic': the person's Anthropic key (an advanced, "Other options" choice)
 * - 'ollama':    the person's Ollama key, for open models in Ollama's cloud (also under "Other options")
 *
 * Turning one on means what the person types, says or photographs for the AI goes to that company.
 * Everything else is a separate, opt-in choice, off by default:
 * - list:       My list and what the app remembers (age, conditions, medicines, allergies, labs, money, household)
 * - health:     Apple Health (Health Connect on Android) numbers, saved readings, steps and motion
 * - location:   where the phone is
 * - notes:      health history: visit notes, translated talks and Magic Snap scans
 * - background: let the daily brief, deep-memory building and chat summaries run in the cloud
 *
 * Without `background`, jobs the person did not start run on the phone's own AI, or are skipped.
 * `cloudAllows(k)` answers for the key in use right now (ai.ts keeps that in step); it is false on
 * the phone. Kept on this phone only.
 */
export type CloudKind = 'list' | 'health' | 'location' | 'notes' | 'background';
export const CLOUD_KINDS: CloudKind[] = ['list', 'health', 'location', 'notes', 'background'];
export type CloudConsent = { agreed: boolean; at: number } & Record<CloudKind, boolean>;
export type CloudProvider = 'google' | 'anthropic' | 'ollama';
export const CLOUD_PROVIDERS: CloudProvider[] = ['google', 'anthropic', 'ollama'];

const CLOUD_KEY: Record<CloudProvider, string> = { google: 'hsl-cloud-consent-v1', anthropic: 'hsl-cloud-consent-anthropic-v1', ollama: 'hsl-cloud-consent-ollama-v1' };
export const NO_CLOUD_CONSENT: CloudConsent = { agreed: false, at: 0, list: false, health: false, location: false, notes: false, background: false };

const cloud: Record<CloudProvider, CloudConsent> = { google: NO_CLOUD_CONSENT, anthropic: NO_CLOUD_CONSENT, ollama: NO_CLOUD_CONSENT };
/** The key in use right now (null on the phone); ai.ts keeps this in step with the chosen engine. */
let active: CloudProvider | null = null;
const cloudSubs = new Set<() => void>();
const notify = () => cloudSubs.forEach((f) => f());

const loadOne = (p: CloudProvider) =>
  AsyncStorage.getItem(CLOUD_KEY[p])
    .then((v) => {
      if (v) cloud[p] = { ...NO_CLOUD_CONSENT, ...JSON.parse(v) };
    })
    .catch(() => {});
export const cloudReady: Promise<void> = Promise.all(CLOUD_PROVIDERS.map(loadOne)).then(() => {});

/** The current choices for one provider, outside React. */
export const cloudConsent = (p: CloudProvider = 'google') => cloud[p];
/** Which key's consent `cloudAllows` reads. Called by ai.ts. */
export function setActiveCloud(p: CloudProvider | null) {
  if (active === p) return;
  active = p;
  notify();
}
/** True when a cloud key is in use, the person agreed to it, and this kind of data is allowed. */
export const cloudAllows = (k: CloudKind) => !!active && cloud[active].agreed && cloud[active][k];

export async function saveCloudConsent(c: CloudConsent, p: CloudProvider = 'google') {
  cloud[p] = c;
  notify();
  await AsyncStorage.setItem(CLOUD_KEY[p], JSON.stringify(c));
}
export async function resetCloudConsent(p: CloudProvider = 'google') {
  cloud[p] = NO_CLOUD_CONSENT;
  notify();
  await AsyncStorage.removeItem(CLOUD_KEY[p]);
}

export function useCloudConsent(p: CloudProvider = 'google'): CloudConsent {
  const [c, setC] = useState(cloud[p]);
  useEffect(() => {
    const f = () => setC(cloud[p]);
    cloudSubs.add(f);
    cloudReady.then(f);
    return () => {
      cloudSubs.delete(f);
    };
  }, [p]);
  return c;
}
