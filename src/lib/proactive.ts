import AsyncStorage from '@/lib/store';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { translate, type MessageKey } from '@/i18n';
import { loadDueChecks } from '@/lib/due-checks-load';
import { liveGraph } from '@/lib/graph-ui/use-graph';
import { healthAvailable, healthTrends } from '@/lib/health';
import { savedLang } from '@/lib/i18n';
import { HEALTH_LINKED_KEY, INTERVIEW_KEY, loadFacts } from '@/lib/memory';
import { notifyKey, tuneAll, worthNotifying, type OfficialAlert } from '@/lib/official-weather';
import { activeId } from '@/lib/people';
import { loadForm } from '@/lib/profile';
import { loadReadings } from '@/lib/readings';
import { openFollowUps } from '@/lib/visit-store';
import { loadRefills, refillDaysLeft } from '@/lib/refills';
import { riskGroups } from '@/lib/triggers';
import { isSensitiveName } from '@/lib/sensitive';
import { aqiBand, conditions, heatBand, type Conditions } from '@/lib/weather';
import { fetchOfficialAlerts } from '@/lib/weather-triggers';

/**
 * The proactive helper: looks across everything on the phone and speaks up first.
 * Refills running out, blood pressure creeping up, a follow-up that's due, a bill still unpaid,
 * a new medicine to check in on. No AI needed to notice; the AI helps once you tap.
 */
export type Nudge = { id: string; emoji: string; title: string; body: string; label: string; route: string; urgent?: boolean };

const DAY = 86_400_000;
const SNOOZE_KEY = 'hsl-nudge-snooze';
const NOTIF_KEY = 'hsl-nudge-notif';
const MORNING_KEY = 'hsl-nudge-morning';
// Apple Health is read at most every 30 minutes, so opening Home stays instant.
let trendsCache: { at: number; v: Awaited<ReturnType<typeof healthTrends>> | null } | null = null;
async function trendsCached() {
  if (!trendsCache || Date.now() - trendsCache.at > 30 * 60_000) trendsCache = { at: Date.now(), v: await healthTrends().catch(() => null) };
  return trendsCache.v;
}
const chat = (q: string) => `/tools/chat?q=${encodeURIComponent(q)}`;

async function json<T>(key: string, empty: T): Promise<T> {
  try {
    const s = await AsyncStorage.getItem(key);
    return s ? (JSON.parse(s) as T) : empty;
  } catch {
    return empty;
  }
}

// ---------- Heat and air, personal ----------
const HEAT_MEDS: [RegExp, string][] = [
  [/furosemide|lasix|hydrochlorothiazide|hctz|chlorthalidone|torsemide|bumetanide|spironolactone/i, 'water pills make you lose fluid faster'],
  [/metoprolol|atenolol|propranolol|carvedilol|bisoprolol|nebivolol/i, 'beta blockers make it harder for your body to cool down'],
  [/lisinopril|enalapril|ramipril|losartan|valsartan|olmesartan|irbesartan/i, 'blood pressure pills plus heat can make you dizzy'],
  [/empagliflozin|jardiance|dapagliflozin|farxiga|canagliflozin|invokana/i, 'your diabetes pill makes dehydration more likely'],
  [/insulin|ozempic|semaglutide|mounjaro|tirzepatide|trulicity/i, 'keep your injectable out of the heat and the sun'],
  [/lithium/i, 'lithium levels can rise when you sweat a lot'],
  [/oxybutynin|diphenhydramine|benadryl|amitriptyline|quetiapine|olanzapine/i, 'this medicine can stop you sweating normally'],
];
let wxCache: { at: number; v: Conditions | null; official: OfficialAlert[] } | null = null;

