import AsyncStorage from '@react-native-async-storage/async-storage';

import { loadFacts } from '@/lib/memory';
import { activeId } from '@/lib/people';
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

/** Every medicine we know about for the active person: the health form plus the health memory. */
export async function myMeds(): Promise<string[]> {
  const [f, facts] = await Promise.all([loadForm(), loadFacts()]);
  const fromForm = (f?.meds ?? '')
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
  const fromMemory = facts.filter((x) => x.kind === 'med').map((x) => x.text.trim());
  const seen = new Set<string>();
  return [...fromForm, ...fromMemory].filter((m) => {
    const k = m.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
