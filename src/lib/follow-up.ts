/**
 * Follow-up questions: "what should I do first?", "is it getting better?", "why?". On their own they name
 * nothing, so their records can't be found. These rules say when a question leans on an earlier one, and
 * which one. Plain code, no AI (en/es/ht).
 */
import { isWholeHealth } from '@/lib/health-graph/facts';

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[¿¡?!.,;:"’']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Words that point at something said before. */
const POINTS =
  /\b(it|its|that|this|those|these|them|they|one|ones|he|she|him|her|the first|the second|the other|eso|esto|esa|ese|esos|esas|estos|estas|ello|lo|la|los|las de|uno|una de|el primero|la segunda|sa a|sa yo|sa|li|yo|youn)\b/;
/** Ways to go on with the same subject without naming it. */
const GOES_ON =
  /^(and|but|so|why|how come|since|for how long|how long|when|where|what else|anything else|what about|how about|what now|now what|then|tell me more|more|explain|what should i|what do i do|what can i|should i|y|pero|por que|desde|cuando|donde|que mas|que debo|que hago|que puedo|debo|entonces|mas|explica|e|men|poukisa|depi|kile|ki kote|ki lot|kisa pou m|kisa m|eske m dwe|apre sa|plis|esplike)\b/;

/** Does this question lean on what was said before? */
export function isFollowUp(text: string): boolean {
  const t = plain(text);
  const n = t.split(' ').length;
  if (!t || n > 14 || isWholeHealth(text)) return false;
  return POINTS.test(t) || (n <= 9 && GOES_ON.test(t));
}

/** The earlier question this one is about (with the one before it, when that leaned on another), or null. */
export function aboutEarlier(text: string, history: readonly { role: 'me' | 'ai'; text: string }[]): string | null {
  if (!isFollowUp(text)) return null;
  const asked = history.filter((m) => m.role === 'me').map((m) => m.text.trim()).filter(Boolean);
  const said: string[] = [];
  for (let i = asked.length - 1; i >= 0 && said.length < 3; i--) {
    said.unshift(asked[i]);
    // A short question names little ("Has the dose changed?"), so the one before it still says what it is about.
    if (!isFollowUp(asked[i]) && plain(asked[i]).split(' ').length > 5) break;
  }
  return said.join('\n').slice(0, 400) || null;
}
