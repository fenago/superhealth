/**
 * Typed wrapper around the artifact's list-building logic (src/data/engine.js, generated).
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const E = require('@/data/engine.js');

/** A row of the full list: [category, item, use, rating, note, rx, howToGet] */
export type Row = [string, string, string, string, string, string, string];
export type PlanItem = { r: Row; why: string };
export type LabResult = { name: string; val: string; st: 'ok' | 'watch' | 'high'; label: string; mean: string };
export type Plan = {
  labs: LabResult[];
  tests: PlanItem[];
  start: PlanItem[];
  rx: PlanItem[];
  extra: PlanItem[];
  careful: PlanItem[];
  pay: PlanItem[];
  needAge: boolean;
  hardWarn: boolean;
  minor: boolean;
};
export type MedMatch = { found: { typed: string; k: string }[]; unknown: string[] };
export type Med = {
  label: string;
  flag?: string;
  does: string;
  alts: [string, string][];
  bottom?: string;
  cash?: string;
};
/** [name, what it checks, importance code, why it matters] */
export type SysItem = [string, string, string, string];
export type BodySystem = { id: string; name: string; what: string; blood: SysItem[]; scans: SysItem[]; care?: SysItem[] };

const Engine = E as {
  D: Row[];
  MEDS: Record<string, Med>;
  LAB_IDS: string[];
  IDS: string[];
  SYS: BodySystem[];
  IMP: Record<string, [string, string]>;
  BY: Record<string, Row>;
  matchMeds: (text: string) => MedMatch;
  plan: (p: any) => Plan;
  top5: (o: Plan, p: any) => PlanItem[];
  tierText: (title: string, items: PlanItem[], careful?: boolean) => string;
  medsText: (mm: MedMatch) => string;
  labsText: (R: LabResult[]) => string;
};
export default Engine;

export const RATINGS = ['Strong', 'Good', 'Modest', 'Weak', 'Skip', 'Tip'] as const;
export const CATEGORIES: string[] = Engine.D.reduce<string[]>((a, r) => (a.includes(r[0]) ? a : [...a, r[0]]), []);
