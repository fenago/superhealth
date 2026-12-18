"""OpenRouter client for the fine-tune's outside judge (Gemini) and blind grader (ChatGPT). Standard library only.

Rules this file enforces (owner's decisions, docs/v2/finetune-teacher-plan.md "Judge and grader"):
- The key comes from ~/.superhealth-eval.env (OPENROUTER_API_KEY). It is never printed, logged or written to a file.
- Each model is pinned: one exact model id, one provider endpoint (`provider.order` with one entry), no fallbacks
  (`allow_fallbacks: false`, no `models` list), only endpoints that keep no data (`data_collection: "deny"`, `zdr: true`),
  and `require_parameters: true` so the JSON-schema answer format is never silently dropped. If the pinned endpoint is
  down or not zero-retention, the request fails; it is never re-routed.
- Dry run by default: `run()` prints the first request exactly as it would be sent (without the Authorization header),
  the request count and an estimated cost, and sends nothing. Sending needs `--go`, which the owner gives through the
  main session.
- Every result row records the model id asked for, the model and provider that answered, the generation id and usage.
- Claude is never a judge or grader here; the teacher (Claude) and the judge (Gemini) are never the same model.
"""
import json, os, sys, time, urllib.request, urllib.error, hashlib

URL = 'https://openrouter.ai/api/v1/chat/completions'
# Pinned 2026-12-18 from openrouter.ai/api/v1/models and /api/v1/endpoints/zdr (both endpoints listed as zero data
# retention). Prices are $ per million tokens on that endpoint, for the cost estimate only.
MODELS = {
    'grader': {'id': 'openai/gpt-6.3-astra', 'version': 'openai/gpt-6.3-astra-20261211', 'provider': 'openai',
               'in': 8.0, 'out': 40.0, 'cache_read': 0.4, 'family': 'ChatGPT'},
    'judge': {'id': 'google/gemini-4-argon', 'version': 'google/gemini-4-argon-20261013', 'provider': 'google-vertex/global',
              'in': 4.0, 'out': 20.0, 'cache_read': 0.2, 'family': 'Gemini'},
}
ENV = os.path.expanduser('~/.superhealth-eval.env')


def _key():
    for line in open(ENV):
        k, _, v = line.strip().partition('=')
        if k == 'OPENROUTER_API_KEY' and v:
            return v.strip().strip('"').strip("'")
    sys.exit(f'OPENROUTER_API_KEY not found in {ENV}')


def body(role, messages, schema, max_tokens=4000, effort='medium'):
    m = MODELS[role]
    return {
        'model': m['id'],
        'messages': messages,
        'max_tokens': max_tokens,
        # The grader's/judge's own reasoning is not kept or used for training; `exclude` leaves it out of the reply.
        'reasoning': {'effort': effort, 'exclude': True},
        'response_format': {'type': 'json_schema', 'json_schema': {'name': schema['name'], 'strict': True, 'schema': schema['schema']}},
        'provider': {'order': [m['provider']], 'allow_fallbacks': False, 'data_collection': 'deny', 'zdr': True,
                     'require_parameters': True},
        'seed': 20261218,
    }


def estimate(role, reqs, out_tokens_each):
    """Rough cost: 1 token per 3.5 characters of input (conservative for English+JSON), the output budget as given
    (reasoning tokens are billed as output, so the estimate assumes the stated budget is used). Repeated leading text
    (same records for several requests) is priced at the cache-read rate after its first use."""
    m = MODELS[role]
    seen, tin, tcache = set(), 0, 0
    for b in reqs:
        msgs = b['messages']
        lead = msgs[0]['content'] if msgs and msgs[0]['role'] == 'system' else ''
        h = hashlib.sha1(lead.encode()).hexdigest()
        rest = sum(len(x['content']) for x in msgs) - len(lead)
        if h in seen: tcache += len(lead) / 3.5
        else: seen.add(h); tin += len(lead) / 3.5
        tin += rest / 3.5
    tout = out_tokens_each * len(reqs)
    usd = (tin * m['in'] + tcache * m['cache_read'] + tout * m['out']) / 1e6
    return {'requests': len(reqs), 'input_tokens': round(tin), 'cached_tokens': round(tcache), 'output_tokens': tout, 'usd': round(usd, 2)}


def send(b, timeout=600):
    req = urllib.request.Request(URL, data=json.dumps(b).encode(), method='POST', headers={
        'Authorization': 'Bearer ' + _key(), 'Content-Type': 'application/json',
        'X-Title': 'superhealth-eval'})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            d = json.loads(r.read())
    except urllib.error.HTTPError as e:
        # The error body never holds the key; keep only its message.
        return {'error': f'HTTP {e.code}: {e.read()[:500].decode(errors="replace")}', 's': round(time.time() - t0, 1)}
    msg = (d.get('choices') or [{}])[0].get('message', {})
    return {'id': d.get('id'), 'model_answered': d.get('model'), 'provider_answered': d.get('provider'),
            'usage': d.get('usage'), 'finish': (d.get('choices') or [{}])[0].get('finish_reason'),
            'content': msg.get('content'), 's': round(time.time() - t0, 1)}


def run(role, reqs, out_path, out_tokens_each, go, meta):
    """reqs: list of (key, body). Writes one JSON line per answered request to out_path (resumable by key)."""
    m = MODELS[role]
    est = estimate(role, [b for _, b in reqs], out_tokens_each)
    first = reqs[0][1] if reqs else None
    print(f'{m["family"]} {m["id"]} (pinned {m["version"]}) via {m["provider"]} only, no fallbacks, zero data retention')
    print('estimate:', json.dumps(est))
    if not go:
        p = out_path + '.dry-request.json'
        open(p, 'w').write(json.dumps(first, indent=1))
        print(f'DRY RUN: nothing sent. First request exactly as it would be sent (minus the Authorization header): {p}')
        print('Send with --go only after the owner says go through the main session.')
        return
    done = set()
    if os.path.exists(out_path):
        done = {json.loads(l)['key'] for l in open(out_path) if l.strip()}
    with open(out_path, 'a') as f:
        for k, b in reqs:
            if k in done: continue
            r = send(b)
            row = {'key': k, 'model_asked': m['id'], 'model_pinned': m['version'], 'provider_pinned': m['provider'], **meta, **r}
            f.write(json.dumps(row) + '\n'); f.flush()
            ok = 'error' not in r
            print(k, 'ok' if ok else r['error'][:200], r.get('model_answered'), r.get('provider_answered'), (r.get('usage') or {}).get('cost'))
            if not ok and 'HTTP 4' in r['error']:
                sys.exit('stopped: a 4xx means the pinned endpoint refused (not zero-retention, wrong id, or no credit); nothing re-routed')
