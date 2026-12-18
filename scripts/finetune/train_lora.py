"""LoRA fine-tune of Gemma 4 E2B on the app's own chat prompts (docs/v2/finetune-teacher-plan.md, Steps 6-7).
Runs with LearnGemma's training venv (transformers + peft, MPS on a Mac, CUDA on a rented GPU) from the LearnGemma
folder so its base weights resolve; nothing in LearnGemma is written.

  cd ~/ClaudeProjects/LearnGemma/learngemma && .venv/bin/python -I <repo>/scripts/finetune/train_lora.py \
     --rows <rows.jsonl> --out <run dir outside the repo> [--dev <rows.jsonl>]

rows: one JSON per line {key, system, prompt, target}. The text is rendered with the model's chat template exactly as
the phone sends it (system turn, user turn, model turn, thinking off); loss is on the answer tokens and the end-of-turn
token only. Writes <out>/adapter and <out>/run-card.json (data hash, hyper-parameters, loss before/after on dev).
Same LoRA targets as LearnGemma v0.1 (attention, MLP, per-layer gate and projection), so merge_shard.py applies.
"""
import argparse, hashlib, json, math, os, random, shutil, sys, time, pathlib
import torch
from transformers import AutoTokenizer, AutoModelForCausalLM
from peft import LoraConfig, get_peft_model

ap = argparse.ArgumentParser()
ap.add_argument("--rows", required=True); ap.add_argument("--out", required=True); ap.add_argument("--dev", default=None)
ap.add_argument("--model", default="models/hf/gemma-4-E2B-it")
ap.add_argument("--rank", type=int, default=16); ap.add_argument("--alpha", type=int, default=32); ap.add_argument("--dropout", type=float, default=0.05)
ap.add_argument("--lr", type=float, default=1e-4); ap.add_argument("--epochs", type=float, default=1.0); ap.add_argument("--accum", type=int, default=8)
ap.add_argument("--max_len", type=int, default=8192); ap.add_argument("--seed", type=int, default=1234)
ap.add_argument("--min_free_gb", type=float, default=6.0)  # the adapter is ~100 MB; this guards swap, not our files
ap.add_argument("--save_every", type=int, default=64, help="examples between adapter checkpoints")
ap.add_argument("--no_ple", action="store_true", help="leave the per-layer input gate and projection out of the LoRA targets")
ap.add_argument("--keep_checkpoints", action="store_true", help="keep each checkpoint as adapter-ex<N> (for loop checks)")
args = ap.parse_args()
random.seed(args.seed); torch.manual_seed(args.seed)
OUT = pathlib.Path(args.out); OUT.mkdir(parents=True, exist_ok=True)
DEV = "cuda" if torch.cuda.is_available() else "mps"
tok = AutoTokenizer.from_pretrained(args.model)
END = "<turn|>"

def encode(r):
    msgs = [{"role": "system", "content": r["system"]}, {"role": "user", "content": r["prompt"]}]
    p = tok(tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True, enable_thinking=False), add_special_tokens=False).input_ids
    t = tok(r["target"].strip() + END, add_special_tokens=False).input_ids
    return p[-(args.max_len - len(t)):], t

def load(f):
    raw = pathlib.Path(f).read_bytes()
    return [json.loads(l) for l in raw.decode().splitlines() if l.strip()], hashlib.sha256(raw).hexdigest()
train, train_sha = load(args.rows)
dev, dev_sha = load(args.dev) if args.dev else ([], None)
random.shuffle(train)

model = AutoModelForCausalLM.from_pretrained(args.model, dtype=torch.bfloat16).to(DEV)
model.config.use_cache = False
target = (r"model\.language_model\.layers\.\d+\.(self_attn\.(q_proj|k_proj|v_proj|o_proj)|mlp\.(gate_proj|up_proj|down_proj)"
          + ("" if args.no_ple else r"|per_layer_input_gate|per_layer_projection") + ")")
model = get_peft_model(model, LoraConfig(r=args.rank, lora_alpha=args.alpha, lora_dropout=args.dropout, target_modules=target, task_type="CAUSAL_LM"))
trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
model.gradient_checkpointing_enable(); model.enable_input_require_grads()
opt = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=args.lr, weight_decay=0.0)
order = [train[i % len(train)] for i in range(int(len(train) * args.epochs))]
steps = math.ceil(len(order) / args.accum); warm = max(1, steps // 20)
sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1.0, (s + 1) / warm) * max(0.0, 0.5 * (1 + math.cos(math.pi * min(1.0, s / steps)))))

def step_loss(r):
    p, t = encode(r)
    # Only the answer positions need logits: with a 262k vocabulary, full logits for a
    # 2k-token prompt cost several GB and pushed this Mac into swap.
    ids = torch.tensor([p + t], device=DEV)
    logits = model(input_ids=ids, logits_to_keep=len(t) + 1).logits[0, :-1].float()
    return torch.nn.functional.cross_entropy(logits, torch.tensor(t, device=DEV))

@torch.no_grad()
def dev_loss():
    if not dev: return None
    model.eval(); s = sum(step_loss(r).item() for r in dev) / len(dev); model.train(); return round(s, 4)

t0 = time.time(); log = []
before = dev_loss(); print({"dev_loss_before": before, "train": len(order), "trainable": trainable}, flush=True)
model.train(); opt.zero_grad(); run = 0.0
for i, r in enumerate(order):
    loss = step_loss(r) / args.accum; loss.backward(); run += loss.item()
    if (i + 1) % args.accum == 0 or i + 1 == len(order):
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0); opt.step(); sched.step(); opt.zero_grad()
        log.append({"ex": i + 1, "loss": round(run, 4), "s": round(time.time() - t0)}); print(log[-1], flush=True); run = 0.0
        if (i + 1) % args.save_every < args.accum:  # a stop loses at most save_every examples
            model.save_pretrained(OUT / "adapter-last")
            if args.keep_checkpoints: model.save_pretrained(OUT / f"adapter-ex{i + 1}")
        if shutil.disk_usage(str(OUT)).free / 1e9 < args.min_free_gb:
            model.save_pretrained(OUT / "adapter-last"); print("disk guard: saved adapter-last at ex", i + 1, flush=True); sys.exit(3)
after = dev_loss(); print({"dev_loss_after": after}, flush=True)
model.save_pretrained(OUT / "adapter")
ad = OUT / "adapter" / "adapter_model.safetensors"
card = {"base": args.model, "device": DEV, "framework": f"transformers {__import__('transformers').__version__}, peft {__import__('peft').__version__}, torch {torch.__version__}",
        "data": {"rows": args.rows, "sha256": train_sha, "n": len(train), "dev": args.dev, "dev_sha256": dev_sha, "dev_n": len(dev)},
        "hyper": {"rank": args.rank, "alpha": args.alpha, "dropout": args.dropout, "lr": args.lr, "epochs": args.epochs, "accum": args.accum, "targets": target, "trainable": trainable, "loss": "answer + end-of-turn tokens"},
        "dev_loss": {"before": before, "after": after}, "time_s": round(time.time() - t0), "log": log,
        "adapter": {"bytes": ad.stat().st_size, "sha256": hashlib.sha256(ad.read_bytes()).hexdigest()}}
(OUT / "run-card.json").write_text(json.dumps(card, indent=1)); print("saved", OUT, card["time_s"], "s", flush=True)
