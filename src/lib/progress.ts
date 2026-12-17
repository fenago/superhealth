/* eslint-disable @typescript-eslint/no-require-imports */
import AsyncStorage from '@/lib/store';
import { Platform } from 'react-native';

import { HEALTH_LINKED_KEY, INTERVIEW_KEY, loadFacts } from '@/lib/memory';
import { activeId } from '@/lib/people';
import { stepsExternalId, stepsLog, stepsPlan } from '@/lib/profile-graph-rows';
import { loadReadings } from '@/lib/readings';
import { celebrate, startOfYear, totalSaved, type Win } from '@/lib/wins';

/**
 * Gentle gamification, built on real actions only: badges for things that actually help
 * (saving money, getting covered, keeping follow-ups), kind streaks that forgive a missed day,
 * and levels that go up only with progress. No public leaderboards, no points for symptoms.
 */
export type Event = 'snap' | 'translate' | 'visit' | 'journal' | 'walktest' | 'share' | 'chat' | 'reading' | 'bill' | 'coverage';
const EVENTS_KEY = 'hsl-events';
const DAYS_KEY = 'hsl-active-days';
const STEPLOG_KEY = 'hsl-steplog';
const EARNED_KEY = 'hsl-badges';
const DAY = 86_400_000;
const dayStr = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA'); // YYYY-MM-DD, local

async function json<T>(key: string, empty: T): Promise<T> {
  try {
    const s = await AsyncStorage.getItem(key);
    return s ? (JSON.parse(s) as T) : empty;
  } catch {
    return empty;
  }
}

/** Count a real action and mark today as an active day. Cheap; safe to call anywhere. */
export async function track(e: Event) {
  const ev = await json<Record<string, number>>(EVENTS_KEY, {});
  ev[e] = (ev[e] ?? 0) + 1;
  const days = await json<string[]>(DAYS_KEY, []);
  const today = dayStr();
  if (!days.includes(today)) days.push(today);
  await AsyncStorage.multiSet([
    [EVENTS_KEY, JSON.stringify(ev)],
    [DAYS_KEY, JSON.stringify(days.slice(-400))],
  ]).catch(() => {});
  checkBadges().catch(() => {});
}

/**
 * Consecutive days, counting back from today (or yesterday, so the streak isn't lost before
 * you've had a chance today). One missed day per 7 is forgiven: a "free pass".
 */
export function streak(has: (d: string) => boolean): { days: number; passUsed: boolean } {
  let t = Date.now();
  if (!has(dayStr(t))) t -= DAY;
  let days = 0;
  let passUsedAt = -99;
  let passUsed = false;
  for (let i = 0; i < 400; i++) {
    const d = dayStr(t - i * DAY);
    if (has(d)) days++;
    else if (days > 0 && i - passUsedAt >= 7 && has(dayStr(t - (i + 1) * DAY))) {
      passUsedAt = i;
      passUsed = true;
    } else break;
  }
  return { days, passUsed };
}

// ---------- Steps log (so walking streaks and Wrapped go beyond Apple's 7 days) ----------
/*
 * On a phone each day's steps are a vitals row for "me" (name Steps, device source), so the activity trend is in
 * the graph (graph-coverage G14). The kv log is the web build's stand-in and the source of a one-time copy.
 */
const STEPLOG_MOVED = 'hsl-steplog-graph';
type Repo = typeof import('@/lib/repo');
const stepsSource = () => (Platform.OS === 'android' ? 'health_connect' : 'healthkit') as 'healthkit' | 'health_connect';
async function stepVitals(repo: Repo) {
  return (await repo.vitals.list('me')).filter((v) => v.name === 'Steps');
}
async function writeSteps(repo: Repo, log: Record<string, number>, source: 'device' | 'migrated') {
  const rows = await stepVitals(repo);
  const plan = stepsPlan(
    rows.map((r) => ({ id: r.id, day: r.measured_on ?? '', steps: r.value_num ?? parseFloat(r.value_text) })),
    log,
  );
  if (!plan.add.length && !plan.raise.length) return;
  await repo.people.ensureMe();
  const ext = stepsSource();
  for (const a of plan.add)
    await repo.vitals.add('me', {
      name: 'Steps',
      value_text: String(a.steps),
      unit: 'steps',
      measured_on: a.day,
      status: 'confirmed',
      source: source === 'migrated' ? 'migrated' : ext,
      external_source: ext,
      external_id: stepsExternalId(a.day),
    });
  for (const r of plan.raise) await repo.vitals.update(r.id, { value_text: String(r.steps), value_num: r.steps }, 'import');
}

