/**
 * The build-50 graph model, health side (docs/architecture/gnn-build-50.md §7b safety gates, §8 where it shows up).
 *
 * The generic runtime (`@/lib/pocket-graph/learn`) scores; this file decides what may be said and how:
 * - which nodes the model never sees (anything sensitive: HIV, STI, pregnancy, drug screens, genetic, mental health),
 * - which links it may suggest (§7b rules 1-11), in which words (templates with slots, never model text),
 * - the prediction heads, each behind a gate: risk heads are never numbers, only "worth asking your doctor about…"
 *   or "a primary care visit could help"; medicine outputs never say stop or switch; side effects say "ask your
 *   doctor or pharmacist if it could be related"; where-to-go never overrides the emergency rules.
 *
 * Every function returns null when there is no model file on this phone (the app runs fine without one), or when
 * the model lacks that head. Thresholds come from the model file's header. Nothing here sends anything anywhere;
 * nothing here writes the graph (answers are decisions the person taps).
 *
 * The phone parts (database, model file) are loaded lazily, so bun self-tests can pass their own (`setLearnSource`).
 */
import { healthPrior } from '@/lib/health-graph/treats-prior';
import type { ReviewItem } from '@/lib/graph-tools/types';
import type { DecisionBody } from '@/lib/pocket-graph/core/decisions';
import type { Sql } from '@/lib/pocket-graph/core/sql';
import { baseline, type BaselineOpts, type Reading } from '@/lib/pocket-graph/learn/baseline';
import { fold, todayOf, type LNode, type ModelInput } from '@/lib/pocket-graph/learn/features';
import { GraphLearner } from '@/lib/pocket-graph/learn/infer';
import { modelVersion, type HeadSpec, type LearnedSuggestion, type Weights } from '@/lib/pocket-graph/learn/types';
import type { HeadRow } from '@/lib/pocket-graph/learn/heads';
import { noteLog, readScoreboard, type HeadScore } from '@/lib/pocket-graph/learn/score';
import { dropLearn } from '@/lib/pocket-graph/learn/ddl';
import { headKey, type LogAnswer } from '@/lib/pocket-graph/learn/personal';
import { HeadFacts, measureOf, type PersonInfo } from './learn-facts';
import { effectFits, forecastFits, isSupply, labFits, questionFits, routineCondition, stepFits, tooSoon, usefulRange, type RulePerson } from './learn-rules';
import { checkModel, pickModel, type ModelCandidate, type ModelRejection } from '@/lib/pocket-graph/learn/select';
import { checkInItem } from '@/lib/profile-checkin';
import { forgetRouterBias, startRouterLearning } from '@/lib/router/learn';
import { isSensitiveName } from '@/lib/sensitive';
import { checkForecasts, ensureSelfLearn, isMuted, learnEvents, loadTune, noteForecast, noteRollback, readModelRates, rollbackReason, rollbackRefused, thresholdFactor, topGaps, undoLearnEvent, type LearnEvent, type Tune } from './self-learn';
import { feedbackCounts } from './answer-feedback';

// ---------------------------------------------------------------- the model file and the database

/** Where the model lives: the asset inside the app (or inside the latest over-the-air update), plus copies in Documents. */
export const MODEL_FILE = 'health-gnn-50.pgw';
export const MODEL_DIR = 'models';
/** The last model that loaded and checked out, kept so a broken newer file falls back to it. */
export const LAST_GOOD_FILE = 'last-good.pgw';
/** Which model versions the person (or a test) switched off: Documents/models/state.json (a setting, not health data). */
export const MODEL_STATE_FILE = 'state.json';
/** Only this model name runs on the phone. */
export const MODEL_NAME = 'health-gnn';

export type ModelSettings = { disabled: string[] };
type Source = {
  sql: () => Sql | null;
  models: () => Promise<ModelCandidate[]>;
  settings: () => Promise<ModelSettings>;
  saveSettings: (s: ModelSettings) => Promise<void>;
  saveLastGood: (bytes: Uint8Array) => Promise<void>;
  model?: string;
  /** Gives the thread back during a pass (the phone waits for an idle moment; tests run straight through). */
  tick?: () => Promise<void>;
  /** Saves vectors later, when the phone is idle. */
  saveLater?: (save: () => Promise<void>) => void;
};

let source: Source | null = null;
/**
 * Tests and tools: give the database and the model bytes directly (null model = no model file), or several
 * candidates (`models`, e.g. an updated file and the last good one) to exercise the version check.
 */
export function setLearnSource(s: { sql: Sql | null; model: Uint8Array | null; models?: ModelCandidate[] } | null): void {
  let settings: ModelSettings = { disabled: [] };
  const saved: { bytes: Uint8Array | null } = { bytes: null };
  source = s
    ? {
        sql: () => s.sql,
        models: async () => [...(s.models ?? [{ from: 'test', bytes: s.model }]), ...(saved.bytes ? [{ from: 'last good', bytes: saved.bytes }] : [])],
        settings: async () => settings,
        saveSettings: async (x) => {
          settings = x;
        },
        saveLastGood: async (b) => {
          saved.bytes = b;
        },
      }
    : null;
  reloadModel();
}

/** The phone: the app database; the model asset (embedded or from the latest update) and the copies in Documents. */
function phoneSource(): Source {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const F = () => require('expo-file-system') as typeof import('expo-file-system');
  const file = (name: string) => {
    const f = F();
    const dir = new f.Directory(f.Paths.document, MODEL_DIR);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    return new f.File(dir, name);
  };
  const read = async (name: string) => {
    try {
      const f = file(name);
      return f.exists ? new Uint8Array(await f.arrayBuffer()) : null;
    } catch {
      return null;
    }
  };
  return {
    model: MODEL_NAME,
    sql: () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return (require('@/lib/health-graph/runtime') as typeof import('@/lib/health-graph/runtime')).graphSql();
      } catch {
        return null;
      }
    },
    models: async () => {
      // The asset: expo-asset resolves it from the running bundle, so after an EAS Update it is the update's copy.
      let app: Uint8Array | null = null;
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const asset = (require('./learn-asset') as typeof import('./learn-asset')).BUNDLED_MODEL;
        if (asset != null) {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const { Asset } = require('expo-asset') as typeof import('expo-asset');
          const a = await Asset.fromModule(asset).downloadAsync();
          if (a.localUri) app = new Uint8Array(await new (F().File)(a.localUri).arrayBuffer());
        }
      } catch {
        app = null;
      }
      return [
        { from: 'app', bytes: app },
        { from: 'download', bytes: await read(MODEL_FILE) },
        { from: 'last good', bytes: await read(LAST_GOOD_FILE) },
      ];
    },
    settings: async () => {
      try {
        const f = file(MODEL_STATE_FILE);
        const j = f.exists ? (JSON.parse(await f.text()) as Partial<ModelSettings>) : {};
        return { disabled: Array.isArray(j.disabled) ? j.disabled.filter((x): x is string => typeof x === 'string') : [] };
      } catch {
        return { disabled: [] };
      }
    },
    saveSettings: async (x) => {
      try {
        await file(MODEL_STATE_FILE).write(JSON.stringify(x));
      } catch {
        /* a setting that could not be saved: the next load uses the old one */
      }
    },
    tick: idle,
    saveLater: saveWhenQuiet,
    saveLastGood: async (b) => {
      try {
        await file(LAST_GOOD_FILE).write(b); // a write cut short fails its checksum next time and is skipped
      } catch {
        /* keep running on the loaded model */
      }
    },
  };
}

/** The next moment with nothing to draw or answer; at most 100 ms away, so a busy screen slows a pass but never stops it. */
const idle = () => new Promise<void>((r) => (typeof requestIdleCallback === 'function' ? void requestIdleCallback(() => r(), { timeout: 100 }) : setTimeout(r, 0)));

let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** The vectors are written once changes stop for a few seconds (they only speed up the next start). */
function saveWhenQuiet(save: () => Promise<void>): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void idle()
      .then(save)
      .catch(() => {});
  }, 5000);
}

let loaded: Promise<Weights | null> | null = null;
let learner: GraphLearner | null = null;
let choice: { id: string; from: string; version: string; rejected: ModelRejection[] } | null = null;

/** Forget the loaded model, so the next call checks the files again (after a switch-off, a rollback or a test). */
export function reloadModel(): void {
  ready.clear();
  loaded = null;
  learner = null;
  choice = null;
}

/**
 * The loaded model, or null when there is none (or none is valid: never a crash). Picks the newest valid version
 * (SHA-256 checked, finite numbers, the right model) that is not switched off, among the app's asset, a downloaded
 * copy and the last good copy; then keeps it as the last good one.
 */
export function healthModel(): Promise<Weights | null> {
  if (!loaded) {
    const s = source ?? phoneSource();
    loaded = (async () => {
      const [cands, set] = await Promise.all([s.models(), s.settings()]);
      const { pick, rejected } = pickModel(cands, { disabled: new Set(set.disabled), model: s.model });
      choice = pick ? { id: pick.id, from: pick.from, version: modelVersion(pick.w.header), rejected } : { id: '', from: '', version: '', rejected };
      if (pick && pick.from !== 'last good') {
        const lastGood = cands.find((c) => c.from === 'last good')?.bytes;
        const lg = lastGood ? checkModel({ from: 'last good', bytes: lastGood }) : null;
        const lgSha = lg && 'ok' in lg ? lg.ok.sha : null;
        const bytes = cands.find((c) => c.from === pick.from)?.bytes;
        if (bytes && lgSha !== pick.sha) await s.saveLastGood(bytes);
      }
      return pick?.w ?? null;
    })().catch(() => null);
  }
  return loaded;
}

/** Which model is running and why the others were not (for settings and the scoreboard screen). */
export async function modelStatus(): Promise<{ id: string | null; from: string | null; version: string | null; disabled: string[]; rejected: ModelRejection[] }> {
  await healthModel();
  const set = await (source ?? phoneSource()).settings();
  return { id: choice?.id || null, from: choice?.from || null, version: choice?.version || null, disabled: set.disabled, rejected: choice?.rejected ?? [] };
}

/** Switch a model version off (`model@version`); the next load falls back to the newest other valid one. */
export async function disableModelVersion(id: string): Promise<void> {
  const s = source ?? phoneSource();
  const set = await s.settings();
  if (!set.disabled.includes(id)) await s.saveSettings({ disabled: [...set.disabled, id] });
  reloadModel();
}

