#!/usr/bin/env bash
# Generate and convert synthetic people in batches (gnn-build-50.md §2b-2c; training-on-lambda.md step 8).
# Each batch: Synthea makes N people as CSV -> convert.ts turns them into graph shards -> the raw CSV is deleted
# once the shard manifest exists. Several batches run at once (Synthea uses ~11 cores, conversion ~1).
#
# Usage: run.sh <synthea dir> <app dir> <work dir> [batches=80] [people per batch=12500] [parallel=3]
# Seeds: batch i uses -s 100000+i -cs 200000+i (never reused). States rotate through ten; Colorado is held out
# (batch "heldout", seed 100999) and never used for training.
set -euo pipefail
SYN=${1:?synthea dir}; APP=${2:?app dir}; WORK=${3:?work dir}
BATCHES=${4:-80}; PER=${5:-12500}; PAR=${6:-3}
CONF="$APP/training/health-gnn/synthea/superhealth.properties"
JAR="$SYN/build/libs/synthea-with-dependencies.jar"
STATES=(Massachusetts Florida Texas California "New York" Georgia Ohio Arizona Washington Illinois)
mkdir -p "$WORK/raw" "$WORK/shards" "$WORK/logs"
export SYN APP WORK PER CONF JAR

one() {
  local id=$1 state=$2 seed=$3 n=$4
  local raw="$WORK/raw/$id" out="$WORK/shards/$id" log="$WORK/logs/$id.log"
  if [ -f "$out/manifest.json" ]; then echo "$id skip (done)"; return 0; fi
  rm -rf "$raw" "$out"; mkdir -p "$raw"
  local t0=$(date +%s)
  (cd "$SYN" && java -Xmx16g -jar "$JAR" -c "$CONF" --exporter.baseDirectory="$raw/" \
     -s "$seed" -cs "$((seed + 100000))" -p "$n" "$state") > "$log" 2>&1 || { echo "$id GEN FAILED (see $log)"; return 1; }
  local t1=$(date +%s)
  (cd "$APP" && bun training/health-gnn/synthea/convert.ts --csv "$raw/csv" --out "$out" --n "$n" --seed "$seed") >> "$log" 2>&1 \
     || { echo "$id CONVERT FAILED (see $log)"; return 1; }
  local t2=$(date +%s)
  [ -f "$out/manifest.json" ] || { echo "$id NO MANIFEST"; return 1; }
  local rawsize=$(du -sm "$raw" | cut -f1)
  rm -rf "$raw"
  echo "$id ok state=$state seed=$seed people=$n gen=$((t1 - t0))s convert=$((t2 - t1))s raw=${rawsize}MB shards=$(du -sm "$out" | cut -f1)MB"
}
export -f one

{
  for i in $(seq 1 "$BATCHES"); do
    printf 'b%03d\t%s\t%d\t%d\n' "$i" "${STATES[$(( (i - 1) % 10 ))]}" $((100000 + i)) "$PER"
  done
  printf 'heldout\tColorado\t%d\t%d\n' 100999 20000
} | tr '\n' '\0' | xargs -0 -P "$PAR" -I{} bash -c 'IFS=$'"'"'\t'"'"' read -r id st sd n <<< "$1"; one "$id" "$st" "$sd" "$n"' _ {} \
  | tee -a "$WORK/logs/progress.log"
echo "ALL DONE $(date -u +%FT%TZ)" | tee -a "$WORK/logs/progress.log"
