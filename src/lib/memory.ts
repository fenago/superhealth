import { ingestFacts } from '@/lib/graph';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';

import FORM from '@/data/form.json';
import Engine from '@/lib/engine';
import { fplPercent } from '@/lib/fpl';
import { loadHousehold } from '@/lib/household';
import { activeId, activePerson, peopleReady, usePeople } from '@/lib/people';
import { EMPTY_FORM, loadForm, saveForm, toProfile, type FormState } from '@/lib/profile';

/**
 * Health memory: everything Super Health knows about a person, beyond the checklist form.
 * Filled by the get-to-know-you interview, by the AI (only after the person taps Save) and by hand.
 * Stays on the phone. One memory per family member.
 */
export type FactKind = 'condition' | 'med' | 'allergy' | 'goal' | 'insurance' | 'money' | 'care' | 'life' | 'symptom' | 'other';
export type Fact = { id: string; kind: FactKind; text: string; at: number; source: 'you' | 'ai' | 'interview' | 'scan' };

export const KINDS: { id: FactKind; label: string; emoji: string }[] = [
  { id: 'condition', label: 'Health conditions', emoji: '🩺' },
  { id: 'symptom', label: 'Things that bother me', emoji: '🤕' },
  { id: 'med', label: 'Medicines and supplements', emoji: '💊' },
  { id: 'allergy', label: 'Allergies', emoji: '⚠️' },
  { id: 'goal', label: 'Goals', emoji: '🎯' },
  { id: 'insurance', label: 'Insurance and coverage', emoji: '🪪' },
  { id: 'money', label: 'Money and bills', emoji: '💵' },
  { id: 'care', label: 'Doctors, clinics and pharmacy', emoji: '🏥' },
  { id: 'life', label: 'Life and family', emoji: '🏡' },
  { id: 'other', label: 'Other notes', emoji: '📝' },
];
export const kindInfo = (k: string) => KINDS.find((x) => x.id === k) ?? KINDS[KINDS.length - 1];

/** Every checkbox in the health form, id → plain label, e.g. c_bp → "High blood pressure". */
export const CHECKS: Record<string, string> = Object.fromEntries(
  (FORM as { groups: { checks: { id: string; label: string }[] }[] }).groups.flatMap((g) => g.checks.map((c) => [c.id, c.label])),
);

const factsKey = (id: string) => `hsl-memory-${id}`;
export const INTERVIEW_KEY = 'hsl-interview-done';
export const HEALTH_LINKED_KEY = 'hsl-health-connected';
const NAME_KEY = 'hsl-my-name';

type State = { person: string; facts: Fact[]; form: FormState; myName: string; loaded: boolean };
let state: State = { person: '', facts: [], form: EMPTY_FORM, myName: '', loaded: false };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export async function loadFacts(id = activeId()): Promise<Fact[]> {
  await peopleReady;
  try {
    const s = await AsyncStorage.getItem(factsKey(id));
    return s ? (JSON.parse(s) as Fact[]) : [];
  } catch {
    return [];
  }
}

async function saveFacts(facts: Fact[], id: string) {
  await AsyncStorage.setItem(factsKey(id), JSON.stringify(facts)).catch(() => {});
}

/** Reload the active person's memory (call after anything changes). */
export async function refreshMemory() {
  await peopleReady;
  const id = activeId();
  const [facts, form, myName] = await Promise.all([loadFacts(id), loadForm(id), AsyncStorage.getItem(NAME_KEY).catch(() => null)]);
  state = { person: id, facts, form: form ?? EMPTY_FORM, myName: myName ?? '', loaded: true };
  emit();
}

/** The active person's memory, kept fresh when the active person changes. */
export function useMemory() {
  const { active } = usePeople();
  const s = useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => subs.delete(l);
    },
    () => state,
  );
  useEffect(() => {
    if (s.person !== active || !s.loaded) refreshMemory();
  }, [active, s.person, s.loaded]);
  return s;
}

export async function setMyName(name: string) {
  await AsyncStorage.setItem(NAME_KEY, name.trim());
  await refreshMemory();
}

/** First name to greet the active person by, or '' if unknown. */
export function displayName(s: State = state): string {
  const p = activePerson();
  return p.id === 'me' ? s.myName : p.name;
}

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export async function addFacts(list: { kind: string; text: string }[], source: Fact['source'], id = activeId()) {
  const facts = await loadFacts(id);
  const seen = new Set(facts.map((f) => f.kind + ':' + norm(f.text)));
  for (const x of list) {
    const text = String(x.text ?? '').trim();
    const kind = (KINDS.some((k) => k.id === x.kind) ? x.kind : 'other') as FactKind;
    if (!text || seen.has(kind + ':' + norm(text))) continue;
    seen.add(kind + ':' + norm(text));
    facts.push({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, kind, text: text.slice(0, 200), at: Date.now(), source });
  }
  await saveFacts(facts, id);
  await refreshMemory();
  ingestFacts(list, source === 'interview' ? 'interview' : 'saved fact', id).catch(() => {});
}

export async function removeFact(factId: string, id = activeId()) {
  await saveFacts((await loadFacts(id)).filter((f) => f.id !== factId), id);
  await refreshMemory();
}

