#!/usr/bin/env bash
# Smoke test: 1 epoch on CPU over the 1,000-person pilot, then eval and export. Prints wall times.
# Usage: training/health-gnn/train/smoke.sh [SHARDS_DIR] [OUT_DIR] [PYTHON]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(cd "$HERE/../../../.." && pwd)/synthea-work"
SHARDS="${1:-$WORK/shards/pilot-1000-seed1}"
OUT="${2:-$WORK/runs/smoke-cpu-1ep}"
PY="${3:-$WORK/venv/bin/python}"
rm -rf "$OUT"
cd "$HERE"
t() { local s=$(date +%s); "$@"; echo "[$(( $(date +%s) - s )) s] $*" >&2; }
t "$PY" train.py --shards "$SHARDS" --out "$OUT" --epochs 1 --batch 64 --device cpu --max-people 1000 --log-every 5
t "$PY" eval.py --ckpt "$OUT/best.pt" --shards "$SHARDS" --out "$OUT" > /dev/null
t "$PY" export.py --ckpt "$OUT/best.pt" --shards "$SHARDS" --out "$OUT" --report "$OUT/report.json"
echo "report: $OUT/report.md"
