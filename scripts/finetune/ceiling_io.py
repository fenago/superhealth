"""Ceiling set (kb-testset people: SCORING ONLY, never training data) to and from teacher.py.
  python3 scripts/finetune/ceiling_io.py prompts <answers.json.pending.json> <prompts.jsonl>
      (the pending file comes from BENCH_MODEL_FILE=answers.json bun scripts/graph-bench/run.ts --modes full, in a
       `git archive` copy of the main session's branch; the key is run.ts's promptKey)
  python3 scripts/finetune/ceiling_io.py answers <teacher.jsonl> <answers.json>
      (then run run.ts again with BENCH_MODEL_FILE=answers.json: it grades with the questions file's patterns)
Rows are marked split=ceiling-test so no training script can pick them up by mistake."""
import json, sys
cmd, src, dst = sys.argv[1:4]
if cmd == 'prompts':
    d = json.load(open(src))
    with open(dst, 'w') as f:
        for k, v in d.items(): f.write(json.dumps({'key': k, 'split': 'ceiling-test', 'system': v['system'], 'prompt': v['prompt']}) + '\n')
    print(len(d), 'prompts ->', dst)
elif cmd == 'answers':
    out = {}
    for l in open(src):
        x = json.loads(l)
        if x.get('sample', 0) == 0 and x.get('text'): out[x['key']] = x['text']
    json.dump(out, open(dst, 'w'), indent=1); print(len(out), 'answers ->', dst)
