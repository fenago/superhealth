/**
 * Pure helpers for the phone's ambient sensors (no React Native, no native modules), so
 * scripts/ambient-selftest.ts can check them with bun:
 * - flights climbed from barometer pressure (one flight ≈ 3 m up, Apple's own rule of thumb),
 * - steady outdoor walking segments and walking speed from GPS fixes,
 * - life-space level (UAB/UCLA Life-Space Assessment levels) from the farthest distance from home,
 * - minutes in bright, outdoor-level light (≥ 1,000 lux) from the light sensor,
 * - a coarse grid cell for working out "home" on the phone (most common night place).
 * None of these diagnose anything: they turn sensor readings into plain daily numbers.
 */

// ---------------------------------------------------------------- flights from pressure

/** Height in meters for a pressure in hPa (standard atmosphere). Only differences matter here. */
export function pressureToAltitude(hPa: number, seaLevel = 1013.25): number {
  return 44330 * (1 - Math.pow(hPa / seaLevel, 1 / 5.255));
}

/** One flight of stairs: about 3 m (10 ft) up. */
export const FLIGHT_M = 3;
/** A climb counts only if it happens within this time: weather moves pressure far slower (≈ 1 hPa ≈ 8 m an hour). */
export const CLIMB_WINDOW_S = 90;

export type PressureSample = { t: number; hPa: number }; // t in milliseconds

/**
 * Counts flights climbed, one sample at a time (for a live sensor). Pressure is smoothed over a few
 * samples, and a flight is counted each time the height rises 3 m above the lowest point of the last
 * 90 seconds. Slow drifts from the weather never add up to a flight; going down never counts.
 */
export function makeFlightCounter() {
  let flights = 0;
  const raw: { t: number; h: number }[] = []; // last few raw heights, for smoothing
  const win: { t: number; h: number }[] = []; // smoothed heights of the last CLIMB_WINDOW_S
  let floor: number | null = null; // the height the next flight is measured from
  return {
    push(s: PressureSample): number {
      if (!Number.isFinite(s.hPa) || s.hPa < 300 || s.hPa > 1100) return flights;
      raw.push({ t: s.t, h: pressureToAltitude(s.hPa) });
      while (raw.length > 5) raw.shift();
      const h = raw.reduce((a, x) => a + x.h, 0) / raw.length;
      win.push({ t: s.t, h });
      while (win.length && s.t - win[0].t > CLIMB_WINDOW_S * 1000) win.shift();
      const low = Math.min(...win.map((x) => x.h));
      // The base follows the person down at once, and creeps up with the window's lowest point, so a
      // slow drift (weather) never builds up to 3 m while a real climb within the window does.
      if (floor == null || h < floor) floor = h;
      else floor = Math.max(floor, low);
      if (h - floor + 0.01 >= FLIGHT_M) {
        const n = Math.floor((h - floor + 0.01) / FLIGHT_M);
        flights += n;
        floor += n * FLIGHT_M;
      }
      return flights;
    },
    get flights() {
      return flights;
    },
  };
}

/** Flights climbed in a list of pressure samples (oldest first). */
export function flightsFromPressure(samples: PressureSample[]): number {
  const c = makeFlightCounter();
  for (const s of samples) c.push(s);
  return c.flights;
}

// ---------------------------------------------------------------- GPS walking

export type Fix = { t: number; lat: number; lng: number; acc?: number | null }; // t in ms, acc in meters

const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;
/** Distance in meters between two points on Earth. */
export function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

/** Walking speeds that make sense for people (m/s): slower is standing about, faster is running or a car. */
export const WALK_MIN = 0.3;
export const WALK_MAX = 2.5;
/** GPS fixes worse than this (meters) are too rough for speed: usually indoors or between buildings. */
export const GOOD_ACC = 20;
/** A steady segment is at least this long. */
export const SEG_MIN_S = 30;
export const SEG_MIN_M = 20;
/** A gap longer than this between fixes ends a segment. */
export const GAP_S = 10;

export type Segment = { start: number; end: number; meters: number; seconds: number; speed: number };

