/** The focused map's recent things, per person, newest first (on this phone only). */
import AsyncStorage from '@/lib/store';
import { pushRecent } from './focus';

const key = (person: string) => `graph-tools-recent-${person}`;

export async function recentThings(person: string): Promise<string[]> {
  try {
    const v = JSON.parse((await AsyncStorage.getItem(key(person))) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export async function addRecent(person: string, id: string): Promise<string[]> {
  const next = pushRecent(await recentThings(person), id);
  await AsyncStorage.setItem(key(person), JSON.stringify(next)).catch(() => {});
  return next;
}
