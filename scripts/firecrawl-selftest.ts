/**
 * Self-test for web research (src/lib/firecrawl.ts): request builders, response parsers and error
 * reasons, with synthetic data. No network, no key. Run: bun scripts/firecrawl-selftest.ts
 */
import {
  agentAnswer,
  AGENT_MAX_CREDITS,
  buildAgent,
  buildCrawl,
  buildMap,
  buildScrape,
  buildSearch,
  CRAWL_DEFAULT,
  CRAWL_MAX,
  normalizeUrl,
  parseAgentStatus,
  parseCrawlStatus,
  parseMap,
  parseScrape,
  parseSearch,
  reasonForStatus,
} from '@/lib/firecrawl-parse';

let pass = 0;
let fail = 0;
const ok = (c: unknown, name: string) => {
  if (c) pass++;
  else {
    fail++;
    console.error(`✗ ${name}`);
  }
};
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// URLs
ok(normalizeUrl('example.com') === 'https://example.com', 'adds https');
ok(normalizeUrl(' http://a.org/x?y=1 ') === 'http://a.org/x?y=1', 'keeps http and path');
ok(normalizeUrl('not a url') === null, 'spaces rejected');
ok(normalizeUrl('localhost') === null, 'needs a dot');
ok(normalizeUrl('') === null, 'empty rejected');
ok(normalizeUrl('javascript:alert(1)') === null, 'no javascript:');

// Builders
ok(eq(buildSearch(' a1c test miami '), { query: 'a1c test miami', limit: 8 }), 'search body');
ok((buildSearch('x', { pages: true }).scrapeOptions as { formats: { type: string }[] }).formats[0].type === 'markdown', 'search reads pages as markdown');
ok(buildSearch('x', { limit: 999 }).limit === 20 && buildSearch('x', { limit: 0 }).limit === 1, 'search limit clamped');
ok((buildSearch('q'.repeat(900)).query as string).length === 500, 'query capped at 500');
ok(eq(buildScrape('https://a.org'), { url: 'https://a.org', formats: [{ type: 'markdown' }], onlyMainContent: true, timeout: 60000 }), 'scrape body');
ok(eq(buildMap('https://a.org'), { url: 'https://a.org', limit: 200 }), 'map body');
ok(buildMap('https://a.org', ' prices ').search === 'prices', 'map search');
ok(buildCrawl('https://a.org').limit === CRAWL_DEFAULT, 'crawl default 10');
ok(buildCrawl('https://a.org', 5000).limit === CRAWL_MAX, 'crawl max');
ok(buildCrawl('https://a.org', NaN).limit === CRAWL_DEFAULT, 'crawl NaN → default');
ok(buildCrawl('https://a.org').scrapeOptions.formats[0].type === 'markdown', 'crawl markdown');
ok(eq(buildAgent(' find it '), { prompt: 'find it', maxCredits: AGENT_MAX_CREDITS }), 'agent body with credit cap');
ok(buildAgent('x', 99999).maxCredits === 2500, 'agent credits capped at 2500');

// Errors
ok(reasonForStatus(401) === 'bad-key' && reasonForStatus(403) === 'bad-key', '401/403 bad key');
ok(reasonForStatus(402) === 'credits', '402 credits');
ok(reasonForStatus(429) === 'rate', '429 rate');
ok(reasonForStatus(504) === 'timeout', '504 timeout');
ok(reasonForStatus(500) === 'other', '500 other');

// Parsers
const s = parseSearch({ success: true, creditsUsed: 2, data: { web: [{ url: 'https://a.org', title: 'A', description: 'd', markdown: '# A' }, { title: 'no url' }] } });
ok(s.hits.length === 1 && s.hits[0].markdown === '# A' && s.creditsUsed === 2, 'search parsed');
ok(parseSearch({ data: [{ url: 'https://b.org' }] }).hits[0].title === '', 'search old array shape');
ok(parseSearch(null).hits.length === 0, 'search null safe');
const p = parseScrape({ success: true, data: { markdown: 'hello', metadata: { title: ['T'], sourceURL: 'https://a.org', url: 'https://a.org/final' } } });
ok(p?.title === 'T' && p.url === 'https://a.org/final' && p.markdown === 'hello', 'scrape parsed (array title, final url)');
ok(parseScrape({}) === null, 'scrape empty → null');
const m = parseMap({ success: true, links: [{ url: 'https://a.org/1', title: 'One' }, 'https://a.org/2', { title: 'x' }] });
ok(m.length === 2 && m[0].title === 'One' && m[1].url === 'https://a.org/2', 'map parsed (objects and strings)');
const c1 = parseCrawlStatus({ status: 'scraping', total: 30, completed: 12, creditsUsed: 12, data: [] });
ok(c1.status === 'scraping' && c1.total === 30 && c1.completed === 12, 'crawl progress');
const c2 = parseCrawlStatus({ status: 'completed', total: 2, completed: 2, next: null, data: [{ markdown: 'a', metadata: { sourceURL: 'https://a.org' } }, {}] });
ok(c2.status === 'completed' && c2.pages.length === 1 && c2.next === undefined, 'crawl done');
ok(parseCrawlStatus({ status: 'weird' }).status === 'scraping', 'unknown status keeps watching');
ok(parseAgentStatus({ status: 'processing' }).status === 'processing', 'agent processing');
const a = parseAgentStatus({ success: true, status: 'completed', creditsUsed: 40, data: { cheapest: 'Quest, $29', places: [{ name: 'Lab A', url: 'https://laba.com/a1c.' }] } });
ok(a.status === 'completed' && a.creditsUsed === 40, 'agent done');
const ans = agentAnswer(a.data);
ok(ans.text.includes('**Cheapest:** Quest, $29') && ans.text.includes('Lab A'), 'agent answer readable');
ok(eq(ans.sources, ['https://laba.com/a1c']), 'agent sources found, trailing dot trimmed');
ok(agentAnswer('Plain answer at https://x.org').text === 'Plain answer at https://x.org', 'agent string answer');
ok(parseAgentStatus({ status: 'failed', error: 'boom' }).error === 'boom', 'agent error');

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
