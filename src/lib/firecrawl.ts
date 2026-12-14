import {
  buildAgent,
  buildCrawl,
  buildMap,
  buildScrape,
  buildSearch,
  CRAWL_MAX,
  FIRECRAWL_API,
  parseAgentStatus,
  parseCrawlStatus,
  parseMap,
  parseScrape,
  parseSearch,
  reasonForStatus,
  type AgentStatus,
  type CrawlStatus,
  type FcReason,
  type PageText,
} from '@/lib/firecrawl-parse';
import { getSearchKey, SearchError } from '@/lib/search';

export * from '@/lib/firecrawl-parse';

/**
 * Web research (More → Premium search → Open web research): the person's own Firecrawl key, used for
 * whatever they type. Five modes: search, read a page (scrape), map a site, crawl a site, agent.
 *
 * - Endpoints checked against docs.firecrawl.dev on 2026-12-14 (API v2):
 *   POST /search, POST /scrape, POST /map, POST /crawl + GET/DELETE /crawl/{id},
 *   POST /agent + GET /agent/{id} (no documented cancel for the agent: we stop watching).
 * - Privacy: only what the person types is sent, with their key, straight from the phone to
 *   api.firecrawl.dev. Nothing from their profile or record is ever added.
 * - Request builders and response parsers are pure, in firecrawl-parse.ts (scripts/firecrawl-selftest.ts). The key never
 *   appears in errors.
 */


const BASE: Record<FcReason, SearchError['code']> = {
  'no-key': 'no-key',
  'bad-key': 'bad-key',
  credits: 'credits',
  rate: 'credits',
  timeout: 'network',
  network: 'network',
  'bad-url': 'other',
  failed: 'other',
  other: 'other',
};

/** A SearchError (so existing handlers still work) that also carries the exact reason. */
export class FirecrawlError extends SearchError {
  constructor(
    public reason: FcReason,
    msg?: string,
  ) {
    super(BASE[reason], msg ?? reason);
  }
}

/* ---------------- client ---------------- */

async function call(path: string, init: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<unknown> {
  const key = await getSearchKey().catch(() => null);
  if (!key) throw new FirecrawlError('no-key');
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, init.timeoutMs ?? 30_000);
  const onAbort = () => ctl.abort();
  init.signal?.addEventListener('abort', onAbort);
  let r: Response;
  try {
    r = await fetch(path.startsWith('https://') ? path : `${FIRECRAWL_API}${path}`, {
      method: init.method ?? 'POST',
      signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new FirecrawlError(timedOut ? 'timeout' : init.signal?.aborted ? 'other' : 'network', init.signal?.aborted ? 'cancelled' : undefined);
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener('abort', onAbort);
  }
  if (!r.ok) throw new FirecrawlError(reasonForStatus(r.status), `firecrawl ${r.status}`);
  return r.json().catch(() => ({}));
}

const jobId = (j: unknown) => {
  const id = (j as { id?: unknown } | null)?.id;
  return typeof id === 'string' ? id : '';
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((res) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      res();
    });
  });

export async function fcSearch(query: string, pages: boolean, signal?: AbortSignal) {
  return parseSearch(await call('/search', { body: buildSearch(query, { pages }), timeoutMs: pages ? 90_000 : 30_000, signal }));
}

export async function fcScrape(url: string, signal?: AbortSignal): Promise<PageText> {
  const p = parseScrape(await call('/scrape', { body: buildScrape(url), timeoutMs: 75_000, signal }));
  if (!p || !p.markdown) throw new FirecrawlError('failed', 'empty page');
  return { ...p, url: p.url || url };
}

export async function fcMap(url: string, search?: string, signal?: AbortSignal) {
  return parseMap(await call('/map', { body: buildMap(url, search), timeoutMs: 60_000, signal }));
}

/** Start a crawl and watch it, calling onProgress every few seconds. Abort the signal to cancel it at Firecrawl. */
export async function fcCrawl(url: string, limit: number, onProgress: (s: CrawlStatus) => void, signal: AbortSignal): Promise<CrawlStatus> {
  const id = jobId(await call('/crawl', { body: buildCrawl(url, limit), signal }));
  if (!id) throw new FirecrawlError('failed', 'no job id');
  const cancel = () => call(`/crawl/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
  const until = Date.now() + 15 * 60_000;
  for (;;) {
    await sleep(2500, signal);
    if (signal.aborted) {
      await cancel();
      throw new FirecrawlError('other', 'cancelled');
    }
    const s = parseCrawlStatus(await call(`/crawl/${encodeURIComponent(id)}`, { method: 'GET', signal }));
    onProgress(s);
    if (s.status === 'failed') throw new FirecrawlError('failed', 'crawl failed');
    if (s.status === 'cancelled') throw new FirecrawlError('other', 'cancelled');
    if (s.status === 'completed') {
      // Big crawls come back in parts; follow `next` a few times (only on Firecrawl's own address).
      let next = s.next;
      for (let i = 0; next && next.startsWith(FIRECRAWL_API) && i < 5 && s.pages.length < CRAWL_MAX; i++) {
        const more = parseCrawlStatus(await call(next, { method: 'GET', signal }));
        s.pages.push(...more.pages);
        next = more.next;
      }
      return s;
    }
    if (Date.now() > until) {
      await cancel();
      throw new FirecrawlError('timeout');
    }
  }
}

/** Start an agent run and watch it. Aborting only stops watching: Firecrawl has no documented cancel. */
export async function fcAgent(prompt: string, onStatus: (s: AgentStatus, seconds: number) => void, signal: AbortSignal): Promise<AgentStatus> {
  const id = jobId(await call('/agent', { body: buildAgent(prompt), signal }));
  if (!id) throw new FirecrawlError('failed', 'no job id');
  const t0 = Date.now();
  for (;;) {
    await sleep(4000, signal);
    if (signal.aborted) throw new FirecrawlError('other', 'cancelled');
    const s = parseAgentStatus(await call(`/agent/${encodeURIComponent(id)}`, { method: 'GET', signal }));
    onStatus(s, Math.round((Date.now() - t0) / 1000));
    if (s.status === 'failed') throw new FirecrawlError('failed', s.error ?? 'agent failed');
    if (s.status === 'completed') return s;
    if (Date.now() - t0 > 15 * 60_000) throw new FirecrawlError('timeout');
  }
}
