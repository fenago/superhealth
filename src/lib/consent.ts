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
 * Consent for sending data to Google when the person uses their own Google AI key.
 *
 * Turning on a Google model means what the person types, says or photographs for the AI goes to
 * Google. Everything else is a separate, opt-in choice, off by default:
 * - list:       My list and what the app remembers (age, conditions, medicines, allergies, labs, money, household)
 * - health:     Apple Health numbers, saved readings, steps and motion
 * - location:   where the phone is
 * - notes:      health history: visit notes, translated talks and Magic Snap scans
 * - background: let the daily brief and deep-memory building run in Google's cloud
 *
 * Without `background`, jobs the person did not start run on the phone's own AI, or are skipped.
 * Kept on this phone only.
 */
export type CloudKind = 'list' | 'health' | 'location' | 'notes' | 'background';
export const CLOUD_KINDS: CloudKind[] = ['list', 'health', 'location', 'notes', 'background'];
export type CloudConsent = { agreed: boolean; at: number } & Record<CloudKind, boolean>;

const CLOUD_KEY = 'hsl-cloud-consent-v1';
export const NO_CLOUD_CONSENT: CloudConsent = { agreed: false, at: 0, list: false, health: false, location: false, notes: false, background: false };

let cloud: CloudConsent = NO_CLOUD_CONSENT;
const cloudSubs = new Set<() => void>();
export const cloudReady: Promise<void> = AsyncStorage.getItem(CLOUD_KEY)
  .then((v) => {
    if (v) cloud = { ...NO_CLOUD_CONSENT, ...JSON.parse(v) };
  })
  .catch(() => {});

/** The current choices, outside React. */
export const cloudConsent = () => cloud;
/** True when the person agreed to Google and allowed this kind of data. */
export const cloudAllows = (k: CloudKind) => cloud.agreed && cloud[k];

export async function saveCloudConsent(c: CloudConsent) {
  cloud = c;
  cloudSubs.forEach((f) => f());
  await AsyncStorage.setItem(CLOUD_KEY, JSON.stringify(c));
}
export async function resetCloudConsent() {
  cloud = NO_CLOUD_CONSENT;
  cloudSubs.forEach((f) => f());
  await AsyncStorage.removeItem(CLOUD_KEY);
}

export function useCloudConsent(): CloudConsent {
  const [c, setC] = useState(cloud);
  useEffect(() => {
    const f = () => setC(cloud);
    cloudSubs.add(f);
    cloudReady.then(f);
    return () => {
      cloudSubs.delete(f);
    };
  }, []);
  return c;
}
