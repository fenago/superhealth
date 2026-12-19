#!/bin/zsh
# Needs ~35-40 GB free. LearnGemma at $LG (default ~/ClaudeProjects/LearnGemma/learngemma) with its .venv-export.
# export_dec.sh <model dir> <out dir> [extra export flags...]: export only the decoder (wi4b32), stop before the float
# per-layer table, keep model_quantized.tflite only.
# KEEP_EMB=1: run the whole export (a new base, e.g. E4B, has no embedders of ours yet) and also keep
# embedder_quantized.tflite and per_layer_embedder_quantized.tflite; needs much more disk (E4B: plan on 80 GB).
setopt nullglob
M=${1:?model dir}; O=${2:?out dir}; shift 2; LOG=$O.log; mkdir -p "$O"
cd ${LG:-~/ClaudeProjects/LearnGemma/learngemma}
USE_HUB_KERNELS=0 HF_HUB_OFFLINE=1 .venv-export/bin/python -I export/export_litertlm.py "$M" "$O" \
  --externalize_embedder --cache_length=8192 --prefill_lengths=128,1024 --keep_temporary_files \
  --quantization_recipe=dynamic_wi4b32_afp32 --jinja_chat_template_override=litert-community/gemma-4-E2B-it-litert-lm "$@" > "$LOG" 2>&1 &
P=$!
while kill -0 $P 2>/dev/null; do
  f=$(df -g ~ | tail -1 | awk '{print $4}')
  if [ "$f" -lt 4 ]; then echo "LOW DISK $f GB: stopping"; kill $P; break; fi
  if [ -z "$KEEP_EMB" ] && grep -q "START\] LiteRT GenAI Export > Export per_layer_embedder" "$LOG"; then sleep 2; kill $P; break; fi
  sleep 5
done
wait $P 2>/dev/null
DROP=(model.tflite embedder.tflite per_layer_embedder.tflite); [ -z "$KEEP_EMB" ] && DROP+=(embedder_quantized.tflite per_layer_embedder_quantized.tflite)
for x in $DROP; do
  [ -f "${O:?}/$x" ] && rm -f "${O:?}/$x"
done
ls -la "$O" | grep tflite; grep -E "cache_length |enable_gpu_dynamic_cache|use_bool_mask|use_sdpa|apply_gpu|fp16 |Quantized model size" "$LOG" | head -10
