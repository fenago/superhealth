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

export type SearchResult = { url: string; title: string; description: string; markdown?: string; /** Firecrawl JSON extraction of the page, when asked for. */ json?: unknown };

export type DoctorExtra = {
  email?: string;
  website?: string;
  hours?: string;
  phone?: string;
  rating?: string;
  reviewsSummary?: string;
  reviewsUrl?: string;
  sources: string[];
  /** Web pages that mention lawsuits, board or licence actions, arrests or bad news. To check, not proof. */
  concerns?: Concern[];
  /** Other pages about them (news, profiles, articles). */
  more?: { title: string; url: string; text: string }[];
  /** Offices, hospitals (VA…), board certification, training, languages, insurance: merged across sources. */
  profile?: DoctorProfile;
  /** Sources that didn't answer in time or failed (the rest still show). */
  failed?: number;
  /** How many sources were asked. */
  asked?: number;
};

export type Concern = { kind: 'board' | 'legal' | 'news' | 'reviews'; title: string; url: string; text: string };

const CONCERN_WORDS: [Concern['kind'], RegExp][] = [
  ['board', /\b(disciplin\w*|probation|license (?:was )?(?:suspended|revoked|restricted|surrendered)|licen[cs]e suspension|revocation|consent order|board order|reprimand\w*|emergency (?:suspension|restriction)|medical board (?:action|complaint|charges?))\b/i],
  ['legal', /\b(malpractice|lawsuits?|sued|suing|settle(?:d|ment)|wrongful death|negligen\w*|verdict|indict\w*|arrest\w*|charged with|convicted|pleaded guilty|fraud|kickbacks?|excluded from medicare|opioid (?:case|charges?))\b/i],
  ['reviews', /\b(1(?:\.0)? (?:out of 5|star)|one[- ]star|worst doctor|terrible (?:doctor|experience)|rude|dismissive|misdiagnos\w*)\b/i],
];

/** Results that name this doctor and mention a lawsuit, board action, arrest or bad reviews. Pure. */
export function concernsFromResults(results: SearchResult[], name: string): Concern[] {
  const last = cleanDoctorName(name).split(' ').pop()?.toLowerCase() ?? '';
  const seen = new Set<string>();
  const out: Concern[] = [];
  for (const r of results) {
    const text = `${r.title} ${r.description}`;
    if (!r.url || seen.has(r.url)) continue;
    if (last && !text.toLowerCase().includes(last) && !r.url.toLowerCase().includes(last)) continue;
    const hit = CONCERN_WORDS.find(([, re]) => re.test(text));
    if (!hit) continue;
    seen.add(r.url);
    out.push({ kind: hit[0], title: r.title.trim().slice(0, 140), url: r.url, text: r.description.replace(/\s+/g, ' ').trim().slice(0, 260) });
  }
  const order = { board: 0, legal: 1, news: 2, reviews: 3 } as const;
  return out.sort((a, b) => order[a.kind] - order[b.kind]).slice(0, 8);
}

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

/* ---------------- full doctor profile: offices, affiliations, training (premium lookup) ---------------- */

export type Office = { name: string; address: string; city: string; state: string; zip: string; phone: string; source: string };
/** Everything public a good web search finds about a doctor, merged across sources. Pure data. */
export type DoctorProfile = {
  locations: Office[];
  /** Hospitals and health systems they work with ("Memorial Hospital West", "VA Medical Center"). */
  affiliations: string[];
  boardCertifications: string[];
  education: string[];
  languages: string[];
  acceptingNewPatients: boolean | null;
  insurances: string[];
  website: string;
  email: string;
  hours: string;
  sources: string[];
  /** When it was looked up (ms). */
  at: number;
};

export const emptyProfile = (): DoctorProfile => ({
  locations: [],
  affiliations: [],
  boardCertifications: [],
  education: [],
  languages: [],
  acceptingNewPatients: null,
  insurances: [],
  website: '',
  email: '',
  hours: '',
  sources: [],
  at: 0,
});

