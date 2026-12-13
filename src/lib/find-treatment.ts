/**
 * FindTreatment.gov (SAMHSA; build 30, row 9; Doctor promise): mental health and drug or alcohol
 * treatment near the person, looked up live.
 *
 * What leaves the phone: a location rounded to 0.1 degree (about 7 miles) or a ZIP code's center, the
 * kind of care, and the "sliding fee" filter. Nothing else. Results are kept in memory for the session.
 * The 988 crisis line is always shown with these results and never replaced by them.
 * Pure TypeScript (uses only fetch), so scripts/build30-care-selftest.ts can test the parsing.
 */
import { roundPoint, type Point } from '@/lib/care-finder';

export type TreatmentKind = 'mh' | 'sa';

export type Treatment = {
  kind: 'treatment';
  name: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  web?: string;
  /** From the rounded place, so "about". */
  miles?: number;
  /** "Outpatient", "Residential/24-hour residential"… as listed. */
  setting?: string;
  /** e.g. "Community mental health center". */
  facility?: string;
  spanish: boolean;
  /** Listed as taking cash or self-payment. */
  selfPay: boolean;
};

export type TreatmentResult = { places: Treatment[]; total: number; source: string; url: string; checked: string };

export const FIND_TREATMENT_API = 'https://findtreatment.gov/locator/exportsAsJson/v2';
export const FIND_TREATMENT_SITE = 'https://findtreatment.gov';

/** The request URL. Only the rounded point, the care type and the sliding-fee code go in it. */
export function treatmentUrl(at: Point, kind: TreatmentKind, opts: { sliding?: boolean; miles?: number; pageSize?: number } = {}): string {
  const p = roundPoint(at);
  const meters = Math.round((opts.miles ?? 25) * 1609.34);
  const q = [
    `sAddr=${p.lat.toFixed(1)},${p.lon.toFixed(1)}`,
    'limitType=2',
    `limitValue=${meters}`,
    `sType=${kind === 'sa' ? 'SA' : 'MH'}`,
    // SS = "Sliding fee scale" in FindTreatment's service codes.
    opts.sliding ? 'sCodes=SS' : '',
    `pageSize=${opts.pageSize ?? 10}`,
    'page=1',
    'sort=0',
  ].filter(Boolean);
  return `${FIND_TREATMENT_API}?${q.join('&')}`;
}

const svc = (r: any, code: string): string => (Array.isArray(r?.services) ? (r.services.find((s: any) => s?.f2 === code)?.f3 ?? '') : '');

/** Turn the API's JSON into places. Defensive: skips rows without a name. */
export function parseTreatment(j: any): { places: Treatment[]; total: number } {
  const rows: any[] = Array.isArray(j?.rows) ? j.rows : [];
  const places = rows
    .filter((r) => typeof r?.name1 === 'string' && r.name1.trim())
    .map((r): Treatment => {
      const pay = svc(r, 'PAY');
      const langs = `${svc(r, 'SL')}; ${svc(r, 'OL')}`;
      return {
        kind: 'treatment',
        name: [r.name1, r.name2].filter((s: unknown) => typeof s === 'string' && s.trim()).join(', '),
        street: [r.street1, r.street2].filter((s: unknown) => typeof s === 'string' && s.trim()).join(', '),
        city: String(r.city ?? ''),
        state: String(r.state ?? ''),
        zip: String(r.zip ?? ''),
        phone: String(r.intake1 || r.phone || ''),
        web: typeof r.website === 'string' && /^https?:\/\//i.test(r.website) ? r.website : undefined,
        miles: Number.isFinite(Number(r.miles)) ? Number(r.miles) : undefined,
        setting: svc(r, 'SET') || undefined,
        facility: svc(r, 'FT') || undefined,
        spanish: /spanish/i.test(langs),
        selfPay: /cash or self-payment/i.test(pay),
      };
    });
  return { places, total: Number(j?.recordCount) || places.length };
}

const cache = new Map<string, { at: number; r: TreatmentResult }>();

/** Live lookup. Throws on network trouble so the screen can say so (and still shows 988). */
export async function findTreatment(at: Point, kind: TreatmentKind, opts: { sliding?: boolean; miles?: number; limit?: number } = {}): Promise<TreatmentResult> {
  const url = treatmentUrl(at, kind, { sliding: opts.sliding, miles: opts.miles, pageSize: opts.limit ?? 10 });
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < 6 * 3_600_000) return hit.r;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`FindTreatment.gov answered ${res.status}`);
    const { places, total } = parseTreatment(await res.json());
    const r: TreatmentResult = { places, total, source: 'FindTreatment.gov (SAMHSA)', url: FIND_TREATMENT_SITE, checked: new Date().toISOString().slice(0, 10) };
    cache.set(url, { at: Date.now(), r });
    return r;
  } finally {
    clearTimeout(timer);
  }
}
