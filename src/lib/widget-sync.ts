import AsyncStorage from '@/lib/store';

import { loadIce } from '@/lib/emergency';
import Engine from '@/lib/engine';
import { getStats } from '@/lib/progress';
import { loadForm } from '@/lib/profile';
import { loadRefills, refillDaysLeft } from '@/lib/refills';
import { loadReminders, type Reminder } from '@/lib/reminders';
import { isSensitiveName } from '@/lib/sensitive';
import { syncEmergency, syncToday, widgetPillsTaken, widgetsSupported } from '@/widgets/widgets';

/**
 * Keeps the home screen and Lock Screen widgets current. Called when the app opens, comes back to the
 * front, and after anything they show changes. Widgets only show what's already on this phone.
 */
const DAY = 86_400_000;
const today = () => new Date().toISOString().slice(0, 10);
export const pillsKey = (d = today()) => `hsl-pills-${d}`;

function nextTime(r: Reminder): number | null {
  const now = new Date();
  if (r.repeat === 'once') return (r.date ?? 0) > now.getTime() ? r.date! : null;
  const d = new Date(now);
  d.setHours(r.hour, r.minute, 0, 0);
  if (r.repeat === 'daily') return d.getTime() > now.getTime() ? d.getTime() : d.getTime() + DAY;
  const want = (r.weekday ?? 2) - 1; // 0 = Sunday
  let add = (want - d.getDay() + 7) % 7;
  if (add === 0 && d.getTime() <= now.getTime()) add = 7;
  return d.getTime() + add * DAY;
}

export async function pillsTakenToday(): Promise<number> {
  const local = parseInt((await AsyncStorage.getItem(pillsKey())) ?? '0', 10) || 0;
  const w = await widgetPillsTaken(today());
  return Math.max(local, w ?? 0);
}

export async function setPillsTaken(n: number) {
  await AsyncStorage.setItem(pillsKey(), String(Math.max(0, n)));
  syncWidgets().catch(() => {});
}

let running = false;
export async function syncWidgets() {
  if (!widgetsSupported || running) return;
  running = true;
  try {
    const [stats, rems, form, ice, refillsS, taken] = await Promise.all([
      getStats().catch(() => null),
      loadReminders().catch(() => []),
      loadForm().catch(() => null),
      loadIce().catch(() => null),
      loadRefills('me').catch(() => []),
      pillsTakenToday(),
    ]);
    const next = rems
      .map((r) => ({ r, t: nextTime(r) }))
      .filter((x): x is { r: Reminder; t: number } => x.t != null)
      .sort((a, b) => a.t - b.t)[0];
    // A private medicine (HIV, PrEP, opioid treatment…) is never named on the Home Screen.
    const soonest = refillsS
      .map((r) => ({ name: isSensitiveName(r.name) ? 'A medicine' : r.name, left: refillDaysLeft(r) }))
      .sort((a, b) => a.left - b.left)[0];
    const medsTotal = form?.meds ? Engine.matchMeds(form.meds).found.length + Engine.matchMeds(form.meds).unknown.length : 0;
    const stepsToday = stats?.steps?.[today()];
    syncToday({
      steps: stepsToday == null ? -1 : stepsToday,
      goal: stats?.goal ?? 7000,
      streak: stats?.checkin.days ?? 0,
      refill: soonest ? (soonest.left <= 0 ? `${soonest.name}: refill now` : `${soonest.name}: ${soonest.left} day${soonest.left === 1 ? '' : 's'} left`) : '',
      reminder: next ? `${new Date(next.t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} · ${next.r.title}`.slice(0, 48) : '',
      medsTotal: Math.min(medsTotal, 12),
      medsTaken: Math.min(taken, medsTotal),
      day: today(),
    });
    if (ice?.showOnLock !== false) {
      const c = ice?.contacts?.find((x) => x.phone);
      syncEmergency({
        name: ice?.name ?? '',
        contact: c ? `${c.name}${c.relation ? ` (${c.relation})` : ''} ${c.phone}` : '',
        allergies: (ice?.allergies ?? '').slice(0, 60),
        meds: (ice?.meds ?? '').slice(0, 70),
        conditions: (ice?.conditions ?? '').slice(0, 60),
      });
    } else syncEmergency({ name: '', contact: '', allergies: '', meds: '', conditions: '' });
  } finally {
    running = false;
  }
}