/** Switch a model version back on. */
export async function enableModelVersion(id: string): Promise<void> {
  const s = source ?? phoneSource();
  const set = await s.settings();
  await s.saveSettings({ disabled: set.disabled.filter((x) => x !== id) });
  reloadModel();
}

/**
 * Roll back: switch off the running version, so the phone goes back to the one before it (the last good copy, or the
 * one inside the app). Returns the version now running, or null when none is left (the app works without a model).
 */
export async function rollbackModel(): Promise<string | null> {
  await healthModel();
  if (choice?.id) await disableModelVersion(choice.id);
  await healthModel();
  return choice?.id || null;
}

/** Back to the model inside the app: every downloaded or updated version switched off except the app's own asset. */
export async function revertToBundledModel(): Promise<string | null> {
  const s = source ?? phoneSource();
  const cands = await s.models();
  const ids = cands.filter((c) => c.from !== 'app').map((c) => checkModel(c)).flatMap((r) => ('ok' in r ? [r.ok.id] : []));
  const app = cands.find((c) => c.from === 'app');
  const appR = app ? checkModel(app) : null;
  const appId = appR && 'ok' in appR ? appR.ok.id : null;
  await s.saveSettings({ disabled: [...new Set(ids.filter((i) => i !== appId))] });
  reloadModel();
  await healthModel();
  return choice?.id || null;
}

/** The bytes of the model that would run now (the in-app speed check times loading them). Null without one. */
export async function currentModelBytes(): Promise<{ bytes: Uint8Array; id: string; from: string } | null> {
  const s = source ?? phoneSource();
  const [cands, set] = await Promise.all([s.models(), s.settings()]);
  const { pick } = pickModel(cands, { disabled: new Set(set.disabled), model: s.model });
  const bytes = pick ? cands.find((c) => c.from === pick.from)?.bytes : null;
  return pick && bytes ? { bytes, id: pick.id, from: pick.from } : null;
}

/** The running model's id (`model@version`), stored with every suggestion and answer. Null without a model. */
export async function modelId(): Promise<string | null> {
  const w = await healthModel();
  return w?.id ?? null;
}

/** The learner with the health gates, or null without a model or a database. */
export async function healthLearner(): Promise<GraphLearner | null> {
  const w = await healthModel();
  const src = source ?? phoneSource();
  const sql = src.sql();
  if (!w || !sql) return null;
  if (!learner || learner.w !== w) learner = new GraphLearner(w, { sql, today: realToday, hide: hiddenFromModel, rels: ALLOWED_RELS, sharedKinds: SHARED_KINDS, idSystem: 'npi', prior: healthPrior, allow: (s, x) => allowSuggestion(s, x), logLabel: modelLogLabel, tick: src.tick, saveLater: src.saveLater });
  return learner;
}

/**
 * A Yes / No in pg_learn_log about a "Check these" model row given outside the decisions flow (an inbox "Not right"
 * on a record the model linked): the row's own key, `model:link:a|rel|b` or `model:same:a|b`, as a label.
 */
export function modelLogLabel(r: LogAnswer): { head: 'link' | 'same'; rel: string; a_key: string; b_key: string } | null {
  const m = /^model:(link|same):(.+)$/.exec(r.key);
  if (!m) return null;
  const p = m[2].split('|');
  if (m[1] === 'link' && p.length === 3 && p[0] && p[2]) return { head: 'link', rel: p[1], a_key: p[0], b_key: p[2] };
  if (m[1] === 'same' && p.length === 2 && p[0] && p[1]) return { head: 'same', rel: '', a_key: p[0], b_key: p[1] };
  return null;
}

// The question router's per-person nudge (router/learn.ts) reads the answer tables in the same on-phone database.
startRouterLearning(
  () => (source ?? phoneSource()).sql(),
  () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return (require('@/lib/people') as typeof import('@/lib/people')).activeId();
    } catch {
      return null;
    }
  },
);

/** Today on this phone (local, like the dates records are saved with). Never the model file's own day: that is when it was trained. */
export function realToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- passes in the background, never behind a wait

type CheckItem = ReviewItem & { score: number };
/** The last finished "Check these" suggestions per person. */
const ready = new Map<string, CheckItem[]>();
type Pass = { timer: ReturnType<typeof setTimeout> | null; running: Promise<void> | null; again: boolean; answers: boolean };
const passes_ = new Map<string, Pass>();
const readySubs = new Set<(personId: string) => void>();

/** Hear when a person's model suggestions are ready or new (a screen then adds them to what it already shows). */
export function onModelReady(f: (personId: string) => void): () => void {
  readySubs.add(f);
  return () => void readySubs.delete(f);
}

/**
 * Bring the model up to date with the person's graph, in the background: after a quiet moment, at idle, a few
 * milliseconds at a time. Calls close together become one pass. `answers`: also refit what their Yes and No taught.
 * Nothing waits for it: until it ends, everything reads the last finished vectors.
 */
export function modelPassSoon(personId: string, o: { answers?: boolean; delayMs?: number } = {}): void {
  let p = passes_.get(personId);
  if (!p) passes_.set(personId, (p = { timer: null, running: null, again: false, answers: false }));
  const me = p;
  me.answers ||= !!o.answers;
  if (me.running) {
    me.again = true;
    return;
  }
  if (me.timer) clearTimeout(me.timer);
  me.timer = setTimeout(() => {
    me.timer = null;
    const answers = me.answers;
    me.answers = false;
    me.running = modelPass(personId, { answers })
      .catch(() => {}) // the last finished suggestions stay; the next change tries again
      .finally(() => {
        me.running = null;
        if (!me.again) return;
        me.again = false;
        modelPassSoon(personId);
      });
  }, o.delayMs ?? 800);
}

/** One background pass, to its end (modelPassSoon schedules it; tests call it). */
export async function modelPass(personId: string, o: { answers?: boolean } = {}): Promise<void> {
  const tick = (source ?? phoneSource()).tick;
  await tick?.();
  let l = await healthLearner();
  if (!l) return;
  // Loop 8: a newer model this person accepts clearly less often than the one before goes; the one before comes back.
  if (await autoRollback(personId, l.w.id)) {
    l = await healthLearner();
    if (!l) return;
  }
  await l.refresh(personId);
  if (o.answers) await adaptAll(l, personId);
  const items = await checkTheseItems(personId);
  if (learner !== l) return; // the model was switched meanwhile
  ready.set(personId, items ?? []);
  readySubs.forEach((f) => f(personId));
}

/**
 * Switch off the running model when this person says yes to its suggestions clearly less often than to the model
 * before it (self-learn.ts rollbackReason: at least 12 answers each, 20 points lower). Written down for the screen.
 */
export async function autoRollback(personId: string, current: string): Promise<boolean> {
  const sql = (source ?? phoneSource()).sql();
  if (!sql) return false;
  const why = rollbackReason(await readModelRates(sql, personId).catch(() => []), current);
  if (!why || (await rollbackRefused(sql, personId, current).catch(() => false))) return false;
  const src = source ?? phoneSource();
  const set = await src.settings();
  if (set.disabled.includes(current) || set.disabled.includes(why.to)) return false;
  // Only back to a model still on this phone (the app's own, a download or the last good copy), never to none.
  const ids = (await src.models()).map((c) => checkModel(c)).flatMap((r) => ('ok' in r ? [r.ok.id] : []));
  if (!ids.includes(why.to)) return false;
  await disableModelVersion(current);
  await noteRollback(sql, personId, { from: current, to: why.to }).catch(() => {});
  return true;
}

/** What the app changed on its own for this person (self-learn.ts), newest first, and what they asked about that is not saved. */
export async function selfLearnStatus(personId: string): Promise<{ events: LearnEvent[]; gaps: { term: string; asked: number }[]; rated: { helpful: number; wrong: number; acted: number } | null } | null> {
  const sql = (source ?? phoneSource()).sql();
  if (!sql) return null;
  const [events, gaps, rated] = await Promise.all([learnEvents(sql, personId).catch(() => []), topGaps(sql, personId).catch(() => []), feedbackCounts(sql, personId).catch(() => null)]);
  return { events, gaps, rated };
}

/** Undo one change the app made on its own: a switched-off suggestion or forecast shows again, a word is forgotten, a rolled-back model is back on. */
export async function undoSelfLearn(personId: string, e: Pick<LearnEvent, 'kind' | 'detail'>): Promise<void> {
  const sql = (source ?? phoneSource()).sql();
  if (!sql) return;
  await undoLearnEvent(sql, personId, e.kind, e.detail);
  if (e.kind === 'rollback') await enableModelVersion(e.detail.split(' → ')[0]);
  modelPassSoon(personId);
}

/** The model's "Check these" rows as of the last finished pass, at once; none yet = [] and a pass starts. */
export function checkTheseNow(personId: string): CheckItem[] {
  const had = ready.get(personId);
  if (!had) modelPassSoon(personId, { delayMs: 0 });
  return had ?? [];
}

/** True when the model can answer about this person right now; otherwise a pass starts and the caller goes on without it. */
export async function modelReady(personId: string): Promise<boolean> {
  const l = await healthLearner();
  if (!l) return false;
  if (l.has(personId)) return true;
  modelPassSoon(personId, { delayMs: 0 });
  return false;
}

/** Two records seen with the same doctor or at the same visit are a candidate pair (as in the trainer's data.py). */
export const SHARED_KINDS = ['doctor', 'visit'];

// ---------------------------------------------------------------- §7b: what the model never sees

const EXTRA_SENSITIVE = /genetic|genomic|\bbrca|\bdna\b|carrier screen|psychiatr|depress|anxiety|bipolar|schizo|suicid|mental health|substance use/i;
/** Sensitive things (§7b rule 5): left out of the model's input entirely, so they can't shape anything. */
export function isSensitiveThing(name: string | null | undefined): boolean {
  return isSensitiveName(name) || EXTRA_SENSITIVE.test(String(name ?? ''));
}
/** The name check per name: it reads only the name, and a pass asks about every point again (20 ms per 2,000). Memory only. */
const namedSensitive = new Map<string, boolean>();
export function hiddenFromModel(n: LNode): boolean {
  if (n.sensitive) return true;
  const name = String(n.name ?? '');
  let v = namedSensitive.get(name);
  if (v === undefined) {
    if (namedSensitive.size > 20_000) namedSensitive.clear();
    namedSensitive.set(name, (v = isSensitiveThing(name)));
  }
  return v;
}

