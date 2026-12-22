import { dbAvailable } from '@/lib/db';
import { dueChecks, type DueCheck } from '@/lib/due-checks';
import { listChecks } from '@/lib/list-checks';
import AsyncStorage from '@/lib/store';
import { QUIET_DAYS } from '@/lib/quiet';
import { todayLocal } from '@/lib/use-care';

/** "Not now" hides the card for two weeks, like every other ask (lib/quiet.ts; screen state, not health data). */
const LATER = 'hsl-checks-later';
const laterKey = (person: string) => `${LATER}-${person}`;
export const checksLater = (person: string) => AsyncStorage.setItem(laterKey(person), String(Date.now() + QUIET_DAYS * 86_400_000));

/** The checks due for this person, read from their own record on this phone. */
export async function loadDueChecks(person: string): Promise<DueCheck[]> {
  if (!dbAvailable || Number((await AsyncStorage.getItem(laterKey(person))) ?? 0) > Date.now()) return [];
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const repo = require('@/lib/repo') as typeof import('@/lib/repo');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { labFacts } = require('@/lib/lab-facts') as typeof import('@/lib/lab-facts');
  const [vitals, lists, conditions, meds, facts] = await Promise.all([
    repo.vitals.list(person),
    listChecks(person),
    repo.conditions.list(person),
    repo.medications.list(person),
    labFacts(person, true).catch(() => null),
  ]);
  const rows = [...vitals, ...lists].map((v) => ({ name: v.name, on: v.measured_on ?? (v.measured_at ? new Date(Number(v.measured_at)).toLocaleDateString('en-CA') : null) }));
  return dueChecks({
    rows,
    today: todayLocal(),
    age: facts?.person.age ?? null,
    highBp: conditions.some((c) => /high blood pressure|hypertens|presi[oó]n alta|hipertensi|tansyon wo/i.test(c.label)),
    empty: !rows.length && !conditions.length && !meds.length,
  });
}
