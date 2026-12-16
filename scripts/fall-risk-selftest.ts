// Self-test for the fall-risk nudge (src/lib/fall-risk.ts, fall-risk-meds.ts, fall-risk-data.ts).
// Run: bun scripts/fall-risk-selftest.ts
import { FALL_CUTS } from '../src/lib/fall-risk-data';
import { fallRiskMeds } from '../src/lib/fall-risk-meds';
import { assessFallRisk, fallRiskNudge, setFallRiskSql, type FallReading } from '../src/lib/fall-risk';
import type { Sql } from '../src/lib/pocket-graph/core/sql';
import { setLearnSource } from '../src/lib/health-graph/learn';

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

const NOW = Date.parse('2026-12-15T12:00:00Z');
const DAY = 86_400_000;
const r = (name: string, value: number, daysAgo = 1, context?: string): FallReading => ({ name, value, at: NOW - daysAgo * DAY, context });
const EST = 'phone motion check, 30 s walk, step length from height';
const MEAS = 'phone motion check, walked 10.0 m in 12 s';

// Wording safety: every sentence the nudge can make.
const BAD = [/%/, /\bpercent/i, /\bwill fall\b/i, /\bpredict/i, /\bdiagnos/i, /\bstop\b/i, /\bquit\b/i, /\bswitch\b/i, /\bchance of \d/i, /\b\d+ ?in ?\d+\b/];
const safe = (text: string, what: string) => {
  for (const b of BAD) ok(!b.test(text), `${what}: no ${b} in "${text}"`);
};

// ---- missing data → null
ok(assessFallRisk({ readings: [], now: NOW }) === null, 'no readings → null');
ok(assessFallRisk({ readings: [r('Blood pressure', 120)], now: NOW }) === null, 'unrelated readings → null');
ok(assessFallRisk({ readings: [r('Walking speed', 0.5, 400, MEAS)], now: NOW }) === null, 'readings older than a year → null');
ok(assessFallRisk({ readings: [r('Cadence', 90), r('Step regularity', 50)], now: NOW }) === null, 'pace and regularity alone → null (not evidence on their own)');
ok(assessFallRisk({ readings: [], meds: [{ name: 'zolpidem 10 mg' }], now: NOW }) === null, 'medicines alone, no checks → null');
ok(assessFallRisk({ readings: [r('Walking speed', NaN)], now: NOW }) === null, 'unreadable value → null');

// ---- cut-points
const tug12 = assessFallRisk({ readings: [r('Timed up and go', 12)], now: NOW });
ok(tug12?.level === 'higher' && tug12.signs[0]?.vital === 'tug', 'TUG 12 s (STEADI) → higher');
ok(assessFallRisk({ readings: [r('Timed up and go', 11.9)], now: NOW })?.level === 'steady', 'TUG 11.9 s → steady');
ok(assessFallRisk({ readings: [r('Walking speed', 0.95, 1, MEAS)], now: NOW })?.level === 'higher', 'measured speed 0.95 m/s → higher');
ok(assessFallRisk({ readings: [r('Walking speed', 1.05, 1, MEAS)], now: NOW })?.level === 'steady', 'measured speed 1.05 m/s → steady');
ok(assessFallRisk({ readings: [r('Walking speed', 1.1, 1, EST)], now: NOW })?.level === 'higher', 'height-estimated 1.10 m/s (< 1.15, bias-corrected) → higher');
ok(assessFallRisk({ readings: [r('Walking speed', 1.2, 1, EST)], now: NOW })?.level === 'steady', 'height-estimated 1.20 m/s → steady');
ok(FALL_CUTS.tugS === 12 && FALL_CUTS.speedMeasuredMs === 1.0, 'published cut-points kept');
// chair stands: STEADI norms by age and sex
ok(assessFallRisk({ readings: [r('Chair stands in 30 s', 11)], age: 72, sex: 'M', now: NOW })?.level === 'higher', 'man 72, 11 stands (< 12) → higher');
ok(assessFallRisk({ readings: [r('Chair stands in 30 s', 12)], age: 72, sex: 'M', now: NOW })?.level === 'steady', 'man 72, 12 stands → steady');
ok(assessFallRisk({ readings: [r('Chair stands in 30 s', 10)], age: 72, sex: 'F', now: NOW })?.level === 'steady', 'woman 72, 10 stands → steady');
ok(assessFallRisk({ readings: [r('Chair stands in 30 s', 5)], age: 45, sex: 'F', now: NOW })?.level === 'steady', 'under 60: no norm → no chair sign');
ok(assessFallRisk({ readings: [r('Chair stands in 30 s', 5)], age: 72, sex: null, now: NOW })?.level === 'steady', 'sex not set: no norm → no chair sign');
// sway: supporting only
const sway = assessFallRisk({ readings: [r('Balance sway', 25)], now: NOW });
ok(sway?.level === 'some' && sway.signs[0]?.strength === 'support', 'sway above the HBEDB line alone → some, never higher');
ok(assessFallRisk({ readings: [r('Balance sway', 6)], now: NOW })?.level === 'steady', 'normal sway → steady');
// latest reading wins
ok(assessFallRisk({ readings: [r('Timed up and go', 14, 30), r('Timed up and go', 9, 2)], now: NOW })?.level === 'steady', 'the latest TUG counts');
// two core signs → plural wording
const two = assessFallRisk({ readings: [r('Walking speed', 0.8, 1, MEAS), r('Chair stands in 30 s', 8)], age: 70, sex: 'F', now: NOW });
ok(two?.text.startsWith('Your walking speed and chair stands suggest a higher chance of falling.'), `two signs: "${two?.text}"`);
ok(two?.text.includes('Worth mentioning to your doctor') && /balance check or physical therapy/.test(two?.text ?? ''), 'says to mention it to a doctor, with what helps');
const one = assessFallRisk({ readings: [r('Timed up and go', 15)], now: NOW });
ok(one?.text.startsWith('Your up-and-go time suggests a higher chance'), `one sign singular: "${one?.text}"`);
// baseline changes
const usual = assessFallRisk({ readings: [r('Walking speed', 1.3, 1, EST)], changes: [{ name: 'Walking speed', direction: 'lower' }, { name: 'Balance sway', direction: 'lower' }], now: NOW });
ok(usual?.level === 'some' && usual.signs.length === 1 && usual.text.includes('Lower than your usual: walking speed.'), `change from usual (lower speed) → some; better sway ignored: "${usual?.text}"`);

