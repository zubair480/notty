#!/usr/bin/env bash
# Render self-contained HTML cards to PNG with Playwright inside ONE ephemeral smol machine (microVM).
# Run this inside WSL/Linux/macOS.
#   ./smol/render.sh <cards-dir> <out-dir>
#
# <cards-dir> holds <id>.html files plus manifest.json: [{"id": "...", "width": 390, "height": 800?}].
# <out-dir> receives <id>.png (3x device pixels), result.json (per card) and run.json (run facts).
#
# - The cards are copied to a fresh temp dir on the local Linux disk (never /mnt/c) and mounted READ-ONLY.
# - playwright-core comes from this repo's node_modules (pure JS, no download). A copy is kept on the
#   Linux disk per version and mounted read-only; the browser is the image's own Chromium.
# - The guest gets NO network: no --net, no --allow-host. The page also aborts and reports every request
#   that is not file: or data: (see render-guest.mjs).
# - The whole batch is rendered by one VM. The temp dir and any leftover machine are deleted on exit.
# - There is no fallback: if smolvm is missing this exits non-zero. It never uses a local browser.
set -euo pipefail

IMAGE="${RENDER_IMAGE:-mcr.microsoft.com/playwright:v1.66.0-noble}"
WORK_ROOT="${GENOMECARE_WORK:-$HOME/genomecare-work}"
CPUS="${RENDER_CPUS:-4}"
MEM_MB="${RENDER_MEM_MB:-2048}"
TIMEOUT="${RENDER_TIMEOUT:-90s}"
# Reuse the image digest resolved in the last day: no registry round trip on warm runs (0 = check every run).
DIGEST_TTL="${RENDER_DIGEST_TTL:-86400}"
NETWORK_POLICY="none (no --net, no --allow-host; guest egress disabled, image pulled by smolvm before the workload)"

die() { echo "render.sh: $1" >&2; exit "${2:-1}"; }
now() { date +%s.%N; }
secs() { awk -v a="$1" -v b="$2" 'BEGIN{printf "%.1f", b-a}'; }

