/**
 * Two more ways to draw the same health map (map.ts places dots by group, around the person):
 *
 * - layered: columns that follow the links. A link a → b reads "a builds on b" (this medicine was
 *   prescribed by that doctor, this result was tested at that lab), so b sits in an earlier column
 *   and the arrow points from b to a. A record that builds on nothing sits in the first column.
 * - web: a force layout. Links pull like springs, every pair of dots pushes apart, and a little
 *   gravity keeps islands on screen, so related records cluster and separate subjects drift apart.
 *
 * Pure and deterministic: the same graph always gives the same picture (nodes sorted by ref, a seeded
 * start, a fixed number of steps). Positions are 0..1 like map.ts. scripts/graph-layout-selftest.ts checks it.
 */

export type MapView = 'web' | 'layered' | 'groups' | 'globe';
export const MAP_VIEWS: MapView[] = ['web', 'layered', 'globe', 'groups'];
export type XY = { x: number; y: number };
type L = { a: string; b: string };

/** A small seeded random number source (mulberry32). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Fit points into 0..1 with a margin, keeping their shape (the map is `aspect` times taller than wide). */
function fit(pos: Map<string, XY>, aspect: number, margin = 0.07): Map<string, XY> {
  const v = [...pos.values()];
  if (!v.length) return pos;
  const x0 = Math.min(...v.map((p) => p.x));
  const x1 = Math.max(...v.map((p) => p.x));
  const y0 = Math.min(...v.map((p) => p.y));
  const y1 = Math.max(...v.map((p) => p.y));
  const room = 1 - 2 * margin;
  // In screen units the box is 1 wide and `aspect` tall.
  const s = Math.min(room / Math.max(x1 - x0, 1e-6), (room * aspect) / Math.max(y1 - y0, 1e-6));
  const ox = 0.5 - ((x0 + x1) / 2) * s;
  const oy = aspect / 2 - ((y0 + y1) / 2) * s;
  const out = new Map<string, XY>();
  for (const [k, p] of pos) out.set(k, { x: v.length === 1 ? 0.5 : p.x * s + ox, y: v.length === 1 ? 0.5 : (p.y * s + oy) / aspect });
  return out;
}

/**
 * The web: Fruchterman–Reingold with a fixed number of steps and a cooling temperature.
 * `pinned` (the person) stays in the middle and pushes others away but has no springs.
 * O(steps · n²): about 2 ms for 50 dots and under 150 ms for 300 on a laptop (see the self-test).
 */
export function webLayout(refs: string[], links: L[], opts: { pinned?: string; aspect?: number; steps?: number } = {}): Map<string, XY> {
  const ids = [...new Set(refs)].sort();
  const n = ids.length;
  const idx = new Map(ids.map((r, i) => [r, i]));
  const aspect = opts.aspect ?? 1;
  const r = rng(hash(ids.join('|')) ^ links.length);
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    // Seeded start on a loose disc.
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r());
    x[i] = Math.cos(a) * d;
    y[i] = Math.sin(a) * d * aspect;
  }
  const pin = opts.pinned != null ? (idx.get(opts.pinned) ?? -1) : -1;
  if (pin >= 0) x[pin] = y[pin] = 0;
  const seen = new Set<string>();
  const E: [number, number][] = [];
  for (const l of links) {
    const i = idx.get(l.a);
    const j = idx.get(l.b);
    if (i == null || j == null || i === j || i === pin || j === pin) continue;
    const k = i < j ? `${i}|${j}` : `${j}|${i}`;
    if (seen.has(k)) continue;
    seen.add(k);
    E.push(i < j ? [i, j] : [j, i]);
  }
  E.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const k = Math.sqrt((Math.PI * aspect) / Math.max(n, 1)) * 0.9; // ideal spacing
  const k2 = k * k;
  const steps = opts.steps ?? (n > 200 ? 160 : 260);
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  let temp = 0.25;
  const cool = Math.pow(0.004 / temp, 1 / steps);
  for (let s = 0; s < steps; s++) {
    dx.fill(0);
    dy.fill(0);
    // Every pair pushes apart.
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        let ex = x[i] - x[j];
        let ey = y[i] - y[j];
        let d2 = ex * ex + ey * ey;
        if (d2 < 1e-9) {
          ex = (i - j) * 1e-3;
          ey = 1e-3;
          d2 = ex * ex + ey * ey;
        }
        const f = k2 / d2;
        dx[i] += ex * f;
        dy[i] += ey * f;
        dx[j] -= ex * f;
        dy[j] -= ey * f;
      }
    // Links pull together.
    for (const [i, j] of E) {
      const ex = x[i] - x[j];
      const ey = y[i] - y[j];
      const d = Math.sqrt(ex * ex + ey * ey) || 1e-6;
      const f = d / k;
      dx[i] -= ex * f;
      dy[i] -= ey * f;
      dx[j] += ex * f;
      dy[j] += ey * f;
    }
    // A little gravity, so dots with no links stay near instead of flying off.
    for (let i = 0; i < n; i++) {
      dx[i] -= x[i] * 0.3 * k;
      dy[i] -= y[i] * 0.3 * k;
    }
    for (let i = 0; i < n; i++) {
      if (i === pin) continue;
      const d = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i]) || 1e-9;
      const m = Math.min(d, temp);
      x[i] += (dx[i] / d) * m;
      y[i] += (dy[i] / d) * m;
    }
    temp *= cool;
  }
  const out = new Map<string, XY>();
  ids.forEach((id, i) => out.set(id, { x: x[i], y: y[i] }));
  return spread(fit(out, aspect), aspect, opts.pinned);
}

