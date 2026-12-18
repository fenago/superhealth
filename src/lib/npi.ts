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

export type NpiQuery = { npi?: string; first?: string; last?: string; org?: string; city?: string; state?: string; zip?: string; limit?: number; skip?: number; /** A kind of care ("Pharmacy", "Family Medicine"), for "near me" with no name. */ taxonomy?: string };

/** Split "Maria Ruiz" / "Dr. Ruiz" into first and last name for the registry. */
export function nameParts(full: string): { first: string; last: string } {
  const words = cleanDoctorName(full).split(' ').filter(Boolean);
  if (words.length <= 1) return { first: '', last: words[0] ?? '' };
  return { first: words[0], last: words[words.length - 1] };
}

export function nppesUrl(qy: NpiQuery): string {
  const p = new URLSearchParams({ version: '2.1', limit: String(Math.min(Math.max(qy.limit ?? 10, 1), 200)) });
  if (qy.npi) p.set('number', qy.npi.replace(/\D/g, ''));
  else {
    if (qy.org) p.set('organization_name', `${qy.org.trim()}*`);
    if (qy.first) p.set('first_name', qy.first.trim().length > 1 ? `${qy.first.trim()}*` : qy.first.trim());
    if (qy.last) p.set('last_name', qy.last.trim());
    if (qy.city) p.set('city', qy.city.trim());
    if (qy.state) p.set('state', qy.state.trim().toUpperCase());
    if (qy.zip) p.set('postal_code', `${qy.zip.trim().slice(0, 5)}*`);
    if (qy.taxonomy) p.set('taxonomy_description', qy.taxonomy);
    if (qy.skip) p.set('skip', String(Math.min(qy.skip, 1000)));
  }
  return `${API}?${p.toString()}`;
}

/** Look someone up. Throws on network errors; returns the registry's own error text when the query is too loose. */
export async function lookupNpi(qy: NpiQuery): Promise<{ matches: NpiMatch[]; error: string | null }> {
  if (!qy.npi && !qy.last && !qy.org && !(qy.taxonomy && qy.zip)) return { matches: [], error: 'name' };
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

/** Street words people may type after the store name ("Walgreens on Stirling Road" → ["stirling"]). */
export function streetWords(typed: string): string[] {
  const hit = CHAINS.find(([re]) => re.test(typed));
  let rest = hit ? typed.replace(hit[0], ' ') : (typed.split(/\s+(?:on|at|en|sou)\s+/i)[1] ?? '');
  rest = rest.replace(/\b(my|the|pharmacy|farmacia|famasi|on|at|en|sou|road|rd|street|st|avenue|ave|boulevard|blvd|drive|dr|lane|ln|way|hwy|highway|pkwy|parkway|n|s|e|w|north|south|east|west|store)\b/gi, ' ');
  return rest.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
}

/** Close spellings count ("Sterling" finds "Stirling"): one letter off for words of 5+ letters. */
function near(a: string, b: string): boolean {
  if (a === b) return true;
  if (/^\d+$/.test(a) || a.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, x) => [x, ...Array(b.length).fill(0)]);
  for (let y = 1; y <= b.length; y++) d[0][y] = y;
  for (let x = 1; x <= a.length; x++)
    for (let y = 1; y <= b.length; y++) d[x][y] = Math.min(d[x - 1][y] + 1, d[x][y - 1] + 1, d[x - 1][y - 1] + (a[x - 1] === b[y - 1] ? 0 : 1));
  return d[a.length][b.length] <= 1;
}
const zipOfAddress = (m: NpiMatch) => (m.address.match(/\b(\d{5})(?:-\d{4})?\s*$/) ?? m.address.match(/\b(\d{5})(?:-\d{4})?\b/) ?? [])[1] ?? '';

/**
 * Find a pharmacy (a store, not a person) near a ZIP, city or state. The registry often files a store under the
 * next town over (a Hollywood, FL store listed as Fort Lauderdale), so after the city it also searches the area
 * around it (the ZIPs that share their first 3 digits). A street they typed puts that store first, even spelled
 * a little differently. Stores with a pharmacy listing come before others.
 */
