/**
 * Self-learning loops (docs/architecture "Gets smarter"): the app scores itself on what happens next and adjusts,
 * for this person, on this phone. Nothing here leaves the phone, nothing here changes a record (records change only
 * on the person's Yes), and every change it makes on its own is written to sh_learn_event and shown on the
 * "How well suggestions fit you" screen, where the person can undo it.
 *
 *   1. Forecast check: a forecast shown (lab_trajectory) is kept; when the next real result arrives it is scored
 *      (inside the range or not). A person whose results keep landing outside gets a wider range; three misses in
 *      three and that forecast is not shown to them again.
 *   2. Yes and no tune what is shown: a kind of suggestion they say yes to almost always is shown a little sooner.
 *   3. Switch-off: one they keep saying no to stops being shown to them (until they turn it back on).
 *   4. Their words: a question that found nothing, then a reworded one that found something, twice, teaches the
 *      app that their word means that thing ("plaquetas" → "platelets"); later questions are searched with both.
 *   5. Gaps: something asked about that is not in their records is counted; asked again, the answer offers how to add it.
 *   7. Missed numbers: answers whose cited numbers were not in their source are counted per kind of question; a kind
 *      that keeps missing gets a stricter copy-the-numbers rule in its prompt.
 *   8. Rollback: a newer model whose suggestions this person accepts clearly less often than the one before is
 *      switched off, and the phone goes back to the one before.
 *  10. Answers they rate (answer-feedback.ts): "Helpful", "Not right", a correction typed right after an answer, and
 *      an answer whose button led to a next step marked Done. Records cited in good answers rank higher in later
 *      searches, records cited in wrong ones lower (fading over 90 days); a kind of question with many "Not right"
 *      gets a stay-with-the-facts rule in its prompt (undoable on the screen).
 * (6, thinking at idle, is the model pass in learn.ts; 9, every training run, is the retrain gate in training/.)
 */
import type { Sql } from '@/lib/pocket-graph/core/sql';
import type { DecisionLike, HeadScore, LogRow } from '@/lib/pocket-graph/learn/score';
import { answerOf } from '@/lib/pocket-graph/learn/score';

const DAY = 86_400_000;

export const SELF_LEARN_DDL = `
CREATE TABLE IF NOT EXISTS sh_learn_forecast (
  scope TEXT NOT NULL, measure TEXT NOT NULL, made_day INTEGER NOT NULL, model TEXT NOT NULL,
  mean REAL NOT NULL, lo REAL NOT NULL, hi REAL NOT NULL,
  checked_day INTEGER, actual REAL, inside INTEGER,
  PRIMARY KEY (scope, measure, made_day)
);
CREATE TABLE IF NOT EXISTS sh_learn_word (
  scope TEXT NOT NULL, said TEXT NOT NULL, means TEXT NOT NULL, seen INTEGER NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (scope, said, means)
);
CREATE TABLE IF NOT EXISTS sh_learn_gap (
  scope TEXT NOT NULL, term TEXT NOT NULL, asked INTEGER NOT NULL, last_at INTEGER NOT NULL, filled_at INTEGER,
  PRIMARY KEY (scope, term)
);
CREATE TABLE IF NOT EXISTS sh_learn_miss (
  scope TEXT NOT NULL, kind TEXT NOT NULL, answers INTEGER NOT NULL, misses INTEGER NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (scope, kind)
);
CREATE TABLE IF NOT EXISTS sh_learn_event (
  scope TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL, at INTEGER NOT NULL, undone_at INTEGER,
  PRIMARY KEY (scope, kind, detail)
);
CREATE TABLE IF NOT EXISTS sh_answer (
  scope TEXT NOT NULL, answer_at INTEGER NOT NULL, kind TEXT NOT NULL, route TEXT, model TEXT, refs TEXT NOT NULL,
  verdict TEXT, note TEXT, verdict_at INTEGER, acted_at INTEGER,
  PRIMARY KEY (scope, answer_at)
);
CREATE TABLE IF NOT EXISTS sh_answer_tap (
  scope TEXT NOT NULL, answer_at INTEGER NOT NULL, target TEXT NOT NULL, promise TEXT, at INTEGER NOT NULL, done_at INTEGER,
  PRIMARY KEY (scope, answer_at, target)
);
`;
export const SELF_LEARN_TABLES = ['sh_learn_forecast', 'sh_learn_word', 'sh_learn_gap', 'sh_learn_miss', 'sh_learn_event', 'sh_answer', 'sh_answer_tap'] as const;

