import { ingestFacts } from '@/lib/graph';
import AsyncStorage from '@/lib/store';
import { useEffect, useSyncExternalStore } from 'react';

import FORM from '@/data/form.json';
import { dbAvailable } from '@/lib/db';
import Engine from '@/lib/engine';
import { fplPercent } from '@/lib/fpl';
import { loadHousehold } from '@/lib/household';
import { activeId, activePerson, peopleReady, usePeople } from '@/lib/people';
import { EMPTY_FORM, loadForm, saveForm, toProfile, type FormState } from '@/lib/profile';
import * as repo from '@/lib/repo';
import type { Source } from '@/lib/repo';
import { FORM_CHECKS } from '@/lib/repo/schema';
import { conditionForAI, isUnconfirmed } from '@/lib/condition-status';
import { isSensitiveName } from '@/lib/sensitive';
import { hideSensitiveFor } from '@/lib/sensitive-cloud';

/**
 * Health memory: everything Super Health knows about a person, beyond the checklist form.
 * Filled by the get-to-know-you interview, by the AI (only after the person taps Save) and by hand.
 * Stays on the phone. One memory per family member.
 *
 * On a phone, "facts" are a view over the v2 tables (adapter until screens use src/lib/repo):
 * med → medications, allergy → allergies, condition → conditions without a form code,
 * care → care_contacts, everything else → facts. So the health form and memory share one medicine
 * list. A fact's id is its row id. Web keeps the v1 kv blob.
 */
export type FactKind = 'condition' | 'med' | 'allergy' | 'goal' | 'insurance' | 'money' | 'care' | 'life' | 'symptom' | 'other';
/** `unconfirmed`: a condition the record lists as possible (condition-status.ts); never a diagnosis. */
export type Fact = { id: string; kind: FactKind; text: string; at: number; source: 'you' | 'ai' | 'interview' | 'scan'; sensitive?: boolean; unconfirmed?: boolean };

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

const toSource = (s: Fact['source']): Source => (s === 'ai' ? 'ai' : s === 'interview' ? 'interview' : s === 'scan' ? 'photo' : 'typed');
function fromSource(source: Source, ref: string | null): Fact['source'] {
  if (source === 'migrated') return ref === 'ai' || ref === 'interview' || ref === 'scan' ? ref : 'you';
  if (source === 'interview') return 'interview';
  if (source === 'photo' || source === 'barcode') return 'scan';
  if (source === 'ai' || source === 'chat') return 'ai';
  return 'you';
}
const FACT_TABLE_KINDS: FactKind[] = ['goal', 'insurance', 'money', 'life', 'symptom', 'other'];
const asFactKind = (k: string): FactKind => (FACT_TABLE_KINDS.includes(k as FactKind) ? (k as FactKind) : 'other');

export async function loadFacts(id = activeId()): Promise<Fact[]> {
  await peopleReady;
  try {
    if (!dbAvailable) {
      const s = await AsyncStorage.getItem(factsKey(id));
      return s ? (JSON.parse(s) as Fact[]) : [];
    }
    // One entry per real thing, even if older versions saved duplicates (see repo/dedupe.ts).
    const first = <R,>(groups: R[][]) => groups.map((g) => g[0]);
    const [meds, alls, conds, care, rest] = await Promise.all([
      repo.medications.list(id).then((r) => first(repo.groupSame('medications', r))),
      repo.allergies.list(id).then((r) => first(repo.groupSame('allergies', r))),
      repo.conditions.list(id).then((r) => first(repo.groupSame('conditions', r))),
      repo.careContacts.list(id),
      repo.facts.list(id),
    ]);
    const out: Fact[] = [
      ...meds.map((r) => ({ id: r.id, kind: 'med' as const, text: r.display || r.raw_text, at: r.created_at, source: fromSource(r.source, r.source_ref), sensitive: r.sensitive === 1 })),
      ...alls.map((r) => ({ id: r.id, kind: 'allergy' as const, text: r.substance, at: r.created_at, source: fromSource(r.source, r.source_ref) })),
      ...conds
        .filter((r) => !r.code || !FORM_CHECKS[r.code])
        .map((r) => ({ id: r.id, kind: 'condition' as const, text: r.label, at: r.created_at, source: fromSource(r.source, r.source_ref), sensitive: r.sensitive === 1, ...(isUnconfirmed(r) ? { unconfirmed: true } : {}) })),
      ...care
        .filter((r) => r.kind !== 'emergency')
        .map((r) => ({ id: r.id, kind: 'care' as const, text: r.name, at: r.created_at, source: fromSource(r.source, r.source_ref) })),
      ...rest.map((r) => ({ id: r.id, kind: asFactKind(r.kind), text: r.text, at: r.created_at, source: fromSource(r.source, r.source_ref) })),
    ];
    return out.sort((a, b) => a.at - b.at);
  } catch {
    return [];
  }
}

