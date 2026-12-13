/**
 * Build 30, track 4: official weather and air alerts (lib/official-weather.ts, i18n/wxalerts.ts).
 * Pure logic, no phone needed: classifying NWS events, parsing and deduping, tuning to the person's
 * risk groups, once-per-alert notifications, AirNow parsing, the AI tool result (source and time),
 * privacy (0.1° rounding, generic User-Agent) and en/es/ht coverage.
 * Run: bun scripts/build30-weather-selftest.ts   (LIVE=1 also calls api.weather.gov for a fixed public point)
 */
import wx from '@/i18n/wxalerts';
import {
  airNowUrl,
  classify,
  clockLabel,
  dedupeAlerts,
  notifyKey,
  NWS_SOURCE,
  NWS_USER_AGENT,
  nwsUrl,
  officialForAI,
  parseAirNow,
  parseNws,
  pickNotify,
  tuneAlert,
  tuneAll,
  worthNotifying,
  type OfficialAlert,
} from '@/lib/official-weather';

let fails = 0;
let passes = 0;
const check = (name: string, ok: unknown, got?: unknown) => {
  if (ok) passes++;
  else fails++;
  if (!ok) console.log(`FAIL ${name}${got === undefined ? '' : ` → ${JSON.stringify(got)}`}`);
};

/* ---------- classify ---------- */
const kinds: [string, string][] = [
  ['Excessive Heat Warning', 'heat'],
  ['Heat Advisory', 'heat'],
  ['Extreme Heat Watch', 'heat'],
  ['Winter Storm Warning', 'cold'],
  ['Extreme Cold Warning', 'cold'],
  ['Wind Chill Advisory', 'cold'],
  ['Freeze Warning', 'cold'],
  ['Ice Storm Warning', 'cold'],
  ['Air Quality Alert', 'air'],
  ['Dense Smoke Advisory', 'air'],
  ['Blowing Dust Advisory', 'air'],
  ['Red Flag Warning', 'fire'],
  ['Fire Weather Watch', 'fire'],
  ['Flood Warning', 'flood'],
  ['Flash Flood Warning', 'flood'],
  ['Storm Surge Warning', 'flood'],
  ['Hurricane Warning', 'storm'],
  ['Tropical Storm Watch', 'storm'],
  ['Severe Thunderstorm Warning', 'storm'],
  ['Tornado Warning', 'storm'],
  ['High Wind Warning', 'storm'],
  ['Small Craft Advisory', 'marine'],
  ['Rip Current Statement', 'marine'],
  ['Gale Warning', 'marine'],
  ['Storm Warning', 'marine'],
  ['Hurricane Force Wind Warning', 'marine'],
  ['Wind Advisory', 'storm'],
  ['Special Weather Statement', 'other'],
];
for (const [e, k] of kinds) check(`classify ${e}`, classify(e) === k, classify(e));

/* ---------- privacy ---------- */
{
  const u = nwsUrl(40.71283, -74.00602);
  check('NWS url rounded to 0.1°', u.endsWith('point=40.7,-74'), u);
  check('NWS url: no finer coordinates', !/\d+\.\d{2,}/.test(u), u);
  check('User-Agent is generic (no email, no name)', NWS_USER_AGENT === 'SuperHealth app' && !/@|mailto|\.com/i.test(NWS_USER_AGENT));
  const a = airNowUrl(25.76174, -80.19179, 'k&y=1');
  check('AirNow url rounded to 0.1°', a.includes('latitude=25.8') && a.includes('longitude=-80.2') && !/titude=-?\d+\.\d{2,}/.test(a), a);
  check('AirNow key is URL-encoded', a.includes('API_KEY=k%26y%3D1'), a);
}

