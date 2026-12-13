/**
 * Official weather and air alerts (build 30, rows 16 and 17). Pure: no phone APIs, so
 * scripts/build30-weather-selftest.ts can check it with bun.
 *
 * - National Weather Service (api.weather.gov, no key): active heat, cold, storm, flood, fire and air
 *   alerts for a point. Only the location rounded to 0.1° (about 7 miles) is sent, with a generic
 *   User-Agent ("SuperHealth app"): no name, no contact details, nothing about health.
 * - AirNow (EPA): the official air quality index. Needs a key the person (or owner) pastes into
 *   settings (lib/airnow.ts); without one nothing is sent and Open-Meteo's AQI is used.
 * - Alerts are tuned to the person's risk groups (asthma, COPD, heart, pregnancy, 65+ from
 *   lib/triggers.ts riskGroups): they rank higher and come with plan tips for those groups.
 * - Dedupe: the NWS sends one alert per zone and a new id for every update, so alerts are folded by
 *   event and end time, and notifications by event and start day (one notification per alert).
 *
 * Plan tips are general safety steps, not a diagnosis. NEEDS CLINICIAN REVIEW (tips and thresholds).
 */
import cat from '@/i18n/wxalerts';
import { roundCoord, type RiskGroup } from '@/lib/triggers';

export const NWS_SOURCE = 'National Weather Service';
export const AIRNOW_SOURCE = 'AirNow (U.S. EPA)';
/** Generic on purpose: never personal contact info. */
export const NWS_USER_AGENT = 'SuperHealth app';

export type AlertKind = 'heat' | 'cold' | 'storm' | 'flood' | 'air' | 'fire' | 'other';
export type Severity = 'Extreme' | 'Severe' | 'Moderate' | 'Minor' | 'Unknown';
export const SEVERITY_RANK: Record<Severity, number> = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1, Unknown: 0 };

export type OfficialAlert = {
  id: string;
  event: string;
  headline: string;
  severity: Severity;
  urgency?: string;
  kind: AlertKind;
  sent?: string;
  onset?: string;
  ends?: string;
  instruction?: string;
  area?: string;
};

export function nwsUrl(lat: number, lon: number) {
  return `https://api.weather.gov/alerts/active?point=${roundCoord(lat)},${roundCoord(lon)}`;
}

/** Boat and beach alerts are not about health on land: left out. */
const MARINE = /small craft|gale|marine|hazardous seas|rip current|beach hazard|brisk wind|freezing spray|high surf|low water|^storm (warning|watch)$|hurricane force wind|seiche|lake wind/i;

/** Heat, cold, storm… from the NWS event name. 'marine' alerts are dropped. Order matters ("Winter Storm" is cold). */
export function classify(event: string): AlertKind | 'marine' {
  const e = event || '';
  if (MARINE.test(e)) return 'marine';
  if (/heat/i.test(e)) return 'heat';
  if (/air quality|air stagnation|smoke|dust|ashfall/i.test(e)) return 'air';
  if (/fire|red flag/i.test(e)) return 'fire';
  if (/cold|freez|frost|wind chill|winter|blizzard|ice storm|snow|sleet|ice\b/i.test(e)) return 'cold';
  if (/flood|storm surge|tsunami|hydrologic/i.test(e)) return 'flood';
  if (/storm|tornado|hurricane|tropical|thunder|wind|squall|typhoon|derecho|extreme wind/i.test(e)) return 'storm';
  return 'other';
}

const sev = (s: unknown): Severity => (s === 'Extreme' || s === 'Severe' || s === 'Moderate' || s === 'Minor' ? s : 'Unknown');

/** NWS GeoJSON → alerts that are real (not tests), not cancelled, not marine, and not over. */
export function parseNws(json: any, now = Date.now()): OfficialAlert[] {
  const out: OfficialAlert[] = [];
  for (const f of json?.features ?? []) {
    const p = f?.properties;
    if (!p?.event) continue;
    if (p.status && p.status !== 'Actual') continue;
    if (p.messageType === 'Cancel') continue;
    const kind = classify(String(p.event));
    if (kind === 'marine') continue;
    const ends: string | undefined = p.ends ?? p.expires ?? undefined;
    if (ends && Date.parse(ends) < now) continue;
    out.push({
      id: String(p.id ?? f.id ?? `${p.event}-${p.sent}`),
      event: String(p.event),
      headline: String(p.headline ?? p.event),
      severity: sev(p.severity),
      urgency: p.urgency ?? undefined,
      kind,
      sent: p.sent ?? undefined,
      onset: p.onset ?? p.effective ?? undefined,
      ends,
      instruction: p.instruction ? String(p.instruction).replace(/\s+/g, ' ').trim() : undefined,
      area: p.areaDesc ?? undefined,
    });
  }
  return dedupeAlerts(out);
}

