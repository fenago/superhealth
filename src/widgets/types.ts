/** Data the home screen, Lock Screen and Live Activity widgets show. Plain values only: widgets run outside the app. */
export type TodayProps = {
  steps: number; // -1 when unknown
  goal: number;
  streak: number;
  refill: string; // e.g. "Metformin: 4 days left", or ''
  reminder: string; // e.g. "8:00 PM · Lisinopril", or ''
  medsTotal: number;
  medsTaken: number;
  day: string; // YYYY-MM-DD the counts belong to
};

export type EmergencyProps = {
  name: string;
  contact: string; // "Maria (daughter) 305-555-0100"
  allergies: string;
  meds: string;
  conditions: string;
};

export type WalkProps = { endsAt: number; steps: number; meters: number; label: string };

export const EMPTY_TODAY: TodayProps = { steps: -1, goal: 6000, streak: 0, refill: '', reminder: '', medsTotal: 0, medsTaken: 0, day: '' };
export const EMPTY_EMERGENCY: EmergencyProps = { name: '', contact: '', allergies: '', meds: '', conditions: '' };
