/**
 * Family health history in Your basics (owner): which relative had which illness, and at what age if they know.
 * Each entry is a conditions row with category family_history, relative and onset_age, the same rows imports and
 * the get-to-know-you interview's family boxes (f_* codes) make. So family-screening.ts (screen earlier because of
 * a relative), lab suggestions, the graph and chat answers all use it at once.
 *
 * Pure plan and display helpers (scripts/life-basics-selftest.ts); storage goes through lib/you.ts.
 */
import FORM from '@/data/form.json';

export type Lang = 'en' | 'es' | 'ht';
export type RelKey = 'mother' | 'father' | 'sister' | 'brother' | 'grandmother' | 'grandfather' | 'aunt' | 'uncle' | 'daughter' | 'son';
export const RELATIVES: RelKey[] = ['mother', 'father', 'sister', 'brother', 'grandmother', 'grandfather', 'aunt', 'uncle', 'daughter', 'son'];
const REL_EN: Record<RelKey, string> = {
  mother: 'Mother',
  father: 'Father',
  sister: 'Sister',
  brother: 'Brother',
  grandmother: 'Grandmother',
  grandfather: 'Grandfather',
  aunt: 'Aunt',
  uncle: 'Uncle',
  daughter: 'Daughter',
  son: 'Son',
};

/** The illnesses to tap: the interview's family boxes (same codes), plus a few more that change screening. */
type Check = { id: string; label: string; tr?: { es?: string; ht?: string } };
const FORM_FAMILY: Check[] = ((FORM as { groups: { id: string; checks: Check[] }[] }).groups.find((g) => g.id === 'g-family')?.checks ?? []).map((c) =>
  c.id === 'f_colon' ? { ...c, tr: { es: 'Cáncer de colon', ht: 'Kansè kolon' } } : c,
);
const MORE: Check[] = [
  { id: 'f_kidney', label: 'Kidney disease', tr: { es: 'Enfermedad de los riñones', ht: 'Maladi ren' } },
  { id: 'f_ovarian', label: 'Ovarian cancer', tr: { es: 'Cáncer de ovario', ht: 'Kansè ovè' } },
  { id: 'f_dementia', label: 'Dementia or Alzheimer’s', tr: { es: 'Demencia o Alzheimer', ht: 'Demans oswa Alzheimer' } },
  { id: 'f_mental', label: 'Depression or other mental illness', tr: { es: 'Depresión u otra enfermedad mental', ht: 'Depresyon oswa lòt maladi mantal' } },
  { id: 'f_asthma', label: 'Asthma', tr: { es: 'Asma', ht: 'Opresyon' } },
];
export const ILLNESSES: Check[] = [...FORM_FAMILY, ...MORE.filter((m) => !FORM_FAMILY.some((f) => f.id === m.id))];

export const illnessLabel = (id: string, lang: Lang) => {
  const c = ILLNESSES.find((x) => x.id === id);
  if (!c) return id;
  return (lang !== 'en' ? c.tr?.[lang] : undefined) ?? c.label;
};

/** What the person picked, as the row to save. */
export type FamilyInput = { relative: RelKey; illness: { id?: string; text?: string }; age?: number };
export type FamilyRowPlan = { label: string; code: string | null; relative: RelKey; onset_age: number | null };

export function familyRow(i: FamilyInput): FamilyRowPlan | null {
  const known = i.illness.id ? ILLNESSES.find((c) => c.id === i.illness.id) : undefined;
  const what = known?.label ?? String(i.illness.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!what) return null;
  const age = typeof i.age === 'number' && i.age > 0 && i.age < 120 ? Math.round(i.age) : null;
  // The relative is in the label too: dedupe works by label, and Mom's and Dad's heart disease are two rows.
  return { label: `${REL_EN[i.relative]}: ${what}`, code: known?.id ?? null, relative: i.relative, onset_age: age };
}

/**
 * Several relatives and several illnesses picked at once ("diabetes: mother, father, sister"): one row per pair.
 * A pair already saved (same label) is left out, and an age is kept only for one relative with one illness.
 */
export function familyPlans(
  who: RelKey[],
  what: { id?: string; text?: string }[],
  opts: { age?: number; saved?: Iterable<string> } = {},
): FamilyRowPlan[] {
  const seen = new Set([...(opts.saved ?? [])].map((l) => l.toLowerCase()));
  const age = who.length === 1 && what.length === 1 ? opts.age : undefined;
  const out: FamilyRowPlan[] = [];
  for (const relative of who)
    for (const illness of what) {
      const plan = familyRow({ relative, illness, age });
      if (!plan || seen.has(plan.label.toLowerCase())) continue;
      seen.add(plan.label.toLowerCase());
      out.push(plan);
    }
  return out;
}

/** A saved row, said plainly: what, who (or "a relative" for an interview box), and the age. */
export type FamilyShown = { id: string; what: string; relative: string | null; age: number | null; needsWho: boolean };
export function shownRow(r: { id: string; label: string; code?: string | null; relative?: string | null; onset_age?: number | null }, lang: Lang): FamilyShown {
  const what = r.code && ILLNESSES.some((c) => c.id === r.code) ? illnessLabel(r.code, lang) : r.label.replace(/^[A-Z][a-z]+:\s*/, '').replace(/\s*\(([^)]*)\)\s*$/, '');
  return { id: r.id, what, relative: r.relative ?? null, age: r.onset_age ?? null, needsWho: !r.relative };
}
