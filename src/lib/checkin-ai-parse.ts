/** Checks the check-in AI's answer (checkin-ai.ts): tap questions only, nothing sensitive, at most 2. Pure. */
import type { MessageKey } from '@/i18n';
import type { CheckQ } from '@/lib/profile-checkin';
import { isSensitiveName } from '@/lib/sensitive';

/** Topics never asked about in a check-in (also kept off Home and notifications elsewhere). */
const OFF_LIMITS = /\b(hiv|aids|std|sti|sexual|syphilis|chlamydia|gonorrh|herpes|hepatitis b|hep b|pregnan|abortion|drug (test|screen)|overdose|suicid|self[- ]harm|kill)\b/i;

const clip = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const idOf = (s: string) => {
  let h = 0;
  for (const ch of s.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return `ai:${(h >>> 0).toString(36)}`;
};

/** The AI's JSON → check-in questions (tap answers only). Bad or off-limits ones are dropped. */
export function fromAI(raw: unknown, max = 2): CheckQ[] {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { questions?: unknown }).questions) ? (raw as { questions: unknown[] }).questions : [];
  const out: CheckQ[] = [];
  for (const x of list) {
    if (out.length >= max || !x || typeof x !== 'object') continue;
    const q = clip((x as { q?: unknown }).q, 160);
    const opts = Array.isArray((x as { options?: unknown }).options) ? ((x as { options: unknown[] }).options as { label?: unknown; fact?: unknown }[]) : [];
    const options = opts
      .map((o) => ({ label: clip(o?.label, 40), fact: clip(o?.fact, 120) }))
      .filter((o) => o.label)
      .slice(0, 4)
      .map((o) => (o.fact ? o : { label: o.label }));
    if (q.length < 8 || !q.endsWith('?') || options.length < 2) continue;
    const words = [q, ...options.map((o) => `${o.label} ${'fact' in o ? o.fact : ''}`)].join(' ');
    if (OFF_LIMITS.test(words) || isSensitiveName(words)) continue;
    out.push({ id: idOf(q), kind: 'choice', text: q as MessageKey, vars: {}, options, category: 'other', ai: true, priority: 6 });
  }
  return out;
}

