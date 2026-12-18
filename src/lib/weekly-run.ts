/* eslint-disable @typescript-eslint/no-require-imports */
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';

import type { LabTestId } from '@/data/lab-tests';
import { translate, translateOr, type MessageKey, type Vars } from '@/i18n';
import { careTeamOf } from '@/lib/care-team';
import { isCameraEstimate } from '@/lib/camera-estimates';
import { healthSource } from '@/lib/health-source';
import { dbAvailable, getDB, serialWrite } from '@/lib/db';
import Engine from '@/lib/engine';
import type { Lang } from '@/lib/i18n';
import { loadLabSeries, usualRange } from '@/lib/lab-store';
import { peopleReady } from '@/lib/people';
import { loadForm, toProfile } from '@/lib/profile';
import { isDue, loadCheckIn } from '@/lib/profile-checkin';
import { loadReadings } from '@/lib/readings';
import { loadRefills, refillDaysLeft } from '@/lib/refills';
import { isSensitiveName } from '@/lib/sensitive';
import AsyncStorage from '@/lib/store';
import { todayLocal } from '@/lib/use-care';
import { buildWeeklyReview, isWeeklyDue, WEEK_MS, type WeeklyInput, type WeeklyReview, type WLab } from '@/lib/weekly-review';
import { completeness, doseOf, loadYou, YOU_KINDS, type YouData } from '@/lib/you';
import { localeOf } from '@/lib/format';
import { languageInfo } from '@/lib/languages';

/**
 * "Your week in health": when to make it, where it is kept, and the "it's ready" notification.
 * iOS background tasks are unreliable, so the review is made when the app opens and 7+ days have
 * passed since the last one, a few seconds after the first screen is up (never blocking startup).
 * The rule engine (weekly-review.ts) does the thinking; this file only gathers data and stores it.
 */
export type StoredReview = { id: string; review: WeeklyReview; narration: string | null; seenAt: number | null };
export type WeeklyPrefs = { hour: number; notify: boolean };

const WEB_KEY = 'weekly:reviews-web';
const PREFS_KEY = 'weekly:prefs';
const NOTIF_KEY = 'weekly:notif';
export const LEARN_KEY = 'learn:enabled';
const MAX_KEPT = 104;

/* ---------------- change notices ---------------- */
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

/* ---------------- storage ---------------- */
type Row = { id: string; data: string; narration: string | null; seen_at: number | null };
const fromRow = (r: Row): StoredReview | null => {
  try {
    return { id: r.id, review: JSON.parse(r.data) as WeeklyReview, narration: r.narration, seenAt: r.seen_at };
  } catch {
    return null;
  }
};
async function webAll(): Promise<StoredReview[]> {
  try {
    return JSON.parse((await AsyncStorage.getItem(WEB_KEY)) ?? '[]') as StoredReview[];
  } catch {
    return [];
  }
}
const webSave = (xs: StoredReview[]) => AsyncStorage.setItem(WEB_KEY, JSON.stringify(xs.slice(0, MAX_KEPT))).catch(() => {});

/** Past reviews for a person, newest first. */
export async function listReviews(personId: string, limit = 52): Promise<StoredReview[]> {
  if (!dbAvailable) return (await webAll()).filter((r) => r.review.personId === personId).slice(0, limit);
  const rows = await getDB()!.getAllAsync<Row>('SELECT id, data, narration, seen_at FROM weekly_reviews WHERE person_id = ? ORDER BY created_at DESC LIMIT ?', personId, limit);
  return rows.map(fromRow).filter((x): x is StoredReview => !!x);
}

export async function latestReview(personId: string): Promise<StoredReview | null> {
  return (await listReviews(personId, 1))[0] ?? null;
}

export async function getReview(id: string): Promise<StoredReview | null> {
  if (!dbAvailable) return (await webAll()).find((r) => r.id === id) ?? null;
  const r = await getDB()!.getFirstAsync<Row>('SELECT id, data, narration, seen_at FROM weekly_reviews WHERE id = ?', id);
  return r ? fromRow(r) : null;
}

