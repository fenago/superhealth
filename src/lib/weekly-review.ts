/* eslint-disable @typescript-eslint/no-require-imports */
import { getHomeTest, homePriceRange } from '@/data/home-tests';
import { getLabTest, priceRange, type LabTestId } from '@/data/lab-tests';
import type { MessageKey } from '@/i18n';
import { CARE_COSTS } from '@/lib/care-costs';
import { fmtMoney, fmtNumber } from '@/lib/format';
import { isSensitiveName } from '@/lib/sensitive';

/**
 * "Your week in health": a weekly look at the whole profile, in three layers.
 * - What changed (descriptive): new results, trends, medicines, visits, steps, blood pressure, profile.
 * - What's ahead (predictive, careful): direction only, never a diagnosis or a risk number, always
 *   "worth a talk with a doctor"; refill run-out dates, follow-ups and tests coming due.
 * - What to do (prescriptive): 3–5 ranked app actions, each opening a real flow. Health impact first,
 *   then savings, then effort. Medicine changes always go to "ask your doctor".
 *
 * buildWeeklyReview() is pure (no storage, no React, no AI), so it works offline and
 * scripts/weekly-selftest.ts checks it with fixture profiles. Loading data, saving and the
 * notification live in weekly-run.ts. Narration by the AI (optional) is narrateReview() below.
 *
 * Sensitive results (lab-catalog `sensitive`: HIV, STD, pregnancy, drug screens) are shown only on the
 * review screen: never on Home, in narration or in notifications, and never get predictions or actions.
 */

export type Promise4 = 'doctor' | 'medicine' | 'labs' | 'foundation';
export type Vars = Record<string, string | number>;

export type WLabPoint = { date: string; value: number | null; text: string; addedAt: number };
export type WLab = {
  key: string;
  name: string;
  unit: string | null;
  sensitive: boolean;
  /** Usual range (printed on the report, else the app's table). */
  range: [number, number] | null;
  /** Oldest first. */
  points: WLabPoint[];
};
export type WMed = { id: string; name: string; addedAt: number; stoppedOn: string | null; dose: 'times' | 'as_needed' | null };

export type WeeklyInput = {
  personId: string;
  now: number;
  /** YYYY-MM-DD, local. */
  today: string;
  /** Start of the period (last review, or 7 days ago). */
  sinceMs: number;
  age: number | null;
  labs: WLab[];
  meds: WMed[];
  conditions: { name: string; addedAt: number }[];
  visits: { date: string; doctor: string; addedAt: number; followUpOn: string | null; followUp: string }[];
  doctors: { id: string; name: string; phone: string; isPrimary: boolean }[];
  /** From the refill tracker. */
  refills: { name: string; daysLeft: number }[];
  /** Saved prices per medicine: cheapest and dearest seen. */
  prices: { med: string; low: { seller: string; cents: number }; high: { seller: string; cents: number } | null }[];
  bp: { t: number; sys: number; dia: number }[];
  /** YYYY-MM-DD → steps. */
  steps: Record<string, number>;
  wins: { t: number; text: string; saved?: number }[];
  /** 0–100 now, and at the last review. */
  profile: { pct: number; prevPct: number | null };
  /** Things added to the record in this period that the person didn't type in a form. */
  learned: { id: string; kind: string; text: string; addedAt: number }[];
  /** Personal facts ("scared of needles", "I work nights"), for personalizing. */
  facts: string[];
  uninsured: boolean;
  checkInDue: boolean;
  /** Tests the screening plan (engine.js plan) suggests for this age, sex and conditions. */
  screeningsDue: LabTestId[];
  /** The "Learn about me" switch. Off: no new questions are suggested. */
  learnOn: boolean;
  /**
   * Screenings and shots recommended for this age and sex (MyHealthfinder, lib/lab-words.ts), from the
   * phone's saved copy. Optional: older inputs and fixtures have none.
   */
  prevention?: WPrevention[];
};
export type WPrevention = { id: string; title: string; kind: string; sensitive: boolean; homeTest?: string; labTest?: string };