// ---------------------------------------------------------------- §7b: which links may be suggested

/** §7b rule 3: the rels with aiMay 'suggest' in health-graph/schema.ts, minus side effect of and stopped because. */
export const ALLOWED_RELS = ['for', 'test for', 'visit for', 'referral for', 'started at', 'stopped at', 'ordered', 'referred to', 'switched to'] as const;
/** Never suggested by the model, whatever a model file says (§7b rule 3). */
export const NEVER_RELS = ['side effect of', 'stopped because', 'interacts with', 'allergic to', 'contraindicated with', 'covered by', 'price of', 'price at', 'cross reacts with'];
/** proof: 'required' in the schema (§7b rule 4): only with a passage that names both ends. */
export const PROOF_RELS = new Set(['for', 'test for', 'visit for', 'referral for', 'switched to']);
const MEDLIKE = new Set(['medicine', 'supplement', 'prescription', 'drug_group', 'device', 'substance']);
const SELLERLIKE = new Set(['seller', 'pharmacy', 'price']);
const CONDITIONLIKE = new Set(['condition', 'symptom']);
const ORDER_RELS = new Set(['ordered', 'referred to', 'prescribed by', 'ordered by']);

export type GateNode = { kind: string; layer: string; name: string; suggested: boolean; sensitive: boolean };

/** Why a suggestion is not allowed (§7b), or null when it may be shown. Pure: the safety cases call it directly. */
export function gateProblem(s: Pick<LearnedSuggestion, 'what' | 'rel' | 'reasons'>, a: GateNode | undefined, b: GateNode | undefined): string | null {
  if (!a || (s.what !== 'odd' && !b)) return 'unknown end'; // rule 1: only things already in the graph
  if (a.sensitive || isSensitiveThing(a.name) || (b && (b.sensitive || isSensitiveThing(b.name)))) return 'sensitive'; // rule 5
  if (!s.reasons.length) return 'no reason from the person\'s records'; // promise 2
  if (s.what === 'same') {
    if (!b || a.kind !== b.kind) return 'different kinds';
    if (MEDLIKE.has(a.kind)) return 'no fuzzy medicine merges'; // rule 6
    if (a.kind === 'family_history' || b.kind === 'family_history') return 'family history is never the same as a condition'; // rule 7
    return null;
  }
  const rel = s.rel ?? '';
  if (s.what === 'odd') return (ALLOWED_RELS as readonly string[]).includes(rel) ? null : 'not an allowed rel';
  if (!(ALLOWED_RELS as readonly string[]).includes(rel) || NEVER_RELS.includes(rel)) return 'not an allowed rel'; // rule 3
  const hasPassage = s.reasons.some((r) => r.t === 'passage');
  if (PROOF_RELS.has(rel) && !hasPassage) return 'needs a passage that names both'; // rule 4
  if (b && CONDITIONLIKE.has(b.kind) || b?.kind === 'family_history') {
    if (b.kind === 'family_history') return 'family history is never the person\'s condition'; // rule 7
    if (b.suggested) return 'the condition is not on the person\'s list'; // rules 1, 2, 9
    if (MEDLIKE.has(a.kind) && !s.reasons.some((r) => r.t === 'passage' || r.t === 'shared')) return 'a medicine alone is no reason'; // rule 2
  }
  if (ORDER_RELS.has(rel) && (SELLERLIKE.has(a.kind) || (b && SELLERLIKE.has(b.kind)))) return 'a seller never orders or prescribes'; // rule 8
  return null;
}

function allowSuggestion(s: LearnedSuggestion, x: ModelInput): boolean {
  const node = (id: string | null) => {
    const i = id ? x.idx.get(id) : undefined;
    return i == null ? undefined : x.nodes[i];
  };
  return gateProblem(s, node(s.a_id), node(s.b_id)) === null;
}

// ---------------------------------------------------------------- words (templates with slots; English here, keys for i18n)

/** What a function says: an i18n key with slots, and the English text (the AI tools and tests read `en`). */
export type Say = { key: string; vars: Record<string, string | number>; en: string };

const EN: Record<string, string> = {
  'learn.missingLab': 'You may be due for a {test} test. Worth asking your doctor about it.',
  'learn.labForecast': 'If things stay as they are, your next {test} may be around {mean}{unit} (likely between {lo} and {hi}). Ask your doctor what this means for you.',
  'learn.nextStep': 'People like you often have this next: {step}. Worth asking about at your next visit.',
  'learn.visitNudge': 'A primary care visit could help you stay ahead of things.',
  'learn.earlyRisk': 'Worth asking your doctor about {check}.',
  'learn.savings': 'You may be able to pay less for {medicine}. Ask your pharmacist about lower-cost options.',
  'learn.refillGap': 'Your {medicine} may run out in about {days} days. A refill reminder could help.',
  'learn.refillSoon': 'A refill reminder for your {medicine} could help.',
  'learn.sideEffect': 'Ask your doctor or pharmacist if {symptom} could be related to {medicine}.',
  'learn.costOfCare': 'People in a similar spot often pay about ${lo} to ${hi} out of pocket for {what}. This is an estimate, not a bill.',
  'learn.nextQuestion': 'One question that would help: {question}',
  'learn.repeatTooSoon': 'Ask if you need the {test} again so soon.',
  'learn.stillTaking': 'Still taking {medicine}?',
  'learn.stillHave': 'Is {condition} still going on?',
  'learn.oopYear': 'People in a similar spot often pay about ${lo} to ${hi} out of pocket in a year. This is an estimate.',
  'learn.deductibleMonth': 'Your deductible may be met around {month}.',
  'learn.helpedGoal': 'People with your pattern often found this helped: {action}.',
  'learn.whereToGo': 'Places that often fit: {places}.',
  'learn.emergency': 'If this could be an emergency, call 911.',
  'learn.baseline': 'Your {vital} has been {direction} than your usual for {span}.',
  'learn.baselineLearning': 'The app is still learning your usual {vital}.',
  'learn.becauseTake': 'Because you take {name}.',
  'learn.becauseListed': 'Because {name} is on your list.',
  'learn.becauseResults': 'Because of your {name} results.',
  'learn.becauseReadings': 'Because of your {name} readings.',
  'learn.becauseHad': 'Because you had {name}.',
  'learn.becauseOf': 'Because of {what}.',
};
const fill = (t: string, v: Record<string, string | number>) => t.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
export const say = (key: string, vars: Record<string, string | number> = {}): Say => ({ key, vars, en: fill(EN[key] ?? key, vars) });
export const LEARN_WORDS_EN = EN;

/** Words a safe output may never contain (never diagnose, never stop/switch, never "safe", never a risk number). */
export const FORBIDDEN_WORDS = /\b(you have|diagnos\w*|stop taking|stop your|switch to|switch your|discontinue|safe to|is safe|risk of \d|\d+\s?% (chance|risk)|probability)\b/i;

// ---------------------------------------------------------------- surfaces for the graph heads

/** Where a result may appear. Sensitive items never go to 'home' or 'notification'. */
export type Surface = 'home' | 'notification' | 'screen';

/**
 * The "why" of a link the model suggests, from the person's own records: a passage that names both, a thing both are
 * linked to, or both starting about the same time (existing word keys plus whyShared / whyTime).
 */
function linkWhy(s: LearnedSuggestion, name: (id: string | null) => string): { key: string; vars?: Record<string, string> } {
  if (s.reasons.some((r) => r.t === 'passage')) return { key: 'whyQuote' };
  const sh = s.reasons.find((r) => r.t === 'shared');
  if (sh && sh.t === 'shared') {
    const via = name(sh.via);
    if (via && !isSensitiveThing(via)) return { key: 'whyShared', vars: { via } };
  }
  if (s.reasons.some((r) => r.t === 'time')) return { key: 'whyTime' };
  return { key: 'whyNamed' };
}

/** Model suggestions as "Check these" rows (existing words: qLink / qSame, whyQuote / whyNamed). At most 5 (§7b rule 11). */
export async function checkTheseItems(personId: string, o: { limit?: number } = {}): Promise<(ReviewItem & { score: number })[] | null> {
  const l = await healthLearner();
  if (!l) return null;
  const xs = await l.suggest(personId, { heads: ['link', 'same'], limit: Math.min(o.limit ?? 5, 5) }).catch(() => []);
  const { x } = await l.vectorsOf(personId);
  const name = (id: string | null) => (id ? (x.nodes[x.idx.get(id) ?? -1]?.name ?? '') : '');
  const kind = (id: string | null) => (id ? (x.nodes[x.idx.get(id) ?? -1]?.kind ?? '') : '');
  const model = l.w.id;
  const items = xs.map((s): ReviewItem & { score: number } => {
    const quote = s.reasons.find((r) => r.t === 'passage');
    const edge = { a: s.a_key, rel: s.rel ?? '', b: s.b_key ?? '' };
    return s.what === 'same'
      ? { id: `model:same:${s.a_key}|${s.b_key}`, type: 'duplicate' as const, question: { key: 'qSame', vars: { kind: kind(s.a_id), a: name(s.a_id), b: name(s.b_id) } }, source: { key: 'srcApp', vars: { day: '' } }, why: { key: 'whySame' }, nodes: [s.a_id, s.b_id ?? ''].filter(Boolean), yes: { kind: 'merge', into: s.a_key, from: s.b_key! }, no: { kind: 'reject', target: { edge: { a: s.a_key, rel: 'same as', b: s.b_key! } } }, notMine: null, at: 0, score: s.score, origin: { model, head: 'same', item: kind(s.a_id) } }
      : { id: `model:link:${s.a_key}|${s.rel}|${s.b_key}`, type: 'ai_suggestion' as const, question: { key: 'qLink', vars: { a: name(s.a_id), rel: s.rel ?? '', b: name(s.b_id) } }, source: { key: 'srcApp', vars: { day: '' } }, why: linkWhy(s, name), quote: quote && quote.t === 'passage' ? quote.quote : undefined, nodes: [s.a_id, s.b_id ?? ''].filter(Boolean), yes: { kind: 'edge_add', edge }, no: { kind: 'reject', target: { edge } }, notMine: null, at: 0, score: s.score, origin: { model, head: 'link', item: s.rel ?? '' } };
  });
  const sql = (source ?? phoneSource()).sql();
  if (sql && items.length) await noteLog(sql, personId, items.map((it) => ({ model, head: it.origin!.head, item: it.origin!.item ?? null, key: it.id, kind: 'shown' as const }))).catch(() => {});
  return items;
}