export async function editFact(factId: string, text: string, id = activeId()) {
  await saveFacts((await loadFacts(id)).map((f) => (f.id === factId ? { ...f, text: text.trim() } : f)), id);
  await refreshMemory();
}

/** Changes to the structured health form (the part that drives the personal list). */
export type ProfileUpdate = { age?: number | string; sex?: string; on?: string[]; meds?: string[] | string; allergy?: string; labs?: Record<string, number | string> };

export async function applyProfile(u: ProfileUpdate, id = activeId()) {
  const f = (await loadForm(id)) ?? { ...EMPTY_FORM };
  const age = parseInt(String(u.age ?? ''), 10);
  if (age > 0 && age < 120) f.age = String(age);
  const sex = String(u.sex ?? '').toUpperCase();
  if (sex.startsWith('M')) f.sex = 'M';
  else if (sex.startsWith('F')) f.sex = 'F';
  const on = (u.on ?? []).filter((x) => CHECKS[x]);
  f.on = [...new Set([...f.on, ...on])];
  const meds = (Array.isArray(u.meds) ? u.meds : String(u.meds ?? '').split(',')).map((m) => m.trim()).filter(Boolean);
  if (meds.length) {
    const have = f.meds.toLowerCase();
    const add = meds.filter((m) => !have.includes(m.toLowerCase()));
    if (add.length) f.meds = [f.meds, ...add].filter(Boolean).join(', ');
  }
  if (u.allergy && !f.allergy.toLowerCase().includes(u.allergy.toLowerCase())) f.allergy = [f.allergy, u.allergy].filter(Boolean).join(', ');
  for (const [k, v] of Object.entries(u.labs ?? {})) if ((Engine.LAB_IDS as string[]).includes(k) && v !== '' && !isNaN(Number(v))) f.labs[k] = String(v);
  await saveForm(f, id);
  await refreshMemory();
}

/** How complete the memory is, 0–1, and what to ask about next. */
export function completeness(s: State = state): { score: number; missing: string[] } {
  const f = s.form;
  const has = (k: FactKind) => s.facts.some((x) => x.kind === k);
  const checks: [boolean, string][] = [
    [!!f.age && !!f.sex, 'age and sex'],
    [f.on.some((x) => x.startsWith('c_')) || has('condition'), 'health conditions'],
    [!!f.meds || has('med'), 'medicines'],
    [!!f.allergy || has('allergy'), 'allergies'],
    [f.on.includes('i_none') || f.on.includes('i_under') || has('insurance'), 'insurance'],
    [has('goal') || f.on.some((x) => x.startsWith('g_')), 'goals'],
    [Object.keys(f.labs).length > 0, 'lab results'],
    [f.on.some((x) => x.startsWith('f_')), 'family history'],
  ];
  return { score: checks.filter((c) => c[0]).length / checks.length, missing: checks.filter((c) => !c[0]).map((c) => c[1]) };
}

/** Everything the AI should know about the active person, in a few compact lines. Stays on the phone unless a cloud model is chosen. */
export async function memoryContext(id = activeId()): Promise<string> {
  await peopleReady;
  const [f, facts, myName] = await Promise.all([loadForm(id), loadFacts(id), AsyncStorage.getItem(NAME_KEY).catch(() => null)]);
  const p = activePerson();
  const who = p.id === 'me' ? `the person chatting${myName ? ` (${myName})` : ''}` : `${p.name}, the person chatting's ${p.relation}`;
  const lines: string[] = [`This is about ${who}.`];
  if (f) {
    const prof = toProfile(f);
    const plan = Engine.plan(prof);
    if (f.age) lines.push(`Age ${f.age}${f.sex ? `, ${f.sex === 'F' ? 'female' : 'male'}` : ''}.`);
    const ticked = f.on.map((x) => CHECKS[x]).filter(Boolean);
    if (ticked.length) lines.push(`From their health form: ${ticked.join('; ')}.`);
    if (f.meds) lines.push(`Medicines: ${f.meds}.`);
    if (f.allergy) lines.push(`Allergies: ${f.allergy}.`);
    if (plan.labs.length) lines.push(`Lab results: ${plan.labs.map((l) => `${l.name} ${l.val} (${l.label})`).join('; ')}.`);
    const top = Engine.top5(plan, prof).map((x) => x.r[1]);
    if (top.length) lines.push(`Their top things to ask a clinician about: ${top.join('; ')}.`);
  }
  if (p.id === 'me') {
    const h = await loadHousehold().catch(() => null);
    if (h && h.income) {
      const pct = fplPercent(Number(h.income), h.size, h.state);
      lines.push(`Household: ${h.size} people in ${h.state}, about $${Number(h.income).toLocaleString('en-US')} a year (${pct}% of the federal poverty line; use this for coverage, Medicaid, hospital financial aid and discount eligibility).`);
    }
  }
  for (const k of KINDS) {
    const xs = facts.filter((x) => x.kind === k.id).map((x) => x.text);
    if (xs.length) lines.push(`${k.label}: ${xs.join('; ')}.`);
  }
  if (lines.length === 1) lines.push('Nothing saved yet.');
  return lines.join('\n');
}