let stepsAt = 0;
/** `now`: read them even if they were read a moment ago (the person tapped Refresh or just connected). */
export async function refreshSteps(now = false): Promise<Record<string, number>> {
  const repo: Repo | null = Platform.OS === 'web' ? null : require('@/lib/repo');
  let log = await json<Record<string, number>>(STEPLOG_KEY, {});
  if (repo) {
    try {
      if (!(await AsyncStorage.getItem(STEPLOG_MOVED))) {
        await writeSteps(repo, log, 'migrated');
        await AsyncStorage.removeItem(STEPLOG_KEY);
        await AsyncStorage.setItem(STEPLOG_MOVED, '1');
      }
      log = stepsLog(await stepVitals(repo));
    } catch (e) {
      console.warn('steps ← vitals', e);
    }
  }
  if (!repo || (!now && Date.now() - stepsAt < 30 * 60_000)) return log;
  stepsAt = Date.now();
  try {
    const linked = (await AsyncStorage.getItem(HEALTH_LINKED_KEY)) === '1';
    const motion = linked ? true : (await require('expo-sensors').Pedometer.getPermissionsAsync().catch(() => null))?.granted;
    if (!motion) return log; // never trigger a permission prompt from here
    const fresh: Record<string, number> = {};
    if (linked) {
      // Every day since the last one saved (a year the first time), so weeks without opening the app leave no hole.
      const { healthSource } = require('@/lib/health-source') as typeof import('@/lib/health-source');
      const { daysToRead } = require('@/lib/health-days') as typeof import('@/lib/health-days');
      const last = Object.keys(log).length >= 30 ? Object.keys(log).sort().pop()! : null;
      for (const d of await healthSource.steps(Math.max(7, daysToRead(last ? new Date(`${last}T12:00:00`).getTime() : null, Date.now())))) if (d.steps > 0) fresh[d.day] = Math.round(d.steps);
    } else {
      // The phone's own step counter remembers 7 days.
      const { toolByName } = require('@/lib/sensor-tools');
      const r = (await toolByName('get_steps')?.run({})) as { days?: { steps: number }[] } | null;
      const days = r?.days ?? [];
      days.forEach((d, i) => {
        fresh[dayStr(Date.now() - (days.length - 1 - i) * DAY)] = Math.round(d.steps);
      });
    }
    await writeSteps(repo, fresh, 'device');
    log = stepsLog(await stepVitals(repo));
  } catch {}
  return log;
}

// ---------- Badges ----------
export type Stats = {
  events: Record<string, number>;
  days: string[];
  steps: Record<string, number>;
  goal: number;
  wins: Win[];
  savedYear: number;
  savedAll: number;
  interview: boolean;
  covered: boolean;
  visits: number;
  readings: number;
  walkTests: number[];
  journal: number;
  checkin: { days: number; passUsed: boolean };
  walking: { days: number; passUsed: boolean };
};

export type Badge = { id: string; emoji: string; title: string; how: string; points: number; earned: (s: Stats) => boolean };

export const BADGES: Badge[] = [
  { id: 'hello', emoji: '👋', title: 'Getting to know you', how: 'Answer the get-to-know-you questions', points: 10, earned: (s) => s.interview },
  { id: 'snap1', emoji: '✨', title: 'First Magic Snap', how: 'Snap a pill bottle, bill, lab report or meal', points: 10, earned: (s) => (s.events.snap ?? 0) >= 1 },
  { id: 'snap10', emoji: '📷', title: 'Snap pro', how: 'Use Magic Snap 10 times', points: 20, earned: (s) => (s.events.snap ?? 0) >= 10 },
  { id: 'visit1', emoji: '📝', title: 'Never forget', how: 'Make your first visit summary', points: 20, earned: (s) => s.visits >= 1 },
  { id: 'translate1', emoji: '🗣️', title: 'Heard and understood', how: 'Talk with a doctor or caregiver in two languages', points: 20, earned: (s) => (s.events.translate ?? 0) >= 1 },
  { id: 'covered', emoji: '🪪', title: 'Got covered', how: 'Save your insurance, Medicaid or a plan to your memory', points: 50, earned: (s) => s.covered },
  { id: 'save1', emoji: '💵', title: 'First dollar saved', how: 'Log any money you saved on health care', points: 20, earned: (s) => s.savedAll > 0 },
  { id: 'save100', emoji: '💰', title: '$100 saved', how: 'Save $100 on health care', points: 30, earned: (s) => s.savedAll >= 100 },
  { id: 'save500', emoji: '🏦', title: '$500 saved', how: 'Save $500 on health care', points: 50, earned: (s) => s.savedAll >= 500 },
  { id: 'save1000', emoji: '🏆', title: '$1,000 saved', how: 'Save $1,000 on health care', points: 100, earned: (s) => s.savedAll >= 1000 },
  { id: 'reading1', emoji: '🩺', title: 'Know your numbers', how: 'Save a blood pressure or sugar reading', points: 10, earned: (s) => s.readings >= 1 },
  { id: 'reading10', emoji: '📈', title: 'Tracking pro', how: 'Save 10 readings', points: 30, earned: (s) => s.readings >= 10 },
  { id: 'walktest', emoji: '🚶', title: 'Walk test done', how: 'Finish a 6-minute walk test', points: 20, earned: (s) => s.walkTests.length >= 1 },
  { id: 'walkbetter', emoji: '🚀', title: 'Getting stronger', how: 'Beat your first walk test distance', points: 50, earned: (s) => s.walkTests.length >= 2 && Math.max(...s.walkTests.slice(1)) > s.walkTests[0] },
  { id: 'journal', emoji: '📸', title: 'Healing tracker', how: 'Take 3 skin journal photos', points: 10, earned: (s) => s.journal >= 3 },
  { id: 'streak7', emoji: '🔥', title: 'One good week', how: 'Use Super Health 7 days in a row', points: 30, earned: (s) => s.checkin.days >= 7 },
  { id: 'streak30', emoji: '🌟', title: 'A whole month', how: 'Use Super Health 30 days in a row', points: 80, earned: (s) => s.checkin.days >= 30 },
  { id: 'walk3', emoji: '👟', title: 'On the move', how: 'Hit your step goal 3 days in a row', points: 20, earned: (s) => s.walking.days >= 3 },
  { id: 'walk14', emoji: '🏃', title: 'Walking habit', how: 'Hit your step goal 14 days in a row', points: 60, earned: (s) => s.walking.days >= 14 },
  { id: 'miles100', emoji: '🗺️', title: '100 miles', how: 'Walk 100 miles (tracked by your phone)', points: 60, earned: (s) => Object.values(s.steps).reduce((a, b) => a + b, 0) / 2100 >= 100 },
  { id: 'share', emoji: '📣', title: 'Cheer squad', how: 'Share your week with family', points: 10, earned: (s) => (s.events.share ?? 0) >= 1 },
];

