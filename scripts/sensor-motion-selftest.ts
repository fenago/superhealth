/**
 * Sensor and motion tools, pure logic. No phone needed.
 * - Steadiness: tremor FFT on synthetic signals (lib/tremor.ts)
 * - Weather triggers: correlations with a minimum sample, forecasts and risk alerts (lib/triggers.ts)
 * - Stroke check: the FAST decision (any positive → 911, never "fine") (lib/fast.ts)
 * - Lab-day alerts: geofence trigger rules, fasting reminder, notification text (lib/lab-day.ts)
 * Run: bun scripts/sensor-motion-selftest.ts
 */
import fastCatalog from '@/i18n/fast';
import labdayCatalog from '@/i18n/labday';
import { armDrift, DRIFT_DEG, fastDecision, SPEECH_MIN, speechMatch, type FastInput } from '@/lib/fast';
import {
  arrivalCooledDown,
  arrivalShouldFire,
  arrivalText,
  fastingHours,
  fastingReminderAt,
  fastingText,
  labHint,
  stopEatingAt,
  testsFromOrder,
  visitPrice,
  type LabVisit,
} from '@/lib/lab-day';
import {
  correlate,
  dailyFromHourly,
  daysToGo,
  findLinks,
  fisherGreater,
  forecastWarnings,
  MIN_DAYS,
  riskAlerts,
  riskGroups,
  roundCoord,
  type DayLog,
} from '@/lib/triggers';
import { analyzeTremor, changeAfterMed, fft, weeklyTrend, type Sample, type SteadyCheck } from '@/lib/tremor';

let fails = 0;
let passes = 0;
const check = (name: string, ok: unknown, got?: unknown) => {
  if (ok) passes++;
  else fails++;
  if (!ok) console.log(`FAIL ${name}${got === undefined ? '' : ` → ${JSON.stringify(got)}`}`);
};
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

/* ================= Tremor FFT ================= */

// Seeded noise so results are the same every run.
let seed = 42;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

/** Synthetic 15 s of accelerometer: gravity on z, a sine on x, a little noise, optional slow drift. */
function synth(opts: { hz?: number; ampG?: number; rate?: number; secs?: number; noise?: number; drift?: number; jitterMs?: number }): Sample[] {
  const { hz = 6, ampG = 0.01, rate = 100, secs = 15, noise = 0, drift = 0, jitterMs = 0 } = opts;
  const out: Sample[] = [];
  for (let i = 0; i < rate * secs; i++) {
    const t = (i / rate) * 1000 + (jitterMs ? (rand() - 0.5) * jitterMs : 0);
    const s = t / 1000;
    out.push({ t, x: ampG * Math.sin(2 * Math.PI * hz * s) + (rand() - 0.5) * noise + drift * s, y: (rand() - 0.5) * noise, z: 1 + (rand() - 0.5) * noise });
  }
  return out;
}

{
  // FFT sanity: a pure tone lands in its bin.
  const N = 64;
  const re = Array.from({ length: N }, (_, i) => Math.cos((2 * Math.PI * 8 * i) / N));
  const im = new Array(N).fill(0);
  fft(re, im);
  const mags = re.map((r, i) => Math.hypot(r, im[i]));
  check('fft: pure tone peaks at bin 8', mags.indexOf(Math.max(...mags.slice(0, N / 2))) === 8, mags.slice(0, 12));
}

