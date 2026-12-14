import { cleanDoctorName, roleFromText, sameOffice, type Office, type Role } from '@/lib/care-parse';

/**
 * Free doctor lookup in the national NPI Registry (NPPES, run by CMS):
 * https://npiregistry.cms.hhs.gov/api/?version=2.1 — public, no key, called straight from the phone.
 * Only the doctor's name and place (or their NPI) are sent; never anything about the person.
 *
 * parseNppes is pure (checked by scripts/care-selftest.ts against the real response shape).
 */
const API = 'https://npiregistry.cms.hhs.gov/api/';

export type NpiMatch = {
  npi: string;
  name: string;
  /** "MD", "DO", "NP"… */
  credential: string;
  /** Organization (clinic or practice) rather than a person. */
  org: boolean;
  specialty: string;
  role: Role | null;
  practice: string;
  address: string;
  city: string;
  state: string;
  phone: string;
  fax: string;
  license: string;
  /** Every place they see patients: the primary practice address plus the registry's other practice locations. */
  offices?: Office[];
};

type Addr = {
  address_1?: string;
  address_2?: string;
  address_purpose?: string;
  city?: string;
  state?: string;
  postal_code?: string;
  telephone_number?: string;
  fax_number?: string;
};
type Raw = {
  number?: string | number;
  enumeration_type?: string;
  basic?: { first_name?: string; last_name?: string; middle_name?: string; credential?: string; organization_name?: string; authorized_official_last_name?: string };
  addresses?: Addr[];
  practiceLocations?: Addr[];
  taxonomies?: { desc?: string; primary?: boolean; state?: string; license?: string }[];
};

const title = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());
const fmtTel = (t?: string) => {
  const d = (t ?? '').replace(/\D/g, '');
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : (t ?? '');
};
const zip = (z?: string) => (z && z.length === 9 ? `${z.slice(0, 5)}-${z.slice(5)}` : (z ?? ''));

export function parseNppes(json: unknown): { matches: NpiMatch[]; error: string | null } {
  const j = (json ?? {}) as { results?: Raw[]; Errors?: { description?: string }[] };
  if (Array.isArray(j.Errors) && j.Errors.length) return { matches: [], error: j.Errors.map((e) => e.description).filter(Boolean).join('; ') || 'error' };
  const matches = (j.results ?? []).map((r): NpiMatch => {
    const b = r.basic ?? {};
    const org = r.enumeration_type === 'NPI-2' || (!!b.organization_name && !b.last_name);
    const name = org ? title(b.organization_name ?? '') : cleanDoctorName(title([b.first_name, b.middle_name ? b.middle_name[0] : '', b.last_name].filter(Boolean).join(' ')));
    const loc = (r.addresses ?? []).find((a) => a.address_purpose === 'LOCATION') ?? r.practiceLocations?.[0] ?? r.addresses?.[0] ?? {};
    const tax = (r.taxonomies ?? []).find((t) => t.primary) ?? r.taxonomies?.[0] ?? {};
    // All offices: LOCATION addresses and the secondary practiceLocations. A MAILING address is often a
    // billing office or PO box, so it counts only when there is no practice address at all.
    const practice = [...(r.addresses ?? []).filter((a) => a.address_purpose !== 'MAILING'), ...(r.practiceLocations ?? [])];
    const offices: Office[] = [];
    for (const a of practice.length ? practice : (r.addresses ?? [])) {
      const street = title([a.address_1, a.address_2].filter(Boolean).join(' '));
      if (!street) continue;
      const o: Office = { name: '', address: street, city: title(a.city ?? ''), state: a.state ?? '', zip: (a.postal_code ?? '').slice(0, 5), phone: fmtTel(a.telephone_number), source: 'npiregistry.cms.hhs.gov' };
      if (!offices.some((x) => sameOffice(x, o))) offices.push(o);
    }
    const city = title(loc.city ?? '');
    const street = title([loc.address_1, loc.address_2].filter(Boolean).join(' '));
    return {
      npi: String(r.number ?? ''),
      name,
      credential: (b.credential ?? '').replace(/\./g, ''),
      org,
      specialty: tax.desc ?? '',
      role: roleFromText(tax.desc),
      practice: org ? name : '',
      address: [street, city, `${loc.state ?? ''} ${zip(loc.postal_code)}`.trim()].filter(Boolean).join(', '),
      city,
      state: loc.state ?? '',
      phone: loc.telephone_number ?? '',
      fax: loc.fax_number ?? '',
      license: tax.license ?? '',
      offices,
    };
  });
  return { matches, error: null };
}

export type NpiQuery = { npi?: string; first?: string; last?: string; org?: string; city?: string; state?: string; zip?: string; limit?: number };

/** Split "Maria Ruiz" / "Dr. Ruiz" into first and last name for the registry. */
export function nameParts(full: string): { first: string; last: string } {
  const words = cleanDoctorName(full).split(' ').filter(Boolean);
  if (words.length <= 1) return { first: '', last: words[0] ?? '' };
  return { first: words[0], last: words[words.length - 1] };
}

export function nppesUrl(qy: NpiQuery): string {
  const p = new URLSearchParams({ version: '2.1', limit: String(Math.min(Math.max(qy.limit ?? 10, 1), 50)) });
  if (qy.npi) p.set('number', qy.npi.replace(/\D/g, ''));
  else {
    if (qy.org) p.set('organization_name', `${qy.org.trim()}*`);
    if (qy.first) p.set('first_name', qy.first.trim().length > 1 ? `${qy.first.trim()}*` : qy.first.trim());
    if (qy.last) p.set('last_name', qy.last.trim());
    if (qy.city) p.set('city', qy.city.trim());
    if (qy.state) p.set('state', qy.state.trim().toUpperCase());
    if (qy.zip) p.set('postal_code', `${qy.zip.trim().slice(0, 5)}*`);
  }
  return `${API}?${p.toString()}`;
}