/**
 * Nudge apart dots closer than `gap` (in screen widths) so each one can be tapped, then fit again.
 * Small maps only: for big ones the dots are too many to all keep a finger's width apart anyway.
 */
function spread(pos: Map<string, XY>, aspect: number, pinned?: string, gap = 0.095): Map<string, XY> {
  const ids = [...pos.keys()];
  if (ids.length > 80) return pos;
  const p = ids.map((k) => ({ x: pos.get(k)!.x, y: pos.get(k)!.y * aspect }));
  for (let round = 0; round < 40; round++) {
    let moved = false;
    for (let i = 0; i < p.length; i++)
      for (let j = i + 1; j < p.length; j++) {
        const ex = p[j].x - p[i].x;
        const ey = p[j].y - p[i].y;
        const d = Math.hypot(ex, ey);
        if (d >= gap) continue;
        moved = true;
        const ux = d > 1e-9 ? ex / d : 1;
        const uy = d > 1e-9 ? ey / d : 0;
        const push = (gap - d) / 2;
        const pi = ids[i] === pinned ? 0 : ids[j] === pinned ? 2 : 1;
        p[i].x -= ux * push * pi;
        p[i].y -= uy * push * pi;
        p[j].x += ux * push * (2 - pi);
        p[j].y += uy * push * (2 - pi);
      }
    if (!moved) break;
  }
  const out = new Map<string, XY>();
  ids.forEach((k, i) => out.set(k, { x: p[i].x, y: p[i].y }));
  return fit(out, aspect);
}

/**
 * Layered: each record's column is the longest chain of "builds on" links behind it (link a → b puts
 * b before a). Loops are cut by giving up after n rounds. Within a column, dots are ordered by the
 * average row of what they build on (fewer crossings), then by `order` (their group) and ref. A
 * column taller than `maxRows` wraps into a second one beside it.
 */
export function layeredLayout(refs: string[], links: L[], opts: { order?: (ref: string) => number; maxRows?: number } = {}): { pos: Map<string, XY>; layer: Map<string, number> } {
  const ids = [...new Set(refs)].sort();
  const set = new Set(ids);
  const ls = links.filter((l) => set.has(l.a) && set.has(l.b) && l.a !== l.b);
  const layer = new Map(ids.map((r) => [r, 0]));
  for (let round = 0; round < ids.length; round++) {
    let moved = false;
    for (const l of ls) {
      const want = (layer.get(l.b) ?? 0) + 1;
      if (want > (layer.get(l.a) ?? 0) && want < ids.length) {
        layer.set(l.a, want);
        moved = true;
      }
    }
    if (!moved) break;
  }
  const before = new Map<string, string[]>();
  for (const l of ls) before.set(l.a, [...(before.get(l.a) ?? []), l.b]);
  const order = opts.order ?? (() => 0);
  const maxRows = opts.maxRows ?? 9;
  const nLayers = Math.max(...layer.values(), 0) + 1;
  const cols: string[][] = [];
  const row = new Map<string, number>();
  for (let L = 0; L < nLayers; L++) {
    const here = ids.filter((r) => layer.get(r) === L);
    const bary = (r: string) => {
      const b = (before.get(r) ?? []).map((x) => row.get(x)).filter((v): v is number => v != null);
      return b.length ? b.reduce((s, v) => s + v, 0) / b.length : Infinity;
    };
    here.sort((a, b) => bary(a) - bary(b) || order(a) - order(b) || a.localeCompare(b));
    // Wrap a tall column into several side by side.
    for (let i = 0; i < here.length; i += maxRows) {
      const col = here.slice(i, i + maxRows);
      col.forEach((r, j) => row.set(r, (j + 0.5) / col.length));
      cols.push(col);
    }
    if (!here.length) cols.push([]);
  }
  const pos = new Map<string, XY>();
  const nc = cols.length;
  cols.forEach((col, ci) => {
    col.forEach((r, j) => {
      const x = nc === 1 ? 0.5 : 0.08 + (0.84 * ci) / (nc - 1);
      // Stagger every other column a little, so names in neighbouring columns don't line up.
      const y = col.length === 1 ? 0.5 : 0.08 + 0.84 * (j / (col.length - 1)) + (ci % 2 ? 0.02 : 0);
      pos.set(r, { x, y: Math.min(0.95, y) });
    });
  });
  return { pos, layer };
}

