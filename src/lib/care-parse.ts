/**
 * Pure helpers for the care team, doctor lookup and web search: no React Native, no storage, so
 * scripts/care-selftest.ts checks them with bun. Used by care-team.ts, npi.ts, search.ts, extract.ts.
 */

export const ROLES = [
  'pcp',
  'cardiology',
  'endocrinology',
  'dentist',
  'eye',
  'therapy',
  'psychiatry',
  'obgyn',
  'pediatrics',
  'dermatology',
  'kidney',
  'pharmacist',
  // Not a clinician: lab patient services, billing, front desk, insurance agent.
  'staff',
  'other',
] as const;
export type Role = (typeof ROLES)[number];

/** Words (English, Spanish, Haitian Creole, NPPES taxonomy names) → role. First match wins. */
const ROLE_WORDS: [Role, RegExp][] = [
  ['staff', /patient services|customer service|billing|front desk|receptionist|scheduler|scheduling|coordinator|representative|\brep\b|insurance agent|navigator|office manager|medical assistant|pharmacy tech|technician|facturaci[oó]n|recepci[oó]n/i],
  ['pharmacist', /pharmac|farmac|famasi/i],
  ['cardiology', /cardio|heart|coraz[oó]n|k[eè]/i],
  ['endocrinology', /endocrin|diabet|thyroid|tiroides/i],
  ['dentist', /dent|orthodont|oral surg/i],
  ['eye', /\beye\b|ophthalm|optomet|ojos|oftalm|optom|je\b/i],
  ['psychiatry', /psychiatr|psiquiatr/i],
  ['therapy', /therap|counsel|psycholog|social work|terapeut|psic[oó]log|terapi/i],
  ['obgyn', /ob-?gyn|obstet|gyn|ginec|women'?s health/i],
  ['pediatrics', /pediatr/i],
  ['dermatology', /dermat|skin|piel/i],
  ['kidney', /nephrol|kidney|ri[nñ][oó]n|ren/i],
  ['pcp', /primary|family (medicine|practice|doctor)|internal medicine|general practice|internist|pcp|m[eé]dico de cabecera|m[eé]dico general|dokt[eè] fanmi|nurse practitioner|physician assistant/i],
];
export function roleFromText(text: string | null | undefined): Role | null {
  const s = String(text ?? '');
  if (!s.trim()) return null;
  for (const [role, re] of ROLE_WORDS) if (re.test(s)) return role;
  return null;
}

/* ---------------- names, addresses, links (pure) ---------------- */

/** "dr. maria  ruiz, md" → "Maria Ruiz". Keeps a clinic name as is. */
/** Titles clinicians put after their name, picked from on the add-a-doctor screen (MD first: the default). */
export const CREDENTIALS = ['MD', 'DO', 'NP', 'PA', 'RN', 'DDS', 'OD', 'PhD', 'PsyD', 'LCSW', 'PharmD'] as const;
const CRED_RE = /,?\s+(md|do|np|np-c|pa|pa-c|dds|dmd|od|phd|psyd|lcsw|lpc|lmft|aprn|fnp|fnp-c|cnm|dpm|rn|lpn|pharmd)\.?$/i;
/** "Jane Smith, NP" → "NP". Empty when the name has no title after it. */
export function credentialFromName(name: string): string {
  const m = CRED_RE.exec(String(name ?? '').replace(/\s+/g, ' ').trim());
  if (!m) return '';
  const raw = m[1].toUpperCase();
  return CREDENTIALS.find((c) => c.toUpperCase() === raw) ?? raw;
}

export function cleanDoctorName(name: string): string {
  return String(name ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^(dr|dra|doctor|doctora|dokt[eè])\.?\s+/i, '')
    .replace(CRED_RE, '')
    .trim()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

/** "4920 Viceroy Ct, Cape Coral, FL 33904" → { city: 'Cape Coral', state: 'FL' }. */
export function splitAddress(address: string): { city: string; state: string; zip: string } {
  const m = /,\s*([^,]+?),?\s+([A-Z]{2})\b\s*(\d{5})?/.exec(String(address ?? ''));
  return m ? { city: m[1].trim(), state: m[2], zip: m[3] ?? '' } : { city: '', state: '', zip: '' };
}

export type LinkId = 'gmaps' | 'amaps' | 'google' | 'healthgrades' | 'zocdoc' | 'vitals' | 'license' | 'npi';
export type DoctorLink = { id: LinkId; url: string };

const q = encodeURIComponent;
/** State license lookups we know a stable search page for; other states fall back to a web search. */
const LICENSE: Record<string, string> = {
  FL: 'https://mqa-internet.doh.state.fl.us/MQASearchServices/HealthCareProviders',
  CA: 'https://search.dca.ca.gov/',
  TX: 'https://profile.tmb.state.tx.us/Search.aspx',
  NY: 'https://www.op.nysed.gov/verification-search',
};

/** Links to find, review and reach a doctor. Built from public details only (name, place, NPI). */
export function doctorLinks(m: { name: string; practice: string; address: string; npi: string; specialty: string }): DoctorLink[] {
  const name = cleanDoctorName(m.name);
  const { city, state } = splitAddress(m.address);
  const where = [city, state].filter(Boolean).join(', ');
  const place = m.address || [m.practice || name, where].filter(Boolean).join(', ');
  const who = [`Dr. ${name}`, m.specialty, where].filter(Boolean).join(' ');
  const out: DoctorLink[] = [
    { id: 'gmaps', url: `https://www.google.com/maps/search/?api=1&query=${q(place)}` },
    { id: 'amaps', url: `https://maps.apple.com/?q=${q(place)}` },
    { id: 'google', url: `https://www.google.com/search?q=${q(who)}` },
    { id: 'healthgrades', url: `https://www.healthgrades.com/usearch?what=${q(name)}${where ? `&where=${q(where)}` : ''}` },
    { id: 'zocdoc', url: `https://www.zocdoc.com/search?search_query=${q(name)}${where ? `&address=${q(where)}` : ''}` },
    { id: 'vitals', url: `https://www.vitals.com/search?q=${q(`${name} ${where}`.trim())}` },
  ];
  if (state) out.push({ id: 'license', url: LICENSE[state] ?? `https://www.google.com/search?q=${q(`${state} medical license lookup ${name}`)}` });
  if (/^\d{10}$/.test(m.npi)) out.push({ id: 'npi', url: `https://npiregistry.cms.hhs.gov/provider-view/${m.npi}` });
  return out;
}

/** "my cardiologist Dr. Patel", "Dra. Ruiz is my doctor", "my dentist, Dr Lee" → doctors with a role. No AI. */
export function doctorsByRules(text: string): { type: 'provider'; name: string; detail?: string }[] {
  const out: { type: 'provider'; name: string; detail?: string }[] = [];
  const seen = new Set<string>();
  const ROLE =
    '(primary care (?:doctor|physician|provider)|pcp|family doctor|doctor|cardiologist|endocrinologist|dentist|eye doctor|optometrist|ophthalmologist|therapist|counselor|psychiatrist|psychologist|pharmacist|dermatologist|gynecologist|ob-?gyn|pediatrician|neurologist|oncologist|nephrologist|kidney doctor|heart doctor|rheumatologist|gastroenterologist|pulmonologist|urologist|podiatrist|specialist|m[eé]dico|doctora?|cardi[oó]logo|endocrin[oó]logo|dentista|dokt[eè])';
  const NAME = "(?:Dr|Dra|Doctor|Doctora|Dokt[eè])\\.?\\s+([A-Z][A-Za-z'\u00C0-\u017F-]+(?:\\s+[A-Z][A-Za-z'\u00C0-\u017F-]+)?)";
  const add = (raw: string, role?: string) => {
    // The patterns ignore case (for "My Cardiologist"), so keep only the capitalized words of the name.
    const words = raw.split(/\s+/);
    const cut = words.findIndex((w) => !/^[A-Z\u00C0-\u00DE]/.test(w));
    const name = (cut < 0 ? words : words.slice(0, cut)).join(' ');
    if (!name) return;
    const k = name.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ type: 'provider', name: `Dr. ${name}`, detail: role && !/^(doctor|m[eé]dico|doctora|dokt[eè])$/i.test(role) ? role : undefined });
  };
  for (const m of text.matchAll(new RegExp(`\\b(?:my|mi|mon|m)\\s+${ROLE}\\s*,?\\s*(?:is\\s+|es\\s+(?:el|la)\\s+|se\\s+)?${NAME}`, 'gi'))) add(m[2], m[1]);
  for (const m of text.matchAll(new RegExp(`${NAME}\\s*,?\\s*(?:is|es|se)\\s+(?:my|mi|mon)\\s+${ROLE}`, 'gi'))) add(m[1], m[2]);
  // "I see Dr. Lee", "my appointment with Dr. Lee": a doctor without a role.
  for (const m of text.matchAll(new RegExp(`\\b(?:see|saw|seeing|with|veo a|con|w[eè] )\\s*(?:the\\s+)?${NAME}`, 'gi'))) add(m[1]);
  return out;
}

