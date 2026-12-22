import { useSyncExternalStore } from 'react';

import { ACK } from '@/lib/consent';
import { dbAvailable } from '@/lib/db';
import { isAvailable as healthAvailable, openHealthStore, readSummary as readHealth, requestAccess, type HealthSummary } from '@/lib/health-source';
import type { Lang } from '@/lib/i18n';
import { HEALTH_LINKED_KEY, type useMemory } from '@/lib/memory';
import { cleanZip, noneFromStart, zipToCopy } from '@/lib/profile-graph-rows';
import AsyncStorage from '@/lib/store';

/**
 * "Let's make Super Health yours": the short first-run story (src/app/(home)/start.tsx) and the
 * six profile basics it asks for. Home's "Finish your profile" card counts the same six.
 * Everything stays on this phone.
 */
export type StartStep = 'lang' | 'insurance' | 'meds' | 'conditions' | 'zip' | 'care';
export const START_STEPS: StartStep[] = ['lang', 'insurance', 'meds', 'conditions', 'zip', 'care'];

const DONE_KEY = 'hsl-start-done-v1';
const ANSWERED_KEY = 'hsl-start-answered-v1';
const ZIP_KEY = 'hsl-zip';

type State = { loaded: boolean; done: boolean; answered: StartStep[]; zip: string };
let state: State = { loaded: false, done: false, answered: [], zip: '' };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};

/*
 * The ZIP is "me"'s people.zip on a phone (the person point shows it; lab-store also fills it), read first;
 * kv ZIP_KEY is the web build's stand-in and the source of a one-time copy (flag ZIP_MOVED, graph-coverage G11).
 * Which steps were answered is screen state (kv); an answer of "none" is saved as answered_none (G19).
 */
const ZIP_MOVED = 'hsl-zip-graph';
const NO_MEDS = /^takes no regular medicines$/i;
const NONE_MOVED = 'hsl-start-none-graph';
type Repo = typeof import('@/lib/repo');
const repoNow = (): Repo | null =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  dbAvailable ? (require('@/lib/repo') as Repo) : null;

async function zipFromGraph(repo: Repo, kv: string): Promise<string> {
  await repo.people.ensureMe();
  const me = await repo.people.get('me');
  if (!(await AsyncStorage.getItem(ZIP_MOVED))) {
    const z = zipToCopy(kv, me?.zip);
    if (z) await repo.people.update('me', { zip: z });
    await AsyncStorage.removeItem(ZIP_KEY);
    await AsyncStorage.setItem(ZIP_MOVED, '1');
    if (z) return z;
  }
  return cleanZip(me?.zip);
}

/** Once: start steps answered with "none" before this was saved (meds, conditions with nothing on record) → answered_none for me. */
async function noneOnce(repo: Repo, answered: StartStep[]) {
  if (await AsyncStorage.getItem(NONE_MOVED)) return;
  if (answered.includes('meds') || answered.includes('conditions')) {
    const [meds, conds] = await Promise.all([repo.medications.list('me'), repo.conditions.list('me')]);
    // Older builds saved "I take none" as a medicine named "Takes no regular medicines": it is a none answer, not a medicine.
    const fake = meds.filter((m) => NO_MEDS.test(m.raw_text ?? ''));
    for (const m of fake) await repo.medications.remove(m.id);
    const has = { meds: meds.length > fake.length, conditions: conds.some((c) => !/^i_/.test(c.code ?? '')) };
    for (const what of noneFromStart(answered, has)) await repo.answeredNone.set('me', what, true);
  }
  await AsyncStorage.setItem(NONE_MOVED, '1');
}

Promise.all([AsyncStorage.getItem(DONE_KEY), AsyncStorage.getItem(ANSWERED_KEY), AsyncStorage.getItem(ZIP_KEY)])
  .then(async ([d, a, z]) => {
    const answered = a ? (JSON.parse(a) as StartStep[]) : [];
    let zip = cleanZip(z);
    const repo = repoNow();
    if (repo) {
      zip = await zipFromGraph(repo, z ?? '').catch((e) => {
        console.warn('zip ← people', e);
        return zip;
      });
      noneOnce(repo, answered).catch((e) => console.warn('start none → answered_none', e));
    }
    set({ loaded: true, done: d === '1', answered, zip });
  })
  .catch(() => set({ loaded: true }));

export function useStart(): State {
  return useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => subs.delete(l);
    },
    () => state,
    () => state,
  );
}