export async function findPharmacy(typed: string, where: { city?: string; state?: string; zip?: string } = {}): Promise<NpiMatch[]> {
  const digits = typed.replace(/\D/g, '');
  if (digits.length === 10) return (await lookupNpi({ npi: digits })).matches;
  const out: NpiMatch[] = [];
  const hit = CHAINS.find(([re]) => re.test(typed));
  const orgs = hit ? hit[1] : pharmacyOrgNames(typed.split(/\s+(?:on|at|en|sou)\s+/i)[0]);
  const street = streetWords(typed);
  const onStreet = (m: NpiMatch) => {
    const words = m.address.toLowerCase().split(/[^a-z0-9]+/);
    return street.length > 0 && street.every((w) => words.some((x) => near(w, x)));
  };
  const get = (q: NpiQuery) => lookupNpi(q).then((r) => r.matches).catch(() => [] as NpiMatch[]);
  for (const org of orgs) {
    const local: NpiMatch[] = [];
    if (where.zip) local.push(...(await get({ org, zip: where.zip, limit: 50 })));
    if (where.city || where.state) local.push(...(await get({ org, city: where.city, state: where.state, limit: 50 })));
    // The area around it: from the ZIP they gave, else from the ZIPs of the stores the city search found.
    const areas = new Set<string>();
    if (where.zip && where.zip.length >= 3) areas.add(where.zip.slice(0, 3));
    if (where.city) for (const m of local) if (zipOfAddress(m)) areas.add(zipOfAddress(m).slice(0, 3));
    for (const a of [...areas].slice(0, 3)) local.push(...(await get({ org, zip: a, state: where.state, limit: 200 })));
    if (!local.length && !where.zip && !where.city && !where.state) local.push(...(await get({ org, limit: 50 })));
    out.push(...local);
    // A street they named that isn't in that area (a long road crosses into the next ZIP area): look wider,
    // the ZIPs sharing the first 2 digits, a few pages, and keep only the stores on that street.
    if (street.length && !local.some(onStreet)) {
      const wide = new Set<string>();
      if (where.zip) wide.add(where.zip.slice(0, 2));
      for (const m of local) if (zipOfAddress(m)) wide.add(zipOfAddress(m).slice(0, 2));
      for (const w of [...wide].slice(0, 2))
        for (let skip = 0; skip <= 800; skip += 200) {
          const page = await lookupNpi({ org, zip: w, state: where.state, limit: 200, skip }).then((r) => r.matches).catch(() => [] as NpiMatch[]);
          out.push(...page.filter(onStreet));
          if (page.length < 200) break;
        }
    }
  }
  const seen = new Set<string>();
  const brand = hit?.[2];
  const city = (where.city ?? '').trim().toLowerCase();
  const rank = (m: NpiMatch) =>
    (onStreet(m) ? 8 : 0) + (where.zip && zipOfAddress(m) === where.zip ? 4 : 0) + (city && m.city.toLowerCase() === city ? 2 : 0) + (isPharmacy(m) ? 1 : 0);
  return out
    .sort((a, b) => rank(b) - rank(a))
    // One row per store: a store can have two registry numbers at the same address (the higher-ranked one stays).
    .filter((m) => {
      const k = `${m.npi}`;
      const a = m.address.toLowerCase().replace(/-\d{4}\b/, '').replace(/\s+/g, ' ');
      if (seen.has(k) || seen.has(a)) return false;
      seen.add(k);
      seen.add(a);
      return true;
    })
    .map((m) => (brand ? { ...m, practice: m.name, name: brand } : m))
    .slice(0, 40);
}

/**
 * "Near me": pharmacies, or primary care doctors, in the person's ZIP (then the nearby ZIPs that share
 * its first 3 digits). A typed name narrows it ("Walgreens"). Only the ZIP and the kind of care are sent.
 */
export async function findNear(kind: 'pharmacy' | 'doctor', zip: string, name = ''): Promise<NpiMatch[]> {
  const z = zip.replace(/\D/g, '').slice(0, 5);
  if (z.length !== 5) return [];
  if (name.trim()) {
    if (kind === 'pharmacy') return findPharmacy(name.trim(), { zip: z });
    const { first, last } = nameParts(name);
    const r = await lookupNpi({ first, last, zip: z, limit: 20 }).catch(() => ({ matches: [] as NpiMatch[] }));
    if (r.matches.length) return r.matches;
    return (await lookupNpi({ first, last, zip: z.slice(0, 3), limit: 20 }).catch(() => ({ matches: [] as NpiMatch[] }))).matches;
  }
  const kinds = kind === 'pharmacy' ? ['Pharmacy'] : ['Family Medicine', 'Internal Medicine'];
  for (const zz of [z, z.slice(0, 3)]) {
    const out: NpiMatch[] = [];
    for (const taxonomy of kinds) {
      const r = await lookupNpi({ taxonomy, zip: zz, limit: 50 }).catch(() => ({ matches: [] as NpiMatch[] }));
      out.push(...r.matches);
    }
    const seen = new Set<string>();
    const uniq = out.filter((m) => (seen.has(m.npi) ? false : (seen.add(m.npi), true)));
    if (uniq.length) {
      // Same ZIP first; for pharmacies, real stores before anything else the registry calls a pharmacy.
      const zipOf = (m: NpiMatch) => (m.address.match(/\b(\d{5})(?:-\d{4})?\b/) ?? [])[1] ?? '';
      return uniq
        .sort((a, b) => Number(zipOf(b) === z) - Number(zipOf(a) === z) || (kind === 'pharmacy' ? Number(isPharmacy(b)) - Number(isPharmacy(a)) : 0))
        .slice(0, 25)
        .map((m) => {
          // "WALGREEN CO" / "CVS ALBANY LLC" → the name people know; the legal name stays as the practice.
          const brand = kind === 'pharmacy' ? CHAINS.find(([re]) => re.test(m.name))?.[2] : undefined;
          return brand ? { ...m, practice: m.name, name: brand } : m;
        });
    }
  }
  return [];
}