{
  const r = analyzeTremor(synth({ hz: 6, ampG: 0.01 }));
  check('tremor: ok at 100 Hz', r.ok, r);
  check('tremor: 6 Hz found', r.freqHz != null && near(r.freqHz, 6, 0.25), r.freqHz);
  // Sine amplitude 10 mg → RMS ≈ 7.07 mg.
  check('tremor: RMS ≈ 7.07 mg for a 10 mg sine', near(r.rmsMg, 7.07, 0.5), r.rmsMg);
  check('tremor: rate measured ≈ 100 Hz', near(r.rateHz, 100, 1), r.rateHz);
}
{
  const r = analyzeTremor(synth({ hz: 4.5, ampG: 0.03, noise: 0.002, jitterMs: 3 }));
  check('tremor: 4.5 Hz with noise and jitter', r.freqHz != null && near(r.freqHz, 4.5, 0.3), r.freqHz);
  check('tremor: RMS ≈ 21.2 mg', near(r.rmsMg, 21.2, 2), r.rmsMg);
}
{
  const r = analyzeTremor(synth({ hz: 9, ampG: 0.005, rate: 50 }));
  check('tremor: 9 Hz at 50 Hz sampling', r.ok && r.freqHz != null && near(r.freqHz, 9, 0.3), r);
}
{
  // Slow arm drift (a straight line) and a 1 Hz sway sit outside the 3–12 Hz band.
  const quiet = analyzeTremor(synth({ hz: 1, ampG: 0.05, drift: 0.01 }));
  check('tremor: slow sway and drift are left out', quiet.rmsMg < 1.5, quiet.rmsMg);
  const steady = analyzeTremor(synth({ ampG: 0, noise: 0.0005 }));
  const shaky = analyzeTremor(synth({ ampG: 0.02, noise: 0.0005 }));
  check('tremor: shaky > steady', shaky.rmsMg > steady.rmsMg * 5, [steady.rmsMg, shaky.rmsMg]);
}
{
  // One bump in 15 seconds must not become the shake level; shaking that comes and goes must stay in.
  const still = synth({ hz: 6, ampG: 0.007, noise: 0.002 });
  const base = analyzeTremor(still).rmsMg;
  const bumped = analyzeTremor(still.map((p) => (p.t > 7000 && p.t < 7300 ? { ...p, x: p.x + (rand() - 0.5) * 1.2 } : p)));
  check('tremor: one bump does not change the level', bumped.ok && near(bumped.rmsMg, base, 1), [base, bumped.rmsMg]);
  const waves = still.map((p) => ({ ...p, x: p.x + (Math.floor(p.t / 2000) % 2 ? 0.1 * Math.sin((2 * Math.PI * 5 * p.t) / 1000) : 0) }));
  check('tremor: shaking that comes and goes is kept', analyzeTremor(waves).rmsMg > 35, analyzeTremor(waves).rmsMg);
}
{
  const short = analyzeTremor(synth({ secs: 4 }));
  check('tremor: too short is refused', !short.ok && short.problem === 'short', short);
  const slow = analyzeTremor(synth({ rate: 5, secs: 15 }));
  check('tremor: too slow a sample rate is refused', !slow.ok && slow.problem === 'slow', slow);
}
{
  // Gyroscope adds a rotation shake level.
  const g = synth({ hz: 6, ampG: 0.1 }).map((s) => ({ ...s, z: 0 }));
  const r = analyzeTremor(synth({}), g);
  check('tremor: gyro shake reported in deg/s', r.gyroDps != null && near(r.gyroDps, (0.1 / Math.SQRT2) * (180 / Math.PI), 0.6), r.gyroDps);
}
{
  const day = 86_400_000;
  const start = Date.parse('2026-10-01T00:00:00');
  const mk = (offDays: number, mg: number): SteadyCheck => ({ at: start + offDays * day, mode: 'arm', rmsMg: mg, freqHz: 6 });
  const checks = [mk(-20, 4), mk(-10, 5), mk(5, 9), mk(12, 10)];
  const ch = changeAfterMed(checks, [{ name: 'Albuterol', startedOn: '2026-10-01' }]);
  check('steady: clear rise after a medicine start is found', ch?.med === 'Albuterol', ch);
  check('steady: no rise → nothing said', changeAfterMed([mk(-20, 4), mk(-10, 5), mk(5, 5), mk(12, 4.5)], [{ name: 'X', startedOn: '2026-10-01' }]) === null);
  check('steady: one check after start is not enough', changeAfterMed([mk(-20, 4), mk(-10, 5), mk(5, 20)], [{ name: 'X', startedOn: '2026-10-01' }]) === null);
  check('steady: tiny absolute change ignored', changeAfterMed([mk(-20, 1), mk(-10, 1), mk(5, 2), mk(12, 2)], [{ name: 'X', startedOn: '2026-10-01' }]) === null);
  const trend = weeklyTrend([...checks, { ...mk(5, 3), mode: 'rest' }]);
  check('steady: weekly trend groups by week, oldest first', trend.length === 4 && trend[0].week < trend[3].week, trend);
  check('steady: weekly trend keeps rest and arm apart', trend.some((p) => p.rest === 3 && p.arm === 9), trend);
}

