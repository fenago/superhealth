/**
 * Touchscreen and screen checks: finger tapping (tools/tapping.tsx), spiral drawing (tools/spiral.tsx),
 * connect-the-dots and word recall (tools/thinking.tsx), color and contrast vision (tools/color-vision.tsx).
 *
 * Pure: no React Native, no phone APIs, so scripts/screen-tests-selftest.ts checks it with bun.
 * These are home screens, not medical tests. Nothing here names a condition; the screens compare a
 * person with their own past results and say when a change is worth mentioning to a doctor.
 */

/* --------------------------------- shared --------------------------------- */

const round = (n: number, d = 0) => {
  const f = 10 ** d;
  return Math.round(n * f) / f;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const sd = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
};
export const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};

/** Small seeded random numbers (mulberry32), so a generated plate or dot layout is the same for one seed. */
export function rng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * This result against the person's own past results (oldest first, not including this one).
 * - 'first': fewer than 2 past results, nothing to compare.
 * - 'drop': clearly worse than their usual (the median of past results) by more than `margin`.
 * - 'better' / 'same' otherwise.
 * `lowerIsBetter` for times and tremor scores; higher is better for taps, words, plates and contrast.
 */
export type Trend = 'first' | 'same' | 'better' | 'drop';
export function trendVsPast(past: number[], now: number, lowerIsBetter: boolean, margin: number): { trend: Trend; usual: number | null } {
  const xs = past.filter((x) => Number.isFinite(x));
  if (xs.length < 2 || !Number.isFinite(now)) return { trend: 'first', usual: xs.length ? xs[xs.length - 1] : null };
  const usual = median(xs.slice(-6));
  const worse = lowerIsBetter ? now - usual : usual - now;
  return { trend: worse > margin ? 'drop' : worse < -margin ? 'better' : 'same', usual };
}

/** How much worse counts as a clear change, per check (own-baseline rules of thumb, not norms). */
export const DROP_MARGIN = {
  taps: (usual: number) => Math.max(5, usual * 0.2),
  trail: (usual: number) => Math.max(10, usual * 0.4),
  words: () => 1.5, // 2 or more words fewer than usual
  spiral: (usual: number) => Math.max(1.5, usual * 0.5),
  plates: () => 1.5,
  contrast: () => 0.2, // more than one triplet (0.15 log units)
} as const;

/* ------------------------------ finger tapping ------------------------------ */

export const TAP_SECONDS = 10;
/** One touch during the tapping check: which target (0 = left, 1 = right) or -1 when it missed both. */
export type Tap = { t: number; target: 0 | 1 | -1 };
export type TapResult = {
  /** Taps on a target that alternated with the previous one (the score). */
  taps: number;
  /** All touches, on a target or not. */
  touches: number;
  /** Share of touches that landed on a target and alternated, 0 to 100. */
  accuracy: number;
  /** Rhythm variation: spread of the time between good taps, as a percent of the average gap (coefficient of variation). */
  rhythmCv: number | null;
  /** Average time between good taps, ms. */
  meanGapMs: number | null;
};

/** Score a 10-second alternate-tapping run. Taps after the window are ignored. */
export function scoreTapping(taps: Tap[], startMs: number, seconds = TAP_SECONDS): TapResult {
  const inWin = taps.filter((x) => x.t >= startMs && x.t <= startMs + seconds * 1000).sort((a, b) => a.t - b.t);
  let last: 0 | 1 | -1 | null = null;
  const good: number[] = [];
  for (const x of inWin) {
    if (x.target === -1) continue;
    if (x.target !== last) good.push(x.t);
    last = x.target;
  }
  const gaps = good.slice(1).map((t, i) => t - good[i]);
  const m = mean(gaps);
  return {
    taps: good.length,
    touches: inWin.length,
    accuracy: inWin.length ? round((good.length / inWin.length) * 100) : 0,
    rhythmCv: gaps.length >= 4 && m > 0 ? round((sd(gaps) / m) * 100, 1) : null,
    meanGapMs: gaps.length ? round(m) : null,
  };
}

/** Difference between hands as a percent of the faster hand (0 = the same). */
export function handGap(right: number, left: number) {
  const hi = Math.max(right, left);
  return hi > 0 ? round((Math.abs(right - left) / hi) * 100) : 0;
}