// ---- medicines
const meds = fallRiskMeds(
  [
    { name: 'Zolpidem 10 mg' },
    { name: 'alprazolam' },
    { name: 'Gabapentin 300mg capsule' },
    { name: 'Tylenol PM' },
    { name: 'oxycodone-acetaminophen' },
    { name: 'Sertraline' },
    { name: 'Quetiapine' },
    { name: 'glipizide' },
    { name: 'Flexeril' },
    { name: 'doxazosin' },
    { name: 'Lisinopril 10 mg', startedOn: '2026-12-01' },
    { name: 'Amlodipine 5 mg', startedOn: '2024-01-01' },
    { name: 'Losartan' },
    { name: 'Atorvastatin 40 mg' },
    { name: 'Metformin' },
    { name: 'Vitamin D' },
    { name: 'Gabapentin 300mg capsule' },
  ],
  NOW,
);
const g = Object.fromEntries(meds.map((m) => [m.name, m.group]));
ok(g['Zolpidem 10 mg'] === 'sleep', 'zolpidem → sleep');
ok(g.alprazolam === 'benzodiazepine', 'alprazolam → benzodiazepine');
ok(g['Gabapentin 300mg capsule'] === 'seizure_nerve', 'gabapentin → seizure/nerve');
ok(g['Tylenol PM'] === 'antihistamine_anticholinergic', 'Tylenol PM (diphenhydramine) → antihistamine');
ok(g['oxycodone-acetaminophen'] === 'opioid', 'oxycodone combo → opioid');
ok(g.Sertraline === 'antidepressant' && g.Quetiapine === 'antipsychotic', 'antidepressant, antipsychotic');
ok(g.glipizide === 'low_sugar' && g.Flexeril === 'muscle_relaxant' && g.doxazosin === 'alpha_blocker', 'low sugar, muscle relaxant, alpha blocker');
ok(g['Lisinopril 10 mg'] === 'bp_new', 'blood pressure medicine started 2 weeks ago → counts');
ok(!g['Amlodipine 5 mg'] && !g.Losartan, 'long-standing or undated blood pressure medicine → not counted');
ok(!g['Atorvastatin 40 mg'] && !g.Metformin && !g['Vitamin D'], 'statin, metformin, vitamin D → not linked');
ok(meds.filter((m) => m.name === 'Gabapentin 300mg capsule').length === 1, 'same medicine listed twice → once');
ok(fallRiskMeds([{ name: 'insulin glargine' }, { name: 'Pregabalin' }], NOW).length === 2, 'insulin and pregabalin');
ok(fallRiskMeds([{ name: 'gabapentinoid-free cream' }], NOW).length === 0, 'whole words only');