/** The same event for the same time window shows once (the most severe, then the latest). Most severe first. */
export function dedupeAlerts(list: OfficialAlert[]): OfficialAlert[] {
  const by = new Map<string, OfficialAlert>();
  for (const a of list) {
    const k = `${a.event.toLowerCase()}|${a.ends ?? ''}`;
    const had = by.get(k);
    if (!had || SEVERITY_RANK[a.severity] > SEVERITY_RANK[had.severity] || (SEVERITY_RANK[a.severity] === SEVERITY_RANK[had.severity] && (a.sent ?? '') > (had.sent ?? ''))) by.set(k, a);
  }
  return [...by.values()].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || (a.ends ?? '').localeCompare(b.ends ?? ''));
}

/** Who each kind of alert is harder on (CDC/EPA groups). Storms: power for oxygen, getting out, medicines. */
const AT_RISK: Record<AlertKind, RiskGroup[]> = {
  heat: ['heart', 'pregnant', 'older', 'copd'],
  cold: ['asthma', 'copd', 'heart', 'older'],
  air: ['asthma', 'copd', 'heart', 'pregnant', 'older'],
  fire: ['asthma', 'copd', 'heart', 'pregnant', 'older'],
  storm: ['copd', 'older', 'pregnant'],
  flood: ['copd', 'older', 'pregnant'],
  other: [],
};

export type PlanTip = keyof typeof cat.en & `p_${string}`;

/** Plan tips for a kind of alert, the person's own groups first. */
const TIPS: Record<AlertKind, { all: PlanTip; by: Partial<Record<RiskGroup, PlanTip>> }> = {
  heat: { all: 'p_heat', by: { heart: 'p_heat_heart', pregnant: 'p_heat_preg', older: 'p_heat_older', copd: 'p_heat_lungs' } },
  cold: { all: 'p_cold', by: { asthma: 'p_cold_lungs', copd: 'p_cold_lungs', heart: 'p_cold_heart', older: 'p_cold_older' } },
  air: { all: 'p_air', by: { asthma: 'p_air_lungs', copd: 'p_air_lungs', heart: 'p_air_heart', pregnant: 'p_air_preg', older: 'p_air_heart' } },
  fire: { all: 'p_air', by: { asthma: 'p_air_lungs', copd: 'p_air_lungs', heart: 'p_air_heart', pregnant: 'p_air_preg', older: 'p_air_heart' } },
  storm: { all: 'p_storm', by: { copd: 'p_storm_oxygen', pregnant: 'p_storm_preg', older: 'p_storm_older' } },
  flood: { all: 'p_flood', by: { copd: 'p_storm_oxygen', pregnant: 'p_storm_preg', older: 'p_storm_older' } },
  other: { all: 'p_other', by: {} },
};

export type Tuned = {
  alert: OfficialAlert;
  /** 0 (info) to 4 (extreme). One step higher when the alert is harder on this person. */
  level: number;
  /** The person's groups this alert is harder on. */
  forYou: RiskGroup[];
  tips: PlanTip[];
};

export function tuneAlert(a: OfficialAlert, groups: RiskGroup[]): Tuned {
  const forYou = groups.filter((g) => AT_RISK[a.kind].includes(g));
  const rank = SEVERITY_RANK[a.severity];
  const level = Math.min(4, rank + (forYou.length && rank >= 1 ? 1 : 0));
  const t = TIPS[a.kind];
  const mine = [...new Set(forYou.map((g) => t.by[g]).filter((x): x is PlanTip => !!x))];
  return { alert: a, level, forYou, tips: [...mine, t.all] };
}

export const tuneAll = (list: OfficialAlert[], groups: RiskGroup[]) => list.map((a) => tuneAlert(a, groups)).sort((x, y) => y.level - x.level);

/* ---------------- notifications: once per alert, only the ones that matter ---------------- */

