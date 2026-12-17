/**
 * Pure math for the depth-sensor body checks (wound size, leg swelling, breathing rate, joint range).
 * No React Native and no native modules, so scripts/depth-checks-selftest.ts runs it with bun.
 *
 * Units: depth in meters (what LiDAR / TrueDepth report), sizes in mm or cm as named, angles in degrees.
 * These are wellness measurements, not a diagnosis: the screens show numbers and change over time only.
 */

export type P2 = { x: number; y: number };
export type P3 = { x: number; y: number; z: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
export const median = (xs: number[]): number => {
  const s = xs.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const percentile = (xs: number[], p: number): number => {
  const s = xs.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return NaN;
  return s[clamp(Math.round((s.length - 1) * p), 0, s.length - 1)];
};

/* ------------------------------------------------------------------ */
/* 1. Pixels to millimeters (wound and skin-spot size)                 */
/* ------------------------------------------------------------------ */

/**
 * Pinhole camera: an object `depthM` meters away, seen by a camera with focal length `focalPx` (pixels, at the
 * photo's size), covers depth/focal meters per pixel. Returns mm per pixel.
 */
export function mmPerPixel(depthM: number, focalPx: number): number {
  if (!(depthM > 0) || !(focalPx > 0)) return NaN;
  return (depthM * 1000) / focalPx;
}

/** Coins people have at hand, for the no-depth fallback (diameter in mm). */
export const COINS_MM = { quarter: 24.26, nickel: 21.21, penny: 19.05, dime: 17.91, euro1: 23.25 } as const;
export type Coin = keyof typeof COINS_MM;

/** Fallback scale: the person marks a coin's two edges in the photo. */
export function mmPerPixelFromCoin(a: P2, b: P2, coin: Coin): number {
  const d = Math.hypot(a.x - b.x, a.y - b.y);
  return d > 4 ? COINS_MM[coin] / d : NaN;
}

/**
 * The depth under a traced outline: the median of the depth samples (a small grid laid over the photo) that fall
 * inside the outline, or around its middle when too few do. Zero / missing samples are skipped.
 */
export function depthUnder(outline: P2[], grid: { w: number; h: number; depth: number[] }, img: { w: number; h: number }): number {
  if (!grid.depth.length || grid.w < 1 || grid.h < 1) return NaN;
  const sx = img.w / grid.w;
  const sy = img.h / grid.h;
  const inside: number[] = [];
  for (let j = 0; j < grid.h; j++)
    for (let i = 0; i < grid.w; i++) {
      const v = grid.depth[j * grid.w + i];
      if (!(v > 0)) continue;
      if (outline.length >= 3 && pointInPolygon({ x: (i + 0.5) * sx, y: (j + 0.5) * sy }, outline)) inside.push(v);
    }
  if (inside.length >= 3) return median(inside);
  // Small spot: use the samples nearest the outline's middle.
  const c = outline.length ? centroid(outline) : { x: img.w / 2, y: img.h / 2 };
  const ci = clamp(Math.floor(c.x / sx), 0, grid.w - 1);
  const cj = clamp(Math.floor(c.y / sy), 0, grid.h - 1);
  const mid = grid.depth[cj * grid.w + ci];
  if (mid > 0) return mid;
  const near: number[] = [];
  for (let j = cj - 1; j <= cj + 1; j++)
    for (let i = ci - 1; i <= ci + 1; i++) if (i >= 0 && j >= 0 && i < grid.w && j < grid.h && grid.depth[j * grid.w + i] > 0) near.push(grid.depth[j * grid.w + i]);
  return median(near);
}

export function pointInPolygon(p: P2, poly: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function centroid(ps: P2[]): P2 {
  const n = ps.length || 1;
  return { x: ps.reduce((s, p) => s + p.x, 0) / n, y: ps.reduce((s, p) => s + p.y, 0) / n };
}

/** Shoelace area (absolute) in the points' units squared. */
export function polygonArea(poly: P2[]): number {
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y);
  return Math.abs(s) / 2;
}

export function polygonPerimeter(poly: P2[]): number {
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += Math.hypot(poly[i].x - poly[j].x, poly[i].y - poly[j].y);
  return poly.length > 1 ? s : 0;
}

/** Convex hull (monotone chain), counter-clockwise, no repeated last point. */
export function convexHull(points: P2[]): P2[] {
  const ps = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (ps.length < 3) return ps;
  const cross = (o: P2, a: P2, b: P2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: P2[] = [];
  for (const p of ps) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: P2[] = [];
  for (let i = ps.length - 1; i >= 0; i--) {
    const p = ps[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

export type SpotSize = { lengthMm: number; widthMm: number; areaMm2: number; perimeterMm: number };

/**
 * Size of a traced outline (image pixels) at a known scale. Length is the longest straight line across
 * (the greatest distance between two outline points); width is how wide it is at a right angle to that line.
 */
export function outlineSize(outline: P2[], mmPerPx: number): SpotSize | null {
  if (outline.length < 3 || !(mmPerPx > 0)) return null;
  const hull = convexHull(outline);
  let best = 0;
  let a = hull[0];
  let b = hull[0];
  for (let i = 0; i < hull.length; i++)
    for (let j = i + 1; j < hull.length; j++) {
      const d = Math.hypot(hull[i].x - hull[j].x, hull[i].y - hull[j].y);
      if (d > best) [best, a, b] = [d, hull[i], hull[j]];
    }
  if (best <= 0) return null;
  const ux = (b.x - a.x) / best;
  const uy = (b.y - a.y) / best;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of hull) {
    const across = -(p.x - a.x) * uy + (p.y - a.y) * ux;
    lo = Math.min(lo, across);
    hi = Math.max(hi, across);
  }
  return {
    lengthMm: round(best * mmPerPx),
    widthMm: round((hi - lo) * mmPerPx),
    areaMm2: Math.round(polygonArea(outline) * mmPerPx * mmPerPx),
    perimeterMm: round(polygonPerimeter(outline) * mmPerPx),
  };
}

/**
 * Auto outline: grow a region from the tapped point over a small RGB grid (r,g,b per cell, 0–255), taking
 * neighbors whose color is closer to the spot than to the skin around it. Returns the outline in image pixels
 * (convex hull of the grown cells), or null when the spot can't be told apart from the skin.
 */
export function autoOutline(rgb: number[], w: number, h: number, seed: P2, img: { w: number; h: number }): P2[] | null {
  if (rgb.length < w * h * 3 || w < 4 || h < 4) return null;
  const sx = img.w / w;
  const sy = img.h / h;
  const si = clamp(Math.floor(seed.x / sx), 0, w - 1);
  const sj = clamp(Math.floor(seed.y / sy), 0, h - 1);
  const col = (i: number, j: number) => {
    const k = (j * w + i) * 3;
    return [rgb[k], rgb[k + 1], rgb[k + 2]];
  };
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // Spot color: the seed and its neighbors. Skin color: a ring well away from the seed.
  const spotCells: number[][] = [];
  for (let j = sj - 1; j <= sj + 1; j++) for (let i = si - 1; i <= si + 1; i++) if (i >= 0 && j >= 0 && i < w && j < h) spotCells.push(col(i, j));
  const spot = [0, 1, 2].map((c) => median(spotCells.map((v) => v[c])));
  const r = Math.max(3, Math.round(Math.min(w, h) * 0.35));
  const ring: number[][] = [];
  for (let t = 0; t < 32; t++) {
    const i = Math.round(si + r * Math.cos((t / 32) * 2 * Math.PI));
    const j = Math.round(sj + r * Math.sin((t / 32) * 2 * Math.PI));
    if (i >= 0 && j >= 0 && i < w && j < h) ring.push(col(i, j));
  }
  if (ring.length < 8) return null;
  const skin = [0, 1, 2].map((c) => median(ring.map((v) => v[c])));
  // Too close in color to separate. Scaled to the skin's brightness: the same wound on dark skin makes smaller differences.
  if (dist(spot, skin) < clamp(0.13 * Math.hypot(skin[0], skin[1], skin[2]), 8, 18)) return null;
  const seen = new Uint8Array(w * h);
  const stack = [sj * w + si];
  seen[sj * w + si] = 1;
  const cells: P2[] = [];
  while (stack.length) {
    const k = stack.pop()!;
    const i = k % w;
    const j = (k - i) / w;
    cells.push({ x: i, y: j });
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const ni = i + di;
      const nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue;
      const nk = nj * w + ni;
      if (seen[nk]) continue;
      seen[nk] = 1;
      const c = col(ni, nj);
      if (dist(c, spot) < dist(c, skin)) stack.push(nk);
    }
  }
  if (cells.length < 2 || cells.length > w * h * 0.6) return null; // nothing, or it leaked into the background
  // Cell corners, so a small spot still has an area.
  const corners = cells.flatMap((c) => [
    { x: c.x * sx, y: c.y * sy },
    { x: (c.x + 1) * sx, y: c.y * sy },
    { x: c.x * sx, y: (c.y + 1) * sy },
    { x: (c.x + 1) * sx, y: (c.y + 1) * sy },
  ]);
  return convexHull(corners);
}

/** Change in area between two measurements, in percent (positive = larger). */
export function areaChangePct(before: number, after: number): number | null {
  if (!(before > 0) || !(after >= 0)) return null;
  return Math.round(((after - before) / before) * 100);
}

/* ------------------------------------------------------------------ */
/* 2. Leg and ankle swelling from a point cloud                        */
/* ------------------------------------------------------------------ */

/** Floor height: the detected floor plane when there is one, else a low percentile of the scan's heights. */
export function floorHeight(points: P3[], detected?: number | null): number {
  if (detected != null && Number.isFinite(detected)) return detected;
  return percentile(
    points.map((p) => p.y),
    0.02,
  );
}

/** Points within ±halfM of a height above the floor, flattened to the floor plane (x, z). Gravity is +y. */
export function sliceAt(points: P3[], floorY: number, heightM: number, halfM = 0.006): P2[] {
  const y0 = floorY + heightM;
  return points.filter((p) => Math.abs(p.y - y0) <= halfM).map((p) => ({ x: p.x, y: p.z }));
}

/** Drop stray points far from the slice's middle (the other leg, a table edge, noise). */
export function trimSlice(ps: P2[]): P2[] {
  if (ps.length < 8) return ps;
  const c = { x: median(ps.map((p) => p.x)), y: median(ps.map((p) => p.y)) };
  const r = ps.map((p) => Math.hypot(p.x - c.x, p.y - c.y));
  const m = median(r);
  return ps.filter((_, i) => r[i] <= m * 2.2 + 0.005);
}

/** Least-squares circle through points (Kåsa fit): its middle and radius, or null when they lie on a line. */
export function circleFit(ps: P2[]): { c: P2; r: number } | null {
  if (ps.length < 3) return null;
  const m = centroid(ps);
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const p of ps) {
    const u = p.x - m.x;
    const v = p.y - m.y;
    suu += u * u;
    svv += v * v;
    suv += u * v;
    suuu += u * u * u;
    svvv += v * v * v;
    suvv += u * v * v;
    svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-18) return null;
  const a = (suuu + suvv) / 2;
  const b = (svvv + svuu) / 2;
  const uc = (a * svv - b * suv) / det;
  const vc = (b * suu - a * suv) / det;
  return { c: { x: m.x + uc, y: m.y + vc }, r: Math.sqrt(uc * uc + vc * vc + (suu + svv) / ps.length) };
}

/** How much of the way around the leg the slice covers, in degrees (360 = all the way around). */
export function angularCoverage(ps: P2[]): number {
  if (ps.length < 3) return 0;
  // Around the fitted circle's middle: a half scan's own centroid sits toward its arc and would look wider.
  const c = circleFit(ps)?.c ?? centroid(ps);
  const bins = new Array(36).fill(false);
  for (const p of ps) bins[Math.floor(((Math.atan2(p.y - c.y, p.x - c.x) + Math.PI) / (2 * Math.PI)) * 36) % 36] = true;
  return bins.filter(Boolean).length * 10;
}

export type Girth = { circumferenceCm: number; areaCm2: number; coverageDeg: number; points: number };

/** Circumference of the leg at one height: the perimeter of the slice's convex hull (a tape measure wraps the same way). */
export function girthAt(points: P3[], floorY: number, heightM: number): Girth | null {
  const s = trimSlice(sliceAt(points, floorY, heightM));
  if (s.length < 12) return null;
  const hull = convexHull(s);
  return { circumferenceCm: round(polygonPerimeter(hull) * 100), areaCm2: round(polygonArea(hull) * 10000), coverageDeg: angularCoverage(s), points: s.length };
}

/** The fixed heights used every time, so week-to-week numbers compare: girth 10 cm up, volume from 4 to 30 cm up. */
export const ANKLE_HEIGHT_M = 0.1;
export const VOLUME_FROM_M = 0.04;
export const VOLUME_TO_M = 0.3;
/** Coverage needed before a number is shown (the scan must go most of the way around). */
export const MIN_COVERAGE_DEG = 250;

/**
 * Lower-leg volume between two heights: the cross-section area of each 1 cm slice, added up (1 cm³ = 1 mL).
 * Slices with too few points borrow the area from their neighbors; null when most are missing.
 */
export function legVolumeMl(points: P3[], floorY: number, fromM = VOLUME_FROM_M, toM = VOLUME_TO_M, stepM = 0.01): number | null {
  const areas: (number | null)[] = [];
  for (let h = fromM + stepM / 2; h < toM; h += stepM) {
    const g = girthAt(points, floorY, h);
    areas.push(g && g.coverageDeg >= MIN_COVERAGE_DEG - 40 ? g.areaCm2 : null);
  }
  const have = areas.filter((a): a is number => a != null);
  if (have.length < areas.length * 0.6) return null;
  // Fill gaps with the nearest known slice.
  const filled = areas.map((a, i) => {
    if (a != null) return a;
    for (let d = 1; d < areas.length; d++) {
      const v = areas[i - d] ?? areas[i + d];
      if (v != null) return v;
    }
    return 0;
  });
  return Math.round(filled.reduce((s, a) => s + a * stepM * 100, 0));
}

export type SwellingResult = { ankleCm: number | null; volumeMl: number | null; coverageDeg: number; ok: boolean };

export function measureLeg(points: P3[], detectedFloor?: number | null): SwellingResult {
  const floor = floorHeight(points, detectedFloor);
  const g = Number.isFinite(floor) ? girthAt(points, floor, ANKLE_HEIGHT_M) : null;
  const vol = Number.isFinite(floor) ? legVolumeMl(points, floor) : null;
  const cov = g?.coverageDeg ?? 0;
  return { ankleCm: g ? g.circumferenceCm : null, volumeMl: vol, coverageDeg: cov, ok: !!g && cov >= MIN_COVERAGE_DEG };
}

export const cmToIn = (cm: number) => round(cm / 2.54, 1);
export const inToCmExact = (inch: number) => round(inch * 2.54, 1);

/** Week-to-week: the newest value against the one closest to 7 days before it (at least 4 days back). */
export function weekChange(list: { at: number; value: number }[]): { now: number; before: number; delta: number; days: number } | null {
  const s = [...list].sort((a, b) => a.at - b.at);
  const last = s.at(-1);
  if (!last) return null;
  const DAY = 86_400_000;
  const older = s.filter((x) => last.at - x.at >= 4 * DAY);
  if (!older.length) return null;
  const before = older.reduce((b, x) => (Math.abs(last.at - x.at - 7 * DAY) < Math.abs(last.at - b.at - 7 * DAY) ? x : b));
  return { now: last.value, before: before.value, delta: round(last.value - before.value, 1), days: Math.round((last.at - before.at) / DAY) };
}

/* ------------------------------------------------------------------ */
/* 3. Breathing rate from chest movement                               */
/* ------------------------------------------------------------------ */

export type Sample = { t: number; v: number }; // t in ms, v = chest distance (m) or camera motion (any unit)

/** In-place radix-2 FFT. re and im have the same power-of-two length. */
export function fft(re: number[], im: number[]): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k];
        const ai = im[i + k];
        const br = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const bi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ar + br;
        im[i + k] = ai + bi;
        re[i + k + len / 2] = ar - br;
        im[i + k + len / 2] = ai - bi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** Even samples at `hz` by straight-line interpolation (phones send frames unevenly). */
export function resample(samples: Sample[], hz: number): number[] {
  const s = samples.filter((x) => Number.isFinite(x.v)).sort((a, b) => a.t - b.t);
  if (s.length < 2) return [];
  const out: number[] = [];
  const step = 1000 / hz;
  let k = 0;
  for (let t = s[0].t; t <= s[s.length - 1].t; t += step) {
    while (k < s.length - 2 && s[k + 1].t < t) k++;
    const a = s[k];
    const b = s[k + 1];
    const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
    out.push(a.v + (b.v - a.v) * clamp(f, 0, 1));
  }
  return out;
}

/** Remove the slow drift (a person settling, the phone warming): subtract a centered moving average. */
export function detrend(xs: number[], win: number): number[] {
  const half = Math.max(1, Math.floor(win / 2));
  const pre = [0];
  for (const x of xs) pre.push(pre[pre.length - 1] + x);
  return xs.map((x, i) => {
    const a = Math.max(0, i - half);
    const b = Math.min(xs.length, i + half + 1);
    return x - (pre[b] - pre[a]) / (b - a);
  });
}

export type BreathResult = { bpm: number; quality: number; ok: boolean; seconds: number; peaks: number };

/** Breaths a minute are looked for between these (6 to 60). */
export const BREATH_MIN_BPM = 6;
export const BREATH_MAX_BPM = 60;

/**
 * Breaths per minute from a chest-movement signal: even samples at 10 Hz, drift removed (20 s window), a Hann
 * window, then the strongest frequency between 6 and 60 a minute (refined between FFT bins). Quality is that
 * peak's share of the power in the band (0–1); below 0.25, or under 20 seconds of signal, it isn't trusted.
 */
export function breathingRate(samples: Sample[]): BreathResult {
  const hz = 10;
  const raw = resample(samples, hz);
  const seconds = raw.length / hz;
  const none: BreathResult = { bpm: 0, quality: 0, ok: false, seconds: Math.round(seconds), peaks: 0 };
  if (raw.length < hz * 15) return none;
  const x = detrend(raw, hz * 20);
  const n = x.length;
  let size = 1;
  while (size < n * 4) size <<= 1; // zero-pad for finer bins
  const re = new Array(size).fill(0);
  const im = new Array(size).fill(0);
  for (let i = 0; i < n; i++) re[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  fft(re, im);
  const p = re.map((r, i) => r * r + im[i] * im[i]);
  const lo = Math.ceil(((BREATH_MIN_BPM / 60) * size) / hz);
  const hi = Math.floor(((BREATH_MAX_BPM / 60) * size) / hz);
  let k = lo;
  let total = 0;
  for (let i = lo; i <= hi; i++) {
    total += p[i];
    if (p[i] > p[k]) k = i;
  }
  if (!(total > 0)) return none;
  const a = p[k - 1] ?? p[k];
  const b = p[k];
  const c = p[k + 1] ?? p[k];
  const denom = a - 2 * b + c;
  const shift = denom ? clamp((0.5 * (a - c)) / denom, -0.5, 0.5) : 0;
  const bpm = (((k + shift) * hz) / size) * 60;
  // Peak share: the power within ±0.03 Hz of the peak.
  const w = Math.max(1, Math.round((0.03 * size) / hz));
  let near = 0;
  for (let i = Math.max(lo, k - w); i <= Math.min(hi, k + w); i++) near += p[i];
  const quality = Math.round((near / total) * 100) / 100;
  const peaks = countPeaks(x, Math.round((hz * 60) / Math.max(bpm, 1) / 2));
  return { bpm: Math.round(bpm), quality, ok: quality >= 0.25 && seconds >= 20, seconds: Math.round(seconds), peaks };
}

/** Peaks at least `gap` samples apart and above the signal's middle (a rough cross-check on the rate). */
export function countPeaks(x: number[], gap: number): number {
  const sd = Math.sqrt(x.reduce((s, v) => s + v * v, 0) / Math.max(1, x.length));
  let n = 0;
  let last = -Infinity;
  for (let i = 1; i < x.length - 1; i++) {
    if (x[i] > x[i - 1] && x[i] >= x[i + 1] && x[i] > sd * 0.3 && i - last >= gap) {
      n++;
      last = i;
    }
  }
  return n;
}

/** Breaths a minute counted by taps (the no-camera way): taps over the time from first to last tap. */
export function tapRate(tapsMs: number[]): number | null {
  if (tapsMs.length < 4) return null;
  const s = [...tapsMs].sort((a, b) => a - b);
  const span = (s[s.length - 1] - s[0]) / 60000;
  return span > 0 ? Math.round((s.length - 1) / span) : null;
}

/* ------------------------------------------------------------------ */
/* 4. Joint angles and posture                                          */
/* ------------------------------------------------------------------ */

const sub = (a: P3, b: P3): P3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: P3, b: P3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: P3) => Math.sqrt(dot(a, a));

/** Angle between two directions, in degrees (0–180). */
export function angleBetween(a: P3, b: P3): number {
  const l = len(a) * len(b);
  if (!(l > 0)) return NaN;
  return (Math.acos(clamp(dot(a, b) / l, -1, 1)) * 180) / Math.PI;
}

/** The angle at joint b between the segments b→a and b→c (a straight limb is 180). */
export function angleAt(a: P3, b: P3, c: P3): number {
  return angleBetween(sub(a, b), sub(c, b));
}

/** Bend of an elbow or knee: 0 when straight, larger as it bends. */
export function bend(a: P3, b: P3, c: P3): number {
  return Math.round(180 - angleAt(a, b, c));
}

/** Shoulder raise: the upper arm (shoulder→elbow) against the body's down direction (shoulder→hip). 0 = arm at the side, 180 = straight up. */
export function shoulderRaise(shoulder: P3, elbow: P3, hip: P3): number {
  return Math.round(angleBetween(sub(elbow, shoulder), sub(hip, shoulder)));
}

/** Forward head: how far the neck→head line leans from straight up (gravity +y), seen from the side. 0 = upright. */
export function forwardHead(neck: P3, head: P3, up: P3 = { x: 0, y: 1, z: 0 }): number {
  return Math.round(angleBetween(sub(head, neck), up));
}

/**
 * Phone-along-the-limb fallback: the gravity direction the phone feels at the start pose and at the end pose.
 * The angle between them is how far the limb turned.
 */
export function rangeFromGravity(start: P3, end: P3): number {
  return Math.round(angleBetween(start, end));
}

/** Average a burst of gravity readings (the phone is held still for a moment). */
export function meanVec(vs: P3[]): P3 {
  const n = vs.length || 1;
  return { x: vs.reduce((s, v) => s + v.x, 0) / n, y: vs.reduce((s, v) => s + v.y, 0) / n, z: vs.reduce((s, v) => s + v.z, 0) / n };
}

/** How still the phone was during a burst: the spread of the readings (0 = perfectly still). */
export function spread(vs: P3[]): number {
  if (vs.length < 2) return Infinity;
  const m = meanVec(vs);
  return Math.sqrt(vs.reduce((s, v) => s + dot(sub(v, m), sub(v, m)), 0) / vs.length) / (len(m) || 1);
}

/** The joints a range check measures, with the ARKit skeleton joints used for each (a, b = the joint, c). */
export const JOINTS = {
  // raise: a = elbow, b = shoulder (ARKit's 'arm' joint is the shoulder ball), c = hip.
  shoulder_right: { kind: 'raise', a: 'right_forearm_joint', b: 'right_arm_joint', c: 'right_upLeg_joint' },
  shoulder_left: { kind: 'raise', a: 'left_forearm_joint', b: 'left_arm_joint', c: 'left_upLeg_joint' },
  elbow_right: { kind: 'bend', a: 'right_arm_joint', b: 'right_forearm_joint', c: 'right_hand_joint' },
  elbow_left: { kind: 'bend', a: 'left_arm_joint', b: 'left_forearm_joint', c: 'left_hand_joint' },
  knee_right: { kind: 'bend', a: 'right_upLeg_joint', b: 'right_leg_joint', c: 'right_foot_joint' },
  knee_left: { kind: 'bend', a: 'left_upLeg_joint', b: 'left_leg_joint', c: 'left_foot_joint' },
  posture_head: { kind: 'head', a: 'neck_1_joint', b: 'head_joint', c: '' },
} as const;
export type JointId = keyof typeof JOINTS;

/** One joint's angle from a body-tracking frame (joint name → world position), or null when a joint is missing. */
export function jointAngle(id: JointId, joints: Record<string, P3>): number | null {
  const j = JOINTS[id];
  const a = joints[j.a];
  const b = joints[j.b];
  if (!a || !b) return null;
  if (j.kind === 'head') return forwardHead(a, b);
  const c = joints[j.c];
  if (!c) return null;
  if (j.kind === 'raise') return shoulderRaise(b, a, c);
  return bend(a, b, c);
}

/** The best (largest) angle reached over a session, ignoring single-frame spikes (the 2nd-highest of each second's median). */
export function bestAngle(series: { t: number; deg: number }[]): number | null {
  if (!series.length) return null;
  const bySec = new Map<number, number[]>();
  for (const s of series) if (Number.isFinite(s.deg)) bySec.set(Math.floor(s.t / 1000), [...(bySec.get(Math.floor(s.t / 1000)) ?? []), s.deg]);
  const meds = [...bySec.values()].map(median).sort((a, b) => b - a);
  if (!meds.length) return null;
  return Math.round(meds.length > 2 ? meds[1] : meds[0]);
}

/** Vital names saved to the health record (vitals rows) by these checks. */
export const DEPTH_VITALS = {
  wound: 'Wound size',
  ankle: 'Ankle circumference',
  legVolume: 'Leg volume',
  breathing: 'Breathing rate',
  forwardHead: 'Posture: forward head',
} as const;
export const rangeVitalName = (id: Exclude<JointId, 'posture_head'>) => {
  const [joint, side] = id.split('_');
  return `Range: ${side} ${joint}`;
};

/** How a size was measured: the depth sensor, or a coin in the photo for scale. */
export type SizeMethod = 'depth' | 'coin';
export type WoundSize = SpotSize & { method: SizeMethod; depthM?: number };

/** A skin photo's measured size as a 'Wound size' vitals row (mm²), found again by the photo's id. */
export function woundVital(photoId: string, s: WoundSize, at: number) {
  const d = new Date(at);
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return {
    name: DEPTH_VITALS.wound,
    value_text: String(Math.round(s.areaMm2)),
    unit: 'mm²',
    measured_on: ymd,
    measured_at: at,
    context: `${round(s.lengthMm)} × ${round(s.widthMm)} mm`,
    external_source: 'skin',
    external_id: `wound:${photoId}`,
    source_detail: s.method === 'depth' ? 'depth_camera' : 'coin_scale',
  };
}