const withMeds = assessFallRisk({ readings: [r('Timed up and go', 13)], meds: [{ name: 'Zolpidem 10 mg' }, { name: 'Atorvastatin' }], now: NOW });
ok(withMeds?.level === 'higher' && withMeds.meds.length === 1, 'TUG + one linked medicine');
ok(/Ask your doctor or pharmacist/.test(withMeds?.text ?? '') && /keep taking it as prescribed/.test(withMeds?.text ?? ''), `medicine sentence asks doctor/pharmacist: "${withMeds?.text}"`);
const medsOnly = assessFallRisk({ readings: [r('Timed up and go', 9)], meds: [{ name: 'tramadol' }, { name: 'diazepam' }], now: NOW });
ok(medsOnly?.level === 'some' && /tramadol and diazepam can affect balance/i.test(medsOnly.text), `checks fine + medicines → some: "${medsOnly?.text}"`);
const hidden = assessFallRisk({ readings: [r('Timed up and go', 9)], meds: [{ name: 'Sertraline', sensitive: true }], now: NOW });
ok(hidden?.text.startsWith('A medicine on your list can affect balance') && !/sertraline|mood/i.test(hidden.text), `sensitive medicine is not named: "${hidden?.text}"`);
const steady = assessFallRisk({ readings: [r('Timed up and go', 9), r('Walking speed', 1.3, 1, MEAS)], now: NOW });
ok(steady?.level === 'steady' && /don't show signs/.test(steady.text), 'steady wording');
ok((steady?.sources.length ?? 0) >= 3, 'sources attached');

// Wording safety over many combinations.
const all = [tug12, two, one, sway, usual, withMeds, medsOnly, hidden, steady];
for (const n of all) if (n) safe(n.text, n.level);
for (const m of ['Zolpidem', 'tramadol', 'lisinopril', 'glipizide', 'doxazosin', 'Tylenol PM', 'quetiapine'])
  for (const rd of [r('Timed up and go', 14), r('Balance sway', 30), r('Timed up and go', 8)]) {
    const n = assessFallRisk({ readings: [rd], meds: [{ name: m, startedOn: '2026-12-10' }], changes: [{ name: 'Chair stands in 30 s', direction: 'lower' }], now: NOW });
    if (n) safe(n.text, `${m}/${rd.name}`);
  }

// ---- every language: same safety meaning, no "stop" wording, no numbers in the risk lines
const LANG_BAD: Record<string, RegExp[]> = {
  en: [/\bstop/i, /\bquit\b/i],
  es: [/deje de/i, /dejar de/i, /suspend/i, /pare de/i, /\bdetenga/i],
  ht: [/sispann/i, /kanpe pran/i, /rete pran/i],
};
const MUST: Record<string, RegExp[]> = {
  en: [/Ask your doctor or pharmacist/, /keep taking/],
  es: [/médico o farmacéutico/, /siga tomándo/],
  ht: [/doktè w oswa famasyen w/, /kontinye pran/],
};
for (const lang of ['en', 'es', 'ht']) {
  const cases = [
    assessFallRisk({ readings: [r('Timed up and go', 14)], lang, now: NOW }),
    assessFallRisk({ readings: [r('Walking speed', 0.8, 1, MEAS), r('Chair stands in 30 s', 7)], age: 70, sex: 'F', lang, now: NOW }),
    assessFallRisk({ readings: [r('Balance sway', 30), r('Timed up and go', 13)], lang, now: NOW }),
    assessFallRisk({ readings: [r('Balance sway', 30)], changes: [{ name: 'Walking speed', direction: 'lower' }, { name: 'Timed up and go', direction: 'higher' }], lang, now: NOW }),
    assessFallRisk({ readings: [r('Timed up and go', 9)], lang, now: NOW }),
    assessFallRisk({ readings: [r('Timed up and go', 13)], meds: [{ name: 'Zolpidem' }], lang, now: NOW }),
    assessFallRisk({ readings: [r('Timed up and go', 9)], meds: [{ name: 'tramadol' }, { name: 'Sertraline', sensitive: true }], lang, now: NOW }),
    assessFallRisk({ readings: [r('Timed up and go', 9)], meds: [{ name: 'Sertraline', sensitive: true }, { name: 'Quetiapine', sensitive: true }], lang, now: NOW }),
    ...(['benzodiazepine', 'sleep', 'opioid', 'antidepressant', 'antipsychotic', 'seizure_nerve', 'muscle_relaxant', 'antihistamine_anticholinergic', 'alpha_blocker', 'low_sugar'] as const).map((_, k) =>
      assessFallRisk({ readings: [r('Timed up and go', 13)], meds: [{ name: ['diazepam', 'zolpidem', 'morphine', 'sertraline', 'quetiapine', 'gabapentin', 'baclofen', 'meclizine', 'doxazosin', 'glipizide'][k] }], lang, now: NOW }),
    ),
    assessFallRisk({ readings: [r('Timed up and go', 13)], meds: [{ name: 'lisinopril', startedOn: '2026-12-10' }], lang, now: NOW }),
  ];
  for (const n of cases) {
    if (!n) {
      ok(false, `${lang}: case gave null`);
      continue;
    }
    safe(n.text, lang);
    for (const b of LANG_BAD[lang]) ok(!b.test(n.text), `${lang}: no ${b} in "${n.text}"`);
    ok(!/\d/.test(n.text), `${lang}: no numbers in the risk lines: "${n.text}"`);
    ok(!/\{\w+\}/.test(n.text), `${lang}: every placeholder filled: "${n.text}"`);
    if (n.meds.length) for (const m of MUST[lang]) ok(m.test(n.text), `${lang}: medicine line keeps ${m}: "${n.text}"`);
    ok(n.sources.length === 4 && n.sources.every((x) => x.length > 10), `${lang}: sources translated`);
  }
  if (lang !== 'en') {
    const en = assessFallRisk({ readings: [r('Timed up and go', 14)], now: NOW })?.text;
    ok(cases[0]?.text !== en, `${lang}: really translated`);
  }
}
const esHidden = assessFallRisk({ readings: [r('Timed up and go', 9)], meds: [{ name: 'Sertraline', sensitive: true }], lang: 'es', now: NOW });
ok(esHidden?.text.startsWith('Un medicamento de su lista') && !/sertralin|ánimo/i.test(esHidden.text), `es: sensitive medicine not named: "${esHidden?.text}"`);
const htTwo = assessFallRisk({ readings: [r('Walking speed', 0.8, 1, MEAS), r('Timed up and go', 14)], lang: 'ht', now: NOW });
ok(/tan pou leve epi mache ak vitès mache/.test(htTwo?.text ?? ''), `ht: list joined with "ak": "${htTwo?.text}"`);

// ---- the phone path, with a made-up database
const fake = (rows: { vitals: unknown[]; people: unknown[]; meds: unknown[] }): Sql =>
  ({
    all: async (q: string) => (/FROM vitals/.test(q) ? rows.vitals : /FROM people/.test(q) ? rows.people : /FROM medications/.test(q) ? rows.meds : []),
  }) as unknown as Sql;
(async () => {
  setFallRiskSql(null);
  ok((await fallRiskNudge('p1', { now: NOW })) === null, 'no database → null');
  setFallRiskSql(fake({ vitals: [], people: [{ birth_year: 1950, sex: 'F' }], meds: [] }));
  ok((await fallRiskNudge('p1', { now: NOW })) === null, 'no readings saved → null');
  setFallRiskSql(
    fake({
      vitals: [
        { name: 'Chair stands in 30 s', value_text: '8', measured_on: null, measured_at: NOW - 3 * DAY, created_at: NOW - 3 * DAY, context: '30-second chair stand' },
        { name: 'Walking speed', value_text: '1.25', measured_on: '2026-12-10', measured_at: null, created_at: NOW, context: EST },
      ],
      people: [{ birth_year: 1951, sex: 'F' }],
      meds: [
        { raw_text: 'lorazepam 0.5 mg', display: 'Lorazepam 0.5 mg', started_on: null, stopped_on: null, sensitive: 0, taking: 'yes' },
        { raw_text: 'oxycodone', display: null, started_on: null, stopped_on: '2026-01-01', sensitive: 0, taking: 'no' },
      ],
    }),
  );
  const n = await fallRiskNudge('p1', { now: NOW });
  ok(n?.level === 'higher' && n.signs.some((s) => s.vital === 'chair'), `woman 75, 8 stands (< 10) → higher (got ${n?.level})`);
  ok(n?.meds.length === 1 && n.meds[0].name === 'Lorazepam 0.5 mg', 'stopped medicine left out; current one named');
  if (n) safe(n.text, 'phone path');
  // A drop from the person's own usual (personalBaselineChanges, read through the same made-up database).
  const NOW2 = Date.now();
  const vit: unknown[] = [];
  for (let d = 60; d >= 15; d -= 2) vit.push({ name: 'Walking speed', value_text: String(1.3 + ((d % 3) - 1) * 0.02), measured_on: null, measured_at: NOW2 - d * DAY, created_at: NOW2 - d * DAY, context: MEAS });
  for (let d = 13; d >= 1; d--) vit.push({ name: 'Walking speed', value_text: '1.05', measured_on: null, measured_at: NOW2 - d * DAY, created_at: NOW2 - d * DAY, context: MEAS });
  const db2 = fake({ vitals: vit, people: [{ birth_year: 1950, sex: 'F' }], meds: [] });
  setLearnSource({ sql: db2, model: null });
  setFallRiskSql(db2);
  const b = await fallRiskNudge('p1');
  ok(b?.level === 'some' && b.signs.some((s) => s.vital === 'speed' && s.why === 'usual'), `walking speed down from usual (still above 1.0) → some: "${b?.text}"`);
  setLearnSource(null);
  setFallRiskSql(undefined);
  console.log(`${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
