/**
 * Loop 10 (self-learn.ts): what the person says about an AI answer, and what they did after it, on this phone.
 *
 *   sh_answer      one row per answer they rated or acted on: kind of question (self-learn questionKind), the router's
 *                  pick, the model that answered, the records it cited, and the label: 'helpful', 'wrong' ("Not right",
 *                  with an optional "What was wrong?") or 'correction' (typed in chat right after it: "no, I stopped that").
 *                  acted_at: a button in the answer was tapped and the matching next step was later marked Done.
 *   sh_answer_tap  which buttons in an answer were tapped (a screen, and the promise it serves).
 *
 * Search learns from it (learnedOrder): records cited in good answers come a little higher in later searches, records
 * cited in wrong ones lower, fading to nothing over 90 days. A fact said in "What was wrong?" goes to the "I noticed"
 * inbox (never saved silently); this file keeps only the label. Erased with the person (dropSelfLearn).
 */
import type { Sql } from '@/lib/pocket-graph/core/sql';

import { checkCareful, ensureSelfLearn, questionKind } from './self-learn';

const DAY = 86_400_000;
export type Verdict = 'helpful' | 'wrong' | 'correction';
export type AnswerMeta = { answerAt: number; question: string; route?: string | null; model?: string | null; refs: readonly string[] };

/** The answer's row (made once, the first time it is rated or a button in it is tapped). */
async function keepAnswer(sql: Sql, scope: string, a: AnswerMeta): Promise<void> {
  await ensureSelfLearn(sql);
  const refs = JSON.stringify([...new Set(a.refs.filter(Boolean))].slice(0, 40));
  await sql.run(
    'INSERT INTO sh_answer (scope, answer_at, kind, route, model, refs) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(scope, answer_at) DO UPDATE SET refs = excluded.refs, model = COALESCE(excluded.model, model), route = COALESCE(excluded.route, route)',
    scope,
    a.answerAt,
    questionKind(a.question),
    a.route ?? null,
    a.model ?? null,
    refs,
  );
}

/**
 * "Helpful", "Not right" or a correction on one answer (null takes the label back). Returns whether this kind of
 * question now gets the careful rule (checkCareful writes it down for the screen).
 */
export async function rateAnswer(sql: Sql, scope: string, a: AnswerMeta, verdict: Verdict | null, note: string | null = null, now = Date.now()): Promise<{ careful: boolean }> {
  await keepAnswer(sql, scope, a);
  const clean = note?.trim().slice(0, 300) || null;
  await sql.run('UPDATE sh_answer SET verdict = ?, note = ?, verdict_at = ? WHERE scope = ? AND answer_at = ?', verdict, verdict ? clean : null, verdict ? now : null, scope, a.answerAt);
  return { careful: verdict && verdict !== 'helpful' ? await checkCareful(sql, scope, questionKind(a.question), now) : false };
}

/** The label already on an answer (to show the chosen button again). */
export async function verdictOf(sql: Sql, scope: string, answerAt: number): Promise<Verdict | null> {
  await ensureSelfLearn(sql);
  const [r] = await sql.all<{ verdict: Verdict | null }>('SELECT verdict FROM sh_answer WHERE scope = ? AND answer_at = ?', scope, answerAt);
  return r?.verdict ?? null;
}

/** The promise a screen serves, for matching a tap to a next step (route words; the feature's own promise wins). */
export function promiseOfRoute(route: string): 'doctor' | 'medicine' | 'labs' | null {
  const r = route.toLowerCase();
  if (/lab|result|test|blood/.test(r)) return 'labs';
  if (/cheaper|refill|medicine|medication|pill|pharmac|rx|price|took|label|interaction/.test(r)) return 'medicine';
  if (/doctor|triage|tele|visit|care|clinic|nearby|call/.test(r)) return 'doctor';
  return null;
}
/** A screen's path without its query ("/tools/cheaper?q=x" → "/tools/cheaper"). */
export const routeBase = (route: string) => route.split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase();