/* ------------------------------ spiral drawing ------------------------------ */

/** The guide: an Archimedean spiral r = a + b·θ around (cx, cy), `turns` turns, clockwise on screen. */
export type Spiral = { cx: number; cy: number; a: number; b: number; turns: number };
export const SPIRAL_TURNS = 3;

/** A spiral that fits a square of `size` points with a margin. */
export function spiralFor(size: number, turns = SPIRAL_TURNS): Spiral {
  const rMax = size / 2 - 14;
  const a = Math.max(6, size * 0.03);
  return { cx: size / 2, cy: size / 2, a, b: (rMax - a) / (2 * Math.PI * turns), turns };
}

/** Points along the guide, for drawing it as dots. */
export function spiralPoints(s: Spiral, step = 6): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  const end = 2 * Math.PI * s.turns;
  let th = 0;
  while (th <= end) {
    const r = s.a + s.b * th;
    out.push({ x: s.cx + r * Math.cos(th), y: s.cy + r * Math.sin(th) });
    th += step / Math.max(r, 4); // about `step` points apart along the curve
  }
  return out;
}

/** Signed distance (points) from a touch to the nearest ring of the guide, measured along the radius. */
export function spiralError(s: Spiral, x: number, y: number) {
  const dx = x - s.cx;
  const dy = y - s.cy;
  const r = Math.hypot(dx, dy);
  let th0 = Math.atan2(dy, dx);
  if (th0 < 0) th0 += 2 * Math.PI;
  const ring = 2 * Math.PI * s.b;
  // Rings that exist at this angle: k = 0 … kMax, so the nearest point is on the drawn guide.
  const kMax = Math.max(0, Math.floor((2 * Math.PI * s.turns - th0) / (2 * Math.PI)));
  const k = Math.max(0, Math.min(kMax, Math.round((r - s.a - s.b * th0) / ring)));
  const ideal = s.a + s.b * (th0 + 2 * Math.PI * k);
  return r - ideal;
}

export type DrawPoint = { x: number; y: number; t: number };
export type SpiralResult = {
  ok: boolean;
  problem?: 'short' | 'partial';
  /** Average distance from the guide, mm (about: phone points are ~0.16 mm). */
  meanDevMm: number;
  /** Shake: the fast back-and-forth part of the error (after removing slow drift), RMS, mm. */
  tremorMm: number;
  /** Shake rhythm, crossings of the slow line per second / 2. Null when too small to count. */
  tremorHz: number | null;
  /** Drawing speed, mm a second. */
  speedMm: number;
  seconds: number;
  /** How much of the guide was traced, in turns. */
  turns: number;
  /** Spiral tremor score: mean distance + 2 × shake, in mm, rounded to 0.1. Lower is steadier. */
  score: number;
};

/** Phone screens draw about 6 points per mm on today's iPhones and most Androids (1 pt ≈ 0.16 mm). */
export const MM_PER_PT = 0.16;

/** Resample a trace to an even rate (linear), so the shake rhythm doesn't depend on touch timing. */
function resample(pts: { t: number; v: number }[], hz: number) {
  if (pts.length < 2) return [];
  const out: number[] = [];
  const dt = 1000 / hz;
  let j = 0;
  for (let t = pts[0].t; t <= pts[pts.length - 1].t; t += dt) {
    while (j < pts.length - 2 && pts[j + 1].t < t) j++;
    const a = pts[j];
    const b = pts[j + 1];
    const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
    out.push(a.v + (b.v - a.v) * f);
  }
  return out;
}