export const LEVELS = [
  { at: 0, name: 'Getting started', emoji: '🌱' },
  { at: 40, name: 'Taking charge', emoji: '💪' },
  { at: 120, name: 'On a roll', emoji: '🚀' },
  { at: 250, name: 'Health champion', emoji: '🏅' },
  { at: 450, name: 'Super Health hero', emoji: '🦸' },
];

export async function getStats(): Promise<Stats> {
  const id = activeId();
  const [events, days, steps, goalS, wins, interview, facts, visits, readings, journal] = await Promise.all([
    json<Record<string, number>>(EVENTS_KEY, {}),
    json<string[]>(DAYS_KEY, []),
    refreshSteps(),
    require('@/lib/step-goal').loadStepGoal() as Promise<number>,
    json<Win[]>('hsl-wins', []),
    AsyncStorage.getItem(INTERVIEW_KEY).catch(() => null),
    loadFacts(id).catch(() => []),
    // Visit summaries live in the record now (visit-store.ts); the kv list is the web stand-in.
    import('@/lib/visit-store').then((m) => m.loadVisitSummaries()).catch(() => json<unknown[]>('hsl-visits', [])),
    loadReadings().catch(() => []),
    json<unknown[]>(`hsl-journal-${id}`, []),
  ]);
  const goal = goalS || 7000;
  const daySet = new Set(days);
  const walkTests = facts
    .filter((f) => f.text.startsWith('6-minute walk test'))
    .sort((a, b) => a.at - b.at)
    .map((f) => parseInt(f.text.match(/about ([\d,]+) feet/)?.[1]?.replace(/,/g, '') ?? '0', 10));
  return {
    events,
    days,
    steps,
    goal,
    wins,
    savedYear: totalSaved(wins, startOfYear()),
    savedAll: totalSaved(wins),
    interview: interview === '1',
    covered: facts.some((f) => f.kind === 'insurance') || (events.coverage ?? 0) > 0,
    visits: visits.length,
    readings: readings.length,
    walkTests,
    journal: journal.length,
    checkin: streak((d) => daySet.has(d)),
    walking: streak((d) => (steps[d] ?? 0) >= goal),
  };
}

export function level(points: number) {
  let i = 0;
  while (i + 1 < LEVELS.length && points >= LEVELS[i + 1].at) i++;
  const cur = LEVELS[i];
  const next = LEVELS[i + 1];
  return { ...cur, index: i + 1, next, toNext: next ? next.at - points : 0, pct: next ? (points - cur.at) / (next.at - cur.at) : 1 };
}

export type Progress = { stats: Stats; earned: Badge[]; locked: Badge[]; points: number; level: ReturnType<typeof level> };

export async function getProgress(): Promise<Progress> {
  const stats = await getStats();
  const earned = BADGES.filter((b) => b.earned(stats));
  const points = earned.reduce((a, b) => a + b.points, 0);
  return { stats, earned, locked: BADGES.filter((b) => !earned.includes(b)), points, level: level(points) };
}

/** Celebrate any badge or level that's new since last time. */
let checking = false;
export async function checkBadges() {
  if (checking) return;
  checking = true;
  try {
    const p = await getProgress();
    const seen = await json<{ badges: string[]; level: number } | null>(EARNED_KEY, null);
    const ids = p.earned.map((b) => b.id);
    await AsyncStorage.setItem(EARNED_KEY, JSON.stringify({ badges: ids, level: p.level.index }));
    if (!seen) return; // first run: don't throw a pile of confetti for old progress
    const fresh = p.earned.filter((b) => !seen.badges.includes(b.id));
    if (p.level.index > seen.level) celebrate(`Level up! You’re now ${p.level.name}`, p.level.emoji);
    else if (fresh[0]) celebrate(`New badge: ${fresh[0].title}`, fresh[0].emoji);
  } finally {
    checking = false;
  }
}
