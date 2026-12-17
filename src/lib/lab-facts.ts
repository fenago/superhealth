import { matchTest } from '@/data/lab-catalog';
import type { StepFactsLike } from '@/lib/care-rules';
import { translate, translateOr, type MessageKey } from '@/i18n';
import { dbAvailable } from '@/lib/db';
import { familyFlags } from '@/lib/family-screening';
import type { Lang } from '@/lib/i18n';
import type { DuePick } from '@/lib/lab-picks';
import { loadForm } from '@/lib/profile';
import { conditions, labResults, medications, vitals } from '@/lib/repo';

// Labcorp pages that are the only seller of a part have their own plain name.
const PART: Record<string, MessageKey> = {
  'lipoprotein-a-test': 'labpick.k_lpa',
  'albumin-creatinine-ratio-acr-test': 'labpick.k_uacr',
  'hepatitis-c-test': 'labpick.k_hcv',
  'prothrombin-time-inr-pt-inr-test': 'labpick.k_inr',
};
/** A due test's plain name in the person's language. */
export const labPartName = (d: Pick<DuePick, 'part' | 'name'>, lang: Lang) => (PART[d.part] ? translate(PART[d.part], lang) : translateOr(`labs.t_${d.part}`, lang, d.name));

/** The person's own record, in the shape the care rules read. `hide` leaves out what is marked sensitive. */
export async function labFacts(personId: string, hide = false): Promise<StepFactsLike> {
  const form = await loadForm(personId);
  const age = parseInt(form?.age ?? '', 10);
  const f: StepFactsLike = { person: { age: age > 0 ? age : undefined, sex: form?.sex === 'F' ? 'female' : form?.sex === 'M' ? 'male' : undefined } };
  if (!dbAvailable) return f;
  const [conds, meds, labs, bps] = await Promise.all([conditions.list(personId), medications.list(personId), labResults.latest(personId), vitals.list(personId, { limit: 200 })]);
  const seen = conds.filter((x) => !(hide && x.sensitive === 1));
  const mine = seen.filter((x) => x.category === 'condition');
  f.conditions = mine.map((x) => x.label);
  f.pregnant = mine.some((x) => /pregnan|embaraz|ansent/i.test(x.label)) || undefined;
  f.family = familyFlags(seen.filter((x) => x.category === 'family_history').map((x) => ({ label: x.label, code: x.code, relative: x.relative, onsetAge: x.onset_age })));
  f.meds = meds.map((m) => ({ name: m.display || m.raw_text, startedOn: m.started_on ?? undefined }));
  f.labs = {};
  for (const r of labs) if (r.observed_on) f.labs[r.test_key.startsWith('x:') ? (matchTest(r.name || r.test_key.slice(2))?.id ?? r.test_key) : r.test_key] = { last: r.observed_on, value: r.value ?? r.value_text ?? undefined };
  const bp = bps.find((v) => v.name === 'Blood pressure' && v.value_num && v.measured_on);
  if (bp) f.vitals = { sbp: { v: bp.value_num!, on: bp.measured_on! } };
  return f;
}