async function saveReview(r: WeeklyReview): Promise<StoredReview> {
  const id = `${r.personId}-${r.createdAt}`;
  const s: StoredReview = { id, review: r, narration: null, seenAt: null };
  if (!dbAvailable) await webSave([s, ...(await webAll())]);
  else
    await serialWrite(() =>
      getDB()!.runAsync(
        'INSERT OR REPLACE INTO weekly_reviews (id, person_id, created_at, period_start, period_end, data) VALUES (?, ?, ?, ?, ?, ?)',
        id,
        r.personId,
        r.createdAt,
        r.periodStart,
        r.periodEnd,
        JSON.stringify(r),
      ),
    );
  emit();
  return s;
}

export async function setNarration(id: string, text: string) {
  if (!dbAvailable) await webSave((await webAll()).map((r) => (r.id === id ? { ...r, narration: text } : r)));
  else await serialWrite(() => getDB()!.runAsync('UPDATE weekly_reviews SET narration = ? WHERE id = ?', text, id));
  emit();
}

/** Opened: remember it, and cancel the "ready" notification if it hasn't gone off yet. */
export async function markSeen(id: string) {
  const at = Date.now();
  if (!dbAvailable) await webSave((await webAll()).map((r) => (r.id === id && !r.seenAt ? { ...r, seenAt: at } : r)));
  else await serialWrite(() => getDB()!.runAsync('UPDATE weekly_reviews SET seen_at = ? WHERE id = ? AND seen_at IS NULL', at, id));
  await cancelReadyNotice();
  emit();
}

/* ---------------- the "Learn about me" switch (owned elsewhere; read only) ---------------- */
export async function learnEnabled(): Promise<boolean> {
  const v = await AsyncStorage.getItem(LEARN_KEY).catch(() => null);
  return !(v === '0' || v === 'false' || v === 'off');
}

/* ---------------- gathering the data ---------------- */

/** Screening-plan tests (engine.js) → tests with a cash price. Same table as the hubs' "For you". */
const PLAN_TEST: [RegExp, LabTestId][] = [
  [/a1c|glucose|diabetes/i, 'a1c'],
  [/cholesterol|lipid/i, 'lipid'],
  [/kidney|metabolic|creatinine|uacr|liver/i, 'cmp'],
  [/thyroid|tsh/i, 'tsh'],
  [/vitamin d/i, 'vitd'],
  [/b12/i, 'b12'],
  [/blood count|cbc|anemia/i, 'cbc'],
];

const parseJSON = <T>(s: string | null | undefined, d: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : d;
  } catch {
    return d;
  }
};

const isEmpty = (d: YouData) => !d.meds.length && !d.conditions.length && !d.labs.length && !d.contacts.length && !d.visits.length && !d.loose.length && !d.notes.length;

