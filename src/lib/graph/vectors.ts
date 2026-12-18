/**
 * Vectors for the health graph (docs/architecture/graph-core.md §6). The full EmbeddingGemma 2
 * turns each point, passage, photo and recording into numbers; questions are compared by meaning.
 * Pure: the Embedder is passed in (the phone's is device-embedder.ts; the test set uses the same
 * model through ONNX on a laptop).
 */
import type { Point } from '@/lib/graph/points';

export type Embedder = {
  model: string; // e.g. 'embeddinggemma-2-740m'
  dim: number; // 768, 512, 256 or 128 (Matryoshka)
  /** One normalized vector per text, already prefixed with docText or queryText. */
  embed(texts: string[]): Promise<Float32Array[]>;
};

/** The vector size we store. Set by the Phase 1 measurement on the test set (graph-core.md §14). */
export const DIM = 256;

/** EmbeddingGemma 2's task prompts (model card: "Task Instruction Prefixes"). */
export const docText = (title: string, text: string) => `title: ${title.replace(/\|/g, '/') || 'none'} | text: ${text.slice(0, 2000)}`;
export const queryText = (q: string) => `task: search result | query: ${q}`;
export const pointDoc = (p: Point) => docText(p.kind.replace('_', ' '), p.text);

/** Cut a vector to `dim` numbers and make its length 1 again (Matryoshka truncation). */
export function fit(v: ArrayLike<number>, dim: number): Float32Array {
  const out = new Float32Array(Math.min(dim, v.length));
  let n = 0;
  for (let i = 0; i < out.length; i++) {
    out[i] = v[i];
    n += v[i] * v[i];
  }
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= n;
  return out;
}

export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

/** A short, stable hash of a text, so a row is re-embedded only when its text changes. */
export function textHash(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/** Split long text into passages of about 600 characters, on sentence ends when possible. */
export function passages(text: string, size = 600): string[] {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= size) return t ? [t] : [];
  const out: string[] = [];
  let i = 0;
  while (i < t.length) {
    let j = Math.min(t.length, i + size);
    if (j < t.length) {
      const stop = t.lastIndexOf('. ', j);
      if (stop > i + size / 2) j = stop + 1;
    }
    out.push(t.slice(i, j).trim());
    i = j;
  }
  return out;
}

export type Hit = { ref: string; score: number };

/** In-memory vectors for one person plus the approved layer. Search is a plain dot product. */
export class VectorIndex {
  private vecs = new Map<string, Float32Array>();
  private private_ = new Set<string>();
  constructor(readonly model: string) {}
  set(ref: string, v: Float32Array, meta?: { sensitive?: boolean }) {
    this.vecs.set(ref, v);
    if (meta?.sensitive) this.private_.add(ref);
    else this.private_.delete(ref);
  }
  /** The row was stored as sensitive (graph_vectors.sensitive): never matched for a cloud AI. */
  isSensitive(ref: string) {
    return this.private_.has(ref);
  }
  has(ref: string) {
    return this.vecs.has(ref);
  }
  get size() {
    return this.vecs.size;
  }
  /** Best matches above `floor`, best first. `keep` filters refs (person, sensitive, cloud). */
  search(q: Float32Array, k = 8, floor = 0, keep?: (ref: string) => boolean): Hit[] {
    const out: Hit[] = [];
    for (const [ref, v] of this.vecs) {
      if (keep && !keep(ref)) continue;
      const score = dot(q, v);
      if (score >= floor) out.push({ ref, score });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, k);
  }
}

/** Embed every point that isn't in the index yet, in batches. Returns how many were added. */
export async function indexPoints(index: VectorIndex, points: Point[], embedder: Embedder, batch = 16): Promise<number> {
  const todo = points.filter((p) => !index.has(p.ref));
  for (let i = 0; i < todo.length; i += batch) {
    const part = todo.slice(i, i + batch);
    const vs = await embedder.embed(part.map(pointDoc));
    part.forEach((p, j) => index.set(p.ref, fit(vs[j], embedder.dim)));
  }
  return todo.length;
}