const made = new WeakSet<Sql>();
export async function ensureSelfLearn(sql: Sql): Promise<void> {
  if (made.has(sql)) return;
  await sql.exec(SELF_LEARN_DDL);
  made.add(sql);
}

/** Forget everything these loops learned about one person (their records are erased, or they ask). */
export async function dropSelfLearn(sql: Sql, scope: string): Promise<void> {
  await ensureSelfLearn(sql);
  for (const t of SELF_LEARN_TABLES) await sql.run(`DELETE FROM ${t} WHERE scope = ?`, scope);
}

/** What the app changed on its own, for the screen (newest first), and the person's undo. */
export type LearnEvent = { kind: 'muted' | 'easier' | 'forecast_wider' | 'forecast_off' | 'word' | 'rollback' | 'stricter' | 'careful'; detail: string; at: number; undone: boolean };
export async function noteEvent(sql: Sql, scope: string, kind: LearnEvent['kind'], detail: string, at = Date.now()): Promise<boolean> {
  const had = await sql.all<{ at: number }>('SELECT at FROM sh_learn_event WHERE scope = ? AND kind = ? AND detail = ?', scope, kind, detail);
  if (had.length) return false;
  await sql.run('INSERT INTO sh_learn_event (scope, kind, detail, at) VALUES (?, ?, ?, ?)', scope, kind, detail, at);
  return true;
}
export async function learnEvents(sql: Sql, scope: string): Promise<LearnEvent[]> {
  await ensureSelfLearn(sql);
  const rows = await sql.all<{ kind: LearnEvent['kind']; detail: string; at: number; undone_at: number | null }>('SELECT kind, detail, at, undone_at FROM sh_learn_event WHERE scope = ? ORDER BY at DESC', scope);
  return rows.map((r) => ({ kind: r.kind, detail: r.detail, at: r.at, undone: r.undone_at != null }));
}
/** The person said no to one change the app made on its own: a switched-off suggestion shows again, a learned word is forgotten. */
export async function undoLearnEvent(sql: Sql, scope: string, kind: LearnEvent['kind'], detail: string, at = Date.now()): Promise<void> {
  await ensureSelfLearn(sql);
  await sql.run('UPDATE sh_learn_event SET undone_at = ? WHERE scope = ? AND kind = ? AND detail = ?', at, scope, kind, detail);
  if (kind === 'word') {
    const [said, means] = detail.split(' → ');
    await sql.run('DELETE FROM sh_learn_word WHERE scope = ? AND said = ? AND means = ?', scope, said, means);
  }
}
const undoneSet = async (sql: Sql, scope: string, kind: LearnEvent['kind']) =>
  new Set((await sql.all<{ detail: string }>('SELECT detail FROM sh_learn_event WHERE scope = ? AND kind = ? AND undone_at IS NOT NULL', scope, kind)).map((r) => r.detail));

// ---------- 1. forecast check ----------

export type Forecast = { measure: string; made_day: number; model: string; mean: number; lo: number; hi: number };
export type ForecastRow = Forecast & { checked_day: number | null; actual: number | null; inside: number | null };

/** Keep a forecast that was shown (one per measure and day). */
export async function noteForecast(sql: Sql, scope: string, f: Forecast): Promise<void> {
  await ensureSelfLearn(sql);
  await sql.run('INSERT OR IGNORE INTO sh_learn_forecast (scope, measure, made_day, model, mean, lo, hi) VALUES (?, ?, ?, ?, ?, ?, ?)', scope, f.measure, f.made_day, f.model, f.mean, f.lo, f.hi);
}

