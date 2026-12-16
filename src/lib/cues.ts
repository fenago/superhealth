import type { MessageKey } from '@/i18n';

/**
 * Cues → recommendations. Each rule looks at the person's record and, when it fits, gives one card
 * with one clear action (owner: "cues so we can make recommendations… to go to telehealth").
 * Pure: no storage, no React. Checked by scripts/care-selftest.ts. Shown on You (cue cards) and fed
 * to Home's For-you. Prices come from care-costs.ts (passed in), never invented here.
 *
 * Rules, most urgent first:
 * With a doctor saved, visit cues open that doctor's page (call, portal, book); a video visit only without one.
 * 1. A follow-up date passed with no visit since → "Your follow-up was due on X: book it or a video visit".
 * 2. A lab result outside the usual range, with no visit since → "Talk to a doctor about your A1c".
 * 3. A medicine running out (refill tracker) and no doctor saved → telehealth refill.
 * 4. No doctor saved → "Book a video visit, about $30–$90".
 * 5. Last visit over 12 months ago → same, as a yearly check-in.
 * 6. No pharmacy set → set one.
 * 7. No lab results at all → ask the doctor's office for past results.
 */
export type CueInput = {
  /** Today, YYYY-MM-DD (local). */
  today: string;
  /** The care team (doctors, clinics; not telehealth services the person only browsed). */
  doctors: { id?: string; name: string; isPrimary: boolean }[];
  hasPharmacy: boolean;
  /** Newest visit date, YYYY-MM-DD. */
  lastVisitOn: string | null;
  followUps: { on: string; what: string; doctor: string }[];
  /** Lab results with a flag (H, L, A…) as printed, or a value outside a known range. */
  labsOut: { test: string; date: string }[];
  hasLabs: boolean;
  /** From the refill tracker. */
  lowMeds: { name: string; daysLeft: number }[];
  /** care-costs.ts tele range. */
  tele: { low: number; high: number };
};

export type CueId = 'followUp' | 'lab' | 'refill' | 'noDoctor' | 'oldVisit' | 'pharmacy' | 'labsAsk';
export type Cue = {
  id: CueId;
  promise: 'doctor' | 'medicine' | 'labs';
  title: MessageKey;
  sub: MessageKey;
  action: MessageKey;
  vars: Record<string, string | number>;
  route: string;
  tint: 'primary' | 'accent' | 'human' | 'danger';
  /** A second, smaller choice on the card, for when the cue is wrong ("I had a visit", "Add my doctor"). */
  alt?: { action: MessageKey; route: string };
};

/** Log a visit that already happened: date, doctor, reason (you/visit.tsx quick mode). */
export const QUICK_VISIT_ROUTE = '/you/visit?quick=1';

const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00`) - Date.parse(`${from}T12:00:00`)) / DAY);
const valid = (d: string | null | undefined): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d));

export const TELEHEALTH_ROUTE = '/need/doctor';

export function buildCues(i: CueInput): Cue[] {
  const out: Cue[] = [];
  const price = { low: i.tele.low, high: i.tele.high };
  const visit = valid(i.lastVisitOn) ? i.lastVisitOn : null;
  const primary = i.doctors.find((d) => d.isPrimary) ?? i.doctors[0];
  // Their own doctor first (owner: once they pick a doctor, never keep pushing generic telehealth). The doctor's
  // page has call, portal and book; a video visit is the fallback only when no doctor is saved.
  const own = primary?.id ? `/you/doctor/${primary.id}` : null;
  const visitRoute = own ?? TELEHEALTH_ROUTE;

  // 1. A follow-up that passed with no visit since.
  const due = i.followUps
    .filter((f) => valid(f.on) && f.on < i.today && (!visit || visit < f.on))
    .sort((a, b) => b.on.localeCompare(a.on))[0];
  if (due)
    out.push({
      id: 'followUp',
      promise: 'doctor',
      title: 'care.cue_followUp_t',
      sub: due.doctor || primary ? 'care.cue_followUp_s' : 'care.cue_followUp_s2',
      action: 'care.cue_followUp_a',
      vars: { date: due.on, what: due.what, doctor: due.doctor || primary?.name || '', ...price },
      route: visitRoute,
      tint: 'danger',
    });

  // 2. A result outside the usual range, newer than the last visit (within the last year).
  const lab = i.labsOut
    .filter((l) => valid(l.date) && days(l.date, i.today) <= 365 && (!visit || visit < l.date))
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (lab)
    out.push({
      id: 'lab',
      promise: 'labs',
      title: 'care.cue_lab_t',
      sub: 'care.cue_lab_s',
      action: own ? 'care.cue_lab_a2' : 'care.cue_lab_a',
      vars: { test: lab.test, date: lab.date, doctor: primary?.name ?? '', ...price },
      route: own ?? `${TELEHEALTH_ROUTE}?q=${encodeURIComponent(lab.test)}`,
      tint: 'danger',
    });

  // 3. A medicine running out and nobody to renew it.
  const low = [...i.lowMeds].filter((m) => m.daysLeft <= 7).sort((a, b) => a.daysLeft - b.daysLeft)[0];
  if (low && !i.doctors.length)
    out.push({
      id: 'refill',
      promise: 'medicine',
      title: 'care.cue_refill_t',
      sub: 'care.cue_refill_s',
      action: 'care.cue_refill_a',
      vars: { med: low.name, ...price },
      route: TELEHEALTH_ROUTE,
      tint: 'accent',
    });

  // 4. No doctor at all. 5. No visit in 12+ months.
  if (!i.doctors.length)
    out.push({
      id: 'noDoctor',
      promise: 'doctor',
      title: 'care.cue_noDoctor_t',
      sub: 'care.cue_noDoctor_s',
      action: 'care.cue_noDoctor_a',
      vars: price,
      route: TELEHEALTH_ROUTE,
      tint: 'primary',
      alt: { action: 'care.cue_addDoctor_a', route: '/you/doctor-add' },
    });
  else if (!due && (!visit || days(visit, i.today) > 365))
    out.push({
      id: 'oldVisit',
      promise: 'doctor',
      title: visit ? 'care.cue_oldVisit_t' : 'care.cue_noVisit_t',
      sub: own ? 'care.cue_oldVisit_s2' : 'care.cue_oldVisit_s',
      action: 'care.cue_oldVisit_a',
      vars: { ...price, doctor: primary?.name ?? '' },
      route: visitRoute,
      tint: 'primary',
      alt: { action: 'care.cue_hadVisit_a', route: QUICK_VISIT_ROUTE },
    });

  // 6. No pharmacy. 7. No labs.
  if (!i.hasPharmacy)
    out.push({ id: 'pharmacy', promise: 'medicine', title: 'care.cue_pharmacy_t', sub: 'care.cue_pharmacy_s', action: 'care.cue_pharmacy_a', vars: {}, route: '/you/doctor-add?kind=pharmacy', tint: 'accent' });
  if (!i.hasLabs)
    out.push({ id: 'labsAsk', promise: 'labs', title: 'care.cue_labsAsk_t', sub: 'care.cue_labsAsk_s', action: 'care.cue_labsAsk_a', vars: {}, route: '/you/request-labs', tint: 'human' });
  return out;
}

/** Flags that mean "outside the usual range" as labs print them. */
export const OUT_FLAG = /^(h|l|hh|ll|a|aa|high|low|abnormal|\*|>|<)$/i;