/* ---------- parse + dedupe ---------- */
const now = Date.parse('2026-07-15T18:00:00Z');
const feat = (p: Record<string, unknown>) => ({ properties: { status: 'Actual', messageType: 'Alert', severity: 'Moderate', sent: '2026-07-15T10:00:00Z', onset: '2026-07-15T12:00:00Z', ends: '2026-07-16T02:00:00Z', ...p } });
{
  const j = {
    features: [
      feat({ id: 'a1', event: 'Heat Advisory', headline: 'Heat Advisory until 10 PM' }),
      feat({ id: 'a2', event: 'Heat Advisory', headline: 'Heat Advisory until 10 PM (zone 2)', sent: '2026-07-15T11:00:00Z' }), // same window: one
      feat({ id: 'b', event: 'Severe Thunderstorm Warning', severity: 'Severe', ends: '2026-07-15T19:00:00Z' }),
      feat({ id: 'c', event: 'Small Craft Advisory' }), // marine: dropped
      feat({ id: 'd', event: 'Tornado Warning', status: 'Test' }), // test: dropped
      feat({ id: 'e', event: 'Flood Watch', messageType: 'Cancel' }), // cancelled: dropped
      feat({ id: 'f', event: 'Air Quality Alert', ends: '2026-07-15T08:00:00Z' }), // over: dropped
      feat({ id: 'g', event: 'Wind Chill Advisory', severity: 'Bogus' }),
      { properties: { headline: 'no event' } }, // malformed: dropped
    ],
  };
  const list = parseNws(j, now);
  check('parse keeps 3 (heat once, storm, wind chill)', list.length === 3, list.map((x) => x.id));
  check('most severe first', list[0].event === 'Severe Thunderstorm Warning', list.map((x) => x.event));
  check('dedupe keeps the latest of equal severity', list.some((x) => x.id === 'a2') && !list.some((x) => x.id === 'a1'));
  check('unknown severity → Unknown', list.find((x) => x.id === 'g')?.severity === 'Unknown');
  check('marine, test, cancelled, expired dropped', !list.some((x) => ['c', 'd', 'e', 'f'].includes(x.id)));
  check('empty / bad json → []', parseNws(null).length === 0 && parseNws({}).length === 0);
  const d = dedupeAlerts([
    { id: '1', event: 'Flood Warning', headline: '', severity: 'Moderate', kind: 'flood', ends: 'X' },
    { id: '2', event: 'Flood Warning', headline: '', severity: 'Severe', kind: 'flood', ends: 'X' },
  ]);
  check('dedupe keeps the more severe', d.length === 1 && d[0].id === '2');
}

/* ---------- tuning ---------- */
const mk = (event: string, severity: OfficialAlert['severity'] = 'Moderate', extra: Partial<OfficialAlert> = {}): OfficialAlert => ({
  id: event,
  event,
  headline: event,
  severity,
  kind: classify(event) as OfficialAlert['kind'],
  onset: '2026-07-15T12:00:00Z',
  ...extra,
});
{
  const heatHeart = tuneAlert(mk('Heat Advisory'), ['heart']);
  check('heat + heart: harder on you', heatHeart.forYou.join() === 'heart');
  check('heat + heart: level up one (2 → 3)', heatHeart.level === 3, heatHeart.level);
  check('heat + heart: own tip first, then general', heatHeart.tips[0] === 'p_heat_heart' && heatHeart.tips.at(-1) === 'p_heat', heatHeart.tips);
  const heatAsthma = tuneAlert(mk('Heat Advisory'), ['asthma']);
  check('heat + asthma only: not flagged (matches riskAlerts)', heatAsthma.forYou.length === 0 && heatAsthma.level === 2);
  const coldLungs = tuneAlert(mk('Wind Chill Advisory'), ['asthma', 'copd']);
  check('cold + asthma + COPD: one lungs tip, not two', coldLungs.tips.filter((x) => x === 'p_cold_lungs').length === 1, coldLungs.tips);
  const airPreg = tuneAlert(mk('Air Quality Alert'), ['pregnant']);
  check('air + pregnancy: pregnancy tip', airPreg.tips.includes('p_air_preg'));
  const stormCopd = tuneAlert(mk('Hurricane Warning', 'Extreme'), ['copd']);
  check('storm + COPD: oxygen and power tip', stormCopd.tips[0] === 'p_storm_oxygen');
  check('level capped at 4', stormCopd.level === 4);
  check('no groups: general tip only', tuneAlert(mk('Flood Warning'), []).tips.join() === 'p_flood');
  check('other kind: p_other', tuneAlert(mk('Special Weather Statement', 'Minor'), ['older']).tips.join() === 'p_other');
  const sorted = tuneAll([mk('Flood Watch', 'Moderate'), mk('Heat Advisory', 'Moderate')], ['older']);
  check('tuneAll sorts by personal level', sorted[0].alert.event === 'Heat Advisory' || sorted[0].level >= sorted[1].level);
}