/** Everything the rule engine needs, read from this phone. Null when the record is still empty. */
export async function loadWeeklyInput(personId: string, prev: StoredReview | null, now = Date.now()): Promise<WeeklyInput | null> {
  const you = await loadYou(personId);
  if (isEmpty(you)) return null;
  const sinceMs = prev ? prev.review.createdAt : now - WEEK_MS;
  const [series, form, refillsRaw, winsRaw, readings, steps, checkIn, learnOn, hsSteps, hsBp] = await Promise.all([
    loadLabSeries(personId).catch(() => []),
    loadForm(personId).catch(() => null),
    loadRefills(personId).catch(() => []),
    personId === 'me' ? AsyncStorage.getItem('hsl-wins').catch(() => null) : Promise.resolve(null),
    loadReadings(personId).catch(() => []),
    personId === 'me' ? (require('@/lib/progress') as typeof import('@/lib/progress')).refreshSteps().catch(() => ({})) : Promise.resolve({}),
    loadCheckIn(personId).catch(() => null),
    learnEnabled(),
    // The phone's health store (Apple Health on iOS, Health Connect on Android), through one adapter.
    personId === 'me' ? healthSource.steps(14).catch(() => []) : Promise.resolve([]),
    personId === 'me' ? healthSource.bloodPressure(sinceMs).catch(() => []) : Promise.resolve([]),
  ]);
  const stepsByDay: Record<string, number> = { ...(steps as Record<string, number>) };
  for (const d of hsSteps) stepsByDay[d.day] = Math.max(stepsByDay[d.day] ?? 0, d.steps);

  // When each lab row was added (for "new this week"), by row id.
  const addedAt = new Map<string, number>();
  for (const r of you.labs) for (const id of r.ids) addedAt.set(id, r.createdAt);
  const labs: WLab[] = series.map((s) => ({
    key: s.key,
    name: s.name || s.key.toUpperCase(),
    unit: s.latest.unit,
    sensitive: !!s.test?.sensitive || s.sensitive || isSensitiveName(s.name || s.key),
    range: usualRange(s.key, s.latest),
    points: s.points.filter((p) => !p.previousCopy && p.date).map((p) => ({ date: p.date!, value: p.value, text: p.text, addedAt: addedAt.get(p.id) ?? 0 })),
  }));
  // The web preview has no lab tables: use the record's rows.
  if (!dbAvailable && !labs.length)
    for (const r of you.labs) {
      const key = r.values.test_key ?? r.title;
      const v = parseFloat(r.values.value_text ?? '');
      let l = labs.find((x) => x.key === key);
      if (!l) labs.push((l = { key, name: r.title, unit: r.values.unit ?? null, sensitive: isSensitiveName(r.title) || isSensitiveName(key), range: null, points: [] }));
      l.points.push({ date: r.values.observed_on ?? new Date(r.createdAt).toISOString().slice(0, 10), value: isNaN(v) ? null : v, text: r.values.value_text ?? '', addedAt: r.createdAt });
      l.points.sort((a, b) => a.date.localeCompare(b.date));
    }

  const active = you.meds.filter((m) => !m.stoppedOn);
  const prices: WeeklyInput['prices'] = [];
  if (dbAvailable) {
    const repo = require('@/lib/repo') as typeof import('@/lib/repo');
    for (const m of active.slice(0, 12)) {
      const rows = (await Promise.all(m.ids.map((id) => repo.medPrices.forMedication(id).catch(() => [])))).flat().filter((r) => r.kind !== 'nadac' && r.price_cents > 0);
      if (!rows.length) continue;
      rows.sort((a, b) => a.price_cents - b.price_cents);
      const lo = rows[0];
      const hi = rows[rows.length - 1];
      prices.push({ med: m.title, low: { seller: lo.seller, cents: lo.price_cents }, high: hi !== lo ? { seller: hi.seller, cents: hi.price_cents } : null });
    }
  }

  const bp: WeeklyInput['bp'] = readings.filter((r) => r.kind === 'bp' && r.sys && r.dia).map((r) => ({ t: r.t, sys: r.sys!, dia: r.dia! }));
  bp.push(...hsBp);
  for (const v of you.vitals) {
    const m = /(\d{2,3})\s*\/\s*(\d{2,3})/.exec(v.values.value_text ?? '');
    const when = Date.parse(`${v.values.measured_on ?? ''}T12:00:00`);
    if (m && /blood pressure|presi[oó]n|tansyon|\bbp\b/i.test(v.title) && !isCameraEstimate(v.title) && !isNaN(when)) bp.push({ t: when, sys: +m[1], dia: +m[2] });
  }

  let screeningsDue: LabTestId[] = [];
  const age = form?.age ? parseInt(form.age, 10) || null : null;
  if (form && age) {
    try {
      const plan = Engine.plan(toProfile(form));
      screeningsDue = [...new Set(plan.tests.map((it) => PLAN_TEST.find(([re]) => re.test(it.r[1]))?.[1]).filter((x): x is LabTestId => !!x))];
    } catch {}
  }

  // Screenings and shots for this age and sex (MyHealthfinder): the saved copy, refreshed at most once a
  // month. Only age and sex are sent. Offline or no age: none, and the review still works.
  let prevention: WeeklyInput['prevention'] = [];
  const sex = form?.sex === 'F' || form?.sex === 'M' ? form.sex : null;
  if (age && sex) {
    const lw = require('@/lib/lab-words') as typeof import('@/lib/lab-words');
    const lang = (await AsyncStorage.getItem('hsl-lang').catch(() => null)) ?? 'en';
    const r = await lw.preventionFor(age, sex, lang).catch(() => null);
    prevention = (r?.items ?? []).map((x) => ({ id: x.id, title: x.title, kind: x.kind, sensitive: x.sensitive, homeTest: x.homeTest, labTest: x.labTest }));
  }

  const learned: WeeklyInput['learned'] = [];
  for (const k of YOU_KINDS) {
    if (k === 'documents') continue;
    for (const r of you[k]) {
      if (r.createdAt < sinceMs) continue;
      // Personal facts and notes always; other rows when they came from a photo, the chat or the AI rather than a form.
      if (k === 'loose' || k === 'notes' || r.sources.some((s) => s !== 'typed' && s !== 'migrated')) learned.push({ id: r.id, kind: k, text: r.title, addedAt: r.createdAt });
    }
  }

  return {
    personId,
    now,
    today: todayLocal(),
    sinceMs,
    age,
    labs,
    meds: you.meds.map((m) => {
      const d = doseOf(you, m);
      return { id: m.id, name: m.title, addedAt: m.createdAt, stoppedOn: m.stoppedOn ?? null, dose: d ? d.mode : null };
    }),
    // "New condition" lines name only real diagnoses: not one the record lists as possible (condition-status.ts).
    conditions: you.conditions.filter((c) => !c.unconfirmed).map((c) => ({ name: c.title, addedAt: c.createdAt })),
    visits: you.visits.map((v) => ({
      date: v.values.visited_on ?? '',
      doctor: v.values.doctor ?? '',
      addedAt: v.createdAt,
      followUpOn: v.values.follow_up_on ?? null,
      followUp: v.values.follow_up ?? '',
    })),
    doctors: careTeamOf(you).map((d) => ({ id: d.id, name: d.name, phone: d.phone, isPrimary: d.isPrimary })),
    refills: refillsRaw.map((r) => ({ name: r.name, daysLeft: refillDaysLeft(r, now) })),
    prices,
    bp,
    steps: stepsByDay,
    wins: parseJSON<{ t: number; text: string; saved?: number }[]>(winsRaw, []),
    profile: { pct: Math.round(completeness(you).score * 100), prevPct: prev ? prev.review.stats.profilePct : null },
    learned,
    facts: [...you.loose, ...you.notes].map((r) => r.title),
    uninsured: you.person?.insurance === 'none',
    checkInDue: !!checkIn && isDue(checkIn, now),
    screeningsDue,
    learnOn,
    prevention,
  };
}