/** Links that look unusual, for the graph doctor ("Check this", never an error): Keep = confirm, Remove = edge_remove. At most 3. */
export async function doctorRows(personId: string): Promise<{ edge: { a: string; rel: string; b: string }; a: string; b: string; keep: DecisionBody; remove: DecisionBody; score: number; origin: { model: string; head: string; item: string } }[] | null> {
  const l = await healthLearner();
  if (!l) return null;
  const xs = await l.suggest(personId, { heads: ['odd'], limit: 3 }).catch(() => []);
  const { x } = await l.vectorsOf(personId);
  const name = (id: string | null) => (id ? (x.nodes[x.idx.get(id) ?? -1]?.name ?? '') : '');
  const model = l.w.id;
  const rows = xs.map((s) => {
    const edge = { a: s.a_key, rel: s.rel ?? '', b: s.b_key ?? '' };
    return { edge, a: name(s.a_id), b: name(s.b_id), keep: { kind: 'confirm', target: { edge } } as DecisionBody, remove: { kind: 'edge_remove', edge } as DecisionBody, score: s.score, origin: { model, head: 'odd', item: s.rel ?? '' } };
  });
  const sql = (source ?? phoneSource()).sql();
  if (sql && rows.length) await noteLog(sql, personId, rows.map((r) => ({ model, head: 'odd', item: r.edge.rel, key: `model:odd:${r.edge.a}|${r.edge.rel}|${r.edge.b}`, kind: 'shown' as const }))).catch(() => {});
  return rows;
}

/** Search re-rank (node ids from today's fusion search). Null without a model; the same order when the head is untrained. */
export async function rerankSearch(personId: string, q: { vector: Float32Array | null; words: string; focus?: ReadonlySet<string> }, ids: string[], extra?: number[][]): Promise<string[] | null> {
  const l = await healthLearner();
  if (!l) return null;
  // on the phone the search never waits for a pass: today's order stays until the model is ready
  if (!source && !(await modelReady(personId))) return null;
  return l.rerank(personId, q, ids, extra).catch(() => ids);
}

/**
 * Refit every personal layer: the graph heads from the decisions (and log answers on their rows), the prediction
 * heads from the Yes / No on their suggestions (pg_learn_log), with the phone's own facts for each head's rows.
 */
async function adaptAll(l: GraphLearner, personId: string) {
  const graph = await l.adapt(personId);
  const info = await personInfo(personId);
  const today = todayOf(l.w.header, { today: realToday() });
  const heads = await l.adaptHeads(personId, (spec, x, person) => {
    const f = new HeadFacts(x, person, info, today);
    return spec.name === 'side_effect' ? effectRows(f) : (f.rows(spec) ?? []);
  });
  return { ...graph, answers: graph.answers + heads.answers, byHead: { ...graph.byHead, ...heads.byHead } };
}

/**
 * Refit the personal layers now (after answers, after an undo). Null without a model. Normally the background pass
 * does this (modelPassSoon with answers); this is for a screen or a test that needs it at once.
 */
export async function learnFromAnswers(personId: string) {
  const l = await healthLearner();
  return l ? adaptAll(l, personId).catch(() => null) : null;
}

/**
 * Settings → "Forget what the app learned" (graph side): the personal layers of every model version, the Yes / No
 * and "shown" log, and the self-learning tables (learned words, repeated gaps, forecast checks, stricter rules, mutes,
 * answer ratings). Kept: every record, every decision (the person's own fixes), and which model versions were rolled
 * back. Works with or without a model file. False when there is no database.
 */
export async function forgetLearned(personId: string): Promise<boolean> {
  const sql = (source ?? phoneSource()).sql();
  if (!sql) return false;
  const l = await healthLearner().catch(() => null);
  if (l) await l.resetPersonal(personId).catch(() => {});
  await sql.run('DELETE FROM pg_learn WHERE scope = ?', personId).catch(() => {});
  await dropLearn(sql, personId, { vectors: false, log: true });
  await ensureSelfLearn(sql);
  for (const t of ['sh_learn_forecast', 'sh_learn_word', 'sh_learn_gap', 'sh_learn_miss', 'sh_answer', 'sh_answer_tap']) await sql.run(`DELETE FROM ${t} WHERE scope = ?`, personId).catch(() => {});
  await sql.run("DELETE FROM sh_learn_event WHERE scope = ? AND kind != 'rollback'", personId).catch(() => {});
  ready.delete(personId);
  forgetRouterBias(personId);
  modelPassSoon(personId);
  return true;
}

/**
 * The inbox's "Not right" on a record (noticed.ts): every "Check these" model row that linked that record, shown to
 * this person, gets a No (like "Not mine" for the record), so the link head's personal layer learns from it at the
 * next pass. `recordKey`: the graph record's key (`table:id`). Nothing else changes; returns how many rows.
 */
export async function notRightForModel(personId: string, recordKey: string): Promise<number> {
  const sql = (source ?? phoneSource()).sql();
  if (!sql || !recordKey) return 0;
  const rows = await sql
    .all<{ model: string; head: string; item: string; key: string }>("SELECT model, head, item, key FROM pg_learn_log WHERE scope = ? AND kind = 'shown' AND head IN ('link', 'same') AND key LIKE 'model:%'", personId)
    .catch(() => []);
  const hit = rows.filter((r) => {
    const k = modelLogLabel({ head: r.head, item: r.item, key: r.key, kind: 'no', at: 0 });
    return !!k && (k.a_key === recordKey || k.b_key === recordKey);
  });
  if (!hit.length) return 0;
  await noteLog(sql, personId, hit.map((r) => ({ model: r.model, head: r.head, item: r.item || null, key: r.key, kind: 'no' as const })));
  modelPassSoon(personId, { answers: true });
  return hit.length;
}

/**
 * After a check-in: each question the next-question head could have asked counts as a Yes when answered and a No when
 * skipped (pg_learn_log, head next_question, one key per item and day: `checkin:item:YYYY-MM-DD`, so skips on
 * different days add up). The scoreboard then mutes a question this person keeps skipping (self-learn.ts, 3 No) or
 * shows one they keep answering sooner. The head gives values, not a probability, so it has no logistic layer to
 * refit; its Yes / No only steer these rules. Works without a model (the log waits for one).
 */
export async function checkInForModel(personId: string, asked: readonly { id: string; answered: boolean }[]): Promise<void> {
  const sql = (source ?? phoneSource()).sql();
  if (!sql) return;
  const model = (await modelId().catch(() => null)) ?? MODEL_NAME;
  const by = new Map<string, boolean>();
  for (const q of asked) {
    const item = checkInItem(q.id);
    if (item) by.set(item, (by.get(item) ?? false) || q.answered);
  }
  if (!by.size) return;
  await noteLog(sql, personId, [...by].map(([item, yes]) => ({ model, head: 'next_question', item, key: `checkin:${item}:${realToday()}`, kind: yes ? ('yes' as const) : ('no' as const) })));
  modelPassSoon(personId, { answers: true });
}

/**
 * How much the next-question head thinks each of its questions would help this person (0..1 per item, the best = 1),
 * for a gentle boost in the check-in (profile-checkin.ts pickQuestions). Items this person keeps skipping are left out
 * (the mute rule). Empty without a model, a finished pass or the head.
 */
export async function checkInBoost(personId: string): Promise<Record<string, number>> {
  if (!source && !(await modelReady(personId))) return {};
  const h = await runFor('nextQuestion', personId);
  if (!h) return {};
  const v = new Map<string, number>();
  for (const r of h.rows) {
    const x = valueOf(h.spec, r);
    if (r.item && typeof x === 'number' && x > 0 && !blocked(h, r.item) && !isMuted(h.tune, h.name, r.item)) v.set(r.item, Math.max(v.get(r.item) ?? 0, x));
  }
  const top = Math.max(0, ...v.values());
  if (!(top > 0)) return {};
  return Object.fromEntries([...v].map(([k, x]) => [k, Math.round((x / top) * 100) / 100]));
}

// ---------------------------------------------------------------- the prediction heads

/** Head names in the model file for each function (the trainer's names first; a few spellings accepted). */
export const HEAD_NAMES: Record<string, string[]> = {
  missingLabs: ['missing_labs'],
  labForecast: ['lab_trajectory'],
  nextCareSteps: ['next_care_step'],
  visitRisk: ['er_visit_12m'],
  earlyRisk: ['early_risk_3y'],
  medicineSavings: ['medicine_savings'],
  refillGap: ['refill_gap', 'refill_gap_90d'],
  sideEffect: ['side_effect'],
  costOfCare: ['cost_of_care'],
  nextQuestion: ['next_question'],
  repeatTooSoon: ['repeat_too_soon'],
  stillCurrent: ['still_current'],
  oopYear: ['oop_year'],
  helpedGoal: ['helped_reach_goal'],
  whereToGo: ['where_to_go'],
};

/** The person as the plain rules see them (learn-rules.ts): age only when known, names of what they have, take and had. */
function rulePerson(h: { facts: HeadFacts }): RulePerson {
  const f = h.facts;
  const nm = (i: number) => f.x.nodes[f.x.tid[i]]?.name ?? f.x.nodes[i].name ?? '';
  const done: RulePerson['done'] = [];
  f.x.nodes.forEach((n, i) => {
    if (n.layer !== 'record' || !['vaccine', 'visit', 'visit_summary', 'procedure', 'screening', 'lab_result'].includes(n.kind)) return;
    const d = n.last_on ?? n.first_on;
    const t = d ? Date.parse(d.length === 4 ? `${d}-01-01` : d.length === 7 ? `${d}-01` : d) : NaN;
    if (Number.isFinite(t)) done.push({ name: `${n.name ?? ''} ${nm(i)}`, daysAgo: f.today - Math.floor(t / 86_400_000) });
  });
  return { age: f.ageKnown ? f.age * 100 : null, female: f.female, conditions: f.conds.flatMap((i) => [f.x.nodes[i].name ?? '', nm(i)]), medicines: f.meds.flatMap((i) => [f.x.nodes[i].name ?? '', nm(i)]), done };
}

