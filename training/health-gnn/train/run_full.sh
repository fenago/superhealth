#!/usr/bin/env bash
# The full build-50 run on the Lambda A10 (README "Full run on all ~1M people"): train on every b* batch (all 4 graph
# heads, re-rank and the 14 prediction heads), evaluate with the Colorado held-out batch, export the .pgw.
# Refuses to start unless every batch carries the frozen converter_version (synthea/check_shards.py).
# Usage: bash run_full.sh [WORK=~/work/million] [OUT=~/work/runs/full] [EPOCHS=10]
set -euo pipefail
WORK=${1:-$HOME/work/million}; OUT=${2:-$HOME/work/runs/full}; EPOCHS=${3:-10}
HERE="$(cd "$(dirname "$0")" && pwd)"; PY=${PY:-$HOME/venv/bin/python}
WANT=$(cd "$HERE/../../.." && bun -e "import('$HERE/../synthea/convert.ts').then(async m => console.log(await m.converterVersion()))" | tail -1)
python3 "$HERE/../synthea/check_shards.py" "$WORK/shards" "$WANT" --expect 81
SH=$(ls -d "$WORK"/shards/b*/ | sed 's/^/--shards /' | tr '\n' ' ')
mkdir -p "$OUT"; cd "$HERE"
# v2 inputs: the optional ones the A/B smoke turned on (see README "v2 inputs"); override with V2_FLAGS="..."
V2_FLAGS="${V2_FLAGS---code-hash --edge-time}"
ulimit -n 65536 2>/dev/null || true
"$PY" train.py $SH --out "$OUT" --epochs "$EPOCHS" --batch 256 --device cuda --workers 26 --log-every 100 $V2_FLAGS 2>&1 | tee -a "$OUT/console.log"
"$PY" eval.py --ckpt "$OUT/best.pt" $SH --heldout "$WORK/shards/heldout" --out "$OUT" --device cuda --workers 26 > "$OUT/eval.out"
"$PY" export.py --ckpt "$OUT/best.pt" $SH --out "$OUT" --report "$OUT/report.json" | tee "$OUT/export.out"
echo "FULL RUN DONE $(date -u +%FT%TZ): $OUT/report.md, $OUT/health-gnn-50.pgw"