/* ---------------- making it ---------------- */

let running: Promise<StoredReview | null> | null = null;

/** Make a review now (the screen's "Make my first review"), whatever the date. */
export function runWeeklyNow(personId = 'me'): Promise<StoredReview | null> {
  if (running) return running;
  running = (async () => {
    await peopleReady;
    const prev = await latestReview(personId);
    const input = await loadWeeklyInput(personId, prev);
    if (!input) return null;
    const review = buildWeeklyReview(input);
    // Steadiness checks and weather check-ins (lib/sensor-weekly.ts) join "What changed".
    const sensor = require('@/lib/sensor-weekly') as typeof import('@/lib/sensor-weekly');
    review.changed.push(...(await sensor.sensorWeekLines(personId, input.sinceMs).catch(() => [])));
    return saveReview(review);
  })().finally(() => {
    running = null;
  });
  return running;
}

/** App start (called a few seconds after the first screen): make the review if 7+ days have passed, then schedule "it's ready". */
export async function weeklyAtStartup(personId = 'me'): Promise<void> {
  await peopleReady;
  const prev = await latestReview(personId);
  if (!isWeeklyDue(prev?.review.createdAt ?? null, Date.now())) return;
  const made = await runWeeklyNow(personId);
  if (made) await scheduleReadyNotice();
}

/* ---------------- the "ready" notification ---------------- */

export async function loadPrefs(): Promise<WeeklyPrefs> {
  const p = parseJSON<Partial<WeeklyPrefs>>(await AsyncStorage.getItem(PREFS_KEY).catch(() => null), {});
  let hour = p.hour;
  if (hour == null) {
    // Someone who works nights hears about it in the evening.
    const you = await loadYou('me').catch(() => null);
    hour = you && [...you.loose, ...you.notes].some((r) => /night shift|work(s|ing)? nights?|trabajo de noche|travay lannwit/i.test(r.title)) ? 18 : 9;
  }
  return { hour, notify: p.notify ?? true };
}