export type XYZ = { x: number; y: number; z: number };

/**
 * The web in three dimensions, for the 3D view you can spin: the same springs, push and gravity as
 * webLayout, with a depth. The result fills a ball of radius 1 (loners at most 1.1) around `pinned` (the person) or the
 * middle. Seeded and a fixed number of steps, so the same graph is always the same shape.
 */
export function web3dLayout(refs: string[], links: L[], opts: { pinned?: string; steps?: number } = {}): Map<string, XYZ> {
  const ids = [...new Set(refs)].sort();
  const n = ids.length;
  const idx = new Map(ids.map((r, i) => [r, i]));
  const r = rng(hash(`3d|${ids.join('|')}`) ^ links.length);
  const P = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  for (let i = 0; i < n; i++) {
    // Seeded start inside a ball.
    let v: number[];
    do v = [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1];
    while (v[0] * v[0] + v[1] * v[1] + v[2] * v[2] > 1);
    for (let a = 0; a < 3; a++) P[a][i] = v[a];
  }
  const pin = opts.pinned != null ? (idx.get(opts.pinned) ?? -1) : -1;
  if (pin >= 0) for (let a = 0; a < 3; a++) P[a][pin] = 0;
  const seen = new Set<string>();
  const E: [number, number][] = [];
  for (const l of links) {
    const i = idx.get(l.a);
    const j = idx.get(l.b);
    if (i == null || j == null || i === j || i === pin || j === pin) continue;
    const key = i < j ? `${i}|${j}` : `${j}|${i}`;
    if (seen.has(key)) continue;
    seen.add(key);
    E.push(i < j ? [i, j] : [j, i]);
  }
  E.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const k = Math.cbrt(4 / Math.max(n, 1)) * 0.9;
  const k2 = k * k;
  const steps = opts.steps ?? (n > 200 ? 160 : 260);
  const D = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  const e = [0, 0, 0];
  let temp = 0.25;
  const cool = Math.pow(0.004 / temp, 1 / steps);
  for (let s = 0; s < steps; s++) {
    for (const d of D) d.fill(0);
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        let d2 = 0;
        for (let a = 0; a < 3; a++) {
          e[a] = P[a][i] - P[a][j];
          d2 += e[a] * e[a];
        }
        if (d2 < 1e-9) {
          e[0] = (i - j) * 1e-3;
          e[1] = 1e-3;
          e[2] = 0;
          d2 = e[0] * e[0] + 1e-6;
        }
        const f = k2 / d2;
        for (let a = 0; a < 3; a++) {
          D[a][i] += e[a] * f;
          D[a][j] -= e[a] * f;
        }
      }
    for (const [i, j] of E) {
      let d2 = 0;
      for (let a = 0; a < 3; a++) {
        e[a] = P[a][i] - P[a][j];
        d2 += e[a] * e[a];
      }
      const f = (Math.sqrt(d2) || 1e-6) / k;
      for (let a = 0; a < 3; a++) {
        D[a][i] -= e[a] * f;
        D[a][j] += e[a] * f;
      }
    }
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) D[a][i] -= P[a][i] * 0.3 * k;
    for (let i = 0; i < n; i++) {
      if (i === pin) continue;
      const d = Math.hypot(D[0][i], D[1][i], D[2][i]) || 1e-9;
      const m = Math.min(d, temp);
      for (let a = 0; a < 3; a++) P[a][i] += (D[a][i] / d) * m;
    }
    temp *= cool;
  }
  // Centre on the person (or the middle) and fit in a ball of radius 1.
  const c = [0, 1, 2].map((a) => (pin >= 0 ? P[a][pin] : P[a].reduce((t, v) => t + v, 0) / Math.max(n, 1)));
  // Most dots fill the ball (radius 1); the few far-out loners are pulled in to its edge (at most 1.1).
  const radii = ids.map((_, i) => Math.hypot(P[0][i] - c[0], P[1][i] - c[1], P[2][i] - c[2])).sort((a, b) => a - b);
  const R = Math.max(1e-9, radii[Math.floor((n - 1) * 0.85)] ?? 1);
  const out = new Map<string, XYZ>();
  ids.forEach((id, i) => {
    if (n === 1) return out.set(id, { x: 0, y: 0, z: 0 });
    const v = [0, 1, 2].map((a) => (P[a][i] - c[a]) / R);
    const len = Math.hypot(v[0], v[1], v[2]);
    const f = len > 1.1 ? 1.1 / len : 1;
    out.set(id, { x: v[0] * f, y: v[1] * f, z: v[2] * f });
  });
  return out;
}
