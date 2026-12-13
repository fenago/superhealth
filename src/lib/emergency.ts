import AsyncStorage from '@/lib/store';

import Engine from '@/lib/engine';
import { loadFacts } from '@/lib/memory';
import { activeId, activePerson } from '@/lib/people';
import { loadForm } from '@/lib/profile';

/**
 * The emergency card (ICE): what a paramedic or ER needs in the first minute. Kept on the phone,
 * per person. Shown in the app, on the Lock Screen widget, as a QR code any phone camera can read,
 * and as a printable wallet card.
 */
export type Contact = { name: string; relation: string; phone: string };
export type EmergencyInfo = {
  name: string;
  birth: string;
  blood: string;
  language: string;
  allergies: string;
  conditions: string;
  meds: string;
  devices: string; // pacemaker, insulin pump, oxygen…
  doctor: string;
  insurance: string;
  notes: string;
  contacts: Contact[];
  showOnLock: boolean;
};

export const EMPTY_ICE: EmergencyInfo = {
  name: '',
  birth: '',
  blood: '',
  language: '',
  allergies: '',
  conditions: '',
  meds: '',
  devices: '',
  doctor: '',
  insurance: '',
  notes: '',
  contacts: [],
  showOnLock: true,
};

const key = (id = activeId()) => `hsl-ice-${id}`;

export async function loadIce(id = activeId()): Promise<EmergencyInfo | null> {
  try {
    const s = await AsyncStorage.getItem(key(id));
    return s ? { ...EMPTY_ICE, ...JSON.parse(s) } : null;
  } catch {
    return null;
  }
}

export async function saveIce(v: EmergencyInfo, id = activeId()) {
  await AsyncStorage.setItem(key(id), JSON.stringify(v));
  import('@/lib/widget-sync').then((m) => m.syncWidgets()).catch(() => {});
}

/** A first draft from what the app already knows, so nobody starts from a blank form. */
export async function draftIce(id = activeId()): Promise<EmergencyInfo> {
  const [f, facts] = await Promise.all([loadForm(id), loadFacts(id).catch(() => [])]);
  const p = activePerson();
  const meds = f?.meds
    ? Engine.matchMeds(f.meds)
        .found.map((x: { typed: string }) => x.typed)
        .join(', ')
    : '';
  const of = (k: string) =>
    facts
      .filter((x) => x.kind === k)
      .map((x) => x.text)
      .join('; ');
  return {
    ...EMPTY_ICE,
    name: p.id === 'me' ? '' : p.name,
    allergies: f?.allergy || of('allergy'),
    meds: meds || f?.meds || of('med'),
    conditions: of('condition'),
    insurance: of('insurance'),
  };
}

/** Plain text a phone camera shows when it reads the QR code. Short, so the code stays easy to scan. */
export function iceText(v: EmergencyInfo): string {
  const lines = [
    'EMERGENCY MEDICAL INFO',
    v.name && `Name: ${v.name}`,
    v.birth && `Born: ${v.birth}`,
    v.blood && `Blood type: ${v.blood}`,
    v.language && `Speaks: ${v.language}`,
    // Empty means nobody filled it in, not "no allergies" (clinical.md, Other).
    `Allergies: ${v.allergies || 'not entered'}`,
    v.conditions && `Conditions: ${v.conditions}`,
    v.meds && `Medicines: ${v.meds}`,
    v.devices && `Devices: ${v.devices}`,
    ...v.contacts.filter((c) => c.phone).map((c) => `Call: ${c.name}${c.relation ? ` (${c.relation})` : ''} ${c.phone}`),
    v.doctor && `Doctor: ${v.doctor}`,
    v.insurance && `Insurance: ${v.insurance}`,
    v.notes && `Notes: ${v.notes}`,
  ].filter(Boolean) as string[];
  return lines.join('\n').slice(0, 900);
}
