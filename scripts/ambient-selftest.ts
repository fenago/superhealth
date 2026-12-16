/**
 * Ambient sensors, pure logic (src/lib/ambient-math.ts). No phone needed.
 * - Flights climbed from barometer pressure: real climbs count, weather drift and going down don't.
 * - Outdoor walking: steady GPS segments, walking speed, minutes outside.
 * - Life-space levels (UAB/UCLA) from the farthest distance from home, daily and weekly.
 * - Home from the most common night cell; daylight minutes over 1,000 lux.
 * - Hearing pure-tone average per ear; sleeping wrist temperature change; headphone sources.
 * Run: bun scripts/ambient-selftest.ts
 */
import {
  addNightCell,
  cellCenter,
  cellOf,
  flightsFromPressure,
  haversineM,
  homeCell,
  isHeadphoneSource,
  isNight,
  lifeSpaceLevel,
  luxMinutes,
  makeFlightCounter,
  outsideMinutes,
  pressureToAltitude,
  pureToneAverage,
  signed,
  walkingSegments,
  walkingSpeed,
  weeklyLifeSpace,
  wristDeviation,
  type Fix,
  type PressureSample,
} from '@/lib/ambient-math';

declare const process: { exit(code: number): never };

let pass = 0;
let fail = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) pass++;
  else {
    fail++;
    console.log('FAIL', msg);
  }
};

// ---- pressure ↔ height: about 0.12 hPa per meter near sea level.
const p0 = 1013.25;
const dh = pressureToAltitude(p0 - 0.12) - pressureToAltitude(p0);
ok(dh > 0.9 && dh < 1.1, `0.12 hPa less ≈ 1 m higher (got ${dh.toFixed(2)})`);
/** Pressure for a height in meters (inverse of pressureToAltitude). */
const hPaAt = (m: number) => p0 * Math.pow(1 - m / 44330, 5.255);

// One sample a second.
const series = (heights: number[], start = 0): PressureSample[] => heights.map((h, i) => ({ t: start + i * 1000, hPa: hPaAt(h) }));
const ramp = (from: number, to: number, secs: number) => Array.from({ length: secs }, (_, i) => from + ((to - from) * i) / Math.max(1, secs - 1));
const flat = (h: number, secs: number) => Array.from({ length: secs }, () => h);

// Three flights (9 m) in 45 seconds.
ok(flightsFromPressure(series([...flat(0, 10), ...ramp(0, 9, 45), ...flat(9, 20)])) === 3, '9 m up in 45 s = 3 flights');
// One flight, then down, then one more: 2.
ok(flightsFromPressure(series([...flat(0, 5), ...ramp(0, 3.3, 20), ...flat(3.3, 10), ...ramp(3.3, 0, 20), ...flat(0, 10), ...ramp(0, 3.3, 20), ...flat(3.3, 10)])) === 2, 'up, down, up again = 2 flights');
// Going down never counts.
ok(flightsFromPressure(series([...flat(10, 5), ...ramp(10, 0, 40), ...flat(0, 10)])) === 0, 'going down = 0 flights');
// Weather: 6 m of drift over 20 minutes never makes a flight.
ok(flightsFromPressure(series(ramp(0, 6, 1200))) === 0, 'slow 6 m drift over 20 min = 0 flights (weather)');
// Less than a flight.
ok(flightsFromPressure(series([...flat(0, 5), ...ramp(0, 2.4, 20), ...flat(2.4, 30)])) === 0, '2.4 m = 0 flights');
// Noise of ±0.3 m standing still.
ok(flightsFromPressure(series(Array.from({ length: 600 }, (_, i) => (i % 2 ? 0.3 : -0.3)))) === 0, 'sensor noise standing still = 0 flights');
// Bad samples are ignored.
const c = makeFlightCounter();
c.push({ t: 0, hPa: NaN });
c.push({ t: 1, hPa: 5 });
ok(c.flights === 0, 'bad samples ignored');
// Live counter = whole-list counter.
const live = makeFlightCounter();
const climb = series([...flat(0, 5), ...ramp(0, 12.5, 60), ...flat(12.5, 5)]);
let lastLive = 0;
for (const s of climb) lastLive = live.push(s);
ok(lastLive === 4 && flightsFromPressure(climb) === 4, `live counter matches (12.5 m = 4 flights, got ${lastLive})`);