/**
 * Steady walking stretches in a list of fixes (oldest first): good accuracy, no long gaps, and every
 * step between fixes at a walking pace. Each segment's speed is its distance over its time.
 */
export function walkingSegments(fixes: Fix[]): Segment[] {
  const out: Segment[] = [];
  let cur: Fix[] = [];
  let meters = 0;
  const close = () => {
    if (cur.length >= 2) {
      const seconds = (cur[cur.length - 1].t - cur[0].t) / 1000;
      if (seconds >= SEG_MIN_S && meters >= SEG_MIN_M) {
        const speed = meters / seconds;
        if (speed >= WALK_MIN && speed <= WALK_MAX) out.push({ start: cur[0].t, end: cur[cur.length - 1].t, meters: round(meters, 1), seconds: round(seconds, 1), speed: round(speed, 2) });
      }
    }
    cur = [];
    meters = 0;
  };
  for (const f of fixes) {
    if (!Number.isFinite(f.lat) || !Number.isFinite(f.lng) || (f.acc != null && f.acc > GOOD_ACC)) {
      close();
      continue;
    }
    const prev = cur[cur.length - 1];
    if (!prev) {
      cur.push(f);
      continue;
    }
    const dt = (f.t - prev.t) / 1000;
    if (dt <= 0) continue;
    const d = haversineM(prev, f);
    const v = d / dt;
    if (dt > GAP_S || v > WALK_MAX || v < WALK_MIN * 0.5) {
      close();
      cur.push(f);
      continue;
    }
    cur.push(f);
    meters += d;
  }
  close();
  return out;
}

/** The day's outdoor walking speed (m/s): the time-weighted mean of its steady segments, or null. */
export function walkingSpeed(segs: Segment[]): number | null {
  const secs = segs.reduce((a, s) => a + s.seconds, 0);
  if (!secs) return null;
  return round(segs.reduce((a, s) => a + s.meters, 0) / secs, 2);
}

/** Minutes outside: time between consecutive good-accuracy fixes (GPS this precise almost always means open sky). */
export function outsideMinutes(fixes: Fix[]): number {
  let ms = 0;
  for (let i = 1; i < fixes.length; i++) {
    const a = fixes[i - 1];
    const b = fixes[i];
    const good = (f: Fix) => f.acc == null || f.acc <= GOOD_ACC;
    const dt = b.t - a.t;
    if (good(a) && good(b) && dt > 0 && dt <= 60_000) ms += dt;
  }
  return Math.round(ms / 60_000);
}

// ---------------------------------------------------------------- life-space

/**
 * Life-space level from the farthest distance from home that day or week, after the UAB/UCLA
 * Life-Space Assessment: 0 no reading, 1 inside home, 2 just outside (yard, porch, building),
 * 3 the neighborhood, 4 the town, 5 beyond the town. Distances stand in for places; the phone can't
 * tell a bedroom from a kitchen, so level 1 is "home".
 */
export function lifeSpaceLevel(farthestKm: number | null | undefined): number {
  if (farthestKm == null || !Number.isFinite(farthestKm) || farthestKm < 0) return 0;
  if (farthestKm < 0.05) return 1;
  if (farthestKm < 0.2) return 2;
  if (farthestKm < 1) return 3;
  if (farthestKm < 16) return 4;
  return 5;
}

/** A week's life-space: the farthest day and its level. Days without a reading are left out. */
export function weeklyLifeSpace(days: { day: string; km: number | null }[]): { farthestKm: number | null; level: number; daysOut: number } {
  const xs = days.map((d) => d.km).filter((k): k is number => k != null && Number.isFinite(k));
  if (!xs.length) return { farthestKm: null, level: 0, daysOut: 0 };
  const far = Math.max(...xs);
  return { farthestKm: round(far, 2), level: lifeSpaceLevel(far), daysOut: xs.filter((k) => k >= 0.05).length };
}

// ---------------------------------------------------------------- home (computed on the phone)

