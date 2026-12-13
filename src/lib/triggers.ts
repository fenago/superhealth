/**
 * Weather and pressure triggers (tools/triggers.tsx). Pure: no phone APIs, so
 * scripts/sensor-motion-selftest.ts can check it with bun.
 *
 * - Each day the person taps how they feel (headache, joint pain, asthma, sinus, low mood, or "none").
 * - Each day also gets a weather summary: the biggest 24-hour pressure drop, the high temperature,
 *   humidity, air quality and pollen.
 * - After 3+ weeks of logged days, `findLinks` compares how often a symptom shows up on trigger days
 *   versus other days (a 2×2 table), with a one-sided Fisher exact test. It only speaks when there
 *   are enough days on both sides, and it says how sure it is.
 * - `forecastWarnings` turns tomorrow's forecast plus the person's own links into a heads-up.
 * - `riskAlerts` gives heat and air alerts tuned to the person's conditions (asthma, COPD, heart
 *   disease, pregnancy, age 65+).
 *
 * These are patterns in the person's own log, never a diagnosis. NEEDS CLINICIAN REVIEW (thresholds).
 */

export type Symptom = 'headache' | 'joint' | 'asthma' | 'sinus' | 'mood';
export const SYMPTOMS: Symptom[] = ['headache', 'joint', 'asthma', 'sinus', 'mood'];

/**
 * Days with low mood logged in the 7 days ending `today` (YYYY-MM-DD, local). 5 or more shows the
 * 988 call and text buttons on the triggers screen.
 */
