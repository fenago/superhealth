import { cleanDoctorName, doctorLinks, parseProfile, roleFromText, ROLES, type DoctorLink, type DoctorProfile, type Role } from '@/lib/care-parse';
import { dbAvailable } from '@/lib/db';
import * as repo from '@/lib/repo';
import { addRow, editRow, loadYou, type ContactKind, type YouData, type YouRow } from '@/lib/you';
import { areaOf } from '@/lib/dental-eye';

/**
 * The care team: every doctor (and clinic, pharmacy) a person sees, each with a role, the details
 * that make them reachable (phone, fax, address, email, website, NPI), a "my primary doctor" marker,
 * and their history (visits from visit_summaries, lab reports they ordered, first and last seen).
 *
 * Rows live in care_contacts (the "providers" table) with the columns added by schema.ts
 * ensureCareTeamColumns. Reads go through loadYou and writes through you.ts addRow/editRow, so the
 * phone (SQLite) and the web preview (local blob) behave the same and the You tab refreshes.
 * Other code can keep using repo.careContacts.add/suggest directly; the new columns are optional.
 *
 * Pure helpers (roles, names, addresses, links) live in care-parse.ts.
 */

export type CareMember = {
  id: string;
  kind: ContactKind;
  name: string;
  /** MD, DO, NP, PA, RN… Empty when not known. */
  credential: string;
  role: Role | null;
  specialty: string;
  practice: string;
  phone: string;
  fax: string;
  email: string;
  address: string;
  url: string;
  npi: string;
  hours: string;
  reviewsSummary: string;
  reviewsUrl: string;
  mapsUrl: string;
  links: DoctorLink[];
  isPrimary: boolean;
  lookedUpAt: number | null;
  notes: string;
  organization: string;
  department: string;
  phoneExt: string;
  relatedRef: string;
  /** Premium lookup: every office, hospitals (VA…), board certification, training, languages, insurance. */
  profile: DoctorProfile | null;
  sourceRef: string;
  status: YouRow['status'];
  createdAt: number;
};

const isRole = (s: string): s is Role => (ROLES as readonly string[]).includes(s);

export function fromRow(r: YouRow): CareMember {
  const v = r.values;
  let links: DoctorLink[] = [];
  try {
    const j = JSON.parse(v.links || '[]');
    if (Array.isArray(j)) links = j.filter((x) => x && typeof x.url === 'string' && typeof x.id === 'string');
  } catch {}
  return {
    id: r.id,
    kind: r.contactKind ?? 'other',
    name: v.name || r.title,
    credential: v.credential ?? '',
    role: isRole(v.role ?? '') ? (v.role as Role) : roleFromText(`${v.specialty ?? ''} ${v.notes ?? ''}`),
    specialty: v.specialty ?? '',
    practice: v.practice ?? '',
    phone: v.phone ?? '',
    fax: v.fax ?? '',
    email: v.email ?? '',
    address: v.address ?? '',
    url: v.url ?? '',
    npi: v.npi ?? '',
    hours: v.hours ?? '',
    reviewsSummary: v.reviews_summary ?? '',
    reviewsUrl: v.reviews_url ?? '',
    mapsUrl: v.maps_url ?? '',
    links,
    isPrimary: v.is_primary === '1',
    lookedUpAt: Number(v.looked_up_at) || null,
    notes: v.notes ?? '',
    organization: v.organization ?? '',
    department: v.department ?? '',
    phoneExt: v.phone_ext ?? '',
    relatedRef: v.related_ref ?? '',
    profile: parseProfile(v.profile_json),
    sourceRef: r.sourceRef ?? '',
    status: r.status,
    createdAt: r.createdAt,
  };
}

/** "Jane Smith, NP": the name with the title after it, as people see it written. */
export const nameWithCredential = (m: Pick<CareMember, 'name' | 'credential'>) => (m.credential ? `${m.name}, ${m.credential}` : m.name);

/** Kinds that count as "doctors" on the care team (pharmacies and emergency contacts are shown apart). */
export const DOCTOR_KINDS: ContactKind[] = ['doctor', 'clinic', 'chc', 'telehealth'];

/** Doctors first (primary first, then by role order), from loaded You data. */
/** A contact who works somewhere but isn't a clinician (lab patient services, billing, front desk). */
export const isStaff = (m: Pick<CareMember, 'kind' | 'role'>) => m.role === 'staff' || m.kind === 'lab' || (m.kind === 'other' && m.role !== null && m.role !== 'other');

