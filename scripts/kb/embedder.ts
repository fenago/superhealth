/** EmbeddingGemma 2 on the Mac (ONNX, via scripts/graph-testset/hf-embedder.ts) as a knowledge-base embedder. */
import type { KbEmbedder } from '@/lib/kb/write';
import { queryText } from '@/lib/graph/vectors';
import { hfEmbedder } from '../graph-testset/hf-embedder';

export async function kbEmbedder(): Promise<(KbEmbedder & { save(): void }) | null> {
  const e = (await hfEmbedder()) as any;
  if (!e) return null;
  return {
    model: e.model,
    dim: e.dim,
    embedDocs: (texts) => e.embed(texts),
    embedQuery: async (q) => (await e.embed([queryText(q)]))[0],
    save: () => e.save(),
  };
}
