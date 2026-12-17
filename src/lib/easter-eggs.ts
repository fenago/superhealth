/**
 * Hidden surprises ("Easter eggs"). Pure: no React Native, so scripts/easter-eggs-selftest.ts checks it with bun.
 * The screens and the chat use these; the words live in src/i18n/eggs.ts. Nothing here leaves the phone, nothing
 * here ever diagnoses, and none of it looks at private results (HIV, STI, genetic, pregnancy).
 *
 *  1. Shake the phone on Home → the health map in 3D (components/easter-eggs.tsx, isShake below).
 *  2. Chat "Who made you?" → the family who made the app (isWhoMadeYou, FOUNDERS).
 *  3. Hold the Home greeting for 5 seconds → one minute of calm breathing (CALM, breathPhase).
 *  4. The 100th thing in a person's health graph → one celebration (GRAPH_GOAL).
 *  5. Open the app between 2:00 and 4:59 a.m. → a gentle "Can't sleep?" card with 4-7-8 breathing (inNightWindow).
 *  6. After a pulse check → "Your heart has beaten about N times since you were born" (heartbeats).
 *  7. "konami" or "up up down down" in search → retro look for the rest of the day (isKonami).
 *  8. Ten pulse checks → the "Steady Heart" win (PULSE_GOAL).
 *  9. $100 saved → a win with the savings in tanks of gas (gasTanks).
 * 10. Chat "Are you a doctor?" → "No, but I can get you to one in minutes" (isAreYouDoctor).
 */

/**
 * The founders, exactly as the About us page lists them. Mirrors the "about" section of src/data/content.json
 * (its "Founders:" line); scripts/easter-eggs-selftest.ts fails if a name here isn't on that page.
 */
export const FOUNDERS = ['Dr. Ernesto Lee', 'Kimberly Lee', 'Candace Lyons', 'Khalil Lyons', 'Shayla Webb'] as const;