/** Score one hand's trace against the guide. */
export function scoreSpiral(s: Spiral, pts: DrawPoint[]): SpiralResult {
  const empty: SpiralResult = { ok: false, problem: 'short', meanDevMm: 0, tremorMm: 0, tremorHz: null, speedMm: 0, seconds: 0, turns: 0, score: 0 };
  // Same-time touches (some phones repeat a point) add nothing.
  const p = pts.filter((q, i) => i === 0 || q.t > pts[i - 1].t);
  if (p.length < 20) return empty;
  const seconds = (p[p.length - 1].t - p[0].t) / 1000;
  if (seconds < 1.5) return { ...empty, seconds: round(seconds, 1) };
  // How far around the centre the trace went (unwrapped angle).
  let swept = 0;
  let prev = Math.atan2(p[0].y - s.cy, p[0].x - s.cx);
  let len = 0;
  for (let i = 1; i < p.length; i++) {
    const a = Math.atan2(p[i].y - s.cy, p[i].x - s.cx);
    let d = a - prev;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    swept += d;
    prev = a;
    len += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
  }
  const turns = round(Math.abs(swept) / (2 * Math.PI), 1);
  const errs = p.map((q) => ({ t: q.t, v: spiralError(s, q.x, q.y) }));
  const meanDev = mean(errs.map((e) => Math.abs(e.v)));
  // Shake = error minus its slow trend (a 0.3 s moving average), at an even 60 a second.
  const even = resample(errs, 60);
  const w = 9;
  const slow = even.map((_, i) => mean(even.slice(Math.max(0, i - w), Math.min(even.length, i + w + 1))));
  const fast = even.map((v, i) => v - slow[i]);
  const rms = Math.sqrt(mean(fast.map((v) => v * v)));
  let cross = 0;
  for (let i = 1; i < fast.length; i++) if ((fast[i - 1] < 0 && fast[i] >= 0) || (fast[i - 1] >= 0 && fast[i] < 0)) cross++;
  const hz = fast.length > 30 && rms * MM_PER_PT >= 0.15 ? round(cross / 2 / (fast.length / 60), 1) : null;
  const meanDevMm = round(meanDev * MM_PER_PT, 2);
  const tremorMm = round(rms * MM_PER_PT, 2);
  const res: SpiralResult = {
    ok: true,
    meanDevMm,
    tremorMm,
    tremorHz: hz,
    speedMm: round((len * MM_PER_PT) / seconds, 1),
    seconds: round(seconds, 1),
    turns,
    score: round(meanDevMm + 2 * tremorMm, 1),
  };
  if (turns < s.turns * 0.6) return { ...res, ok: false, problem: 'partial' };
  return res;
}

/* ---------------------------- connect the dots ---------------------------- */

export type TrailKind = 'A' | 'B';
/** Phone-sized versions: 15 dots (A: 1–15; B: 1–8 with A–G between). Shorter than the paper test, so only compare with yourself. */
export const TRAIL_DOTS = 15;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The labels in the order they must be tapped. */
export function trailLabels(kind: TrailKind, n = TRAIL_DOTS): string[] {
  if (kind === 'A') return Array.from({ length: n }, (_, i) => String(i + 1));
  const out: string[] = [];
  for (let i = 0; out.length < n; i++) {
    out.push(String(i + 1));
    if (out.length < n) out.push(LETTERS[i]);
  }
  return out;
}

/** Dot centres inside a w × h box, at least `gap` apart (dot size plus room), with a fixed seed. */
export function trailLayout(n: number, w: number, h: number, radius: number, seed: number): { x: number; y: number }[] {
  const r = rng(seed);
  const pad = radius + 4;
  for (let gap = radius * 3.2; gap >= radius * 2.1; gap -= radius * 0.2) {
    const out: { x: number; y: number }[] = [];
    let tries = 0;
    while (out.length < n && tries < 4000) {
      tries++;
      const p = { x: pad + r() * (w - 2 * pad), y: pad + r() * (h - 2 * pad) };
      if (out.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= gap)) out.push(p);
    }
    if (out.length === n) return out;
  }
  // A tiny box: fall back to a grid so the check still works.
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  return Array.from({ length: n }, (_, i) => ({ x: ((i % cols) + 0.5) * (w / cols), y: (Math.floor(i / cols) + 0.5) * (h / rows) }));
}

/** One tap on a dot: the index (in tapping order) of the dot tapped, at time t. */
export type TrailTap = { t: number; index: number };
export type TrailResult = { done: boolean; seconds: number; errors: number; next: number };

/** Walk the taps: a tap on the next dot moves on; a tap on any other dot (not the last one done) is an error. */
export function scoreTrail(taps: TrailTap[], startMs: number, n = TRAIL_DOTS): TrailResult {
  let next = 0;
  let errors = 0;
  let end = startMs;
  for (const x of taps) {
    if (next >= n) break;
    if (x.index === next) {
      next++;
      end = x.t;
    } else if (x.index !== next - 1) errors++;
  }
  return { done: next >= n, seconds: round((end - startMs) / 1000, 1), errors, next };
}