/* ---------------- web search results (search.ts) ---------------- */

export type SearchResult = { url: string; title: string; description: string; markdown?: string };

export type DoctorExtra = {
  email?: string;
  website?: string;
  hours?: string;
  phone?: string;
  rating?: string;
  reviewsSummary?: string;
  reviewsUrl?: string;
  sources: string[];
};

const DIRECTORY = /(healthgrades|vitals|zocdoc|webmd|npiregistry|npino|npidb|hipaaspace|doximity|yelp|facebook|linkedin|usnews|sharecare|caredash|google|bing|mapquest|yellowpages|ratemds|wellness\.com|castleconnolly|medicare\.gov)\./i;
const REVIEW_SITES = /(healthgrades|vitals|zocdoc|ratemds|yelp|webmd|caredash)\./i;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const RATING = /\b([1-5](?:\.\d)?)\s*(?:out of 5|\/\s*5|stars?|★)/i;
const HOURS = /\b((?:mon(?:day)?|tue|wed|thu|fri|sat|sun)[a-z]*\.?\s*(?:[-–to]+\s*(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?)?\s*:?\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)\s*[-–to]+\s*\d{1,2}(?::\d{2})?\s*(?:am|pm))/i;
const PHONE = /\(?\b(\d{3})\)?[\s.-]?(\d{3})[\s.-]?(\d{4})\b/;