/** A button in an answer was tapped (a screen it offered). */
export async function noteTap(sql: Sql, scope: string, a: AnswerMeta, target: { route: string; promise?: string | null }, now = Date.now()): Promise<void> {
  await keepAnswer(sql, scope, a);
  const route = routeBase(target.route);
  if (!route) return;
  await sql.run(
    'INSERT INTO sh_answer_tap (scope, answer_at, target, promise, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(scope, answer_at, target) DO UPDATE SET at = excluded.at',
    scope,
    a.answerAt,
    route,
    target.promise ?? promiseOfRoute(route),
    now,
  );
}

/** A tap counts toward a next step marked Done within this many days. */
export const ACT_DAYS = 14;
/**
 * A next step was marked Done: the answers whose button led there (same screen, or the same promise) in the last 14
 * days count as positives for their kind of question. Returns how many answers it marked.
 */
export async function noteStepDone(sql: Sql, scope: string, step: { route?: string | null; promise?: string | null }, now = Date.now()): Promise<number> {
  await ensureSelfLearn(sql);
  const route = step.route ? routeBase(step.route) : '';
  const promise = step.promise ?? (route ? promiseOfRoute(route) : null);
  if (!route && !promise) return 0;
  const taps = await sql.all<{ answer_at: number; target: string; promise: string | null }>('SELECT answer_at, target, promise FROM sh_answer_tap WHERE scope = ? AND done_at IS NULL AND at >= ?', scope, now - ACT_DAYS * DAY);
  const hit = taps.filter((t) => (route && t.target === route) || (promise && t.promise === promise));
  for (const t of hit) await sql.run('UPDATE sh_answer_tap SET done_at = ? WHERE scope = ? AND answer_at = ? AND target = ?', now, scope, t.answer_at, t.target);
  const answers = [...new Set(hit.map((t) => t.answer_at))];
  for (const at of answers) await sql.run('UPDATE sh_answer SET acted_at = ? WHERE scope = ? AND answer_at = ? AND acted_at IS NULL', now, scope, at);
  return answers.length;
}

// ---------- search learns ----------

/** Boosts fade to nothing over this many days. */
export const FADE_DAYS = 90;
export const BOOST = { helpful: 1, acted: 1, wrong: -1.5, max: 3 };
export type FeedbackRow = { refs: string; verdict: Verdict | null; verdict_at: number | null; acted_at: number | null };

/** Per record ref, how much the person's labels lift (+) or lower (−) it (pure): fading linearly to 0 over 90 days, ±3 at most. */
export function feedbackBoosts(rows: readonly FeedbackRow[], now = Date.now()): Map<string, number> {
  const w = (t: number | null) => (t == null ? 0 : Math.max(0, 1 - (now - t) / (FADE_DAYS * DAY)));
  const out = new Map<string, number>();
  for (const r of rows) {
    let refs: string[] = [];
    try {
      refs = JSON.parse(r.refs) as string[];
    } catch {
      continue;
    }
    const bad = r.verdict === 'wrong' || r.verdict === 'correction';
    const v = (r.verdict === 'helpful' ? BOOST.helpful * w(r.verdict_at) : bad ? BOOST.wrong * w(r.verdict_at) : 0) + (!bad ? BOOST.acted * w(r.acted_at) : 0);
    if (!v) continue;
    for (const ref of refs) out.set(ref, (out.get(ref) ?? 0) + v);
  }
  for (const [k, v] of out) out.set(k, Math.max(-BOOST.max, Math.min(BOOST.max, v)));
  return out;
}
export async function readBoosts(sql: Sql, scope: string, now = Date.now()): Promise<Map<string, number>> {
  await ensureSelfLearn(sql);
  const rows = await sql.all<FeedbackRow>('SELECT refs, verdict, verdict_at, acted_at FROM sh_answer WHERE scope = ? AND (verdict IS NOT NULL OR acted_at IS NOT NULL) AND COALESCE(verdict_at, acted_at) >= ?', scope, now - FADE_DAYS * DAY);
  return feedbackBoosts(rows, now);
}

/**
 * The search's hits in the learned order (pure): the on-phone model's order first when it gave one (rerankSearch, by
 * node id `r:<ref>`), then each record moved up two places per point of boost (down for a penalty). Ties keep today's order.
 */
