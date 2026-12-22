/**
 * The question router learns this person's way of asking (router.ts has fixed weights trained on synthetic questions).
 *
 * Signal, from the answer tables the chat already keeps on this phone (health-graph/answer-feedback.ts, loop 10):
 *   sh_answer.route      the router's pick for the question that answer was for
 *   sh_answer.verdict    "Helpful" / "Not right" / a correction typed right after it
 *   sh_answer_tap        which screens the person opened from that answer (what they actually used)
 * A screen they opened after a question is a vote for that skill; the pick, when they opened something else or said
 * "Not right", a vote against it. Votes fade to nothing over 90 days. The nudge per skill is small and bounded
 * (router.ts ROUTER_BIAS_MAX, in the softmax's own units), starts after MIN_USES answers, and never touches 'none' or
 * 'red_flag'; the 911/988 rules always run first. No new table: nothing about the question text is kept here.
 *
 * Pure parts (routerBias) are tested in scripts/graph-learn-selftest.ts.
 */
import { APP_FEATURES } from '@/lib/app-features';
import { FEATURES } from '@/lib/features';
import type { Sql } from '@/lib/pocket-graph/core/sql';
import { ROUTER_LABELS } from './model-data';
import { ROUTER_BIAS_MAX, setRouterBiasSource } from './router';

const DAY = 86_400_000;
export const ROUTER_LEARN = { fadeDays: 90, minUses: 3, perVote: 0.25, used: 1, wrong: -1, other: -0.5, staleMs: 120_000 };

/** One rated or acted-on answer: the router's pick, the person's label, and the screens they opened from it. */
export type RouterUse = { route: string | null; verdict: string | null; at: number; taps: string[] };

const LABELS = new Set(ROUTER_LABELS);
const base = (route: string) => route.split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase();
let byRoute: Map<string, string> | null = null;
/** A screen's path → the router label (feature id) it belongs to, or null. */
export function labelOfRoute(route: string): string | null {
  if (!byRoute) {
    byRoute = new Map();
    for (const f of [...FEATURES, ...APP_FEATURES]) if (LABELS.has(f.id) && f.route && !byRoute.has(base(f.route))) byRoute.set(base(f.route), f.id);
  }
  return byRoute.get(base(route)) ?? null;
}
/** The pick as saved (a label, or "skill:<id>"), as a label. */
const labelOfPick = (route: string | null) => {
  if (!route) return null;
  const id = route.replace(/^skill:/, '');
  return LABELS.has(id) ? id : null;
};

/** Per label, the nudge this person's answers give (pure). Empty while there are fewer than minUses answers. */
export function routerBias(uses: readonly RouterUse[], now = Date.now(), toLabel: (route: string) => string | null = labelOfRoute): Map<string, number> {
  const out = new Map<string, number>();
  const fresh = uses.filter((u) => now - u.at < ROUTER_LEARN.fadeDays * DAY);
  if (fresh.length < ROUTER_LEARN.minUses) return out;
  const add = (label: string, v: number) => out.set(label, (out.get(label) ?? 0) + v);
  for (const u of fresh) {
    const fade = Math.max(0, 1 - (now - u.at) / (ROUTER_LEARN.fadeDays * DAY));
    const used = new Set(u.taps.map(toLabel).filter((x): x is string => !!x));
    const pick = labelOfPick(u.route);
    for (const l of used) add(l, ROUTER_LEARN.used * fade);
    if (pick && (u.verdict === 'wrong' || u.verdict === 'correction')) add(pick, ROUTER_LEARN.wrong * fade);
    else if (pick && used.size && !used.has(pick)) add(pick, ROUTER_LEARN.other * fade);
  }
  for (const [k, v] of out) {
    const b = Math.max(-ROUTER_BIAS_MAX, Math.min(ROUTER_BIAS_MAX, v * ROUTER_LEARN.perVote));
    if (k === 'none' || k === 'red_flag' || Math.abs(b) < 1e-6) out.delete(k);
    else out.set(k, b);
  }
  return out;
}

/** The person's rated or acted-on answers with their taps (empty when the tables are not there yet). */
export async function readRouterUses(sql: Sql, scope: string, now = Date.now()): Promise<RouterUse[]> {
  try {
    const since = now - ROUTER_LEARN.fadeDays * DAY;
    const rows = await sql.all<{ answer_at: number; route: string | null; verdict: string | null }>('SELECT answer_at, route, verdict FROM sh_answer WHERE scope = ? AND answer_at >= ?', scope, since);
    const taps = await sql.all<{ answer_at: number; target: string }>('SELECT answer_at, target FROM sh_answer_tap WHERE scope = ? AND at >= ?', scope, since);
    const by = new Map<number, string[]>();
    for (const t of taps) (by.get(t.answer_at) ?? by.set(t.answer_at, []).get(t.answer_at)!).push(t.target);
    return rows.map((r) => ({ route: r.route, verdict: r.verdict, at: r.answer_at, taps: by.get(r.answer_at) ?? [] }));
  } catch {
    return [];
  }
}

const cache = new Map<string, { at: number; bias: Map<string, number> }>();
const running = new Set<string>();

/** Work the nudge out again for one person (after a rating or a tap, or when it is stale). */
export async function refreshRouterBias(sql: Sql, scope: string, now = Date.now()): Promise<Map<string, number>> {
  const bias = routerBias(await readRouterUses(sql, scope, now), now);
  cache.set(scope, { at: now, bias });
  return bias;
}

/** "Forget what the app learned": the cached nudge goes (the answer tables are cleared by the graph side). */
export function forgetRouterBias(scope: string): void {
  cache.delete(scope);
}

/**
 * Turn the nudge on: routeQuestion reads the active person's cached nudge (never waits) and, when it is older than
 * a couple of minutes, works it out again behind. Called once by the app (health-graph/learn.ts).
 */
export function startRouterLearning(sqlOf: () => Sql | null, scopeOf: () => string | null): void {
  setRouterBiasSource(() => {
    const scope = scopeOf();
    if (!scope) return null;
    const c = cache.get(scope);
    if ((!c || Date.now() - c.at > ROUTER_LEARN.staleMs) && !running.has(scope)) {
      const sql = sqlOf();
      if (sql) {
        running.add(scope);
        void refreshRouterBias(sql, scope)
          .catch(() => {})
          .finally(() => running.delete(scope));
      }
    }
    return c?.bias ?? null;
  });
}
