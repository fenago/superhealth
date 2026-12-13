import { dbAvailable } from '@/lib/db';
import { people as repo } from '@/lib/repo';
import AsyncStorage from '@/lib/store';
import { useSyncExternalStore } from 'react';

/**
 * Family profiles. Each person has their own My list (conditions, medicines, labs), personal picks
 * and doctor report. Everything stays on this phone.
 *
 * On a phone the list lives in the `people` table (repo/index.ts); this module is the in-memory
 * view screens subscribe to. Which person is active is a setting (kv). Web keeps the v1 kv list.
 */
export type Relation = 'me' | 'child' | 'partner' | 'parent' | 'other';
export type Person = { id: string; name: string; relation: Relation };

export const RELATIONS: { id: Exclude<Relation, 'me'>; label: string; emoji: string }[] = [
  { id: 'child', label: 'Child', emoji: '🧒' },
  { id: 'partner', label: 'Spouse or partner', emoji: '💞' },
  { id: 'parent', label: 'Parent', emoji: '🧓' },
  { id: 'other', label: 'Someone else', emoji: '🙂' },
];
export const relationEmoji = (r: Relation) => (r === 'me' ? '🙋' : (RELATIONS.find((x) => x.id === r)?.emoji ?? '🙂'));

const ME: Person = { id: 'me', name: 'Me', relation: 'me' };
const LIST_KEY = 'hsl-people';
const ACTIVE_KEY = 'hsl-person-active';

type State = { people: Person[]; active: string };
let state: State = { people: [ME], active: 'me' };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

/** Resolves once saved people have been read; profile reads wait on this. */
async function loadExtra(): Promise<Person[]> {
  if (dbAvailable) {
    await AsyncStorage.getItem(ACTIVE_KEY); // runs the one-time AsyncStorage import first
    return (await repo.list()).filter((p) => p.id !== 'me').map((p) => ({ id: p.id, name: p.name, relation: p.relation }));
  }
  const list = await AsyncStorage.getItem(LIST_KEY);
  return list ? (JSON.parse(list) as Person[]).filter((p) => p.id !== 'me') : [];
}

export const peopleReady: Promise<void> = Promise.all([loadExtra(), AsyncStorage.getItem(ACTIVE_KEY)])
  .then(([extra, active]) => {
    const people = [ME, ...extra];
    state = { people, active: people.some((p) => p.id === active) ? active! : 'me' };
    emit();
  })
  .catch(() => {});

const persist = () => {
  if (!dbAvailable) AsyncStorage.setItem(LIST_KEY, JSON.stringify(state.people.filter((p) => p.id !== 'me'))).catch(() => {});
  AsyncStorage.setItem(ACTIVE_KEY, state.active).catch(() => {});
};

export function usePeople() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
    () => state,
  );
}

export const activeId = () => state.active;
/** Everyone on this phone, now (outside React). */
export const peopleNow = () => state.people;
export const activePerson = () => state.people.find((p) => p.id === state.active) ?? ME;

/** Where a person's My list is saved. "Me" keeps the original key so nothing is lost. */
export const formKey = (id: string) => (id === 'me' ? 'hsl-profile' : `hsl-profile-${id}`);

export function setActive(id: string) {
  if (!state.people.some((p) => p.id === id) || id === state.active) return;
  state = { ...state, active: id };
  persist();
  emit();
}

export function addPerson(name: string, relation: Exclude<Relation, 'me'>): Person {
  const p: Person = { id: `p${Date.now().toString(36)}`, name: name.trim() || RELATIONS.find((r) => r.id === relation)!.label, relation };
  state = { people: [...state.people, p], active: p.id };
  if (dbAvailable) repo.add({ id: p.id, name: p.name, relation }).catch((e) => console.warn('addPerson', e));
  persist();
  emit();
  return p;
}

export function renamePerson(id: string, name: string) {
  if (!name.trim()) return;
  state = { ...state, people: state.people.map((p) => (p.id === id ? { ...p, name: name.trim() } : p)) };
  if (dbAvailable && id !== 'me') repo.update(id, { name: name.trim() }).catch((e) => console.warn('renamePerson', e));
  persist();
  emit();
}

export async function removePerson(id: string) {
  if (id === 'me') return;
  state = { people: state.people.filter((p) => p.id !== id), active: state.active === id ? 'me' : state.active };
  persist();
  emit();
  // Deletes the person and, by cascade, every health row about them, plus their kv keys, log
  // entries and saved files (repo people.forget). Their v1 copies go too.
  if (dbAvailable) await repo.forget(id).catch((e) => console.warn('removePerson', e));
  for (const k of [formKey(id), `hsl-memory-${id}`, `hsl-ice-${id}`, `hsl-graph-${id}`]) await AsyncStorage.removeItem(k).catch(() => {});
}

/** "you" for Me, otherwise the person's name. Used in sentences like "Things for Mom to ask about". */
export const whoLabel = (p: Person) => (p.id === 'me' ? 'you' : p.name);
