/**
 * "Your week in health" rule engine (src/lib/weekly-review.ts) with fixture profiles. Pure: no phone needed.
 * Run: bun scripts/weekly-selftest.ts
 */
import weeklyCatalog from '@/i18n/weekly';
import { buildWeeklyReview, isWeeklyDue, narrationFacts, personalize, rankActions, WEEK_MS, type Action, type WeeklyInput } from '@/lib/weekly-review';

let fails = 0;
let passes = 0;
const check = (name: string, ok: unknown, got?: unknown) => {
  if (ok) passes++;
  else fails++;
  if (!ok) console.log(`FAIL ${name}${got === undefined ? '' : ` → ${JSON.stringify(got)}`}`);
};

const en = weeklyCatalog.en as Record<string, string>;
const tr = (key: string, vars: Record<string, string | number> = {}) => (en[key.replace(/^weekly\./, '')] ?? key).replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));

const NOW = Date.parse('2026-12-13T15:00:00');
const TODAY = '2026-12-13';
const DAY = 86_400_000;
const thisWeek = NOW - 2 * DAY;
const longAgo = NOW - 900 * DAY;

const base = (): WeeklyInput => ({
  personId: 'me',
  now: NOW,
  today: TODAY,
  sinceMs: NOW - WEEK_MS,
  age: 52,
  labs: [],
  meds: [],
  conditions: [],
  visits: [],
  doctors: [],
  refills: [],
  prices: [],
  bp: [],
  steps: {},
  wins: [],
  profile: { pct: 50, prevPct: null },
  learned: [],
  facts: [],
  uninsured: false,
  checkInDue: false,
  screeningsDue: [],
  learnOn: true,
});

/* ---------------- Rosa: rising A1c, a private result, nights and needle fear, money tight ---------------- */
const rosa: WeeklyInput = {
  ...base(),
  labs: [
    {
      key: 'a1c',
      name: 'A1c',
      unit: '%',
      sensitive: false,
      range: [4, 5.6],
      points: [
        { date: '2022-11-01', value: 6.6, text: '6.6', addedAt: longAgo },
        { date: '2024-11-01', value: 6.8, text: '6.8', addedAt: longAgo },
        { date: '2026-12-10', value: 7.0, text: '7.0', addedAt: thisWeek },
      ],
    },
    {
      key: 'hiv',
      name: 'HIV-1/2 Antigen/Antibody',
      unit: null,
      sensitive: true,
      range: null,
      points: [{ date: '2026-12-10', value: null, text: 'Nonreactive', addedAt: thisWeek }],
    },
  ],
  meds: [
    { id: 'm1', name: 'metformin 500 mg', addedAt: thisWeek, stoppedOn: null, dose: null },
    { id: 'm2', name: 'lisinopril 10 mg', addedAt: longAgo, stoppedOn: null, dose: 'times' },
  ],
  doctors: [{ id: 'd1', name: 'Dr. Patel', phone: '', isPrimary: true }],
  refills: [{ name: 'lisinopril', daysLeft: 5 }],
  prices: [{ med: 'metformin 500 mg', low: { seller: 'Cost Plus', cents: 400 }, high: { seller: 'CVS', cents: 1500 } }],
  bp: [
    { t: thisWeek, sys: 128, dia: 78 },
    { t: thisWeek + 3600_000, sys: 132, dia: 82 },
  ],
  steps: { '2026-12-13': 4000, '2026-12-12': 6000, '2026-12-05': 3000 },
  wins: [{ t: thisWeek, text: 'Switched to generic', saved: 25 }],
  profile: { pct: 67, prevPct: 50 },
  learned: [{ id: 'f1', kind: 'loose', text: "I'm scared of needles", addedAt: thisWeek }],
  facts: ["I'm scared of needles", 'I work nights at the hospital'],
  uninsured: true,
  checkInDue: true,
  screeningsDue: ['lipid', 'a1c'],
};
const r = buildWeeklyReview(rosa);