export type Line = { id: string; key: MessageKey; vars: Vars; icon: string; sensitive?: boolean };
export type Action = Line & {
  sub: MessageKey;
  button: MessageKey;
  route: string;
  promise: Promise4;
  /** 1–5, health impact. */
  impact: number;
  /** Dollars saved. */
  savings: number;
  /** Dollars it costs (cheapest first when money is tight). */
  cost: number;
  /** 1 = one tap, 3 = a trip. */
  effort: number;
  tip?: MessageKey;
};
export type Spark = { key: string; name: string; unit: string | null; points: { date: string; value: number; text: string }[]; range: [number, number] | null; dir: 'up' | 'down' | 'steady'; isNew: boolean; sensitive: boolean };
export type Coming = { id: string; date: string; kind: 'refill' | 'followUp' | 'test'; key: MessageKey; vars: Vars; route: string };
export type Learned = { id: string; kind: string; text: string; date: string; route: string };
export type WeeklyReview = {
  version: 1;
  personId: string;
  createdAt: number;
  periodStart: string;
  periodEnd: string;
  /** The big number on Home. Never from a sensitive result. */
  highlight: { value: string; key: MessageKey };
  changed: Line[];
  ahead: Line[];
  actions: Action[];
  sparks: Spark[];
  coming: Coming[];
  wins: Line[];
  learned: Learned[];
  stats: { profilePct: number; stepsAvg: number | null; bpAvg: { sys: number; dia: number; n: number } | null; newResults: number; saved: number };
};

