# Super Health public-data MCP server

A Cloudflare Worker (free plan) that serves **public health data only**: medicine cash prices, FDA shortages
and recalls, RxNorm names, lab-test cash prices and MedlinePlus explanations.

**Live:** `https://superhealth-data.socrates73.workers.dev`

## What it never does

- It never receives anything about a person. A request carries a medicine or test name, nothing else.
- No accounts, no storage, no request logs (`observability` is off in `wrangler.toml`).
- No AI. The app's AI stays on the phone (Gemma), or uses the person's own key.

## Tools

| Tool | Input | Source |
|---|---|---|
| `drug_price` | `name`, optional `strength` | Cost Plus Drugs (the app's compact table, `src/data/costplus-prices.json`) |
| `drug_shortage` | `name` | FDA drug shortages (openFDA) |
| `drug_recalls` | `name` | FDA enforcement reports (openFDA) |
| `medicine_names` | `name` (brand, generic or salt) | RxNorm (NLM) |
| `lab_test_price` | `test` | the weekly lab-price file, `public-data/prices.json` (updated every Monday) |
| `lab_test_info` | `loinc`, optional `spanish` | MedlinePlus Connect (NLM) |

`drug_price` items include `total_with_fees` (medicine + $5 pharmacy fee + standard shipping). The AI should
quote that total, not `pack_price` alone (metformin 500 mg is $0.31 a pack but $10.56 delivered).

## Two ways to call it

**MCP** (JSON-RPC 2.0 over Streamable HTTP, stateless, no streams): `POST /mcp` with
`initialize`, `tools/list`, `tools/call`, `ping`. Add it to any MCP client as a remote server at
`https://superhealth-data.socrates73.workers.dev/mcp`.

```bash
curl -s https://superhealth-data.socrates73.workers.dev/mcp -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"drug_price","arguments":{"name":"metformin","strength":"500mg"}}}'
```

**Plain JSON:** `GET /v1/<tool>?name=…`, for example `/v1/drug_shortage?name=amoxicillin`.

## Free-tier fit

Every upstream answer is cached at Cloudflare's edge (`cf.cacheTtl`: prices and RxNorm a day to a week,
FDA half a day, the lab file six hours). The free plan allows 100,000 requests a day and 10 ms of CPU per
request; the biggest job (searching 2,400 Cost Plus rows) is well inside that.

## Run, test, deploy

```bash
bunx wrangler@latest dev --port 8799     # local, http://localhost:8799
bunx wrangler@latest deploy              # needs `wrangler login` on the Cloudflare account
```

The Worker reads the price files from the `main` branch on GitHub, so a merged price update reaches it
within six hours with no redeploy.

## How it relates to the app

The app already runs these same lookups itself, with bundled copies for offline use
(`src/lib/drug-data.ts`, `src/lib/lab-words.ts`, `public-data/`). This server gives one shared,
cited source for any other AI (Claude Desktop, ChatGPT, a person's own assistant) and for the fine-tune's
tool-calling examples. The answer tools that read a person's own records (`check_result_range`,
`find_in_records`) stay on the phone in `src/lib/sensor-tools.ts` and never come here.