/** Pull public contact details and a short reviews line out of search results. Pure. */
export function enrichFromResults(results: SearchResult[], name: string): DoctorExtra {
  const out: DoctorExtra = { sources: [] };
  const last = cleanDoctorName(name).split(' ').pop()?.toLowerCase() ?? '';
  const about = results.filter((r) => !last || `${r.title} ${r.description} ${r.url}`.toLowerCase().includes(last));
  for (const r of about) {
    const text = `${r.title}\n${r.description}\n${r.markdown ?? ''}`;
    if (!out.website && !DIRECTORY.test(r.url)) out.website = r.url;
    if (!out.email) {
      const e = (text.match(EMAIL) ?? []).find((x) => !/(example|sentry|wixpress|noreply|no-reply)/i.test(x));
      if (e) out.email = e.toLowerCase();
    }
    if (!out.hours) {
      const h = HOURS.exec(text);
      if (h) out.hours = h[1].replace(/\s+/g, ' ').trim();
    }
    if (!out.phone) {
      const p = PHONE.exec(r.description);
      if (p) out.phone = `${p[1]}-${p[2]}-${p[3]}`;
    }
    if (REVIEW_SITES.test(r.url)) {
      if (!out.reviewsUrl) out.reviewsUrl = r.url;
      const rt = RATING.exec(text);
      if (rt && !out.rating) out.rating = rt[1];
      if (!out.reviewsSummary && r.description) out.reviewsSummary = r.description.replace(/\s+/g, ' ').slice(0, 280);
    }
    out.sources.push(r.url);
  }
  out.sources = out.sources.slice(0, 5);
  return out;
}

export type PriceRange = { low: number; high: number; count: number; sources: string[] };

/** Dollar amounts in result snippets → a low–high range, dropping outliers. Pure. */
export function priceRange(results: SearchResult[]): PriceRange | null {
  const nums: number[] = [];
  const sources: string[] = [];
  for (const r of results) {
    const found = [...`${r.title} ${r.description}`.matchAll(/\$\s?(\d{1,4}(?:,\d{3})?(?:\.\d{2})?)/g)].map((m) => Number(m[1].replace(/,/g, '')));
    const ok = found.filter((n) => n > 0 && n < 5000);
    if (ok.length) sources.push(r.url);
    nums.push(...ok);
  }
  if (nums.length < 2) return null;
  nums.sort((a, b) => a - b);
  // Keep the middle 80% so one coupon headline or a 12-month price doesn't stretch the range.
  const cut = Math.floor(nums.length * 0.1);
  const mid = nums.slice(cut, nums.length - cut || undefined);
  return { low: Math.round(mid[0]), high: Math.round(mid[mid.length - 1]), count: nums.length, sources: sources.slice(0, 4) };
}


