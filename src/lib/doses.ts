import AsyncStorage from '@/lib/store';

import { dbAvailable } from '@/lib/db';
import { priceListNames } from '@/lib/med-name';
import { loadFacts } from '@/lib/memory';
import { activeId, peopleReady } from '@/lib/people';
import * as repo from '@/lib/repo';
import { loadForm } from '@/lib/profile';
import { pillsTakenToday, setPillsTaken } from '@/lib/widget-sync';

/** A per-day log of the doses someone confirmed, so "Did I take it?" has an answer. */
export type Dose = { t: number; med: string; how: 'photo' | 'tap' };

const day = (t = Date.now()) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const key = (d = day()) => `hsl-doses-${activeId()}-${d}`;

export async function dosesOn(d = day()): Promise<Dose[]> {
  const s = await AsyncStorage.getItem(key(d)).catch(() => null);
  return s ? JSON.parse(s) : [];
}

export async function logDose(med: string, how: Dose['how'] = 'photo') {
  const list = await dosesOn();
  list.push({ t: Date.now(), med, how });
  await AsyncStorage.setItem(key(), JSON.stringify(list));
  if (activeId() === 'me') await setPillsTaken((await pillsTakenToday()) + 1);
  return list;
}

/**
 * The medicines the active person takes now, one clean name per drug ("Rosuvastatin 40 mg", "Ozempic 0.25 mg",
 * "Vitamin D"): for the price box, "Did I take it?", interactions and voice. From the medicine records (the
 * graph), so stopped ones, questions saved by mistake, label directions and the person's own name are left out.
 */
export async function myMeds(): Promise<string[]> {
  const id = activeId();
  if (dbAvailable) {
    try {
      await peopleReady;
      const [rows, p] = await Promise.all([repo.medications.list(id), repo.people.get(id)]);
      return priceListNames(rows, p?.name ? [p.name] : []);
    } catch {
      return [];
    }
  }
  // Web: the health form plus the health memory (no database).
  const [f, facts] = await Promise.all([loadForm(), loadFacts()]);
  const fromForm = (f?.meds ?? '')
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
  const fromMemory = facts.filter((x) => x.kind === 'med').map((x) => x.text.trim());
  return priceListNames([...fromForm, ...fromMemory].map((raw_text) => ({ raw_text })));
}
