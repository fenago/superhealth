/**
 * What a reading means: which plain words it gets (i18n/numbers.ts), the usual adult range where a trusted source gives
 * one, and the person's own usual from their earlier readings. Pure (scripts/number-meaning-selftest.ts). Education only:
 * the screens say in / above / below the usual range, never a disease. NEEDS CLINICIAN SIGN-OFF.
 *
 * Readings with no accepted normal (phone scores, voice, drawing) say so plainly and compare with the person's own.
 */
import { chairStandNorm } from '@/lib/motion-checks-math';
import { median, mad } from '@/lib/pocket-graph/learn/baseline';
import { vitalNumbers } from '@/lib/vital-numbers';

export type Who = { age?: number | null; sex?: string | null };
export type Norm = {
  lo?: number;
  hi?: number;
  /** `under`: below hi is usual (hi itself is not). `atLeast`: lo or more is usual. */
  kind: 'within' | 'atLeast' | 'under';
  source: string;
  /** The range was picked for this person's age and sex. */
  personal?: boolean;
  /** Second number (blood pressure). */
  lo2?: number;
  hi2?: number;
  /** Counts only at rest. */
  rest?: boolean;
};

const KEYS: [RegExp, string][] = [
  [/^(resting )?heart rate$/i, 'heart'],
  [/^heart rate variability$/i, 'hrv'],
  [/^heart rate recovery$/i, 'hrr'],
  [/^breathing rate$/i, 'breath'],
  [/^sleep breathing rate$/i, 'sleepbreath'],
  [/^breathing pauses per hour/i, 'pauses'],
  [/^coughs overnight$/i, 'coughs'],
  [/^snoring overnight$/i, 'snore'],
  [/^possible breathing pauses/i, 'npause'],
  [/^peak flow/i, 'pef'],
  [/^fev1/i, 'fev1'],
  [/^fvc/i, 'fvc'],
  [/^(outdoor )?walking speed$/i, 'speed'],
  [/^cadence$/i, 'cadence'],
  [/^step regularity$/i, 'regular'],
  [/^chair stands in 30 s$/i, 'chair'],
  [/^timed up and go$/i, 'tug'],
  [/^6-minute walk distance$/i, 'walk6'],
  [/^hand shake/i, 'shake'],
  [/^balance sway$/i, 'sway'],
  [/^steps$/i, 'steps'],
  [/^life-space level$/i, 'life'],
  [/^hearing check/i, 'hearing'],
  [/^vision grid marks/i, 'grid'],
  [/^smallest print read$/i, 'print'],
  [/^color vision$/i, 'color'],
  [/^contrast sensitivity$/i, 'contrast'],
  [/^pupil response$/i, 'pupil'],
  [/^foot vibration feel/i, 'footfeel'],
  [/^voice: longest aah$/i, 'aah'],
  [/^voice: pitch steadiness/i, 'jitter'],
  [/^voice: loudness steadiness/i, 'shimmer'],
  [/^voice: pitch$/i, 'pitch'],
  [/^voice: speaking rate$/i, 'talk'],
  [/^reaction time$/i, 'reaction'],
  [/^finger taps in 10 s/i, 'taps'],
  [/^tapping rhythm variation$/i, 'rhythm'],
  [/^spiral tremor score$/i, 'spiral'],
  [/^trail test a$/i, 'trailA'],
  [/^trail test b$/i, 'trailB'],
  [/^word recall$/i, 'words'],
  [/^wound size$/i, 'wound'],
  [/^ankle circumference$/i, 'ankle'],
  [/^leg volume$/i, 'leg'],
  [/^range: .*shoulder$/i, 'shoulder'],
  [/^range: .*elbow$/i, 'elbow'],
  [/^range: .*knee$/i, 'knee'],
  [/^posture: forward head$/i, 'posture'],
  [/^eye yellowness/i, 'yellow'],
  [/^pallor/i, 'pale'],
  [/^face symmetry$/i, 'face'],
  [/^blood oxygen \(camera estimate\)$/i, 'spo2est'],
  [/^blood pressure \(camera estimate\)$/i, 'bpest'],
  [/^blood pressure$/i, 'bp'],
  [/^blood sugar$/i, 'sugar'],
  [/^oxygen level$/i, 'oxygen'],
  [/^temperature$/i, 'temp'],
];