export function lowMoodDays(logs: { date: string; symptoms: readonly string[] }[], today: string, days = 7): number {
  const [y, m, d] = today.split('-').map(Number);
  const from = new Date(y, m - 1, d - (days - 1));
  const start = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}`;
  return new Set(logs.filter((l) => l.date >= start && l.date <= today && l.symptoms.includes('mood')).map((l) => l.date)).size;
}

export type Trigger = 'pressureDrop' | 'heat' | 'humid' | 'badAir' | 'pollen';
export const TRIGGERS: Trigger[] = ['pressureDrop', 'heat', 'humid', 'badAir', 'pollen'];

/** One day's weather. Any field can be missing (no data that day). */
export type DayWeather = {
  /** Biggest fall in pressure over any 24 hours ending that day, in hPa (positive = falling). */
  pressureDrop24h?: number | null;
  tempMaxF?: number | null;
  feelsMaxF?: number | null;
  humidityMax?: number | null;
  aqiMax?: number | null;
  /** Highest pollen count (grains/m³) of any kind. */
  pollenMax?: number | null;
};

export type DayLog = DayWeather & {
  date: string;
  /** True when the person checked in that day (even "none"). Days with no check-in are left out. */
  logged: boolean;
  symptoms: Symptom[];
};

export const PRESSURE_DROP_HPA = 5;
export const HEAT_F = 90;
export const HUMID_PCT = 80;
export const BAD_AIR_AQI = 100;
export const POLLEN_HIGH = 50;

/** Is this trigger present on this day? null = no data, so the day is left out for this trigger. */
export function triggerOn(d: DayWeather, t: Trigger): boolean | null {
  const v = (x: number | null | undefined, cut: number) => (x == null || !Number.isFinite(x) ? null : x > cut);
  switch (t) {
    case 'pressureDrop':
      return v(d.pressureDrop24h, PRESSURE_DROP_HPA);
    case 'heat':
      return v(d.feelsMaxF ?? d.tempMaxF, HEAT_F - 0.001);
    case 'humid':
      return v(d.humidityMax, HUMID_PCT - 0.001);
    case 'badAir':
      return v(d.aqiMax, BAD_AIR_AQI);
    case 'pollen':
      return v(d.pollenMax, POLLEN_HIGH);
  }
}

/* ---------------- statistics ---------------- */

const lfCache: number[] = [0];
const logFact = (n: number) => {
  for (let i = lfCache.length; i <= n; i++) lfCache[i] = lfCache[i - 1] + Math.log(i);
  return lfCache[n];
};
const logChoose = (n: number, k: number) => logFact(n) - logFact(k) - logFact(n - k);

/**
 * One-sided Fisher exact test: the chance of seeing `a` or more symptom days among the trigger
 * days if the trigger made no difference. Table: a = trigger & symptom, b = trigger & no symptom,
 * c = no trigger & symptom, d = no trigger & no symptom.
 */
export function fisherGreater(a: number, b: number, c: number, d: number): number {
  const r1 = a + b;
  const c1 = a + c;
  const n = a + b + c + d;
  const max = Math.min(r1, c1);
  let p = 0;
  for (let x = a; x <= max; x++) {
    if (r1 - x < 0 || c1 - x < 0 || n - r1 - c1 + x < 0) continue;
    p += Math.exp(logChoose(c1, x) + logChoose(n - c1, r1 - x) - logChoose(n, r1));
  }
  return Math.min(1, p);
}

export type Confidence = 'low' | 'medium' | 'high';
export type Link = {
  symptom: Symptom;
  trigger: Trigger;
  /** Days counted (logged, with weather data for this trigger). */
  n: number;
  a: number;
  b: number;
  c: number;
  d: number;
  /** Share of trigger days with the symptom, and of other days. */
  rateWith: number;
  rateWithout: number;
  /** How many times more often on trigger days. */
  ratio: number;
  p: number;
  confidence: Confidence;
};

/** Minimum sample: 3 weeks of check-ins, and enough days on each side of the table. */
export const MIN_DAYS = 21;
export const MIN_TRIGGER_DAYS = 4;
export const MIN_OTHER_DAYS = 4;
export const MIN_BOTH = 3;
export const MIN_RATIO = 1.5;

export type Check = { link: Link | null; reason: 'ok' | 'fewDays' | 'fewTrigger' | 'fewOther' | 'fewBoth' | 'noLink' };

/** Compare one symptom against one trigger. */
export function correlate(days: DayLog[], symptom: Symptom, trigger: Trigger): Check {
  let a = 0;
  let b = 0;
  let c = 0;
  let d = 0;
  const logged = days.filter((x) => x.logged);
  if (logged.length < MIN_DAYS) return { link: null, reason: 'fewDays' };
  for (const day of logged) {
    const on = triggerOn(day, trigger);
    if (on == null) continue;
    const s = day.symptoms.includes(symptom);
    if (on && s) a++;
    else if (on) b++;
    else if (s) c++;
    else d++;
  }
  const n = a + b + c + d;
  if (n < MIN_DAYS) return { link: null, reason: 'fewDays' };
  if (a + b < MIN_TRIGGER_DAYS) return { link: null, reason: 'fewTrigger' };
  if (c + d < MIN_OTHER_DAYS) return { link: null, reason: 'fewOther' };
  if (a < MIN_BOTH) return { link: null, reason: 'fewBoth' };
  const rateWith = a / (a + b);
  const rateWithout = c / (c + d);
  // Add a half-count to both rates so a zero on the "other days" side can't make an endless ratio.
  const ratio = (a + 0.5) / (a + b + 1) / ((c + 0.5) / (c + d + 1));
  const p = fisherGreater(a, b, c, d);
  if (ratio < MIN_RATIO || p >= 0.2) return { link: null, reason: 'noLink' };
  const confidence: Confidence = p < 0.01 && a >= 6 ? 'high' : p < 0.05 ? 'medium' : 'low';
  return { link: { symptom, trigger, n, a, b, c, d, rateWith, rateWithout, ratio, p, confidence }, reason: 'ok' };
}

/** Every symptom × trigger link found, strongest first. */
export function findLinks(days: DayLog[]): Link[] {
  const out: Link[] = [];
  for (const s of SYMPTOMS) for (const t of TRIGGERS) {
    const r = correlate(days, s, t);
    if (r.link) out.push(r.link);
  }
  return out.sort((x, y) => x.p - y.p);
}

/** Days still needed before links can be checked (0 when ready). */
export const daysToGo = (days: DayLog[]) => Math.max(0, MIN_DAYS - days.filter((d) => d.logged).length);

/* ---------------- weather: hourly → daily ---------------- */

export type Hourly = { time: string[]; pressure?: (number | null)[]; temp?: (number | null)[]; feels?: (number | null)[]; humidity?: (number | null)[]; aqi?: (number | null)[]; pollen?: (number | null)[] };

const maxOf = (xs: (number | null | undefined)[]) => {
  const v = xs.filter((x): x is number => x != null && Number.isFinite(x));
  return v.length ? Math.max(...v) : null;
};

/**
 * Daily summaries from hourly data (times "YYYY-MM-DDTHH:MM", local). The pressure drop for a day is
 * the biggest fall from any hour to the same hour one day later, ending on that day.
 */
export function dailyFromHourly(h: Hourly): Record<string, DayWeather> {
  const days: Record<string, DayWeather> = {};
  const idx: Record<string, number[]> = {};
  h.time.forEach((t, i) => {
    const day = t.slice(0, 10);
    (idx[day] ??= []).push(i);
  });
  for (const [day, is] of Object.entries(idx)) {
    let drop: number | null = null;
    if (h.pressure) {
      for (const i of is) {
        const now = h.pressure[i];
        const then = i >= 24 ? h.pressure[i - 24] : null;
        if (now == null || then == null) continue;
        const d = then - now;
        drop = drop == null ? d : Math.max(drop, d);
      }
    }
    days[day] = {
      pressureDrop24h: drop,
      tempMaxF: maxOf(is.map((i) => h.temp?.[i])),
      feelsMaxF: maxOf(is.map((i) => h.feels?.[i])),
      humidityMax: maxOf(is.map((i) => h.humidity?.[i])),
      aqiMax: maxOf(is.map((i) => h.aqi?.[i])),
      pollenMax: maxOf(is.map((i) => h.pollen?.[i])),
    };
  }
  return days;
}

/** Round a coordinate to 0.1° (about 11 km) before it leaves the phone. */
export const roundCoord = (x: number) => Math.round(x * 10) / 10;

/* ---------------- warnings ---------------- */

export type Warning = { symptom: Symptom; trigger: Trigger; confidence: Confidence };

/** Tomorrow's heads-up: every personal link whose trigger is in tomorrow's forecast. */
export function forecastWarnings(tomorrow: DayWeather | null, links: Link[]): Warning[] {
  if (!tomorrow) return [];
  return links.filter((l) => triggerOn(tomorrow, l.trigger) === true).map((l) => ({ symptom: l.symptom, trigger: l.trigger, confidence: l.confidence }));
}

export type RiskGroup = 'asthma' | 'copd' | 'heart' | 'pregnant' | 'older';
export type RiskAlert = { kind: 'heat' | 'heatAll' | 'air' | 'airAll' | 'pollen'; groups: RiskGroup[] };

/** Who should take more care: from condition codes, free-text conditions and age. */
export function riskGroups(codes: string[], texts: string[], age: number | null): RiskGroup[] {
  const all = [...codes, ...texts].join(' ').toLowerCase();
  const out: RiskGroup[] = [];
  if (/\basthma|asma\b|opresyon/.test(all)) out.push('asthma');
  if (/\bcopd\b|emphysema|chronic bronchitis|epoc|enfisema/.test(all)) out.push('copd');
  if (codes.includes('c_heart') || /heart (disease|failure)|coronary|cardiac|card[ií]ac|kè/.test(all)) out.push('heart');
  if (codes.includes('s_preg') || /\bpregnan|embarazada|ansent/.test(all)) out.push('pregnant');
  if (age != null && age >= 65) out.push('older');
  return out;
}

/**
 * Heat and air alerts tuned to the person. People in a risk group hear about it sooner
 * (feels-like 90°F, AQI over 100); everyone hears at feels-like 103°F or AQI over 150.
 */
export function riskAlerts(w: DayWeather | null, groups: RiskGroup[]): RiskAlert[] {
  if (!w) return [];
  const out: RiskAlert[] = [];
  const feels = w.feelsMaxF ?? w.tempMaxF;
  const heatG = groups.filter((g) => g === 'heart' || g === 'pregnant' || g === 'older' || g === 'copd');
  if (feels != null && feels >= 103) out.push({ kind: 'heatAll', groups: heatG });
  else if (feels != null && feels >= HEAT_F && heatG.length) out.push({ kind: 'heat', groups: heatG });
  // Every risk group is sensitive to bad air (EPA: lung and heart disease, pregnancy, older adults).
  const airG = groups;
  if (w.aqiMax != null && w.aqiMax > 150) out.push({ kind: 'airAll', groups: airG });
  else if (w.aqiMax != null && w.aqiMax > BAD_AIR_AQI && airG.length) out.push({ kind: 'air', groups: airG });
  const pollenG = groups.filter((g) => g === 'asthma' || g === 'copd');
  if (w.pollenMax != null && w.pollenMax > POLLEN_HIGH && pollenG.length) out.push({ kind: 'pollen', groups: pollenG });
  return out;
}