/* ================= Weather triggers ================= */

/** n days; pressure drops on every 3rd day; headache on drop days (and rarely otherwise). */
function days(n: number, opts: { link?: boolean; noise?: number } = {}): DayLog[] {
  const out: DayLog[] = [];
  for (let i = 0; i < n; i++) {
    const drop = i % 3 === 0;
    const head = opts.link ? drop || (opts.noise ? i % opts.noise === 1 : false) : i % 4 === 1;
    out.push({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, logged: true, symptoms: head ? ['headache'] : [], pressureDrop24h: drop ? 7 : 1, tempMaxF: 70, humidityMax: 50, aqiMax: 30, pollenMax: null });
  }
  return out;
}

{
  check('fisher: strong table has a small p', fisherGreater(8, 0, 1, 15) < 0.001, fisherGreater(8, 0, 1, 15));
  check('fisher: even table has p near 1/2 or more', fisherGreater(3, 5, 6, 10) > 0.4, fisherGreater(3, 5, 6, 10));
  check('fisher: p never over 1', fisherGreater(0, 5, 5, 5) <= 1);

  const few = correlate(days(MIN_DAYS - 1, { link: true }), 'headache', 'pressureDrop');
  check('triggers: under 3 weeks → no link, fewDays', few.link === null && few.reason === 'fewDays', few);
  check('triggers: days to go counts down', daysToGo(days(10)) === MIN_DAYS - 10, daysToGo(days(10)));

  const strong = correlate(days(30, { link: true }), 'headache', 'pressureDrop');
  check('triggers: real link after 30 days', strong.link != null && strong.link.rateWith === 1, strong);
  check('triggers: link is sure (high)', strong.link?.confidence === 'high', strong.link);

  const none = correlate(days(30), 'headache', 'pressureDrop');
  check('triggers: unrelated symptom → no link', none.link === null, none);

  // Not enough trigger days: pressure barely ever drops.
  const rare = days(30, { link: true }).map((d, i) => ({ ...d, pressureDrop24h: i === 0 ? 7 : 1 }));
  check('triggers: too few trigger days → no link', correlate(rare, 'headache', 'pressureDrop').reason === 'fewTrigger');

  // Days with no weather for a trigger are left out of that trigger.
  const noWx = days(30, { link: true }).map((d) => ({ ...d, pressureDrop24h: null }));
  check('triggers: no weather data → no link', correlate(noWx, 'headache', 'pressureDrop').link === null);

  // Unlogged days never count as symptom-free.
  const unlogged = days(30, { link: true }).map((d, i) => ({ ...d, logged: i < 10 }));
  check('triggers: unlogged days are not counted', correlate(unlogged, 'headache', 'pressureDrop').reason === 'fewDays');

  const links = findLinks(days(30, { link: true, noise: 5 }));
  check('triggers: findLinks finds pressure → headache', links.some((l) => l.symptom === 'headache' && l.trigger === 'pressureDrop'), links);

  const warn = forecastWarnings({ pressureDrop24h: 8 }, links);
  check('triggers: forecast warns when tomorrow has the trigger', warn.length === 1 && warn[0].symptom === 'headache', warn);
  check('triggers: no warning on a calm tomorrow', forecastWarnings({ pressureDrop24h: 1 }, links).length === 0);
  check('triggers: no warning without data', forecastWarnings(null, links).length === 0);
}
{
  // Hourly → daily: pressure falls 8 hPa from yesterday noon to today noon.
  const time: string[] = [];
  const pressure: number[] = [];
  for (let h = 0; h < 48; h++) {
    time.push(`2026-12-${h < 24 ? '01' : '02'}T${String(h % 24).padStart(2, '0')}:00`);
    pressure.push(h <= 12 ? 1015 : h >= 36 ? 1007 : 1015 - ((h - 12) * 8) / 24);
  }
  const d = dailyFromHourly({ time, pressure, temp: time.map(() => 80) });
  check('daily: 8 hPa drop on day 2', near(d['2026-12-02'].pressureDrop24h ?? 0, 8, 0.01), d['2026-12-02']);
  check('daily: no drop for the first day (no day-before data)', d['2026-12-01'].pressureDrop24h == null, d['2026-12-01']);
  check('coords: rounded to 0.1°', roundCoord(25.76168) === 25.8 && roundCoord(-80.19179) === -80.2);
}
{
  const g = riskGroups(['c_heart'], ['Has asthma since childhood'], 70);
  check('risk: groups from codes, text and age', ['heart', 'asthma', 'older'].every((x) => g.includes(x as never)), g);
  check('risk: nothing for no groups on a mild day', riskAlerts({ feelsMaxF: 92, aqiMax: 110 }, []).length === 0);
  const a = riskAlerts({ feelsMaxF: 92, aqiMax: 120, pollenMax: 80 }, ['asthma', 'heart']);
  check('risk: heat for heart disease at 92°F', a.some((x) => x.kind === 'heat' && x.groups.includes('heart')), a);
  check('risk: heat not for asthma alone', !riskAlerts({ feelsMaxF: 92 }, ['asthma']).length);
  check('risk: air for sensitive groups at AQI 120', a.some((x) => x.kind === 'air'), a);
  check('risk: pollen for asthma', a.some((x) => x.kind === 'pollen'), a);
  check('risk: dangerous heat for everyone', riskAlerts({ feelsMaxF: 106 }, []).some((x) => x.kind === 'heatAll'));
  check('risk: unhealthy air for everyone', riskAlerts({ aqiMax: 160 }, []).some((x) => x.kind === 'airAll'));
}