/** The words key for a reading's name ("Heart rate" → "heart"), or null when the app has no words for it. */
export const meaningKey = (name: string): string | null => KEYS.find(([re]) => re.test(name.trim()))?.[1] ?? null;
export const ALL_MEANING_KEYS = KEYS.map(([, k]) => k);
/** "Hearing check (right ear)", "Range: left knee" → which side, so the title can say it. */
export const sideOf = (name: string): 'sideR' | 'sideL' | null => (/\bright\b/i.test(name) ? 'sideR' : /\bleft\b/i.test(name) ? 'sideL' : null);

/** The usual adult range, only where a named source gives one. Null: no set normal, or the person is a child. */
export function normFor(key: string, who: Who = {}, context?: string | null): Norm | null {
  if (who.age != null && who.age < 18) return null;
  switch (key) {
    case 'heart':
      return { kind: 'within', lo: 60, hi: 100, rest: true, source: 'MedlinePlus (NIH)' };
    case 'breath':
      return { kind: 'within', lo: 12, hi: 20, rest: true, source: 'American Lung Association' };
    case 'hrr':
      return { kind: 'atLeast', lo: 13, source: 'Cole, New England Journal of Medicine 1999' };
    case 'pauses':
      return { kind: 'under', hi: 5, source: 'Cleveland Clinic' };
    case 'speed':
      return { kind: 'atLeast', lo: 1, source: 'Studenski, JAMA 2011' };
    case 'tug':
      return { kind: 'under', hi: 12, source: 'CDC STEADI' };
    case 'chair': {
      const n = chairStandNorm(who.age, who.sex as 'M' | 'F');
      return n == null ? null : { kind: 'atLeast', lo: n, source: 'CDC STEADI', personal: true };
    }
    case 'spo2est':
    case 'oxygen':
      return { kind: 'within', lo: 95, hi: 100, source: 'MedlinePlus (NIH)' };
    case 'bp':
    case 'bpest':
      return { kind: 'within', lo: 90, hi: 119, lo2: 60, hi2: 79, rest: true, source: 'American Heart Association' };
    case 'sugar':
      return /fasting/i.test(context ?? '') ? { kind: 'within', lo: 70, hi: 99, source: 'American Diabetes Association' } : { kind: 'within', lo: 70, hi: 139, source: 'American Diabetes Association' };
    case 'temp':
      return { kind: 'within', lo: 97, hi: 100.3, source: 'CDC' };
    default:
      return null;
  }
}

export type Place = 'inRange' | 'above' | 'below';
export function placeOf(value: number, value2: number | null, n: Norm): Place {
  if (n.kind === 'under') return value < n.hi! ? 'inRange' : 'above';
  if (n.kind === 'atLeast') return value >= n.lo! ? 'inRange' : 'below';
  // Either blood pressure number over the line counts as above; high wins over low.
  if (value > n.hi! || (value2 != null && n.hi2 != null && value2 > n.hi2)) return 'above';
  if (value < n.lo! || (value2 != null && n.lo2 != null && value2 < n.lo2)) return 'below';
  return 'inRange';
}

/** Numbers that need care now or today: the words key to show instead of "check again another day". Real readings only. */
export function urgentFor(key: string, v: number, v2: number | null): 'u_sugarLow' | 'u_sugarHigh' | 'u_bp' | 'u_oxygen' | 'u_temp' | 'u_heart' | null {
  if (key === 'sugar') return v < 70 ? 'u_sugarLow' : v >= 300 ? 'u_sugarHigh' : null;
  if (key === 'bp') return v >= 180 || (v2 ?? 0) >= 120 ? 'u_bp' : null;
  if (key === 'oxygen') return v < 92 ? 'u_oxygen' : null;
  if (key === 'temp') return v >= 103 ? 'u_temp' : null;
  if (key === 'heart') return v < 40 || v >= 140 ? 'u_heart' : null;
  return null;
}

