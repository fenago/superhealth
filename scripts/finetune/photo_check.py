"""Photo check: does a .litertlm still read a picture? Sends synthetic test images (no real person's data) with a
question through the native engine, greedy, f32, and prints the answers as JSON.
  python photo_check.py <model.litertlm> <cache_dir> <image> "<question>" [<image> "<question>" ...]"""
import json, sys, time
import litert_lm
from litert_lm import interfaces as I
m, cache, *pairs = sys.argv[1:]
t = time.time()
e = litert_lm.Engine(m, backend=I.Backend.GPU(), vision_backend=I.Backend.GPU(), max_num_tokens=8192, max_num_images=1,
                     cache_dir=cache, activation_data_type=litert_lm.engine.ActivationDataType.FLOAT32)
res = {"model": m, "load_s": round(time.time() - t, 1), "answers": []}
for img, q in zip(pairs[0::2], pairs[1::2]):
    t = time.time()
    try:
        c = e.create_conversation(sampler_config=I.SamplerConfig(top_k=1, top_p=1.0, temperature=0.0), max_output_tokens=300)
        with c: r = c.send_message({"role": "user", "content": [{"type": "image", "path": img}, {"type": "text", "text": q}]})
        txt = ''.join(x.get('text', '') for x in r['content']) if isinstance(r, dict) else str(r)
    except Exception as x:
        txt = 'ERROR ' + repr(x)
    res["answers"].append({"image": img, "q": q, "s": round(time.time() - t, 1), "text": txt})
print(json.dumps(res, indent=1))
