/**
 * Veterans who get care from the VA (user story: "Carlos uses Veterans Affairs services often. He has
 * medical records already."). Pure: no react-native imports, so scripts/va-selftest.ts checks it with bun.
 *
 * Every number and rule below was read on the official page named next to it on 2026-12-14
 * (VA_CHECKED). Re-check them each January, when the VA updates its copay rates.
 */

/** The date the facts below were checked on the official pages. */
export const VA_CHECKED = '2026-12-14';

/** Official pages (all checked 2026-12-14). */
export const VA_LINKS = {
  /** Copay rates: medicine tiers, the yearly cap, urgent care, and "no copay" services (lab tests). */
  copays: 'https://www.va.gov/health-care/copay-rates/',
  /** "Find, review, print, and download your VA medical records" in My HealtheVet on VA.gov. */
  records: 'https://www.va.gov/health-care/review-medical-records/',
  /** Questions about records online, incl. the "Download your medical records reports" section. */
  recordsHelp: 'https://www.va.gov/resources/about-reviewing-medical-records-online/',
  /** Ask your facility's Release of Information office for copies (secure message, form 10-5345a). */
  recordsOffice: 'https://www.va.gov/resources/how-to-get-your-medical-records-from-your-va-health-facility/',
  /** VA: Health & Benefits app: refill and track prescriptions, messages, appointments, vaccine records. */
  app: 'https://mobile.va.gov/app/va-health-and-benefits',
  /** Apple Health (Health Records) can connect to your VA profile. "Not available in all regions." */
  appleHealth: 'https://mobile.va.gov/app/apple-health',
  /** Refill and track VA prescriptions in My HealtheVet on VA.gov. */
  refills: 'https://www.va.gov/health-care/refill-track-prescriptions/',
  /** The urgent care benefit at in-network community providers. */
  urgentCare: 'https://www.va.gov/COMMUNITYCARE/programs/veterans/Urgent_Care.asp',
  /** Emergency care at a non-VA ER: no approval first, but VA must be told within 72 hours. */
  emergency: 'https://www.va.gov/COMMUNITYCARE/programs/veterans/Emergency_Care.asp',
  /** Find VA locations. */
  locations: 'https://www.va.gov/find-locations/',
  /** Veterans Crisis Line home and chat. */
  crisis: 'https://www.veteranscrisisline.net/',
  crisisChat: 'https://www.veteranscrisisline.net/get-help-now/chat/',
} as const;

/**
 * Outpatient medicine copays, effective January 1, 2026 (VA_LINKS.copays, checked 2026-12-14).
 * Dollars per fill, by tier and days of supply. Tier 0 is $0.
 */
export const VA_RX_COPAYS = {
  effective: '2026-01-01',
  tiers: {
    0: { d30: 0, d60: 0, d90: 0 },
    1: { d30: 5, d60: 10, d90: 15 },
    2: { d30: 8, d60: 16, d90: 24 },
    3: { d30: 11, d60: 22, d90: 33 },
  },
  /** Once charged this much in medicine copays in a calendar year, you pay no more that year. */
  yearCap: 700,
} as const;

/** The usual 30-day copay range for tiers 1 to 3 ($5 to $11). Tier 0 medicines are $0. */
export function vaMonthRange(): { low: number; high: number } {
  const t = VA_RX_COPAYS.tiers;
  const xs = [t[1].d30, t[2].d30, t[3].d30];
  return { low: Math.min(...xs), high: Math.max(...xs) };
}

/**
 * Urgent care copays (VA_LINKS.copays and VA_LINKS.urgentCare, checked 2026-12-14).
 * You must be enrolled and have had VA care in the past 24 months; the place must be in VA's network
 * ("By law, we can't pay claims for out-of-network providers"). No limit on visits. Flu shot only: $0.
 */
export const VA_URGENT = {
  /** Priority groups 1 to 5: first 3 visits each calendar year are $0, then $30 a visit. */
  freeVisits: 3,
  copay: 30,
  /** Groups 7 and 8 pay $30 from the first visit; group 6 depends on the condition. */
  pastCareMonths: 24,
} as const;

/** Emergency care at a non-VA ER: VA must be told within this many hours (VA_LINKS.emergency). */
export const VA_EMERGENCY_NOTIFY_HOURS = 72;

/**
 * Lab tests: VA_LINKS.copays lists lab tests among the services with no copay, "regardless of
 * disability rating or priority group" (checked 2026-12-14). They are ordered by your VA care team.
 */
export const VA_LABS_NO_COPAY = true;

/** Veterans Crisis Line (VA_LINKS.crisis, checked 2026-12-14): "Dial 988 then Press 1", "Text 838255", chat. 24/7. */
export const VA_CRISIS = {
  call: 'tel:988',
  /** The digit to press after 988 answers. */
  press: '1',
  text: 'sms:838255',
  textNumber: '838255',
  chat: VA_LINKS.crisisChat,
} as const;

/** True when any current coverage is the VA. TRICARE is military health, not the VA, so it does not count. */
export function isVeteran(coverageKinds: readonly (string | null | undefined)[] | null | undefined): boolean {
  return (coverageKinds ?? []).some((k) => (k ?? '').trim().toLowerCase() === 'va');
}

/**
 * A saved insurance fact that names VA care ("VA health care", "I'm a veteran, I use the VA").
 * Plain "VA" alone is read as the VA; "Virginia Medicaid" or "VA Medicaid" (the state) is not.
 */
export function mentionsVA(text: string | null | undefined): boolean {
  const s = (text ?? '').trim();
  if (!s) return false;
  if (/\bveterans?\b|\bveteranos?\b|\bvet(e|è)ran\b/i.test(s)) return true;
  if (/\bVA\b\s*(medicaid|marketplace|state)/i.test(s) || /virginia/i.test(s)) return false;
  return /^VA$|\bVA\b\s*(health|care|healthcare|benefits?|coverage|insurance|pharmacy|hospital|clinic|doctor)\b|\b(the|my|through( the)?|from( the)?|at( the)?|use)\s+VA\b/.test(s);
}

/** The words the AI sees for VA coverage in the profile's Insurance row. */
export const VA_INSURANCE_LABEL = 'VA health care (veteran)';

/**
 * One short rule for the AI when the person uses the VA (kept short: the phone prompt is size-limited).
 * Null when they don't.
 */
export function vaAiRule(insurance: readonly string[] | null | undefined): string | null {
  const xs = insurance ?? [];
  if (!xs.some((x) => x === VA_INSURANCE_LABEL || mentionsVA(x))) return null;
  const { low, high } = vaMonthRange();
  return `VA user: before cash prices, mention VA options: VA pharmacy ($${low}-$${high} a month, mailed), their VA care team for labs (no lab copay), in-network community urgent care, and the Veterans Crisis Line (988, press 1) in a crisis.`;
}