export function learnedOrder<T extends { source: string }>(hits: readonly T[], o: { order?: readonly string[] | null; boosts?: ReadonlyMap<string, number> | null }): T[] {
  const pos = new Map((o.order ?? []).map((id, i) => [id.replace(/^[rs]:/, ''), i]));
  const firsts = new Map<string, number>();
  hits.forEach((h, i) => (firsts.has(h.source) ? undefined : firsts.set(h.source, i)));
  const base = (h: T, i: number) => (pos.size ? (pos.get(h.source) ?? pos.size + (firsts.get(h.source) ?? i)) : i);
  return hits
    .map((h, i) => ({ h, i, k: base(h, i) - 2 * (o.boosts?.get(h.source) ?? 0) }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((x) => x.h);
}

// ---------- corrections typed in chat ----------

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
/** Says the answer was wrong, in so many words (en/es/ht). */
const WRONG =
  /\b(that'?s|that is|this is|it'?s|you'?re|you are) (wrong|not right|not true|incorrect|not correct|mistaken|outdated|out of date)\b|\b(wrong|incorrect|not right)( answer| info(rmation)?)?[.!]*$|^(no|nope|nah)[,.!]* (that'?s|it'?s|it was|you'?re|not|wrong|never)\b|\bnot anymore\b|\b(eso|esto) (esta mal|no es (cierto|verdad|correcto)|es incorrecto)\b|\b(esta|estas) equivocad[oa]\b|^no[,.!]* (eso|nunca)\b|\bsa (a )?pa (vre|bon|korek)\b|\bou fe (yon )?ere\b|\bou twonpe\b|^non[,.!]* (m|mwen|sa)\b/;
/** A first-person change ("I stopped that", "dejé de tomarla", "m sispann"): a correction when it names what the answer said. */
const CHANGED = /\b(i (stopped|quit|no longer|don'?t take|do not take|am not taking|never (had|took|take))|i'?m (not|no longer) (on|taking)|deje (de|el|la)|ya no (tomo|la tomo|lo tomo)|nunca (tuve|tome)|m(wen)? (sispann|pa pran l anko|pa pran li anko|pa janm))\b/;

/** Is this message a correction of the answer right before it (pure)? */
export function isCorrection(said: string, prevAnswer: string): boolean {
  const s = fold(said);
  if (!s || s.length > 300 || !prevAnswer.trim()) return false;
  if (WRONG.test(s)) return true;
  if (!CHANGED.test(s)) return false;
  // "I stopped metformin" only corrects an answer that talked about metformin (or about "that" one).
  if (/\b(that|it|this one|those|eso|esa|ese|sa)\b/.test(s)) return true;
  // Compared by the first 5 letters, across languages and spellings ("metformina", "metfòmin" → metformin).
  const stems = new Set(fold(prevAnswer).replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter((w) => w.length >= 5).map((w) => w.slice(0, 5)));
  return s
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(' ')
    .some((w) => w.length >= 5 && stems.has(w.slice(0, 5)));
}
/** A correction typed within this long of the answer is about it. */
export const CORRECTION_MS = 15 * 60_000;

/** Counts for the screen: answers rated helpful, not right, and answers that led to a step they did (90 days). */
export async function feedbackCounts(sql: Sql, scope: string, now = Date.now()): Promise<{ helpful: number; wrong: number; acted: number }> {
  await ensureSelfLearn(sql);
  const [r] = await sql.all<{ helpful: number; wrong: number; acted: number }>(
    `SELECT SUM(CASE WHEN verdict = 'helpful' THEN 1 ELSE 0 END) AS helpful, SUM(CASE WHEN verdict IN ('wrong', 'correction') THEN 1 ELSE 0 END) AS wrong,
       SUM(CASE WHEN acted_at IS NOT NULL THEN 1 ELSE 0 END) AS acted FROM sh_answer WHERE scope = ? AND COALESCE(verdict_at, acted_at, answer_at) >= ?`,
    scope,
    now - FADE_DAYS * DAY,
  );
  return { helpful: Number(r?.helpful) || 0, wrong: Number(r?.wrong) || 0, acted: Number(r?.acted) || 0 };
}
