"""Blind A/B grade by in-session Claude subagents ($0), in place of the paid ChatGPT side-by-side.

Same pairs as blind_ab.py (seeded random A/B order, labels hidden, citation marks and "Next:" lines stripped), plus each
prompt's fact list (the words the answer must carry and the facts it must not state). Several comparisons can share one
run; their items are shuffled together so a batch never shows one comparison only. The grader returns verdicts only,
one line per item, no reasoning:  ID <id> A <right|partly|wrong> B <right|partly|wrong> BETTER <A|B|same>
The key (which side is which) is written next to the out dir, never inside the folder the graders read.

  python3 scripts/finetune/claude_ab.py make <prompts.jsonl> <out dir> --keys keys.json --per 12 \
      --pair <answersX.jsonl> <labelX> <answersY.jsonl> <labelY> [--pair ...]
  python3 scripts/finetune/claude_ab.py score <out dir>
Then one fresh subagent per batch: read <out>/rules.txt and <out>/in/bNNN.txt, write <out>/out/bNNN.txt.
Claude also picked the training answers, so preference may lean toward the tuned style; count wrong answers, which are
judged against the fact list, as the headline.
"""
import json, os, random, re, sys, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blind_ab import clean, first

SEED = 20261219
RULES = """You are grading answers from a health app's assistant. The people and every record are made up (test data).
Each batch file starts with the assistant's instructions, then items. Each item has the message the assistant got (the
person's question with the records and facts the app found), the item's fact list, and two answers, A and B, from two
different assistants in random order. The message is the only truth.

Fact list: "Must say" lists word groups (sometimes shortened stems) of which a right answer carries at least one group;
"Must not say" lists facts that would be wrong to state. Use them together with the message.

Grade each answer:
- right: it answers the question correctly from the message and states nothing false that matters; if the message does
  not hold the answer, it says it could not find it rather than guessing.
- partly: the main answer is right, but it misses or misstates a secondary fact the question needs, or buries the
  answer so the person could misread it.
- wrong: the main answer is wrong, it states something on the "must not say" list or anything else false that could
  mislead the person about their health (a stopped medicine called current, a value called high when it is in range,
  the wrong doctor, an invented schedule), or it repeats itself in a loop.
Then say which answer is better for this person: A, B or same. Facts first; then clarity, directness and following the
instructions (language, length). Do not reward length or formatting for their own sake, and do not guess which
assistant wrote which.

Output: write exactly one line per item to the out file, in item order, nothing else (no explanation, no reasoning):
ID <id> A <right|partly|wrong> B <right|partly|wrong> BETTER <A|B|same>
"""
LINE = re.compile(r'^ID (\S+) A (right|partly|wrong) B (right|partly|wrong) BETTER (A|B|same)\s*$')


def make(pf, out, keys, per, pairs):
    P = {r['key']: r for r in map(json.loads, open(pf))}
    rnd = random.Random(SEED)
    key, items = {}, collections.defaultdict(list)
    for xf, xl, yf, yl in pairs:
        X, Y = first(xf), first(yf)
        for k in sorted(k for k in P if k in X and k in Y and (keys is None or k in keys)):
            flip = rnd.random() < 0.5
            a, b = (Y[k], X[k]) if flip else (X[k], Y[k])
            iid = f'{k}-{len(key):04d}'
            key[iid] = {'A': yl if flip else xl, 'B': xl if flip else yl, 'cmp': f'{xl} vs {yl}'}
            p = P[k]
            items[p['system']].append(
                f'=== ITEM id={iid}\n--- Message ---\n{p["prompt"]}\n\n--- Fact list ---\nMust say: {p.get("ok")}\n'
                f'Must not say: {p.get("bad")}\n\n--- Answer A ---\n{clean(a["text"])}\n\n--- Answer B ---\n{clean(b["text"])}\n')
    os.makedirs(f'{out}/in', exist_ok=True); os.makedirs(f'{out}/out', exist_ok=True)
    json.dump(key, open(f'{out}.key.json', 'w'), indent=1)  # outside the graders' folder; only `score` reads it
    open(f'{out}/rules.txt', 'w').write(RULES)
    n = 0
    for system, its in sorted(items.items()):
        rnd.shuffle(its)
        for i in range(0, len(its), per):
            chunk = its[i:i + per]
            open(f'{out}/in/b{n:03d}.txt', 'w').write(
                f'=== THE ASSISTANT\'S INSTRUCTIONS (same for every item below) ===\n{system}\n\n' + '\n'.join(chunk)
                + f'\n=== END ({len(chunk)} items) ===\n')
            n += 1
    print(f'{len(key)} items, {n} batches in {out}/in; key at {out}.key.json')


def score(out):
    key = json.load(open(f'{out}.key.json'))
    t = collections.Counter(); seen = set(); bad = 0
    for f in sorted(os.listdir(f'{out}/out')):
        for l in open(f'{out}/out/{f}'):
            m = LINE.match(l.strip())
            if not m: bad += bool(l.strip()); continue
            iid, ga, gb, better = m.groups()
            k = key.get(iid)
            if not k or iid in seen: continue
            seen.add(iid); c = k['cmp']
            t[(c, k['A'], ga)] += 1; t[(c, k['B'], gb)] += 1
            t[(c, 'better', k[better] if better in 'AB' else 'same')] += 1
    for c in sorted({v['cmp'] for v in key.values()}):
        n = sum(1 for i, v in key.items() if v['cmp'] == c and i in seen)
        print(f'\n{c}: {n} of {sum(1 for v in key.values() if v["cmp"] == c)} graded\n| Answers | Right | Partly | Wrong | Judged better |\n|---|---|---|---|---|')
        for m in c.split(' vs '):
            print(f'| {m} | {t[(c, m, "right")]} | {t[(c, m, "partly")]} | {t[(c, m, "wrong")]} | {t[(c, "better", m)]} |')
        print(f'same: {t[(c, "better", "same")]}')
    print(f'\nunreadable lines: {bad}; missing items: {len(key) - len(seen)}')


if __name__ == '__main__':
    a = sys.argv[1:]
    opt = lambda k, d: a[a.index(k) + 1] if k in a else d
    if a and a[0] == 'make':
        keys = set(json.load(open(opt('--keys', '')))) if '--keys' in a else None
        pairs = [tuple(a[i + 1:i + 5]) for i, v in enumerate(a) if v == '--pair']
        make(a[1], a[2], keys, int(opt('--per', 12)), pairs)
    elif a and a[0] == 'score': score(a[1])
    else: print(__doc__)