/* ---------------- loose facts: personal things that change how to help ---------------- */

export const LOOSE_CATEGORIES = ['fear', 'preference', 'lifestyle', 'caregiving', 'access', 'goal', 'other'] as const;
export type LooseCategory = (typeof LOOSE_CATEGORIES)[number];

const LOOSE_WORDS: [LooseCategory, RegExp][] = [
  ['fear', /\b(scared|afraid|fear|phobia|anxious|anxiety|nervous|panic|worried|worry|hate needles|faint|miedo|temo|nervios[oa]|ansiedad|p[eè] |kè sere|enkyete)\b/i],
  ['access', /\b(no car|don'?t drive|do not drive|can'?t drive|no ride|bus|transport|money is tight|can'?t afford|cannot afford|tight on money|broke|no internet|no wifi|data plan|wheelchair|disab|deaf|hard of hearing|blind|low vision|walker|no tengo carro|no manejo|no tengo dinero|pa gen machin|pa gen lajan|lajan|dinero)\b/i],
  ['caregiving', /\b(care for|caring for|take care of|caregiver|my (mom|mother|dad|father|kids?|children|son|daughter|husband|wife|grand\w+)|single (mom|dad|parent)|cuido a|cuidar a|mi (mam[aá]|madre|pap[aá]|hij[oa]s?)|mwen okipe|manman m|pitit)\b/i],
  ['preference', /\b(prefer|rather|i like|i'?d like|woman doctor|female doctor|male doctor|spanish[- ]speaking|creole|in person|video visit|telehealth|mornings?|evenings?|weekends?|text me|call me|prefiero|me gusta|doctora|mwen pito|mwen renmen)\b/i],
  ['goal', /\b(goal|want to|trying to|hope to|plan to|lose weight|quit|stop smoking|get pregnant|run a|meta|quiero|espero|objetivo|mwen vle|objektif)\b/i],
  ['lifestyle', /\b(work nights?|night shift|work (days|weekends|two jobs)|shift|vegetarian|vegan|keto|diet|halal|kosher|exercise|walk|gym|smoke|smoker|vape|alcohol|drink|beer|wine|sleep|trabajo de noche|turno|fumo|bebo|dieta|travay lannwit|fimen|bwè)\b/i],
];

/** Sort a loose fact into a category by its words. Pure; the AI may give a category too. */
export function classifyLooseFact(text: string): LooseCategory {
  for (const [c, re] of LOOSE_WORDS) if (re.test(text)) return c;
  return 'other';
}
export const isLooseCategory = (s: unknown): s is LooseCategory => (LOOSE_CATEGORIES as readonly string[]).includes(String(s));

/** How each kind of personal fact should change answers (ai-profile.ts adds the ones that apply). */
export const LOOSE_ADAPT: Record<Exclude<LooseCategory, 'other' | 'goal'>, string> = {
  fear: 'For fears (like needles), be gentle: give calming tips (for blood draws: lie down, look away, numbing cream, and tell the lab tech first).',
  preference: 'Respect their preferences (doctor gender, language, video vs in person, time of day) when suggesting care.',
  lifestyle: 'Fit advice to their life: for night or shift work, suggest evening or weekend telehealth and reminders at their own times; for diet, give food tips that match it.',
  caregiving: 'They care for others: keep steps short, and mention options that save time (telehealth, mail order, combining visits).',
  access: 'For access limits: no car → video visits, mail-order pharmacies and nearby options first; money tight → cheapest options first, with free and sliding-fee choices; no internet → phone options.',
};

/**
 * An organization name as people write it → one spelling, so "LabCorp", "Labcorp" and
 * "LABCORP, INC." are one place (care team grouping, lab re-import matching). Keeps the words.
 */
export function normOrg(org: string): string {
  const t = org
    .replace(/\s+/g, ' ')
    .replace(/[,.]?\s*\b(inc|llc|l\.l\.c|corp|corporation|co|pa|p\.a|pllc|ltd)\.?$/i, '')
    .trim();
  if (/^labcorp|^laboratory corporation of america/i.test(t)) return 'Labcorp';
  if (/^quest( diagnostics)?$/i.test(t)) return 'Quest Diagnostics';
  return t === t.toUpperCase() && /[A-Z]{4}/.test(t) ? t.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : t;
}
