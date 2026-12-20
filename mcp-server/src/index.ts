/**
 * Super Health public-data MCP server (Cloudflare Worker, free tier).
 *
 * It serves PUBLIC data only: medicine cash prices, FDA shortages and recalls, RxNorm names, lab-test prices and
 * MedlinePlus explanations. It never receives, stores or logs anything about a person: requests carry a medicine or
 * test name and nothing else, no account and no records. It runs no AI. The app's own AI stays on the phone.
 *
 * Two ways in:
 *   POST /mcp       MCP (JSON-RPC 2.0, Streamable HTTP, stateless): initialize, tools/list, tools/call, ping.
 *   GET  /v1/<tool>?name=…   the same tools as plain JSON, for the app.
 *
 * Upstream answers are cached at Cloudflare's edge (fetch cacheTtl), so the free tier's limits are not a concern.
 * See README.md in this folder for deploying and docs/v2/on-device-model.md for why it exists.
 */

const RAW = 'https://raw.githubusercontent.com/fenago/superhealth/main';
const COSTPLUS_TABLE = `${RAW}/src/data/costplus-prices.json`; // the app's compact Cost Plus table (drug-data.ts compactCostPlus)
const LAB_PRICES = `${RAW}/public-data/prices.json`; // the weekly lab-price file (scripts/update-prices.ts)
const DAY = 86400;
const SERVER = { name: 'superhealth-public-data', version: '1.0.0' };
const PROTOCOL = '2025-06-18';

type Json = Record<string, unknown>;
type Tool = {
  name: string;
  description: string;
  inputSchema: Json;
  run: (a: Json) => Promise<unknown>;
};

const str = (v: unknown, max = 80) => String(v ?? '').trim().slice(0, max);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

async function getJson(url: string, ttl = DAY): Promise<any> {
  const r = await fetch(url, { cf: { cacheTtl: ttl, cacheEverything: true }, headers: { 'User-Agent': 'superhealth-public-data/1.0' } } as RequestInit);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r.json();
}

// ---- tools ---------------------------------------------------------------------------------------

type CpdRow = [string, string, string, string, string, number, string, number, number, string, number, number];

async function drugPrice(a: Json) {
  const name = norm(str(a.name));
  if (!name) return { error: 'Give a medicine name, e.g. "metformin".' };
  const strength = norm(str(a.strength)).replace(/\s+/g, '');
  const t = await getJson(COSTPLUS_TABLE);
  const rows = (t?.rows ?? []) as CpdRow[];
  // The plain medicine first ("metformin" before "dapagliflozin-metformin"), then the exact strength, then the rest.
  const rank = (r: CpdRow) => {
    const n = norm(r[0]);
    const s = norm(r[1]).replace(/\s+/g, '');
    return (n === name || n.startsWith(`${name} `) ? 0 : n.startsWith(name) ? 1 : 2) * 2 + (strength && s === strength ? 0 : 1);
  };
  const hits = rows
    .filter((r) => norm(r[0]).includes(name) && (!strength || norm(r[1]).replace(/\s+/g, '').includes(strength)))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 12);
  if (!hits.length) return { found: false, answer: `Cost Plus Drugs does not list ${a.name}${a.strength ? ` ${a.strength}` : ''}.`, source: 'Cost Plus Drugs', as_of: t?.asOf };
  return {
    found: true,
    source: 'Cost Plus Drugs (cash price)',
    note: 'pack_price is the medicine alone; total_with_fees adds the pharmacy fee and standard shipping. Quote the total.',
    as_of: t.asOf,
    items: hits.map((r) => ({
      name: r[0],
      strength: r[1],
      form: r[2],
      per_unit: r[5],
      pack: r[6],
      pack_price: r[7],
      pharmacy_fee: r[10],
      shipping: r[11],
      total_with_fees: Math.round((r[7] + r[10] + r[11]) * 100) / 100,
      in_stock: (r[8] & 1) === 1,
      brand: (r[8] & 2) === 2,
      url: `https://www.costplusdrugs.com/medications/${r[9]}/`,
    })),
  };
}

const fdaQuote = (s: string) => `"${s.replace(/["\\]/g, '')}"`;

async function drugShortage(a: Json) {
  const name = str(a.name);
  if (!name) return { error: 'Give a medicine name.' };
  const d = await getJson(`https://api.fda.gov/drug/shortages.json?search=generic_name:${encodeURIComponent(fdaQuote(name))}&limit=10`, DAY / 2);
  const rows = (d?.results ?? []) as any[];
  if (!rows.length) return { found: false, answer: `The FDA shortage list has no entry for ${name}.`, source: 'FDA drug shortages (openFDA)', url: 'https://dps.fda.gov/drugshortages' };
  return {
    found: true,
    source: 'FDA drug shortages (openFDA)',
    as_of: d?.meta?.last_updated,
    url: 'https://dps.fda.gov/drugshortages',
    items: rows.map((r) => ({ name: r.generic_name, form: r.dosage_form, status: r.status, company: r.company_name, updated: r.update_date, note: r.related_info ? String(r.related_info).slice(0, 300) : undefined })),
  };
}