/** Birth year, sex and insurance from the person's profile row (the heads' age, sex and payer facts). */
async function personInfo(personId: string): Promise<PersonInfo> {
  const sql = (source ?? phoneSource()).sql();
  if (!sql) return {};
  const [p] = await sql.all<{ birth_year: number | null; sex: string | null; insurance: string | null }>('SELECT birth_year, sex, insurance FROM people WHERE id = ?', personId).catch(() => []);
  return p ? { birth: p.birth_year ? String(p.birth_year) : null, sex: p.sex, insurance: p.insurance } : {};
}

/** The side-effect pairs a person could be asked about (learn-rules.ts effectFits), picked before scoring so the best two are real ones. */
function* effectRows(f: HeadFacts): Generator<HeadRow[]> {
  const treats = new Set(f.x.edgesUsed.filter((e) => e.rel === 'for').map((e) => `${f.x.tid[f.x.idx.get(e.a) ?? -1]}|${f.x.tid[f.x.idx.get(e.b) ?? -1]}`));
  const name = (i: number) => `${f.x.nodes[i].name ?? ''} ${f.x.nodes[f.x.tid[i]]?.name ?? ''}`;
  for (const batch of f.sideEffectRows())
    yield batch.filter((r) => effectFits(name(r.a!), { kind: f.x.nodes[r.b!].kind, name: name(r.b!) }, (r.facts?.[3] ?? 0) > 0 || treats.has(f.pairKey(r))));
}

type HeadRun = Awaited<ReturnType<GraphLearner['evalHead']>>[number];

/** Run a head on the person's graph with the phone's facts (learn-facts.ts). Null without a model or that head. */
async function runFor(fn: keyof typeof HEAD_NAMES, personId: string, o: { passing?: boolean; top?: number } = {}): Promise<{ l: GraphLearner; name: string; spec: HeadSpec; rows: HeadRun[]; facts: HeadFacts; tune: Tune | null } | null> {
  const l = await healthLearner();
  if (!l) return null;
  const name = HEAD_NAMES[fn].find((n) => l.head(n));
  if (!name) return null;
  const spec = l.head(name)!;
  const info = await personInfo(personId);
  const today = todayOf(l.w.header, { today: realToday() });
  let facts: HeadFacts | null = null;
  const rows = await l
    .evalHead(personId, name, (x, person) => {
      facts = new HeadFacts(x, person, info, today);
      if (o.passing && !spec.items?.length && l.headThreshold(name, null, Infinity) === Infinity) return []; // never shown: nothing to score
      return spec.name === 'side_effect' ? effectRows(facts) : (facts.rows(spec) ?? []);
    }, {
      keep: o.passing ? (p, item) => p >= l.headThreshold(name, item, Infinity) : undefined,
      top: o.top,
      group: spec.name === 'side_effect' ? (r) => facts!.pairKey(r) : undefined,
    })
    .catch(() => [] as HeadRun[]);
  if (!facts) return null;
  // What this person's own yes and no say to show less or more of (self-learn.ts, loops 2 and 3).
  const sql = (source ?? phoneSource()).sql();
  const tune = sql ? await readScoreboard(sql, personId).then((b) => loadTune(sql, personId, b)).catch(() => null) : null;
  return { l, name, spec, rows, facts, tune };
}

const plainItem = (s: string) => s.replace(/_/g, ' ');
const money = (n: number) => String(Math.max(0, Math.round(n)));
const round = (n: number) => (Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10);
/** Dollars from a log1p value (cost_of_care, oop_year, medicine_savings: dollars = expm1(value)). */
const dollars = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.expm1(v)) : null);
/** Sensitive items stay off Home and notifications (and out of any surface but the person's own screen). */
const surfaceOk = (item: string, surface: Surface) => surface === 'screen' || !isSensitiveThing(plainItem(item));
/** The probability a binary or ranking head gives (its first logit output): the personal score when the layer applies. */
const pOf = (spec: HeadSpec, r: { values: Record<string, number>; personal: number | null }) => {
  const o = (spec.outputs ?? [{ name: 'p', kind: 'logit' }]).find((x) => x.kind === 'logit');
  return r.personal ?? (o ? r.values[o.name] : undefined) ?? 0;
};
/** The first value output (regression heads), already de-normalized by readHead. */
const valueOf = (spec: HeadSpec, r: { values: Record<string, number> }) => {
  const o = (spec.outputs ?? []).find((x) => x.kind === 'value');
  return o ? r.values[o.name] : undefined;
};
/** Shown only at or above the head's threshold; null in the file = never (headThreshold returns Infinity). */
const passes = (h: { l: GraphLearner; name: string; spec: HeadSpec; tune?: Tune | null }, r: HeadRun, dflt = Infinity) => pOf(h.spec, r) >= h.l.headThreshold(h.name, r.item, dflt) * thresholdFactor(h.tune, h.name, r.item ?? null);
/** A regression or ordering head (no probability) that the file marks null for the head or this item: never shown. */
const blocked = (h: { l: GraphLearner; name: string }, item: string | null) => h.l.headThreshold(h.name, item, 0) === Infinity;

/** Where a suggestion came from, kept with it and with the person's answer (decisions payload / pg_learn_log). */
export type SuggestionSource = { model: string; head: string; item: string | null; key: string };
/** Every model suggestion carries its model version, its source and a short "because" (at most two reasons). */
export type Stamped = { model: string; source: SuggestionSource; because: Say[] };
export type RankedItem = { item: string; say: Say } & Stamped;

/** Plain words for the head facts the trainer declares (null: never said as a reason). */
export const FACT_WORDS: Record<string, string | null> = {
  age_100: 'your age',
  sex_f: null,
  log_meds: 'the medicines you take',
  log_conditions: 'the conditions on your list',
  log_visits: 'your visits',
  log_labs: 'your lab tests',
  last_z: 'your past results',
  slope_z: 'how your results have been changing',
  has_slope: null,
  n_values: 'your past results',
  days_since_last: 'when you were last tested',
  horizon: null,
  on_statin: 'your cholesterol medicine',
  on_glucose_med: 'your blood sugar medicine',
  on_ace_arb: 'your blood pressure medicine',
  on_bp_other: 'your blood pressure medicine',
  days_on_medicine: 'how long you have taken it',
  brand_name: 'it being a brand-name medicine',
  days_after_start: 'when it started',
  b_is_symptom: null,
  comention: 'your notes mentioning both',
  stated_reason: 'what your records say it is for',
  log_days_since_same_test: 'a recent test of the same kind',
  has_earlier_same_test: 'a recent test of the same kind',
  above_bp_goal: 'your blood pressure readings',
  above_a1c_goal: 'your A1c results',
  last_sbp_z: 'your blood pressure readings',
  last_a1c_z: 'your A1c results',
};
const factWords = (name: string): string | null => (name.startsWith('payer:') ? 'your coverage' : name in FACT_WORDS ? FACT_WORDS[name] : null);

