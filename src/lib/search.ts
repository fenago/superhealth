import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import {
  affiliationsFromText,
  cleanDoctorName,
  concernsFromResults,
  emptyProfile,
  enrichFromResults,
  mergeProfiles,
  priceRange,
  PROFILE_SCHEMA,
  profileFromJson,
  profilePrompt,
  splitAddress,
  type Concern,
  type DoctorExtra,
  type DoctorProfile,
  type PriceRange,
  type SearchResult,
} from '@/lib/care-parse';
import { findDoctor, lookupNpi, nameParts, type NpiMatch } from '@/lib/npi';
import type { CareMember } from '@/lib/care-team';

export type { Concern, DoctorExtra, DoctorProfile, PriceRange, SearchResult };

/**
 * Web search behind one small interface, so doctor details, a specialist nearby and medicine price
 * ranges can all use it.
 *
 * - Premium search: the person's own Firecrawl API key (Settings → Premium search). The key lives in
 *   the iPhone Keychain (expo-secure-store, like the own Google and Anthropic keys), is never logged,
 *   and is sent only to api.firecrawl.dev, straight from the phone. Searches are billed to it.
 * - Privacy: only public words are searched (a doctor's name and city, a medicine name, a specialty
 *   and a city). Never the person's name, conditions, results or anything else about their health.
 * - Without a key, the app uses the free NPI Registry (npi.ts) and plain links (care-team.ts).
 *
 * The parsing helpers (enrichFromResults, priceRange) are pure, in care-parse.ts.
 */
const KEY = 'hsl-firecrawl-key';
const API = 'https://api.firecrawl.dev/v2';
export const FIRECRAWL_KEY_URL = 'https://www.firecrawl.dev/app/api-keys';

const secure = Platform.OS !== 'web';
let mem: string | null = null; // web preview only: kept in memory for the session, never stored

export async function getSearchKey(): Promise<string | null> {
  return secure ? SecureStore.getItemAsync(KEY) : mem;
}
export async function setSearchKey(k: string) {
  const v = k.trim();
  if (secure) await SecureStore.setItemAsync(KEY, v);
  else mem = v;
}
export async function clearSearchKey() {
  if (secure) await SecureStore.deleteItemAsync(KEY);
  mem = null;
}
export async function hasPremiumSearch(): Promise<boolean> {
  return !!(await getSearchKey().catch(() => null));
}

export type SearchOptions = {
  limit?: number;
  /** Also read each page (slower, uses more credits). */
  pages?: boolean;
  location?: string;
  /** Read each page and fill this JSON schema from it (Firecrawl JSON format). Implies pages. */
  extract?: { schema: object; prompt: string };
  /** Give up after this many ms (default 25 s, 60 s when reading pages). */
  timeoutMs?: number;
};

export class SearchError extends Error {
  constructor(
    public code: 'no-key' | 'bad-key' | 'credits' | 'network' | 'other',
    msg?: string,
  ) {
    super(msg ?? code);
  }
}

