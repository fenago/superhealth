"""Time .litertlm files on the native engine with the app's settings (GPU, f32 activations, 8192 tokens, no speculative
decoding), so a change can be judged against Google's file one thing at a time.

python bench_speed.py <cache_dir> <model.litertlm> [<model.litertlm> ...] [--prefill 2048] [--decode 256] [--reps 3]
  [--prompts prompts.jsonl --n 12 --max_out 400]

Per file: the engine's own Benchmark (fixed prefill and decode token counts, so answer length does not matter), median of
--reps runs. With --prompts, also the whole-answer time on the same prompts (greedy), as the app would see it.
Files run one after another in fresh engines; prints one JSON line per file.
"""
import argparse, json, os, shutil, statistics, time
import litert_lm
from litert_lm import interfaces as I

ap = argparse.ArgumentParser()
ap.add_argument('cache'); ap.add_argument('models', nargs='+')
ap.add_argument('--prefill', type=int, default=2048); ap.add_argument('--decode', type=int, default=256)
ap.add_argument('--reps', type=int, default=3)
ap.add_argument('--ring', choices=['on', 'off'], help='use_ringbuffers_local_attention (default: the runtime\'s)')
ap.add_argument('--prompts'); ap.add_argument('--n', type=int, default=12); ap.add_argument('--max_out', type=int, default=400)
a = ap.parse_args()
F32 = litert_lm.engine.ActivationDataType.FLOAT32
med = lambda xs: round(statistics.median(xs), 2)

for m in a.models:
    cache = os.path.join(a.cache, os.path.basename(m)); os.makedirs(cache, exist_ok=True)
    out = {'model': m, 'bytes': os.path.getsize(m), 'ring': a.ring}
    pf, dc, tt = [], [], []
    for _ in range(a.reps):
        b = litert_lm.Benchmark(m, I.Backend.GPU(), prefill_tokens=a.prefill, decode_tokens=a.decode, max_num_tokens=8192,
                                cache_dir=cache, enable_speculative_decoding=False, activation_data_type=F32,
                                use_ringbuffers_local_attention=None if not a.ring else a.ring == 'on')
        r = b.run(); b.close()
        pf.append(r.last_prefill_tokens_per_second); dc.append(r.last_decode_tokens_per_second); tt.append(r.time_to_first_token_in_second)
    out.update(prefill_tps=med(pf), decode_tps=med(dc), ttft_s=med(tt))
    if a.prompts:
        rows = [json.loads(l) for l in open(a.prompts)][:a.n]
        e = litert_lm.Engine(m, backend=I.Backend.GPU(), max_num_tokens=8192, cache_dir=cache, activation_data_type=F32,
                             use_ringbuffers_local_attention=None if not a.ring else a.ring == 'on')
        sc = I.SamplerConfig(top_k=1, top_p=1.0, temperature=0.0); secs, chars = [], []
        for r in rows:
            t = time.time()
            c = e.create_conversation(system_message=r['system'], sampler_config=sc, max_output_tokens=a.max_out)
            with c: msg = c.send_message(r['prompt'])
            secs.append(time.time() - t); chars.append(len(''.join(x.get('text', '') for x in msg['content'])))
        out.update(answer_s=round(sum(secs) / len(secs), 2), answer_chars=round(sum(chars) / len(chars)))
        del e
    shutil.rmtree(cache, ignore_errors=True)  # GPU program caches are ~2 GB a file
    print(json.dumps(out), flush=True)
