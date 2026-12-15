/**
 * A model running on THIS computer, for the AI half of the reader bench. Never a cloud service:
 * any address that is not this machine is refused.
 *
 *   READER_BENCH_MODEL  the model name the local server knows (e.g. "gemma4:e4b" in Ollama)
 *   READER_BENCH_URL    an OpenAI-compatible base URL on this machine (default http://127.0.0.1:11434/v1,
 *                       Ollama's; llama.cpp's llama-server, LM Studio and mlx_lm.server speak the same API)
 *
 * See README.md in this folder for how to run Gemma 4 on a Mac.
 */
declare const process: { env: Record<string, string | undefined> };

export type LocalModel = { url: string; model: string; ask(system: string, user: string): Promise<string> };

const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|::1)$/i;

/** The local model, or why there is none (no env var, a non-local address, or nothing answering). */
export async function localModel(): Promise<LocalModel | { skip: string }> {
  const model = process.env.READER_BENCH_MODEL?.trim();
  if (!model) return { skip: 'no local Gemma (set READER_BENCH_MODEL)' };
  const url = (process.env.READER_BENCH_URL?.trim() || 'http://127.0.0.1:11434/v1').replace(/\/+$/, '');
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return { skip: `READER_BENCH_URL is not a URL: ${url}` };
  }
  if (!LOOPBACK.test(host)) return { skip: `READER_BENCH_URL must be on this computer (localhost), not ${host}` };
  try {
    const r = await fetch(`${url}/models`, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return { skip: `no local Gemma (${url}/models answered ${r.status})` };
  } catch {
    return { skip: `no local Gemma (nothing answering at ${url})` };
  }
  return {
    url,
    model,
    async ask(system, user) {
      const r = await fetch(`${url}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
        signal: AbortSignal.timeout(300_000),
      });
      const j = (await r.json().catch(() => ({}))) as { choices?: { message?: { content?: string } }[]; error?: unknown };
      if (!r.ok) throw new Error(`local model answered ${r.status}: ${JSON.stringify(j.error ?? j).slice(0, 200)}`);
      return j.choices?.[0]?.message?.content ?? '';
    },
  };
}