export async function savePrefs(p: WeeklyPrefs) {
  await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(p)).catch(() => {});
  if (!p.notify) await cancelReadyNotice();
}

const CHANNEL = 'weekly-review';
/** Android 8+: notifications need a channel (and Android 13 asks for permission only once one exists). No-op elsewhere. */
export async function ensureWeeklyChannel(title: string) {
  if (Platform.OS !== 'android') return;
  const Notifications = require('expo-notifications') as typeof import('expo-notifications');
  await Notifications.setNotificationChannelAsync(CHANNEL, { name: title, importance: Notifications.AndroidImportance.DEFAULT }).catch(() => null);
}

async function cancelReadyNotice() {
  if (Platform.OS === 'web') return;
  const id = await AsyncStorage.getItem(NOTIF_KEY).catch(() => null);
  if (!id) return;
  const Notifications = require('expo-notifications') as typeof import('expo-notifications');
  await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
  await AsyncStorage.removeItem(NOTIF_KEY).catch(() => {});
}

/** The next time on the clock at `hour`:00 that is at least a minute away. */
export function nextAt(hour: number, now = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, 0, 0, 0);
  if (d.getTime() < now.getTime() + 60_000) d.setDate(d.getDate() + 1);
  return d;
}

/**
 * "Your week in health is ready", at the person's time. The words never carry health details.
 * Never asks for permission by itself: only scheduled when notifications are already allowed.
 */
export async function scheduleReadyNotice(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const prefs = await loadPrefs();
  if (!prefs.notify) return false;
  try {
    const Notifications = require('expo-notifications') as typeof import('expo-notifications');
    if (!(await Notifications.getPermissionsAsync()).granted) return false;
    await cancelReadyNotice();
    const v = await AsyncStorage.getItem('hsl-lang').catch(() => null);
    const lang: Lang = languageInfo(v)?.code ?? 'en';
    await ensureWeeklyChannel(translate('weekly.title', lang));
    const id = await Notifications.scheduleNotificationAsync({
      content: { title: translate('weekly.notifTitle', lang), body: translate('weekly.notifBody', lang), data: { url: '/tools/week-review' } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: nextAt(prefs.hour), channelId: CHANNEL },
    });
    await AsyncStorage.setItem(NOTIF_KEY, id).catch(() => {});
    return true;
  } catch (e) {
    console.warn('weekly notice', e);
    return false;
  }
}

/* ---------------- words ---------------- */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const fmtDate = (d: string, lang: Lang, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }) => {
  const t = Date.parse(`${d}T12:00:00`);
  return isNaN(t) ? d : new Date(t).toLocaleDateString(localeOf(lang), opts);
};

/** Translate a review line: dates in the person's way, test ids as test names. */
export function reviewText(key: MessageKey, vars: Vars, lang: Lang): string {
  const out: Vars = {};
  for (const [k, v] of Object.entries(vars)) {
    if (typeof v === 'string' && DATE_RE.test(v)) out[k] = fmtDate(v, lang);
    else if (k === 'test' && typeof v === 'string') out[k] = translateOr(`labs.t_${v}`, lang, v.toUpperCase());
    else out[k] = v;
  }
  return translate(key, lang, out);
}

/* ---------------- hooks ---------------- */

/** The newest review and the history for a person; refreshes on focus and when a review is made or seen. */
export function useWeekly(personId = 'me') {
  const [list, setList] = useState<StoredReview[] | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const reload = useCallback(() => {
    let live = true;
    listReviews(personId)
      .then((xs) => {
        if (!live) return;
        setList(xs);
        setLoadedAt(Date.now());
      })
      .catch(() => live && setList([]));
    return () => {
      live = false;
    };
  }, [personId]);
  useFocusEffect(reload);
  useEffect(() => {
    const f = () => void reload();
    subs.add(f);
    return () => {
      subs.delete(f);
    };
  }, [reload]);
  const latest = list?.[0] ?? null;
  /** Made in the last two weeks (Home shows only a recent review). */
  const recent = !!latest && loadedAt - latest.review.createdAt <= 14 * 86_400_000;
  return { list, latest, recent, reload };
}