/**
 * Score open forecasts against the real results now saved (pure). For each result, the newest forecast made before
 * it is scored; older open ones for the same measure are closed unscored (the newer one replaced them).
 */
export function scoreForecasts(open: readonly ForecastRow[], values: Record<string, readonly (readonly [number, number])[]>): { f: ForecastRow; actual: number | null; day: number; inside: boolean | null }[] {
  const out: { f: ForecastRow; actual: number | null; day: number; inside: boolean | null }[] = [];
  const byM = new Map<string, ForecastRow[]>();
  for (const f of open) if (f.checked_day == null) byM.set(f.measure, [...(byM.get(f.measure) ?? []), f]);
  for (const [m, fs] of byM) {
    const vals = [...(values[m] ?? [])].sort((a, b) => a[0] - b[0]);
    const sorted = [...fs].sort((a, b) => a.made_day - b.made_day);
    for (const v of vals) {
      const before = sorted.filter((f) => f.made_day < v[0] && !out.some((o) => o.f === f));
      if (!before.length) continue;
      const last = before[before.length - 1];
      for (const f of before) out.push(f === last ? { f, actual: v[1], day: v[0], inside: v[1] >= f.lo && v[1] <= f.hi } : { f, actual: null, day: v[0], inside: null });
    }
  }
  return out;
}

/** How this person's forecasts have done, per measure (pure): wider when results keep landing outside; off after 3 of 3 outside. */
export function forecastCalibration(rows: readonly ForecastRow[]): Map<string, { n: number; inside: number; widen: number; off: boolean }> {
  const out = new Map<string, { n: number; inside: number; widen: number; off: boolean }>();
  for (const r of rows) {
    if (r.inside == null) continue;
    const c = out.get(r.measure) ?? { n: 0, inside: 0, widen: 1, off: false };
    c.n++;
    c.inside += r.inside ? 1 : 0;
    out.set(r.measure, c);
  }
  for (const c of out.values()) {
    const cover = c.inside / c.n;
    c.widen = c.n >= 2 && cover < 0.75 ? Math.min(2, 1 + (0.8 - cover)) : 1;
    c.off = c.n >= 3 && cover < 0.34;
  }
  return out;
}

/** Score what can be scored now, then this person's calibration for one measure (wider range or off). */
export async function checkForecasts(sql: Sql, scope: string, values: Record<string, readonly (readonly [number, number])[]>, measure: string): Promise<{ widen: number; off: boolean }> {
  await ensureSelfLearn(sql);
  const rows = await sql.all<ForecastRow>('SELECT measure, made_day, model, mean, lo, hi, checked_day, actual, inside FROM sh_learn_forecast WHERE scope = ?', scope);
  for (const s of scoreForecasts(rows, values)) {
    await sql.run('UPDATE sh_learn_forecast SET checked_day = ?, actual = ?, inside = ? WHERE scope = ? AND measure = ? AND made_day = ?', s.day, s.actual, s.inside == null ? null : s.inside ? 1 : 0, scope, s.f.measure, s.f.made_day);
    s.f.checked_day = s.day;
    s.f.actual = s.actual;
    s.f.inside = s.inside == null ? null : s.inside ? 1 : 0;
  }
  const c = forecastCalibration(rows).get(measure);
  if (!c) return { widen: 1, off: false };
  const undone = await undoneSet(sql, scope, 'forecast_off');
  if (c.off && !undone.has(measure)) {
    await noteEvent(sql, scope, 'forecast_off', measure);
    return { widen: c.widen, off: true };
  }
  if (c.widen > 1) await noteEvent(sql, scope, 'forecast_wider', measure);
  return { widen: c.widen, off: false };
}

// ---------- 2 + 3. yes and no tune what is shown ----------

export type Tune = { muted: Set<string>; easier: Set<string> };
export const tuneKey = (head: string, item: string | null) => `${head}|${item ?? ''}`;
/** Below this share of yes, after enough no's, a suggestion stops; at or above EASY_YES it is shown a little sooner. */
export const MUTE = { itemNo: 3, headNo: 6, maxYes: 0.25 };
export const EASY = { yes: 4, minShare: 0.8, factor: 0.85 };

