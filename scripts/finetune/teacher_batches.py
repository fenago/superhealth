"""Teacher answers by Claude subagents in a Claude Code session (no API key): split prompts into batch files a
subagent reads, and parse the answer files it writes back.
  python3 teacher_batches.py split <prompts.jsonl> <dir> [--size 50]   -> <dir>/sys-<hash>.txt, <dir>/in/bNNN.txt
  python3 teacher_batches.py parse <dir> <answers.jsonl>                  <- <dir>/out/bNNN.txt
Batch file: one system prompt per batch (named in its first line), then items "=== ITEM <n> key=<key>" + the user prompt
exactly as the app sends it. Answer file: "=== ANSWER key=<key>" + the answer text, for every item, in order."""
import json, sys, os, hashlib, re, collections
cmd = sys.argv[1]
if cmd == 'split':
    src, d = sys.argv[2], sys.argv[3]; size = int(sys.argv[sys.argv.index('--size') + 1]) if '--size' in sys.argv else 50
    os.makedirs(f'{d}/in', exist_ok=True); os.makedirs(f'{d}/out', exist_ok=True)
    rows = [json.loads(l) for l in open(src)]
    by = collections.defaultdict(list)
    for r in rows:
        h = hashlib.sha1(r['system'].encode()).hexdigest()[:12]
        if not os.path.exists(f'{d}/sys-{h}.txt'): open(f'{d}/sys-{h}.txt', 'w').write(r['system'])
        by[h].append(r)
    n = 0
    for h, rs in sorted(by.items()):
        for i in range(0, len(rs), size):
            with open(f'{d}/in/b{n:03d}.txt', 'w') as f:
                f.write(f'SYSTEM PROMPT FILE: {d}/sys-{h}.txt\n\n')
                for j, r in enumerate(rs[i:i + size], 1): f.write(f'=== ITEM {j} key={r["key"]}\n{r["prompt"]}\n\n')
            n += 1
    print(n, 'batches', {h: len(v) for h, v in by.items()})
elif cmd == 'parse':
    d, out = sys.argv[2], sys.argv[3]; got = []; missing = 0
    for fn in sorted(os.listdir(f'{d}/in')):
        want = re.findall(r'^=== ITEM \d+ key=(\w+)$', open(f'{d}/in/{fn}').read(), re.M)
        p = f'{d}/out/{fn}'
        ans = {}
        if os.path.exists(p):
            parts = re.split(r'^=== ANSWER key=(\w+)[ \t]*$', open(p).read(), flags=re.M)
            for k, t in zip(parts[1::2], parts[2::2]):
                if t.strip(): ans[k] = t.strip()
        for k in want:
            if k in ans: got.append({'key': k, 'sample': 0, 'teacher': 'claude-subagent', 'text': ans[k]})
            else: missing += 1
    open(out, 'w').write(''.join(json.dumps(x) + '\n' for x in got)); print(len(got), 'answers,', missing, 'missing')
