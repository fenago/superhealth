import { reasonText, type Lang } from '@/data/care-rules';
import { dueRules, type DueRule, type StepFactsLike } from '@/lib/care-rules';
import { labcorpTest, testUrl } from '@/lib/labcorp-ondemand';

/**
 * Which lab tests to put in front of this person: the three big ones (a full checkup, genes, heart), always one tap
 * away, and the single tests they are due for with the reason and the lowest price. Fixed rules on their own record
 * (care-rules.ts), nothing leaves the phone, and never a diagnosis. No React Native here, so the self-test can run it.
 */
export type BigId = 'full' | 'genes' | 'heart';
export const BIG_THREE: { id: BigId; slug: string; sf: string; emoji: string }[] = [
  { id: 'full', slug: 'advanced-health-panel', sf: 'testtube.2', emoji: '🧪' },
  { id: 'genes', slug: 'marker-by-labcorp-genetic-health-panel', sf: 'person.2', emoji: '🧬' },
  { id: 'heart', slug: 'comprehensive-heart-health-test', sf: 'heart.fill', emoji: '❤️' },
];

/** `good`: their record points to it. `because`: why, in their words. `ask`: relatives with cancer, counseling first. */
export type BigPick = { id: BigId; price: number; url: string; results?: string; fastHours?: string; good: boolean; because: string[]; ask: boolean };
/** One test they are due for. `part` names it: a lab-tests.ts id, or a Labcorp test page. */
export type DuePick = { part: string; name: string; seller: string; price: number; url: string; why: string; because: string; overdue: boolean; lastDone?: string };
export type LabPicks = { big: BigPick[]; due: DuePick[]; knows: boolean };

const isDue = (d: DueRule) => d.state === 'due' || d.state === 'overdue';
/** What the big checkup covers, so it can say how much of their list it takes care of. */
const IN_FULL = new Set(['a1c', 'lipid', 'cmp', 'cbc', 'tsh', 'b12', 'vitd', 'urine']);
const HEART_RULES = new Set(['lipids-statin-risk', 'lpa-once', 'dm-lipids', 'prevent-inputs']);
const FULL_AT = 3;

export function pickLabs(f: StepFactsLike, today: string, lang: Lang): LabPicks {
  const rules = dueRules(f, today).filter((d) => isDue(d) && !d.sensitive && d.rule.kind !== 'genetic' && d.via?.how === 'lab' && d.cash.length);
  const because = (d: DueRule) => d.reasons.map((r) => reasonText(r, lang)).filter((x, i, a) => a.indexOf(x) === i).slice(0, 2).join(' ');

  const due: DuePick[] = [];
  for (const d of [...rules].sort((a, b) => a.rule.priority - b.rule.priority))
    for (const o of d.cash)
      if (!due.some((x) => x.part === o.for)) due.push({ part: o.for, name: o.name, seller: o.sellerName, price: o.price, url: o.url, why: d.rule.why[lang], because: because(d), overdue: d.state === 'overdue', lastDone: d.lastDone });

  const family = f.family ?? [];
  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];
  const heartFamily = family.filter((x) => x === 'heart-early' || x === 'fh');
  const cancerFamily = family.filter((x) => x === 'breast' || x === 'ovarian' || x === 'colon' || x === 'brca' || x === 'prostate');
  const said = (xs: typeof family) => xs.map((id) => reasonText({ kind: 'family', id }, lang));
  const covered = due.filter((x) => IN_FULL.has(x.part));
  const ldl = Number(f.labs?.ldl?.value);

  const big = BIG_THREE.flatMap(({ id, slug }): BigPick[] => {
    const x = labcorpTest(slug);
    if (!x) return [];
    const base = { id, price: x.price, url: testUrl(slug), results: x.results, fastHours: x.fasting ? x.fastHours : undefined, ask: false };
    if (id === 'full') return [{ ...base, good: covered.length >= FULL_AT, because: covered.length >= FULL_AT ? uniq(covered.map((c) => c.because)).slice(0, 2) : [] }];
    // Genes: no guideline tells healthy people to get a general panel, so it is never "recommended".
    if (id === 'genes') return [{ ...base, good: false, ask: cancerFamily.length > 0, because: said(cancerFamily).slice(0, 2) }];
    const strong = heartFamily.length > 0 || ldl >= 160;
    const due = rules.filter((d) => HEART_RULES.has(d.rule.id));
    return [{ ...base, good: strong, because: strong ? uniq([...said(heartFamily), ldl >= 160 ? reasonText({ kind: 'score', fact: 'LDL' as never, value: ldl }, lang) : '', ...due.map(because)]).slice(0, 2) : [] }];
  });
  return { big, due: due.slice(0, 4), knows: f.person.age !== undefined };
}

