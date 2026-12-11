/**
 * Official FDA drug labels (openFDA drug/label). Only medicine names are sent, nothing about the person.
 * Used for the interaction checker and the cheaper-medicine finder.
 */
const BASE = 'https://api.fda.gov/drug';

export type Label = {
  query: string;
  generic: string;
  brand: string;
  classes: string[]; // e.g. "hmg-coa reductase inhibitor"
  text: string; // interactions + contraindications + warnings, lowercased
  raw: string; // same text, original case, for quotes
};

const q = (s: string) => encodeURIComponent(`"${s.replace(/"/g, '')}"`);

export async function getLabel(name: string): Promise<Label | null> {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  const url = `${BASE}/label.json?search=openfda.generic_name:${q(n)}+openfda.brand_name:${q(n)}+openfda.substance_name:${q(n)}&limit=1`;
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('The FDA database did not answer. Try again in a minute.');
  const r = (await res.json()).results?.[0];
  if (!r) return null;
  const raw = [r.boxed_warning, r.contraindications, r.drug_interactions, r.warnings_and_cautions, r.warnings].flat().filter(Boolean).join('\n');
  return {
    query: name.trim(),
    generic: (r.openfda?.generic_name?.[0] ?? n).toLowerCase(),
    brand: r.openfda?.brand_name?.[0] ?? '',
    classes: (r.openfda?.pharm_class_epc ?? []).map((c: string) => c.replace(/\s*\[EPC\]/, '').toLowerCase()),
    text: raw.toLowerCase(),
    raw,
  };
}

/** Words to look for when another label mentions this medicine. */
function needles(l: Label) {
  const words = l.generic.split(/[^a-z-]+/).filter((w) => w.length > 4 && !['hydrochloride', 'sodium', 'potassium', 'calcium', 'acetate', 'tablets', 'extended', 'release'].includes(w));
  const cls = l.classes.flatMap((c) => [c, c.replace(/s$/, '') + 's']).filter((c) => c.length > 6);
  return [...new Set([...words, ...cls])];
}

/** The sentence around the first mention, so people can read it themselves. */
function quote(raw: string, word: string) {
  const i = raw.toLowerCase().indexOf(word);
  if (i < 0) return '';
  const start = Math.max(raw.lastIndexOf('.', i) + 1, i - 220);
  const endDot = raw.indexOf('.', i + word.length);
  const end = endDot < 0 ? Math.min(raw.length, i + 260) : Math.min(endDot + 1, i + 320);
  return raw.slice(start, end).replace(/\s+/g, ' ').trim();
}

export type Hit = { a: string; b: string; word: string; quote: string; serious: boolean };

const SERIOUS = /contraindicat|do not (use|take|coadminister)|avoid|fatal|life-threatening|serious|boxed/;

/** Pairs where one medicine's FDA label mentions the other (by name or drug class). */
export function findInteractions(labels: Label[]): Hit[] {
  const hits: Hit[] = [];
  for (const a of labels)
    for (const b of labels) {
      if (a === b) continue;
      const w = needles(b).find((x) => a.text.includes(x));
      if (!w) continue;
      if (hits.some((h) => (h.a === b.query && h.b === a.query) || (h.a === a.query && h.b === b.query))) continue;
      const qt = quote(a.raw, w);
      hits.push({ a: a.query, b: b.query, word: w, quote: qt, serious: SERIOUS.test(qt.toLowerCase()) });
    }
  return hits.sort((x, y) => Number(y.serious) - Number(x.serious));
}

/** Food and drink warnings from the label. */
export function foodWarnings(l: Label) {
  return [
    ['grapefruit', 'Grapefruit'],
    ['alcohol', 'Alcohol'],
    ['potassium', 'Potassium (salt substitutes, bananas in large amounts)'],
    ['vitamin k', 'Vitamin K (leafy greens): keep it steady'],
    ['st. john', 'St. John’s wort (herbal supplement)'],
  ]
    .filter(([k]) => l.text.includes(k))
    .map(([k, v]) => ({ what: v, quote: quote(l.raw, k) }));
}

/** Is a generic version (FDA "ANDA") on the US market? */
export async function hasGeneric(name: string): Promise<{ generic: string; available: boolean } | null> {
  const n = name.trim().toLowerCase();
  const res = await fetch(`${BASE}/ndc.json?search=(brand_name:${q(n)}+generic_name:${q(n)})&limit=1`);
  if (!res.ok) return null;
  const r = (await res.json()).results?.[0];
  if (!r) return null;
  const generic = (r.generic_name ?? n).toLowerCase();
  const g = await fetch(`${BASE}/ndc.json?search=generic_name:${q(generic)}+AND+marketing_category:"ANDA"&limit=1`);
  return { generic, available: g.ok && !!(await g.json()).results?.length };
}
