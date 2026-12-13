import AsyncStorage from '@/lib/store';

import { dbAvailable } from '@/lib/db';
import Engine from '@/lib/engine';
import { loadFacts } from '@/lib/memory';
import { activeId, activePerson } from '@/lib/people';
import { loadForm } from '@/lib/profile';
import { allergies, careContacts, conditions, medications } from '@/lib/repo';

/**
 * The emergency card (ICE): what a paramedic or ER needs in the first minute. Kept on the phone,
 * per person. Shown in the app, on the Lock Screen widget, as a QR code any phone camera can read,
 * and as a printable wallet card.
 */
export type Contact = { id?: string; name: string; relation: string; phone: string };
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

// English / Spanish labels, so ER staff and family can both read the card (screen, PDF and share).
export const ICE_LABELS: Record<string, string> = {
  allergies: 'Allergies · Alergias',
  conditions: 'Conditions · Condiciones',
  meds: 'Medicines · Medicamentos',
  devices: 'Devices · Dispositivos',
  blood: 'Blood type · Tipo de sangre',
  language: 'Speaks · Habla',
  birth: 'Born · Nacimiento',
  doctor: 'Doctor · Médico',
  insurance: 'Insurance · Seguro',
  notes: 'Notes · Notas',
};
export const ICE_FIELDS: (keyof EmergencyInfo)[] = ['allergies', 'conditions', 'meds', 'devices', 'blood', 'language', 'birth', 'doctor', 'insurance', 'notes'];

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

/**
 * On a phone, allergies, medicines, conditions, the doctor and the people to call come straight from
 * the person's record (the v2 tables), so the card never shows a stale copy made weeks ago. Only
 * what the record doesn't hold (name, birth, blood type, language, devices, insurance, notes, Lock
 * Screen choice, a doctor typed only here) is kept in the card's own blob.
 */
export const ICE_FROM_RECORD = dbAvailable;
const LIVE: (keyof EmergencyInfo)[] = ['allergies', 'meds', 'conditions', 'contacts'];

async function fromRecord(id: string): Promise<Pick<EmergencyInfo, 'allergies' | 'meds' | 'conditions' | 'doctor' | 'contacts'>> {
  // Sensitive items (marked by the person, or a sensitive diagnosis) are left off the card.
  const open = <T extends { sensitive?: number }>(rows: T[]) => rows.filter((r) => r.sensitive !== 1);
  const [alls, meds, conds, contacts] = await Promise.all([allergies.list(id), medications.list(id).then(open), conditions.list(id).then(open), careContacts.list(id)]);
  // The primary doctor first (care team), then any doctor.
  const docs = contacts.filter((c) => c.kind === 'doctor' && c.status !== 'rejected' && c.role !== 'staff');
  const doc = docs.find((c) => c.is_primary) ?? docs[0];
  return {
    allergies: alls.map((a) => a.substance + (a.reaction ? ` (${a.reaction})` : '')).join(', '),
    meds: meds.map((m) => [m.display || m.raw_text, m.dose_text].filter(Boolean).join(' ')).join(', '),
    conditions: conds.filter((c) => c.category === 'condition').map((c) => c.label).join(', '),
    doctor: doc ? [doc.name, doc.phone].filter(Boolean).join(' ') : '',
    contacts: contacts.filter((c) => c.kind === 'emergency').map((c) => ({ id: c.id, name: c.name, relation: c.relation ?? '', phone: c.phone ?? '' })),
  };
}

export async function loadIce(id = activeId()): Promise<EmergencyInfo | null> {
  try {
    const s = await AsyncStorage.getItem(key(id));
    const blob: EmergencyInfo | null = s ? { ...EMPTY_ICE, ...JSON.parse(s) } : null;
    if (!dbAvailable) return blob;
    const live = await fromRecord(id);
    const hasLive = !!(live.allergies || live.meds || live.conditions || live.doctor || live.contacts.length);
    // Blood type saved on the profile (You tab, check-in, lab report) fills an empty card field.
    const { getBloodType } = await import('@/lib/blood-type');
    const b = await getBloodType(id).catch(() => null);
    const profileBlood = b && b !== 'unknown' ? b : '';
    if (!blob && !hasLive && !profileBlood) return null;
    // A doctor typed into the card (not in the record yet) still shows.
    return { ...(blob ?? EMPTY_ICE), ...live, doctor: live.doctor || blob?.doctor || '', blood: blob?.blood || profileBlood };
  } catch {
    return null;
  }
}

export async function saveIce(v: EmergencyInfo, id = activeId()) {
  if (dbAvailable) {
    // People to call are rows in the record: change only the ones that changed.
    const have = (await careContacts.list(id)).filter((c) => c.kind === 'emergency');
    const keep = new Set<string>();
    for (const c of v.contacts) {
      const row = { name: c.name.trim().slice(0, 200), relation: c.relation.trim() || null, phone: c.phone.trim() || null };
      if (!row.name && !row.phone) continue;
      const cur = c.id ? have.find((h) => h.id === c.id) : undefined;
      if (cur) {
        keep.add(cur.id);
        if (cur.name !== row.name || (cur.relation ?? null) !== row.relation || (cur.phone ?? null) !== row.phone) await careContacts.update(cur.id, row);
      } else await careContacts.add(id, { ...row, name: row.name || row.phone!, kind: 'emergency', source: 'typed' });
    }
    for (const h of have) if (!keep.has(h.id)) await careContacts.remove(h.id);
    const blob: Partial<EmergencyInfo> = { ...v };
    for (const k of LIVE) delete blob[k];
    await AsyncStorage.setItem(key(id), JSON.stringify(blob));
  } else await AsyncStorage.setItem(key(id), JSON.stringify(v));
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