/** What this person's answers say to show less or more of (pure, from the 90-day scoreboard). */
export function personalTune(board: readonly HeadScore[], undone: ReadonlySet<string> = new Set()): Tune {
  const muted = new Set<string>();
  const easier = new Set<string>();
  const look = (key: string, s: { accepted: number; rejected: number; accuracy: number | null }, minNo: number) => {
    if (s.rejected >= minNo && (s.accuracy ?? 0) <= MUTE.maxYes && !undone.has(key)) muted.add(key);
    else if (s.accepted >= EASY.yes && (s.accuracy ?? 0) >= EASY.minShare) easier.add(key);
  };
  for (const h of board) {
    look(tuneKey(h.head, null), h, MUTE.headNo);
    for (const it of h.items) look(tuneKey(h.head, it.item), it, MUTE.itemNo);
  }
  return { muted, easier };
}
export const isMuted = (t: Tune | null | undefined, head: string, item: string | null) => !!t && (t.muted.has(tuneKey(head, null)) || (item != null && t.muted.has(tuneKey(head, item))));
export const thresholdFactor = (t: Tune | null | undefined, head: string, item: string | null) => (t && (t.easier.has(tuneKey(head, item)) || t.easier.has(tuneKey(head, null))) ? EASY.factor : 1);

/** The tune for one person, with each new switch-off or easier step written down for the screen. */
export async function loadTune(sql: Sql, scope: string, board: readonly HeadScore[]): Promise<Tune> {
  await ensureSelfLearn(sql);
  const t = personalTune(board, await undoneSet(sql, scope, 'muted'));
  for (const k of t.muted) await noteEvent(sql, scope, 'muted', k);
  for (const k of t.easier) await noteEvent(sql, scope, 'easier', k);
  return t;
}

// ---------- 8. rollback of a model they like less ----------

export type ModelRate = { model: string; yes: number; no: number; first: number };
/** Yes and no per model version (pure): the log's answers and the review-list decisions that name their model. */
export function modelRates(log: readonly LogRow[], decisions: readonly DecisionLike[]): ModelRate[] {
  const m = new Map<string, ModelRate>();
  const get = (model: string, at: number) => {
    let r = m.get(model);
    if (!r) m.set(model, (r = { model, yes: 0, no: 0, first: at }));
    r.first = Math.min(r.first, at);
    return r;
  };
  for (const l of log) {
    const r = get(l.model, l.at);
    if (l.kind === 'yes') r.yes++;
    else if (l.kind === 'no') r.no++;
  }
  for (const d of decisions) {
    if (d.undone_at != null || !d.payload) continue;
    let p: { model?: unknown; head?: unknown } = {};
    try {
      p = JSON.parse(d.payload) as typeof p;
    } catch {
      continue;
    }
    if (typeof p.model !== 'string' || typeof p.head !== 'string') continue;
    const a = answerOf(p.head, d.kind);
    const r = get(p.model, d.made_at);
    if (a === 'yes') r.yes++;
    else if (a === 'no') r.no++;
  }
  return [...m.values()];
}
export const ROLLBACK = { minAnswers: 12, drop: 0.2 };
/** Should the running model go (pure)? Only against a model they used before it, both with enough answers. */
export function rollbackReason(rates: readonly ModelRate[], current: string): { from: string; to: string; now: number; before: number } | null {
  const cur = rates.find((r) => r.model === current);
  if (!cur || cur.yes + cur.no < ROLLBACK.minAnswers) return null;
  const share = (r: ModelRate) => r.yes / (r.yes + r.no);
  const before = rates.filter((r) => r.model !== current && r.first < cur.first && r.yes + r.no >= ROLLBACK.minAnswers).sort((a, b) => share(b) - share(a))[0];
  if (!before || share(cur) > share(before) - ROLLBACK.drop) return null;
  return { from: current, to: before.model, now: share(cur), before: share(before) };
}
export async function readModelRates(sql: Sql, scope: string, days = 180): Promise<ModelRate[]> {
  const since = Date.now() - days * DAY;
  const log = await sql.all<LogRow>('SELECT model, head, item, key, kind, at FROM pg_learn_log WHERE scope = ? AND at >= ?', scope, since).catch(() => [] as LogRow[]);
  const ds = await sql.all<DecisionLike>(`SELECT kind, payload, made_at, undone_at FROM pg_decisions WHERE scope = ? AND made_at >= ? AND payload LIKE '%"model"%'`, scope, since).catch(() => [] as DecisionLike[]);
  return modelRates(log, ds);
}
/** The person turned this model back on after an automatic rollback: it is never rolled back again on its own. */
export async function rollbackRefused(sql: Sql, scope: string, from: string): Promise<boolean> {
  await ensureSelfLearn(sql);
  const rows = await sql.all<{ detail: string }>("SELECT detail FROM sh_learn_event WHERE scope = ? AND kind = 'rollback' AND undone_at IS NOT NULL", scope);
  return rows.some((r) => r.detail.split(' → ')[0] === from);
}
export async function noteRollback(sql: Sql, scope: string, r: { from: string; to: string }): Promise<void> {
  await ensureSelfLearn(sql);
  await noteEvent(sql, scope, 'rollback', `${r.from} → ${r.to}`);
}