/* ------------------------------- word recall ------------------------------- */

export type WordLang = 'en' | 'es' | 'ht';
/** Five everyday, easy-to-picture words per list, one list per check (rotated so they are not learned). */
export const WORD_LISTS: Record<WordLang, string[][]> = {
  en: [
    ['apple', 'river', 'chair', 'blue', 'hammer'],
    ['candle', 'garden', 'coat', 'green', 'spoon'],
    ['horse', 'window', 'bread', 'yellow', 'drum'],
    ['ladder', 'ocean', 'shoe', 'purple', 'clock'],
    ['flower', 'bridge', 'glove', 'orange', 'basket'],
    ['pillow', 'mountain', 'fork', 'white', 'train'],
  ],
  es: [
    ['manzana', 'río', 'silla', 'azul', 'martillo'],
    ['vela', 'jardín', 'abrigo', 'verde', 'cuchara'],
    ['caballo', 'ventana', 'pan', 'amarillo', 'tambor'],
    ['escalera', 'océano', 'zapato', 'morado', 'reloj'],
    ['flor', 'puente', 'guante', 'naranja', 'canasta'],
    ['almohada', 'montaña', 'tenedor', 'blanco', 'tren'],
  ],
  ht: [
    ['pòm', 'rivyè', 'chèz', 'ble', 'mato'],
    ['bouji', 'jaden', 'manto', 'vèt', 'kiyè'],
    ['chwal', 'fenèt', 'pen', 'jòn', 'tanbou'],
    ['nechèl', 'lanmè', 'soulye', 'mov', 'revèy'],
    ['flè', 'pon', 'gan', 'zoranj', 'panye'],
    ['zòrye', 'mòn', 'fouchèt', 'blan', 'tren'],
  ],
};

/** The list for the person's nth check (n = how many recalls they did before). */
export function wordList(lang: string, n: number): string[] {
  const lists = WORD_LISTS[(lang as WordLang) in WORD_LISTS ? (lang as WordLang) : 'en'];
  return lists[((n % lists.length) + lists.length) % lists.length];
}

/** Lowercase, no accents, letters only: "Río" and "rio" match. */
export const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z]/g, '');

