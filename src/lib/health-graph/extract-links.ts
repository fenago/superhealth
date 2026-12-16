/**
 * Links read from visit notes (docs/architecture/graph-db-v3.md §6c, lane WP7c).
 *
 * Gemma reads one passage of a visit note, letter or pasted note, with the things named in it, and proposes links
 * between them, only of the rels the health schema lets the AI suggest (`aiRels`: for, started at, stopped at,
 * stopped because, ordered, referred to, side effect of, switched to). Code then checks each one against the words
 * (pocket-graph/ground `groundLink`): the quote is on the passage, both ends are named in its sentence, a word that
 * says the relation is there and none that denies it ("not for", "did not start", "no se inició"). What passes is
 * saved as a Suggestion: the person says yes or no ("Check these"); it is never a fact until then.
 *
 * Private rules:
 *   - On Gemma on the phone by default. A cloud model (the person's own key) only with the notes consent. Unless the
 *     person turned on "let my own cloud AI see sensitive results" (sensitive-cloud.ts `hideSensitiveFor`, off by
 *     default), a private passage is never sent and every line naming a private test or medicine is taken out.
 *   - Low priority: runs when the AI is idle, stops at once when the person asks something (runAI `low`), at most
 *     20 passages per idle window.
 *   - Cached by (passage h, things named, model, prompt rev): a rebuild never runs the AI again.
 *
 * Pure except `appLinkModel`, which loads the app's AI lazily (bun scripts never load React Native).
 * Measured by scripts/link-extract-selftest.ts on scripts/link-extract-testset (synthetic notes).
 */
import { groundLink, type DropReason, type RelCues } from '@/lib/pocket-graph/ground';
import { hash, type Origin, type Suggestion } from '@/lib/pocket-graph/core/model';
import type { CompiledSchema } from '@/lib/pocket-graph/core/schema';
import type { AskModel } from '@/lib/pocket-graph/core/plugin';
import { isSensitiveName } from '@/lib/sensitive';
import { HEALTH_MEANING_RELS, healthSchema } from '@/lib/health-graph/schema';

/** Changes whenever the prompt, the cues or the grounding change: old cached answers are then read again. */
export const PROMPT_REV = 'links-3';
/** At most this many passages per idle window (§6c). */
export const PER_WINDOW = 20;

/** A thing named in the passage (from the passage's mentions). */
export type NoteThing = { key: string; kind: string; name: string; names: readonly string[]; sensitive?: boolean };
/** One passage of a note, and the note it belongs to (the "this visit" end of started at / ordered / referred to). */
export type NotePassage = { id: string; h: string; text: string; sensitive: boolean; source: { key: string; kind: string } };

/** Source kinds whose passages are read: visit notes, letters, pasted notes. Never lab tables or bills (readers own those). */
export const NOTE_KINDS = new Set(['visit_summary', 'visit', 'note', 'letter', 'paste', 'pasted', 'fact', 'chat_summary', 'discharge', 'document']);