export function careTeamOf(d: YouData | null): CareMember[] {
  if (!d) return [];
  return d.contacts
    .filter((r) => DOCTOR_KINDS.includes(r.contactKind ?? 'other'))
    .map(fromRow)
    .filter((m) => !isStaff(m))
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || ROLES.indexOf(a.role ?? 'other') - ROLES.indexOf(b.role ?? 'other') || a.createdAt - b.createdAt);
}
/** Other contacts (lab, billing, front desk, insurance), grouped by organization, biggest group first. */
export function staffByOrg(d: YouData | null): { org: string; people: CareMember[] }[] {
  if (!d) return [];
  const all = d.contacts
    .filter((r) => r.contactKind !== 'emergency')
    .map(fromRow)
    .filter((m) => isStaff(m) || (m.kind === 'other' && !!m.organization));
  const groups = new Map<string, CareMember[]>();
  for (const m of all) {
    const k = m.organization.trim() || m.practice.trim() || '';
    groups.set(k, [...(groups.get(k) ?? []), m]);
  }
  return [...groups.entries()].map(([org, people]) => ({ org, people })).sort((a, b) => b.people.length - a.people.length);
}

export function pharmaciesOf(d: YouData | null): CareMember[] {
  if (!d) return [];
  return d.contacts
    .filter((r) => r.contactKind === 'pharmacy')
    .map(fromRow)
    .filter((m) => m.role !== 'staff')
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.createdAt - b.createdAt);
}

export async function loadCareTeam(personId: string): Promise<CareMember[]> {
  return careTeamOf(await loadYou(personId));
}

/* ---------------- writes ---------------- */

export type DoctorInput = Partial<Omit<CareMember, 'id' | 'links' | 'status' | 'createdAt' | 'isPrimary' | 'lookedUpAt'>> & {
  name: string;
  isPrimary?: boolean;
  lookedUp?: boolean;
};

function columns(i: Partial<DoctorInput>): { values: Record<string, string>; extra: Record<string, unknown> } {
  const values: Record<string, string> = {};
  const put = (k: string, v: string | undefined) => {
    if (v !== undefined) values[k] = v;
  };
  put('name', i.name);
  put('credential', i.credential);
  put('phone', i.phone);
  put('fax', i.fax);
  put('email', i.email);
  put('address', i.address);
  put('url', i.url);
  put('npi', i.npi);
  put('specialty', i.specialty);
  put('practice', i.practice);
  put('notes', i.notes);
  const extra: Record<string, unknown> = {};
  if (i.organization !== undefined) extra.organization = i.organization || null;
  if (i.department !== undefined) extra.department = i.department || null;
  if (i.phoneExt !== undefined) extra.phone_ext = i.phoneExt || null;
  if (i.relatedRef !== undefined) extra.related_ref = i.relatedRef || null;
  if (i.role !== undefined) extra.role = i.role;
  if (i.hours !== undefined) extra.hours = i.hours || null;
  if (i.reviewsSummary !== undefined) extra.reviews_summary = i.reviewsSummary || null;
  if (i.reviewsUrl !== undefined) extra.reviews_url = i.reviewsUrl || null;
  if (i.profile !== undefined) extra.profile_json = i.profile ? JSON.stringify(i.profile) : null;
  if (i.isPrimary !== undefined) extra.is_primary = i.isPrimary ? 1 : 0;
  if (i.lookedUp) extra.looked_up_at = Date.now();
  return { values, extra };
}

function withLinks(extra: Record<string, unknown>, m: Pick<CareMember, 'name' | 'practice' | 'address' | 'npi' | 'specialty'>) {
  const links = doctorLinks(m);
  extra.links = JSON.stringify(links);
  extra.maps_url = links.find((l) => l.id === 'gmaps')?.url ?? null;
  return extra;
}

/** Add a doctor (confirmed: the person typed or picked them). Returns the row id. */
export async function addDoctor(personId: string, i: DoctorInput, source: repo.Source = 'typed'): Promise<string | null> {
  const { values, extra } = columns(i);
  const kind: ContactKind = i.kind ?? (i.role === 'pharmacist' ? 'pharmacy' : 'doctor');
  withLinks(extra, { name: i.name, practice: i.practice ?? '', address: i.address ?? '', npi: i.npi ?? '', specialty: i.specialty ?? '' });
  const id = await addRow('contacts', personId, values, { ...extra, kind, source });
  if (id && i.isPrimary) await setPrimary(personId, id);
  return id;
}

