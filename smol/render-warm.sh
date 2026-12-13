#!/usr/bin/env bash
# Keep one smol microVM running with the card renderer inside (no network), so a card takes about a second.
#   ./smol/render-warm.sh start | stop | status
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SMOLVM="${SMOLVM:-$(command -v smolvm || echo "$HOME/.local/bin/smolvm")}"
[ -x "$SMOLVM" ] || { echo "render-warm.sh: smolvm not found; cards are only rendered inside a smol machine" >&2; exit 127; }
NAME=gcrender
IMAGE="${RENDER_IMAGE:-mcr.microsoft.com/playwright:v1.66.0-noble}"
ROOT="$HOME/genomecare-work/render-warm"
PW="$HOME/genomecare-work/cache/playwright-core-1.66.0"
running() { "$SMOLVM" machine ls 2>/dev/null | awk -v n="$NAME" '$1==n && $2=="running"{f=1} END{exit !f}'; }
case "${1:-start}" in
  status) running && echo running || echo stopped;;
  stop) "$SMOLVM" machine stop --name "$NAME" >/dev/null 2>&1 || true; "$SMOLVM" machine delete --name "$NAME" --force >/dev/null 2>&1 || true; echo stopped;;
  start)
    if running; then echo "already running"; exit 0; fi
    "$SMOLVM" machine delete --name "$NAME" --force >/dev/null 2>&1 || true
    [ -d "$PW/playwright-core" ] || { mkdir -p "$PW"; cp -r "$HERE/../node_modules/playwright-core" "$PW/playwright-core"; }
    mkdir -p "$ROOT/app" "$ROOT/jobs/in" "$ROOT/jobs/out"
    rm -f "$ROOT/jobs/in/"* "$ROOT/jobs/out/"* "$ROOT/jobs/alive" 2>/dev/null || true
    cp "$HERE/render-daemon.mjs" "$ROOT/app/render-daemon.mjs"
    "$SMOLVM" machine run -d --name "$NAME" --image "$IMAGE" --cpus 2 --mem 2048 \
      -v "$ROOT/app:/app:ro" -v "$PW:/pw:ro" -v "$ROOT/jobs:/jobs" -- node /app/render-daemon.mjs
    echo "started $NAME (no network for the guest)";;
  *) echo "usage: $0 start|stop|status" >&2; exit 64;;
esac