/* ================= Stroke check (FAST) ================= */

{
  const fastEn = fastCatalog.en as Record<string, string>;
  check('fast: no "you are fine" message exists', !Object.values(fastEn).some((s) => /you('| a)re (fine|ok|okay|safe)|no stroke|not a stroke/i.test(s)));
  check('fast: no-signs text still says call 911 if worried', /call 911 anyway/i.test(fastEn.noSigns) && /come and go/i.test(fastEn.noSigns));

  const base: FastInput = { face: 'no', arm: 'no', speech: 'no' };
  const neg = fastDecision(base);
  check('fast: all negative → no 911, "no signs" message', !neg.call911 && neg.key === 'fast.noSigns');
  check('fast: the decision never has a "fine" key', !String(neg.key).includes('fine'));

  const cases: [string, Partial<FastInput>][] = [
    ['face yes', { face: 'yes' }],
    ['arm yes', { arm: 'yes' }],
    ['speech yes', { speech: 'yes' }],
    ['AI saw a droop', { faceAuto: 'droop' }],
    ['left arm drifted', { armLeft: { driftDeg: 14, ok: true } }],
    ['right arm drifted', { armRight: { driftDeg: 25, ok: true } }],
    ['speech mismatch', { speechScore: 0.3 }],
  ];
  for (const [name, over] of cases) {
    const d = fastDecision({ ...base, ...over });
    check(`fast: ${name} → call 911`, d.call911 && d.key === 'fast.callNow', d);
  }
  // Phone readings can add a sign, never remove one.
  check('fast: AI "even" cannot cancel a yes', fastDecision({ ...base, face: 'yes', faceAuto: 'even' }).call911);
  check('fast: steady arms cannot cancel a yes', fastDecision({ ...base, arm: 'yes', armLeft: { driftDeg: 1, ok: true }, armRight: { driftDeg: 1, ok: true } }).call911);
  check('fast: good speech match cannot cancel a yes', fastDecision({ ...base, speech: 'yes', speechScore: 1 }).call911);
  check('fast: unanswered with no signs is not a "call" but also not "fine"', fastDecision({ face: null, speech: null }).key === 'fast.noSigns');
  check('fast: failed arm reading is not a sign', !fastDecision({ ...base, armLeft: { driftDeg: 40, ok: false } }).call911);
  // M7: last-known-well wording, and a "not sure / woke up like this" choice as prominent as "just now".
  check('fast: setNow says normal a moment ago', fastEn.setNow === 'They were normal just a moment ago');
  check('fast: unknown time button and note', fastEn.unknownTime === 'Not sure / woke up like this' && /don't know/.test(fastEn.unknownNote) && /went to bed/.test(fastEn.unknownNote));
  check('fast: noteTime is last seen normal, not symptom start', /last seen normal/.test(fastEn.noteTime) && !/started/.test(fastEn.noteTime));
  for (const lg of ['es', 'ht'] as const) {
    const c = fastCatalog[lg] as Record<string, string>;
    check(`fast ${lg}: unknown time words exist`, !!c.unknownTime && !!c.unknownNote && !!c.setNow && !!c.noteTime);
  }
  // S8: no false reassurance, and the alone warning.
  check('fast: armSteady says still watch', /Still watch the arm/.test(fastEn.armSteady) && !/stayed level/.test(fastEn.armSteady));
  check('fast: speechOk says still listen', /Still listen/.test(fastEn.speechOk) && !/matched/.test(fastEn.speechOk));
  check('fast: armsHow warns when alone', /If you're alone/.test(fastEn.armsHow) && /call 911 now/.test(fastEn.armsHow));
  check('fast: thresholds are the shared constants', DRIFT_DEG === 10 && SPEECH_MIN === 0.6);
  const multi = fastDecision({ face: 'yes', arm: 'yes', speech: 'yes' });
  check('fast: every sign is listed', multi.signs.length === 3, multi);

  // Arm drift from synthetic samples: level for 10 s vs tilting 20°.
  const arm = (tiltDeg: number): Sample[] =>
    Array.from({ length: 500 }, (_, i) => {
      const t = i * 20;
      const a = ((tiltDeg * Math.PI) / 180) * Math.min(1, Math.max(0, (t - 3000) / 5000));
      return { t, x: 0, y: Math.sin(a), z: Math.cos(a) };
    });
  check('arm: level hold ≈ 0°', armDrift(arm(0)).ok && armDrift(arm(0)).driftDeg < 1, armDrift(arm(0)));
  check('arm: 20° sink is found', near(armDrift(arm(20)).driftDeg, 20, 1.5), armDrift(arm(20)));
  check('arm: too short is not ok', !armDrift(arm(0).slice(0, 100)).ok);

  check('speech: same sentence = 1', speechMatch("You can't teach an old dog new tricks.", "you can't teach an old dog new tricks") === 1);
  check('speech: garbled < 0.6', (speechMatch("You can't teach an old dog new tricks.", 'you cat each old') ?? 1) < 0.6);
  check('speech: nothing heard = null (not a sign by itself)', speechMatch('hello there', '') === null);
  check('speech: accents ignored', speechMatch('Más vale tarde que nunca', 'mas vale tarde que nunca') === 1);
}

/* ================= Lab day: geofence and reminders ================= */

{
  const en = labdayCatalog.en as Record<string, string>;
  const tr = (k: string, vars: Record<string, string | number> = {}) => (en[k] ?? k).replace(/\{(\w+)\}/g, (m, x: string) => (x in vars ? String(vars[x]) : m));
  const name = (id: string) => ({ a1c: 'A1C', lipid: 'Cholesterol', cmp: 'Kidney and liver panel', sti: 'STI test', pregnancy: 'Pregnancy test' })[id] ?? id;
  const v = (over: Partial<LabVisit> = {}): LabVisit => ({ tests: ['a1c'], lab: 'quest', place: { name: 'Quest', lat: 25.7, lng: -80.2 }, date: '2026-12-15', time: '08:00', source: 'manual', ...over });

  check('price: A1C at Quest is $39', visitPrice(v()) === 39);
  check('price: arrival text says about $39 cash', arrivalText(v(), tr).body === 'Bring your order and ID. Expected cash price: about $39.', arrivalText(v(), tr));
  check('price: Vitamin D lowest when no lab chosen', visitPrice(v({ tests: ['vitd'], lab: null })) === 63); // Jason Health's price, the lowest of the three
  check('price: two tests add up', visitPrice(v({ tests: ['a1c', 'lipid'] })) === 98);

  check('fasting: A1C needs none', fastingHours(v()) === 0 && fastingReminderAt(v(), Date.parse('2026-12-13T10:00:00')) === null);
  check('fasting: lipid needs 9 h', fastingHours(v({ tests: ['a1c', 'lipid'] })) === 9);
  const lipid = v({ tests: ['lipid'] });
  check('fasting: last food = 8 am − 9 h = 11 pm the day before', stopEatingAt(lipid) === Date.parse('2026-12-14T23:00:00'), new Date(stopEatingAt(lipid)!).toString());
  check('fasting: reminder at 7 pm the evening before', fastingReminderAt(lipid, Date.parse('2026-12-13T10:00:00')) === Date.parse('2026-12-14T19:00:00'));
  check('fasting: no reminder once that time has passed', fastingReminderAt(lipid, Date.parse('2026-12-14T20:00:00')) === null);
  check('fasting: early test → reminder 2 h before the last meal', fastingReminderAt(v({ tests: ['lipid'], time: '04:00' }), Date.parse('2026-12-13T10:00:00')) === Date.parse('2026-12-14T17:00:00'));
  check('fasting: unknown time assumes 8 am', stopEatingAt(v({ tests: ['cmp'], time: null })) === Date.parse('2026-12-15T00:00:00'));

  const named = fastingText(v({ tests: ['lipid'] }), tr, name);
  check('fasting text: names an ordinary test', named.body.includes('Cholesterol'), named);
  check('fasting text: usual medicines and insulin line (named)', /usual medicines/.test(named.body) && /insulin or diabetes pills/.test(named.body), named);
  const plain = fastingText(v({ tests: ['lipid', 'sti'] }), tr, name);
  check('fasting text: usual medicines and insulin line (unnamed)', /usual medicines/.test(plain.body) && /Ask your doctor what to do/.test(plain.body), plain);
  for (const lg of ['es', 'ht'] as const) {
    const c = labdayCatalog[lg] as Record<string, string>;
    check(`fasting text ${lg}: medicine line in both bodies`, /insulin|ensilin/i.test(c.nFastBody ?? '') && /insulin|ensilin/i.test(c.nFastBodyNamed ?? ''));
  }
  const priv = fastingText(v({ tests: ['lipid', 'sti'] }), tr, name);
  check('fasting text: no test names when a test is sensitive', !/Cholesterol|STI/i.test(priv.title + priv.body), priv);
  const privArrive = arrivalText(v({ tests: ['pregnancy'] }), tr);
  check('arrival text: never names a test', !/pregnan/i.test(privArrive.title + privArrive.body), privArrive);

  const day = (iso: string) => Date.parse(iso);
  check('geofence: fires on the visit day', arrivalShouldFire(v(), day('2026-12-15T07:50:00'), null));
  check('geofence: fires the next day (late booking)', arrivalShouldFire(v(), day('2026-12-16T09:00:00'), null));
  check('geofence: not days before', !arrivalShouldFire(v(), day('2026-12-13T09:00:00'), null));
  check('geofence: not days after', !arrivalShouldFire(v(), day('2026-12-18T09:00:00'), null));
  check('geofence: once per 6 hours', !arrivalShouldFire(v(), day('2026-12-15T09:00:00'), day('2026-12-15T07:00:00')));
  check('geofence: again after 6 hours', arrivalShouldFire(v(), day('2026-12-15T14:00:00'), day('2026-12-15T07:00:00')));
  check('geofence: no visit, no notice', !arrivalShouldFire(null, day('2026-12-15T09:00:00'), null));
  check('geofence: pharmacy cooldown', arrivalCooledDown(null, 1) && !arrivalCooledDown(0, 3_600_000) && arrivalCooledDown(0, 7 * 3_600_000));

  check('order: test names → ids', JSON.stringify(testsFromOrder(['Hemoglobin A1c', 'Lipid Panel w/ Ratios', 'HIV Ag/Ab'])) === JSON.stringify(['a1c', 'lipid', 'sti']), testsFromOrder(['Hemoglobin A1c', 'Lipid Panel w/ Ratios', 'HIV Ag/Ab']));
  check('hint: a pending order wins', labHint({ reports: [{ status: 'preliminary', resultCount: 0, ordered: ['CMP'] }], planOpened: true, planDone: false, planTests: ['a1c'] })?.source === 'report');
  check('hint: opened first-steps labs step', labHint({ reports: [], planOpened: true, planDone: false, planTests: ['a1c'] })?.source === 'plan');
  check('hint: done step → no hint', labHint({ reports: [], planOpened: true, planDone: true, planTests: ['a1c'] }) === null);
  check('hint: finished report → no hint', labHint({ reports: [{ status: 'final', resultCount: 12, ordered: ['CMP'] }], planOpened: false, planDone: false, planTests: [] }) === null);
}

console.log(`${passes} passed, ${fails} failed`);
if (fails) process.exit(1);