/** The JSON schema Firecrawl fills from each profile page (scrapeOptions formats: [{ type: 'json', schema, prompt }]). */
export const PROFILE_SCHEMA = {
  type: 'object',
  properties: {
    locations: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, address: { type: 'string' }, city: { type: 'string' }, state: { type: 'string' }, zip: { type: 'string' }, phone: { type: 'string' } },
      },
    },
    affiliations: { type: 'array', items: { type: 'string' } },
    boardCertifications: { type: 'array', items: { type: 'string' } },
    education: { type: 'array', items: { type: 'string' } },
    languages: { type: 'array', items: { type: 'string' } },
    acceptingNewPatients: { type: 'boolean' },
    insurances: { type: 'array', items: { type: 'string' } },
    website: { type: 'string' },
    email: { type: 'string' },
    hours: { type: 'string' },
  },
} as const;

export const profilePrompt = (name: string) =>
  `Extract public facts about the doctor named ${name} only (ignore other doctors on the page). ` +
  'locations: every office or clinic where they see patients, with street address, city, state, ZIP and that office phone. ' +
  'affiliations: hospitals, health systems and VA (Veterans Affairs) medical centers they work at or have privileges with. ' +
  'boardCertifications, education (medical school, residency, fellowship), languages spoken, acceptingNewPatients, insurances accepted, website, email, office hours. ' +
  'Leave a field empty when the page does not say it. Do not guess.';

const s = (v: unknown, max = 200) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const list = (v: unknown, max = 20) => (Array.isArray(v) ? v.map((x) => s(x, 160)).filter(Boolean).slice(0, max) : []);
const fmtPhone = (p: string) => {
  const d = p.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : p.trim();
};

/** One page's extracted JSON → a profile (bad or missing fields dropped). Pure. */
export function profileFromJson(json: unknown, source = ''): DoctorProfile {
  const j = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const p = emptyProfile();
  const locs = Array.isArray(j.locations) ? j.locations : [];
  for (const raw of locs.slice(0, 15)) {
    const l = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    let address = s(l.address);
    let city = s(l.city, 60);
    let state = s(l.state, 20).toUpperCase().slice(0, 2);
    let zip = s(l.zip, 10).slice(0, 5);
    // "123 Main St, Pembroke Pines, FL 33028" in one field: split it.
    if (address && (!city || !state)) {
      const sp = splitAddress(address);
      city = city || sp.city;
      state = state || sp.state;
      zip = zip || sp.zip;
    }
    if (!address && !city) continue;
    p.locations.push({ name: s(l.name, 120), address, city, state, zip, phone: fmtPhone(s(l.phone, 30)), source });
  }
  p.affiliations = list(j.affiliations);
  p.boardCertifications = list(j.boardCertifications);
  p.education = list(j.education);
  p.languages = list(j.languages);
  p.insurances = list(j.insurances, 40);
  p.acceptingNewPatients = typeof j.acceptingNewPatients === 'boolean' ? j.acceptingNewPatients : null;
  p.website = /^https?:\/\//i.test(s(j.website)) ? s(j.website) : '';
  const em = s(j.email, 120);
  p.email = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(em) && !/(example|noreply|no-reply)/i.test(em) ? em.toLowerCase() : '';
  p.hours = s(j.hours, 200);
  if (source) p.sources = [source];
  return p;
}