// ---- GPS walking.
const home = { lat: 25.7617, lng: -80.1918 };
const metersNorth = (m: number) => m / 111_320;
/** A walk north at `speed` m/s, one fix a second. */
const walk = (speed: number, secs: number, t0 = 0, acc = 5, lat0 = home.lat): Fix[] => Array.from({ length: secs + 1 }, (_, i) => ({ t: t0 + i * 1000, lat: lat0 + metersNorth(speed * i), lng: home.lng, acc }));

ok(Math.abs(haversineM(home, { lat: home.lat + metersNorth(100), lng: home.lng }) - 100) < 0.5, 'haversine: 100 m north');
const w = walkingSegments(walk(1.2, 120));
ok(w.length === 1 && Math.abs(w[0].speed - 1.2) < 0.02, `steady 1.2 m/s walk → one segment at 1.2 (got ${JSON.stringify(w.map((s) => s.speed))})`);
ok(walkingSpeed(w) === w[0].speed, 'walking speed of one segment is its speed');
ok(walkingSegments(walk(1.2, 20)).length === 0, 'under 30 s is not a segment');
ok(walkingSegments(walk(8, 120)).length === 0, 'car speed (8 m/s) is not walking');
ok(walkingSegments(walk(0.05, 300)).length === 0, 'standing still is not walking');
ok(walkingSegments(walk(1.2, 120, 0, 45)).length === 0, 'rough GPS (45 m) is not used');
// A gap splits the walk; both halves count; the day's speed is time-weighted.
const two = [...walk(1.0, 60), ...walk(1.5, 60, 200_000, 5, home.lat + metersNorth(500))];
const segs = walkingSegments(two);
ok(segs.length === 2, `a 2-minute gap splits a walk in two (got ${segs.length})`);
const sp = walkingSpeed(segs);
ok(sp != null && sp > 1.0 && sp < 1.5, `day speed between the two (got ${sp})`);
ok(walkingSpeed([]) === null, 'no segments → no speed');
ok(outsideMinutes(walk(1.2, 600)) === 10, `10 minutes of good fixes = 10 minutes outside (got ${outsideMinutes(walk(1.2, 600))})`);
ok(outsideMinutes(walk(1.2, 600, 0, 60)) === 0, 'rough fixes (indoors) are not time outside');

// ---- life-space.
ok(lifeSpaceLevel(null) === 0, 'no reading → level 0');
ok(lifeSpaceLevel(0.01) === 1, 'home → 1');
ok(lifeSpaceLevel(0.1) === 2, 'yard → 2');
ok(lifeSpaceLevel(0.6) === 3, 'neighborhood → 3');
ok(lifeSpaceLevel(5) === 4, 'town → 4');
ok(lifeSpaceLevel(40) === 5, 'beyond town → 5');
const wk = weeklyLifeSpace([
  { day: '2026-12-01', km: 0.02 },
  { day: '2026-12-02', km: 2.4 },
  { day: '2026-12-03', km: null },
  { day: '2026-12-04', km: 0.3 },
]);
ok(wk.level === 4 && wk.farthestKm === 2.4 && wk.daysOut === 2, `week: farthest 2.4 km, level 4, out 2 days (got ${JSON.stringify(wk)})`);
ok(weeklyLifeSpace([]).level === 0, 'empty week → level 0');

// ---- home from night cells.
const cell = cellOf(home.lat, home.lng);
const near = cellOf(home.lat + metersNorth(30), home.lng);
ok(cell === near || haversineM(cellCenter(cell)!, cellCenter(near)!) < 200, 'nearby fixes land in the same or next cell');
const center = cellCenter(cell)!;
ok(haversineM(center, home) < 150, 'cell center is within 150 m (coarse, never an exact address)');
let counts: Record<string, number> = {};
for (let i = 0; i < 5; i++) counts = addNightCell(counts, cell);
counts = addNightCell(counts, cellOf(26.1, -80.1));
ok(homeCell(counts) === cell, 'home = the most common night cell');
ok(homeCell({ [cell]: 2 }) === null, 'two nights are not enough for home');
for (let i = 0; i < 30; i++) counts = addNightCell(counts, `${i}:${i}`);
ok(Object.keys(counts).length <= 12, 'only 12 cells kept');
ok(isNight(new Date(2026, 0, 1, 23)) && isNight(new Date(2026, 0, 1, 3)) && !isNight(new Date(2026, 0, 1, 14)), 'night is 10 pm to 6 am');