async function drugRecalls(a: Json) {
  const name = str(a.name);
  if (!name) return { error: 'Give a medicine name.' };
  const q = encodeURIComponent(`(openfda.generic_name:${fdaQuote(name)}+openfda.brand_name:${fdaQuote(name)})`);
  const d = await getJson(`https://api.fda.gov/drug/enforcement.json?search=${q}&sort=report_date:desc&limit=5`, DAY / 2);
  const rows = (d?.results ?? []) as any[];
  if (!rows.length) return { found: false, answer: `No FDA recalls found for ${name}.`, source: 'FDA enforcement reports (openFDA)' };
  return {
    found: true,
    source: 'FDA enforcement reports (openFDA)',
    as_of: d?.meta?.last_updated,
    items: rows.map((r) => ({ product: String(r.product_description ?? '').slice(0, 200), reason: String(r.reason_for_recall ?? '').slice(0, 300), class: r.classification, status: r.status, date: r.report_date, firm: r.recalling_firm })),
  };
}

async function medicineNames(a: Json) {
  const name = str(a.name);
  if (!name) return { error: 'Give a medicine name (brand or generic).' };
  const ap = await getJson(`https://rxnav.nlm.nih.gov/REST/approximateTerm.json?term=${encodeURIComponent(name)}&maxEntries=1`, 7 * DAY);
  const rxcui = ap?.approximateGroup?.candidate?.[0]?.rxcui;
  if (!rxcui) return { found: false, answer: `RxNorm has no medicine matching ${name}.`, source: 'RxNorm (NLM)' };
  const rel = await getJson(`https://rxnav.nlm.nih.gov/REST/rxcui/${rxcui}/related.json?tty=IN+BN+PIN`, 7 * DAY);
  const groups = (rel?.relatedGroup?.conceptGroup ?? []) as any[];
  const pick = (tty: string) => [...new Set(groups.filter((g) => g.tty === tty).flatMap((g) => (g.conceptProperties ?? []).map((c: any) => String(c.name))))];
  return { found: true, source: 'RxNorm (U.S. National Library of Medicine)', rxcui, ingredients: pick('IN'), salt_forms: pick('PIN'), brands: pick('BN').slice(0, 15) };
}

async function labTestPrice(a: Json) {
  const test = norm(str(a.test));
  if (!test) return { error: 'Give a lab test, e.g. "A1c" or "lipid panel".' };
  const d = await getJson(LAB_PRICES, DAY / 4);
  const labs = (d?.labs ?? []) as { id: string; offers: { lab: string; name: string; price: number; url: string }[] }[];
  const hits = labs.filter((l) => norm(l.id).includes(test) || test.includes(norm(l.id)) || l.offers.some((o) => norm(o.name).includes(test)));
  if (!hits.length) return { found: false, answer: `No cash price on file for ${a.test}.`, source: 'Super Health weekly lab-price file', updated: d?.updated, tests_on_file: labs.map((l) => l.id) };
  return {
    found: true,
    source: 'Super Health weekly lab-price file (checked every Monday)',
    updated: d.updated,
    tests: hits.map((l) => ({ test: l.id, offers: [...l.offers].sort((x, y) => x.price - y.price) })),
  };
}

async function labTestInfo(a: Json) {
  const code = str(a.loinc, 20);
  if (!/^\d{1,7}-\d$/.test(code)) return { error: 'Give a LOINC code, e.g. "4548-4" for Hemoglobin A1c.' };
  const lang = a.spanish === true || a.spanish === 'true' ? 'es' : 'en';
  const d = await getJson(
    `https://connect.medlineplus.gov/service?mainSearchCriteria.v.cs=2.16.840.1.113883.6.1&mainSearchCriteria.v.c=${encodeURIComponent(code)}&knowledgeResponseType=application/json&informationRecipient.languageCode.c=${lang}`,
    7 * DAY,
  );
  const entries = (d?.feed?.entry ?? []) as any[];
  if (!entries.length) return { found: false, answer: 'MedlinePlus has no page for this test.', source: 'MedlinePlus (NLM)' };
  return {
    found: true,
    source: 'MedlinePlus (U.S. National Library of Medicine)',
    pages: entries.slice(0, 3).map((e) => ({
      title: e.title?._value,
      url: e.link?.[0]?.href,
      summary: String(e.summary?._value ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 900),
    })),
  };
}

