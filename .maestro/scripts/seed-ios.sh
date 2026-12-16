#!/usr/bin/env bash
# Copy the synthetic fixtures into the simulator's Files app: On My iPhone > Maestro.
# Usage: .maestro/scripts/seed-ios.sh <simulator-udid>
set -euo pipefail
UDID="${1:?simulator UDID}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
GROUPS_DIR="$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Containers/Shared/AppGroup"
LOCAL=""
for d in "$GROUPS_DIR"/*; do
  id=$(plutil -extract MCMMetadataIdentifier raw "$d/.com.apple.mobile_container_manager.metadata.plist" 2>/dev/null || true)
  if [ "$id" = "group.com.apple.FileProvider.LocalStorage" ]; then LOCAL="$d"; fi
done
if [ -z "$LOCAL" ]; then
  echo "Open the Files app on the simulator once, then run this again." >&2
  exit 1
fi
DEST="$LOCAL/File Provider Storage/Maestro"
mkdir -p "$DEST"
cp "$HERE"/fixtures/maestro-* "$DEST"/
echo "Seeded $(ls "$DEST" | wc -l | tr -d ' ') files into On My iPhone > Maestro"
