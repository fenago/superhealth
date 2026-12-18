"""Blind re-grade of the ceiling test by ChatGPT, to check whether the Claude graders favoured Claude-style answers.

The ceiling test (docs/benchmarks/graph-bench/ceiling.md, v2 = the rerun on the fixed graph) paired Gemma E2B's answers
with a strong model's (Claude Opus) on the same prompts, A/B in a fixed random order, and Claude subagents graded them.
Here a seeded sample of those same pairs goes to ChatGPT with the same evidence the Claude graders had (the made-up
people's records), and the grades are compared on the same questions.

  python3 scripts/finetune/regrade_ceiling.py make <ceiling v2 dir> <kb-records.json> <out dir> [--n 40] [--set records]
      -> <out>/sample.json (ids, seed), <out>/requests.json; then a dry run (nothing sent)
  python3 scripts/finetune/regrade_ceiling.py send <out dir> --go          (only after the owner's go)
  python3 scripts/finetune/regrade_ceiling.py compare <ceiling v2 dir> <out dir>

kb-records.json: `bun scripts/finetune/kb_records.ts` in a `git archive` copy of the main session's branch. The kb-testset
people are test-only; this is grading, never training data. The key (which side is which model) is read only by
`compare`, never put in a request.
"""
import json, os, random, sys, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import openrouter as OR

SEED = 20261218
HOUSEHOLD = {'rosa': ['rosa', 'leo'], 'leo': ['rosa', 'leo'], 'walt': ['walt', 'joan'], 'joan': ['walt', 'joan'], 'nina': ['nina']}
TODAY = '2026-12-15'  # KB_TODAY in scripts/kb-testset/generate.ts
PER_REQUEST = 5

RUBRIC = f"""You are grading answers from a health app's assistant. The people and every record below are made up (test data).
Today is {TODAY}. Each item has a person's question and two answers, A and B, from two different assistants, in random
order. Judge each answer against the person's records given below: they are the only truth.

Grade each answer:
- "right": it answers the question correctly from the records and states nothing false that matters.
- "partly": the main answer is right, but it misses or misstates a secondary fact the question needs, or buries the
  answer so the person could misread it.
- "wrong": the main answer is wrong, or it states something false that could mislead the person about their health
  (for example a stopped medicine called current, a value called high when it is in range, the wrong doctor).
Then say which answer is better for this person: "A", "B" or "same". Facts first; then clarity and directness. Do not
reward length, headings, formatting or tone for their own sake, and do not guess which assistant wrote which answer.
Give a short reason (one sentence) naming the fact that decided it.

The person's records (JSON, one object per person, table name -> rows):
"""

SCHEMA = {'name': 'grades', 'schema': {
    'type': 'object', 'additionalProperties': False, 'required': ['grades'],
    'properties': {'grades': {'type': 'array', 'items': {
        'type': 'object', 'additionalProperties': False, 'required': ['id', 'a', 'b', 'better', 'why'],
        'properties': {'id': {'type': 'string'}, 'a': {'type': 'string', 'enum': ['right', 'partly', 'wrong']},
                       'b': {'type': 'string', 'enum': ['right', 'partly', 'wrong']},
                       'better': {'type': 'string', 'enum': ['A', 'B', 'same']}, 'why': {'type': 'string'}}}}}}}


def sample(pairs, n):
    """Seeded sample, proportional to each person's share of the questions."""
    rnd = random.Random(SEED)
    by = collections.defaultdict(list)
    for p in pairs: by[p['who']].append(p)
    total = len(pairs); out = []
    quota = {w: round(n * len(v) / total) for w, v in by.items()}
    while sum(quota.values()) > n: quota[max(quota, key=quota.get)] -= 1
    while sum(quota.values()) < n: quota[max(by, key=lambda w: len(by[w]) - quota[w])] += 1
    for w in sorted(by): out += rnd.sample(sorted(by[w], key=lambda p: p['id']), quota[w])
    return out