const nameArg = (d: string) => ({ type: 'object', properties: { name: { type: 'string', description: d } }, required: ['name'] });

export const TOOLS: Tool[] = [
  {
    name: 'drug_price',
    description: 'Cash price of a medicine at Cost Plus Drugs (per pill and per pack, plus pharmacy fee and shipping). Public prices; send only the medicine name.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Generic name, e.g. "metformin"' }, strength: { type: 'string', description: 'Optional, e.g. "500mg"' } }, required: ['name'] },
    run: drugPrice,
  },
  { name: 'drug_shortage', description: 'Whether the FDA lists a medicine as in shortage or discontinued.', inputSchema: nameArg('Generic name'), run: drugShortage },
  { name: 'drug_recalls', description: 'Recent FDA recalls for a medicine (newest first).', inputSchema: nameArg('Generic or brand name'), run: drugRecalls },
  {
    name: 'medicine_names',
    description: 'RxNorm names for a medicine: its ingredient, salt forms and brand names. Use to match a brand (e.g. "Glucophage") or salt name to the generic.',
    inputSchema: nameArg('Brand, generic or salt name'),
    run: medicineNames,
  },
  {
    name: 'lab_test_price',
    description: 'Cash prices for a lab test from direct-to-consumer labs (Jason Health, Quest, Labcorp and others), cheapest first.',
    inputSchema: { type: 'object', properties: { test: { type: 'string', description: 'e.g. "a1c", "lipid", "cmp"' } }, required: ['test'] },
    run: labTestPrice,
  },
  {
    name: 'lab_test_info',
    description: 'Plain-language MedlinePlus explanation of a lab test by its LOINC code (what it measures, why it is done). Never send a result or a person.',
    inputSchema: { type: 'object', properties: { loinc: { type: 'string', description: 'LOINC code, e.g. "4548-4"' }, spanish: { type: 'boolean' } }, required: ['loinc'] },
    run: labTestInfo,
  },
];

// ---- MCP over HTTP (stateless JSON-RPC) ---------------------------------------------------------

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version' };
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS, ...extra } });

async function rpc(m: any): Promise<unknown | null> {
  const id = m?.id ?? null;
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result });
  const err = (code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return err(-32600, 'Invalid request');
  if (m.id === undefined) return null; // a notification: no reply
  switch (m.method) {
    case 'initialize':
      return ok({
        protocolVersion: PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions: 'Public health data only (prices, FDA shortages and recalls, RxNorm names, lab prices, MedlinePlus). Never send personal details or records.',
      });
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case 'tools/call': {
      const t = TOOLS.find((x) => x.name === m.params?.name);
      if (!t) return err(-32602, `Unknown tool: ${m.params?.name}`);
      try {
        const out = await t.run((m.params?.arguments ?? {}) as Json);
        return ok({ content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out, isError: !!(out as Json)?.error });
      } catch (e) {
        return ok({ content: [{ type: 'text', text: `The source did not answer: ${(e as Error).message}` }], isError: true });
      }
    }
    default:
      return err(-32601, `Method not found: ${m.method}`);
  }
}

export default {
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === '/mcp') {
      if (req.method !== 'POST') return json({ error: 'Use POST for MCP (this server has no streams).' }, 405, { Allow: 'POST' });
      let body: any;
      try {
        body = await req.json();
      } catch {
        return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
      }
      if (Array.isArray(body)) {
        const out = (await Promise.all(body.map(rpc))).filter((x) => x !== null);
        return out.length ? json(out) : new Response(null, { status: 202, headers: CORS });
      }
      const out = await rpc(body);
      return out === null ? new Response(null, { status: 202, headers: CORS }) : json(out);
    }

    const m = /^\/v1\/([a-z_]+)$/.exec(url.pathname);
    if (m && req.method === 'GET') {
      const t = TOOLS.find((x) => x.name === m[1]);
      if (!t) return json({ error: `Unknown tool ${m[1]}`, tools: TOOLS.map((x) => x.name) }, 404);
      const args: Json = Object.fromEntries(url.searchParams);
      try {
        return json(await t.run(args));
      } catch (e) {
        return json({ error: `The source did not answer: ${(e as Error).message}` }, 502);
      }
    }

    if (url.pathname === '/' || url.pathname === '/health')
      return json({ ...SERVER, mcp: '/mcp', rest: TOOLS.map((t) => `/v1/${t.name}`), note: 'Public data only. No personal data is accepted or stored.' });
    return json({ error: 'Not found' }, 404);
  },
};