/** Change some fields of a doctor. Links are rebuilt from the merged record. */
export async function updateDoctor(personId: string, id: string, patch: Partial<DoctorInput>) {
  const cur = (await loadCareTeamAll(personId)).find((m) => m.id === id);
  const { values, extra } = columns(patch);
  if (cur) {
    const merged = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as CareMember;
    withLinks(extra, merged);
  }
  if (patch.isPrimary) {
    await setPrimary(personId, id);
    delete extra.is_primary;
  }
  await editRow('contacts', id, values, extra);
}

/** Doctors and pharmacies (every contact kind except emergency). */
async function loadCareTeamAll(personId: string): Promise<CareMember[]> {
  const d = await loadYou(personId);
  return d.contacts.filter((r) => r.contactKind !== 'emergency').map(fromRow);
}

/** Make one doctor (or one pharmacy) the primary one; the others of that group stop being primary. */
export async function setPrimary(personId: string, id: string) {
  const all = await loadCareTeamAll(personId);
  const me = all.find((m) => m.id === id);
  const group = (k: ContactKind) => (k === 'pharmacy' ? 'pharmacy' : DOCTOR_KINDS.includes(k) ? 'doctor' : k);
  for (const m of all) {
    if (m.id === id || !m.isPrimary || !me || group(m.kind) !== group(me.kind)) continue;
    await editRow('contacts', m.id, {}, { is_primary: 0 });
  }
  await editRow('contacts', id, {}, { is_primary: 1 });
}

/* ---------------- history ---------------- */

export type HistoryItem = { kind: 'visit' | 'labs'; date: string; text: string; id: string };
export type DoctorHistory = { items: HistoryItem[]; firstSeen: string | null; lastSeen: string | null };

const loose = (s: unknown) =>
  cleanDoctorName(String(s ?? ''))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
/** "Ruiz" matches "Maria Ruiz" and "Dr. Maria Ruiz, MD"; the last name must match. */
export function sameDoctor(a: string, b: string): boolean {
  const x = loose(a);
  const y = loose(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const lx = x.split(' ').pop()!;
  const ly = y.split(' ').pop()!;
  return lx.length > 2 && lx === ly && (x.includes(y) || y.includes(x) || x.split(' ').length === 1 || y.split(' ').length === 1);
}

/** Visits with this doctor (visit summaries) and lab reports they ordered, newest first. */
export async function doctorHistory(personId: string, m: CareMember, d?: YouData): Promise<DoctorHistory> {
  const data = d ?? (await loadYou(personId));
  const items: HistoryItem[] = data.visits
    .filter((v) => sameDoctor(v.values.doctor ?? '', m.name))
    .map((v) => ({ kind: 'visit' as const, date: v.values.visited_on || new Date(v.createdAt).toISOString().slice(0, 10), text: v.title, id: v.id }));
  if (dbAvailable) {
    const reports = await repo.labReports.list(personId).catch(() => [] as repo.LabReportRow[]);
    for (const r of reports)
      if (r.ordering_doctor && sameDoctor(r.ordering_doctor, m.name))
        items.push({ kind: 'labs', date: r.collected_on ?? new Date(r.created_at).toISOString().slice(0, 10), text: r.lab_name ?? '', id: r.id });
  }
  items.sort((a, b) => b.date.localeCompare(a.date));
  const dates = items.map((i) => i.date).filter(Boolean);
  return { items, firstSeen: dates.length ? dates[dates.length - 1] : null, lastSeen: dates[0] ?? null };
}

/** The newest visit summary for the person (any doctor). */
export function lastVisit(d: YouData | null): { date: string; doctor: string; summary: string; followUp: string; followUpOn: string; id: string } | null {
  // A dental visit or eye exam is not a visit with their doctor (dental-eye.ts tracks those on their own).
  const mine = d?.visits.filter((x) => !areaOf(`${x.title} ${x.values.doctor ?? ''}`)) ?? [];
  if (!mine.length) return null;
  const v = [...mine].sort((a, b) => (b.values.visited_on || '').localeCompare(a.values.visited_on || '') || b.createdAt - a.createdAt)[0];
  return {
    id: v.id,
    date: v.values.visited_on || new Date(v.createdAt).toISOString().slice(0, 10),
    doctor: v.values.doctor ?? '',
    summary: v.title,
    followUp: v.values.follow_up ?? '',
    followUpOn: v.values.follow_up_on ?? '',
  };
}

export { cleanDoctorName, credentialFromName, CREDENTIALS, doctorLinks, normOrg, roleFromText, ROLES, splitAddress, type DoctorLink, type LinkId, type Role } from '@/lib/care-parse';
