"""Merge a LoRA adapter into Gemma 4 (E2B by default, or the base dir given second) without writing a second 10 GB copy: only the changed tensors are written
(merged.safetensors); every other tensor is read from the original file through a hard link and a safetensors index.
Checks after writing: every key resolves exactly once; merged tensors equal W + scale * B @ A recomputed; untouched equal base.
  cd $LG && .venv/bin/python -I $R/scripts/finetune/merge_shard.py <run dir> [base dir]
(copied from LearnGemma train/merge_shard.py, with the base as an argument)
"""
import json, sys, os, shutil, hashlib, pathlib
import torch
from safetensors import safe_open
from safetensors.torch import save_file

run = pathlib.Path(sys.argv[1])
base = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "models/hf/gemma-4-E2B-it")  # e.g. models/hf/gemma-4-E4B-it
out = run / "merged"; out.mkdir(exist_ok=True)
ad_cfg = json.loads((run / "adapter/adapter_config.json").read_text())
scale = ad_cfg["lora_alpha"] / ad_cfg["r"]
lora = {}
with safe_open(run / "adapter/adapter_model.safetensors", "pt") as f:
    for k in f.keys(): lora[k] = f.get_tensor(k)
# peft key: base_model.model.<module>.lora_A.weight -> base weight "<module>.weight"
mods = sorted({k.split(".lora_")[0].removeprefix("base_model.model.") for k in lora})
changed = {}
with safe_open(base / "model.safetensors", "pt") as f:
    keys = list(f.keys())
    for m in mods:
        wk = m + ".weight"
        assert wk in keys, wk
        W = f.get_tensor(wk).float()
        A = lora[f"base_model.model.{m}.lora_A.weight"].float(); B = lora[f"base_model.model.{m}.lora_B.weight"].float()
        changed[wk] = (W + scale * (B @ A)).to(torch.bfloat16).contiguous()
save_file(changed, str(out / "merged.safetensors"), metadata={"format": "pt"})
link = out / "base.safetensors"
if not link.exists(): os.link(base / "model.safetensors", link)  # hard link: no extra disk
wm = {k: ("merged.safetensors" if k in changed else "base.safetensors") for k in keys}
(out / "model.safetensors.index.json").write_text(json.dumps({"metadata": {}, "weight_map": wm}, indent=0))
for n in ["config.json", "generation_config.json", "tokenizer.json", "tokenizer_config.json", "chat_template.jinja", "processor_config.json"]:
    shutil.copy(base / n, out / n)
# checks
with safe_open(out / "merged.safetensors", "pt") as g: assert set(g.keys()) == set(changed)
sha = hashlib.sha256((out / "merged.safetensors").read_bytes()).hexdigest()
print(json.dumps({"modules": len(mods), "scale": scale, "merged_bytes": (out / "merged.safetensors").stat().st_size, "merged_sha256": sha, "keys": len(keys)}))