function editDistance(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/**
 * Count the target words found in what the person typed or said. Spelling slips count (one letter off
 * for words of 5+ letters), plurals count ("apples"), each target counts once.
 */
export function scoreRecall(answer: string, targets: string[]): { count: number; found: string[] } {
  const said = answer
    .split(/[\s,.;:/\n]+/)
    .map(fold)
    .filter(Boolean);
  const found: string[] = [];
  for (const w of targets) {
    const f = fold(w);
    const hit = said.some((s) => s === f || s === `${f}s` || s === `${f}es` || (f.length >= 5 && Math.abs(s.length - f.length) <= 1 && editDistance(s, f) <= 1));
    if (hit) found.push(w);
  }
  return { count: found.length, found };
}

/** Delayed recall waits at least this long after the words were shown. */
export const RECALL_DELAY_MS = 3 * 60 * 1000;
export const recallWaitLeft = (shownAt: number, now: number) => Math.max(0, Math.ceil((shownAt + RECALL_DELAY_MS - now) / 1000));

/* ------------------------------- color vision ------------------------------- */

/**
 * Generated color plates. A number made of dots sits in a disc of dots. The number's dots differ
 * from the background dots only in what one cone type sees (long, middle or short wavelength), so the
 * two colors lie on a confusion line for that cone: people missing or weak in it see no number.
 * Every dot's lightness is jittered so brightness gives no clue. Drawn fresh from a seed, not copied.
 */
export type PlateAxis = 'demo' | 'protan' | 'deutan' | 'tritan';
export type PlateDot = { x: number; y: number; r: number; color: string };
export type Plate = { axis: PlateAxis; digit: number; dots: PlateDot[] };

const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
// Linear sRGB ↔ LMS cone space (Hunt–Pointer–Estévez via XYZ, as used in color-blindness simulation).
const RGB2LMS = [
  [0.31399022, 0.63951294, 0.04649755],
  [0.15537241, 0.75789446, 0.08670142],
  [0.01775239, 0.10944209, 0.87256922],
];
const LMS2RGB = [
  [5.47221206, -4.6419601, 0.16963708],
  [-1.1252419, 2.29317094, -0.1678952],
  [0.02980165, -0.19318073, 1.16364789],
];
const mul = (m: number[][], v: number[]) => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
const hex = (rgb: number[]) => `#${rgb.map((v) => Math.round(Math.max(0, Math.min(1, toSrgb(Math.max(0, v)))) * 255).toString(16).padStart(2, '0')).join('')}`;
export const lmsOf = (hexColor: string) => {
  const n = parseInt(hexColor.slice(1), 16);
  return mul(RGB2LMS, [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toLin(v / 255)));
};

/** Base (background) and figure colors for each plate type, in linear sRGB, and the cone each figure shifts. */
const PLATE_COLORS: Record<PlateAxis, { base: number[]; cone: number; shift: number }> = {
  demo: { base: [0.55, 0.42, 0.12], cone: -1, shift: 0 }, // figure is just darker: everyone sees it
  protan: { base: [0.3, 0.32, 0.08], cone: 0, shift: 0.075 }, // olive vs orange-red: differs in L cones only
  deutan: { base: [0.32, 0.27, 0.07], cone: 1, shift: -0.055 }, // differs in M cones only
  tritan: { base: [0.28, 0.33, 0.3], cone: 2, shift: 0.16 }, // grey-green vs violet: differs in S cones only
};

/** Base and figure colors (hex) for a plate type. Exported for the self-test. */
export function plateColors(axis: PlateAxis): { base: string; figure: string } {
  const p = PLATE_COLORS[axis];
  if (axis === 'demo') return { base: hex(p.base), figure: hex(p.base.map((v) => v * 0.25)) };
  const lms = mul(RGB2LMS, p.base);
  lms[p.cone] *= 1 + p.shift / Math.max(0.05, lms[p.cone]);
  return { base: hex(p.base), figure: hex(mul(LMS2RGB, lms)) };
}

// 5 × 7 dot-matrix digits ('#' = part of the figure).
const DIGITS: string[][] = [
  ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
];

/** Is (u, v), in a unit square centred on the digit, inside a thick stroke of that digit? */
function inDigit(d: number, u: number, v: number) {
  // The digit box is 5 × 7 cells; a dot counts if it is in a filled cell (cells are thick enough to read).
  const col = Math.floor((u + 0.5) * 5);
  const row = Math.floor((v + 0.5) * 7);
  if (col < 0 || col > 4 || row < 0 || row > 6) return false;
  return DIGITS[d][row][col] === '#';
}

/** Generate one plate of `size` points: a disc of dots of a few sizes, the digit in the middle. */
export function makePlate(axis: PlateAxis, digit: number, size: number, seed: number): Plate {
  const r = rng(seed);
  const R = size / 2 - 2;
  const cx = size / 2;
  const cy = size / 2;
  const { base, figure } = plateColors(axis);
  const lin = (h: string) => {
    const n = parseInt(h.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toLin(v / 255));
  };
  const bl = lin(base);
  const fl = lin(figure);
  const dots: PlateDot[] = [];
  const minR = size * 0.009;
  const maxR = size * 0.025;
  // The digit covers the middle: half the disc wide, 0.7 tall (5:7).
  const dw = size * 0.5;
  const dh = dw * 1.4;
  let tries = 0;
  while (tries < 10000 && dots.length < 1200) {
    tries++;
    const rad = minR + (maxR - minR) * r() ** 1.6;
    const ang = r() * 2 * Math.PI;
    const dist = Math.sqrt(r()) * (R - rad);
    const x = cx + dist * Math.cos(ang);
    const y = cy + dist * Math.sin(ang);
    if (dots.some((q) => Math.hypot(q.x - x, q.y - y) < q.r + rad + 1)) continue;
    const fig = inDigit(digit, (x - cx) / dw, (y - cy) / dh);
    const src = fig ? fl : bl;
    const k = 0.78 + r() * 0.42; // lightness jitter: hides brightness clues
    dots.push({ x, y, r: rad, color: hex(src.map((v) => v * k)) });
  }
  return { axis, digit, dots };
}

/** The scored plates in order: 3 red-green (protan), 3 red-green (deutan), 3 blue-yellow (tritan). One demo first, not scored. */
export const PLATE_PLAN: PlateAxis[] = ['protan', 'tritan', 'deutan', 'protan', 'tritan', 'deutan', 'deutan', 'tritan', 'protan'];

/** The digit for each plate, from a seed (never the same digit twice in a row). */
export function plateDigits(seed: number, n = PLATE_PLAN.length + 1) {
  const r = rng(seed);
  const out: number[] = [];
  while (out.length < n) {
    const d = 1 + Math.floor(r() * 9);
    if (d !== out[out.length - 1]) out.push(d);
  }
  return out;
}

export type ColorResult = { correct: number; total: number; redGreen: { correct: number; total: number }; blueYellow: { correct: number; total: number }; flag: 'none' | 'redGreen' | 'blueYellow' | 'both' };

/** Score answers (null = "I see no number") for the scored plates. Two or more misses on an axis flags it. */
export function scoreColor(plan: PlateAxis[], digits: number[], answers: (number | null)[]): ColorResult {
  let rg = 0;
  let rgN = 0;
  let by = 0;
  let byN = 0;
  plan.forEach((axis, i) => {
    const right = answers[i] === digits[i];
    if (axis === 'tritan') {
      byN++;
      if (right) by++;
    } else if (axis !== 'demo') {
      rgN++;
      if (right) rg++;
    }
  });
  const rgFlag = rgN - rg >= 2;
  const byFlag = byN - by >= 2;
  return {
    correct: rg + by,
    total: rgN + byN,
    redGreen: { correct: rg, total: rgN },
    blueYellow: { correct: by, total: byN },
    flag: rgFlag && byFlag ? 'both' : rgFlag ? 'redGreen' : byFlag ? 'blueYellow' : 'none',
  };
}

/* ----------------------------- contrast vision ----------------------------- */

/** Sloan letters, as on letter charts. */
export const SLOAN = ['C', 'D', 'H', 'K', 'N', 'O', 'R', 'S', 'V', 'Z'];
/** Triplets from 0.00 to 1.95 log contrast sensitivity in 0.15 steps (a phone can't show fainter than ~1%). */
export const CONTRAST_LEVELS = Array.from({ length: 14 }, (_, i) => round(i * 0.15, 2));

/** Gray (0–255) for letters on a white screen at this log contrast, and the contrast it really gives. */
export function grayFor(logCS: number): { gray: number; contrast: number } {
  const want = 10 ** -logCS; // Weber contrast: (white − letter) / white, in light
  const g = Math.max(0, Math.min(254, Math.round(toSrgb(1 - want) * 255)));
  return { gray: g, contrast: 1 - toLin(g / 255) };
}

/** Three different letters per level, from a seed. */
export function contrastTriplets(seed: number, levels = CONTRAST_LEVELS.length): string[][] {
  const r = rng(seed);
  return Array.from({ length: levels }, () => {
    const pool = [...SLOAN];
    return [0, 1, 2].map(() => pool.splice(Math.floor(r() * pool.length), 1)[0]);
  });
}

/** Letters in `said` that match `shown`, in any order, each once. */
export function lettersRight(shown: string[], said: string[]) {
  const pool = [...shown];
  let n = 0;
  for (const s of said) {
    const i = pool.indexOf(s.toUpperCase());
    if (i >= 0) {
      pool.splice(i, 1);
      n++;
    }
  }
  return n;
}

/** Stop after a triplet with fewer than 2 letters right. */
export const contrastShouldStop = (rightInTriplet: number) => rightInTriplet < 2;

/**
 * Pelli-Robson style letter-by-letter scoring: each letter is worth 0.05 log units; the first triplet
 * (full contrast) counts for 0.00. `rightPerTriplet` is letters right per shown triplet, in order.
 */
export function scoreContrast(rightPerTriplet: number[]): number {
  const total = rightPerTriplet.reduce((a, b) => a + b, 0);
  return Math.max(0, Math.min(CONTRAST_LEVELS[CONTRAST_LEVELS.length - 1] + 0.1, round(0.05 * (total - 3), 2)));
}

/** Below this, lower than most adults' screens show; worth an eye exam. */
export const CONTRAST_LOW = 1.5;