/* ---------- notifications: once per alert, not spam ---------- */
{
  const severe = tuneAlert(mk('Severe Thunderstorm Warning', 'Severe'), []);
  const minor = tuneAlert(mk('Special Weather Statement', 'Minor'), []);
  const modMine = tuneAlert(mk('Heat Advisory', 'Moderate'), ['older']);
  const modNotMine = tuneAlert(mk('Heat Advisory', 'Moderate'), []);
  check('severe is worth a notification', worthNotifying(severe));
  check('minor is not', !worthNotifying(minor));
  check('moderate only when it is harder on you', worthNotifying(modMine) && !worthNotifying(modNotMine));
  const r1 = pickNotify([severe, modMine, minor], {}, now);
  check('at most 1 per check', r1.notify.length === 1 && r1.notify[0] === severe);
  const r2 = pickNotify([severe, modMine], r1.seen, now + 60_000);
  check('the same alert is never sent twice', r2.notify.length === 1 && r2.notify[0] === modMine);
  const r3 = pickNotify([severe, modMine], r2.seen, now + 120_000);
  check('nothing new → nothing sent', r3.notify.length === 0);
  const updated = tuneAlert({ ...severe.alert, id: 'new-id-after-update', sent: '2026-07-15T13:00:00Z' }, []);
  check('NWS update with a new id is the same alert', notifyKey(updated.alert) === notifyKey(severe.alert) && pickNotify([updated], r3.seen, now).notify.length === 0);
  const old = pickNotify([], { 'x|2026-07-01': now - 5 * 86_400_000, 'y|2026-07-15': now }, now);
  check('seen entries older than 4 days are pruned', !('x|2026-07-01' in old.seen) && 'y|2026-07-15' in old.seen);
}

/* ---------- AirNow ---------- */
{
  const r = parseAirNow([
    { DateObserved: '2026-07-15 ', HourObserved: 14, LocalTimeZone: 'EST', ReportingArea: 'Miami', ParameterName: 'O3', AQI: 48, Category: { Number: 1, Name: 'Good' } },
    { DateObserved: '2026-07-15 ', HourObserved: 14, LocalTimeZone: 'EST', ReportingArea: 'Miami', ParameterName: 'PM2.5', AQI: 112, Category: { Number: 3, Name: 'Unhealthy for Sensitive Groups' } },
  ]);
  check('AirNow: worst pollutant is the AQI', r?.aqi === 112 && r.pollutant === 'PM2.5' && r.level === 3, r);
  check('AirNow: observed time', r?.observed === '2026-07-15 14:00 EST', r?.observed);
  check('AirNow: empty → null', parseAirNow([]) === null && parseAirNow(null) === null && parseAirNow({ error: 'bad key' }) === null);
  check('AirNow: negative AQI (no data) ignored', parseAirNow([{ AQI: -1, ParameterName: 'O3' }]) === null);
}

