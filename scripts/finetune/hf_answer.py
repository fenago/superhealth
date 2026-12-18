"""Answer prompts with the bf16 Hugging Face model, with or without a LoRA adapter (the training-side check, before any
export). Greedy, same chat template as training. Output lines match answer.py: {key, sample, temp, s, text}.
Resumable: keys already in <out> are skipped. Run from LearnGemma's learngemma folder with its venv:
  .venv/bin/python -I hf_answer.py <prompts.jsonl> <out.jsonl> [--adapter <run>/adapter] [--max_new 600] [--limit N]
"""
import argparse, json, os, time, torch
from transformers import AutoModelForCausalLM, AutoTokenizer

ap = argparse.ArgumentParser()
ap.add_argument("prompts"); ap.add_argument("out"); ap.add_argument("--adapter")
ap.add_argument("--model", default=os.path.expanduser("~/ClaudeProjects/LearnGemma/learngemma/models/hf/gemma-4-E2B-it"))
ap.add_argument("--max_new", type=int, default=600); ap.add_argument("--limit", type=int, default=0)
a = ap.parse_args()
DEV = "mps" if torch.backends.mps.is_available() else "cpu"
tok = AutoTokenizer.from_pretrained(a.model)
model = AutoModelForCausalLM.from_pretrained(a.model, dtype=torch.bfloat16).to(DEV)
if a.adapter:
    from peft import PeftModel
    model = PeftModel.from_pretrained(model, a.adapter).to(DEV)
model.eval()
stop = [tok.convert_tokens_to_ids("<turn|>"), tok.eos_token_id]
done = set()
if os.path.exists(a.out):
    done = {json.loads(l)["key"] for l in open(a.out)}
rows = [json.loads(l) for l in open(a.prompts)]
if a.limit: rows = rows[:a.limit]
with open(a.out, "a") as f, torch.no_grad():
    for r in rows:
        if r["key"] in done: continue
        msgs = [{"role": "system", "content": r["system"]}, {"role": "user", "content": r["prompt"]}]
        text_in = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True, enable_thinking=False)  # as train_lora.py
        ids = tok(text_in, add_special_tokens=False, return_tensors="pt").input_ids.to(DEV)
        t0 = time.time()
        out = model.generate(input_ids=ids, max_new_tokens=a.max_new, do_sample=False, eos_token_id=stop)
        text = tok.decode(out[0, ids.shape[1]:], skip_special_tokens=True).strip()
        f.write(json.dumps({"key": r["key"], "sample": 0, "temp": 0, "s": round(time.time() - t0, 1), "text": text}) + "\n"); f.flush()
        done.add(r["key"])
print("done", len(done))
