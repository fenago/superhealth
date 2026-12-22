/**
 * The chat side of loop 10 (health-graph/answer-feedback.ts): "Helpful" / "Not right" under an answer, a correction
 * typed right after one, the buttons tapped in it, and a next step marked Done later. Everything is kept in the
 * person's graph database on this phone; a fact said in "What was wrong?" goes to the "I noticed" inbox, where it
 * becomes a record only on their Yes. Never sent anywhere.
 */
import { useSyncExternalStore } from 'react';

import { CORRECTION_MS, isCorrection, noteStepDone, noteTap, rateAnswer, type AnswerMeta, type Verdict } from '@/lib/health-graph/answer-feedback';
import { learnFromExchange } from '@/lib/learn-exchange';
import { routeQuestion } from '@/lib/router/router';
import { liveGraph } from '@/lib/graph-ui/use-graph';

export type { Verdict };
/** What the panel knows about one answer. */
export type RatedAnswer = { person: string; answerAt: number; question: string; answer: string; refs: readonly string[]; model: string | null };

/** The router's pick for the question (its skill id), kept with the label. Never throws. */
function routeOf(question: string): string | null {
  try {
    const r = routeQuestion(question);
    return r.kind === 'skill' ? r.id : r.kind;
  } catch {
    return null;
  }
}
const metaOf = (a: RatedAnswer): AnswerMeta => ({ answerAt: a.answerAt, question: a.question, route: routeOf(a.question), model: a.model, refs: a.refs });

/* ---- the label on each answer, for the buttons (screen state; the record of it is in the graph database) ---- */
const shown = new Map<string, Verdict | null>();
const subs = new Set<() => void>();
let version = 0;
const key = (person: string, at: number) => `${person}|${at}`;
const emit = () => {
  version++;
  subs.forEach((f) => f());
};
export function useVerdict(person: string, at: number): Verdict | null {
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
    () => version,
    () => version,
  );
  return shown.get(key(person, at)) ?? null;
}

/**
 * "Helpful" or "Not right" (null takes it back), with an optional "What was wrong?". A fact in the note goes to the
 * "I noticed" inbox (not in a private chat). Returns how many facts were sent there, and whether this kind of
 * question now gets the careful rule.
 */
export async function rateChatAnswer(a: RatedAnswer, verdict: Verdict | null, o: { note?: string; useProfile?: boolean } = {}): Promise<{ saved: boolean; noticed: number; careful: boolean }> {
  shown.set(key(a.person, a.answerAt), verdict);
  emit();
  const g = await liveGraph(a.person).catch(() => null);
  if (!g) return { saved: false, noticed: 0, careful: false };
  const r = await rateAnswer(g.sql, a.person, metaOf(a), verdict, o.note ?? null).catch(() => null);
  const note = o.note?.trim();
  const noticed = verdict === 'wrong' && note && o.useProfile !== false ? await learnFromExchange(a.person, note, a.answer, { ref: `chat:${a.answerAt.toString(36)}` }).catch(() => 0) : 0;
  return { saved: !!r, noticed, careful: !!r?.careful };
}

/** A button in an answer was tapped (a screen it offered). Never throws. */
export function tapInAnswer(a: RatedAnswer, route: string, promise?: string | null): void {
  void liveGraph(a.person)
    .then((g) => (g ? noteTap(g.sql, a.person, metaOf(a), { route, promise }) : undefined))
    .catch(() => {});
}

/**
 * The person is about to send `said`. If the message before is an AI answer, sent within 15 minutes, and `said`
 * corrects it ("no, I stopped that", "that's wrong"), it is kept as a correction on that answer. The message itself
 * still goes to the chat as usual (its facts reach the "I noticed" inbox there). Returns true when it was one.
 */
export function noteChatCorrection(o: { person: string; said: string; prev: { at: number; text: string; by: string; cites?: { ref: string }[] } | undefined; asked: string | undefined; model: string | null; now?: number }): boolean {
  const p = o.prev;
  if (!p || p.by !== 'ai' || !o.asked || (o.now ?? Date.now()) - p.at > CORRECTION_MS || !isCorrection(o.said, p.text)) return false;
  void rateChatAnswer({ person: o.person, answerAt: p.at, question: o.asked, answer: p.text, refs: (p.cites ?? []).map((c) => c.ref), model: o.model }, 'correction', { note: o.said, useProfile: false });
  return true;
}

/** A next step was marked Done (next-steps/log.ts): answers whose button led there count as positives. Never throws. */
export function stepDoneAfterAnswer(person: string, step: { route?: string | null; promise?: string | null }): void {
  void liveGraph(person, 1500)
    .then((g) => (g ? noteStepDone(g.sql, person, step) : 0))
    .catch(() => 0);
}
