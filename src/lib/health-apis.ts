/**
 * Free public health services the AI can check on its own. No keys, and only the words being looked up
 * are sent (a medicine name, a topic, a specialty and city), never who is asking.
 * - openFDA drug recalls (api.fda.gov)
 * - RxNorm medicine names (rxnav.nlm.nih.gov, National Library of Medicine)
 * - MedlinePlus health topics in English and Spanish (wsearch.nlm.nih.gov)
 * - NPI Registry of licensed clinicians (npiregistry.cms.hhs.gov)
 */

const enc = encodeURIComponent;
const clean = (s: string) => s.replace(/["\\]/g, '').trim();

async function getJson(url: string): Promise<any | null> {
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('The service did not answer. Try again in a minute.');
  return res.json();
}

export type Recall = { date: string; reason: string; product: string; firm: string; classification: string; status: string };

/** FDA drug recalls that mention this medicine, newest first. */
export async function drugRecalls(name: string, limit = 5): Promise<Recall[]> {
  const n = clean(name);
  if (!n) return [];
  const q = `openfda.generic_name:"${n}"+openfda.brand_name:"${n}"+product_description:"${n}"`;
  const j = await getJson(`https://api.fda.gov/drug/enforcement.json?search=${enc(q).replace(/%2B/g, '+')}&sort=recall_initiation_date:desc&limit=${limit}`);
  return (j?.results ?? []).map((r: any) => ({
    date: String(r.recall_initiation_date ?? '').replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'),
    reason: r.reason_for_recall ?? '',
    product: String(r.product_description ?? '').slice(0, 220),
    firm: r.recalling_firm ?? '',
    classification: r.classification ?? '', // Class I is the most serious
    status: r.status ?? '',
  }));
}

export type RxName = { rxcui: string; name: string; ingredients: string[]; brands: string[] };

/** Turn what someone typed or said ("glucophage 500") into the official medicine name. */
export async function rxNormalize(text: string): Promise<RxName | null> {
  const t = clean(text);
  if (!t) return null;
  const a = await getJson(`https://rxnav.nlm.nih.gov/REST/approximateTerm.json?term=${enc(t)}&maxEntries=1`);
  const c = a?.approximateGroup?.candidate?.[0];
  if (!c?.rxcui) return null;
  const rel = await getJson(`https://rxnav.nlm.nih.gov/REST/rxcui/${c.rxcui}/related.json?tty=IN+BN+SCD`).catch(() => null);
  const groups: any[] = rel?.relatedGroup?.conceptGroup ?? [];
  const names = (tty: string) => groups.filter((g) => g.tty === tty).flatMap((g) => (g.conceptProperties ?? []).map((p: any) => String(p.name)));
  const props = await getJson(`https://rxnav.nlm.nih.gov/REST/rxcui/${c.rxcui}/properties.json`).catch(() => null);
  return { rxcui: String(c.rxcui), name: props?.properties?.name ?? c.name ?? t, ingredients: names('IN').slice(0, 4), brands: names('BN').slice(0, 6) };
}

export type Topic = { title: string; summary: string; url: string };

const stripTags = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** Plain-language MedlinePlus pages about a condition, test or treatment. */
export async function medlinePlus(term: string, spanish = false, max = 2): Promise<Topic[]> {
  const t = clean(term);
  if (!t) return [];
  const res = await fetch(`https://wsearch.nlm.nih.gov/ws/query?db=${spanish ? 'healthTopicsSpanish' : 'healthTopics'}&term=${enc(t)}&retmax=${max}`);
  if (!res.ok) throw new Error('MedlinePlus did not answer. Try again in a minute.');
  const xml = await res.text();
  const out: Topic[] = [];
  for (const m of xml.matchAll(/<document[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/document>/g)) {
    const field = (n: string) => stripTags(m[2].match(new RegExp(`<content name="${n}">([\\s\\S]*?)</content>`))?.[1] ?? '');
    out.push({ url: m[1], title: field('title'), summary: field('FullSummary').slice(0, 900) });
  }
  return out;
}

export type Clinician = { name: string; credential?: string; specialty?: string; address: string; phone?: string; npi: string };

/** Licensed clinicians from the national NPI Registry, by specialty or name, near a city/state or ZIP. */
/** The registry's own words for a specialty ("cardiology" finds only pharmacists there). */
const REGISTRY_WORDS: [RegExp, string][] = [
  [/cardiolog|heart/i, 'Cardiovascular Disease'],
  [/oncolog|cancer/i, 'Medical Oncology'],
  [/pulmonolog|lung/i, 'Pulmonary Disease'],
  [/orthop/i, 'Orthopaedic Surgery'],
  [/obgyn|ob-gyn|ob\/gyn|gyn[ae]+colog/i, 'Obstetrics & Gynecology'],
  [/primary care|family doctor/i, 'Family Medicine'],
];

export async function findClinicians(o: { specialty?: string; first?: string; last?: string; city?: string; state?: string; zip?: string }): Promise<Clinician[]> {
  // Psychiatry and neurology share one heading in the registry: ask for more and keep the right ones.
  const only = /psychiatr/i.test(o.specialty ?? '') ? /, .*psychiatry/i : /neurolog/i.test(o.specialty ?? '') ? /neurology$|neurology.*neurology/i : null;
  const p = new URLSearchParams({ version: '2.1', limit: only ? '80' : '8', enumeration_type: 'NPI-1' });
  if (o.specialty) p.set('taxonomy_description', clean(REGISTRY_WORDS.find(([re]) => re.test(o.specialty!))?.[1] ?? o.specialty));
  if (o.first) p.set('first_name', clean(o.first));
  if (o.last) p.set('last_name', clean(o.last));
  if (o.zip) p.set('postal_code', o.zip.replace(/\D/g, '').slice(0, 5));
  else {
    if (o.city) p.set('city', clean(o.city));
    if (o.state) p.set('state', clean(o.state).slice(0, 2).toUpperCase());
  }
  const j = await getJson(`https://npiregistry.cms.hhs.gov/api/?${p.toString()}`);
  return (j?.results ?? []).map((r: any) => {
    const b = r.basic ?? {};
    const loc = (r.addresses ?? []).find((a: any) => a.address_purpose === 'LOCATION') ?? r.addresses?.[0] ?? {};
    const tax = (r.taxonomies ?? []).find((t: any) => t.primary) ?? r.taxonomies?.[0];
    const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (x) => x.toUpperCase());
    return {
      name: title(`${b.first_name ?? ''} ${b.last_name ?? b.organization_name ?? ''}`.trim()),
      credential: b.credential,
      specialty: tax?.desc,
      address: title([loc.address_1, loc.city, loc.state].filter(Boolean).join(', ')) + (loc.postal_code ? ' ' + String(loc.postal_code).slice(0, 5) : ''),
      phone: loc.telephone_number,
      npi: String(r.number),
    };
  }).filter((x: Clinician) => !only || only.test(x.specialty ?? '')).slice(0, 8);
}
