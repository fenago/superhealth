import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { cleanDoctorName, enrichFromResults, priceRange, splitAddress, type DoctorExtra, type PriceRange, type SearchResult } from '@/lib/care-parse';
import type { CareMember } from '@/lib/care-team';

export type { DoctorExtra, PriceRange, SearchResult };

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

export type SearchOptions = { limit?: number; /** Also read each page (slower, uses more credits). */ pages?: boolean; location?: string };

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
  if (opts.pages) body.scrapeOptions = { formats: [{ type: 'markdown' }], onlyMainContent: true };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.pages ? 60_000 : 25_000);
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
    .map((x) => ({ url: x.url, title: String(x.title ?? ''), description: String(x.description ?? ''), markdown: typeof x.markdown === 'string' ? x.markdown.slice(0, 20_000) : undefined }));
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

/** Premium: website, email, hours and a reviews line for a doctor. Sends only their name, specialty and city. */
export async function enrichDoctor(m: Pick<CareMember, 'name' | 'specialty' | 'address' | 'practice'>): Promise<DoctorExtra> {
  const { city, state } = splitAddress(m.address);
  const name = cleanDoctorName(m.name);
  const where = [city, state].filter(Boolean).join(' ');
  const [main, reviews] = await Promise.all([
    webSearch(`"${name}" ${m.specialty || 'doctor'} ${m.practice} ${where} office hours email`.replace(/\s+/g, ' '), { limit: 5, pages: true }),
    webSearch(`Dr. ${name} ${where} reviews`.replace(/\s+/g, ' '), { limit: 5 }).catch(() => [] as SearchResult[]),
  ]);
  const a = enrichFromResults(main, name);
  const b = enrichFromResults(reviews, name);
  return {
    ...a,
    rating: a.rating ?? b.rating,
    reviewsSummary: b.reviewsSummary ?? a.reviewsSummary,
    reviewsUrl: b.reviewsUrl ?? a.reviewsUrl,
    sources: [...new Set([...a.sources, ...b.sources])].slice(0, 6),
  };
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
