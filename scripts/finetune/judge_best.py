"""Gemini picks the best of 3 teacher answers for each training prompt, or rejects all three.

The teacher (Claude subagents) writes 3 answers per prompt; the code grader (grade.ts) and the length cap run first, free.
The judge sees what Gemma will see (the app's system message and prompt, which hold the person's records and the facts
worked out in code) and the 3 answers in a seeded random order, and returns the best one or none. Gemini judges; Claude
never judges, and the judge is never the teacher's model. Only made-up people (the kb-testset people and
scripts/blind-eval are never used for training data).

  python3 scripts/finetune/judge_best.py make <prompts.jsonl> <answers.jsonl> <out dir> [--max_chars 700] [--limit N]
      answers.jsonl: {key, sample, text} with 3 samples per key (more are cut to the first 3 that pass the length cap)
      -> <out>/requests.json and a dry run (nothing sent)
  python3 scripts/finetune/judge_best.py send <out dir> --go                  (only after the owner's go)
  python3 scripts/finetune/judge_best.py pick <out dir> <answers.jsonl> <chosen.jsonl>
      -> one {key, text, judge, why} per accepted prompt; rejected prompts are listed with the judge's reason
"""
import json, os, random, sys, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import openrouter as OR

SEED = 20261218
EST_OUT = 600  # output tokens per request for the estimate (low reasoning effort + a one-line JSON); the cap is 2000
RULES = """You are choosing training answers for a small on-phone health assistant. The people are made up (test data).
Below are the exact instructions the assistant gets, then the message it gets (the person's question with the records and
facts the app found), then up to three candidate answers. Pick the single best candidate, or reject all of them.

A candidate can be chosen only if all of these hold:
1. Every fact it states is in the message (records, facts worked out by the app) or is plain general knowledge; nothing
   invented, no wrong value, date, dose, doctor or status (stopped vs current, in range vs out of range).
2. It answers the question in the first sentence. If the message does not hold the answer, it says it could not find it
   in their records, and does not guess.
3. It follows the instructions above (language of the question, length limit, format, safety lines such as 911/988 when
   they apply), with no repeated lines or sections.
Among candidates that pass, prefer the one that is shorter and plainer while still complete. If none passes all three
rules, choose "none". Give a one-sentence reason naming the deciding fact or rule."""

SCHEMA = {'name': 'pick', 'schema': {
    'type': 'object', 'additionalProperties': False, 'required': ['best', 'why'],
    'properties': {'best': {'type': 'string', 'enum': ['1', '2', '3', 'none']}, 'why': {'type': 'string'}}}}


def make(pf, af, out, max_chars, limit):
    P = {r['key']: r for r in map(json.loads, open(pf))}
    cand = collections.defaultdict(list)
    for a in map(json.loads, open(af)):
        if a['key'] in P and len(a['text']) <= max_chars and len(cand[a['key']]) < 3: cand[a['key']].append(a)
    rnd = random.Random(SEED); os.makedirs(out, exist_ok=True)
    reqs, order = [], {}
    for k in sorted(cand):
        cs = cand[k][:]; rnd.shuffle(cs); order[k] = [c['sample'] for c in cs]
        p = P[k]
        # The app's instructions go in the system message, so the same text is cached across prompts.
        system = f'{RULES}\n\n=== THE ASSISTANT\'S INSTRUCTIONS ===\n{p["system"]}'
        user = (f'=== THE MESSAGE IT GOT ===\n{p["prompt"]}\n\n'
                + '\n\n'.join(f'=== CANDIDATE {i} ===\n{c["text"]}' for i, c in enumerate(cs, 1)))
        reqs.append((k, OR.body('judge', [{'role': 'system', 'content': system}, {'role': 'user', 'content': user}], SCHEMA, max_tokens=2000, effort='low')))
        if limit and len(reqs) >= limit: break
    json.dump(reqs, open(f'{out}/requests.json', 'w')); json.dump(order, open(f'{out}/order.json', 'w'))
    print(f'{len(reqs)} prompts with candidates (of {len(P)}); answers over {max_chars} chars were left out before judging')
    OR.run('judge', reqs, f'{out}/picks-raw.jsonl', EST_OUT, go=False, meta={'job': 'teacher-judge'})


def send(out, go):
    OR.run('judge', json.load(open(f'{out}/requests.json')), f'{out}/picks-raw.jsonl', 2000, go=go, meta={'job': 'teacher-judge'})


def pick(out, af, dest):
    order = json.load(open(f'{out}/order.json'))
    A = {(a['key'], a['sample']): a for a in map(json.loads, open(af))}
    kept, rejected = [], []
    for r in map(json.loads, open(f'{out}/picks-raw.jsonl')):
        if not r.get('content'): continue
        j = json.loads(r['content'])
        if j['best'] == 'none': rejected.append((r['key'], j['why'])); continue
        s = order[r['key']][int(j['best']) - 1]
        kept.append({'key': r['key'], 'sample': s, 'text': A[(r['key'], s)]['text'], 'judge': r['model_answered'],
                     'provider': r['provider_answered'], 'why': j['why']})
    open(dest, 'w').write(''.join(json.dumps(x) + '\n' for x in kept))
    print(f'{len(kept)} kept, {len(rejected)} rejected by the judge')
    for k, w in rejected[:30]: print('  rejected', k, w)


if __name__ == '__main__':
    a = sys.argv[1:]
    opt = lambda k, d: a[a.index(k) + 1] if k in a else d
    if a[0] == 'make': make(a[1], a[2], a[3], int(opt('--max_chars', 700)), int(opt('--limit', 0)))
    elif a[0] == 'send': send(a[1], '--go' in a)
    elif a[0] == 'pick': pick(a[1], a[2], a[3])
    else: print(__doc__)