/** Only if location is already allowed: never asks from the background. */
async function heatAirNudges(person: string): Promise<Nudge[]> {
  if (Platform.OS === 'web') return [];
  const Location = await import('expo-location');
  const perm = await Location.getForegroundPermissionsAsync().catch(() => null);
  if (!perm?.granted) return [];
  if (!wxCache || Date.now() - wxCache.at > 60 * 60_000) {
    const pos = (await Location.getLastKnownPositionAsync().catch(() => null)) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low }).catch(() => null));
    const [v, o] = pos
      ? await Promise.all([conditions(pos.coords.latitude, pos.coords.longitude).catch(() => null), fetchOfficialAlerts(pos.coords.latitude, pos.coords.longitude).catch(() => null)])
      : [null, null];
    wxCache = { at: Date.now(), v, official: o?.alerts ?? [] };
  }
  const w = wxCache.v;
  const official = wxCache.official;
  if (!w && !official.length) return [];
  const f = await loadForm(person).catch(() => null);
  const facts = await loadFacts(person).catch(() => []);
  const age = parseInt(f?.age ?? '', 10);
  // A condition that is only possible (condition-status.ts) doesn't tune alerts as if it were a diagnosis.
  const tuned = tuneAll(official, riskGroups(f?.on ?? [], facts.filter((x) => !x.unconfirmed).map((x) => x.text), Number.isFinite(age) ? age : null)).filter(worthNotifying);
  const lang = await savedLang().catch(() => 'en');
  // Official alerts first; they replace the app's own heat or air nudge of the same kind (no double nudge).
  const officialNudges: Nudge[] = tuned.slice(0, 2).map((x) => ({
    id: `nws-${notifyKey(x.alert)}`,
    emoji: '⚠️',
    title: translate('wxalerts.nudgeTitle', lang, { event: x.alert.event }),
    // Never names the person's condition: this text can reach the lock screen.
    body: translate(x.forYou.length ? 'wxalerts.nudgeBodyYou' : 'wxalerts.nudgeBody', lang),
    label: translate('wxalerts.nudgeLabel', lang),
    route: '/tools/alerts',
    urgent: x.level >= 3,
  }));
  const hasHeat = tuned.some((x) => x.alert.kind === 'heat');
  const hasAir = tuned.some((x) => x.alert.kind === 'air' || x.alert.kind === 'fire');
  if (!w) return officialNudges;
  const meds = [f?.meds ?? '', ...facts.filter((x) => x.kind === 'med').map((x) => x.text)].join(' ');
  const conds = f?.on ?? [];
  const lungs = facts.some((x) => /asthma|copd|emphysema|bronchitis|lung/i.test(x.text));
  const heartish = conds.some((c) => ['c_heart', 'c_bp', 'c_sugar', 'c_kidney', 's_preg'].includes(c)) || parseInt(f?.age ?? '0', 10) >= 65;
  const day = Math.floor(Date.now() / DAY);
  const out: Nudge[] = [...officialNudges];
  const feels = w.maxFeelsF ?? w.feelsF ?? 0;
  const hb = heatBand(feels);
  const medWhy = HEAT_MEDS.filter(([re]) => re.test(meds)).map(([, why]) => why);
  if (!hasHeat && (hb.level >= 2 || (hb.level >= 1 && (medWhy.length || heartish))))
    out.push({
      id: `heat-${day}`,
      emoji: '🌡️',
      title: `Feels like ${Math.round(feels)}° today: ${hb.label.toLowerCase()}`,
      body: [medWhy.length ? `Extra care for you: ${medWhy.slice(0, 2).join('; ')}.` : heartish ? 'Your health makes heat harder on the body.' : '', 'Drink water before you feel thirsty, stay in the shade or AC from noon to 5, and check on older family.']
        .filter(Boolean)
        .join(' '),
      label: 'What should I do?',
      route: '/tools/alerts',
      urgent: hb.level >= 3 && (medWhy.length > 0 || heartish),
    });
  if (w.aqi != null && !hasAir) {
    const ab = aqiBand(w.aqi);
    if (ab.level >= 3 || (ab.level >= 2 && (lungs || heartish)))
      out.push({
        id: `air-${day}`,
        emoji: '😷',
        title: `Air quality is ${ab.label.toLowerCase()} (${Math.round(w.aqi)})`,
        body: `${lungs ? 'With your lungs, keep your inhaler close. ' : heartish ? 'Dirty air is harder on the heart. ' : ''}Keep windows closed, skip hard exercise outside today, and wear an N95 if you must be out.`,
        label: 'See today’s air',
        route: '/tools/alerts',
        urgent: ab.level >= 4,
      });
  }
  return out;
}

export async function snooze(id: string, days = 3) {
  const s = await json<Record<string, number>>(SNOOZE_KEY, {});
  s[id] = Date.now() + days * DAY;
  await AsyncStorage.setItem(SNOOZE_KEY, JSON.stringify(s));
}

