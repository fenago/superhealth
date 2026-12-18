/**
 * Switches for the graph benchmark (scripts/graph-bench.ts) only: each turns one part of how the chat
 * answers from records off, to measure what that part adds. The app never changes them; all stay on.
 *   graphSearch: search ranks by the graph's things and links, not only by words and meaning (kb/search.ts)
 *   recordFacts: the records search found, written out in code with their links and dates (health-graph/facts.ts)
 *   helpers:     the facts worked out for kinds of question (next booking, what is owed, latest vs goal, trends…)
 *   cards:       fact cards for the things the question names: state, dated links, the others of the kind (health-graph/cards.ts)
 *   selfLearn:   the self-learning loops in the chat (health-graph/self-learn.ts: learned words, gaps, stricter number
 *                rules). On on the phone; off in Mac scripts (bench, harvest, selftests), so a run's prompts never
 *                depend on the questions asked before them. Its own selftest turns it on.
 */
const onPhone = typeof navigator !== 'undefined' && (navigator as { product?: string }).product === 'ReactNative';
export const benchSwitches = { graphSearch: true, recordFacts: true, helpers: true, cards: true, selfLearn: onPhone };