/** The story was finished or skipped: don't open it on its own again. Also retires the old welcome card. */
export function markStartDone() {
  set({ done: true });
  AsyncStorage.setItem(DONE_KEY, '1').catch(() => {});
  AsyncStorage.setItem(ACK.firstRun, '1').catch(() => {});
}

/** The person answered this step (even "none"), so it counts toward the six. */
export function markAnswered(step: StartStep) {
  if (state.answered.includes(step)) return;
  const answered = [...state.answered, step];
  set({ answered });
  AsyncStorage.setItem(ANSWERED_KEY, JSON.stringify(answered)).catch(() => {});
}

/** The ZIP code from the start questions ('' when not given). Stays on the phone. */
export const savedZip = () => (state.loaded ? state.zip : '');

export function saveZip(zip: string) {
  const z = zip.replace(/\D/g, '').slice(0, 5);
  if (z.length !== 5) return;
  set({ zip: z });
  const repo = repoNow();
  if (repo)
    repo.people
      .ensureMe()
      .then(() => repo.people.update('me', { zip: z }))
      .catch((e) => console.warn('zip → people', e));
  else AsyncStorage.setItem(ZIP_KEY, z).catch(() => {});
}

/**
 * The person answered a question with "none" (no conditions, no regular medicines): saved as answered_none,
 * so answers can say "no known conditions" and the app stops asking. Web has no record; nothing to do.
 */
export async function saveNoneAnswer(what: 'meds' | 'conditions', pid = 'me') {
  const repo = repoNow();
  if (!repo) return;
  await repo.answeredNone.set(pid, what, true).catch((e) => console.warn('none → answered_none', e));
}

/** Which of the six basics are known, from the answers and from what the app already learned. */
export function startProgress(mem: ReturnType<typeof useMemory>, s: State, lang: Lang): { done: StartStep[]; missing: StartStep[] } {
  const f = mem.form;
  const has = (k: string) => mem.facts.some((x) => x.kind === k);
  const known: Record<StartStep, boolean> = {
    lang: lang !== 'en' || s.answered.includes('lang'),
    insurance: f.on.includes('i_none') || f.on.includes('i_under') || has('insurance') || s.answered.includes('insurance'),
    meds: !!f.meds || has('med') || s.answered.includes('meds'),
    conditions: f.on.some((x) => x.startsWith('c_')) || has('condition') || s.answered.includes('conditions'),
    zip: !!s.zip,
    care: f.on.includes('s_kids') || f.on.includes('s_care') || s.answered.includes('care'),
  };
  return { done: START_STEPS.filter((x) => known[x]), missing: START_STEPS.filter((x) => !known[x]) };
}

// ---------------------------------------------------------------- Your first three steps

/**
 * "Your first three steps": the guided plan shown at the end of the story and on Home until it's
 * done or put away. One step per promise: a video visit, blood work, cheaper medicines, with the
 * person's own reason first (a medicine they named, else the need they picked; orderSteps in first-steps.tsx). Each step opens the real flow; checking it off is the person's call (we can't see a
 * visit or a lab draw), except medicine, which also checks itself when a saving is recorded.
 */
export type FirstStepId = 'doctor' | 'labs' | 'medicine';
export const FIRST_STEPS: FirstStepId[] = ['doctor', 'labs', 'medicine'];

const STEPS_KEY = 'hsl-first-steps-v1';

type Plan = {
  loaded: boolean;
  /** When the plan first showed (ms), so only wins after it count. */
  since: number;
  /** Step → when it was checked off. */
  done: Partial<Record<FirstStepId, number>>;
  /** Step → when it was last opened (shows "Did you do it?"). */
  opened: Partial<Record<FirstStepId, number>>;
  /** "Put away" on Home. */
  hidden: boolean;
};
let plan: Plan = { loaded: false, since: 0, done: {}, opened: {}, hidden: false };
const planSubs = new Set<() => void>();
const setPlan = (p: Partial<Plan>, persist = true) => {
  plan = { ...plan, ...p };
  planSubs.forEach((f) => f());
  if (persist) {
    const keep = { since: plan.since, done: plan.done, opened: plan.opened, hidden: plan.hidden };
    AsyncStorage.setItem(STEPS_KEY, JSON.stringify(keep)).catch(() => {});
  }
};

AsyncStorage.getItem(STEPS_KEY)
  .then((s) => setPlan({ loaded: true, ...(s ? (JSON.parse(s) as Omit<Plan, 'loaded'>) : {}) }, false))
  .catch(() => setPlan({ loaded: true }, false));