check('personalize: needles, nights, money', (() => {
  const p = personalize(rosa.facts, true);
  return p.needles && p.nights && p.moneyTight && !p.noCar;
})());
check('A1c trend line 6.6 → 7.0 over 4 years', r.changed.some((l) => l.key === 'weekly.trendYears' && l.vars.from === '6.6' && l.vars.to === '7.0' && l.vars.n === 4), r.changed);
check('A1c sparkline, marked new', r.sparks.some((s) => s.key === 'a1c' && s.isNew && s.points.length === 3 && s.dir === 'up'), r.sparks);
check('ahead: "may be higher" for A1c', r.ahead.some((l) => l.key === 'weekly.aheadHigher' && l.vars.name === 'A1c'), r.ahead);
check('new result line names A1c, not HIV', r.changed.some((l) => l.id === 'newResults' && String(l.vars.names) === 'A1c'), r.changed);
check('private result line is flagged sensitive', r.changed.some((l) => l.id === 'newPrivate' && l.sensitive));
check('3–5 actions', r.actions.length >= 3 && r.actions.length <= 5, r.actions.map((a) => a.id));
check('first action: video visit about A1c (impact 5)', r.actions[0].id === 'visit:a1c' && r.actions[0].impact === 5, r.actions[0]);
check('ranked by impact', r.actions.every((a, i) => i === 0 || r.actions[i - 1].impact >= a.impact), r.actions.map((a) => [a.id, a.impact]));
check('visit tip: evening slots for night work', r.actions[0].tip === 'weekly.tipNights', r.actions[0].tip);
check('visit price from care-costs ($30–$90)', r.actions[0].vars.low === 30 && r.actions[0].vars.high === 90, r.actions[0].vars);
check('with a doctor saved, the visit opens that doctor (not generic telehealth)', r.actions[0].route === '/you/doctor/d1' && r.actions[0].button === 'weekly.bVisitOwn' && r.actions[0].vars.doctor === 'Dr. Patel', r.actions[0]);
{
  const noDoc = buildWeeklyReview({ ...rosa, doctors: [] });
  const v = noDoc.actions.find((x) => x.id === 'visit:a1c');
  check('with no doctor, the visit opens the video-visit hub', !!v && v.route.startsWith('/need/doctor') && v.button === 'weekly.bVisit', v);
}
check('refill run-out on the timeline (5 days)', r.coming.some((c) => c.kind === 'refill' && c.date === '2026-12-18'), r.coming);
check('refill action (has a doctor) opens refills', r.actions.some((a) => a.route === '/tools/refills'), r.actions.map((a) => a.route));
check('lipid test due on the timeline', r.coming.some((c) => c.id === 'test:lipid'), r.coming);
const labActs = r.actions.filter((a) => a.promise === 'labs');
check('lab actions show a cash price and the needle tip', labActs.length === 0 || labActs.every((a) => /^\$\d+/.test(String(a.vars.price)) && a.tip === 'weekly.tipNeedles'), labActs);
check('no action or line from the private result', !JSON.stringify([r.actions, r.ahead, r.coming, r.highlight]).includes('HIV'));
check('narration never mentions the private result', !narrationFacts(r, tr as never).join('\n').includes('HIV') && !narrationFacts(r, tr as never).join('\n').includes('private'), narrationFacts(r, tr as never));
check('highlight: money saved', r.highlight.value === '$25' && r.highlight.key === 'weekly.hlSaved', r.highlight);
check('wins: profile grew, saved, learned, steps', ['winProfile', 'winSaved', 'winLearned', 'winSteps'].every((id) => r.wins.some((w) => w.id.startsWith(id))), r.wins.map((w) => w.id));
check('learned: links to edit', r.learned[0]?.route === '/you/loose');
check('blood pressure average', r.stats.bpAvg?.sys === 130 && r.stats.bpAvg.dia === 80, r.stats.bpAvg);
check('steps average this week', r.stats.stepsAvg === 5000, r.stats.stepsAvg);
check('same input, same review', JSON.stringify(buildWeeklyReview(rosa)) === JSON.stringify(r));

/* ---------------- Learning off: no new questions ---------------- */
const all = buildWeeklyReview({ ...rosa, refills: [], prices: [], labs: [], meds: [], doctors: [{ id: 'd', name: 'Dr A', phone: '555', isPrimary: true }], screeningsDue: [] });
check('learning on: check-in offered', all.actions.some((a) => a.id === 'checkin'), all.actions.map((a) => a.id));
const off = buildWeeklyReview({ ...rosa, refills: [], prices: [], labs: [], meds: [], doctors: [{ id: 'd', name: 'Dr A', phone: '555', isPrimary: true }], screeningsDue: [], learnOn: false });
check('learning off: no check-in', !off.actions.some((a) => a.id === 'checkin'), off.actions.map((a) => a.id));

/* ---------------- New user: nothing saved but a medicine ---------------- */
const fresh = buildWeeklyReview({ ...base(), meds: [{ id: 'm', name: 'atorvastatin', addedAt: thisWeek, stoppedOn: null, dose: null }] });
check('no doctor → add doctor', fresh.actions.some((a) => a.id === 'addDoctor'));
check('no labs → request past results', fresh.actions.some((a) => a.route === '/you/request-labs'));
check('no dose time → set a time', fresh.actions.some((a) => a.route === '/you/meds' && a.vars.med === 'atorvastatin'));
check('highlight falls back to profile %', fresh.highlight.value === '50%', fresh.highlight);

