#!/usr/bin/env bash
# Smoke test: unit tests, 1 epoch over the shards (all 4 graph heads + the 14 prediction heads where the shards carry
# extras, converter >= 0.2.0), then eval (calibration, thresholds) and export (.pgw with header.heads + ref.json).
# Usage: training/health-gnn/train/smoke.sh [SHARDS_DIR] [OUT_DIR] [PYTHON] [DEVICE]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(cd "$HERE/../../../.." && pwd)/synthea-work"
SHARDS="${1:-$WORK/shards/pilot-1000-seed1}"
OUT="${2:-$WORK/runs/smoke-cpu-1ep}"
PY="${3:-$WORK/venv/bin/python}"
DEV="${4:-cpu}"
rm -rf "$OUT"
cd "$HERE"
t() { local s=$(date +%s); "$@"; echo "[$(( $(date +%s) - s )) s] $*" >&2; }
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 SHARDS="$SHARDS" t "$PY" -m pytest -q -p no:cacheprovider test_heads.py
t "$PY" train.py --shards "$SHARDS" --out "$OUT" --epochs 1 --batch 64 --device "$DEV" --max-people "${MAX_PEOPLE:-1000}" --log-every 5
t "$PY" eval.py --ckpt "$OUT/best.pt" --shards "$SHARDS" --out "$OUT" --device "$DEV" > /dev/null
t "$PY" export.py --ckpt "$OUT/best.pt" --shards "$SHARDS" --out "$OUT" --report "$OUT/report.json"
echo "report: $OUT/report.md"