// ---------- 4 + 5. their words, and what they ask about that is not saved ----------

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const hasWord = (text: string, w: string) => ` ${plain(text)} `.includes(` ${plain(w)} `);
/** A learned word is used once the same pair was seen twice (one retyped question is not proof). */
export const WORD_SEEN = 2;
const WINDOW = 3 * 60_000;
const lastAsk = new Map<string, { at: number; missing: string[] }>();

/** Testing: forget the last question in memory. */
export function forgetLastAsk(): void {
  lastAsk.clear();
}

/**
 * One question asked: what it could not find (search `missing`) and the first thing it did find. Counts the gaps,
 * marks a gap filled when it is found later, and learns a word when a question that found nothing is followed
 * within three minutes by a reworded one that found something.
 */
export async function noteAsk(sql: Sql, scope: string, a: { question: string; missing: readonly string[]; found: string | null; sensitive?: (s: string) => boolean }, now = Date.now()): Promise<void> {
  await ensureSelfLearn(sql);
  const missing = [...new Set(a.missing.map(plain).filter((m) => m.length >= 3 && !a.sensitive?.(m)))];
  for (const m of missing)
    await sql.run('INSERT INTO sh_learn_gap (scope, term, asked, last_at) VALUES (?, ?, 1, ?) ON CONFLICT(scope, term) DO UPDATE SET asked = asked + 1, last_at = excluded.last_at, filled_at = NULL', scope, m, now);
  const found = a.found ? plain(a.found) : '';
  if (found && !missing.length) {
    const gaps = await sql.all<{ term: string }>('SELECT term FROM sh_learn_gap WHERE scope = ? AND filled_at IS NULL', scope);
    for (const g of gaps) if (hasWord(a.question, g.term)) await sql.run('UPDATE sh_learn_gap SET filled_at = ? WHERE scope = ? AND term = ?', now, scope, g.term);
    const prev = lastAsk.get(scope);
    if (prev && now - prev.at <= WINDOW && !a.sensitive?.(found))
      for (const said of prev.missing) {
        if (hasWord(a.question, said) || said === found || found.split(' ').includes(said)) continue;
        await sql.run('INSERT INTO sh_learn_word (scope, said, means, seen, at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(scope, said, means) DO UPDATE SET seen = seen + 1, at = excluded.at', scope, said, found, now);
        const [w] = await sql.all<{ seen: number }>('SELECT seen FROM sh_learn_word WHERE scope = ? AND said = ? AND means = ?', scope, said, found);
        if ((w?.seen ?? 0) >= WORD_SEEN) await noteEvent(sql, scope, 'word', `${said} → ${found}`, now);
      }
  }
  lastAsk.set(scope, { at: now, missing });
}