// ---- daylight.
const lux = (v: number, secs: number, t0 = 0) => Array.from({ length: secs }, (_, i) => ({ t: t0 + i * 1000, lux: v }));
ok(luxMinutes(lux(20_000, 601)) === 10, '10 min in sunlight = 10');
ok(luxMinutes(lux(300, 601)) === 0, 'indoor light = 0');
ok(luxMinutes([{ t: 0, lux: 5000 }, { t: 3_600_000, lux: 5000 }]) === 1, 'a one-hour gap counts one minute at most');

// ---- hearing.
const pta = pureToneAverage([
  { hz: 500, left: 10, right: 20 },
  { hz: 1000, left: 15, right: 25 },
  { hz: 2000, left: 20, right: 30 },
  { hz: 4000, left: 35, right: 45 },
  { hz: 8000, left: 60, right: 60 },
]);
ok(pta.left === 20 && pta.right === 30, `pure-tone average per ear (got ${JSON.stringify(pta)})`);
ok(pureToneAverage([{ hz: 1000, left: 10 }]).left === null, 'one frequency is not enough');
ok(pureToneAverage([{ hz: 500, left: 10 }, { hz: 1000, left: 10 }, { hz: 2000, left: 10 }]).right === null, 'untested ear → null');

// ---- wrist temperature.
ok(wristDeviation(35.0, [34.5, 34.6, 34.6, 34.7, 34.6]) === 0.4, 'change from the median of earlier nights');
ok(wristDeviation(35.0, [34.5, 34.6]) === null, 'needs 5 earlier nights');
ok(signed(0.36) === '+0.4' && signed(-0.2) === '-0.2' && signed(0) === '0.0' && signed(-0.01) === '0.0', 'signed numbers');

// ---- headphones.
ok(isHeadphoneSource('AirPods Pro'), 'AirPods are headphones');
ok(isHeadphoneSource(null, 'Powerbeats Pro 2'), 'Beats are headphones');
ok(!isHeadphoneSource('Apple Watch', 'Watch'), 'a watch is not');

// ---- importHealthExtras (health-import.ts): a stand-in health store and record.
/* eslint-disable @typescript-eslint/no-require-imports */
type BunMock = { mock: { module: (id: string, f: () => unknown) => void } };
const { mock } = require('bun:test') as BunMock;
type X = import('@/lib/health-types').ExtraSample;
type Row = Record<string, any> & { id: string };
let extras: Partial<Record<string, X[]>> = {};
let rows: Row[] = [];
let nextId = 0;
mock.module('@/lib/store', () => ({ default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} } }));
mock.module('@/lib/health-source', () => ({
  externalSource: 'healthkit',
  isAvailable: () => true,
  readRange: async () => [],
  readExtra: async (type: string, from: Date) => (extras[type] ?? []).filter((x) => x.end >= from),
  markSynced: () => {},
}));
mock.module('@/lib/repo', () => ({
  vitalNumbers: (t: unknown) => {
    const m = /(-?\d+(?:\.\d+)?)/.exec(String(t ?? ''));
    return [m ? parseFloat(m[1]) : null, null];
  },
  vitals: {
    list: async () => rows,
    add: async (_p: string, r: Record<string, unknown>) => {
      const row = { id: `v${++nextId}`, deleted_at: null, ...r } as Row;
      rows.push(row);
      return row;
    },
    update: async (id: string, patch: Record<string, unknown>) => {
      const r = rows.find((x) => x.id === id);
      if (r) Object.assign(r, patch);
    },
  },
}));
const { importHealthExtras, ECG_AFIB_NOTE } = require('@/lib/health-import') as typeof import('@/lib/health-import');