export function usePlan(): Plan {
  return useSyncExternalStore(
    (l) => {
      planSubs.add(l);
      return () => planSubs.delete(l);
    },
    () => plan,
    () => plan,
  );
}

/** Start the clock the first time the plan is shown. */
export function startPlan() {
  if (plan.loaded && !plan.since) setPlan({ since: Date.now() });
}
export function openStep(id: FirstStepId) {
  setPlan({ opened: { ...plan.opened, [id]: Date.now() } });
}
export function checkStep(id: FirstStepId, on = true) {
  const done = { ...plan.done };
  if (on) done[id] = done[id] ?? Date.now();
  else delete done[id];
  setPlan({ done });
}
export function hidePlan(hidden = true) {
  setPlan({ hidden });
}
export const planComplete = (p: Plan) => FIRST_STEPS.every((s) => !!p.done[s]);

// ---------------------------------------------------------------- Apple Health / Health Connect

/**
 * The phone's health store in the story and on Home: Apple Health on iPhone, Health Connect on
 * Android (src/lib/health-source.ts, read only). Uses the same "connected" flag the Health tool and
 * Today use (HEALTH_LINKED_KEY). `got` is what actually came in on the last read, so Home can say
 * "Connected: steps, heart rate, sleep". Words come from the catalog, which says Health Connect on Android.
 */
export type HealthKind = 'steps' | 'heart' | 'bp' | 'weight' | 'sleep' | 'glucose';
const HEALTH_GOT_KEY = 'hsl-health-got-v1';

/** `at`: when it was connected from the story or Home (ms); 0 if earlier or elsewhere. */
type HealthLink = { loaded: boolean; linked: boolean; got: HealthKind[]; at: number; skipped: boolean };
let hl: HealthLink = { loaded: false, linked: false, got: [], at: 0, skipped: false };
const hlSubs = new Set<() => void>();
const setHl = (p: Partial<HealthLink>) => {
  hl = { ...hl, ...p };
  hlSubs.forEach((f) => f());
};

Promise.all([AsyncStorage.getItem(HEALTH_LINKED_KEY), AsyncStorage.getItem(HEALTH_GOT_KEY)])
  .then(([l, g]) => {
    const saved = g ? (JSON.parse(g) as { got: HealthKind[]; at: number }) : null;
    setHl({ loaded: true, linked: l === '1', got: saved?.got ?? [], at: saved?.at ?? 0 });
  })
  .catch(() => setHl({ loaded: true }));

export function useHealthLink(): HealthLink {
  return useSyncExternalStore(
    (l) => {
      hlSubs.add(l);
      return () => hlSubs.delete(l);
    },
    () => hl,
    () => hl,
  );
}

/** What a read brought in, in a fixed order. */
export function healthKinds(h: HealthSummary): HealthKind[] {
  const out: HealthKind[] = [];
  if (h.stepsToday != null) out.push('steps');
  if (h.heartRate || h.restingHeartRate) out.push('heart');
  if (h.bloodPressure) out.push('bp');
  if (h.weight) out.push('weight');
  if (h.sleepHours != null) out.push('sleep');
  if (h.glucose) out.push('glucose');
  return out;
}

/**
 * Ask the health store for read access, then read once to see what came in. Returns what was found
 * (empty when the person said no, or there's nothing yet: Apple doesn't tell apps which it is).
 * Android: when Health Connect is missing or out of date, opens it in the Play Store.
 */
export async function linkHealth(): Promise<HealthKind[]> {
  const r = await requestAccess();
  if (!r.ok) {
    if (r.reason === 'not_installed' || r.reason === 'update_required') openHealthStore();
    return [];
  }
  AsyncStorage.setItem(HEALTH_LINKED_KEY, '1').catch(() => {});
  const got = healthKinds(await readHealth().catch(() => ({})));
  const at = Date.now();
  AsyncStorage.setItem(HEALTH_GOT_KEY, JSON.stringify({ got, at })).catch(() => {});
  setHl({ linked: true, got, at });
  return got;
}

/** Re-read after the person changed access in the Health app or Health Connect. */
export async function refreshHealthLink() {
  if (!hl.linked || !healthAvailable()) return;
  const got = healthKinds(await readHealth().catch(() => ({})));
  AsyncStorage.setItem(HEALTH_GOT_KEY, JSON.stringify({ got, at: hl.at })).catch(() => {});
  setHl({ got });
}

/** "Not now" on Home: hide the card for this visit. */
export function skipHealthCard() {
  setHl({ skipped: true });
}
