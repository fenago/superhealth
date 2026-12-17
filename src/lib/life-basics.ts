/**
 * "Your life" in Your basics (owner): a partner's name and age, kids, pets, who they live with, work, and who they
 * look after. All optional. It lets answers speak to their real life ("ask Maria to drive you", "who walks Max while
 * you rest?") and shapes advice (caring for a parent, living alone, night shifts).
 *
 * All personal data goes into the graph (AGENTS.md): each item is one loose fact tagged life:* (category other, or
 * caregiving for who they look after). Saving replaces the old life:* facts. Ages are saved with the year they were
 * given, so "52 in 2026" reads 53 in 2027.
 *
 * The plan, the read-back and the profile line are pure (scripts/life-basics-selftest.ts); storage loads lazily.
 */
export type Home = 'alone' | 'partner' | 'family' | 'others';
export type Named = { name?: string; age?: number };
export type Pet = { kind: string; name?: string };
export type Life = {
  partner?: Named;
  kids: Named[];
  pets: Pet[];
  home?: Home;
  work?: string;
  /** Who they look after: "my mother", "my husband". */
  caresFor?: string;
};
export const EMPTY_LIFE: Life = { kids: [], pets: [] };

export type LifeTag = 'life:partner' | 'life:kid' | 'life:pet' | 'life:home' | 'life:work' | 'life:cares';
export type LifeFact = { tag: LifeTag; text: string; category: 'other' | 'caregiving' };

const HOME_TEXT: Record<Home, string> = { alone: 'lives alone', partner: 'lives with their partner', family: 'lives with family', others: 'lives with others' };
const clean = (s: string | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
const ageOk = (n: number | undefined) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 120;

/** "Maria, age 52 in 2026" (name, age or both). */
function named(n: Named, year: number): string {
  const name = clean(n.name);
  const age = ageOk(n.age) ? `age ${Math.round(n.age!)} in ${year}` : '';
  return [name, age].filter(Boolean).join(', ');
}

/** The facts to save for this Life: one per item, plain English (the graph's language). */
export function lifeFacts(l: Life, year: number): LifeFact[] {
  const out: LifeFact[] = [];
  const p = l.partner ? named(l.partner, year) : '';
  if (p) out.push({ tag: 'life:partner', text: `Partner: ${p}`, category: 'other' });
  for (const k of l.kids) {
    const s = named(k, year);
    if (s) out.push({ tag: 'life:kid', text: `Child: ${s}`, category: 'other' });
  }
  for (const pet of l.pets) {
    const kind = clean(pet.kind).toLowerCase();
    if (!kind) continue;
    const name = clean(pet.name);
    out.push({ tag: 'life:pet', text: `Pet: ${kind}${name ? ` named ${name}` : ''}`, category: 'other' });
  }
  if (l.home) out.push({ tag: 'life:home', text: `Home: ${HOME_TEXT[l.home]}`, category: 'other' });
  if (clean(l.work)) out.push({ tag: 'life:work', text: `Work: ${clean(l.work)}`, category: 'other' });
  if (clean(l.caresFor)) out.push({ tag: 'life:cares', text: `Looks after: ${clean(l.caresFor)}`, category: 'caregiving' });
  return out;
}

const tagsOf = (raw: string | null | undefined): string[] => {
  try {
    const t = JSON.parse(raw ?? '[]');
    return Array.isArray(t) ? t : [];
  } catch {
    return [];
  }
};

/** "Maria, age 52 in 2026" → { name, age now }. */
function readNamed(s: string, year: number): Named {
  const m = /^(.*?)(?:,?\s*age (\d{1,3}) in (\d{4}))?$/.exec(s.trim());
  const name = clean(m?.[1]?.replace(/,$/, '')) || undefined;
  const age = m?.[2] ? Number(m[2]) + Math.max(0, year - Number(m[3])) : undefined;
  return { ...(name ? { name } : {}), ...(age !== undefined ? { age } : {}) };
}

/** Life read back from their loose facts (life:* tags). */
export function lifeFromFacts(facts: { text: string; tags?: string | null }[], year: number): Life {
  const l: Life = { kids: [], pets: [] };
  for (const f of facts) {
    const tags = tagsOf(f.tags);
    const body = f.text.replace(/^[^:]+:\s*/, '');
    if (tags.includes('life:partner')) l.partner = readNamed(body, year);
    else if (tags.includes('life:kid')) l.kids.push(readNamed(body, year));
    else if (tags.includes('life:pet')) {
      const m = /^(.*?)(?: named (.+))?$/.exec(body);
      l.pets.push({ kind: m?.[1] ?? body, ...(m?.[2] ? { name: m[2] } : {}) });
    } else if (tags.includes('life:home')) l.home = (Object.keys(HOME_TEXT) as Home[]).find((h) => HOME_TEXT[h] === body);
    else if (tags.includes('life:work')) l.work = body;
    else if (tags.includes('life:cares')) l.caresFor = body;
  }
  return l;
}

export const hasLife = (l: Life) => !!(l.partner?.name || l.partner?.age !== undefined || l.kids.length || l.pets.length || l.home || l.work || l.caresFor);

const said = (n: Named) => [n.name, n.age !== undefined ? `${n.age}` : ''].filter(Boolean).join(', ');

/** One line for the AI profile, or '' when nothing is saved. */
export function lifeLine(l: Life | null | undefined): string {
  if (!l || !hasLife(l)) return '';
  const bits = [
    l.partner && said(l.partner) ? `partner ${said(l.partner)}` : '',
    l.kids.length ? `kids: ${l.kids.map((k) => said(k) || 'a child').join('; ')}` : '',
    l.pets.length ? `pets: ${l.pets.map((p) => `${p.kind}${p.name ? ` ${p.name}` : ''}`).join(', ')}` : '',
    l.home ? HOME_TEXT[l.home] : '',
    l.work ? `work: ${l.work}` : '',
    l.caresFor ? `looks after ${l.caresFor}` : '',
  ].filter(Boolean);
  return `Their life (they shared it to make answers fit; use names naturally when it helps, never as a diagnosis): ${bits.join('; ')}`;
}

/* ---------------- storage: their records only ---------------- */

const LIFE_TAGS: LifeTag[] = ['life:partner', 'life:kid', 'life:pet', 'life:home', 'life:work', 'life:cares'];

export async function loadLife(pid: string): Promise<Life> {
  const { dbAvailable } = await import('@/lib/db');
  if (!dbAvailable) return { ...EMPTY_LIFE, kids: [], pets: [] };
  const repo = await import('@/lib/repo');
  const facts = (await repo.looseFacts.list(pid)).filter((f) => tagsOf(f.tags).some((t) => (LIFE_TAGS as string[]).includes(t)));
  return lifeFromFacts(facts, new Date().getFullYear());
}

/** Replace their life:* facts with these. */
export async function saveLife(pid: string, l: Life): Promise<number> {
  const { dbAvailable } = await import('@/lib/db');
  if (!dbAvailable) return 0;
  const repo = await import('@/lib/repo');
  for (const r of await repo.looseFacts.list(pid)) if (tagsOf(r.tags).some((t) => (LIFE_TAGS as string[]).includes(t))) await repo.looseFacts.remove(r.id);
  const facts = lifeFacts(l, new Date().getFullYear());
  for (const f of facts)
    await repo.looseFacts.add(pid, { text: f.text, category: f.category, tags: JSON.stringify([f.tag]), happened_on: null, source_label: null, source: 'typed', status: 'confirmed' } as never);
  try {
    const { refreshYou } = await import('@/lib/you');
    refreshYou();
  } catch {}
  return facts.length;
}
