import type { MessageKey } from '@/i18n';
import type { HomePick } from '@/lib/home-picks';

/**
 * "Your next step" (docs/architecture/next-steps-engine.md, first version): one ranked list of things worth doing,
 * built from what is already on the phone. build.ts turns facts into steps, rank.ts orders them by how much they help
 * and by what this person has acted on before, log.ts remembers that (step_log). No React Native here.
 */
export type StepPromise = 'doctor' | 'medicine' | 'labs';
/** Where a step comes from. Also its "type": opening or finishing one raises the others like it. */
export type StepSource = 'urgent' | 'care' | 'result' | 'refill' | 'price' | 'rule' | 'number' | 'start' | 'risk' | 'link';

export type NextStep = {
  /** Stable: `${source}:${key}`, made of row ids and test keys, never a name. */
  id: string;
  promise: StepPromise;
  source: StepSource;
  title: MessageKey;
  why: MessageKey;
  action: MessageKey;
  /** `date` is an ISO day: the card writes it out in the person's language. */
  vars: Record<string, string | number>;
  route: string;
  /** 1 (nice to have) to 5 (matters now). */
  impact: number;
  /** 1 (a minute) to 3 (a visit). */
  effort: 1 | 2 | 3;
  overdueDays?: number;
  dollarsPerYear?: number;
  /** "Not now" hides it this long; "Done" twice as long. */
  cooldownDays: number;
  /** The facts behind it. "Not for me" hides it until these change. */
  sig: string;
  /** Sends them to a doctor: at most one of these in the top three. */
  visit?: boolean;
  /** An urgent result: alone, first, and it can't be put away. */
  urgent?: boolean;
  /** A suggestion from the on-phone model (home-picks.ts): its own answer is kept too. */
  pick?: HomePick;
};

export type StepEventName = 'shown' | 'opened' | 'done' | 'auto_done' | 'dismissed' | 'not_for_me';
export const STEP_EVENTS: readonly StepEventName[] = ['shown', 'opened', 'done', 'auto_done', 'dismissed', 'not_for_me'];
/** 'row': a quiet link on one medicine, result or reading (links.ts). */
export type Surface = 'home' | 'row' | StepPromise;
/** The step's numbers when the event was saved (step_log.features), for the person's own reweighting (rank.ts). */
export type StepFeatures = { impact?: number; effort?: number; dollarsPerYear?: number; overdueDays?: number };
export type LogEntry = { id: string; stepId: string; promise: string; source: string; event: StepEventName; surface: string; sig: string; at: number; features?: StepFeatures | null };

export type StepFacts = {
  /** Today on this phone, YYYY-MM-DD. */
  today: string;
  /** Nothing saved yet. */
  empty: boolean;
  /** Their own doctors and clinics; never a video-visit service. */
  doctors: { id?: string; name: string; isPrimary: boolean }[];
  hasPharmacy: boolean;
  hasMeds: boolean;
  /** They said they take no medicines. */
  noMeds: boolean;
  hasLabs: boolean;
  lastVisitOn: string | null;
  followUps: { key: string; what: string; due: string; doctor?: string }[];
  /** The newest result of each test, when it is outside the usual range. */
  labsOut: { key: string; name: string; date: string; sensitive?: boolean; urgent?: boolean }[];
  /** lab-picks.ts: due by the care rules, with the price and the reason already in their language. */
  labsDue: { part: string; name: string; because: string; seller: string; price: number; route: string; overdue: boolean; lastDone?: string }[];
  refills: { id: string; medId?: string | null; name: string; daysLeft: number; filled: string; sensitive?: boolean }[];
  /** One row per medicine they take. `mine` is what they pay now; `low` the lowest saved price elsewhere. */
  prices: { id: string; name: string; mine?: number; low?: { seller: string; cents: number; on: string }; sensitive?: boolean }[];
  /** Newest blood pressure day. */
  lastBp: string | null;
  bpCondition: boolean;
  hasWeight: boolean;
  hasHeight?: boolean;
  age?: number;
  /** Teeth and eyes (dental-eye.ts): due or not, the last visit day, and the reason for a shorter time, in their language. */
  /** The Diabetes page (diabetes.ts): diabetes or prediabetes in the record, a plan saved, diabetes medicines with no reminder. */
  diabetes?: { has: boolean; planSaved: boolean; medsNoReminder: number };
  dentalEye?: { dentalDue: boolean; dentalLast?: string; eyeDue: boolean; eyeLast?: string; eyeBecause: string; tell: { med: string; key: string }[] };
};
