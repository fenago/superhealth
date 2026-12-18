"""Answer harvested prompts with a .litertlm file on the native engine (no server).

python answer.py <model.litertlm> <prompts.jsonl> <out.jsonl> <cache_dir> [--n N] [--temp T] [--samples K] [--gpu|--cpu]
Writes one line per (key, sample): {key, sample, temp, s, text}. Resumable: keys already in out are skipped.
Greedy (top_k=1) when --temp 0, f32 activations (half precision corrupts numbers, see memory gemma-full-precision).
"""
import json, sys, time, os, argparse
import litert_lm
from litert_lm import interfaces as I

ap = argparse.ArgumentParser()
ap.add_argument('model'); ap.add_argument('prompts'); ap.add_argument('out'); ap.add_argument('cache')
ap.add_argument('--n', type=int, default=0); ap.add_argument('--temp', type=float, default=0.0)
ap.add_argument('--samples', type=int, default=1); ap.add_argument('--cpu', action='store_true')
ap.add_argument('--max_out', type=int, default=700)
a = ap.parse_args()

done = set()
if os.path.exists(a.out):
    for l in open(a.out):
        r = json.loads(l); done.add((r['key'], r['sample']))
rows = [json.loads(l) for l in open(a.prompts)]
if a.n: rows = rows[:a.n]
t = time.time()
e = litert_lm.Engine(a.model, backend=(I.Backend.CPU() if a.cpu else I.Backend.GPU()), max_num_tokens=8192,
                     cache_dir=a.cache, activation_data_type=litert_lm.engine.ActivationDataType.FLOAT32)
print('loaded', round(time.time() - t, 1), 'rows', len(rows), 'done', len(done), flush=True)
sc = (I.SamplerConfig(top_k=1, top_p=1.0, temperature=0.0) if a.temp == 0 else
      I.SamplerConfig(top_k=64, top_p=0.95, temperature=a.temp))
with open(a.out, 'a') as f:
    for i, r in enumerate(rows):
        for k in range(a.samples):
            if (r['key'], k) in done: continue
            t = time.time()
            try:
                c = e.create_conversation(system_message=r['system'], sampler_config=sc, max_output_tokens=a.max_out)
                with c: m = c.send_message(r['prompt'])
                txt = ''.join(x.get('text', '') for x in m['content']) if isinstance(m, dict) else str(m)
            except Exception as x:
                txt = 'ERROR ' + repr(x)
            f.write(json.dumps({'key': r['key'], 'sample': k, 'temp': a.temp, 's': round(time.time() - t, 1), 'text': txt}) + '\n'); f.flush()
        if i % 20 == 0: print(i, round(time.time() - t, 1), flush=True)
print('done', flush=True)
