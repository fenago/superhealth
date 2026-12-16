#!/usr/bin/env bash
# Copy the synthetic fixtures to the emulator's Downloads/Maestro folder and tell the media index.
# Usage: .maestro/scripts/seed-android.sh [emulator-serial]
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
ADB="${ADB:-adb}"
S=()
if [ -n "${1:-}" ]; then S=(-s "$1"); fi
"$ADB" "${S[@]}" shell mkdir -p /sdcard/Download/Maestro
for f in "$HERE"/fixtures/maestro-*; do
  "$ADB" "${S[@]}" push "$f" /sdcard/Download/Maestro/ >/dev/null 2>&1
  "$ADB" "${S[@]}" shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE \
    -d "file:///sdcard/Download/Maestro/$(basename "$f")" >/dev/null
done
echo "Seeded fixtures into Download/Maestro"
