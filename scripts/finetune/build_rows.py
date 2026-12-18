"""Build training rows {key, kind, system, prompt, target} from harvested prompts and graded answers.
  python3 build_rows.py <out.jsonl> --pass <prompts.jsonl>:<pass.jsonl> [...] --replay <prompts.jsonl>:<answers.jsonl> [--replay_n N]
--pass: answers that passed scripts/finetune/grade.ts (--pass-out), joined to their prompt by key.
--replay: the base model's own answers to other jobs (no grading; ERROR and empty answers dropped).
A key appears once. Prints counts by kind."""
import json, sys, argparse, collections, random
ap = argparse.ArgumentParser(); ap.add_argument('out'); ap.add_argument('--pass', dest='passes', action='append', default=[])
ap.add_argument('--replay', action='append', default=[]); ap.add_argument('--replay_n', type=int, default=0); ap.add_argument('--seed', type=int, default=7)
a = ap.parse_args(); random.seed(a.seed)
rd = lambda f: [json.loads(l) for l in open(f) if l.strip()]
rows, seen = [], set()
def add(p, text, src):
    if p['key'] in seen or not text.strip() or text.startswith('ERROR '): return
    seen.add(p['key']); rows.append({'key': p['key'], 'kind': p.get('kind', 'general'), 'src': src, 'system': p['system'], 'prompt': p['prompt'], 'target': text.strip()})
for spec in a.passes:
    pf, af = spec.split(':'); P = {p['key']: p for p in rd(pf)}
    for x in rd(af):
        if x['key'] in P: add(P[x['key']], x['text'], 'pass')
rep = []
for spec in a.replay:
    pf, af = spec.split(':'); P = {p['key']: p for p in rd(pf)}
    rep += [(P[x['key']], x['text']) for x in rd(af) if x['key'] in P]
random.shuffle(rep)
for p, t in rep[:a.replay_n or None]: add(p, t, 'replay')
random.shuffle(rows)
open(a.out, 'w').write(''.join(json.dumps(r) + '\n' for r in rows))
print(len(rows), dict(collections.Counter(r['kind'] for r in rows)), dict(collections.Counter(r['src'] for r in rows)))