export const WEEK_MS = 7 * 86_400_000;
const DAY = 86_400_000;
export const TELE_ROUTE = '/need/doctor';
const valid = (d: string | null | undefined): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d));
const dayMs = (d: string) => Date.parse(`${d}T12:00:00`);
const daysBetween = (from: string, to: string) => Math.round((dayMs(to) - dayMs(from)) / DAY);
const isoLocal = (t: number) => {
  const d = new Date(t);
  return new Date(t - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};
const addDays = (d: string, n: number) => isoLocal(dayMs(d) + n * DAY);
const dollars = (n: number) => fmtMoney(Math.round(n), undefined, { cents: false });
const round1 = (n: number) => Math.round(n * 10) / 10;
const num = (v: number) => (Number.isInteger(v) ? String(v) : String(round1(v)));

/** A due date the review is ready on: 7 days after the last one. */
export const isWeeklyDue = (lastAt: number | null, now: number) => !lastAt || now - lastAt >= WEEK_MS;

/** Which orderable test (cash price, lab-tests.ts) covers a saved result's test key. */
export function orderableFor(key: string): LabTestId | null {
  const k = key.toLowerCase();
  if (/^(a1c|hba1c)$/.test(k)) return 'a1c';
  if (/^(ldl|hdl|chol|tg|trig|nonhdl|non-hdl|vldl)/.test(k)) return 'lipid';
  if (/^(glu|egfr|creat|bun|k|na|cl|co2|ca|alt|ast|alp|alb|tp|bili)/.test(k)) return 'cmp';
  if (/^(hgb|hct|wbc|rbc|plt|mcv|mch)/.test(k)) return 'cbc';
  if (/^tsh/.test(k)) return 'tsh';
  if (/^vitd|25oh|vit_d/.test(k)) return 'vitd';
  if (/^b12/.test(k)) return 'b12';
  return null;
}

/** Loose facts that change how actions are offered. */
export function personalize(facts: string[], uninsured: boolean) {
  const all = facts.join(' \n ');
  return {
    needles: /needle|blood draw|faint|aguja|sangr[ea].{0,10}miedo|zegwi|piki/i.test(all),
    nights: /night shift|work(s|ing)? nights?|overnight|graveyard|trabajo de noche|turno de noche|travay lannwit/i.test(all),
    moneyTight: uninsured || /money is tight|tight on money|can'?t afford|cannot afford|broke|no tengo dinero|no me alcanza|pa gen lajan/i.test(all),
    noCar: /no car|don'?t drive|do not drive|can'?t drive|no ride|no tengo carro|no manejo|pa gen machin/i.test(all),
  };
}

function trendSpan(from: string, to: string): { key: MessageKey; n: number } {
  const d = daysBetween(from, to);
  if (d >= 365 * 1.5) return { key: 'weekly.trendYears', n: Math.round(d / 365) };
  if (d >= 60) return { key: 'weekly.trendMonths', n: Math.round(d / 30.4) };
  return { key: 'weekly.trendDays', n: Math.max(1, d) };
}

/** Builds the review. Pure: same input, same output. */
export function buildWeeklyReview(i: WeeklyInput): WeeklyReview {
  const since = i.sinceMs;
  const periodStart = isoLocal(since);
  const inPeriod = (t: number) => t >= since && t <= i.now + 60_000;
  const p = personalize(i.facts, i.uninsured);
  const tele = CARE_COSTS.tele;
  const changed: Line[] = [];
  const ahead: Line[] = [];
  const actions: Action[] = [];
  const coming: Coming[] = [];
  const wins: Line[] = [];
  const sparks: Spark[] = [];

  const visitTip = p.nights ? ('weekly.tipNights' as const) : p.noCar ? ('weekly.tipNoCar' as const) : undefined;
  const labTip = p.needles ? ('weekly.tipNeedles' as const) : p.moneyTight ? ('weekly.tipMoney' as const) : undefined;
  // Their own doctor first: with one saved, a visit step opens that doctor's page (call, portal), not a video visit.
  const ownDoc = i.doctors.find((d) => d.isPrimary) ?? i.doctors[0];
  const visitAction = (id: string, key: MessageKey, vars: Vars, impact: number, route = TELE_ROUTE): Action => ({
    id,
    key,
    vars: { ...vars, low: tele.low, high: tele.high, doctor: (vars.doctor as string) || ownDoc?.name || '' },
    icon: ownDoc ? 'stethoscope' : 'video',
    sub: ownDoc ? 'weekly.aVisitSubOwn' : 'weekly.aVisitSub',
    button: ownDoc ? 'weekly.bVisitOwn' : 'weekly.bVisit',
    route: ownDoc ? `/you/doctor/${ownDoc.id}` : route,
    promise: 'doctor',
    impact,
    savings: 0,
    cost: tele.low,
    effort: 2,
    tip: visitTip,
  });
  const labAction = (id: string, test: LabTestId, key: MessageKey, vars: Vars, impact: number): Action | null => {
    const t = getLabTest(test);
    if (!t) return null;
    const [low] = priceRange(t);
    return {
      id,
      key,
      vars: { ...vars, price: dollars(low) },
      icon: 'testtube.2',
      sub: 'weekly.aLabSub',
      button: 'weekly.bLab',
      route: `/tools/lab-tests?test=${test}`,
      promise: 'labs',
      impact,
      savings: 0,
      cost: low,
      effort: 3,
      tip: labTip,
    };
  };

  /* ---------------- labs: new results, trends, what's ahead, overdue ---------------- */
  const newLabs = i.labs.filter((l) => l.points.some((pt) => inPeriod(pt.addedAt)));
  const openNames = newLabs.filter((l) => !l.sensitive).map((l) => l.name || l.key.toUpperCase());
  const privateNew = newLabs.filter((l) => l.sensitive).length;
  if (openNames.length)
    changed.push({ id: 'newResults', key: openNames.length === 1 ? 'weekly.newResult1' : 'weekly.newResults', vars: { n: openNames.length, names: openNames.slice(0, 4).join(', ') }, icon: 'testtube.2' });
  if (privateNew) changed.push({ id: 'newPrivate', key: 'weekly.newPrivate', vars: { n: privateNew }, icon: 'lock', sensitive: true });

  const lastVisit = i.visits.filter((v) => valid(v.date)).map((v) => v.date).sort().pop() ?? null;
  const ordered = new Set<LabTestId>();
  for (const l of i.labs) {
    const pts = l.points.filter((pt) => pt.value != null && valid(pt.date)) as (WLabPoint & { value: number })[];
    const dates = new Set(pts.map((pt) => pt.date));
    const isNew = l.points.some((pt) => inPeriod(pt.addedAt));
    const name = l.name || l.key.toUpperCase();
    const latest = [...l.points].filter((pt) => valid(pt.date)).pop();
    if (dates.size >= 2) {
      const first = pts[0];
      const last = pts[pts.length - 1];
      const prev = pts[pts.length - 2];
      const base = Math.max(Math.abs(first.value), 1e-9);
      const dir: Spark['dir'] = Math.abs(last.value - first.value) / base < 0.05 ? 'steady' : last.value > first.value ? 'up' : 'down';
      if (isNew || dir !== 'steady') {
        sparks.push({ key: l.key, name, unit: l.unit, points: pts.map((pt) => ({ date: pt.date, value: pt.value, text: pt.text.trim() || num(pt.value) })), range: l.range, dir, isNew, sensitive: l.sensitive });
        const span = trendSpan(first.date, last.date);
        changed.push({ id: `trend:${l.key}`, key: span.key, vars: { name, from: first.text.trim() || num(first.value), to: last.text.trim() || num(last.value), n: span.n, unit: l.unit ?? '' }, icon: 'chart.line.uptrend.xyaxis', sensitive: l.sensitive });
      }
      // Ahead: direction only. Rising toward or past the top of the usual range (or falling below the bottom).
      if (!l.sensitive && l.range && dir !== 'steady') {
        const [lo, hi] = l.range;
        const step = last.value - prev.value;
        const next = last.value + step;
        const up = dir === 'up' && step >= 0 && (last.value > hi || next > hi);
        const down = dir === 'down' && step <= 0 && (last.value < lo || next < lo);
        if (up || down) {
          ahead.push({ id: `ahead:${l.key}`, key: up ? 'weekly.aheadHigher' : 'weekly.aheadLower', vars: { name }, icon: up ? 'arrow.up.right' : 'arrow.down.right' });
          const outside = last.value > hi || last.value < lo;
          // Only if no visit since that result: a doctor may already know.
          if (!lastVisit || lastVisit < last.date) actions.push(visitAction(`visit:${l.key}`, 'weekly.aVisitLab', { name }, outside ? 5 : 4, `${TELE_ROUTE}?q=${encodeURIComponent(name)}`));
        }
      }
    }
    // Overdue: a result outside the usual range that's over a year old (an annual recheck for high readings).
    if (!l.sensitive && latest && latest.value != null && l.range && daysBetween(latest.date, i.today) > 365) {
      const out = latest.value > l.range[1] || latest.value < l.range[0];
      const test = orderableFor(l.key);
      if (out && test && !ordered.has(test)) {
        ordered.add(test);
        ahead.push({ id: `overdue:${l.key}`, key: 'weekly.aheadRecheck', vars: { name, date: latest.date }, icon: 'clock.badge.exclamationmark' });
        coming.push({ id: `test:${test}`, date: i.today, kind: 'test', key: 'weekly.comingTestNow', vars: { name }, route: `/tools/lab-tests?test=${test}` });
        const a = labAction(`lab:${test}`, test, 'weekly.aLabRecheck', { name }, 4);
        if (a) actions.push(a);
      }
    }
  }
  // No lipid panel in 12+ months (adults, or anyone who has had one).
  const lipid = i.labs.filter((l) => orderableFor(l.key) === 'lipid');
  const lipidLast = lipid.flatMap((l) => l.points.map((pt) => pt.date)).filter(valid).sort().pop() ?? null;
  if (!ordered.has('lipid') && ((lipidLast && daysBetween(lipidLast, i.today) > 365) || (!lipidLast && (i.age ?? 0) >= 20 && i.screeningsDue.includes('lipid')))) {
    ordered.add('lipid');
    ahead.push({ id: 'overdue:lipid', key: lipidLast ? 'weekly.aheadLipidOld' : 'weekly.aheadLipidNone', vars: { date: lipidLast ?? '' }, icon: 'clock.badge.exclamationmark' });
    coming.push({ id: 'test:lipid', date: i.today, kind: 'test', key: 'weekly.comingTest', vars: { test: 'lipid' }, route: '/tools/lab-tests?test=lipid' });
    const a = labAction('lab:lipid', 'lipid', 'weekly.aLabScreen', { test: 'lipid' }, 3);
    if (a) actions.push(a);
  }
  // Screenings the plan suggests that haven't been done in the last year.
  const doneRecently = new Set(
    i.labs
      .filter((l) => l.points.some((pt) => valid(pt.date) && daysBetween(pt.date, i.today) <= 365))
      .map((l) => orderableFor(l.key))
      .filter((x): x is LabTestId => !!x),
  );
  for (const test of i.screeningsDue) {
    if (ordered.has(test) || doneRecently.has(test) || test === 'sti' || test === 'pregnancy') continue;
    ordered.add(test);
    coming.push({ id: `test:${test}`, date: i.today, kind: 'test', key: 'weekly.comingTest', vars: { test }, route: `/tools/lab-tests?test=${test}` });
    const a = labAction(`lab:${test}`, test, 'weekly.aLabScreen', { test }, 3);
    if (a) actions.push(a);
  }

  /* ---------------- screenings and shots for this age (MyHealthfinder) ---------------- */
  // Never a private topic (HIV, STIs, pregnancy, drug use). One with a home test from the drugstore
  // ("You're 50: colon screening, a FIT kit is about $20") and one more, pointing to the full list.
  const bpChecked = i.bp.some((r) => r.t >= i.now - 365 * DAY);
  let prevHome = 0;
  let prevOther = 0;
  for (const x of i.prevention ?? []) {
    if (x.sensitive || x.kind !== 'screening' || isSensitiveName(x.title)) continue;
    const lab = x.labTest as LabTestId | undefined;
    if (lab && (ordered.has(lab) || doneRecently.has(lab))) continue;
    if (x.id === '533' && bpChecked) continue; // blood pressure: already measured this year
    const home = getHomeTest(x.homeTest);
    const range = home ? homePriceRange(home) : null;
    if (home && range && !prevHome) {
      prevHome++;
      actions.push({ id: `prevent:${x.id}`, key: 'labwords.wPreventHome', vars: { title: x.title, price: dollars(range[0]) }, icon: 'checklist', sub: 'labwords.wPreventHomeSub', button: 'labwords.wPreventHomeBtn', route: `/tools/home-tests?test=${home.id}`, promise: 'labs', impact: 3, savings: 0, cost: range[0], effort: 1 });
    } else if (!home && !prevOther) {
      prevOther++;
      actions.push({ id: `prevent:${x.id}`, key: 'labwords.wPrevent', vars: { title: x.title }, icon: 'checklist', sub: 'labwords.wPreventSub', button: 'labwords.wPreventBtn', route: '/tools/prevention', promise: 'labs', impact: 2, savings: 0, cost: 0, effort: 2 });
    }
  }

  /* ---------------- medicines ---------------- */
  for (const m of i.meds.filter((x) => !x.stoppedOn && inPeriod(x.addedAt)).slice(0, 3)) changed.push({ id: `med+:${m.id}`, key: 'weekly.medAdded', vars: { med: m.name }, icon: 'pills', sensitive: isSensitiveName(m.name) });
  for (const m of i.meds.filter((x) => valid(x.stoppedOn) && x.stoppedOn! >= periodStart).slice(0, 2)) changed.push({ id: `med-:${m.id}`, key: 'weekly.medStopped', vars: { med: m.name }, icon: 'pills', sensitive: isSensitiveName(m.name) });
  for (const c of i.conditions.filter((x) => inPeriod(x.addedAt)).slice(0, 2)) changed.push({ id: `cond:${c.name}`, key: 'weekly.condAdded', vars: { name: c.name }, icon: 'heart.text.square', sensitive: isSensitiveName(c.name) });
  const active = i.meds.filter((m) => !m.stoppedOn);
  const noDose = active.find((m) => m.dose === null);
  if (noDose)
    actions.push({ id: `dose:${noDose.id}`, key: 'weekly.aDose', vars: { med: noDose.name }, icon: 'alarm', sub: 'weekly.aDoseSub', button: 'weekly.bDose', route: '/you/meds', promise: 'medicine', impact: 3, savings: 0, cost: 0, effort: 1 });

  // Refills: run-out dates.
  for (const r of [...i.refills].sort((a, b) => a.daysLeft - b.daysLeft)) {
    if (r.daysLeft > 21) continue;
    const date = addDays(i.today, Math.max(0, r.daysLeft));
    coming.push({ id: `refill:${r.name}`, date, kind: 'refill', key: r.daysLeft <= 0 ? 'weekly.comingRefillOut' : 'weekly.comingRefill', vars: { med: r.name, date }, route: '/tools/refills' });
    if (r.daysLeft <= 7) {
      ahead.push({ id: `runout:${r.name}`, key: r.daysLeft <= 0 ? 'weekly.aheadRanOut' : 'weekly.aheadRunOut', vars: { med: r.name, date }, icon: 'pills', sensitive: isSensitiveName(r.name) });
      if (!actions.some((a) => a.id.startsWith('refill:')))
        actions.push(
          i.doctors.length
            ? { id: `refill:${r.name}`, key: 'weekly.aRefill', vars: { med: r.name, date }, icon: 'arrow.clockwise', sub: 'weekly.aRefillSub', button: 'weekly.bRefill', route: '/tools/refills', promise: 'medicine', impact: 4, savings: 0, cost: 0, effort: 1 }
            : { ...visitAction(`refill:${r.name}`, 'weekly.aRefillVisit', { med: r.name, date }, 4), promise: 'medicine' },
        );
    }
  }
  // Prices: a cheaper place already found for a medicine.
  const deal = i.prices
    .filter((x) => x.high && x.high.cents - x.low.cents >= 500)
    .sort((a, b) => b.high!.cents - b.low.cents - (a.high!.cents - a.low.cents))[0];
  if (deal) {
    const save = (deal.high!.cents - deal.low.cents) / 100;
    actions.push({
      id: `price:${deal.med}`,
      key: 'weekly.aPrice',
      vars: { med: deal.med, low: dollars(deal.low.cents / 100), seller: deal.low.seller, save: dollars(save) },
      icon: 'dollarsign.circle',
      sub: 'weekly.aPriceSub',
      button: 'weekly.bPrice',
      route: `/tools/cheaper?q=${encodeURIComponent(deal.med)}`,
      promise: 'medicine',
      impact: 2,
      savings: save,
      cost: 0,
      effort: 1,
    });
  } else {
    const unpriced = active.find((m) => !i.prices.some((x) => x.med.toLowerCase() === m.name.toLowerCase()));
    if (unpriced && p.moneyTight)
      actions.push({ id: `price:${unpriced.name}`, key: 'weekly.aPriceCheck', vars: { med: unpriced.name }, icon: 'dollarsign.circle', sub: 'weekly.aPriceSub', button: 'weekly.bPriceCheck', route: `/tools/cheaper?q=${encodeURIComponent(unpriced.name)}`, promise: 'medicine', impact: 2, savings: 0, cost: 0, effort: 1 });
  }

  /* ---------------- visits and follow-ups ---------------- */
  for (const v of i.visits.filter((x) => valid(x.date) && (inPeriod(x.addedAt) || x.date >= periodStart)).slice(0, 2))
    changed.push({ id: `visit:${v.date}`, key: v.doctor ? 'weekly.visitDone' : 'weekly.visitDoneNoDr', vars: { doctor: v.doctor, date: v.date }, icon: 'stethoscope' });
  for (const v of i.visits) {
    if (!valid(v.followUpOn)) continue;
    const f = v.followUpOn;
    const what = v.followUp || '';
    if (f >= i.today && daysBetween(i.today, f) <= 60) coming.push({ id: `fu:${f}`, date: f, kind: 'followUp', key: 'weekly.comingFollowUp', vars: { what, doctor: v.doctor, date: f }, route: ownDoc ? `/you/doctor/${ownDoc.id}` : TELE_ROUTE });
    else if (f < i.today && (!lastVisit || lastVisit < f) && !ahead.some((a) => a.id === 'followUpLate')) {
      ahead.push({ id: 'followUpLate', key: 'weekly.aheadFollowUp', vars: { date: f, what }, icon: 'calendar.badge.exclamationmark' });
      actions.push(visitAction(`visit:followUp`, 'weekly.aVisitFollowUp', { date: f, doctor: v.doctor }, 5));
    }
  }

  /* ---------------- vitals: blood pressure and steps ---------------- */
  const bpWeek = i.bp.filter((r) => inPeriod(r.t));
  let bpAvg: WeeklyReview['stats']['bpAvg'] = null;
  if (bpWeek.length) {
    const sys = Math.round(bpWeek.reduce((a, r) => a + r.sys, 0) / bpWeek.length);
    const dia = Math.round(bpWeek.reduce((a, r) => a + r.dia, 0) / bpWeek.length);
    bpAvg = { sys, dia, n: bpWeek.length };
    changed.push({ id: 'bp', key: 'weekly.bpAvg', vars: { sys, dia, n: bpWeek.length }, icon: 'heart' });
    if (sys >= 130 || dia >= 80) {
      ahead.push({ id: 'aheadBp', key: 'weekly.aheadBp', vars: {}, icon: 'heart' });
      if (!lastVisit || dayMs(lastVisit) < since) actions.push(visitAction('visit:bp', 'weekly.aVisitBp', { sys, dia }, 4));
    }
  }
  const stepDays = (from: number, to: number) => {
    const xs: number[] = [];
    for (let d = from; d < to; d++) {
      const s = i.steps[addDays(i.today, -d)];
      if (s && s > 0) xs.push(s);
    }
    return xs;
  };
  const thisWeek = stepDays(0, 7);
  const lastWeek = stepDays(7, 14);
  const stepsAvg = thisWeek.length ? Math.round(thisWeek.reduce((a, b) => a + b, 0) / thisWeek.length) : null;
  if (stepsAvg != null) {
    const prev = lastWeek.length ? Math.round(lastWeek.reduce((a, b) => a + b, 0) / lastWeek.length) : null;
    changed.push({ id: 'steps', key: prev ? 'weekly.stepsVs' : 'weekly.steps', vars: { n: fmtNumber(stepsAvg), prev: fmtNumber(prev ?? 0) }, icon: 'figure.walk' });
    const total = thisWeek.reduce((a, b) => a + b, 0);
    wins.push({ id: 'winSteps', key: prev && stepsAvg > prev ? 'weekly.winStepsUp' : 'weekly.winSteps', vars: { n: fmtNumber(total) }, icon: 'figure.walk' });
  }

  /* ---------------- profile, wins, money ---------------- */
  changed.push({ id: 'profile', key: 'weekly.profilePct', vars: { pct: i.profile.pct }, icon: 'person.crop.circle' });
  if (i.profile.prevPct != null && i.profile.pct > i.profile.prevPct) wins.push({ id: 'winProfile', key: 'weekly.winProfile', vars: { from: i.profile.prevPct, to: i.profile.pct }, icon: 'person.crop.circle.badge.checkmark' });
  if (i.learned.length) wins.push({ id: 'winLearned', key: i.learned.length === 1 ? 'weekly.winLearned1' : 'weekly.winLearned', vars: { n: i.learned.length }, icon: 'sparkles' });
  const weekWins = i.wins.filter((w) => inPeriod(w.t));
  const saved = weekWins.reduce((a, w) => a + (w.saved ?? 0), 0);
  if (saved > 0) wins.push({ id: 'winSaved', key: 'weekly.winSaved', vars: { amount: dollars(saved) }, icon: 'dollarsign.circle' });
  const others = weekWins.filter((w) => !w.saved).length;
  if (others) wins.push({ id: 'winCount', key: others === 1 ? 'weekly.winOne' : 'weekly.winMany', vars: { n: others }, icon: 'star' });

  /* ---------------- care team gaps ---------------- */
  if (!i.doctors.length)
    actions.push({ id: 'addDoctor', key: 'weekly.aAddDoctor', vars: {}, icon: 'person.badge.plus', sub: 'weekly.aAddDoctorSub', button: 'weekly.bAddDoctor', route: '/you/doctor-add', promise: 'doctor', impact: 3, savings: 0, cost: 0, effort: 1 });
  else {
    const noPhone = i.doctors.find((d) => !d.phone.trim());
    if (noPhone)
      actions.push({ id: `phone:${noPhone.id}`, key: 'weekly.aPhone', vars: { name: noPhone.name }, icon: 'phone', sub: 'weekly.aPhoneSub', button: 'weekly.bPhone', route: `/you/doctor/${noPhone.id}`, promise: 'doctor', impact: 2, savings: 0, cost: 0, effort: 1 });
  }
  if (!i.labs.length)
    actions.push({ id: 'requestLabs', key: 'weekly.aRequestLabs', vars: {}, icon: 'envelope', sub: 'weekly.aRequestLabsSub', button: 'weekly.bRequestLabs', route: '/you/request-labs', promise: 'labs', impact: 2, savings: 0, cost: 0, effort: 1 });
  if (i.checkInDue && i.learnOn)
    actions.push({ id: 'checkin', key: 'weekly.aCheckIn', vars: {}, icon: 'checklist', sub: 'weekly.aCheckInSub', button: 'weekly.bCheckIn', route: '/you/checkin', promise: 'foundation', impact: 1, savings: 0, cost: 0, effort: 1 });

  /* ---------------- rank: impact, then savings (or cheapest first when money is tight), then effort ---------------- */
  const ranked = rankActions(actions, p.moneyTight);

  // Coming up: soonest first, one per id.
  const seen = new Set<string>();
  const comingSorted = coming.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true))).sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));

  const newResults = openNames.length;
  const pctStr = `${i.profile.pct}%`;
  const highlight: WeeklyReview['highlight'] =
    saved > 0
      ? { value: dollars(saved), key: 'weekly.hlSaved' }
      : newResults > 0
        ? { value: String(newResults), key: newResults === 1 ? 'weekly.hlResult1' : 'weekly.hlResults' }
        : stepsAvg != null
          ? { value: fmtNumber(stepsAvg), key: 'weekly.hlSteps' }
          : { value: pctStr, key: 'weekly.hlProfile' };

  return {
    version: 1,
    personId: i.personId,
    createdAt: i.now,
    periodStart,
    periodEnd: i.today,
    highlight,
    changed,
    ahead,
    actions: ranked,
    sparks: sparks.sort((a, b) => Number(b.isNew) - Number(a.isNew)).slice(0, 6),
    coming: comingSorted.slice(0, 8),
    wins,
    learned: [...i.learned]
      .sort((a, b) => b.addedAt - a.addedAt)
      .slice(0, 8)
      .map((l) => ({ id: l.id, kind: l.kind, text: l.text, date: isoLocal(l.addedAt), route: `/you/${l.kind}` })),
    stats: { profilePct: i.profile.pct, stepsAvg, bpAvg, newResults, saved },
  };
}