/** One web search. Throws SearchError('no-key') without a key. The key never appears in errors. */
export async function webSearch(query: string, opts: SearchOptions = {}): Promise<SearchResult[]> {
  const key = await getSearchKey();
  if (!key) throw new SearchError('no-key');
  const body: Record<string, unknown> = { query: query.slice(0, 300), limit: Math.min(Math.max(opts.limit ?? 5, 1), 10), country: 'US' };
  if (opts.location) body.location = opts.location;
  if (opts.extract) body.scrapeOptions = { formats: [{ type: 'json', schema: opts.extract.schema, prompt: opts.extract.prompt }], onlyMainContent: true };
  else if (opts.pages) body.scrapeOptions = { formats: [{ type: 'markdown' }], onlyMainContent: true };
  const wait = opts.timeoutMs ?? (opts.pages || opts.extract ? 60_000 : 25_000);
  // Firecrawl stops a little before we do, so it can still send back what it has.
  body.timeout = Math.max(5_000, wait - 3_000);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), wait);
  let r: Response;
  try {
    r = await fetch(`${API}/search`, {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new SearchError('network');
  } finally {
    clearTimeout(timer);
  }
  if (r.status === 401 || r.status === 403) throw new SearchError('bad-key');
  if (r.status === 402 || r.status === 429) throw new SearchError('credits');
  if (!r.ok) throw new SearchError('other', `search ${r.status}`);
  const j = (await r.json().catch(() => ({}))) as { data?: { web?: SearchResult[] } | SearchResult[] };
  const list = Array.isArray(j.data) ? j.data : (j.data?.web ?? []);
  return list
    .filter((x) => x && typeof x.url === 'string')
    .map((x) => ({
      url: x.url,
      title: String(x.title ?? ''),
      description: String(x.description ?? ''),
      markdown: typeof x.markdown === 'string' ? x.markdown.slice(0, 20_000) : undefined,
      // The JSON format's result: `json` (v2), `extract` (older shape).
      json: (x as { json?: unknown; extract?: unknown }).json ?? (x as { extract?: unknown }).extract,
    }));
}

/** Check a key with the smallest possible search. */
export async function testSearchKey(): Promise<'ok' | SearchError['code']> {
  try {
    await webSearch('npi registry', { limit: 1 });
    return 'ok';
  } catch (e) {
    return e instanceof SearchError ? e.code : 'other';
  }
}

/* ---------------- doctor details ---------------- */

/** Free official lookups anyone can use (no search terms are sent from the app). */
export const DOCTOR_CHECK_LINKS = {
  /** FSMB DocInfo: licences and board actions from every US state medical board. */
  license: 'https://www.docinfo.org/',
  /** HHS OIG: people excluded from Medicare and Medicaid (fraud, abuse). */
  excluded: 'https://exclusions.oig.hhs.gov/',
} as const;

/** How many sources one doctor lookup asks: 7 web searches (Firecrawl) and the free NPI Registry. */
export const DOCTOR_SOURCES = 8;

/**
 * Premium: a full look at a doctor, as complete as a good web search: every office (with its phone),
 * hospitals and health systems they work with (VA, Memorial…), board certification, training,
 * languages, new patients, insurance, website, email, hours, reviews, and anything bad that's out
 * there (lawsuits, malpractice, medical board or licence actions, arrests, news).
 *
 * Requests (all at once, each with its own time limit; whatever answers in time is shown):
 *  1. profile pages (own site, practice, Healthgrades, Vitals, WebMD, Doximity…), read with JSON extraction
 *  2. hospital affiliations pages, read with JSON extraction
 *  3. VA / Veterans Affairs mentions (snippets)
 *  4. reviews  5. lawsuits  6. board actions  7. news (snippets)
 *  8. the free NPI Registry: every practice address on file
 * The saved city is not forced into the searches: it may be wrong (that's often why they look).
 * Sends only the doctor's public name, specialty and state, never anything about the person.
 */
export async function enrichDoctor(
  m: Pick<CareMember, 'name' | 'specialty' | 'address' | 'practice' | 'npi'>,
  onProgress?: (done: number, total: number) => void,
): Promise<DoctorExtra> {
  const { city, state } = splitAddress(m.address);
  const name = cleanDoctorName(m.name);
  const where = state || city;
  const q = (x: string) => x.replace(/\s+/g, ' ').trim();
  const extract = { schema: PROFILE_SCHEMA, prompt: profilePrompt(name) };
  let done = 0;
  const tick = <T,>(p: Promise<T>) =>
    p.finally(() => {
      done++;
      onProgress?.(done, DOCTOR_SOURCES);
    });
  onProgress?.(0, DOCTOR_SOURCES);
  const web = [
    webSearch(q(`"${name}" ${m.specialty || 'doctor'} ${where}`), { limit: 5, extract, timeoutMs: 50_000 }),
    webSearch(q(`"${name}" ${where} hospital affiliations`), { limit: 4, extract, timeoutMs: 50_000 }),
    webSearch(q(`"${name}" ${where} VA OR "Veterans Affairs" OR "VA Medical Center"`), { limit: 6 }),
    webSearch(q(`Dr. ${name} ${where} reviews`), { limit: 8 }),
    webSearch(q(`"${name}" ${where} malpractice OR lawsuit OR sued OR settlement OR arrested`), { limit: 10 }),
    webSearch(q(`"${name}" ${state} medical board disciplinary action OR license suspended OR probation OR revoked`), { limit: 10 }),
    webSearch(q(`"Dr. ${name}" ${where} news`), { limit: 8 }),
  ].map(tick);
  const npi = tick(npiOffices(m, name, state)).then((v) => ({ ok: true, v }), () => ({ ok: false, v: null as NpiMatch | null }));
  const settled = await Promise.allSettled(web);
  const { ok: npiOk, v: npiRes } = await npi;
  const failures = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected').map((r) => r.reason);
  if (failures.length === web.length) {
    // Nothing answered: say why (key, credits, network) rather than "nothing found".
    const fatal = failures.find((e) => e instanceof SearchError && e.code !== 'other') ?? failures[0];
    throw fatal instanceof SearchError ? fatal : new SearchError('other');
  }
  const [profiles, hospitals, va, reviews, legal, board, news] = settled.map((r) => (r.status === 'fulfilled' ? r.value : ([] as SearchResult[])));
  const last = name.split(' ').pop()?.toLowerCase() ?? '';
  const aboutThem = (r: SearchResult) => !last || `${r.title} ${r.description} ${r.url}`.toLowerCase().includes(last);

  // Page JSON from the profile and hospital pages, the NPI offices, and hospital names in snippets.
  const parts: DoctorProfile[] = [...profiles, ...hospitals].filter((r) => r.json && aboutThem(r)).map((r) => profileFromJson(r.json, r.url));
  if (npiRes?.offices?.length) parts.push({ ...emptyProfile(), locations: npiRes.offices, sources: ['npiregistry.cms.hhs.gov'] });
  parts.push({ ...emptyProfile(), affiliations: affiliationsFromText([...va, ...hospitals, ...profiles, ...news], name) });
  const profile = { ...mergeProfiles(parts), at: Date.now() };

  const a = enrichFromResults(profiles, name);
  const b = enrichFromResults(reviews, name);
  const concerns = concernsFromResults([...board, ...legal, ...news, ...reviews], name);
  const website = profile.website || a.website;
  const shown = new Set([...concerns.map((c) => c.url), website, b.reviewsUrl ?? a.reviewsUrl]);
  const more = [...va, ...hospitals, ...news, ...profiles, ...reviews]
    .filter((r) => r.url && !shown.has(r.url) && aboutThem(r))
    .filter((r, i, all) => all.findIndex((x) => x.url === r.url) === i)
    .slice(0, 8)
    .map((r) => ({ title: r.title.trim().slice(0, 140), url: r.url, text: r.description.replace(/\s+/g, ' ').trim().slice(0, 220) }));
  return {
    ...a,
    website,
    email: profile.email || a.email,
    hours: profile.hours || a.hours,
    phone: a.phone ?? profile.locations.find((o) => o.phone)?.phone,
    rating: a.rating ?? b.rating,
    reviewsSummary: b.reviewsSummary ?? a.reviewsSummary,
    reviewsUrl: b.reviewsUrl ?? a.reviewsUrl,
    sources: [...new Set([...profile.sources.filter((x) => /^https?:/.test(x)), ...a.sources, ...b.sources])].slice(0, 8),
    concerns,
    more,
    profile,
    failed: failures.length + (npiOk ? 0 : 1),
    asked: DOCTOR_SOURCES,
  };
}

/** Every practice address the NPI Registry has for this doctor (by NPI, or by a single clear name match). */
async function npiOffices(m: Pick<CareMember, 'npi' | 'address'>, name: string, state: string): Promise<NpiMatch | null> {
  if (/^\d{10}$/.test(m.npi)) return (await lookupNpi({ npi: m.npi })).matches[0] ?? null;
  const want = nameParts(name);
  const found = (await findDoctor(name, { state })).filter((x) => {
    const got = nameParts(x.name);
    return !x.org && got.first.toLowerCase() === want.first.toLowerCase() && got.last.toLowerCase() === want.last.toLowerCase();
  });
  // Only when there's one clear match: two people with the same name must not mix their offices.
  return found.length === 1 ? found[0] : null;
}

/* ---------------- expand the profile ---------------- */

/** Premium: specialists for a condition near a city ("endocrinologist Miami FL"). Sends no personal details. */
export async function specialistsNear(specialty: string, city: string, state = ''): Promise<SearchResult[]> {
  return webSearch(`${specialty} near ${city} ${state} accepting new patients self-pay`.replace(/\s+/g, ' '), { limit: 6 });
}

/** Premium: a cash price range for a medicine (a range, not a quote). Sends only the medicine name. */
export async function medicinePriceRange(medicine: string): Promise<PriceRange | null> {
  const r = await webSearch(`${medicine} cash price without insurance 30 day supply`, { limit: 8 });
  return priceRange(r);
}