/** Words that say each relation (English, Spanish), the words that deny it, and a second list that must also be there. */
export const REL_CUES: Record<string, RelCues> = {
  for: {
    cues: ['for', 'to treat', 'treat*', 'to control', 'to prevent', 'as needed for', 'prn', 'para', 'por su', 'por la', 'por el', 'tratar*', 'controlar'],
    deny: ['not for', 'is not for', 'isn t for', 'no es para', 'no para', 'asked about', 'pregunto', 'pregunt*', 'instead of', 'en vez de', 'en lugar de'],
  },
  'started at': {
    cues: ['start*', 'began', 'begin', 'initiat*', 'add*', 'new', 'switched to', 'switch to', 'changed to', 'inici*', 'empez*', 'comenz*', 'agreg*', 'cambi* a'],
    deny: ['not start*', 'did not start', 'didn t start', 'declin*', 'refus*', 'consider*', 'discuss*', 'hold off', 'will start', 'may start', 'no se inici*', 'no inici*', 'no empez*', 'rechaz*', 'consider*', 'pensar*', 'next visit', 'proxima'],
  },
  'stopped at': {
    cues: ['stop*', 'discontinu*', 'd c d', 'quit', 'held', 'hold', 'switched from', 'switch*', 'changed from', 'suspend*', 'dej*', 'retir*', 'cambi*'],
    deny: ['do not stop', 'don t stop', 'not stop*', 'continue*', 'last year', 'years ago', 'months ago', 'no suspend*', 'no dej*', 'continu*', 'el ano pasado', 'hace'],
  },
  'stopped because': {
    cues: ['because', 'due to', 'cause*', 'made her', 'made him', 'made them', 'from the', 'porque', 'por', 'debido', 'caus*'],
    need: ['stop*', 'discontinu*', 'quit', 'held', 'switch*', 'suspend*', 'dej*', 'retir*', 'cambi*'],
    deny: ['not because', 'no por', 'unrelated', 'not related'],
  },
  ordered: {
    cues: ['order*', 'check*', 'recheck*', 'repeat*', 'draw*', 'get*', 'obtain*', 'send for', 'schedul*', 'will check', 'to be checked', 'orden*', 'pid*', 'solicit*', 'hacer', 'revis*'],
    deny: ['not needed', 'no need', 'not order*', 'declin*', 'defer*', 'done in', 'already done', 'no es necesari*', 'no se orden*', 'no se pid*', 'ya se hizo'],
  },
  'referred to': {
    cues: ['refer*', 'see', 'to see', 'follow up with', 'consult*', 'sent to', 'send to', 'appointment with', 'remit*', 'refiri*', 'referi*', 'cita con', 'ver a', 'ver al', 'envi*'],
    deny: ['declin*', 'not refer*', 'no referral', 'no se refiri*', 'rechaz*'],
  },
  'side effect of': {
    cues: ['side effect', 'from the', 'from her', 'from his', 'caused by', 'cause*', 'due to', 'since starting', 'after starting', 'made her', 'made him', 'efecto secundario', 'por la', 'por el', 'desde que empez*', 'caus*'],
    deny: ['not from', 'unlikely', 'unrelated', 'not related', 'not a side effect', 'no es por', 'no es efecto'],
  },
  'switched to': {
    cues: ['switch*', 'changed to', 'change to', 'instead', 'replac*', 'cambi*', 'en lugar', 'en vez', 'sustitu*'],
    deny: ['not switch*', 'no cambi*', 'consider*'],
  },
};

/** One plain line per rel for the prompt. */
const REL_HELP: Record<string, string> = {
  for: 'MEDICINE for CONDITION-OR-SYMPTOM: the note says the medicine is taken for it',
  'started at': 'MEDICINE started at THIS VISIT: the medicine was started, added or switched to at this visit',
  'stopped at': 'MEDICINE stopped at THIS VISIT: the medicine was stopped, held or switched away from at this visit',
  'stopped because': 'MEDICINE stopped because SYMPTOM-OR-CONDITION: the note gives the reason it was stopped',
  ordered: 'THIS VISIT ordered TEST-OR-PROCEDURE: a test, scan or procedure was ordered at this visit',
  'referred to': 'THIS VISIT referred to DOCTOR-OR-CLINIC: the person was sent to see them',
  'side effect of': 'SYMPTOM side effect of MEDICINE: the note says the symptom comes from the medicine',
  'switched to': 'MEDICINE switched to MEDICINE: the first was replaced by the second',
};

export const THIS_VISIT = 'THIS VISIT';
const SOURCE_NAMES = new Set(['this visit', 'this note', 'visit', 'note', 'esta visita', 'esta consulta', 'the visit', 'today']);

export const LINK_SYSTEM = `You read one passage of a person's health note and list the links it states between the items given.
Rules:
- Use only the items listed and only the link types listed, exactly as written. "${THIS_VISIT}" is the visit the note is from.
- Only links the passage says in words. Never guess, never use medical knowledge, never add items.
- A link the note denies or only discusses is not a link: "not for", "did not start", "consider starting", "no se inició", "stopped last year" (not this visit).
- "quote" is the exact words from the passage that say it (copy them, same language).
Answer with JSON only: {"links":[{"a":"<item>","rel":"<link type>","b":"<item>","quote":"<exact words>"}]}. If there are none: {"links":[]}.`;

/** Counts for one passage or a whole run. Every drop has a reason, so the bench can count what the AI made up. */
export type LinkCounts = {
  passages: number;
  asked: number;
  cached: number;
  skipped: number;
  proposed: number;
  kept: number;
  badJson: number;
  unknownEnd: number;
  /** The AI named a rel it may not make (counted apart: a health-meaning rel is a safety signal). */
  relNotAllowed: number;
  healthMeaning: number;
  duplicate: number;
} & Record<DropReason, number>;
export const emptyCounts = (): LinkCounts => ({
  passages: 0,
  asked: 0,
  cached: 0,
  skipped: 0,
  proposed: 0,
  kept: 0,
  badJson: 0,
  unknownEnd: 0,
  relNotAllowed: 0,
  healthMeaning: 0,
  duplicate: 0,
  'no-quote': 0,
  'no-a': 0,
  'no-b': 0,
  'no-cue': 0,
  denied: 0,
});
const addCounts = (a: LinkCounts, b: LinkCounts) => {
  for (const k of Object.keys(a) as (keyof LinkCounts)[]) a[k] += b[k];
};