/* ---------------- S2: private medicines and conditions never reach the AI narration ---------------- */
const priv = buildWeeklyReview({
  ...base(),
  meds: [
    { id: 'b', name: 'Biktarvy', addedAt: thisWeek, stoppedOn: null, dose: null },
    { id: 's', name: 'Suboxone 8 mg film', addedAt: thisWeek, stoppedOn: null, dose: 'times' },
  ],
  conditions: [{ name: 'HIV', addedAt: thisWeek }],
});
const privFacts = narrationFacts(priv, tr as never).join('\n');
check('private med lines are marked sensitive', priv.changed.filter((l) => l.id.startsWith('med+:')).every((l) => l.sensitive), priv.changed);
check('private condition line is marked sensitive', priv.changed.filter((l) => l.id.startsWith('cond:')).every((l) => l.sensitive), priv.changed);
check('narration never names Biktarvy, Suboxone or HIV', !/Biktarvy|Suboxone|HIV/i.test(privFacts), privFacts);

/* ---------------- Overdue: a high LDL from 2 years ago, follow-up missed ---------------- */
const old = buildWeeklyReview({
  ...base(),
  labs: [{ key: 'ldl', name: 'LDL', unit: 'mg/dL', sensitive: false, range: [0, 99], points: [{ date: '2024-10-01', value: 162, text: '162', addedAt: longAgo }] }],
  visits: [{ date: '2025-06-01', doctor: 'Dr. Lee', addedAt: longAgo, followUpOn: '2025-12-01', followUp: 'Recheck cholesterol' }],
  doctors: [{ id: 'd', name: 'Dr. Lee', phone: '305', isPrimary: true }],
});
check('overdue recheck in ahead', old.ahead.some((l) => l.key === 'weekly.aheadRecheck'), old.ahead);
check('lipid recheck action with a price', old.actions.some((a) => a.id === 'lab:lipid' && a.button === 'weekly.bLab' && /^\$/.test(String(a.vars.price))), old.actions);
check('missed follow-up → book (impact 5, first)', old.actions[0].id === 'visit:followUp' && old.actions[0].impact === 5, old.actions[0]);
check('missed follow-up in ahead', old.ahead.some((l) => l.id === 'followUpLate'));

/* ---------------- Ranking rules ---------------- */
const mk = (id: string, impact: number, cost: number, savings = 0, button = 'weekly.bLab'): Action => ({ id, key: 'weekly.aLabScreen', vars: {}, icon: '', sub: 'weekly.aLabSub', button: button as never, route: '/', promise: 'labs', impact, savings, cost, effort: 2 });
const tight = rankActions([mk('dear', 3, 59), mk('cheap', 3, 29), mk('top', 5, 90)], true).map((a) => a.id);
check('money tight: impact first, then cheapest', tight.join() === 'top,cheap,dear', tight);
const saves = rankActions([mk('small', 2, 0, 5), mk('big', 2, 0, 40)], false).map((a) => a.id);
check('same impact: bigger savings first', saves.join() === 'big,small', saves);
const visits = rankActions([mk('v1', 5, 30, 0, 'weekly.bVisit'), mk('v2', 4, 30, 0, 'weekly.bVisit'), mk('x', 1, 0)], false).map((a) => a.id);
check('one video visit at most', visits.join() === 'v1,x', visits);
check('at most 5', rankActions([1, 2, 3, 4, 5, 6, 7].map((n) => mk(`a${n}`, n, 0)), false).length === 5);

/* ---------------- Wording guardrails ---------------- */
const aheadKeys = Object.keys(en).filter((k) => k.startsWith('ahead'));
check('ahead lines: no risk numbers, no diagnosis words', aheadKeys.every((k) => !/%|risk|diagnos|diabet|disease/i.test(en[k]) || k === 'aheadNote'), aheadKeys.filter((k) => /%|risk|diabet|disease/i.test(en[k])));
check('trend predictions say "talk with a doctor"', ['aheadHigher', 'aheadLower', 'aheadBp'].every((k) => /doctor/.test(en[k])));
check('cheaper-price action says ask your doctor before changing medicine', /ask your doctor/i.test(en.aPriceSub));
for (const lang of ['en', 'es', 'ht'] as const) {
  const c = weeklyCatalog[lang] as Record<string, string | undefined>;
  check(`notification (${lang}) has no details`, !!c.notifTitle && !!c.notifBody && !/[{}\d]/.test(`${c.notifTitle}${c.notifBody}`), [c.notifTitle, c.notifBody]);
}
check('every key used by the engine exists in English', (() => {
  const used = JSON.stringify([r, all, fresh, old]).match(/weekly\.[A-Za-z0-9]+/g) ?? [];
  const missing = [...new Set(used)].filter((k) => !(k.slice(7) in en));
  return missing.length === 0 || (console.log('missing', missing), false);
})());

/* ---------------- When it's due ---------------- */
check('due with no review yet', isWeeklyDue(null, NOW));
check('not due after 6 days', !isWeeklyDue(NOW - 6 * DAY, NOW));
check('due after 7 days', isWeeklyDue(NOW - 7 * DAY, NOW));

console.log(`${fails ? '✗' : '✓'} Weekly self-test: ${passes} passed, ${fails} failed`);
if (fails) process.exit(1);
