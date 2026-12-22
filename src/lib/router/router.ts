/**
 * The question router: a fast first guess at which skill (src/lib/skills.ts) a question needs, on the phone.
 *
 * Why this design (docs: training/question-router/README.md): a fastText-style classifier (hashed words, word pairs
 * and character 3-4-grams → a mean of 32 numbers → one layer to 101 labels) is 1.2 MB, needs no download, and runs
 * in well under a millisecond in plain TypeScript, so it can answer before anything else is ready. EmbeddingGemma,
 * already in the app, is ~10x slower per question on an older phone, only exists after a large download, and its
 * skill match was measured as useful only when confident; it stays as the meaning signal inside pickSkills.
 *
 * Safety: the hard-coded 911/988 rules (red-flags.ts) run FIRST and always win. When they fire, the router says
 * nothing. When the router itself thinks a question sounds like an emergency ('red_flag') it also says nothing,
 * so a model guess can never steer an emergency toward an ordinary tool; the rules and the full answer path decide.
 *
 * Trained on synthetic questions only (training/question-router). Pure: no native modules (bun-testable).
 */
import { detectRedFlags } from '@/lib/red-flags';
import { ROUTER_B64, ROUTER_LABELS } from '@/lib/router/model-data';
import { routerFeatures } from '@/lib/router/features';

type Model = { buckets: number; dim: number; classes: number; scale: Float32Array; emb: Int8Array; wo: Float32Array; bo: Float32Array };
let model: Model | null = null;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function decode64(s: string): Uint8Array {
  const look = new Uint8Array(128);
  for (let i = 0; i < B64.length; i++) look[B64.charCodeAt(i)] = i;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((s.length / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < s.length; i += 4) {
    const n = (look[s.charCodeAt(i)] << 18) | (look[s.charCodeAt(i + 1)] << 12) | (look[s.charCodeAt(i + 2)] << 6) | look[s.charCodeAt(i + 3)];
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

/** Load the weights once (about 10 ms the first time on an older phone; nothing after). */
export function loadRouter(): Model {
  if (model) return model;
  const b = decode64(ROUTER_B64);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'QRT1') throw new Error('router: bad weights');
  const buckets = dv.getUint32(4, true);
  const dim = dv.getUint32(8, true);
  const classes = dv.getUint32(12, true);
  let o = 20;
  // Copies, so the typed arrays are aligned whatever the offset.
  const f32 = (n: number) => {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++, o += 4) a[i] = dv.getFloat32(o, true);
    return a;
  };
  const scale = f32(buckets);
  const emb = new Int8Array(b.buffer.slice(b.byteOffset + o, b.byteOffset + o + buckets * dim));
  o += buckets * dim;
  const wo = f32(classes * dim);
  const bo = f32(classes);
  model = { buckets, dim, classes, scale, emb, wo, bo };
  return model;
}

export type RouteGuess = { id: string; p: number }[];

/**
 * The person's own small nudge per label (router/learn.ts: from which screen they opened after an answer, and the
 * answers they marked "Not right"), added to the scores before the softmax. Bounded there (±ROUTER_BIAS_MAX); never
 * for 'none' or 'red_flag', and the 911/988 rules still run first. Null: no nudge (tests, a new person).
 */
export const ROUTER_BIAS_MAX = 0.75;
let biasOf: (() => ReadonlyMap<string, number> | null) | null = null;
export function setRouterBiasSource(f: (() => ReadonlyMap<string, number> | null) | null): void {
  biasOf = f;
}
const NEVER_BIASED = new Set(['none', 'red_flag']);

/** Probabilities for every label, best first (top n). Empty for text with no words. `bias`: per-label nudges (default: the person's). */
export function routerScores(text: string, n = 3, bias: ReadonlyMap<string, number> | null = safeBias()): RouteGuess {
  const m = loadRouter();
  const f = routerFeatures(text, m.buckets);
  if (!f.length) return [];
  const v = new Float32Array(m.dim);
  for (const k of f) {
    const s = m.scale[k];
    const row = k * m.dim;
    for (let d = 0; d < m.dim; d++) v[d] += m.emb[row + d] * s;
  }
  for (let d = 0; d < m.dim; d++) v[d] /= f.length;
  const z = new Float32Array(m.classes);
  let max = -Infinity;
  for (let c = 0; c < m.classes; c++) {
    let s = m.bo[c];
    const row = c * m.dim;
    for (let d = 0; d < m.dim; d++) s += m.wo[row + d] * v[d];
    const label = ROUTER_LABELS[c];
    const nudge = bias && !NEVER_BIASED.has(label) ? (bias.get(label) ?? 0) : 0;
    z[c] = s + Math.max(-ROUTER_BIAS_MAX, Math.min(ROUTER_BIAS_MAX, Number.isFinite(nudge) ? nudge : 0));
    if (s > max) max = s;
  }
  let sum = 0;
  for (let c = 0; c < m.classes; c++) sum += z[c] = Math.exp(z[c] - max);
  return [...z]
    .map((p, c) => ({ id: ROUTER_LABELS[c], p: p / sum }))
    .sort((a, b) => b.p - a.p)
    .slice(0, n);
}

function safeBias(): ReadonlyMap<string, number> | null {
  try {
    return biasOf?.() ?? null;
  } catch {
    return null;
  }
}

/** At or above this the guess is "confident" (right 92% of the time on held-out set B). */
export const ROUTER_MIN_P = 0.5;

export type Route =
  | { kind: 'emergency'; level: '911' | '988' } // the hard-coded rules fired: show their card, no skill guess
  | { kind: 'abstain'; why: 'low' | 'red_flag' | 'none' | 'empty'; p?: number } // the current path decides
  | { kind: 'skill'; id: string; p: number; weight: number; alt: RouteGuess };

/**
 * How much the guess counts in pickSkills, by confidence. Tuned on held-out set A, checked on set B
 * (scripts/question-router-selftest.ts): a confident guess leads; a weak one still adds a nudge the word rules
 * and meaning can outvote.
 */
export function routerWeight(p: number): number {
  return p >= ROUTER_MIN_P ? 12 : p >= 0.2 ? 10 : p >= 0.08 ? 6 : 0;
}

/**
 * The fast first guess. The 911/988 rules first, always; then the model.
 * `route.kind === 'skill'` is a hint for the picker (skills.ts pickSkills, as `router` + `routerWeight`), never an
 * action by itself. 'abstain' with why 'none' and p >= ROUTER_MIN_P means "just talk, no tool needed".
 */
export function routeQuestion(text: string): Route {
  const flag = detectRedFlags(text);
  if (flag.level) return { kind: 'emergency', level: flag.level };
  const top = routerScores(text, 3);
  if (!top.length) return { kind: 'abstain', why: 'empty' };
  // A question the model thinks sounds urgent is never sent to an ordinary tool by the model.
  if (top.some((t) => t.id === 'red_flag' && (t === top[0] || t.p >= 0.2))) return { kind: 'abstain', why: 'red_flag' };
  if (top[0].id === 'none') return { kind: 'abstain', why: 'none', p: top[0].p };
  const weight = routerWeight(top[0].p);
  if (!weight) return { kind: 'abstain', why: 'low', p: top[0].p };
  return { kind: 'skill', id: top[0].id, p: top[0].p, weight, alt: top.slice(1).filter((t) => t.id !== 'none' && t.id !== 'red_flag') };
}
