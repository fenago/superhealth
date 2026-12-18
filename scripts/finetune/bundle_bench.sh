#!/bin/zsh
# bundle_bench.sh <work dir> <name> [bench flags...]: bundle the work dir's decoder with our embedders into Google's file,
# then bench it against stock. Writes $OUT/<name>.litertlm. Settings (environment, with defaults):
#   OUT    where the phone file goes          (default ~/ClaudeProjects/superhealth-finetune/phone)
#   LG     LearnGemma checkout                (default ~/ClaudeProjects/LearnGemma/learngemma; uses its .venv-export)
#   EMB    unpacked embedder sections         (default ~/ClaudeProjects/superhealth-finetune/runs/smoke2/selfexport-unpacked)
#   STOCK  Google's file                      (default ~/ClaudeProjects/LearnGemma/models/gemma-4-E2B-it.litertlm)
#   BENCHPY a python with litert_lm 0.20.1    (default ~/.local/share/uv/tools/litert-lm/bin/python)
W=${1:?work dir}; N=${2:?name}; shift 2
F=${0:A:h}
OUT=${OUT:-~/ClaudeProjects/superhealth-finetune/phone}; mkdir -p $OUT
U=${EMB:-~/ClaudeProjects/superhealth-finetune/runs/smoke2/selfexport-unpacked}
G=${STOCK:-~/ClaudeProjects/LearnGemma/models/gemma-4-E2B-it.litertlm}
B=${BENCHPY:-~/.local/share/uv/tools/litert-lm/bin/python}
cd ${LG:-~/ClaudeProjects/LearnGemma/learngemma}
.venv-export/bin/python -I $F/bundle_tuned.py $G "$W" $OUT/$N.litertlm $OUT/bscratch-$N \
  --emb $U/Section4_TFLiteModel_tf_lite_embedder.tflite $U/Section6_TFLiteWeights_tf_lite_embedder.weight \
  --ple $U/Section5_TFLiteModel_tf_lite_per_layer_embedder.tflite $U/Section7_TFLiteWeights_tf_lite_per_layer_embedder.weight > $OUT/$N.bundle.log 2>&1 || { echo bundle failed; tail -5 $OUT/$N.bundle.log; exit 1; }
rm -rf "${OUT:?}/bscratch-$N"
$B -I $F/bench_speed.py $OUT/bench-cache $G $OUT/$N.litertlm --reps 2 "$@" 2>&1 | grep '^{' | python3 -c "
import sys,json
for l in sys.stdin: d=json.loads(l); print(d['model'].split('/')[-1], 'prefill',d['prefill_tps'],'decode',d['decode_tps'],'ttft',d['ttft_s'],'answer_s',d.get('answer_s'),'chars',d.get('answer_chars'))"