/** Web only: the v1 blob. */
async function saveFacts(facts: Fact[], id: string) {
  await AsyncStorage.setItem(factsKey(id), JSON.stringify(facts)).catch(() => {});
}

async function myNameNow(): Promise<string> {
  if (!dbAvailable) return (await AsyncStorage.getItem(NAME_KEY).catch(() => null)) ?? '';
  return (await repo.people.get('me').catch(() => null))?.name ?? '';
}

/** Reload the active person's memory (call after anything changes). */
export async function refreshMemory() {
  await peopleReady;
  const id = activeId();
  const [facts, form, myName] = await Promise.all([loadFacts(id), loadForm(id), myNameNow()]);
  state = { person: id, facts, form: form ?? EMPTY_FORM, myName, loaded: true };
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
  if (dbAvailable) {
    await peopleReady;
    await repo.people.ensureMe();
    await repo.people.update('me', { name: name.trim() });
  } else await AsyncStorage.setItem(NAME_KEY, name.trim());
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
  const fresh: Fact[] = [];
  for (const x of list) {
    const text = String(x.text ?? '').trim();
    const kind = (KINDS.some((k) => k.id === x.kind) ? x.kind : 'other') as FactKind;
    if (!text || seen.has(kind + ':' + norm(text))) continue;
    seen.add(kind + ':' + norm(text));
    fresh.push({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, kind, text: text.slice(0, 200), at: Date.now(), source });
  }
  if (dbAvailable) {
    // Saved by the person (they tapped Save or answered), so the rows are confirmed.
    const src = toSource(source);
    await repo
      .transaction(async () => {
        for (const f of fresh) {
          if (f.kind === 'med') {
            // "Rosuvastatin 10 mg: take 1 daily" → name and strength, then how to take it.
            const [name, ...how] = f.text.split(':');
            await repo.medications.add(id, { raw_text: name.trim() || f.text, dose_text: how.join(':').trim() || null, source: src });
          }
          else if (f.kind === 'allergy') await repo.allergies.add(id, { substance: f.text, source: src });
          else if (f.kind === 'condition') await repo.conditions.add(id, { label: f.text, category: 'condition', source: src });
          else if (f.kind === 'care') await repo.careContacts.add(id, { kind: 'other', name: f.text, source: src });
          else await repo.facts.add(id, { kind: f.kind as repo.FactKind, text: f.text, source: src });
        }
      })
      .catch((e) => console.warn('addFacts failed', e));
  } else if (fresh.length) await saveFacts([...facts, ...fresh], id);
  await refreshMemory();
  ingestFacts(list, source === 'interview' ? 'interview' : 'saved fact', id).catch(() => {});
}

/** The tables a fact can live in (row ids are unique UUIDs, so only one matches). */
const FACT_HOMES = [
  ['medications', 'raw_text'],
  ['allergies', 'substance'],
  ['conditions', 'label'],
  ['care_contacts', 'name'],
  ['facts', 'text'],
] as const;

/** "Forget this": deletes the fact right away (no undo), wherever it lives. */
export async function removeFact(factId: string, id = activeId()) {
  if (dbAvailable) {
    await repo
      .transaction(async () => {
        await repo.medications.forget(factId);
        await repo.allergies.forget(factId);
        await repo.conditions.forget(factId);
        await repo.careContacts.forget(factId);
        await repo.facts.forget(factId);
      })
      .catch((e) => console.warn('removeFact failed', e));
  } else await saveFacts((await loadFacts(id)).filter((f) => f.id !== factId), id);
  await refreshMemory();
}

