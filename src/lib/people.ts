import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

/**
 * Family profiles. Each person has their own My list (conditions, medicines, labs), personal picks
 * and doctor report. Everything stays on this phone.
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
export const peopleReady: Promise<void> = Promise.all([AsyncStorage.getItem(LIST_KEY), AsyncStorage.getItem(ACTIVE_KEY)])
  .then(([list, active]) => {
    const extra: Person[] = list ? (JSON.parse(list) as Person[]).filter((p) => p.id !== 'me') : [];
    const people = [ME, ...extra];
    state = { people, active: people.some((p) => p.id === active) ? active! : 'me' };
    emit();
  })
  .catch(() => {});

const persist = () => {
  AsyncStorage.setItem(LIST_KEY, JSON.stringify(state.people.filter((p) => p.id !== 'me'))).catch(() => {});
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
  persist();
  emit();
  return p;
}

export function renamePerson(id: string, name: string) {
  if (!name.trim()) return;
  state = { ...state, people: state.people.map((p) => (p.id === id ? { ...p, name: name.trim() } : p)) };
  persist();
  emit();
}

export async function removePerson(id: string) {
  if (id === 'me') return;
  state = { people: state.people.filter((p) => p.id !== id), active: state.active === id ? 'me' : state.active };
  persist();
  emit();
  await AsyncStorage.removeItem(formKey(id)).catch(() => {});
}

/** "you" for Me, otherwise the person's name. Used in sentences like "Things for Mom to ask about". */
export const whoLabel = (p: Person) => (p.id === 'me' ? 'you' : p.name);