/** Look someone up. Throws on network errors; returns the registry's own error text when the query is too loose. */
export async function lookupNpi(qy: NpiQuery): Promise<{ matches: NpiMatch[]; error: string | null }> {
  if (!qy.npi && !qy.last && !qy.org) return { matches: [], error: 'name' };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    const r = await fetch(nppesUrl(qy), { signal: ctl.signal, headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`NPPES ${r.status}`);
    return parseNppes(await r.json());
  } finally {
    clearTimeout(timer);
  }
}

/** Search a doctor by the name the person gave, near where they live. Tries the full name, then the last name only. */
export async function findDoctor(name: string, where: { city?: string; state?: string } = {}): Promise<NpiMatch[]> {
  const digits = name.replace(/\D/g, '');
  if (digits.length === 10) return (await lookupNpi({ npi: digits })).matches;
  const { first, last } = nameParts(name);
  let r = await lookupNpi({ first, last, city: where.city, state: where.state, limit: 10 });
  if (!r.matches.length && where.city) r = await lookupNpi({ first, last, state: where.state, limit: 10 });
  if (!r.matches.length && first) r = await lookupNpi({ last, state: where.state, limit: 10 });
  // A clinic name ("Sunshine Family Clinic") rather than a person.
  if (!r.matches.length && /clinic|center|centro|medical|health|group|associates|pharmacy/i.test(name))
    r = await lookupNpi({ org: name, state: where.state, city: where.city, limit: 10 });
  return r.matches;
}

/**
 * Pharmacy chains under the legal names the registry lists them by ("Walgreens" is "WALGREEN CO",
 * Walmart is "WAL-MART…" or "WALMART…"). Checked against npiregistry.cms.hhs.gov 2026-12-13.
 */
const CHAINS: [RegExp, string[], string][] = [
  [/walgreen/i, ['WALGREEN'], 'Walgreens'],
  [/\bcvs\b|target/i, ['CVS'], 'CVS Pharmacy'],
  [/rite\s*aid/i, ['RITE AID'], 'Rite Aid'],
  [/wal-?\s*mart/i, ['WAL-MART', 'WALMART'], 'Walmart Pharmacy'],
  [/publix/i, ['PUBLIX'], 'Publix Pharmacy'],
  [/kroger/i, ['KROGER'], 'Kroger Pharmacy'],
  [/costco/i, ['COSTCO'], 'Costco Pharmacy'],
  [/sam'?s\s*club/i, ["SAM'S"], "Sam's Club Pharmacy"],
  [/\bh-?\s*e-?\s*b\b/i, ['H E B', 'HEB'], 'H-E-B Pharmacy'],
  [/safeway/i, ['SAFEWAY'], 'Safeway Pharmacy'],
  [/albertsons/i, ['ALBERTSONS'], 'Albertsons Pharmacy'],
  [/winn-?\s*dixie/i, ['WINN-DIXIE', 'WINN DIXIE'], 'Winn-Dixie Pharmacy'],
  [/meijer/i, ['MEIJER'], 'Meijer Pharmacy'],
  [/hy-?\s*vee/i, ['HY-VEE'], 'Hy-Vee Pharmacy'],
];
/** The registry names to search for a pharmacy the person typed ("my Walgreens" → ["WALGREEN"]). */
export function pharmacyOrgNames(typed: string): string[] {
  const hit = CHAINS.find(([re]) => re.test(typed));
  if (hit) return hit[1];
  const plain = typed.replace(/\b(my|the|pharmacy|farmacia|famasi)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  return plain ? [plain] : [];
}
const isPharmacy = (m: NpiMatch) => m.org && /pharm/i.test(m.specialty);

/** Find a pharmacy (a store, not a person) near a ZIP, city or state. Stores with a pharmacy listing come first. */
export async function findPharmacy(typed: string, where: { city?: string; state?: string; zip?: string } = {}): Promise<NpiMatch[]> {
  const digits = typed.replace(/\D/g, '');
  if (digits.length === 10) return (await lookupNpi({ npi: digits })).matches;
  const out: NpiMatch[] = [];
  for (const org of pharmacyOrgNames(typed)) {
    // Closest first: the ZIP, then the city, then the state.
    const tries: NpiQuery[] = [];
    if (where.zip) tries.push({ org, zip: where.zip, limit: 50 });
    if (where.city || where.state) tries.push({ org, city: where.city, state: where.state, limit: 50 });
    if (where.zip && where.zip.length >= 3) tries.push({ org, zip: where.zip.slice(0, 3), limit: 50 });
    if (!tries.length) tries.push({ org, limit: 50 });
    for (const q of tries) {
      const r = await lookupNpi(q).catch(() => ({ matches: [] as NpiMatch[], error: null }));
      if (r.matches.length) {
        out.push(...r.matches);
        break;
      }
    }
  }
  const seen = new Set<string>();
  // The name people know ("Walgreens", not "Walgreen Co"); the legal name stays as the practice.
  const brand = CHAINS.find(([re]) => re.test(typed))?.[2];
  return out
    .filter((m) => (seen.has(m.npi) ? false : (seen.add(m.npi), true)))
    .map((m) => (brand ? { ...m, practice: m.name, name: brand } : m))
    .sort((a, b) => Number(isPharmacy(b)) - Number(isPharmacy(a)));
}