(async () => {
  const now = new Date();
  const recent = (daysAgo: number, h = 8) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, h);
  const x = (type: X['type'], id: string, end: Date, value: number, more: Partial<X> = {}): X => ({ id, type, start: end, end, value, unit: '', ...more });
  extras = {
    flights: [x('flights', `flights:${recent(0).toLocaleDateString('en-CA')}`, recent(0, 12), 7)],
    daylight: [x('daylight', 'd1', recent(1, 10), 12), x('daylight', 'd2', recent(1, 15), 30)],
    wristTemp: [0, 1, 2, 3, 4, 5, 6].map((i) => x('wristTemp', `w${i}`, recent(i, 6), i === 0 ? 35.0 : 34.6, { delta: false })),
    ecg: [x('ecg', 'e1', recent(2), 88, { label: 'atrialFibrillation', source: 'Apple Watch' }), x('ecg', 'e2', recent(3), 70, { label: 'sinusRhythm' })],
    audiogram: [x('audiogram', 'a1', recent(4), 0, { source: 'AirPods Pro', points: [{ hz: 500, left: 10, right: 20 }, { hz: 1000, left: 15, right: 25 }, { hz: 2000, left: 20, right: 30 }, { hz: 4000, left: 35, right: 45 }] })],
    headphoneHr: [x('headphoneHr', 'h1', recent(0, 9), 72, { source: 'AirPods Pro' }), x('headphoneHr', 'h2', recent(0, 7), 68, { source: 'AirPods Pro' })],
    apneaEvent: [x('apneaEvent', 'ap1', recent(5), 1)],
  };
  const r = await importHealthExtras('me', 30);
  const by = (name: string) => rows.filter((v) => v.name === name);
  ok(by('Flights climbed')[0]?.value_text === '7', 'flights climbed saved per day');
  ok(by('Time in daylight')[0]?.value_text === '42', 'daylight pieces summed per day (12 + 30 = 42 min)');
  ok(by('Wrist temperature change')[0]?.value_text === '+0.7', `wrist temperature change in °F from usual (0.4 °C → +0.7 °F, got ${by('Wrist temperature change')[0]?.value_text})`);
  const ecg = by('ECG');
  ok(ecg.length === 2 && ecg.some((v) => v.value_text === 'Atrial fibrillation' && v.value_num === 88 && String(v.context).includes(ECG_AFIB_NOTE)), 'ECG: Apple’s label, average heart rate and the share-with-doctor / 911 note');
  ok(ecg.some((v) => v.value_text === 'Sinus rhythm' && !String(v.context).includes('911')), 'a normal ECG label gets no warning');
  ok(r.ecgFlagged && r.apnea && !r.bpEvent, 'flags for the screen: ECG and sleep apnea, no hypertension');
  ok(by('Hearing (left ear)')[0]?.value_text === '20' && by('Hearing (right ear)')[0]?.value_text === '30', 'hearing test: pure-tone average per ear');
  const hr = by('Heart rate');
  ok(hr.length === 1 && hr[0].value_text === '72' && hr[0].device === 'AirPods Pro', 'headphone heart rate: newest of the day, with the headphones’ name');
  ok(by('Sleep apnea notification').length === 1, 'sleep apnea notification saved as a dated note');
  ok(rows.every((v) => v.external_source === 'healthkit' && v.external_id && v.status === 'confirmed'), 'every row keeps the store and its id');
  const n = rows.length;
  const again = await importHealthExtras('me', 30);
  ok(rows.length === n && again.added === 0 && again.updated === 0, 'a second import saves nothing twice');
  // The day's flights grow: the same row is updated.
  extras.flights = [x('flights', extras.flights![0].id, recent(0, 18), 11)];
  const grow = await importHealthExtras('me', 30);
  ok(grow.updated === 1 && by('Flights climbed').length === 1 && by('Flights climbed')[0].value_text === '11', 'a day’s growing total updates its row');
  // A row the person deleted never comes back or changes.
  by('Flights climbed')[0].deleted_at = Date.now();
  extras.flights = [x('flights', extras.flights![0].id, recent(0, 20), 13)];
  await importHealthExtras('me', 30);
  ok(by('Flights climbed').length === 1 && by('Flights climbed')[0].value_text === '11', 'a deleted row stays deleted');

  console.log(`ambient selftest: ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
