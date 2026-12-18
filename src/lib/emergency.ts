import AsyncStorage from '@/lib/store';

import { isUnconfirmed } from '@/lib/condition-status';
import { dbAvailable } from '@/lib/db';
import Engine from '@/lib/engine';
import { loadFacts } from '@/lib/memory';
import { activeId, activePerson } from '@/lib/people';
import { loadForm } from '@/lib/profile';
import { coverageKindOf, iceFactText, iceFactValue, iceFieldOf, iceSettings, iceTags, isoBirth, knownDoctor, splitDoctor } from '@/lib/care-rows';
import { allergies, careContacts, conditions, coverages, looseFacts, medications, people } from '@/lib/repo';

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
 * On a phone the card is read from the person's record (graph-coverage.md G15): allergies, medicines,
 * conditions, the doctor and the people to call from their tables; implanted devices, notes and the birth
 * date as it was written are loose facts (tagged ice:<field>); insurance typed here is a `coverages` row; a
 * doctor typed only here is a care-team doctor; blood type is the profile's. The kv blob keeps only the
 * settings-like fields (name shown, language, Lock Screen choice). On web the blob is the whole card.
 */
export const ICE_FROM_RECORD = dbAvailable;
const COPIED = (id: string) => `hsl-ice-graph-${id}`;
const OWN = ['devices', 'notes', 'birth', 'blood'] as const;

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
    // A condition the record lists only as possible is never put on the card a medic reads (condition-status.ts).
    conditions: conds.filter((c) => c.category === 'condition' && !isUnconfirmed(c)).map((c) => c.label).join(', '),
    doctor: doc ? [doc.name, doc.phone].filter(Boolean).join(' ') : '',
    contacts: contacts.filter((c) => c.kind === 'emergency').map((c) => ({ id: c.id, name: c.name, relation: c.relation ?? '', phone: c.phone ?? '' })),
  };
}

/** The card's own fields, from the record. */
async function ownFromRecord(id: string): Promise<Pick<EmergencyInfo, 'devices' | 'notes' | 'birth' | 'blood' | 'insurance'>> {
  const [facts, covs, person] = await Promise.all([looseFacts.list(id, { status: 'all' }), coverages.list(id), people.get(id)]);
  const fact = (f: string) => {
    const r = facts.find((x) => x.source_detail === 'emergency_card' && iceFieldOf(x.tags) === f);
    return r ? iceFactValue(f, r.text) : '';
  };
  const ins = covs.find((c) => c.source_detail === 'emergency_card');
  const { getBloodType } = await import('@/lib/blood-type');
  const b = await getBloodType(id).catch(() => null);
  return {
    devices: fact('devices'),
    notes: fact('notes'),
    birth: fact('birth') || person?.birth_date || '',
    blood: b && b !== 'unknown' ? b : fact('blood'),
    insurance: ins ? ins.payer || ins.plan_name || '' : '',
  };
}

/** Write the card's own fields into the record (only what changed; an emptied field is removed). */
async function writeOwn(id: string, v: Partial<EmergencyInfo>, source: 'typed' | 'migrated') {
  const facts = (await looseFacts.list(id, { status: 'all' })).filter((x) => x.source_detail === 'emergency_card');
  const { parseBloodType, setBloodType } = await import('@/lib/blood-type');
  for (const f of OWN) {
    if (v[f] === undefined) continue;
    let value = String(v[f] ?? '').trim();
    if (f === 'blood' && value) {
      const bt = parseBloodType(`blood type ${value}`);
      if (bt) {
        await setBloodType(id, bt);
        value = '';
      }
    }
    if (f === 'birth' && value) {
      const iso = isoBirth(value);
      const p = await people.get(id);
      if (iso && !p?.birth_date) await people.update(id, { birth_date: iso, ...(p?.birth_year ? {} : { birth_year: Number(iso.slice(0, 4)) }) });
      // The record's own date shown back on the card is not a new fact.
      if (value === p?.birth_date && !facts.some((x) => iceFieldOf(x.tags) === f)) continue;
    }
    const cur = facts.find((x) => iceFieldOf(x.tags) === f);
    if (!value) {
      if (cur) await looseFacts.remove(cur.id);
      continue;
    }
    const text = iceFactText(f, value);
    if (cur) {
      if (cur.text !== text) await looseFacts.update(cur.id, { text });
    } else await looseFacts.add(id, { text, category: 'other', tags: iceTags(f), source_label: 'Emergency card', status: 'confirmed', source, source_detail: 'emergency_card' });
  }
  if (v.insurance !== undefined) {
    const all = await coverages.list(id, { status: 'all' });
    const cur = all.find((c) => c.source_detail === 'emergency_card');
    const text = String(v.insurance ?? '').trim().slice(0, 200);
    if (!text) {
      if (cur) await coverages.remove(cur.id);
    } else if (cur) {
      if (cur.payer !== text) await coverages.update(cur.id, { payer: text, kind: coverageKindOf(text) });
    } else
      await coverages.add(id, { kind: coverageKindOf(text), payer: text, rank: all.length ? 2 : 1, status: 'confirmed', source, source_detail: 'emergency_card' });
  }
  if (v.doctor !== undefined && String(v.doctor ?? '').trim()) {
    const docs = (await careContacts.list(id, { status: 'all' })).filter((c) => c.kind === 'doctor');
    if (!knownDoctor(String(v.doctor), docs)) {
      const d = splitDoctor(String(v.doctor));
      if (d.name) await careContacts.add(id, { kind: 'doctor', name: d.name, phone: d.phone, status: 'confirmed', source, source_detail: 'emergency_card' });
    }
  }
}

/** Once per person: what an older version kept in the card's blob moves into the record; the blob keeps only settings. */
async function copyOnce(id: string, blob: EmergencyInfo | null) {
  if (await AsyncStorage.getItem(COPIED(id))) return;
  if (blob) {
    const own: Partial<EmergencyInfo> = {};
    for (const f of [...OWN, 'insurance', 'doctor'] as const) if (String(blob[f] ?? '').trim()) own[f] = blob[f];
    await writeOwn(id, own, 'migrated');
    await AsyncStorage.setItem(key(id), JSON.stringify(iceSettings(blob)));
  }
  await AsyncStorage.setItem(COPIED(id), '1');
}

export async function loadIce(id = activeId()): Promise<EmergencyInfo | null> {
  try {
    const s = await AsyncStorage.getItem(key(id));
    const blob: EmergencyInfo | null = s ? { ...EMPTY_ICE, ...JSON.parse(s) } : null;
    if (!dbAvailable) return blob;
    await copyOnce(id, blob).catch(() => {});
    const [live, own] = await Promise.all([fromRecord(id), ownFromRecord(id)]);
    const hasLive = !!(live.allergies || live.meds || live.conditions || live.doctor || live.contacts.length || own.devices || own.notes || own.insurance || own.blood || own.birth);
    if (!blob && !hasLive) return null;
    const settings = blob ? iceSettings(blob) : iceSettings(EMPTY_ICE);
    return { ...EMPTY_ICE, ...settings, ...live, ...own };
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
    const old = await AsyncStorage.getItem(key(id)).catch(() => null);
    await copyOnce(id, old ? { ...EMPTY_ICE, ...JSON.parse(old) } : null).catch(() => {});
    await writeOwn(id, v, 'typed');
    await AsyncStorage.setItem(key(id), JSON.stringify(iceSettings(v)));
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
      .filter((x) => x.kind === k && !x.unconfirmed)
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