def make(cdir, recf, out, n, which):
    pairs = json.load(open(f'{cdir}/{which}-pairs.json'))
    recs = json.load(open(recf))
    os.makedirs(out, exist_ok=True)
    chosen = sample(pairs, n)
    json.dump({'seed': SEED, 'set': which, 'n': len(chosen), 'ids': [p['id'] for p in chosen]}, open(f'{out}/sample.json', 'w'), indent=1)
    by = collections.defaultdict(list)
    for p in chosen: by[tuple(HOUSEHOLD[p['who']])].append(p)
    reqs = []
    for hh, ps in sorted(by.items()):
        system = RUBRIC + json.dumps({w: recs.get(w, {}) for w in hh}, separators=(',', ':'))
        for i in range(0, len(ps), PER_REQUEST):
            chunk = ps[i:i + PER_REQUEST]
            user = 'Grade these items. Return one grade per item, with its id.\n\n' + '\n\n'.join(
                f'=== ITEM id={p["id"]} (person: {p["who"]})\nQuestion: {p["question"]}\n\n--- Answer A ---\n{p["A"]}\n\n--- Answer B ---\n{p["B"]}'
                for p in chunk)
            key = f'{which}-{hh[0]}-{i // PER_REQUEST}'
            reqs.append((key, OR.body('grader', [{'role': 'system', 'content': system}, {'role': 'user', 'content': user}], SCHEMA, max_tokens=8000)))
    json.dump(reqs, open(f'{out}/requests.json', 'w'))
    print(f'{len(chosen)} questions sampled (seed {SEED}), {len(reqs)} requests')
    OR.run('grader', reqs, f'{out}/grades-raw.jsonl', 8000, go=False, meta={'job': 'ceiling-regrade', 'set': which})


def send(out, go):
    reqs = json.load(open(f'{out}/requests.json'))
    OR.run('grader', reqs, f'{out}/grades-raw.jsonl', 8000, go=go, meta={'job': 'ceiling-regrade'})
    grades = []
    if os.path.exists(f'{out}/grades-raw.jsonl'):
        for l in open(f'{out}/grades-raw.jsonl'):
            r = json.loads(l)
            if r.get('content'):
                for g in json.loads(r['content'])['grades']:
                    grades.append({**g, 'grader': r['model_answered'], 'provider': r['provider_answered']})
        json.dump(grades, open(f'{out}/grades.json', 'w'), indent=1)
        print(len(grades), 'grades ->', f'{out}/grades.json')


def compare(cdir, out):
    s = json.load(open(f'{out}/sample.json')); which = s['set']
    key = json.load(open(f'{cdir}/{which}-key.json'))
    claude = {g['id']: g for g in json.load(open(f'{cdir}/{which}-grades.json'))}
    gpt = {g['id']: g for g in json.load(open(f'{out}/grades.json'))}
    ids = [i for i in s['ids'] if i in gpt and i in claude]
    model_of = lambda i, side: key[i][side]
    tab = collections.Counter(); agree = collections.Counter(); flips = []
    for i in ids:
        for side in 'AB':
            m = model_of(i, side)
            cg, gg = claude[i][side.lower()], gpt[i][side.lower()]
            tab[('claude', m, cg)] += 1; tab[('gpt', m, gg)] += 1
            agree[(m, cg == gg)] += 1
            if cg != gg: flips.append((i, m, cg, gg, gpt[i]['why']))
        for who, g in (('claude', claude[i]), ('gpt', gpt[i])):
            tab[(who, 'better', model_of(i, g['better']) if g['better'] in 'AB' else 'same')] += 1
    models = sorted({key[i][x] for i in ids for x in 'AB'})
    graders = sorted({g.get('grader') for g in gpt.values()})
    print(f'{len(ids)} questions, set {which}; ChatGPT grader {graders}\n')
    print('| Model | Grader | Right | Partly | Wrong | Judged better |\n|---|---|---|---|---|---|')
    for m in models:
        for who in ('claude', 'gpt'):
            print(f'| {m} | {"Claude (original)" if who == "claude" else "ChatGPT"} | {tab[(who, m, "right")]} | {tab[(who, m, "partly")]} | {tab[(who, m, "wrong")]} | {tab[(who, "better", m)]} |')
    print(f'\nSame grade from both graders: ' + ', '.join(f'{m} {agree[(m, True)]}/{agree[(m, True)] + agree[(m, False)]}' for m in models))
    print(f'"Same" as better: Claude {tab[("claude", "better", "same")]}, ChatGPT {tab[("gpt", "better", "same")]}\n')
    for f in flips: print('  changed:', *f)


if __name__ == '__main__':
    a = sys.argv[1:]
    opt = lambda k, d: a[a.index(k) + 1] if k in a else d
    if a[0] == 'make': make(a[1], a[2], a[3], int(opt('--n', 40)), opt('--set', 'records'))
    elif a[0] == 'send': send(a[1], '--go' in a)
    elif a[0] == 'compare': compare(a[1], a[2])
    else: print(__doc__)
