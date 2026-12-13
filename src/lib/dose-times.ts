import { dbAvailable } from '@/lib/db';
import { addReminder, askPermission, loadReminders, removeReminder, supported } from '@/lib/reminders';
import * as repo from '@/lib/repo';
import AsyncStorage from '@/lib/store';

/**
 * When each medicine is taken. Nothing is assumed: a medicine has no times until the person says
 * when they take it (morning, noon, evening, bedtime or exact times) or that it is "as needed".
 * Times are stored per medicine (med_doses) and each one gets a daily reminder on this phone.
 * "As needed" medicines never get an automatic reminder.
 */
export type Slot = 'morning' | 'noon' | 'evening' | 'bedtime';
export const SLOTS: Slot[] = ['morning', 'noon', 'evening', 'bedtime'];
export const SLOT_TIME: Record<Slot, string> = { morning: '08:00', noon: '12:00', evening: '18:00', bedtime: '21:00' };

export type DoseSchedule = { mode: 'times' | 'as_needed'; times: string[] };
type Stored = DoseSchedule & { reminderIds: string[] };

const WEB_KEY = 'hsl-med-doses-web';
const parse = <T>(s: string | null | undefined, d: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : d;
  } catch {
    return d;
  }
};
/** "8:00" / "08:00" → "08:00"; anything else → null. */
export function cleanTime(t: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
const sortTimes = (ts: string[]) => [...new Set(ts.map(cleanTime).filter((x): x is string => !!x))].sort();

async function webAll(): Promise<Record<string, Stored>> {
  return parse(await AsyncStorage.getItem(WEB_KEY).catch(() => null), {} as Record<string, Stored>);
}

/** Every medicine's schedule for a person, keyed by medication id. */
export async function loadDoseSchedules(personId: string): Promise<Map<string, DoseSchedule>> {
  const out = new Map<string, DoseSchedule>();
  if (!dbAvailable) {
    for (const [id, s] of Object.entries(await webAll())) out.set(id, { mode: s.mode, times: s.times });
    return out;
  }
  for (const r of await repo.medDoses.forPerson(personId))
    out.set(r.medication_id, { mode: r.mode, times: sortTimes(parse<string[]>(r.times, [])) });
  return out;
}

async function stored(medId: string): Promise<Stored | null> {
  if (!dbAvailable) return (await webAll())[medId] ?? null;
  const r = await repo.medDoses.get(medId);
  return r ? { mode: r.mode, times: parse(r.times, []), reminderIds: parse(r.reminder_ids, []) } : null;
}

async function cancel(ids: string[]) {
  if (!supported) return;
  for (const id of ids) await removeReminder(id).catch(() => {});
}

/**
 * Save when a medicine is taken and (re)schedule its daily reminders. Old reminders for this
 * medicine are cancelled first. Returns how many reminders are set, and `denied` when the phone's
 * notifications are off (the times are still saved).
 */
export async function setDoseSchedule(
  personId: string,
  medId: string,
  medName: string,
  sched: DoseSchedule,
): Promise<{ reminders: number; denied: boolean }> {
  const old = await stored(medId);
  await cancel(old?.reminderIds ?? []);
  const times = sched.mode === 'times' ? sortTimes(sched.times) : [];
  const ids: string[] = [];
  let denied = false;
  if (supported && times.length) {
    if (await askPermission()) {
      for (const t of times) {
        const [hour, minute] = t.split(':').map(Number);
        const list = await addReminder({ title: `Take ${medName}`, repeat: 'daily', hour, minute });
        const id = list[list.length - 1]?.id;
        if (id) ids.push(id);
      }
    } else denied = true;
  }
  if (!dbAvailable) {
    const all = await webAll();
    all[medId] = { mode: sched.mode, times, reminderIds: ids };
    await AsyncStorage.setItem(WEB_KEY, JSON.stringify(all)).catch(() => {});
  } else await repo.medDoses.set(personId, medId, sched.mode, times, ids);
  return { reminders: ids.length, denied };
}

/** Forget a medicine's times and cancel its reminders (the medicine was deleted). */
export async function clearDoseSchedule(medId: string): Promise<void> {
  const old = await stored(medId);
  if (!old) return;
  await cancel(old.reminderIds);
  if (!dbAvailable) {
    const all = await webAll();
    delete all[medId];
    await AsyncStorage.setItem(WEB_KEY, JSON.stringify(all)).catch(() => {});
  } else await repo.medDoses.clear(medId);
}

/**
 * Housekeeping: a schedule left on a deleted or merged-away medicine has its reminders cancelled,
 * and reminder ids that no longer exist are dropped. Cheap; runs when You loads.
 */
export async function syncDoseSchedules(personId: string, liveMedIds: Set<string>): Promise<void> {
  if (!dbAvailable) return;
  const rows = await repo.medDoses.forPerson(personId);
  if (!rows.length) return;
  const known = new Set((await loadReminders()).map((r) => r.id));
  for (const r of rows) {
    if (!liveMedIds.has(r.medication_id)) {
      await clearDoseSchedule(r.medication_id);
      continue;
    }
    const ids = parse<string[]>(r.reminder_ids, []);
    const keep = ids.filter((id) => known.has(id));
    if (keep.length !== ids.length) await repo.medDoses.set(personId, r.medication_id, r.mode, parse(r.times, []), keep);
  }
}

/** Times written in the directions ("at bedtime", "every morning", "twice a day"), as a starting guess. */
export function guessTimes(text: string | null | undefined): string[] {
  const s = String(text ?? '').toLowerCase();
  if (!s) return [];
  const out: string[] = [];
  if (/\b(morning|a\.?m\.?|breakfast|mañana|manana|desayuno|maten)\b/.test(s)) out.push(SLOT_TIME.morning);
  if (/\b(noon|lunch|midday|mediod[ií]a|almuerzo|midi)\b/.test(s)) out.push(SLOT_TIME.noon);
  if (/\b(evening|dinner|supper|p\.?m\.?|tarde|cena|aswè|swa)\b/.test(s)) out.push(SLOT_TIME.evening);
  if (/\b(bedtime|bed time|at night|nightly|hs|q\.?h\.?s|before bed|al acostarse|de noche|lè w ap dòmi)\b/.test(s)) out.push(SLOT_TIME.bedtime);
  if (!out.length && /\b(twice|two times|2 times|bid|b\.i\.d|dos veces|de fwa)\b/.test(s)) out.push(SLOT_TIME.morning, SLOT_TIME.evening);
  return sortTimes(out);
}
/** True when the directions say "as needed" (PRN). */
export const saysAsNeeded = (text: string | null | undefined) => /\b(as needed|prn|p\.r\.n|when needed|if needed|seg[uú]n (sea )?necesario|si (es )?necesario|lè w bezwen)\b/i.test(String(text ?? ''));

/** "21:00" → "9:00 PM" in the person's language. */
export function clockLabel(t: string, lang: string): string {
  const [h, m] = t.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(lang === 'en' ? 'en-US' : lang === 'es' ? 'es-US' : 'fr-HT', {
    hour: 'numeric',
    minute: '2-digit',
  });
}
/** The slot a time belongs to, when it is exactly one of the presets. */
export const slotOf = (t: string): Slot | null => (SLOTS.find((s) => SLOT_TIME[s] === t) ?? null);
