import type { Lang } from '@/lib/i18n';

/**
 * The request shape for Super Health AI (supabase/functions/ai-answer), kept pure so it can be
 * tested with bun: scripts/ai-selftest.ts checks nothing beyond the given parts is ever sent.
 */
export type AITask = 'chat' | 'photo' | 'summarize' | 'tool';
export type CloudPart = { type: 'text'; text: string } | { type: 'image'; base64: string; mime?: string };
export type CloudRequest = { task: AITask; lang?: Lang; system: string; parts: CloudPart[] };
export type CloudReply = { text: string; model: string; remaining: number | null };

/** Limits the function also enforces; checked here first so a request is never sent only to be refused. */
export const LIMITS = { systemChars: 16_000, textChars: 24_000, imageBytes: 2_500_000, images: 1 } as const;

/**
 * The exact body sent to the function. Pure, so a test can check that nothing beyond the
 * given parts (no ids, no location, no saved list unless it was already in the text) is sent.
 */
export function buildCloudBody(req: CloudRequest): { task: AITask; lang: Lang; system: string; parts: CloudPart[] } {
  let budget: number = LIMITS.textChars;
  let images = 0;
  const parts: CloudPart[] = [];
  for (const p of req.parts) {
    if (p.type === 'text') {
      const text = p.text.slice(0, Math.max(0, budget));
      budget -= text.length;
      if (text) parts.push({ type: 'text', text });
    } else if (p.base64 && images < LIMITS.images && p.base64.length * 0.75 <= LIMITS.imageBytes) {
      images++;
      parts.push({ type: 'image', base64: p.base64, mime: p.mime ?? 'image/jpeg' });
    }
  }
  return { task: req.task, lang: req.lang ?? 'en', system: req.system.slice(0, LIMITS.systemChars), parts };
}

