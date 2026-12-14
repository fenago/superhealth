/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * EmbeddingGemma 2 on a laptop (ONNX, q4) for the graph test set: the same model the phone runs
 * through LiteRT-LM. Not part of the app. Needs @huggingface/transformers installed in a folder
 * outside the app; point GRAPH_EMBED_MODULES at its node_modules. Vectors are cached on disk.
 */
import type { Embedder } from '../../src/lib/graph/vectors';
import { textHash } from '../../src/lib/graph/vectors';

declare const process: { env: Record<string, string | undefined> };
const fs: any = require('node:fs');

export async function hfEmbedder(): Promise<Embedder | null> {
  const mods = process.env.GRAPH_EMBED_MODULES;
  if (!mods) return null;
  const { pipeline } = require(`${mods}/@huggingface/transformers`);
  const ex = await pipeline('feature-extraction', 'onnx-community/embeddinggemma-2-ONNX', { device: 'cpu', dtype: 'q4' });
  const cacheFile = `${mods}/../embed-cache.json`;
  const cache: Record<string, number[]> = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
  let dirty = false;
  process.env.__save = '';
  const embedder: Embedder & { save(): void } = {
    model: 'embeddinggemma-2-onnx-q4',
    dim: 768,
    async embed(texts) {
      const miss = texts.filter((t) => !cache[textHash(t)]);
      if (miss.length) {
        const r = await ex(miss, { pooling: 'mean', normalize: true });
        r.tolist().forEach((v: number[], i: number) => (cache[textHash(miss[i])] = v.map((x) => Math.round(x * 1e5) / 1e5)));
        dirty = true;
      }
      return texts.map((t) => Float32Array.from(cache[textHash(t)]));
    },
    save() {
      if (dirty) fs.writeFileSync(cacheFile, JSON.stringify(cache));
    },
  };
  return embedder;
}
