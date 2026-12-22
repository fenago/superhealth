import { LAB_NAMES, LAB_TESTS } from '@/data/lab-tests';
import { translate, translateOr, type MessageKey } from '@/i18n';
import { latestWeight, loadBody } from '@/lib/body-basics';
import { OUT_FLAG } from '@/lib/cues';
import { dbAvailable } from '@/lib/db';
import { loadDentalEye } from '@/lib/dental-eye-store';
import { diabetesStepFacts } from '@/lib/diabetes';
import type { Lang } from '@/lib/i18n';
import { isUrgentPoint, recentEnough } from '@/lib/lab-analysis';
import { labFacts, labPartName } from '@/lib/lab-facts';
import { pickLabs } from '@/lib/lab-picks';
import { loadLabSeries } from '@/lib/lab-store';
import { loadPharmacy } from '@/lib/pharmacy';
import { loadReadings } from '@/lib/readings';
import { loadRefills, refillDaysLeft } from '@/lib/refills';
import { isSensitiveName } from '@/lib/sensitive';
import { cueInputFrom, todayLocal } from '@/lib/use-care';
import { openFollowUps } from '@/lib/visit-store';
import { loadYou } from '@/lib/you';
import type { StepFacts } from './types';

/** Reads one person's record into the facts the steps are built from. Only this phone; nothing is fetched. */
export type LoadedFacts = StepFacts & { /** A very high blood pressure this week: the card for that stands alone. */ urgentNow: boolean };

export async function loadStepFacts(person: string, lang: Lang): Promise<LoadedFacts> {
  const today = todayLocal();
  const ruleLang = lang === 'es' || lang === 'ht' ? lang : 'en';
  const [you, refills, series, readings, body, lf, orders, kvPharmacy] = await Promise.all([
    loadYou(person),
    loadRefills(person),
    loadLabSeries(person),
    loadReadings(person),
    loadBody(person),
    labFacts(person, true),
    openFollowUps(person),
    person === 'me' ? loadPharmacy().catch(() => null) : null,
  ]);
  const care = cueInputFrom(you, { blood: null, lowMeds: [], kvPharmacy, checkIn: null }, today);

  const meds = you.meds.filter((m) => !m.stoppedOn);
  const prices: StepFacts['prices'] = [];
  for (const m of meds.slice(0, 12)) {
    let rows: { source: unknown; seller: string; kind: string; price_cents: number; quantity_text: string | null; checked_at: unknown }[] = [];
    if (dbAvailable) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { medPrices } = require('@/lib/repo') as typeof import('@/lib/repo');
      rows = (await Promise.all(m.ids.map((id) => medPrices.forMedication(id)))).flat();
    }
    const now = rows.find((r) => r.source === 'person');
    const day = (v: unknown) => (typeof v === 'number' ? new Date(v).toISOString() : String(v ?? '')).slice(0, 10);
    // The same amount, from a place a person can buy it, checked in the last four months.
    const low = rows
      .filter((r) => r !== now && r.price_cents > 0 && r.kind !== 'nadac' && r.kind !== 'insurance' && (!now?.quantity_text || now.quantity_text === r.quantity_text) && Date.now() - Date.parse(day(r.checked_at)) < 120 * 86_400_000)
      .sort((a, b) => a.price_cents - b.price_cents)[0];
    prices.push({ id: m.ids[0], name: m.title, mine: now?.price_cents, low: low ? { seller: low.seller, cents: low.price_cents, on: day(low.checked_at) } : undefined, sensitive: m.values.sensitive === '1' });
  }

  const de = await loadDentalEye(person, you).catch(() => null);
  const dm = await diabetesStepFacts(person, today).catch(() => undefined);
  const bp = readings.filter((r) => r.kind === 'bp' && r.sys).sort((a, b) => b.t - a.t)[0];
  const doctors = care.doctors;
  return {
    today,
    empty: !you.meds.length && !you.conditions.length && !you.labs.length && !you.visits.length && !you.contacts.length && !you.allergies.length && !you.vitals.length && !readings.length && !refills.length,
    doctors,
    hasPharmacy: care.hasPharmacy,
    hasMeds: meds.length > 0,
    noMeds: you.none.includes('meds'),
    hasLabs: care.hasLabs,
    lastVisitOn: care.lastVisitOn,
    followUps: [...orders.map((o) => ({ key: o.key, what: o.what, due: o.due })), ...care.followUps.map((x) => ({ key: x.on, what: x.what, due: x.on, doctor: x.doctor }))],
    labsOut: series
      .filter((s) => s.latest.date && (OUT_FLAG.test((s.latest.flag ?? '').trim()) || isUrgentPoint(s, s.latest)))
      .map((s) => ({ key: s.key, name: s.name || translateOr(`labs.r_${s.key}`, lang, s.key.replace(/^x:/, '').toUpperCase()), date: s.latest.date!, sensitive: s.sensitive, urgent: recentEnough(s.latest.date) && isUrgentPoint(s, s.latest) })),
    labsDue: pickLabs(lf, today, ruleLang).due.map((d) => {
      const test = LAB_TESTS.find((x) => x.id === d.part);
      // Jason Health is the first pick wherever it sells the test.
      const jason = test?.offers.find((o) => o.lab === 'jason');
      return { part: d.part, name: labPartName(d, lang), because: d.because, seller: jason ? LAB_NAMES.jason : d.seller, price: jason?.price ?? d.price, route: test ? `/tools/lab-tests?test=${test.id}` : '/need/labs', overdue: d.overdue, lastDone: d.lastDone };
    }),
    refills: refills.map((r) => ({ id: r.id, medId: r.medicationId, name: r.name, daysLeft: refillDaysLeft(r), filled: String(r.filled) })),
    prices,
    lastBp: bp ? new Date(bp.t).toISOString().slice(0, 10) : null,
    bpCondition: you.conditions.some((c) => !c.unconfirmed && !isSensitiveName(c.title) && /high blood pressure|hypertens|presi[oó]n alta|hipertensi|tansyon wo/i.test(c.title)),
    hasWeight: !!latestWeight(body),
    hasHeight: !!body.heightIn,
    age: lf.person.age,
    dentalEye: de
      ? {
          dentalDue: de.dental.due,
          dentalLast: de.dental.last?.on,
          eyeDue: de.eye.due,
          eyeLast: de.eye.last?.on,
          eyeBecause: de.eye.because[0] ? translate(`teeth.${de.eye.because[0]}` as MessageKey, lang) : '',
          tell: de.tell.map((x) => ({ med: x.med, key: x.key })),
        }
      : undefined,
    diabetes: dm,
    urgentNow: !!bp && Date.now() - bp.t < 7 * 86_400_000 && ((bp.sys ?? 0) >= 180 || (bp.dia ?? 0) >= 120),
  };
}