export type ReadingRow = {
  id?: string;
  name: string;
  value_text: string;
  unit?: string | null;
  context?: string | null;
  source_detail?: string | null;
  measured_at?: number | null;
  measured_on?: string | null;
  created_at?: number | null;
};
export const timeOf = (r: ReadingRow) => Number(r.measured_at ?? (r.measured_on ? Date.parse(`${r.measured_on.slice(0, 10)}T12:00:00`) : r.created_at ?? 0));

/** Written into each pulse check's context since the strict rhythm rule: older camera checks could be made up by movement. */
export const STEADY_NOTE = 'steady rhythm';
const CAMERA_PULSE = /camera check/i;
/** Readings that shouldn't set someone's usual: camera pulse checks from before the strict rule. */
export const trusted = (r: ReadingRow) => !(CAMERA_PULSE.test(r.context ?? '') && /^heart rate( variability)?$/i.test(r.name) && !(r.context ?? '').includes(STEADY_NOTE));

export const USUAL_MIN = 3;
const USUAL_DAYS = 180;
export type Usual = { n: number; mid: number; lo: number; hi: number; change: 'same' | 'higher' | 'lower' } | { n: number; need: number };

/** The person's own usual: the middle of earlier readings of the same kind (last 6 months), and where this one sits. */
export function usualFor(current: ReadingRow, rows: ReadingRow[]): Usual {
  const at = timeOf(current);
  const dp = (/\.(\d+)/.exec(current.value_text)?.[1] ?? '').length;
  const round = (x: number) => Math.round(x * 10 ** dp) / 10 ** dp;
  const fasting = (r: ReadingRow) => /fasting/i.test(r.context ?? '');
  const vals = rows
    .filter((r) => r.name === current.name && r.id !== current.id && timeOf(r) < at && at - timeOf(r) < USUAL_DAYS * 86_400_000 && trusted(r))
    // Fasting sugar is only compared with fasting sugar.
    .filter((r) => !/^blood sugar$/i.test(r.name) || fasting(r) === fasting(current))
    .map((r) => vitalNumbers(r.value_text)[0])
    .filter((v): v is number => v != null)
    .sort((a, b) => a - b);
  if (vals.length < USUAL_MIN) return { n: vals.length, need: USUAL_MIN - vals.length };
  const mid = median(vals);
  const now = vitalNumbers(current.value_text)[0] ?? mid;
  const spread = Math.max(1.4826 * mad(vals, mid), Math.abs(mid) * 0.05, 10 ** -dp);
  // Where most of their readings fall; one odd reading doesn't stretch it.
  const most = vals.filter((v) => Math.abs(v - mid) <= 3 * spread);
  const q = (p: number) => most[Math.round(p * (most.length - 1))];
  const z = (now - mid) / spread;
  return { n: vals.length, mid: round(mid), lo: round(q(0.1)), hi: round(q(0.9)), change: z > 2 ? 'higher' : z < -2 ? 'lower' : 'same' };
}

/** Where things sit on the bar, 0 to 1: the green band and the person's dot. */
export function barFor(value: number, n: Norm) {
  const lo = n.kind === 'under' ? 0 : n.lo!;
  const hi = n.kind === 'atLeast' ? Math.max(lo * 2, value) : n.hi!;
  const pad = n.kind === 'within' ? (hi - lo) * 0.6 : 0;
  const min = n.kind === 'atLeast' ? 0 : Math.min(Math.max(0, lo - pad), value);
  const max = n.kind === 'atLeast' ? hi : Math.max(n.kind === 'under' ? hi * 2 : hi + pad, value);
  const at = (v: number) => Math.max(0, Math.min(1, (v - min) / (max - min || 1)));
  return { from: at(lo), to: at(hi), dot: at(value) };
}