/** Their learned words (said → means), once seen often enough and not undone. */
export async function learnedWords(sql: Sql, scope: string): Promise<Map<string, string>> {
  await ensureSelfLearn(sql);
  const rows = await sql.all<{ said: string; means: string }>('SELECT said, means FROM sh_learn_word WHERE scope = ? AND seen >= ? ORDER BY seen DESC, at DESC', scope, WORD_SEEN);
  const out = new Map<string, string>();
  for (const r of rows) if (!out.has(r.said)) out.set(r.said, r.means);
  return out;
}
/** The question with what their words mean added for the search ("mis plaquetas" + "platelets"); the same text if none. */
export function withLearnedWords(question: string, words: ReadonlyMap<string, string>): string {
  const add = [...words].filter(([said, means]) => hasWord(question, said) && !hasWord(question, means)).map(([, means]) => means);
  return add.length ? `${question}\n${add.join(' ')}` : question;
}

/** Terms asked about before, still not found, that this question asks about again: the answer offers how to add them. */
export async function repeatGaps(sql: Sql, scope: string, missing: readonly string[]): Promise<string[]> {
  await ensureSelfLearn(sql);
  const out: string[] = [];
  for (const m of new Set(missing.map(plain))) {
    const [g] = await sql.all<{ asked: number }>('SELECT asked FROM sh_learn_gap WHERE scope = ? AND term = ? AND filled_at IS NULL', scope, m);
    if ((g?.asked ?? 0) >= 1) out.push(m);
  }
  return out;
}
export const gapLine = (terms: readonly string[]) =>
  terms.length
    ? `They asked about ${terms.map((t) => `"${t}"`).join(', ')} before, and it was not in their records then either. In one short sentence at the end, offer how to add it so the app can answer next time: a photo of the label, report or letter, or typing it in.`
    : '';
/** What they asked about most that is not saved (for the screen and for "next question" ideas). */
export async function topGaps(sql: Sql, scope: string, max = 5): Promise<{ term: string; asked: number }[]> {
  await ensureSelfLearn(sql);
  return sql.all<{ term: string; asked: number }>('SELECT term, asked FROM sh_learn_gap WHERE scope = ? AND filled_at IS NULL ORDER BY asked DESC, last_at DESC LIMIT ?', scope, max);
}

// ---------- 7. numbers the answer got wrong ----------

/** The kind of question, coarse (pure): the same kind keeps the same prompt rules. */
export function questionKind(q: string): string {
  const t = plain(q);
  if (/\b(take|taking|tomo|tomando|pran|medicine|medication|medicina|medicamento|pill|pills|dose|dosis|refill|mg)\b/.test(t)) return 'medicine';
  if (/\b(lab|labs|test|tests|result|results|resultado|a1c|cholesterol|colesterol|glucose|platelet|platelets|wbc|kidney|egfr|range|rango|level|nivel)\b/.test(t)) return 'lab';
  if (/\b(pressure|presion|tansyon|weight|peso|pulse|heart rate|oxygen|temperature|reading|readings)\b/.test(t)) return 'reading';
  if (/\b(visit|appointment|cita|doctor|dr|clinic|clinica|hospital)\b/.test(t)) return 'visit';
  if (/\b(cost|price|precio|pay|paid|owe|bill|insurance|seguro)\b/.test(t)) return 'money';
  return 'other';
}
export const STRICT = { minMisses: 3, share: 0.3 };
/** One answer checked: how many cited sentences had numbers not in what they cite. */
export async function noteCiteCheck(sql: Sql, scope: string, question: string, missed: number, now = Date.now()): Promise<void> {
  await ensureSelfLearn(sql);
  const kind = questionKind(question);
  await sql.run('INSERT INTO sh_learn_miss (scope, kind, answers, misses, at) VALUES (?, ?, 1, ?, ?) ON CONFLICT(scope, kind) DO UPDATE SET answers = answers + 1, misses = misses + excluded.misses, at = excluded.at', scope, kind, missed > 0 ? 1 : 0, now);
  const [r] = await sql.all<{ answers: number; misses: number }>('SELECT answers, misses FROM sh_learn_miss WHERE scope = ? AND kind = ?', scope, kind);
  if (r && r.misses >= STRICT.minMisses && r.misses / r.answers >= STRICT.share) await noteEvent(sql, scope, 'stricter', kind, now);
}
/** The stricter rule for a kind of question that keeps getting numbers wrong; '' otherwise. */
export async function stricterLine(sql: Sql, scope: string, question: string): Promise<string> {
  await ensureSelfLearn(sql);
  const kind = questionKind(question);
  const [r] = await sql.all<{ answers: number; misses: number }>('SELECT answers, misses FROM sh_learn_miss WHERE scope = ? AND kind = ?', scope, kind);
  if (!r || r.misses < STRICT.minMisses || r.misses / r.answers < STRICT.share) return '';
  if ((await undoneSet(sql, scope, 'stricter')).has(kind)) return '';
  return 'Past answers to questions like this one copied some numbers wrong. Copy every number and date exactly as written in the [n] line you cite, and cite a number only from its own line.';
}
/** Counts only, for a bug report the person chooses to send: kind, answers, misses. Never a number from their records. */
export async function missCounts(sql: Sql, scope: string): Promise<{ kind: string; answers: number; misses: number }[]> {
  await ensureSelfLearn(sql);
  return sql.all('SELECT kind, answers, misses FROM sh_learn_miss WHERE scope = ? ORDER BY kind', scope);
}