/** Health impact first; then savings (or lowest cost when money is tight); then least effort. One video visit at most. 3–5 kept. */
export function rankActions(xs: Action[], moneyTight: boolean): Action[] {
  const sorted = [...xs].sort(
    (a, b) => b.impact - a.impact || (moneyTight ? a.cost - b.cost : 0) || b.savings - a.savings || a.effort - b.effort || a.id.localeCompare(b.id),
  );
  const out: Action[] = [];
  let visit = false;
  for (const a of sorted) {
    const isVisit = a.button === 'weekly.bVisit';
    if (isVisit && visit) continue;
    if (isVisit) visit = true;
    if (!out.some((o) => o.id === a.id)) out.push(a);
  }
  return out.slice(0, 5);
}

/* ---------------------------------- narration ---------------------------------- */

type Tr = (key: MessageKey, vars?: Vars) => string;

/**
 * The review as short plain lines for the AI to narrate. Never includes sensitive results.
 * `tr` is the translate function (so the lines are in the person's language).
 */
export function narrationFacts(r: WeeklyReview, tr: Tr): string[] {
  const line = (l: Line) => tr(l.key, l.vars);
  return [
    ...r.changed.filter((l) => !l.sensitive).map((l) => `Changed: ${line(l)}`),
    ...r.ahead.filter((l) => !l.sensitive).map((l) => `Ahead: ${line(l)}`),
    ...r.wins.filter((l) => !l.sensitive).map((l) => `Win: ${line(l)}`),
    ...r.actions
      .filter((a) => !Object.values(a.vars ?? {}).some((v) => typeof v === 'string' && isSensitiveName(v)))
      .slice(0, 3)
      .map((a) => `Next step: ${line(a)}`),
  ];
}

