/**
 * "Re-read everything": after switching to a bigger AI (own Google or Anthropic key), go over the
 * person's saved records again. Rebuilds the search index, looks again for duplicates (suggested
 * only) and re-reads the newest lab report with the AI now in use. Nothing is confirmed for them.
 */
import { aiReady, aiState } from '@/lib/ai';
import { suggestSameAs } from '@/lib/graph/builder';
import { loadGraph, refreshIndex } from '@/lib/graph/store';

export type ReStep = 'index' | 'same' | 'labs' | 'done';

export async function reanalyze(personId: string, lang: string, onStep?: (s: ReStep) => void): Promise<{ indexed: number; same: number; labs: number }> {
  onStep?.('index');
  const indexed = await refreshIndex(personId).catch(() => 0);
  onStep?.('same');
  const same = await suggestSameAs(await loadGraph(personId)).catch(() => 0);
  let labs = 0;
  if (aiReady(aiState())) {
    onStep?.('labs');
    try {
      const { labReports } = await import('@/lib/repo');
      const { analyzeReport } = await import('@/lib/lab-analysis');
      const reps = (await labReports.list(personId)).slice(0, 3);
      for (const r of reps) {
        await analyzeReport(personId, r.id, lang as never).then(() => labs++).catch(() => {});
      }
    } catch {}
  }
  onStep?.('done');
  return { indexed, same, labs };
}
