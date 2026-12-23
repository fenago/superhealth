/** Which AI answers right now, in plain words, and how much it can read at once (the chat's quiet model line). */
import { useEffect, useState } from 'react';

import { cloudProvider, DEVICE_MODELS, useAI } from '@/lib/ai';
import { CLOUD_CONTEXT } from '@/lib/ai-context';
import { ollamaModelName } from '@/lib/ai-engine';
import { useCloudConsent, type CloudProvider } from '@/lib/consent';
import { getModelList, type ModelList } from '@/lib/model-cache';

export const COMPANY: Record<CloudProvider, string> = { google: 'Google', anthropic: 'Anthropic', ollama: 'Ollama' };
/** "Standard (3 GB)" → "Standard". */
const plain = (s: string) => s.replace(/\s*\(.*\)$/, '');

/** The models each saved key can use, only for companies the person agreed to. */
export function useCloudLists(): Partial<Record<CloudProvider, ModelList>> {
  const ai = useAI();
  const g = useCloudConsent('google').agreed && ai.hasKey;
  const a = useCloudConsent('anthropic').agreed && ai.hasAnthropicKey;
  const o = useCloudConsent('ollama').agreed && ai.hasOllamaKey;
  const [lists, setLists] = useState<Partial<Record<CloudProvider, ModelList>>>({});
  useEffect(() => {
    let live = true;
    const want = ([['google', g], ['anthropic', a], ['ollama', o]] as const).filter(([, on]) => on).map(([p]) => p);
    Promise.all(want.map(async (p) => [p, await getModelList(p).catch(() => null)] as const))
      .then((r) => live && setLists(Object.fromEntries(r.filter(([, l]) => l))))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [g, a, o]);
  return lists;
}

export function useModelNow(lists: Partial<Record<CloudProvider, ModelList>>): { name: string; provider: CloudProvider | null; window: number } {
  const ai = useAI();
  const provider = cloudProvider(ai);
  if (!provider) {
    const size = DEVICE_MODELS.find((m) => m.id === ai.deviceModel)?.name ?? '';
    return { name: `Gemma 4 ${plain(size)}`.trim(), provider, window: ai.phoneWindow };
  }
  const m = lists[provider]?.curated.all.find((x) => x.id === ai.engine);
  return { name: m?.name ?? ollamaModelName(ai.engine), provider, window: m?.window ?? CLOUD_CONTEXT[provider] };
}
