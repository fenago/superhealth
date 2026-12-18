"""Teacher answers from an open-licence model through OpenRouter (Kimi K3.1 Pro, DeepSeek V4 Pro, Gemma 4 31B), with the
teacher's written reasoning kept as its own field (for the thinking-channel switch; the app never shows it).

The teacher gets exactly what Gemma gets: the app's system message and prompt. Only made-up people; never the
kb-testset people for training, never scripts/blind-eval.

  python3 scripts/finetune/teacher.py <kimi|deepseek|gemma31> <prompts.jsonl> <out.jsonl> [--samples 1] [--keys keys.json]
                                     [--limit N] [--first_sample N] [--effort medium] [--max_tokens 6000] [--go]
  Dry run without --go (prints the first request, the count and the estimated cost; sends nothing).
  Output rows: {key, teacher, sample, text, reasoning, model_asked, model_answered, provider_answered, usage, ...}
  The rows read straight into grade.ts (key, sample, text).
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import openrouter as OR

a = sys.argv[1:]
opt = lambda k, d: a[a.index(k) + 1] if k in a else d
role, pf, out = a[0], a[1], a[2]
assert role in OR.TEACHERS, f'teacher must be one of {OR.TEACHERS}'
samples, limit = int(opt('--samples', 1)), int(opt('--limit', 0))
# --first_sample N: send only samples N..samples-1 (a second, varied answer when the first was already sent).
first = int(opt('--first_sample', 0))
effort, max_tokens = opt('--effort', 'medium'), int(opt('--max_tokens', 6000))
rows = [json.loads(l) for l in open(pf)]
if '--keys' in a:
    want = set(json.load(open(opt('--keys', ''))))
    rows = [r for r in rows if r['key'] in want]
if limit: rows = rows[:limit]
reqs = []
for r in rows:
    for s in range(first, samples):
        # One answer: the model's default sampling, fixed seed. Several: temperature 0.8 and a seed per sample.
        b = OR.body(role, [{'role': 'system', 'content': r['system']}, {'role': 'user', 'content': r['prompt']}],
                    max_tokens=max_tokens, effort=effort, temperature=(0.8 if samples > 1 else None), seed=20261218 + s)
        reqs.append((f'{r["key"]}#{s}', b))
# Output budget for the estimate: about 1,500 tokens of reasoning + answer at medium effort (the cap is max_tokens).
OR.run(role, reqs, out + '.raw.jsonl', 1500, go='--go' in a, meta={'job': 'teacher', 'teacher': role})
if os.path.exists(out + '.raw.jsonl'):
    with open(out, 'w') as f:
        for l in open(out + '.raw.jsonl'):
            x = json.loads(l)
            if not x.get('content'): continue
            k, s = x['key'].rsplit('#', 1)
            f.write(json.dumps({'key': k, 'teacher': role, 'sample': int(s), 'text': x['content'].strip(),
                                'reasoning': (x.get('reasoning') or '').strip(), **{c: x.get(c) for c in (
                                    'model_asked', 'model_pinned', 'provider_pinned', 'model_answered', 'provider_answered', 'usage', 'id', 's')}}) + '\n')
    print('answers ->', out)
