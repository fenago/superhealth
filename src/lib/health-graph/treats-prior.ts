/**
 * The link head's `prior` fact for "for": 1 when a medicine named like this usually treats or eases a condition
 * named like that (src/data/treats-pairs.json: Hetionet PharmacotherapyDB, CC0, with Disease Ontology synonyms,
 * CC BY 3.0). The same rule as training/health-gnn/train/data.py `treats_prior`. Knowledge only: the model still needs
 * the person's own records, and a "for" is never suggested from a medicine alone (learn.ts §7b rule 2).
 */
import pairsFile from '@/data/treats-pairs.json';

const fold = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[^\x00-\x7f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const words = (s: string) => new Set(fold(s).split(' ').filter(Boolean));
const every = (a: Set<string>, b: Set<string>) => [...a].every((w) => b.has(w));

let table: { key: Set<string>; diseases: Set<string>[] }[] | null = null;
const cache = new Map<string, number>();

export function treatsPrior(med: string, cond: string): number {
  const k = `${med}\u0000${cond}`;
  const hit = cache.get(k);
  if (hit !== undefined) return hit;
  table ??= Object.entries((pairsFile as { pairs: Record<string, string[]> }).pairs).map(([key, ds]) => ({ key: words(key), diseases: ds.map(words) }));
  const mw = words(med);
  const cw = words(cond);
  let v = 0;
  if (mw.size && cw.size) for (const t of table) if (every(t.key, mw) && t.diseases.some((d) => every(d, cw))) { v = 1; break; }
  if (cache.size > 5000) cache.clear();
  cache.set(k, v);
  return v;
}

/** LearnerOpts.prior for the health app: only the "for" link has knowledge behind it. */
export const healthPrior = (a: string, b: string, rel: string) => (rel === 'for' ? treatsPrior(a, b) : 0);