[ $# -eq 2 ] || die "usage: $0 <cards-dir> <out-dir>" 64
CARDS="$1"; OUT="$2"
[ -d "$CARDS" ] || die "cards dir not found: $CARDS" 66
[ -f "$CARDS/manifest.json" ] || die "no manifest.json in $CARDS" 66
HERE="$(cd "$(dirname "$0")" && pwd)"
PW_SRC="${RENDER_PLAYWRIGHT_CORE:-$HERE/../node_modules/playwright-core}"
[ -f "$PW_SRC/package.json" ] || die "playwright-core not found at $PW_SRC (run npm install)" 66

SMOLVM="${SMOLVM:-$(command -v smolvm || true)}"
[ -n "$SMOLVM" ] || { [ -x "$HOME/.local/bin/smolvm" ] && SMOLVM="$HOME/.local/bin/smolvm"; }
[ -n "$SMOLVM" ] && [ -x "$SMOLVM" ] || die "smolvm not found. Cards are only rendered inside a smol machine; there is no local-browser fallback. Install: curl -sSL https://smolmachines.com/install.sh | bash" 127
SMOLVM_VERSION="$("$SMOLVM" --version | awk '{print $NF}')"

case "$WORK_ROOT" in /mnt/*) die "GENOMECARE_WORK must be on the Linux disk, not a Windows mount ($WORK_ROOT)" 78;; esac
T_START=$(now)
mkdir -p "$WORK_ROOT" "$OUT"
WORK="$(mktemp -d "$WORK_ROOT/render.XXXXXXXX")"
mkdir -p "$WORK/in/cards" "$WORK/out"
LOG="$WORK/smolvm.log"
SMOL_PID=""

cleanup() {
  local rc=$?
  trap - EXIT INT TERM
  if [ -n "$SMOL_PID" ] && kill -0 "$SMOL_PID" 2>/dev/null; then kill "$SMOL_PID" 2>/dev/null || true; wait "$SMOL_PID" 2>/dev/null || true; fi
  # Ephemeral machines are discarded by smolvm; remove ours if one is somehow still listed.
  local names=() n
  [ -f "$LOG" ] && while read -r n; do names+=("$n"); done < <(grep -oE 'ephemeral machine \([^)]+\)' "$LOG" | sed -E 's/.*\(([^)]+)\)/\1/' | sort -u)
  if [ ${#names[@]} -gt 0 ]; then
    local listed; listed="$("$SMOLVM" machine ls -q 2>/dev/null || true)"
    for n in "${names[@]}"; do
      if grep -qxF -- "$n" <<<"$listed"; then
        echo "render.sh: removing leftover machine $n" >&2
        "$SMOLVM" machine stop --name "$n" >/dev/null 2>&1 || true
        "$SMOLVM" machine delete --name "$n" --force >/dev/null 2>&1 || true
      fi
    done
  fi
  rm -rf "$WORK"
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Inputs: only <id>.html (ids are [a-z0-9-]) and the manifest go into the VM.
N=0
for f in "$CARDS"/*.html; do
  [ -f "$f" ] || continue
  b="$(basename "$f" .html)"
  case "$b" in *[!a-z0-9-]*|"") die "card file name may only contain a-z, 0-9 and dash: $b.html" 65;; esac
  cp -- "$f" "$WORK/in/cards/$b.html"; N=$((N+1))
done
[ "$N" -gt 0 ] || die "no .html cards in $CARDS" 66
cp -- "$CARDS/manifest.json" "$WORK/in/manifest.json"
cp -- "$HERE/render-guest.mjs" "$WORK/in/render-guest.mjs"

# playwright-core must sit on the Linux disk to be mounted. Copy it once per version, reuse afterwards.
PW_VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$PW_SRC/package.json" | head -n1)"
case "$PW_VERSION" in ""|*[!A-Za-z0-9._-]*) die "cannot read the playwright-core version from $PW_SRC/package.json" 65;; esac
PW_CACHE="$WORK_ROOT/cache/playwright-core-$PW_VERSION"
if [ ! -f "$PW_CACHE/playwright-core/.complete" ]; then
  echo "render.sh: copying playwright-core $PW_VERSION to $PW_CACHE (once per version)"
  rm -rf "$PW_CACHE"; mkdir -p "$WORK_ROOT/cache"
  TMP_PW="$(mktemp -d "$WORK_ROOT/cache/pw.XXXXXXXX")"
  mkdir "$TMP_PW/playwright-core"
  cp -r -- "$PW_SRC/." "$TMP_PW/playwright-core/"
  touch "$TMP_PW/playwright-core/.complete"
  mv "$TMP_PW" "$PW_CACHE" 2>/dev/null || rm -rf "$TMP_PW"   # another run won the race: use its copy
fi
T_PREPARED=$(now)

cmd=("$SMOLVM" machine run --image "$IMAGE" --seed-digest-ttl "$DIGEST_TTL" --cpus "$CPUS" --mem "$MEM_MB" --timeout "$TIMEOUT"
     -v "$WORK/in:/in:ro" -v "$PW_CACHE:/pw:ro" -v "$WORK/out:/out" -- node /in/render-guest.mjs)

STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "render.sh: smolvm $SMOLVM_VERSION · image $IMAGE · cpus $CPUS · mem ${MEM_MB}MiB · network: $NETWORK_POLICY"
echo "render.sh: $N card(s) · playwright-core $PW_VERSION"
echo "+ smolvm machine run --image $IMAGE --cpus $CPUS --mem $MEM_MB --timeout $TIMEOUT -v <work>/in:/in:ro -v <cache>/playwright-core-$PW_VERSION:/pw:ro -v <work>/out:/out -- node /in/render-guest.mjs"

set +e
"${cmd[@]}" </dev/null > >(tee "$LOG") 2>&1 &
SMOL_PID=$!
wait "$SMOL_PID"; RC=$?
set -e
sleep 0.1  # let tee flush
T_VM_DONE=$(now)
ENDED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
MACHINE="$(grep -oE 'ephemeral machine \([^)]+\)' "$LOG" | sed -E 's/.*\(([^)]+)\)/\1/' | head -n1 || true)"

if [ "$RC" -eq 0 ] && [ ! -f "$WORK/out/result.json" ]; then echo "render.sh: the guest exited 0 but wrote no result.json" >&2; RC=92; fi
find "$OUT" -maxdepth 1 -type f \( -name '*.png' -o -name 'result.json' -o -name 'run.json' \) -delete
find "$WORK/out" -maxdepth 1 -type f \( -name '*.png' -o -name 'result.json' \) -exec cp -- {} "$OUT/" \;
GUEST_FACTS="$(cat "$WORK/out/guest.json" 2>/dev/null || echo null)"
T_END=$(now)

cat > "$OUT/run.json" <<JSON
{
  "image": "$IMAGE",
  "smolvmVersion": "$SMOLVM_VERSION",
  "machine": "$MACHINE",
  "playwrightCore": "$PW_VERSION",
  "cards": $N,
  "startedAt": "$STARTED_AT",
  "endedAt": "$ENDED_AT",
  "seconds": $(secs "$T_START" "$T_END"),
  "prepareSeconds": $(secs "$T_START" "$T_PREPARED"),
  "vmSeconds": $(secs "$T_PREPARED" "$T_VM_DONE"),
  "copyBackSeconds": $(secs "$T_VM_DONE" "$T_END"),
  "guest": $GUEST_FACTS,
  "cpus": $CPUS,
  "memMiB": $MEM_MB,
  "networkPolicy": "$NETWORK_POLICY",
  "mounts": ["in:/in:ro", "playwright-core:/pw:ro", "out:/out"],
  "exitCode": $RC
}
JSON

echo "render.sh: exit $RC after $(secs "$T_START" "$T_END")s (prepare $(secs "$T_START" "$T_PREPARED")s · microVM $(secs "$T_PREPARED" "$T_VM_DONE")s · copy back $(secs "$T_VM_DONE" "$T_END")s) · machine ${MACHINE:-unknown} -> $OUT"
exit "$RC"