/** About 150 m grid cells: coarse on purpose, so "home" is never an exact address. */
export const CELL_DEG = 0.0015;
export function cellOf(lat: number, lng: number): string {
  return `${Math.round(lat / CELL_DEG)}:${Math.round(lng / CELL_DEG)}`;
}
export function cellCenter(cell: string): { lat: number; lng: number } | null {
  const [a, b] = cell.split(':').map(Number);
  return Number.isFinite(a) && Number.isFinite(b) ? { lat: round(a * CELL_DEG, 5), lng: round(b * CELL_DEG, 5) } : null;
}
/** Night: 10 pm to 6 am, when most people are home. */
export function isNight(d: Date): boolean {
  const h = d.getHours();
  return h >= 22 || h < 6;
}
/** The most common night cell, if it was seen at least `min` times. */
export function homeCell(counts: Record<string, number>, min = 3): string | null {
  let best: string | null = null;
  for (const [k, n] of Object.entries(counts)) if (n >= min && (best == null || n > counts[best])) best = k;
  return best;
}
/** Adds one night fix to the counts, keeping only the 12 most seen cells. */
export function addNightCell(counts: Record<string, number>, cell: string): Record<string, number> {
  const next = { ...counts, [cell]: (counts[cell] ?? 0) + 1 };
  return Object.fromEntries(
    Object.entries(next)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12),
  );
}

// ---------------------------------------------------------------- daylight

/** Outdoor daylight starts around 1,000 lux; indoor rooms are usually 100–500. */
export const DAYLIGHT_LUX = 1000;
export type LuxSample = { t: number; lux: number };

/** Minutes at or above `threshold` lux. Gaps over a minute between samples count as one minute at most. */
export function luxMinutes(samples: LuxSample[], threshold = DAYLIGHT_LUX): number {
  let ms = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const dt = samples[i].t - a.t;
    if (dt > 0 && a.lux >= threshold) ms += Math.min(dt, 60_000);
  }
  return Math.round(ms / 60_000);
}

// ---------------------------------------------------------------- hearing (audiograms)

export type AudioPoint = { hz: number; left?: number | null; right?: number | null };

/**
 * The average hearing level (dB HL) at 500, 1,000, 2,000 and 4,000 Hz for each ear, the usual
 * "pure-tone average". Uses the nearest measured frequency for each; null when an ear wasn't tested.
 */
export function pureToneAverage(points: AudioPoint[]): { left: number | null; right: number | null } {
  const ear = (side: 'left' | 'right') => {
    const xs = points.filter((p) => p[side] != null && Number.isFinite(p[side] as number));
    if (!xs.length) return null;
    const vals = [500, 1000, 2000, 4000].map((f) => {
      const near = xs.reduce((a, p) => (Math.abs(p.hz - f) < Math.abs(a.hz - f) ? p : a));
      return Math.abs(near.hz - f) <= f * 0.25 ? (near[side] as number) : null;
    });
    const ok = vals.filter((v): v is number => v != null);
    return ok.length >= 3 ? round(ok.reduce((a, v) => a + v, 0) / ok.length, 0) : null;
  };
  return { left: ear('left'), right: ear('right') };
}

// ---------------------------------------------------------------- wrist temperature

/**
 * Change from the person's usual sleeping wrist temperature (°C), like the Health app shows it: the
 * night's value minus the median of the earlier nights. Null until there are 5 earlier nights.
 */
export function wristDeviation(night: number, earlier: number[]): number | null {
  const xs = earlier.filter(Number.isFinite).sort((a, b) => a - b);
  if (xs.length < 5) return null;
  const mid = xs.length >> 1;
  const median = xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
  return round(night - median, 2);
}

/** "+0.4" / "-0.2" / "0.0": a signed number for a change. */
export function signed(n: number, digits = 1): string {
  const s = n.toFixed(digits);
  return n > 0 ? `+${s}` : Number(s) === 0 ? (0).toFixed(digits) : s;
}

// ---------------------------------------------------------------- headphones

/** True when a heart rate came from headphones or earbuds (AirPods, Beats, Powerbeats…), by source or device name. */
export function isHeadphoneSource(...names: (string | null | undefined)[]): boolean {
  return names.some((n) => !!n && /airpods|beats|earbud|buds\b|headphone/i.test(n));
}

function round(n: number, d: number) {
  const p = 10 ** d;
  return Math.round(n * p) / p;
}
