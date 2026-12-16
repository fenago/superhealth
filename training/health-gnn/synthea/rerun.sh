#!/usr/bin/env bash
# One-time regeneration with the frozen converter (gnn-build-50.md §11, 2026-12-16): every batch whose manifest lacks
# the final converter_version (or was generated before patient_expenses.csv was switched on) is moved to old/ and
# made again by run.sh with the same seed and state, so it is the same people. old/ is deleted only after every batch
# verifies. Run in its own tmux session AFTER the first generation run printed "ALL DONE".
#
# Usage: rerun.sh <synthea dir> <app dir> <work dir> [batches=80] [people per batch=12500] [parallel=3]
set -euo pipefail
SYN=${1:?synthea dir}; APP=${2:?app dir}; WORK=${3:?work dir}
BATCHES=${4:-80}; PER=${5:-12500}; PAR=${6:-3}
HERE="$APP/training/health-gnn/synthea"
WANT=$(cd "$APP" && bun -e "import('$HERE/convert.ts').then(async m => console.log(await m.converterVersion()))" 2>/dev/null | tail -1)
[[ "$WANT" == sha256:* ]] || { echo "cannot compute converter_version"; exit 1; }
echo "final converter_version $WANT  $(date -u +%FT%TZ)" | tee -a "$WORK/logs/rerun.log"
mkdir -p "$WORK/old"
STALE=$(python3 "$HERE/check_shards.py" "$WORK/shards" "$WANT" --stale)
for id in $STALE; do mv "$WORK/shards/$id" "$WORK/old/$id"; done
echo "rerunning $(echo $STALE | wc -w) batches: $STALE" | tee -a "$WORK/logs/rerun.log"
T0=$(date +%s)
bash "$HERE/run.sh" "$SYN" "$APP" "$WORK" "$BATCHES" "$PER" "$PAR" || true
echo "rerun took $(( $(date +%s) - T0 )) s" | tee -a "$WORK/logs/rerun.log"
if python3 "$HERE/check_shards.py" "$WORK/shards" "$WANT" --expect $((BATCHES + 1)) | tee -a "$WORK/logs/rerun.log"; then
  rm -rf "$WORK/old"
  echo "VERIFIED; old/ deleted $(date -u +%FT%TZ)" | tee -a "$WORK/logs/rerun.log"
else
  echo "NOT VERIFIED; old/ kept $(date -u +%FT%TZ)" | tee -a "$WORK/logs/rerun.log"
  exit 1
fi