export async function editFact(factId: string, text: string, id = activeId()) {
  const t = text.trim().slice(0, 200);
  if (!t) return;
  if (dbAvailable) {
    await repo
      .transaction(async () => {
        for (const [table, col] of FACT_HOMES) {
          const r = {
            medications: repo.medications,
            allergies: repo.allergies,
            conditions: repo.conditions,
            care_contacts: repo.careContacts,
            facts: repo.facts,
          }[table];
          const row = await r.get(factId);
          if (!row) continue;
          // Edited text no longer matches any drug code that was looked up for the old text.
          const patch = table === 'medications' ? { raw_text: t, rxcui: null, display: null } : { [col]: t };
          await (r.update as (id: string, p: Record<string, unknown>) => Promise<void>)(factId, patch);
        }
      })
      .catch((e) => console.warn('editFact failed', e));
  } else await saveFacts((await loadFacts(id)).map((f) => (f.id === factId ? { ...f, text: t } : f)), id);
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
  const [f, all, myName] = await Promise.all([loadForm(id), loadFacts(id), myNameNow()]);
  // Sensitive things (HIV, STD, pregnancy, drug screens) stay out of what a cloud AI (own key) reads, unless
  // the person turned on "Let my own cloud AI see sensitive results" (sensitive-cloud.ts). On the phone: everything.
  const { aiState, usingCloud } = await import('@/lib/ai');
  const hide = hideSensitiveFor(usingCloud(aiState()));
  const ok = (s: string) => !hide || !isSensitiveName(s);
  const facts = hide ? all.filter((x) => !x.sensitive && ok(x.text)) : all;
  const p = activePerson();
  const who = p.id === 'me' ? `the person chatting${myName ? ` (${myName})` : ''}` : `${p.name}, the person chatting's ${p.relation}`;
  const lines: string[] = [`This is about ${who}.`];
  if (f) {
    const prof = toProfile(f);
    const plan = Engine.plan(prof);
    if (f.age) lines.push(`Age ${f.age}${f.sex ? `, ${f.sex === 'F' ? 'female' : 'male'}` : ''}.`);
    const ticked = f.on.map((x) => CHECKS[x]).filter((x) => x && ok(x));
    if (ticked.length) lines.push(`From their health form: ${ticked.join('; ')}.`);
    const meds = hide ? f.meds.split(/[,;\n]+/).map((m) => m.trim()).filter((m) => m && ok(m)).join(', ') : f.meds;
    if (meds) lines.push(`Medicines: ${meds}.`);
    if (f.allergy) lines.push(`Allergies: ${f.allergy}.`);
    const labs = plan.labs.filter((l) => ok(l.name));
    if (labs.length) lines.push(`Lab results: ${labs.map((l) => `${l.name} ${l.val} (${l.label})`).join('; ')}.`);
    const top = Engine.top5(plan, prof).map((x) => x.r[1]).filter(ok);
    if (top.length) lines.push(`Their top things to ask a clinician about: ${top.join('; ')}.`);
  }
  if (p.id === 'me') {
    const h = await loadHousehold().catch(() => null);
    if (h && h.income) {
      const pct = fplPercent(Number(h.income), h.size, h.state);
      lines.push(
        `Household: ${h.size} people in ${h.state}, about $${Number(h.income).toLocaleString('en-US')} a year (${pct}% of the federal poverty line; use this for coverage, Medicaid, hospital financial aid and discount eligibility).`,
      );
    }
  }
  // On a phone, medicines and allergies are one list shared with the form (already listed above).
  const shared: FactKind[] = dbAvailable && f ? ['med', 'allergy'] : [];
  for (const k of KINDS) {
    if (shared.includes(k.id)) continue;
    // A condition the record lists as possible is written as possible, never as a diagnosis.
    const xs = facts.filter((x) => x.kind === k.id).map((x) => conditionForAI(x.text, x.unconfirmed));
    if (xs.length) lines.push(`${k.label}: ${xs.join('; ')}.`);
  }
  if (lines.length === 1) lines.push('Nothing saved yet.');
  return lines.join('\n');
}
