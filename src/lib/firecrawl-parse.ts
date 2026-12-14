/**
 * Pure half of web research (src/lib/firecrawl.ts): request builders, response parsers and error
 * reasons for the Firecrawl v2 API. No imports, so scripts/firecrawl-selftest.ts runs without a phone.
 */
export const FIRECRAWL_API = 'https://api.firecrawl.dev/v2';

/** A finer reason than SearchError's code, for plain-word messages. */
export type FcReason = 'no-key' | 'bad-key' | 'credits' | 'rate' | 'timeout' | 'network' | 'bad-url' | 'failed' | 'other';

/** HTTP status → reason. */
export function reasonForStatus(status: number): FcReason {
  if (status === 401 || status === 403) return 'bad-key';
  if (status === 402) return 'credits';
  if (status === 429) return 'rate';
  if (status === 408 || status === 504) return 'timeout';
  return 'other';
}

/* ---------------- pure request builders ---------------- */

const clamp = (n: number | undefined, lo: number, hi: number, d: number) => Math.min(Math.max(Math.round(Number.isFinite(n as number) ? (n as number) : d), lo), hi);

/** "example.com/page" → "https://example.com/page". Null when it isn't a web address. */
export function normalizeUrl(input: string): string | null {
  const s = input.trim();
  if (!s || /\s/.test(s)) return null;
  const u = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  return /^https?:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#].*)?$/i.test(u) ? u : null;
}

const MARKDOWN = { formats: [{ type: 'markdown' }], onlyMainContent: true };

export function buildSearch(query: string, opts: { limit?: number; pages?: boolean } = {}) {
  const body: Record<string, unknown> = { query: query.trim().slice(0, 500), limit: clamp(opts.limit, 1, 20, 8) };
  if (opts.pages) body.scrapeOptions = MARKDOWN;
  return body;
}

export function buildScrape(url: string) {
  return { url, ...MARKDOWN, timeout: 60_000 };
}

export function buildMap(url: string, search?: string) {
  const body: Record<string, unknown> = { url, limit: 200 };
  if (search?.trim()) body.search = search.trim().slice(0, 200);
  return body;
}

export const CRAWL_DEFAULT = 10;
export const CRAWL_MAX = 100;
export function buildCrawl(url: string, limit?: number) {
  return { url, limit: clamp(limit, 1, CRAWL_MAX, CRAWL_DEFAULT), scrapeOptions: MARKDOWN };
}

/** The most credits one agent run may use. Firecrawl's own default is 2500; we keep it lower. */
export const AGENT_MAX_CREDITS = 500;
export function buildAgent(prompt: string, maxCredits = AGENT_MAX_CREDITS) {
  return { prompt: prompt.trim().slice(0, 10_000), maxCredits: clamp(maxCredits, 1, 2500, AGENT_MAX_CREDITS) };
}

/* ---------------- pure response parsers ---------------- */

export type WebHit = { url: string; title: string; description: string; markdown?: string };
export type PageText = { url: string; title: string; markdown: string };
export type CrawlStatus = { status: 'scraping' | 'completed' | 'failed' | 'cancelled'; total: number; completed: number; creditsUsed?: number; next?: string; pages: PageText[] };
export type AgentStatus = { status: 'processing' | 'completed' | 'failed'; data?: unknown; error?: string; creditsUsed?: number };

type J = Record<string, unknown>;
const obj = (x: unknown): J => (x && typeof x === 'object' ? (x as J) : {});
const str = (x: unknown) => (typeof x === 'string' ? x : Array.isArray(x) && typeof x[0] === 'string' ? x[0] : '');
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
const MAX_TEXT = 20_000;

export function parseSearch(j: unknown): { hits: WebHit[]; creditsUsed?: number } {
  const o = obj(j);
  const data = o.data;
  const list = Array.isArray(data) ? data : Array.isArray(obj(data).web) ? (obj(data).web as unknown[]) : [];
  const hits = list
    .map(obj)
    .filter((x) => typeof x.url === 'string')
    .map((x) => ({ url: x.url as string, title: str(x.title) || str(obj(x.metadata).title), description: str(x.description), markdown: str(x.markdown).slice(0, MAX_TEXT) || undefined }));
  return { hits, creditsUsed: num(o.creditsUsed) };
}

function page(x: unknown): PageText | null {
  const p = obj(x);
  const m = obj(p.metadata);
  const url = str(m.url) || str(m.sourceURL);
  const markdown = str(p.markdown);
  if (!url && !markdown) return null;
  return { url, title: str(m.title), markdown: markdown.slice(0, MAX_TEXT) };
}

export function parseScrape(j: unknown): PageText | null {
  return page(obj(j).data);
}

export function parseMap(j: unknown): WebHit[] {
  const links = obj(j).links;
  if (!Array.isArray(links)) return [];
  return links
    .map((l) => (typeof l === 'string' ? { url: l } : obj(l)))
    .filter((l): l is J & { url: string } => typeof l.url === 'string')
    .map((l) => ({ url: l.url, title: str(l.title), description: str(l.description) }));
}

export function parseCrawlStatus(j: unknown): CrawlStatus {
  const o = obj(j);
  const s = str(o.status);
  const status = s === 'completed' || s === 'failed' || s === 'cancelled' ? s : 'scraping';
  const pages = (Array.isArray(o.data) ? o.data : []).map(page).filter((p): p is PageText => !!p);
  return { status, total: num(o.total) ?? 0, completed: num(o.completed) ?? 0, creditsUsed: num(o.creditsUsed), next: str(o.next) || undefined, pages };
}

export function parseAgentStatus(j: unknown): AgentStatus {
  const o = obj(j);
  const s = str(o.status);
  const status = s === 'completed' || s === 'failed' ? s : 'processing';
  return { status, data: o.data, error: str(o.error) || undefined, creditsUsed: num(o.creditsUsed) };
}

/**
 * The agent's answer as readable text plus every web address in it (its sources). The data has no
 * fixed shape without a schema, so: a string is shown as is; an object becomes "Label: value" lines.
 */
export function agentAnswer(data: unknown): { text: string; sources: string[] } {
  const urls = new Set<string>();
  const lines: string[] = [];
  const label = (k: string) => k.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
  const walk = (x: unknown, depth: number, key?: string) => {
    const pad = '  '.repeat(Math.max(depth - 1, 0));
    if (typeof x === 'string') {
      for (const u of x.match(/https?:\/\/[^\s)\]"'<>]+/g) ?? []) urls.add(u.replace(/[.,;]+$/, ''));
      lines.push(key ? `${pad}- **${label(key)}:** ${x}` : depth ? `${pad}- ${x}` : x);
    } else if (typeof x === 'number' || typeof x === 'boolean') {
      lines.push(key ? `${pad}- **${label(key)}:** ${x}` : `${pad}- ${x}`);
    } else if (Array.isArray(x)) {
      if (key) lines.push(`${pad}- **${label(key)}**`);
      x.forEach((v) => walk(v, depth + 1));
    } else if (x && typeof x === 'object') {
      if (key) lines.push(`${pad}- **${label(key)}**`);
      for (const [k, v] of Object.entries(x as J)) walk(v, key || depth ? depth + 1 : depth, k);
    }
  };
  walk(data, 0);
  return { text: lines.join('\n').slice(0, MAX_TEXT), sources: [...urls].slice(0, 20) };
}
