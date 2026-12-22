/**
 * Phone checks (audit 2026-12-21 B4): every check the phone runs with its camera, microphone or motion
 * sensor, on one page grouped by what it looks at. The list comes from the skills catalog (kind
 * 'measure', src/lib/skills.ts), so a new measurement shows up here without editing this file; one this
 * map doesn't place goes under "Other". Each row opens the tool's own screen. Nothing is removed: the
 * Tools list shows one "Phone checks" row in place of these rows, and search still finds each one.
 */
import { FEATURES, isBrowsable, type Feature } from '@/lib/features';
import { SKILLS } from '@/lib/skills';

export type CheckGroup = 'heart' | 'breathing' | 'movement' | 'eyes' | 'mind' | 'other';
export const CHECK_GROUPS: CheckGroup[] = ['heart', 'breathing', 'movement', 'eyes', 'mind', 'other'];

/** The feature id of the Phone checks page itself (features.ts). */
export const PHONE_CHECKS_ID = 'phonechecks';

const GROUP_OF: Record<string, CheckGroup> = {
  // Heart
  pulse: 'heart',
  facepulse: 'heart',
  scg: 'heart',
  walktest: 'heart', // 6-minute walk + heart rate recovery
  // Breathing
  lung: 'breathing',
  breathing: 'breathing',
  sleepbreath: 'breathing',
  night: 'breathing', // overnight cough and snore
  // Movement
  steps: 'movement',
  gait: 'movement',
  steady: 'movement',
  sitstand: 'movement',
  tug: 'movement',
  range: 'movement',
  fall: 'movement',
  tapping: 'movement',
  spiral: 'movement',
  outdoors: 'movement',
  // Eyes
  vision: 'eyes',
  colorvision: 'eyes',
  pupil: 'eyes',
  eyecolor: 'eyes',
  // Mind and mood
  thinking: 'mind',
  reaction: 'mind',
  mood: 'mind',
  checkin: 'mind',
  // Other: vitalskit, fast, technique, hearing, voicecheck, swelling, footfeel
};

export const groupOf = (id: string): CheckGroup => GROUP_OF[id] ?? 'other';

/** Ids of every measurement skill (the AI's catalog), in catalog order. */
export const MEASURE_IDS = SKILLS.filter((s) => s.kind === 'measure').map((s) => s.id);

/**
 * The measurement tools a person can open: a feature with a screen, not dev-only, not switched off
 * ('hidden', e.g. photo color estimates when CAMERA_ESTIMATES is off), not merged into another tool.
 */
export function phoneChecks(): Feature[] {
  return MEASURE_IDS.map((id) => FEATURES.find((f) => f.id === id)).filter(
    (f): f is Feature => !!f && isBrowsable(f) && f.tier !== 'hidden' && !f.mergedInto && f.route.startsWith('/tools/'),
  );
}

/** The checks, grouped in page order. Empty groups are left out. */
export function phoneCheckGroups(): { group: CheckGroup; items: Feature[] }[] {
  const all = phoneChecks();
  return CHECK_GROUPS.map((group) => ({ group, items: all.filter((f) => groupOf(f.id) === group) })).filter((g) => g.items.length);
}

/** True for a measurement tool, which the Tools list folds into the one Phone checks row. */
export const isPhoneCheck = (id: string) => MEASURE_IDS.includes(id);
