import { dbAvailable, query } from '@/lib/db';
import AsyncStorage from '@/lib/store';

import { loadNights } from '@/lib/night-sound';
import { activeId } from '@/lib/people';
import { loadReadings } from '@/lib/readings';

/**
 * One timeline of everything someone logged in the app: doses, check-ins, mood, nights,
 * blood pressure and sugar readings, hearing and vision checks, and wins. Read from what
 * each tool already keeps on the phone; nothing new is stored.
 */
export type Kind = 'meds' | 'mood' | 'sleep' | 'readings' | 'other';
export type HistoryItem = { t: number; kind: Kind; sf: string; emoji: string; title: string; detail: string };

export const KIND_COLOR: Record<Kind, string> = {
  meds: '#61D8FE',
  mood: '#FF5CAD',
  sleep: '#544AE9',
  readings: '#61D8FE',
  other: 'rgba(255,255,255,0.7)',
};

async function json<T>(key: string, fallback: T): Promise<T> {
  try {
    const s = await AsyncStorage.getItem(key);
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Local noon of a YYYY-MM-DD day, for entries that only kept the date. */
const noon = (day: string) => new Date(`${day}T12:00:00`).getTime();

export async function loadHistory(): Promise<HistoryItem[]> {
  const id = activeId();
  const me = id === 'me';
  const out: HistoryItem[] = [];

  // Doses: one key per day.
  const doses: { t: number; med: string; how: string }[] = [];
  if (dbAvailable) {
    for (const r of await query<{ data: string }>("SELECT data FROM entries WHERE person = ? AND kind = 'dose' ORDER BY at", id).catch(() => [])) doses.push(JSON.parse(r.data));
  } else {
    const keys = (await AsyncStorage.getAllKeys().catch(() => [] as readonly string[])).filter((k) => k.startsWith(`hsl-doses-${id}-`));
    for (const [, v] of await AsyncStorage.multiGet(keys).catch(() => [] as readonly [string, string | null][])) if (v) doses.push(...JSON.parse(v));
  }
  {
    for (const d of doses) {
      out.push({ t: d.t, kind: 'meds', sf: 'pills', emoji: '💊', title: `Took ${d.med}`, detail: d.how === 'photo' ? 'Checked with a photo' : 'Logged' });
    }
  }

  // Voice mood journal.
  for (const e of await json<{ t: number; mood: number; energy: number; words?: string[] }[]>(`hsl-mood-${id}`, [])) {
    out.push({ t: e.t, kind: 'mood', sf: 'face.smiling', emoji: '🙂', title: `Mood ${e.mood}/5 · Energy ${e.energy}/5`, detail: e.words?.length ? e.words.join(', ') : 'Voice journal' });
  }

  // Nights.
  for (const n of await loadNights().catch(() => [])) {
    const h = ((n.end - n.start) / 3_600_000).toFixed(1);
    out.push({ t: n.end, kind: 'sleep', sf: 'moon.zzz', emoji: '🌙', title: `Night check · ${h} h`, detail: `${n.coughs} coughs · ${Math.round(n.snoreSec / 60)} min snoring · ${n.pauses} possible pauses` });
  }

  // Hearing and vision checks.
  for (const r of await json<{ t: number; left: (number | null)[]; right: (number | null)[] }[]>(`hsl-hearing-${id}`, [])) {
    const missed = [...r.left, ...r.right].filter((x) => x === null).length;
    out.push({ t: r.t, kind: 'other', sf: 'ear', emoji: '👂', title: 'Hearing screen', detail: missed ? `${missed} tones not heard` : 'Heard every tone' });
  }
  for (const r of await json<{ t: number; left: number[]; right: number[]; smallest: number | null }[]>(`hsl-vision-${id}`, [])) {
    const marked = r.left.length + r.right.length;
    out.push({ t: r.t, kind: 'other', sf: 'eye', emoji: '👁️', title: 'Vision check', detail: marked ? `${marked} grid squares marked` : `Grid looked even${r.smallest ? ` · read the ${r.smallest} line` : ''}` });
  }

  // Each person's own check-ins and readings (they live in that person's record).
  {
    for (const c of await json<{ day: string; mood: number; energy: number; pain: number; note?: string }[]>(me ? 'hsl-checkins' : `hsl-checkins-${id}`, [])) {
      const parts = [c.mood && `mood ${c.mood}`, c.energy && `energy ${c.energy}`, c.pain && `pain ${c.pain}`].filter(Boolean).join(' · ');
      out.push({ t: noon(c.day) + 8 * 3_600_000, kind: 'mood', sf: 'moon.stars', emoji: '🌙', title: 'Evening check-in', detail: parts || c.note || 'Checked in' });
    }
    for (const r of await loadReadings(id).catch(() => [])) {
      if (r.kind === 'bp') out.push({ t: r.t, kind: 'readings', sf: 'heart', emoji: '❤️', title: `Blood pressure ${r.sys}/${r.dia}`, detail: r.pulse ? `Pulse ${r.pulse}` : 'Reading' });
      else out.push({ t: r.t, kind: 'readings', sf: 'testtube.2', emoji: '🩸', title: `Blood sugar ${r.mgdl}`, detail: r.fasting ? 'Fasting' : 'After eating' });
    }
  }
  // Wins are kept for the main person only.
  if (me) {
    for (const w of await json<{ t: number; text: string; saved?: number }[]>('hsl-wins', [])) {
      out.push({ t: w.t, kind: 'other', sf: 'rosette', emoji: '🏅', title: w.text, detail: w.saved ? `Saved $${Math.round(w.saved)}` : 'Win' });
    }
  }

  return out.filter((x) => Number.isFinite(x.t)).sort((a, b) => b.t - a.t);
}

/** Groups items by local day, newest first. */
export function byDay(items: HistoryItem[]): { day: string; label: string; items: HistoryItem[] }[] {
  const groups = new Map<string, HistoryItem[]>();
  for (const it of items) {
    const d = new Date(it.t);
    const k = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(it);
  }
  const today = new Date();
  const yest = new Date(Date.now() - 86_400_000);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  return [...groups.entries()].map(([day, list]) => {
    const d = new Date(list[0].t);
    const label = same(d, today) ? 'Today' : same(d, yest) ? 'Yesterday' : d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
    return { day, label, items: list };
  });
}
