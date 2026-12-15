/**
 * The stop signal of the AI call running now (ai.ts runAI sets it). The cloud senders (cloud-ai.ts,
 * anthropic-ai.ts, ollama-ai.ts) pass it to fetch, so Stop and the time limit end the request itself,
 * not just the spinner. One AI call runs at a time, so one signal is enough.
 */
let current: AbortSignal | undefined;
export const setAISignal = (s: AbortSignal | undefined) => {
  current = s;
};
export const aiSignal = () => current;
