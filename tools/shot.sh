#!/usr/bin/env bash
# A still of the page as a PNG, through headless Edge with a throwaway profile.
#   tools/shot.sh <out.png> ["query string"] [width] [height]
# e.g. tools/shot.sh shots/a.png "t=12&mode=still&ui=0" 1920 1080
set -e
OUT="$1"; QUERY="${2:-t=8&ui=0}"; W="${3:-1920}"; H="${4:-1080}"
EDGE="/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
ROOT="$(cd "$(dirname "$0")/.." && pwd -W)"
mkdir -p "$(dirname "$OUT")"
# Edge keeps a just-edited script for a few minutes without asking the server again (the server sends no
# cache rules), and the still then shows the code as it was: start every still with an empty cache.
rm -rf "$ROOT/.edge-profile/Default/Cache" "$ROOT/.edge-profile/Default/Code Cache"
"$EDGE" --headless=new --disable-gpu-sandbox --enable-unsafe-swiftshader --hide-scrollbars \
  --user-data-dir="$ROOT/.edge-profile" --no-first-run --force-device-scale-factor=1 \
  --window-size="$W,$H" --virtual-time-budget=4000 --disk-cache-size=1 \
  --screenshot="$(cd "$(dirname "$OUT")" && pwd -W)/$(basename "$OUT")" \
  "http://127.0.0.1:8930/?$QUERY" >/dev/null 2>&1
ls -la "$OUT"