const ABBR: [RegExp, string][] = [
  [/\bstreet\b/g, 'st'],
  [/\bavenue\b/g, 'ave'],
  [/\bboulevard\b/g, 'blvd'],
  [/\broad\b/g, 'rd'],
  [/\bdrive\b/g, 'dr'],
  [/\blane\b/g, 'ln'],
  [/\bparkway\b/g, 'pkwy'],
  [/\bhighway\b/g, 'hwy'],
  [/\bcourt\b/g, 'ct'],
  [/\bplace\b/g, 'pl'],
  [/\bnorth\b/g, 'n'],
  [/\bsouth\b/g, 's'],
  [/\beast\b/g, 'e'],
  [/\bwest\b/g, 'w'],
];
/** "1234 West Pines Boulevard, Suite 200" and "1234 W. Pines Blvd #200" → the same key ("1234 w pines blvd"). */
export function streetKey(address: string): string {
  let a = String(address ?? '').toLowerCase().split(',')[0];
  a = a.replace(/(?:\s+(?:suite|ste|unit|bldg|building|floor|fl|room|rm)\b\.?|\s*#)\s*[\w-]+.*$/i, '');
  a = a.replace(/[.]/g, '').replace(/[^a-z0-9 ]+/g, ' ');
  for (const [re, to] of ABBR) a = a.replace(re, to);
  return a.replace(/\s+/g, ' ').trim();
}
/** Two addresses are the same office: same street line, and the same ZIP or city when both have one. */
export function sameOffice(a: Pick<Office, 'address' | 'city' | 'zip'>, b: Pick<Office, 'address' | 'city' | 'zip'>): boolean {
  const ka = streetKey(a.address);
  const kb = streetKey(b.address);
  if (!ka || !kb || ka !== kb) return false;
  if (a.zip && b.zip) return a.zip.slice(0, 5) === b.zip.slice(0, 5);
  if (a.city && b.city) return a.city.toLowerCase() === b.city.toLowerCase();
  return true;
}
/** A saved one-line address ("12 Main St, Sunrise, FL 33323") → an office. */
export function officeFromLine(line: string, extra: Partial<Office> = {}): Office {
  const sp = splitAddress(line);
  return { name: '', address: line.trim(), city: sp.city, state: sp.state, zip: sp.zip, phone: '', source: '', ...extra };
}
/** One line to show and save: "street, city, ST zip" (no repeat when the address already has the city). */
export function officeLine(o: Office): string {
  const tail = [o.city, `${o.state} ${o.zip}`.trim()].filter(Boolean).join(', ');
  if (!tail || (o.city && o.address.toLowerCase().includes(o.city.toLowerCase()))) return o.address || tail;
  return [o.address, tail].filter(Boolean).join(', ');
}

const affKey = (a: string) =>
  a
    .toLowerCase()
    .replace(/\b(the|of|and|inc|llc)\b|&/g, ' ')
    .replace(/\bu\.?s\.?\b/g, '')
    .replace(/\bveterans? affairs\b/g, 'va')
    .replace(/\bmed(?:ical)? (?:ctr|center|centre)\b/g, 'medical center')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(' ')
    // Word order and filler words don't make a different hospital ("Dept. of Veterans Affairs Bayside
    // Medical Ctr" = "Bayside VA Medical Center").
    .filter((w) => w && !['department', 'dept', 'us', 'at'].includes(w))
    .sort()
    .join(' ');
/** A VA (Veterans Affairs) hospital, clinic or health system. */
export const isVaAffiliation = (a: string) => /\bVA\b|veterans?\s+(affairs|administration|health)|\bVAMC\b|\bVHA\b/i.test(a);

function uniq(items: string[], key: (x: string) => string = (x) => x.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(), max = 20): string[] {
  const seen = new Map<string, string>();
  for (const x of items) {
    const k = key(x);
    if (!k) continue;
    const had = seen.get(k);
    // Keep the longer spelling ("Memorial Hospital West" over "Memorial Hospital W").
    if (!had || x.length > had.length) seen.set(k, x);
  }
  return [...seen.values()].slice(0, max);
}

/**
 * Merge profiles from several pages (and the NPI Registry offices) into one: every office once,
 * every hospital once, the first website / email / hours found. Pure.
 */
export function mergeProfiles(parts: DoctorProfile[]): DoctorProfile {
  const out = emptyProfile();
  for (const p of parts) {
    for (const l of p.locations) {
      const had = out.locations.find((x) => sameOffice(x, l));
      if (!had) out.locations.push({ ...l });
      else {
        // Fill gaps from the second source (a phone, a ZIP, the clinic's name).
        if (!had.phone && l.phone) had.phone = l.phone;
        if (!had.zip && l.zip) had.zip = l.zip;
        if (!had.city && l.city) had.city = l.city;
        if (!had.name && l.name) had.name = l.name;
      }
    }
    out.affiliations.push(...p.affiliations);
    out.boardCertifications.push(...p.boardCertifications);
    out.education.push(...p.education);
    out.languages.push(...p.languages);
    out.insurances.push(...p.insurances);
    if (out.acceptingNewPatients === null) out.acceptingNewPatients = p.acceptingNewPatients;
    out.website ||= p.website;
    out.email ||= p.email;
    out.hours ||= p.hours;
    out.sources.push(...p.sources);
  }
  out.affiliations = uniq(out.affiliations, affKey);
  // VA first: veterans need to know it right away.
  out.affiliations.sort((a, b) => Number(isVaAffiliation(b)) - Number(isVaAffiliation(a)));
  out.boardCertifications = uniq(out.boardCertifications, (x) => x.toLowerCase().replace(/^(board[- ]certified (in )?|american board of )/, '').replace(/[^a-z]+/g, ' ').trim());
  out.education = uniq(out.education);
  out.languages = uniq(out.languages.map((l) => l.charAt(0).toUpperCase() + l.slice(1)));
  out.insurances = uniq(out.insurances, undefined, 40);
  out.sources = [...new Set(out.sources.filter(Boolean))].slice(0, 12);
  out.at = Math.max(0, ...parts.map((p) => p.at));
  return out;
}

const VA_SNIPPET = /\b((?:[A-Z][\w.'-]+\s){0,5}(?:VA|Veterans Affairs)\s(?:Medical Center|Healthcare System|Health Care System|Hospital|Clinic|Outpatient Clinic|Community Based Outpatient Clinic)(?:\s(?:of|in|at)\s(?:[A-Z][\w.'-]+\s?){1,4})?)/;
const HOSPITAL_SNIPPET = /\b(?:affiliated with|privileges at|works at|practices at|on staff at|affiliations?:?)\s+((?:[A-Z][\w.'&-]+\s?){1,7}(?:Hospital|Medical Center|Health System|Healthcare|Health))\b/;

/** Hospital and VA names in plain search snippets that name this doctor (for results without page JSON). Pure. */
export function affiliationsFromText(results: SearchResult[], name: string): string[] {
  const last = cleanDoctorName(name).split(' ').pop()?.toLowerCase() ?? '';
  const out: string[] = [];
  for (const r of results) {
    const text = `${r.title}. ${r.description}`;
    if (last && !text.toLowerCase().includes(last)) continue;
    const va = VA_SNIPPET.exec(text);
    if (va) out.push(va[1].trim());
    else if (/\bva\.gov\b/i.test(r.url)) out.push('VA (Veterans Affairs)');
    const h = HOSPITAL_SNIPPET.exec(text);
    if (h) out.push(h[1].trim());
  }
  return uniq(out, affKey);
}

/** Offices found that are not the one already saved (to let the person pick theirs). */
export const otherOffices = (p: DoctorProfile | null, savedAddress: string): Office[] =>
  (p?.locations ?? []).filter((o) => !savedAddress.trim() || !sameOffice(o, officeFromLine(savedAddress)));

/** Saved profile JSON (care_contacts.profile_json) → profile, or null. */
export function parseProfile(raw: string | null | undefined): DoctorProfile | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw);
    if (!j || typeof j !== 'object') return null;
    return { ...emptyProfile(), ...j, locations: Array.isArray(j.locations) ? j.locations : [] } as DoctorProfile;
  } catch {
    return null;
  }
}