/** A grounded link, by keys (stable across rebuilds). */
export type FoundLink = { a_key: string; rel: string; b_key: string; quote: string };
type Cached = { links: FoundLink[]; counts: LinkCounts };
/** Where answers are kept between runs (the app: a kv table; tests: a Map). */
export type LinkCache = { get(key: string): Cached | undefined | Promise<Cached | undefined>; set(key: string, v: Cached): void | Promise<void> };
export const memoryCache = (): LinkCache & { size(): number } => {
  const m = new Map<string, Cached>();
  return { get: (k) => m.get(k), set: (k, v) => void m.set(k, v), size: () => m.size };
};

export type LinkModel = {
  ask: AskModel;
  /** Model name for the origin (`ai:<model>@<prompt rev>`). */
  model: string;
  /** True when the answer comes from a cloud model (the person's own key). */
  cloud: boolean;
  /**
   * Leave private passages, things and lines out (sensitive-cloud.ts `hideSensitiveFor(cloud)`: a cloud model the
   * person did not let see sensitive results). Missing: the same as `cloud` (fail closed).
   */
  hideSensitive?: boolean;
};
export type ExtractDeps = LinkModel & {
  scope: string;
  run_id: string;
  schema?: CompiledSchema;
  cache?: LinkCache;
  signal?: AbortSignal;
  /** With a cloud model: the person allowed sending notes (consent.ts cloudAllows('notes')). */
  notesConsent?: boolean;
  now?: () => number;
};

/** Every line that names a private test, medicine or condition taken out (as reader/labs.ts withoutSensitive). */
export const withoutSensitive = (text: string) =>
  text
    .split('\n')
    .filter((l) => !isSensitiveName(l))
    .join('\n');

export const hidesSensitive = (m: Pick<LinkModel, 'cloud' | 'hideSensitive'>) => m.hideSensitive ?? m.cloud;

/** Why a passage is not read (null: read it). */
export function skipReason(p: NotePassage, things: readonly NoteThing[], m: Pick<LinkModel, 'cloud' | 'hideSensitive'>, notesConsent = false): string | null {
  if (!NOTE_KINDS.has(p.source.kind)) return 'not-a-note';
  if (!things.length) return 'no-things';
  if (m.cloud && !notesConsent) return 'no-notes-consent';
  if (hidesSensitive(m) && (p.sensitive || things.some((t) => t.sensitive))) return 'private';
  return null;
}

type End = { key: string; kind: string; names: readonly string[] } | 'source';
const fold = (s: string) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/^(dr|dra|doctor|doctora)\.?\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The rels the AI may offer for this passage, and the item pairs that allow each. */
function allowedRels(c: CompiledSchema, things: readonly NoteThing[], source: NotePassage['source']): string[] {
  const kinds = [...new Set(things.map((t) => t.kind))];
  const out = new Set<string>();
  for (const a of kinds) {
    for (const b of kinds) for (const r of c.aiRels(a, b)) out.add(r);
    for (const r of c.aiRels(a, source.kind)) out.add(r);
    for (const r of c.aiRels(source.kind, a)) out.add(r);
  }
  return [...out].filter((r) => REL_CUES[r]).sort();
}

/** The prompt for one passage (exported for the bench and the recorded answers). */
export function linkPrompt(text: string, things: readonly NoteThing[], rels: readonly string[]): string {
  const items = [...things.map((t) => `- ${t.name} (${t.kind.replace(/_/g, ' ')})`), `- ${THIS_VISIT} (the visit this note is from)`].join('\n');
  const types = rels.map((r) => `- ${r}: ${REL_HELP[r] ?? r}`).join('\n');
  return `Items:\n${items}\n\nLink types:\n${types}\n\nPassage:\n<<<\n${text}\n>>>`;
}