// ---------- 10. answers they said were not right ----------

/** A kind of question with at least this many "Not right" (or corrections) in 90 days, at this share, gets the careful rule. */
export const CAREFUL = { minWrong: 3, share: 0.4, days: 90 };
/** Per kind of question in the last 90 days: answers they said helped (or that led to a step they did) and ones they said were wrong. */
export async function answerRates(sql: Sql, scope: string, now = Date.now()): Promise<Map<string, { good: number; wrong: number }>> {
  await ensureSelfLearn(sql);
  const rows = await sql.all<{ kind: string; good: number; wrong: number }>(
    `SELECT kind,
       SUM(CASE WHEN verdict = 'helpful' OR (verdict IS NULL AND acted_at IS NOT NULL) THEN 1 ELSE 0 END) AS good,
       SUM(CASE WHEN verdict IN ('wrong', 'correction') THEN 1 ELSE 0 END) AS wrong
     FROM sh_answer WHERE scope = ? AND COALESCE(verdict_at, acted_at, answer_at) >= ? GROUP BY kind`,
    scope,
    now - CAREFUL.days * DAY,
  );
  return new Map(rows.map((r) => [r.kind, { good: Number(r.good) || 0, wrong: Number(r.wrong) || 0 }]));
}
const isCareful = (r: { good: number; wrong: number } | undefined) => !!r && r.wrong >= CAREFUL.minWrong && r.wrong / (r.good + r.wrong) >= CAREFUL.share;
/** After a rating: a kind that keeps being "Not right" is written down for the screen (once). True when it is on now. */
export async function checkCareful(sql: Sql, scope: string, kind: string, now = Date.now()): Promise<boolean> {
  const on = isCareful((await answerRates(sql, scope, now)).get(kind));
  if (on) await noteEvent(sql, scope, 'careful', kind, now);
  return on;
}
/** The stay-with-the-facts rule for a kind of question people keep saying was answered wrong; '' otherwise or after Undo. */
export async function carefulLine(sql: Sql, scope: string, question: string, now = Date.now()): Promise<string> {
  const kind = questionKind(question);
  if (!isCareful((await answerRates(sql, scope, now)).get(kind))) return '';
  if ((await undoneSet(sql, scope, 'careful')).has(kind)) return '';
  return 'They said several past answers to questions like this one were not right. Answer only from the numbered facts; when the facts do not say, say so plainly and do not guess. If a fact may be out of date (a medicine they may have stopped), say how to fix it in their records.';
}
