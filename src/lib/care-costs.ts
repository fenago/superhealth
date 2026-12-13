import type { MessageKey, TFn } from '@/i18n';

/**
 * Typical US self-pay prices for each place to get care, in one table so triage, Home and any
 * cost chart agree (clinical.md: "Keep one shared price table with a checked date").
 * These are rough ranges, not quotes. Someone accountable should re-check them each year.
 */
export type CareId = 'pharm' | 'chc' | 'tele' | 'retail' | 'urgent' | 'er';

export type CareCost = {
  id: CareId;
  /** Lowest and highest typical self-pay price in US dollars. ER has no real ceiling. */
  low: number;
  high: number;
  /** Usually open at night (8 p.m. to 8 a.m.)? Video visits and the ER are; most clinics aren't. */
  night: boolean;
};

export const PRICES_CHECKED = 'Dec 2026';

export const CARE_COSTS: Record<CareId, CareCost> = {
  pharm: { id: 'pharm', low: 0, high: 0, night: false },
  chc: { id: 'chc', low: 20, high: 50, night: false },
  tele: { id: 'tele', low: 30, high: 90, night: true },
  retail: { id: 'retail', low: 80, high: 150, night: false },
  urgent: { id: 'urgent', low: 100, high: 250, night: false },
  er: { id: 'er', low: 1000, high: 3000, night: true },
};

/** Middle of urgent care's range: what a cheaper visit is compared with when we count savings. */
export const URGENT_MID = (CARE_COSTS.urgent.low + CARE_COSTS.urgent.high) / 2;

/** Night is 8 p.m. to 8 a.m. on the phone's clock, when most clinics and drugstore clinics are closed. */
export const isNight = (d = new Date()) => d.getHours() >= 20 || d.getHours() < 8;

/** Is this kind of place usually open right now? */
export const openNow = (id: CareId, d = new Date()) => !isNight(d) || CARE_COSTS[id].night;

const money = (n: number) => '$' + n.toLocaleString('en-US');

/** Each problem and the places that fit it, best first. CLINICAL REVIEW: the mapping is unchanged from before. */
export const PROBLEMS: { id: string; label: MessageKey; places: CareId[] }[] = [
  { id: 'cold', label: 'doctor.pCold', places: ['tele', 'retail', 'pharm'] },
  { id: 'fever', label: 'doctor.pFever', places: ['tele', 'urgent', 'chc'] },
  { id: 'cut', label: 'doctor.pCut', places: ['urgent'] },
  { id: 'sprain', label: 'doctor.pSprain', places: ['urgent'] },
  { id: 'pee', label: 'doctor.pPee', places: ['tele', 'retail'] },
  { id: 'rash', label: 'doctor.pRash', places: ['tele', 'chc'] },
  { id: 'eareye', label: 'doctor.pEarEye', places: ['retail', 'urgent', 'tele'] },
  { id: 'stomach', label: 'doctor.pStomach', places: ['tele', 'urgent'] },
  { id: 'back', label: 'doctor.pBack', places: ['tele', 'chc'] },
  { id: 'refill', label: 'doctor.pRefill', places: ['tele', 'chc', 'pharm'] },
  { id: 'mood', label: 'doctor.pMood', places: ['tele', 'chc'] },
  { id: 'checkup', label: 'doctor.pCheckup', places: ['chc'] },
  { id: 'tooth', label: 'doctor.pTooth', places: ['chc'] },
];

export const PLACE_NAME: Record<CareId, MessageKey> = {
  pharm: 'doctor.placePharm',
  chc: 'doctor.placeChc',
  tele: 'doctor.placeTele',
  retail: 'doctor.placeRetail',
  urgent: 'doctor.placeUrgent',
  er: 'doctor.placeEr',
};

/** "About $30–$90", "Free", "$1,000 or more". */
export function costText(id: CareId, t: TFn) {
  const { low, high } = CARE_COSTS[id];
  const v = { low: money(low), high: money(high) };
  if (id === 'pharm') return t('doctor.costFree');
  if (id === 'er') return t('doctor.costEr', v);
  return t(id === 'chc' ? 'doctor.costChc' : 'doctor.costRange', v);
}
