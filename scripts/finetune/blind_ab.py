"""ChatGPT blind A/B grade of two answer sets on the same prompts (a teacher vs stock E2B, a tuned file vs stock).

Each item: the message the model got (records and facts the app found) and two answers in a seeded random order, labels
hidden; the key (which side is which) is written to a separate file and read only by `score`. The evidence is the
prompt itself: the question is whether each answer uses what it was given correctly. Answers are compared without
reasoning (the person never sees it). Citation marks and the app's "Next:" line are stripped from both, as the ceiling
test did. Only made-up people.

  python3 scripts/finetune/blind_ab.py make <prompts.jsonl> <answersX.jsonl> <labelX> <answersY.jsonl> <labelY> <out dir>
                                        [--keys keys.json] [--per 5]          -> dry run (nothing sent)
  python3 scripts/finetune/blind_ab.py send <out dir> --go                     (only after the owner's go)
  python3 scripts/finetune/blind_ab.py score <out dir>
"""
import json, os, random, re, sys, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import openrouter as OR

SEED = 20261218
RUBRIC = """You are grading answers from a health app's assistant. The people and every record are made up (test data).
Each item has the exact instructions and message the assistant got (the person's question with the records and facts
the app found) and two answers, A and B, from two different assistants, in random order. The message is the only truth.

Grade each answer:
- "right": it answers the question correctly from the message and states nothing false that matters; if the message
  does not hold the answer, it says it could not find it rather than guessing.
- "partly": the main answer is right, but it misses or misstates a secondary fact the question needs, or buries the
  answer so the person could misread it.
- "wrong": the main answer is wrong, or it states something false that could mislead the person about their health
  (for example a stopped medicine called current, a value called high when it is in range, the wrong doctor), or it
  repeats itself in a loop.
Then say which answer is better for this person: "A", "B" or "same". Facts first; then clarity, directness and
following the instructions (language, length). Do not reward length or formatting for their own sake, and do not
guess which assistant wrote which. Give one short sentence naming the fact that decided it.

The assistant's instructions (the same for every item):
"""
SCHEMA = {'name': 'grades', 'schema': {
    'type': 'object', 'additionalProperties': False, 'required': ['grades'],
    'properties': {'grades': {'type': 'array', 'items': {
        'type': 'object', 'additionalProperties': False, 'required': ['id', 'a', 'b', 'better', 'why'],
        'properties': {'id': {'type': 'string'}, 'a': {'type': 'string', 'enum': ['right', 'partly', 'wrong']},
                       'b': {'type': 'string', 'enum': ['right', 'partly', 'wrong']},
                       'better': {'type': 'string', 'enum': ['A', 'B', 'same']}, 'why': {'type': 'string'}}}}}}}


def clean(s):
    s = re.sub(r'\s*\[(?:\d+|memory)(?:\]\s*,?\s*\[(?:\d+|memory))*\]', '', s or '')
    s = '\n'.join(l for l in s.split('\n') if not re.match(r'^\s*#*\s*(Next|Siguiente|Pwochen)\s*:', l, re.I))
    return re.sub(r'\n{3,}', '\n\n', s).strip()


def first(f):
    d = {}
    for l in open(f):
        x = json.loads(l)
        if x.get('text') and (x['key'] not in d or x.get('sample', 0) < d[x['key']].get('sample', 0)): d[x['key']] = x
    return d


def make(pf, xf, xl, yf, yl, out, keys, per):
    P = {r['key']: r for r in map(json.loads, open(pf))}
    X, Y = first(xf), first(yf)
    ks = sorted(k for k in P if k in X and k in Y and (keys is None or k in keys))
    rnd = random.Random(SEED); os.makedirs(out, exist_ok=True)
    key, items = {}, collections.defaultdict(list)
    for k in ks:
        flip = rnd.random() < 0.5
        a, b = (Y[k], X[k]) if flip else (X[k], Y[k])
        key[k] = {'A': yl if flip else xl, 'B': xl if flip else yl}
        items[P[k]['system']].append(f'=== ITEM id={k}\n--- Message ---\n{P[k]["prompt"]}\n\n--- Answer A ---\n{clean(a["text"])}\n\n--- Answer B ---\n{clean(b["text"])}')
    json.dump(key, open(f'{out}/key.json', 'w'), indent=1)  # move it away from the grader's inputs; only `score` reads it
    reqs = []
    for n_sys, (system, its) in enumerate(sorted(items.items())):
        for i in range(0, len(its), per):
            reqs.append((f's{n_sys}-{i // per}', OR.body('grader', [
                {'role': 'system', 'content': RUBRIC + system},
                {'role': 'user', 'content': 'Grade these items. Return one grade per item, with its id.\n\n' + '\n\n'.join(its[i:i + per])}],
                SCHEMA, max_tokens=8000)))
    json.dump(reqs, open(f'{out}/requests.json', 'w'))
    json.dump({'x': [xf, xl], 'y': [yf, yl], 'prompts': pf, 'n': len(ks), 'seed': SEED}, open(f'{out}/meta.json', 'w'), indent=1)
    print(f'{len(ks)} pairs ({xl} vs {yl}), {len(reqs)} requests')
    OR.run('grader', reqs, f'{out}/grades-raw.jsonl', 3000, go=False, meta={'job': 'blind-ab'})


def send(out, go):
    OR.run('grader', json.load(open(f'{out}/requests.json')), f'{out}/grades-raw.jsonl', 3000, go=go, meta={'job': 'blind-ab'})


def score(out):
    key = json.load(open(f'{out}/key.json'))
    t = collections.Counter(); models = set(); grader = set()
    for l in open(f'{out}/grades-raw.jsonl'):
        r = json.loads(l)
        if not r.get('content'): continue
        grader.add(r.get('model_answered'))
        for g in json.loads(r['content'])['grades']:
            k = key.get(g['id'])
            if not k: continue
            for side in 'AB':
                models.add(k[side]); t[(k[side], g[side.lower()])] += 1
            t[('better', k[g['better']] if g['better'] in 'AB' else 'same')] += 1
    print(f'grader {sorted(grader)}\n| Answers | Right | Partly | Wrong | Judged better |\n|---|---|---|---|---|')
    for m in sorted(models): print(f'| {m} | {t[(m, "right")]} | {t[(m, "partly")]} | {t[(m, "wrong")]} | {t[("better", m)]} |')
    print(f'same: {t[("better", "same")]}')


if __name__ == '__main__':
    a = sys.argv[1:]
    opt = lambda k, d: a[a.index(k) + 1] if k in a else d
    if a and a[0] == 'make':
        keys = set(json.load(open(opt('--keys', '')))) if '--keys' in a else None
        make(a[1], a[2], a[3], a[4], a[5], a[6], keys, int(opt('--per', 5)))
    elif a and a[0] == 'send': send(a[1], '--go' in a)
    elif a and a[0] == 'score': score(a[1])
    else: print(__doc__)