/** Everything worth mentioning right now, most important first. */
export async function findNudges(): Promise<Nudge[]> {
  const now = Date.now();
  const out: Nudge[] = [];
  const person = activeId();

  // Heat and air, personal to their medicines and conditions.
  out.push(...(await heatAirNudges(person).catch(() => [])));

  // Refills running out (the person's prescriptions, lib/refills.ts).
  for (const r of await loadRefills(person).catch(() => [])) {
    const left = refillDaysLeft(r, now);
    if (left <= 5)
      out.push({
        id: `refill-${r.id}-${r.filled}`,
        emoji: '💊',
        // A private medicine (HIV, PrEP, opioid treatment…) is never named on a lock screen or on Home.
        title: ((n) => (left <= 0 ? `${n} may have run out` : `${n} runs out in ${left} day${left === 1 ? '' : 's'}`))(isSensitiveName(r.name) ? 'A medicine' : r.name),
        body: 'Call the pharmacy now so you don’t miss a dose. Ask if a 90-day supply or a discount card is cheaper.',
        label: 'Plan my refill',
        route: '/tools/refills',
        urgent: left <= 2,
      });
  }

  // Blood pressure trend from saved readings.
  // loadReadings gives the newest first; here the newest is last.
  const bp = (await loadReadings(person).catch(() => [])).filter((r) => r.kind === 'bp' && r.sys).sort((a, b) => a.t - b.t);
  if (bp.length >= 4) {
    const recent = bp.slice(-3);
    const before = bp.slice(-8, -3);
    const avg = (xs: typeof bp) => xs.reduce((a, r) => a + (r.sys ?? 0), 0) / xs.length;
    if (before.length && avg(recent) - avg(before) >= 8)
      out.push({
        id: `bp-up-${bp.at(-1)!.t}`,
        emoji: '❤️',
        title: 'Your blood pressure is creeping up',
        body: `Your last 3 readings average ${Math.round(avg(recent))}, up from about ${Math.round(avg(before))}. Worth a look before it becomes a problem.`,
        label: 'What can I do?',
        route: chat('My blood pressure readings have been going up lately. What could be causing it and what should I do?'),
      });
  }

  // Very high, even when it's the only reading saved: same numbers as readings.ts. A week later it's old news.
  const last = bp.at(-1);
  if (last && now - last.t < 7 * DAY && ((last.sys ?? 0) >= 180 || (last.dia ?? 0) >= 120))
    out.unshift({
      id: `bp-very-${last.t}`,
      emoji: '🚨',
      title: 'Your last blood pressure was very high',
      body: 'Call your doctor today. If you have chest pain, trouble breathing, weakness or trouble speaking, call 911.',
      label: 'Where should I go?',
      route: '/tools/triage',
      urgent: true,
    });

  // Follow-ups from visit notes: open follow-up orders in the person's record (visit-store.ts), not yet booked.
  for (const f of await openFollowUps(person).catch(() => [])) {
    const due = Date.parse(`${f.due}T12:00:00`);
    if (isNaN(due)) continue;
    const d = Math.round((due - now) / DAY);
    if (d <= 7 && d >= -21)
      out.push({
        id: `fu-${f.key}`,
        emoji: '🗓️',
        title: d < 0 ? `Follow-up overdue: ${f.what}` : `Follow-up ${d === 0 ? 'today' : `in ${d} days`}: ${f.what}`,
        body: 'From your doctor visit notes. Have you booked it? If cost is the worry, ask about a sliding-scale clinic.',
        label: 'Help me book it',
        route: '/tools/call',
        urgent: d < 0,
      });
  }

  // Bills that are still sitting there.
  const facts = await loadFacts(person).catch(() => []);
  for (const f of facts.filter((x) => x.kind === 'money' && /bill/i.test(x.text) && now - x.at > 7 * DAY && now - x.at < 120 * DAY).slice(0, 2))
    out.push({
      id: `bill-${f.id}`,
      emoji: '🧾',
      title: 'Still have that medical bill?',
      body: `${f.text}. Most nonprofit hospitals must lower or forgive bills for people who qualify. It takes about 10 minutes to ask.`,
      label: 'Lower this bill',
      route: '/tools/aid',
    });

  // New medicines worth checking in on (from the health graph or saved facts). Read as a cloud AI would
  // (audience 'cloud'): a private medicine never shows on Home.
  const rt = await liveGraph(person, 1500).catch(() => null);
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const meds = rt ? await rt.query.nodes({ layer: 'thing', kind: 'medicine', state: ['current'], limit: 200 }, { scope: person, audience: 'cloud' }).catch(() => []) : [];
  const newMeds = [
    ...meds.filter((n) => !!n.first_on && n.first_on.length === 10 && n.first_on <= day(now - 3 * DAY) && n.first_on > day(now - 21 * DAY)).map((n) => ({ id: n.id, name: n.name })),
    ...facts.filter((x) => x.kind === 'med' && now - x.at > 3 * DAY && now - x.at < 21 * DAY).map((x) => ({ id: x.id, name: x.text.split(/[·,(]/)[0].trim() })),
  ];
  const med = newMeds[0];
  if (med)
    out.push({
      id: `newmed-${med.id}`,
      emoji: '🙂',
      title: isSensitiveName(med.name) ? 'How is your new medicine going?' : `How is ${med.name} going?`,
      body: 'New medicines can take a few weeks to settle. Tell me about any side effects and I’ll help you decide if it’s worth a call.',
      label: 'Check in',
      route: chat(`I started ${med.name} recently. Here's how it's going: `),
    });

  // Skin journal: keep the photo streak going.
  const journal = await json<{ t: number }[]>(`hsl-journal-${person}`, []);
  const lastPhoto = journal.at(-1)?.t ?? 0;
  if (journal.length && now - lastPhoto > 2 * DAY && now - lastPhoto < 30 * DAY)
    out.push({ id: `journal-${Math.floor(now / DAY)}`, emoji: '📸', title: 'Time for today’s healing photo', body: 'Same spot, same light. It makes the side-by-side much clearer for your doctor.', label: 'Take it now', route: '/tools/journal' });

  // Steps: a gentle evening nudge.
  if (healthAvailable() && (await AsyncStorage.getItem(HEALTH_LINKED_KEY)) === '1' && new Date().getHours() >= 16) {
    const t = await trendsCached();
    const days = t?.stepsByDay ?? [];
    const today = days.at(-1)?.steps ?? 0;
    const avg = days.slice(0, -1).reduce((a, d) => a + d.steps, 0) / Math.max(1, days.length - 1);
    if (avg > 1500 && today < avg * 0.5)
      out.push({ id: `steps-${Math.floor(now / DAY)}`, emoji: '👟', title: 'A short walk would help today', body: `You’re at ${today.toLocaleString('en-US')} steps, about half your usual. Even 10 minutes after dinner helps blood sugar and sleep.`, label: 'Should I go now?', route: chat('Should I go for a walk right now?') });
  }

  // Walk test every month.
  const walk = facts.filter((x) => x.text.startsWith('6-minute walk test')).at(-1);
  if (walk && now - walk.at > 30 * DAY) out.push({ id: `walk-${Math.floor(walk.at / DAY)}`, emoji: '🚶', title: 'Time to repeat your walk test', body: 'It’s been a month. See if your distance went up.', label: 'Start the walk test', route: '/tools/walk-test' });

  // Weight, pulse and the checks they already use, when it has been a while: after everything above.
  const check = (await loadDueChecks(person).catch(() => []))[0];
  if (check) {
    const lang = await savedLang();
    const tr = (k: MessageKey, v?: Record<string, string>) => translate(k, lang, v);
    out.push({
      id: `check-${check.id}-${check.last ?? 'never'}`,
      emoji: '📋',
      title: ['weight', 'pulse', 'bp'].includes(check.id) ? tr(`home.due_${check.id}` as MessageKey) : tr('home.dueAgain', { name: tr(`tools.n_${check.id}` as MessageKey) }),
      body: tr('home.dueSub'),
      label: tr('home.dueGo'),
      route: check.route,
    });
  }

  // Getting set up.
  if ((await AsyncStorage.getItem(INTERVIEW_KEY)) !== '1')
    out.push({ id: 'interview', emoji: '🎙️', title: 'Let me get to know you', body: 'Two minutes of questions and everything in Super Health fits you, including help with coverage and costs.', label: 'Start', route: '/tools/interview' });

  const snoozed = await json<Record<string, number>>(SNOOZE_KEY, {});
  const list = out.filter((n) => !(snoozed[n.id] > now));
  return [...list.filter((n) => n.urgent), ...list.filter((n) => !n.urgent)];
}

// ---------- Morning heads-up notification ----------
export const morningOn = async () => (await AsyncStorage.getItem(MORNING_KEY)) === '1';

export async function setMorning(on: boolean) {
  await AsyncStorage.setItem(MORNING_KEY, on ? '1' : '0');
  if (!on) {
    const id = await AsyncStorage.getItem(NOTIF_KEY);
    if (id) await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
  }
}

/** Schedule tomorrow morning's heads-up with the most important nudge. Called whenever Home opens. */
export async function scheduleMorning(nudges: Nudge[]) {
  if (Platform.OS === 'web' || !(await morningOn())) return;
  const perm = await Notifications.getPermissionsAsync().catch(() => null);
  if (!perm?.granted) return;
  const old = await AsyncStorage.getItem(NOTIF_KEY);
  if (old) await Notifications.cancelScheduledNotificationAsync(old).catch(() => {});
  const top = nudges[0];
  if (!top) return;
  const at = new Date();
  at.setDate(at.getDate() + (at.getHours() >= 8 ? 1 : 0));
  at.setHours(8, 23, 0, 0);
  const id = await Notifications.scheduleNotificationAsync({
    content: { title: `${top.emoji} ${top.title}`, body: nudges.length > 1 ? `${top.body}\n+${nudges.length - 1} more in Super Health` : top.body, sound: true },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at },
  });
  await AsyncStorage.setItem(NOTIF_KEY, id);
}