/** "A, B, C and D" in English, Spanish ("y") or Haitian Creole ("ak"). */
export function joinNames(names: readonly string[], lang: string): string {
  const and = lang === 'es' ? 'y' : lang === 'ht' ? 'ak' : 'and';
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} ${and} ${names[names.length - 1]}`;
}

/** Lower case, no accents, no punctuation, single spaces: "¿Quién te hizo?" → "quien te hizo". */
export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A few words people put in front ("hey", "so", "ok"): skipped before matching. */
const LEAD = /^(?:(?:hey|hi|hello|so|ok|okay|and|but|um|oye|hola|y|pero|bon|alo|eh|epi|super health)\s+)*/;
const lead = (s: string) => s.replace(LEAD, '');
const words = (s: string) => (s ? s.split(' ').length : 0);

const WHO_MADE: RegExp[] = [
  // English
  /^(?:who|whom)\s+(?:made|built|created|designed|developed|programmed|coded|wrote|invented|started|founded|makes|builds)\s+(?:you|u|this|this app|the app|super health|superhealth|this thing)(?:\s+app)?$/,
  /^who\s+(?:is|are|s)\s+(?:behind|your (?:makers?|creators?|founders?|developers?|team))(?:\s+(?:you|this app|this|super health|the app))?$/,
  /^who\s+(?:are|were)\s+the\s+(?:makers?|creators?|founders?|developers?)(?:\s+of\s+(?:you|this app|this|super health|the app))?$/,
  /^(?:who s|whos)\s+(?:behind (?:you|this app|this|super health)|your (?:maker|creator|founder))$/,
  /^who\s+(?:made|built|created)\s+(?:you|this app|super health)\s+(?:and why|anyway)$/,
  // Spanish
  /^quien(?:es)?\s+(?:te\s+)?(?:hizo|hicieron|creo|crearon|construyo|construyeron|desarrollo|desarrollaron|programo|fundo|fundaron)(?:\s+(?:esta app|esta aplicacion|la app|la aplicacion|super health|esto))?$/,
  /^quienes\s+son\s+(?:tus|los)\s+(?:creadores|fundadores|desarrolladores)(?:\s+de\s+(?:esta app|esta aplicacion|super health))?$/,
  /^quien\s+esta\s+detras\s+de\s+(?:ti|esta app|esta aplicacion|super health)$/,
  // Haitian Creole
  /^(?:ki moun|kiyes|kiles|kimoun)\s+(?:ki\s+)?(?:fe|fet|kreye|bati|fonde|devlope|pwograme)\s+(?:ou|w|li|app sa a|app sa|aplikasyon sa a|aplikasyon sa|super health)$/,
  /^(?:ki moun|kiyes|kimoun)\s+ki\s+deye\s+(?:ou|app sa a|aplikasyon sa a|super health)$/,
];

/** "Who made you?", "who built this app", "¿Quién te creó?", "Kiyès ki fè ou?". Short whole questions only. */
export function isWhoMadeYou(text: string): boolean {
  const s = lead(fold(text));
  if (!s || words(s) > 10) return false;
  return WHO_MADE.some((r) => r.test(s));
}

const ARE_YOU_DOCTOR: RegExp[] = [
  // English: "are you a doctor", "r u a real doctor", "you a doctor", "are you an actual doctor or a bot"
  /^(?:are|r)?\s*(?:you|u)\s+(?:a|an|my|the)?\s*(?:real|actual|licensed|human|medical)?\s*(?:doctor|doc|physician|md|nurse)(?:\s+or\s+(?:a\s+)?(?:bot|robot|ai|computer|machine))?$/,
  /^(?:is this|am i talking to|am i chatting with|is this app)\s+(?:a|an)\s+(?:real\s+)?(?:doctor|physician)$/,
  // Spanish
  /^(?:eres|es usted|usted es|tu eres|eres tu|sos)\s+(?:un|una)?\s*(?:doctor|doctora|medico|medica)(?:\s+(?:de verdad|real|de veras))?$/,
  /^(?:estoy hablando con)\s+(?:un|una)\s+(?:doctor|doctora|medico|medica)$/,
  // Haitian Creole
  /^(?:eske|es)?\s*(?:ou|w)\s+(?:se\s+)?(?:yon\s+)?(?:dokte|doktè|medsen)(?:\s+(?:tout bon|vre))?$/,
];

/** "Are you a doctor?" (not "do I need a doctor", not "find a doctor"), in English, Spanish or Haitian Creole. */
export function isAreYouDoctor(text: string): boolean {
  const s = lead(fold(text));
  if (!s || words(s) > 10) return false;
  return ARE_YOU_DOCTOR.some((r) => r.test(s));
}

/** "konami", "up up down down" (the famous game code), or the arrows themselves. */
export function isKonami(text: string): boolean {
  const raw = text.replace(/\s+/g, '');
  if (/^↑↑↓↓/.test(raw)) return true;
  const s = fold(text);
  return /\bkonami\b/.test(s) || /^up up down down\b/.test(s) || /^arriba arriba abajo abajo\b/.test(s) || /^anle anle anba anba\b/.test(s);
}

/* ------------------------------------------------------------------ shake ------------------------------------------------------------------ */

export type Accel = { x: number; y: number; z: number; t: number };
export type ShakeState = { peaks: number[]; last: number };
export const SHAKE_START: ShakeState = { peaks: [], last: -Infinity };
/** A jolt: the pull on the phone (in g, 1 = still) above this. */
export const SHAKE_G = 1.9;
/** Peaks in this many ms make a shake. */
export const SHAKE_WINDOW = 1200;
export const SHAKE_PEAKS = 3;
/** Peaks closer than this are one jolt. */
const SHAKE_GAP = 120;
/** After a shake, wait this long before another counts. */
export const SHAKE_REST = 4000;

/** One accelerometer reading in; the new state, and whether this reading completed a shake. */
export function isShake(st: ShakeState, a: Accel): { st: ShakeState; shake: boolean } {
  const g = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
  if (a.t - st.last < SHAKE_REST) return { st, shake: false };
  let peaks = st.peaks.filter((p) => a.t - p <= SHAKE_WINDOW);
  if (g >= SHAKE_G && (!peaks.length || a.t - peaks[peaks.length - 1] >= SHAKE_GAP)) peaks = [...peaks, a.t];
  if (peaks.length >= SHAKE_PEAKS) return { st: { peaks: [], last: a.t }, shake: true };
  return { st: { peaks, last: st.last }, shake: false };
}

/* ------------------------------------------------------------------ breathing ------------------------------------------------------------------ */

export type BreathStep = 'in' | 'hold' | 'out';
export type BreathPattern = { steps: { step: BreathStep; s: number }[]; rounds: number };
/** Egg 3: in for 4, out for 6, six times: one minute. */
export const CALM: BreathPattern = { steps: [{ step: 'in', s: 4 }, { step: 'out', s: 6 }], rounds: 6 };
/** Egg 5: the 4-7-8 breath (in 4, hold 7, out 8), four times, about a minute and a quarter. */
export const FOUR_7_8: BreathPattern = { steps: [{ step: 'in', s: 4 }, { step: 'hold', s: 7 }, { step: 'out', s: 8 }], rounds: 4 };

export const breathTotal = (p: BreathPattern) => p.rounds * p.steps.reduce((a, x) => a + x.s, 0);

/** Where the breath is after `sec` seconds: the step, its length, seconds left in it, the round; done at the end. */
export function breathPhase(p: BreathPattern, sec: number): { done: true } | { done: false; step: BreathStep; len: number; left: number; round: number; index: number } {
  const per = p.steps.reduce((a, x) => a + x.s, 0);
  if (sec < 0) sec = 0;
  if (sec >= per * p.rounds) return { done: true };
  const round = Math.floor(sec / per);
  let at = sec - round * per;
  for (let i = 0; i < p.steps.length; i++) {
    const x = p.steps[i];
    if (at < x.s) return { done: false, step: x.step, len: x.s, left: Math.ceil(x.s - at), round: round + 1, index: round * p.steps.length + i };
    at -= x.s;
  }
  return { done: true };
}

/* ------------------------------------------------------------------ night ------------------------------------------------------------------ */

/** 2:00 to 4:59 in the morning, phone time. */
export const inNightWindow = (d: Date) => d.getHours() >= 2 && d.getHours() < 5;
/** The phone's own day, "2026-12-17": one night card per night, one retro day. */
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/* ------------------------------------------------------------------ heartbeats ------------------------------------------------------------------ */

/** Minutes in an average year (365.25 days). */
export const MINUTES_A_YEAR = 525_960;
/** A typical resting heart rate, when the person has no checks saved. */
export const USUAL_BPM = 70;

/** Their average saved heart rate (believable numbers only), or 70. */
export function averageBpm(values: readonly number[]): number {
  const ok = values.filter((v) => Number.isFinite(v) && v >= 30 && v <= 220);
  if (!ok.length) return USUAL_BPM;
  return ok.reduce((a, v) => a + v, 0) / ok.length;
}

/**
 * About how many times their heart has beaten: age from birth year × average beats a minute × minutes a year.
 * Null without a believable birth year. Only an estimate, and it says "about".
 */
export function heartbeats(birthYear: number | null | undefined, bpm: number, now: Date): number | null {
  if (!birthYear || !Number.isFinite(birthYear)) return null;
  const age = now.getFullYear() - birthYear;
  if (age < 1 || age > 120) return null;
  return Math.round(age * MINUTES_A_YEAR * bpm);
}

/** A big number said simply: 2_650_000_000 → { n: 2.7, unit: 'billion' }; 400_000_000 → { n: 400, unit: 'million' }. */
export function roundBig(n: number): { n: number; unit: 'billion' | 'million' } {
  if (n >= 1e9) return { n: Math.round(n / 1e8) / 10, unit: 'billion' };
  return { n: Math.max(1, Math.round(n / 1e6)), unit: 'million' };
}

/* ------------------------------------------------------------------ milestones ------------------------------------------------------------------ */

/** Egg 4: things in the health graph. Seen first well past it (the egg shipped later): no "just hit 100". */
export const GRAPH_GOAL = 100;
export const GRAPH_LATE = 130;
/** Egg 8: pulse checks made in the app. */
export const PULSE_GOAL = 10;
/** Egg 9: dollars saved. */
export const SAVED_GOAL = 100;
/** A fixed, labeled estimate for one tank of gas, in dollars. */
export const TANK_DOLLARS = 50;

/** Should the "just hit 100" moment show now? Under the goal: not yet. Far past it the first time: no (it's old news). */
export const graphMilestone = (count: number): 'wait' | 'celebrate' | 'skip' => (count < GRAPH_GOAL ? 'wait' : count < GRAPH_LATE ? 'celebrate' : 'skip');

/** About how many tanks of gas the savings buy, at least 1. */
export const gasTanks = (dollars: number) => Math.max(1, Math.round(dollars / TANK_DOLLARS));

/** Once-only flags (kept in kv: settings, not health data). Per person where it says so. */
export const EGG_FLAG = {
  graph100: (person: string) => `graph100:${person}`,
  steadyHeart: (person: string) => `steadyHeart:${person}`,
  saved100: 'saved100',
  heartbeats: (person: string) => `beats:${person}`,
  shakeFound: 'shakeFound',
} as const;

/** The pulse checks made in the app (not a watch's readings), which count toward Steady Heart. */
export const PULSE_CHECKS = new Set(['camera', 'face_camera', 'chest_motion']);