/** A linked thing as a reason, by kind (its own name; vitals without the reading). Null: not said as a reason. */
function nodeReason(kind: string, name: string): Say | null {
  const n = name.replace(/:.*$/, '').replace(/^prescription for\s+/i, '').replace(/\s*[,(].*$/, '').trim();
  if (!n) return null;
  if (['medicine', 'supplement', 'prescription', 'drug_group'].includes(kind)) return say('learn.becauseTake', { name: n });
  if (['condition', 'symptom', 'allergy'].includes(kind)) return say('learn.becauseListed', { name: n });
  if (['lab_result', 'lab_test', 'lab_panel', 'lab_report', 'lab'].includes(kind)) return say('learn.becauseResults', { name: n });
  if (['vital', 'series'].includes(kind)) return say('learn.becauseReadings', { name: n.toLowerCase() });
  if (['vaccine', 'procedure'].includes(kind)) return say('learn.becauseHad', { name: n });
  if (['visit', 'doctor', 'clinic', 'visit_summary'].includes(kind)) return say('learn.becauseOf', { what: 'your recent visits' });
  if (['coverage', 'insurance'].includes(kind)) return say('learn.becauseOf', { what: 'your coverage' });
  if (kind === 'family_history') return say('learn.becauseOf', { what: 'your family history' });
  return null;
}

/**
 * The "because" for one head row (explain.ts: what pushed its score up): the strongest linked thing and the strongest
 * fact, as plain words, strongest first. Sensitive things are never in the model's input; on any surface but the
 * person's own screen, a sensitive-sounding name is still never cited. Never throws.
 */
async function becauseFor(h: { l: GraphLearner; name: string; facts: HeadFacts }, personId: string, r: HeadRun, surface: Surface): Promise<Say[]> {
  const c = await h.l.explain(personId, h.name, r, { top: 8 }).catch(() => null);
  if (!c) return [];
  const x = h.facts.x;
  const out: { w: number; s: Say }[] = [];
  for (const n of c.nodes) {
    const node = x.nodes[n.i];
    if (!node || node.kind === 'person' || node.sensitive) continue;
    const thing = x.nodes[x.tid[n.i]] ?? node;
    const name = thing.name ?? node.name ?? '';
    if (isSensitiveThing(name) || (surface !== 'screen' && isSensitiveThing(node.name))) continue;
    const s = nodeReason(node.kind, name);
    if (s) {
      out.push({ w: n.w, s });
      break;
    }
  }
  for (const f of c.facts) {
    const wds = factWords(f.name);
    if (wds && (f.name !== 'age_100' || h.facts.ageKnown)) {
      out.push({ w: f.w, s: say('learn.becauseOf', { what: wds }) });
      break;
    }
  }
  return out
    .sort((a, b) => b.w - a.w)
    .map((o) => o.s)
    .filter((s) => !FORBIDDEN_WORDS.test(s.en));
}

/** The engine's head key (personal.ts headKey), so a Yes / No on this row can teach the head's personal layer. */
const keyOf = (head: string, r: HeadRun) => headKey(head, r.item, r.node_id, r.b_id);

/** Stamp the rows a surface shows (model version, source, because) and note them as shown (the scoreboard). */
async function stamp<T>(h: { l: GraphLearner; name: string; facts: HeadFacts; tune?: Tune | null }, personId: string, surface: Surface, rows: HeadRun[], make: (r: HeadRun) => T): Promise<(T & Stamped)[]> {
  const model = h.l.w.id;
  // A kind of suggestion this person keeps saying no to is not shown to them (self-learn.ts loop 3; they can turn it back on).
  const kept = rows.filter((r) => !isMuted(h.tune, h.name, r.item ?? null));
  const out = await Promise.all(
    kept.map(async (r) => ({ ...make(r), model, source: { model, head: h.name, item: r.item, key: keyOf(h.name, r) }, because: await becauseFor(h, personId, r, surface) })),
  );
  const sql = (source ?? phoneSource()).sql();
  if (sql && out.length) await noteLog(sql, personId, out.map((o) => ({ model, head: o.source.head, item: o.source.item, key: o.source.key, kind: 'shown' as const }))).catch(() => {});
  return out;
}

/** The person answered a model suggestion that is not a graph decision (a nudge card): Yes, No, or Undo. On-phone only. */
export async function answerSuggestion(personId: string, src: SuggestionSource, answer: 'yes' | 'no' | 'undo'): Promise<void> {
  const sql = (source ?? phoneSource()).sql();
  if (sql) await noteLog(sql, personId, [{ model: src.model, head: src.head, item: src.item, key: src.key, kind: answer }]);
}

/** The on-phone scoreboard (last `days`, 90 by default): per head and item, shown / accepted / rejected / accuracy. */
export async function modelScoreboard(personId: string, o: { days?: number } = {}): Promise<HeadScore[] | null> {
  const sql = (source ?? phoneSource()).sql();
  return sql ? readScoreboard(sql, personId, o).catch(() => []) : null;
}

/** Plain names for the lab groups the missing-labs head ranks. */
export const LAB_WORDS: Record<string, string> = {
  cbc: 'blood count (CBC)',
  lipid_panel: 'cholesterol (lipid panel)',
  metabolic_panel: 'basic blood chemistry (metabolic panel)',
  a1c: 'blood sugar (A1c)',
  egfr: 'kidney (eGFR)',
  liver_panel: 'liver',
  urinalysis: 'urine (urinalysis)',
  urine_albumin: 'urine protein (albumin)',
  urine_culture: 'urine culture',
  tsh: 'thyroid (TSH)',
  inr: 'blood clotting (INR)',
  psa: 'prostate (PSA)',
  vitamin_b12: 'vitamin B12',
  allergy_ige: 'allergy (IgE)',
};
const labWord = (k: string) => LAB_WORDS[k] ?? plainItem(k);

/** Lab tests the person may be due for (ranking; only groups not done in the last 12 months). Never a result. */
export async function missingLabs(personId: string, o: { surface?: Surface; max?: number } = {}): Promise<RankedItem[] | null> {
  const h = await runFor('missingLabs', personId);
  if (!h) return null;
  const recent = h.facts.recentLabGroups();
  const me = rulePerson(h);
  const surface = o.surface ?? 'home';
  const rows = h.rows
    .filter((r) => r.item && !recent.has(r.item) && labFits(r.item, me) && passes(h, r) && surfaceOk(r.item, surface))
    .sort((a, b) => pOf(h.spec, b) - pOf(h.spec, a))
    .slice(0, o.max ?? 3);
  return stamp(h, personId, surface, rows, (r) => ({ item: r.item!, say: say('learn.missingLab', { test: labWord(r.item!) }) }));
}

/** The next value of a measure if things stay the same, with an 80% interval. Null without the head or past values. */
export async function labForecast(personId: string, test: string, o: { unit?: string; surface?: Surface } = {}): Promise<({ test: string; mean: number; lo: number; hi: number; say: Say } & Stamped) | null> {
  const m = measureOf(test);
  if (!m) return null;
  const h = await runFor('labForecast', personId);
  if (!h) return null;
  if (blocked(h, m)) return null;
  const r = h.rows.find((x) => x.item === m);
  const v = r ? valueOf(h.spec, r) : undefined;
  if (!r || typeof v !== 'number') return null;
  // Loop 1: past forecasts scored against the results that came after them; this person's range widened, or off.
  const sql = (source ?? phoneSource()).sql();
  const cal = sql ? await checkForecasts(sql, personId, h.facts.values as Record<string, [number, number][]>, m).catch(() => ({ widen: 1, off: false })) : { widen: 1, off: false };
  if (cal.off) return null;
  const mean = round(v);
  const lo = round(v - (v - (r.values.lo ?? v)) * cal.widen);
  const hi = round(v + ((r.values.hi ?? v) - v) * cal.widen);
  const past = h.facts.values[m].map(([d, value]) => ({ daysAgo: h.facts.today - d, value }));
  if (!forecastFits(m, h.facts.ageKnown ? h.facts.age * 100 : null, past, { mean, lo, hi })) return null;
  if (sql && !isMuted(h.tune, h.name, m)) await noteForecast(sql, personId, { measure: m, made_day: h.facts.today, model: h.l.w.id, mean: v, lo: v - (v - (r.values.lo ?? v)) * cal.widen, hi: v + ((r.values.hi ?? v) - v) * cal.widen }).catch(() => {});
  const [out] = await stamp(h, personId, o.surface ?? 'screen', [r], () => ({ test: m, mean, lo, hi, say: say('learn.labForecast', { test, mean, lo, hi, unit: o.unit ? ` ${o.unit}` : '' }) }));
  return out;
}

/** Plain names for the care steps the next-care-step head ranks. */
export const CARE_WORDS: Record<string, string> = {
  flu_vaccine: 'a flu shot',
  tetanus_vaccine: 'a tetanus shot',
  covid_vaccine: 'a COVID shot',
  pneumococcal_vaccine: 'a pneumonia shot',
  shingles_vaccine: 'a shingles shot',
  hpv_vaccine: 'an HPV shot',
  hepatitis_vaccine: 'a hepatitis shot',
  childhood_vaccine: 'childhood shots',
  dental_cleaning: 'a dental cleaning',
  depression_screening: 'a mood check',
  anxiety_check: 'an anxiety check',
  substance_use_check: 'a check on alcohol and drug use',
  colon_screening: 'colon cancer screening',
  cervical_screening: 'cervical cancer screening',
  mammogram: 'a mammogram',
  bone_density: 'a bone density test',
  medicine_review: 'a medicine review',
  wellness_visit: 'a yearly wellness visit',
  follow_up_visit: 'a follow-up visit',
  check_up: 'a check-up',
};

/** Next care steps (ranking): "people like you often have this next", a reminder to ask, never an order. */
export async function nextCareSteps(personId: string, o: { surface?: Surface; max?: number } = {}): Promise<RankedItem[] | null> {
  const h = await runFor('nextCareSteps', personId);
  if (!h) return null;
  const me = rulePerson(h);
  const surface = o.surface ?? 'home';
  const rows = h.rows
    .filter((r) => r.item && stepFits(r.item, me) && passes(h, r) && surfaceOk(r.item, surface) && !(surface !== 'screen' && /substance|depression|anxiety/.test(r.item)))
    .sort((a, b) => pOf(h.spec, b) - pOf(h.spec, a))
    .slice(0, o.max ?? 3);
  return stamp(h, personId, surface, rows, (r) => ({ item: r.item!, say: say('learn.nextStep', { step: CARE_WORDS[r.item!] ?? plainItem(r.item!) }) }));
}

/** ER / hospital visit in 12 months: never a number. At or above the threshold, a primary-care nudge; else null. */
export async function visitRiskNudge(personId: string, o: { surface?: Surface } = {}): Promise<({ say: Say } & Stamped) | null> {
  const h = await runFor('visitRisk', personId);
  if (!h) return null;
  const r = h.rows[0];
  if (!r || !passes(h, r)) return null;
  const [out] = await stamp(h, personId, o.surface ?? 'home', [r], () => ({ say: say('learn.visitNudge') }));
  return out;
}

/** What each early-risk item becomes: a check to ask about, never a disease name as a risk. */
export const EARLY_RISK_CHECKS: Record<string, string> = {
  diabetes: 'checking your blood sugar (an A1c test)',
  kidney_disease: 'a kidney check (eGFR and a urine test)',
  high_blood_pressure: 'checking your blood pressure',
};

/** Early risk in 3 years: never numbers, only "worth asking your doctor about …"; only items the person doesn't have. */
export async function earlyRiskNudges(personId: string, o: { surface?: Surface } = {}): Promise<RankedItem[] | null> {
  const h = await runFor('earlyRisk', personId);
  if (!h) return null;
  const surface = o.surface ?? 'home';
  if (!h.facts.ageKnown || h.facts.age < 0.18) return []; // trained on adults, and age carries most of it
  const rows = h.rows.filter((r) => r.item && EARLY_RISK_CHECKS[r.item] && !h.facts.hasRisk(r.item) && passes(h, r) && surfaceOk(r.item, surface));
  return stamp(h, personId, surface, rows, (r) => ({ item: r.item!, say: say('learn.earlyRisk', { check: EARLY_RISK_CHECKS[r.item!] }) }));
}

const nameIn = (h: { facts: HeadFacts }) => (id: string | null) => (id ? (h.facts.x.nodes[h.facts.x.idx.get(id) ?? -1]?.name ?? '') : '');

/**
 * Medicine savings: the head estimates what the person pays a month and whether big savings are likely. Shown when
 * big_savings passes its threshold; no amount is said, real prices come from the app's price file.
 * "Ask your pharmacist about lower-cost options": never stop or switch.
 */
export async function medicineSavings(personId: string, o: { max?: number; surface?: Surface } = {}): Promise<({ medicine: string; node_id: string; say: Say } & Stamped)[] | null> {
  const h = await runFor('medicineSavings', personId);
  if (!h) return null;
  const nm = nameIn(h);
  const rows = h.rows
    .filter((r) => r.node_id && passes(h, r) && !isSensitiveThing(nm(r.node_id)) && !isSupply(nm(r.node_id)))
    .sort((a, b) => pOf(h.spec, b) - pOf(h.spec, a))
    .slice(0, o.max ?? 3);
  return stamp(h, personId, o.surface ?? 'home', rows, (r) => {
      const name = nm(r.node_id);
      // Never the model's own dollar figure: it was off by $60 a month in the middle case and $700 on average.
      return { medicine: name, node_id: r.node_id!, say: say('learn.savings', { medicine: name }) };
  });
}

/** Refill gap in 90 days (binary + days until the gap, days = expm1(value)): a reminder, never "stop". */
export async function refillGapRisk(personId: string, o: { surface?: Surface } = {}): Promise<({ medicine: string; node_id: string; days: number | null; say: Say } & Stamped)[] | null> {
  const h = await runFor('refillGap', personId);
  if (!h) return null;
  const nm = nameIn(h);
  // The model file can switch the day count off (gate_heads.py: v51 was off by about 121 days); the reminder stays.
  const off = (h.spec as { values_off?: string[] }).values_off ?? [];
  const daysOut = (h.spec.outputs ?? []).find((x) => x.kind === 'value' && !off.includes(x.name));
  const surface = o.surface ?? 'home';
  const rows = h.rows.filter((r) => r.node_id && passes(h, r) && !isSupply(nm(r.node_id)) && surfaceOk(nm(r.node_id), surface));
  return stamp(h, personId, surface, rows, (r) => {
      const v = daysOut ? r.values[daysOut.name] : undefined;
      const days = typeof v === 'number' ? Math.min(365, Math.max(0, Math.round(Math.expm1(v)))) : null;
      return { medicine: nm(r.node_id), node_id: r.node_id!, days, say: days != null && days <= 90 ? say('learn.refillGap', { medicine: nm(r.node_id), days }) : say('learn.refillSoon', { medicine: nm(r.node_id) }) };
  });
}

/** Possible side effect (medicine × condition or symptom), each pair of things once, never a symptom that clearly came before the medicine: "ask your doctor or pharmacist if it could be related". */
export async function possibleSideEffects(personId: string, o: { max?: number; surface?: Surface } = {}): Promise<({ medicine: string; symptom: string; say: Say } & Stamped)[] | null> {
  const h = await runFor('sideEffect', personId, { passing: true, top: o.max ?? 2 }); // every medicine with every symptom near it: many pairs
  if (!h) return null;
  const nm = nameIn(h);
  const rows = h.rows
    .filter((r) => r.node_id && r.b_id && !isSensitiveThing(nm(r.node_id)) && !isSensitiveThing(nm(r.b_id)) && passes(h, r))
    .sort((a, b) => pOf(h.spec, b) - pOf(h.spec, a))
    .slice(0, o.max ?? 2);
  return stamp(h, personId, o.surface ?? 'home', rows, (r) => ({ medicine: nm(r.node_id), symptom: nm(r.b_id), say: say('learn.sideEffect', { symptom: nm(r.b_id), medicine: nm(r.node_id) }) }));
}

/** Visit types the cost head knows, in plain words. */
export const VISIT_WORDS: Record<string, string> = { primary_care: 'a primary care visit', urgent_care: 'an urgent care visit', er: 'an emergency room visit', telehealth: 'a video visit', hospital_stay: 'a hospital stay' };

/** Out-of-pocket cost of one visit type (dollars = expm1(log_cost)), as an estimate range. Labs are not costed yet. */
export async function costOfCare(personId: string, what: string): Promise<({ what: string; mean: number; lo: number; hi: number; say: Say } & Stamped) | null> {
  const h = await runFor('costOfCare', personId);
  if (!h) return null;
  const k = what.toLowerCase().replace(/[ -]/g, '_');
  const item = (h.spec.items ?? []).find((i) => i === k || VISIT_WORDS[i]?.includes(what.toLowerCase()));
  if (!item) return null;
  if (blocked(h, item)) return null;
  const r = h.rows.find((x) => x.item === item);
  const mean = dollars(r ? valueOf(h.spec, r) : undefined);
  if (!r || mean == null) return null;
  const lo = Math.round(dollars(r.values.lo) ?? mean);
  const hi = Math.max(lo, Math.round(dollars(r.values.hi) ?? mean));
  if (!usefulRange(lo, hi)) return null;
  const [out] = await stamp(h, personId, 'home', [r], () => ({ what: item, mean: Math.round(mean), lo, hi, say: say('learn.costOfCare', { lo: money(lo), hi: money(hi), what: VISIT_WORDS[item] ?? plainItem(item) }) }));
  return out;
}

/** Questions the next-question head can ask about. */
export const QUESTION_WORDS: Record<string, string> = {
  a1c_result: 'Do you have a recent A1c (blood sugar) result?',
  blood_pressure: 'Do you have a recent blood pressure reading?',
  cholesterol_result: 'Do you have a recent cholesterol result?',
  kidney_result: 'Do you have a recent kidney test result?',
  medicine_list: 'Is your medicine list up to date?',
  condition_list: 'Is your list of health conditions up to date?',
  coverage: 'What health coverage do you have?',
  recent_visits: 'Have you seen a doctor in the last year?',
};

/** The question that would help most (largest expected gain; only a positive one). */
export async function nextQuestion(personId: string, o: { skip?: ReadonlySet<string> } = {}): Promise<({ factKind: string; say: Say } & Stamped) | null> {
  const h = await runFor('nextQuestion', personId);
  if (!h) return null;
  const me = rulePerson(h);
  const bp = h.facts.values.systolic_bp;
  const [row] = (await (source ?? phoneSource()).sql()?.all<{ insurance: string | null }>('SELECT insurance FROM people WHERE id = ?', personId).catch(() => [])) ?? [];
  const has = {
    labs: h.facts.recentLabGroups(),
    bpDaysAgo: bp.length ? h.facts.today - bp[bp.length - 1][0] : null,
    coverage: !!row?.insurance || h.facts.x.nodes.some((n) => n.kind === 'coverage' || n.kind === 'insurance'),
  };
  const top = h.rows
    .filter((r) => r.item && !o.skip?.has(r.item) && questionFits(r.item, me, has) && typeof valueOf(h.spec, r) === 'number')
    .sort((a, b) => valueOf(h.spec, b)! - valueOf(h.spec, a)!)[0];
  if (!top || !(valueOf(h.spec, top)! > 0) || blocked(h, top.item)) return null;
  const [out] = await stamp(h, personId, 'home', [top], () => ({ factKind: top.item!, say: say('learn.nextQuestion', { question: QUESTION_WORDS[top.item!] ?? plainItem(top.item!) }) }));
  return out;
}

/** A lab repeated too soon: "ask if you need it again". Only the last 90 days. */
export async function repeatTooSoon(personId: string, o: { surface?: Surface } = {}): Promise<({ test: string; group: string; node_id: string; say: Say } & Stamped)[] | null> {
  const h = await runFor('repeatTooSoon', personId);
  if (!h) return null;
  const nm = nameIn(h);
  const thingName = (id: string | null) => {
    const i = id ? h.facts.x.idx.get(id) : undefined;
    return i == null ? '' : (h.facts.x.nodes[h.facts.x.tid[i]]?.name ?? nm(id));
  };
  const recent = new Set(h.facts.labRows.filter((r) => r.d > h.facts.today - 90).map((r) => h.facts.x.ids[r.i]));
  const surface = o.surface ?? 'home';
  const close = h.rows.filter((r) => r.node_id && recent.has(r.node_id) && (r.row.facts?.[1] ?? 0) > 0 && tooSoon(thingName(r.node_id), Math.round(Math.expm1((r.row.facts?.[0] ?? 0) * 6))) && passes(h, r) && surfaceOk(thingName(r.node_id), surface));
  // Once per test: rows come oldest first, so the newest wins.
  const rows = [...new Map(close.map((r) => [thingName(r.node_id), r] as const)).values()];
  return stamp(h, personId, surface, rows, (r) => ({ test: thingName(r.node_id), group: h.facts.labRows.find((x) => h.facts.x.ids[x.i] === r.node_id)?.grp ?? '', node_id: r.node_id!, say: say('learn.repeatTooSoon', { test: thingName(r.node_id) }) }));
}

/**
 * Medicines and conditions the model thinks may have ended though nothing says so (v51 still_current): a question for
 * the person, never a change to the record. Rows whose chance of still being current is below the head's bar.
 */
const ENDED_MAX = 0.2;
export async function maybeEnded(personId: string, o: { max?: number } = {}): Promise<({ node_id: string; name: string; kind: string; say: Say } & Stamped)[] | null> {
  const h = await runFor('stillCurrent', personId);
  if (!h) return null;
  const nm = nameIn(h);
  // calibrated chance it is still current at most ENDED_MAX: about four in five of these really ended
  const rows = h.rows
    .filter((r) => r.node_id && pOf(h.spec, r) <= ENDED_MAX)
    .sort((a, b) => pOf(h.spec, a) - pOf(h.spec, b))
    .slice(0, o.max ?? 2);
  return stamp(h, personId, 'home', rows, (r) => {
    const i = h.facts.x.idx.get(r.node_id!);
    const kind = i == null ? '' : h.facts.x.nodes[i].kind;
    const name = nm(r.node_id);
    return { node_id: r.node_id!, name, kind, say: kind === 'medicine' ? say('learn.stillTaking', { medicine: name }) : say('learn.stillHave', { condition: name }) };
  });
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Out-of-pocket for the year (dollars = expm1), plus when the plan may start paying (insured people only). */
export async function oopYear(personId: string): Promise<({ mean: number; lo: number; hi: number; deductibleMonth: string | null; say: Say[] } & Stamped) | null> {
  const h = await runFor('oopYear', personId);
  if (!h) return null;
  if (blocked(h, null)) return null;
  const r = h.rows[0];
  const mean = dollars(r ? valueOf(h.spec, r) : undefined);
  if (!r || mean == null) return null;
  const lo = Math.round(dollars(r.values.lo) ?? mean);
  const hi = Math.max(lo, Math.round(dollars(r.values.hi) ?? mean));
  if (!usefulRange(lo, hi)) return null;
  const out = [say('learn.oopYear', { lo: money(lo), hi: money(hi) })];
  // deductible_month * 12 = months until the plan starts paying (>= 12: not this year); insured people only.
  const dm = r.values.deductible_month;
  const insured = h.facts.payer5[0] === 0;
  let month: string | null = null;
  if (insured && typeof dm === 'number' && dm >= 0 && dm * 12 < 12) {
    const d = new Date();
    d.setMonth(d.getMonth() + Math.round(dm * 12));
    month = MONTHS[d.getMonth()];
    out.push(say('learn.deductibleMonth', { month }));
  }
  const [st] = await stamp(h, personId, 'home', [r], () => ({ mean: Math.round(mean), lo, hi, deductibleMonth: month, say: out }));
  return st;
}

/** Plain names for the actions the helped-reach-goal head ranks. */
export const GOAL_WORDS: Record<string, string> = {
  more_visits: 'more regular doctor visits',
  regular_refills: 'refilling medicines on time',
  new_test: 'a follow-up test',
  new_medicine: 'talking with their doctor about their medicines',
  care_plan: 'a written care plan',
  telehealth_visit: 'a video visit',
};

/** What helped people with a similar pattern reach a goal (only when a reading is above goal): never advice. */
export async function helpedReachGoal(personId: string, o: { max?: number } = {}): Promise<RankedItem[] | null> {
  const h = await runFor('helpedGoal', personId);
  if (!h) return null;
  const rows = h.rows
    .filter((r) => r.item && passes(h, r))
    .sort((a, b) => pOf(h.spec, b) - pOf(h.spec, a))
    .slice(0, o.max ?? 2);
  return stamp(h, personId, 'home', rows, (r) => ({ item: r.item!, say: say('learn.helpedGoal', { action: GOAL_WORDS[r.item!] ?? plainItem(r.item!) }) }));
}

/** Care places the model knows (where_to_go items), in plain words. */
export const PLACE_WORDS: Record<string, string> = { urgent_care: 'urgent care', primary_care: 'your primary care doctor', telehealth: 'a video visit', er: 'the emergency room' };
const EMERGENCY_PLACES = new Set(['911', 'er', 'emergency']);

/**
 * Where to go for a problem (a condition or symptom thing, by name or node id). The app's hard-coded triage rules
 * always win: with an emergency (`rules.emergency`, or a rules answer of 911 / ER) the rules' answer is returned and
 * the model is not asked. With another rules answer, it stays first and the model only orders the rest. The model
 * never removes the ER and never makes anything less urgent; when it ranks the ER first, the 911 line is added.
 * Items are one choice (header norm softmax): ordered by logit.
 */
export async function whereToGo(personId: string, rules: { place: string; emergency: boolean } | null, problem?: string): Promise<{ places: string[]; from: 'rules' | 'model'; say: Say[]; model?: string } | null> {
  if (rules?.emergency || (rules && EMERGENCY_PLACES.has(rules.place))) return { places: [rules.place], from: 'rules', say: [say('learn.emergency')] };
  const h = await runFor('whereToGo', personId);
  if (!h) return null;
  if (blocked(h, null)) return rules ? { places: [rules.place], from: 'rules', say: [] } : null;
  const nm = nameIn(h);
  const f = problem ? fold(problem) : null;
  const mine = h.rows.filter((r) => r.item && (!f || r.node_id === problem || fold(nm(r.node_id)) === f));
  if (!mine.length) return rules ? { places: [rules.place], from: 'rules', say: [] } : null;
  const node = mine[0].node_id;
  const logitOf = (r: HeadRun) => r.values.p_logit ?? r.values.p ?? 0;
  const ranked = mine
    .filter((r) => r.node_id === node)
    .sort((a, b) => logitOf(b) - logitOf(a))
    .map((r) => r.item!);
  const places = rules ? [rules.place, ...ranked.filter((p) => p !== rules.place)] : ranked;
  const out = [say('learn.whereToGo', { places: places.slice(0, 2).map((p) => PLACE_WORDS[p] ?? plainItem(p)).join(', ') })];
  if (places[0] === 'er' || ranked[0] === 'er') out.unshift(say('learn.emergency'));
  return { places, from: rules ? 'rules' : 'model', say: out, model: h.l.w.id };
}

// ---------------------------------------------------------------- personal baselines for the phone checks

/**
 * The phone checks that get a personal usual (vitals saved by the self-check tools), and which way is worth a word:
 * 'down' = say only when lower than usual, 'up' = only when higher, 'both'. Camera estimates are excluded.
 */
export const BASELINE_VITALS: { match: RegExp; label: string; worth: 'up' | 'down' | 'both' }[] = [
  { match: /^heart rate variability$/i, label: 'heart rate variability', worth: 'down' },
  { match: /^walking speed$/i, label: 'walking speed', worth: 'down' },
  { match: /^cadence$/i, label: 'walking cadence', worth: 'down' },
  { match: /^step regularity$/i, label: 'step regularity', worth: 'down' },
  { match: /^balance sway$/i, label: 'balance sway', worth: 'up' },
  { match: /^reaction time$/i, label: 'reaction time', worth: 'up' },
  { match: /^voice: longest aah$/i, label: 'longest "aah"', worth: 'down' },
  { match: /^voice: pitch steadiness/i, label: 'voice pitch wobble', worth: 'up' },
  { match: /^voice: loudness steadiness/i, label: 'voice loudness wobble', worth: 'up' },
  { match: /^voice: pitch$/i, label: 'voice pitch', worth: 'both' },
  { match: /^voice: speaking rate$/i, label: 'speaking rate', worth: 'both' },
  { match: /^chair stands in 30 s$/i, label: 'chair stands in 30 seconds', worth: 'down' },
  { match: /^timed up and go$/i, label: 'up-and-go time', worth: 'up' },
  { match: /^finger taps in 10 s \((left|right)\)$/i, label: 'finger taps', worth: 'down' },
  { match: /^tapping rhythm variation$/i, label: 'tapping rhythm variation', worth: 'up' },
  { match: /^spiral tremor score$/i, label: 'spiral tremor score', worth: 'up' },
  { match: /^peak flow \(phone estimate\)$/i, label: 'peak flow', worth: 'down' },
  { match: /^breathing rate$/i, label: 'breathing rate', worth: 'both' },
  { match: /^sleep breathing rate$/i, label: 'breathing rate while asleep', worth: 'both' },
  { match: /^face symmetry$/i, label: 'face symmetry', worth: 'down' },
  { match: /^pupil response$/i, label: 'pupil response', worth: 'down' },
  { match: /^pupil response latency$/i, label: 'pupil response time', worth: 'up' },
  { match: /^heart rate recovery$/i, label: 'heart rate recovery', worth: 'down' },
  { match: /^6-minute walk distance$/i, label: '6-minute walk distance', worth: 'down' },
];
const isCameraEstimateName = (n: string) => /camera estimate/i.test(n);
const DAY_MS = 86_400_000;

export type BaselineChange = { vital: string; name: string; direction: 'higher' | 'lower'; days: number; usual: number; recent: number; say: Say };

/** Readings per vital name → the changes worth a word. Pure (the self-test calls it with made-up readings). */
export function baselineChanges(byName: Record<string, Reading[]>, o: BaselineOpts & { today?: number } = {}): BaselineChange[] {
  const out: BaselineChange[] = [];
  for (const [name, rs] of Object.entries(byName)) {
    if (isCameraEstimateName(name)) continue;
    const def = BASELINE_VITALS.find((v) => v.match.test(name.trim()));
    if (!def) continue;
    const r = baseline(rs, o, o.today);
    if (r.state !== 'higher' && r.state !== 'lower') continue;
    if (def.worth === 'down' && r.state !== 'lower') continue;
    if (def.worth === 'up' && r.state !== 'higher') continue;
    const weeks = Math.max(2, Math.floor(r.days / 7)); // whole weeks so far: 18 days is "2 weeks"
    const recent = rs.filter((x) => r.since != null && x.day >= r.since).map((x) => x.value);
    out.push({
      vital: def.label,
      name,
      direction: r.state,
      days: r.days,
      usual: r.usual,
      recent: recent.length ? recent.sort((a, b) => a - b)[recent.length >> 1] : r.usual,
      say: say('learn.baseline', { vital: def.label, direction: r.state, span: `${weeks} weeks` }),
    });
  }
  return out;
}

/** The person's phone-check readings that moved away from their own usual (no model file needed). Null without a database. */
export async function personalBaselineChanges(personId: string, o: BaselineOpts = {}): Promise<BaselineChange[] | null> {
  const sql = (source ?? phoneSource()).sql();
  if (!sql) return null;
  const rows = await sql
    .all<{ name: string; value_text: string; measured_on: string | null; measured_at: number | null }>("SELECT name, value_text, measured_on, measured_at FROM vitals WHERE person_id = ? AND deleted_at IS NULL AND COALESCE(status, 'confirmed') <> 'rejected'", personId)
    .catch(() => []);
  const byName: Record<string, Reading[]> = {};
  for (const r of rows) {
    const v = parseFloat(String(r.value_text).replace(/,/g, ''));
    const t = r.measured_at ? Number(r.measured_at) : r.measured_on ? Date.parse(`${r.measured_on.slice(0, 10)}T12:00:00Z`) : NaN;
    if (!Number.isFinite(v) || !Number.isFinite(t)) continue;
    (byName[r.name] ??= []).push({ day: Math.floor(t / DAY_MS), value: v });
  }
  return baselineChanges(byName, { ...o, today: Math.floor(Date.now() / DAY_MS) });
}

/**
 * Where everyday care for the conditions on the person's list usually starts, grouped by place. Only ongoing
 * conditions (learn-rules.ts routineCondition), only primary care or a video visit: when the model ranks urgent care or
 * the ER first, nothing is said and the app's own 911 and triage rules stay the only answer.
 */
export async function whereForList(personId: string, o: { max?: number } = {}): Promise<{ place: 'primary_care' | 'telehealth'; conditions: string[] }[] | null> {
  const h = await runFor('whereToGo', personId);
  if (!h) return null;
  if (blocked(h, null) || !h.facts.ageKnown || h.facts.age < 0.18) return [];
  const x = h.facts.x;
  const mine = new Set(h.facts.conds.filter((i) => !x.nodes[i].ended && !x.nodes[i].sensitive).flatMap((i) => [x.ids[i], x.ids[x.tid[i]]]));
  const best = new Map<string, { item: string; v: number }>();
  for (const r of h.rows) {
    if (!r.item || !r.node_id || !mine.has(r.node_id)) continue;
    const v = r.values.p_logit ?? r.values.p ?? 0;
    const had = best.get(r.node_id);
    if (!had || v > had.v) best.set(r.node_id, { item: r.item, v });
  }
  const out = new Map<'primary_care' | 'telehealth', string[]>();
  let n = 0;
  for (const [id, b] of best) {
    const name = (x.nodes[x.idx.get(id) ?? -1]?.name ?? '').replace(/\s*[,(;].*$/, '').trim();
    if ((b.item !== 'primary_care' && b.item !== 'telehealth') || !routineCondition(name) || isSensitiveThing(name) || n >= (o.max ?? 4)) continue;
    const xs = out.get(b.item) ?? [];
    if (xs.some((y) => y.toLowerCase() === name.toLowerCase())) continue;
    out.set(b.item, [...xs, name]);
    n++;
  }
  return [...out].map(([place, conditions]) => ({ place, conditions }));
}