export const NARRATION_RULES = `Write a short, warm note (3 or 4 sentences, about a 6th-grade reading level) about this person's week in health, from the facts below only.
- Start with one win. Then the most important change. Then the first next step.
- Say "in the usual range", "above the usual range" or "below the usual range". Never say "normal", "abnormal", or name a disease.
- Never predict a diagnosis or give a risk number or percent. For a trend, say where it is heading and that it is worth a talk with a doctor.
- Never tell them to start, stop or change a medicine; say to ask their doctor or pharmacist.
- No headings, no lists, no charts. Write in the same language as the facts.`;

/**
 * Optional: the AI writes a short note about the review. Runs through runAI (Gemma on the phone, then
 * the person's own Google key, then their own Anthropic key; the profile is added as for every call),
 * then the safety post-check. Returns null when the AI isn't ready or isn't allowed to see health details.
 */
export async function narrateReview(r: WeeklyReview, tr: Tr, notes: { meds: string; diagnosis: string }, onToken?: (s: string) => void): Promise<string | null> {
  const { aiReady, aiState, runAI, SYSTEM, usingCloud } = require('@/lib/ai') as typeof import('@/lib/ai');
  const { cloudAllows } = require('@/lib/consent') as typeof import('@/lib/consent');
  const { safetyPostCheck } = require('@/lib/ai-format') as typeof import('@/lib/ai-format');
  const s = aiState();
  if (!aiReady(s)) return null;
  // A cloud model (own key) sees health details only if the person allowed both their saved list and health details.
  if (usingCloud(s) && !(cloudAllows('list') && cloudAllows('health'))) return null;
  const facts = narrationFacts(r, tr);
  if (!facts.length) return null;
  const out = await runAI([{ type: 'text', text: `${NARRATION_RULES}\n\nFacts:\n${facts.join('\n')}` }], onToken, undefined, SYSTEM, { tools: false });
  const clean = out.replace(/```[\s\S]*?```/g, '').trim();
  return clean ? safetyPostCheck(clean, notes).text : null;
}

/** A saved review can be days old: drop next steps the person has already done since (e.g. added a doctor). Pure. */
export function stillToDo(actions: Action[], now: { hasDoctor: boolean; hasPharmacy?: boolean }): Action[] {
  return actions.filter((a) => !(a.id === 'addDoctor' && now.hasDoctor) && !(a.id === 'addPharmacy' && now.hasPharmacy));
}