/* ---------- AI tool result: source and time, plan tips ---------- */
{
  check('clock 14:10 → 2:10 pm', clockLabel(new Date(2026, 6, 15, 14, 10)) === '2:10 pm');
  check('clock 0:05 → 12:05 am', clockLabel(new Date(2026, 6, 15, 0, 5)) === '12:05 am');
  check('clock 12:00 → 12:00 pm', clockLabel(new Date(2026, 6, 15, 12, 0)) === '12:00 pm');
  const at = new Date(2026, 6, 15, 14, 10);
  const ai = officialForAI(tuneAll([mk('Heat Advisory', 'Moderate', { instruction: 'Drink plenty of fluids.' })], ['heart', 'older']), at, {
    reading: { aqi: 112, pollutant: 'PM2.5', category: 'Unhealthy for Sensitive Groups', level: 3, area: 'Miami' },
    at,
  });
  check('AI: cite line "National Weather Service, 2:10 pm"', ai.officialAlerts.cite === `${NWS_SOURCE}, 2:10 pm`, ai.officialAlerts.cite);
  const a0 = ai.officialAlerts.alerts[0];
  check('AI: plan tips are real sentences', a0.planTips.length >= 2 && a0.planTips.every((s) => typeof s === 'string' && s.length > 20), a0.planTips);
  check('AI: says why it is harder on this person', a0.harderOnThisPersonBecauseOf.includes('heart disease'));
  check('AI: official air with source', ai.officialAir?.source.startsWith('AirNow') && ai.officialAir.aqi === 112);
  check('AI: no coordinates in the result', !/"lat|"lon|latitude|longitude/.test(JSON.stringify(ai)));
  const none = officialForAI([], at);
  check('AI: none → says so, with source and time', none.officialAlerts.alerts.length === 0 && none.officialAlerts.note.includes('2:10 pm') && !('officialAir' in none));
  check('AI: at most 3 alerts', officialForAI(tuneAll([mk('A Warning'), mk('B Warning'), mk('C Warning'), mk('D Warning')], []), at).officialAlerts.alerts.length === 3);
}

/* ---------- i18n: en/es/ht, placeholders ---------- */
{
  const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  for (const k of Object.keys(wx.en) as (keyof typeof wx.en)[]) {
    for (const l of ['es', 'ht'] as const) {
      const v = wx[l][k];
      check(`wxalerts ${l}.${k} present`, !!v);
      if (v) check(`wxalerts ${l}.${k} placeholders`, ph(v) === ph(wx.en[k]), [ph(v), ph(wx.en[k])]);
    }
  }
  const tipKeys = ['p_heat', 'p_heat_heart', 'p_heat_preg', 'p_heat_older', 'p_heat_lungs', 'p_cold', 'p_cold_lungs', 'p_cold_heart', 'p_cold_older', 'p_air', 'p_air_lungs', 'p_air_heart', 'p_air_preg', 'p_storm', 'p_flood', 'p_storm_oxygen', 'p_storm_preg', 'p_storm_older', 'p_other'];
  for (const k of tipKeys) check(`tip ${k} exists`, k in wx.en);
  check('emergency tips point to 911', /911/.test(wx.en.p_heat) && /911/.test(wx.en.p_air_lungs) && /911/.test(wx.es.p_heat ?? '') && /911/.test(wx.ht.p_heat ?? ''));
  check('notification text never names a condition', !/asthma|copd|heart|pregnan|\{groups\}/i.test(wx.en.nTitle + wx.en.nBody + wx.en.nudgeTitle + wx.en.nudgeBody + wx.en.nudgeBodyYou));
}

/* ---------- optional live check ---------- */
if (process.env.LIVE === '1') {
  const res = await fetch(nwsUrl(39.1, -94.6), { headers: { Accept: 'application/geo+json', 'User-Agent': NWS_USER_AGENT } }).catch(() => null);
  check('LIVE: api.weather.gov answers', res?.ok, res?.status);
  if (res?.ok) {
    const list = parseNws(await res.json());
    check('LIVE: parsed without error', Array.isArray(list));
    console.log(`LIVE: ${list.length} alert(s) at 39.1,-94.6: ${list.map((a) => `${a.event} (${a.severity})`).join('; ') || 'none'}`);
  }
}

console.log(`${passes} passed, ${fails} failed`);
if (fails) process.exit(1);