/** Stable across NWS updates (which get new ids): the event and the day it starts. */
export const notifyKey = (a: OfficialAlert) => `${a.event.toLowerCase()}|${(a.onset ?? a.sent ?? '').slice(0, 10)}`;

/** Worth a notification: severe or extreme for anyone, moderate when it's harder on this person. */
export const worthNotifying = (t: Tuned) => SEVERITY_RANK[t.alert.severity] >= 3 || (SEVERITY_RANK[t.alert.severity] >= 2 && t.forYou.length > 0);

/**
 * Which alerts to notify about now. `seen` maps notifyKey → time notified; returns the alerts (at
 * most `max`) and the updated map, with entries older than 4 days dropped.
 */
export function pickNotify(tuned: Tuned[], seen: Record<string, number>, now = Date.now(), max = 1): { notify: Tuned[]; seen: Record<string, number> } {
  const kept: Record<string, number> = {};
  for (const [k, t] of Object.entries(seen)) if (now - t < 4 * 86_400_000) kept[k] = t;
  const notify: Tuned[] = [];
  for (const t of tuned) {
    if (notify.length >= max) break;
    const k = notifyKey(t.alert);
    if (kept[k] || !worthNotifying(t)) continue;
    kept[k] = now;
    notify.push(t);
  }
  return { notify, seen: kept };
}

/* ---------------- AirNow ---------------- */

export type AirNowReading = { aqi: number; pollutant: string; category: string; level: number; area?: string; observed?: string };

export function airNowUrl(lat: number, lon: number, key: string) {
  return `https://www.airnowapi.org/aq/observation/latLong/current/?format=application/json&latitude=${roundCoord(lat)}&longitude=${roundCoord(lon)}&distance=25&API_KEY=${encodeURIComponent(key)}`;
}

/** AirNow current observations → the worst pollutant (that's the area's AQI). null when empty. */
export function parseAirNow(json: any): AirNowReading | null {
  if (!Array.isArray(json)) return null;
  let best: AirNowReading | null = null;
  for (const o of json) {
    const aqi = Number(o?.AQI);
    if (!Number.isFinite(aqi) || aqi < 0) continue;
    if (!best || aqi > best.aqi)
      best = {
        aqi,
        pollutant: String(o.ParameterName ?? ''),
        category: String(o.Category?.Name ?? ''),
        level: Number(o.Category?.Number) || 0,
        area: o.ReportingArea ?? undefined,
        observed: o.DateObserved ? `${String(o.DateObserved).trim()} ${o.HourObserved ?? ''}:00 ${o.LocalTimeZone ?? ''}`.trim() : undefined,
      };
  }
  return best;
}

/* ---------------- for the AI: tool results with source and time ---------------- */

/** "2:10 pm" */
export function clockLabel(d: Date) {
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
}

const GROUP_WORDS: Record<RiskGroup, string> = { asthma: 'asthma', copd: 'COPD', heart: 'heart disease', pregnant: 'pregnancy', older: 'age 65+' };

/**
 * What the AI sees from get_weather. English (the model answers in the person's language). The
 * `cite` line tells it how to name the source; `planTips` are what it adds for this person.
 */
export function officialForAI(tuned: Tuned[], checkedAt: Date, air?: { reading: AirNowReading; at: Date } | null) {
  const checked = clockLabel(checkedAt);
  return {
    officialAlerts: {
      source: NWS_SOURCE,
      checked,
      cite: `${NWS_SOURCE}, ${checked}`,
      alerts: tuned.slice(0, 3).map((t) => ({
        event: t.alert.event,
        severity: t.alert.severity,
        headline: t.alert.headline,
        until: t.alert.ends,
        harderOnThisPersonBecauseOf: t.forYou.map((g) => GROUP_WORDS[g]),
        planTips: t.tips.map((k) => cat.en[k]),
        officialInstruction: t.alert.instruction?.slice(0, 400),
      })),
      note: tuned.length
        ? `Name the source as "${NWS_SOURCE}, ${checked}". Then give the person's plan tips above in short steps.`
        : `No active official alerts for this area (${NWS_SOURCE}, ${checked}).`,
    },
    ...(air
      ? {
          officialAir: {
            source: AIRNOW_SOURCE,
            checked: clockLabel(air.at),
            aqi: air.reading.aqi,
            category: air.reading.category,
            pollutant: air.reading.pollutant,
            area: air.reading.area,
          },
        }
      : {}),
  };
}
