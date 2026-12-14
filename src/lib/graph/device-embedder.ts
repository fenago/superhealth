/**
 * EmbeddingGemma 2 on the phone (docs/architecture/graph-core.md §6): the full 740M model (text,
 * images and audio), through react-native-litert-lm. If the phone can't load it, the 270M text model
 * is the fallback; each stored vector records which model made it, so the two are never mixed.
 * The model is loaded only while in use and freed a minute later, so it never takes memory from
 * Gemma 4 while that answers.
 */
import { aiLib } from '@/lib/ai';
import AsyncStorage from '@/lib/store';
import { DIM, type Embedder } from '@/lib/graph/vectors';

export const EMBED_FULL = {
  model: 'embeddinggemma-2-740m',
  url: 'https://huggingface.co/litert-community/embeddinggemma-2-740m-litert-lm/resolve/main/embeddinggemma-2-740m.litertlm',
};
export const EMBED_TEXT = {
  model: 'embeddinggemma-2-text-270m',
  url: 'https://huggingface.co/litert-community/embeddinggemma-2-text-270m-litert-lm/resolve/main/embeddinggemma-2-text-270m.litertlm',
};
const FALLBACK_KEY = 'graph-embed-fallback';
const READY_KEY = 'graph-embed-ready';

let engine: any = null;
let using: typeof EMBED_FULL | null = null;
let loading: Promise<boolean> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let progress: ((p: number) => void) | null = null;

export const embedderSupported = () => !!aiLib()?.createEmbedder;
/** True once a model has been downloaded on this phone (then search works without a download). */
export const embedderDownloaded = async () => (await AsyncStorage.getItem(READY_KEY).catch(() => null)) === '1';
export const onEmbedProgress = (f: ((p: number) => void) | null) => (progress = f);

export function freeEmbedder() {
  try {
    engine?.close?.();
  } catch {}
  engine = null;
}

async function load(): Promise<boolean> {
  const L = aiLib();
  if (!L?.createEmbedder) return false;
  if (timer) clearTimeout(timer);
  timer = setTimeout(freeEmbedder, 60_000);
  if (engine) return true;
  if (!loading)
    loading = (async () => {
      const fellBack = (await AsyncStorage.getItem(FALLBACK_KEY).catch(() => null)) === '1';
      for (const m of fellBack ? [EMBED_TEXT] : [EMBED_FULL, EMBED_TEXT]) {
        try {
          const e = L.createEmbedder();
          await e.loadModel(m.url, { backend: 'cpu' }, (p: number) => progress?.(p));
          engine = e;
          using = m;
          await AsyncStorage.setItem(READY_KEY, '1');
          if (m === EMBED_TEXT && !fellBack) await AsyncStorage.setItem(FALLBACK_KEY, '1');
          return true;
        } catch {
          // Not enough memory or a failed download: try the smaller text model.
        }
      }
      return false;
    })().finally(() => (loading = null));
  return loading;
}

/** The phone's embedder, or null when this build or phone can't run one. */
export async function deviceEmbedder(): Promise<Embedder | null> {
  if (!(await load()) || !using) return null;
  const m = using;
  return {
    model: m.model,
    dim: DIM,
    async embed(texts) {
      if (!(await load())) throw new Error('embedder unavailable');
      if (engine.embedBatch) return (await engine.embedBatch(texts, { normalize: true, outputSize: DIM })).map((v: Float32Array) => Float32Array.from(v));
      const out: Float32Array[] = [];
      for (const t of texts) out.push(Float32Array.from(await engine.embed(t, { normalize: true, outputSize: DIM })));
      return out;
    },
  };
}

/** A photo or recording as a vector, in the same space as text (full model only). */
export async function embedMedia(kind: 'image' | 'audio', path: string): Promise<Float32Array | null> {
  if (!(await load()) || using !== EMBED_FULL) return null;
  try {
    return Float32Array.from(await engine.embed([{ type: kind, path }], { normalize: true, outputSize: DIM }));
  } catch {
    return null;
  }
}