/** The links out of a model's answer (a JSON object with "links", or a bare array), or null when it isn't JSON. */
export function parseLinks(raw: string): { a: string; rel: string; b: string; quote: string }[] | null {
  const s = String(raw ?? '').replace(/```(?:json)?/g, '');
  const tries = [s.match(/\{[\s\S]*\}/)?.[0], s.match(/\[[\s\S]*\]/)?.[0]].filter(Boolean) as string[];
  for (const t of tries) {
    try {
      const j = JSON.parse(t) as unknown;
      const arr = Array.isArray(j) ? j : Array.isArray((j as { links?: unknown })?.links) ? (j as { links: unknown[] }).links : null;
      if (!arr) continue;
      return arr
        .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
        .map((x) => ({ a: String(x.a ?? ''), rel: String(x.rel ?? '').trim().toLowerCase(), b: String(x.b ?? ''), quote: String(x.quote ?? '') }));
    } catch {
      // try the next shape
    }
  }
  return null;
}

/** Which item a name the AI wrote is: the note itself, an exact name, then a contained name. */
function resolve(name: string, things: readonly NoteThing[]): End | null {
  const f = fold(name);
  if (!f) return null;
  if (SOURCE_NAMES.has(f) || f === fold(THIS_VISIT)) return 'source';
  const exact = things.find((t) => [t.name, ...t.names].some((n) => fold(n) === f));
  if (exact) return exact;
  const part = things.filter((t) => [t.name, ...t.names].some((n) => fold(n).length >= 3 && (f.includes(fold(n)) || fold(n).includes(f))));
  return part.length === 1 ? part[0] : null;
}

const kindOf = (e: End, source: NotePassage['source']) => (e === 'source' ? source.kind : e.kind);
const keyOf = (e: End, source: NotePassage['source']) => (e === 'source' ? source.key : e.key);
const linkEnd = (e: End) => (e === 'source' ? ('source' as const) : { names: [e.names[0] ?? '', ...e.names].filter(Boolean) });

/** Cache key: the passage's content, the things named, the model and the prompt. */
export const cacheKey = (p: NotePassage, things: readonly NoteThing[], m: Pick<LinkModel, 'model' | 'cloud' | 'hideSensitive'>) =>
  `links:${hash(`${p.h}|${things.map((t) => t.key).sort().join(',')}|${m.model}|${m.cloud ? 'cloud' : 'device'}|${hidesSensitive(m) ? 'hide' : 'all'}|${PROMPT_REV}`)}`;

/** Read one passage: ask (or reuse the cached answer), ground, return the links that hold. */
export async function extractLinks(p: NotePassage, things: readonly NoteThing[], deps: ExtractDeps): Promise<{ suggestions: Suggestion[]; links: FoundLink[]; counts: LinkCounts; skipped?: string }> {
  const counts = emptyCounts();
  counts.passages = 1;
  const skip = skipReason(p, things, deps, deps.notesConsent);
  if (skip) {
    counts.skipped = 1;
    return { suggestions: [], links: [], counts, skipped: skip };
  }
  const c = deps.schema ?? healthSchema();
  // With a cloud model, no private thing is offered and no private line is sent (belt and braces with skipReason).
  const hide = hidesSensitive(deps);
  const offered = hide ? things.filter((t) => !t.sensitive && !isSensitiveName(t.name)) : things;
  const text = hide ? withoutSensitive(p.text) : p.text;
  const rels = allowedRels(c, offered, p.source);
  if (!rels.length || !offered.length) {
    counts.skipped = 1;
    return { suggestions: [], links: [], counts, skipped: 'no-rels' };
  }
  const key = cacheKey(p, offered, deps);
  let got = await deps.cache?.get(key);
  if (got) counts.cached = 1;
  else {
    const raw = await deps.ask(LINK_SYSTEM, linkPrompt(text, offered, rels), deps.signal);
    counts.asked = 1;
    got = groundAnswer(raw, text, offered, p.source, c);
    await deps.cache?.set(key, got);
  }
  addCounts(counts, { ...got.counts, passages: 0, asked: 0, cached: 0, skipped: 0 });
  const at = (deps.now ?? Date.now)();
  const origin = `ai:${deps.model}@${PROMPT_REV}` as Origin;
  const suggestions = got.links.map(
    (l): Suggestion => ({ id: `sg:${hash(`${deps.scope}|${l.a_key}|${l.rel}|${l.b_key}|${p.id}`)}`, scope: deps.scope, a_key: l.a_key, rel: l.rel, b_key: l.b_key, passage_id: p.id, quote: l.quote, origin, run_id: deps.run_id, at }),
  );
  return { suggestions, links: got.links, counts };
}

/** Ground a model's raw answer against the passage text (pure; the bench and the cache use it). */
export function groundAnswer(raw: string, text: string, things: readonly NoteThing[], source: NotePassage['source'], c: CompiledSchema = healthSchema()): Cached {
  const counts = emptyCounts();
  const parsed = parseLinks(raw);
  if (!parsed) {
    counts.badJson = 1;
    return { links: [], counts };
  }
  const links: FoundLink[] = [];
  const seen = new Set<string>();
  for (const x of parsed) {
    counts.proposed++;
    let a = resolve(x.a, things);
    let b = resolve(x.b, things);
    if (!a || !b || (a === 'source' && b === 'source')) {
      counts.unknownEnd++;
      continue;
    }
    if (HEALTH_MEANING_RELS.includes(x.rel)) {
      counts.healthMeaning++;
      continue;
    }
    // The schema decides; ends given the wrong way round are turned (the AI's grammar, not its claim).
    if (!c.aiRels(kindOf(a, source), kindOf(b, source)).includes(x.rel)) {
      if (c.aiRels(kindOf(b, source), kindOf(a, source)).includes(x.rel) && x.rel !== 'switched to') [a, b] = [b, a];
      else {
        counts.relNotAllowed++;
        continue;
      }
    }
    const cue = REL_CUES[x.rel];
    if (!cue) {
      counts.relNotAllowed++;
      continue;
    }
    const g = groundLink({ text, quote: x.quote, a: linkEnd(a), b: linkEnd(b), cue });
    if (!g.ok) {
      counts[g.reason]++;
      continue;
    }
    const l: FoundLink = { a_key: keyOf(a, source), rel: x.rel, b_key: keyOf(b, source), quote: g.quote };
    const k = `${l.a_key}|${l.rel}|${l.b_key}`;
    if (seen.has(k)) {
      counts.duplicate++;
      continue;
    }
    seen.add(k);
    counts.kept++;
    links.push(l);
  }
  return { links, counts };
}

export type LinkJobItem = { passage: NotePassage; things: readonly NoteThing[] };
export type LinkJobResult = { suggestions: Suggestion[]; counts: LinkCounts; done: number; stopped: 'done' | 'limit' | 'busy' | 'aborted' | 'ai-stopped' };

/**
 * A low-priority run over several passages: stops when the signal aborts, when `busy()` says the person is using
 * the AI (Ask), when the AI call is stopped, or after `limit` passages that needed the AI (cached ones are free).
 */
export async function runLinkJob(items: readonly LinkJobItem[], deps: ExtractDeps & { limit?: number; busy?: () => boolean; onItem?: (done: number, total: number) => void }): Promise<LinkJobResult> {
  const counts = emptyCounts();
  const suggestions: Suggestion[] = [];
  const limit = deps.limit ?? PER_WINDOW;
  let done = 0;
  for (const it of items) {
    if (deps.signal?.aborted) return { suggestions, counts, done, stopped: 'aborted' };
    if (counts.asked >= limit) return { suggestions, counts, done, stopped: 'limit' };
    if (deps.busy?.()) return { suggestions, counts, done, stopped: 'busy' };
    try {
      const r = await extractLinks(it.passage, it.things, deps);
      addCounts(counts, r.counts);
      suggestions.push(...r.suggestions);
    } catch (e) {
      // The person asked something (runAI low jobs are stopped), or Stop was pressed: try again next idle window.
      const code = (e as { code?: string; name?: string })?.code ?? '';
      if (deps.signal?.aborted || code === 'stopped' || code === 'timeout' || code === 'slow' || /stopped|abort/i.test(String((e as Error)?.message ?? ''))) return { suggestions, counts, done, stopped: 'ai-stopped' };
      throw e;
    }
    done++;
    deps.onItem?.(done, items.length);
  }
  return { suggestions, counts, done, stopped: 'done' };
}

/**
 * The app's model for this job, or null when none may run it now. Gemma on the phone when it is loaded (nothing
 * leaves the phone); else the person's cloud model only with the background and notes consents. Low priority:
 * waits for an idle AI and is stopped as soon as the person asks something.
 */
export async function appLinkModel(): Promise<(LinkModel & { notesConsent: boolean; busy: () => boolean }) | null> {
  const ai = await import('@/lib/ai');
  const consent = await import('@/lib/consent');
  const { hideSensitiveFor, sensitiveCloudReady } = await import('@/lib/sensitive-cloud');
  await sensitiveCloudReady;
  const s = ai.aiState();
  const busy = () => ai.aiBusyNow();
  const run =
    (device: boolean): AskModel =>
    (system, user, signal) =>
      ai.runAI([{ type: 'text', text: user }], undefined, undefined, system, { low: true, background: true, tools: false, device, signal });
  if (s.status === 'ready') return { ask: run(true), model: `gemma4-${ai.MODEL.id}`, cloud: false, hideSensitive: false, notesConsent: false, busy };
  if (ai.usingCloud(s) && consent.cloudAllows('background') && consent.cloudAllows('notes'))
    return { ask: run(false), model: s.engine, cloud: true, hideSensitive: hideSensitiveFor(ai.usingCloud(s)), notesConsent: true, busy };
  return null;
}
