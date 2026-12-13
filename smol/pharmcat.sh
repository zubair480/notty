#!/usr/bin/env bash
# Run PharmCAT on one VCF inside an ephemeral smol machine (microVM). Run this inside WSL/Linux/macOS.
#   ./smol/pharmcat.sh <input.vcf> <output-dir>
#
# - The VCF is copied to a fresh temp dir on the local Linux disk (never /mnt/c) and mounted READ-ONLY.
# - The guest gets NO network: no --net, no --allow-host. Only smolvm's own image pull touches the
#   registry (host side), and the guest proves it at the end by failing to reach the internet.
# - The report JSON plus run.json (real timings, exit code, policy) land in <output-dir>.
# - The temp dir and any leftover machine are deleted on exit, also on failure or Ctrl-C.
# - There is no fallback: if smolvm is missing this exits non-zero. It never uses Docker or a local JVM.
set -euo pipefail

IMAGE="${PHARMCAT_IMAGE:-pgkb/pharmcat:3.3.0}"
WORK_ROOT="${GENOMECARE_WORK:-$HOME/genomecare-work}"
CPUS="${PHARMCAT_CPUS:-2}"
MEM_MB="${PHARMCAT_MEM_MB:-4096}"
TIMEOUT="${PHARMCAT_TIMEOUT:-20m}"
NETWORK_POLICY="none (no --net, no --allow-host; guest egress disabled, image pulled by smolvm before the workload)"

die() { echo "pharmcat.sh: $1" >&2; exit "${2:-1}"; }

[ $# -eq 2 ] || die "usage: $0 <input.vcf> <output-dir>" 64
VCF="$1"; OUT="$2"
[ -f "$VCF" ] || die "VCF not found: $VCF" 66

SMOLVM="${SMOLVM:-$(command -v smolvm || true)}"
[ -n "$SMOLVM" ] || { [ -x "$HOME/.local/bin/smolvm" ] && SMOLVM="$HOME/.local/bin/smolvm"; }
[ -n "$SMOLVM" ] && [ -x "$SMOLVM" ] || die "smolvm not found. PharmCAT only runs inside a smol machine here; there is no Docker or local fallback. Install: curl -sSL https://smolmachines.com/install.sh | bash" 127
SMOLVM_VERSION="$("$SMOLVM" --version | awk '{print $NF}')"

case "$WORK_ROOT" in /mnt/*) die "GENOMECARE_WORK must be on the Linux disk, not a Windows mount ($WORK_ROOT)" 78;; esac
mkdir -p "$WORK_ROOT" "$OUT"
WORK="$(mktemp -d "$WORK_ROOT/run.XXXXXXXX")"
mkdir "$WORK/in" "$WORK/out"
LOG="$WORK/smolvm.log"
SMOL_PID=""

cleanup() {
  local rc=$?
  trap - EXIT INT TERM
  if [ -n "$SMOL_PID" ] && kill -0 "$SMOL_PID" 2>/dev/null; then kill "$SMOL_PID" 2>/dev/null || true; wait "$SMOL_PID" 2>/dev/null || true; fi
  # Ephemeral machines are discarded by smolvm; remove ours if one is somehow still listed.
  local names=() n
  [ -f "$LOG" ] && while read -r n; do names+=("$n"); done < <(grep -oE 'ephemeral machine \([^)]+\)' "$LOG" | sed -E 's/.*\(([^)]+)\)/\1/' | sort -u)
  if [ -n "$SMOL_PID" ]; then
    while read -r n; do names+=("$n"); done < <("$SMOLVM" machine ls -q 2>/dev/null | grep -E -- "^image-seed-.*-$SMOL_PID\$" || true)
  fi
  for n in "${names[@]}"; do
    if "$SMOLVM" machine ls -q 2>/dev/null | grep -qxF -- "$n"; then
      echo "pharmcat.sh: removing leftover machine $n" >&2
      "$SMOLVM" machine stop --name "$n" >/dev/null 2>&1 || true
      "$SMOLVM" machine delete --name "$n" --force >/dev/null 2>&1 || true
    fi
  done
  rm -rf "$WORK"
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

BASE="$(basename "$VCF")"
case "$BASE" in *[!A-Za-z0-9._-]*) die "VCF file name may only contain letters, digits, dot, dash, underscore: $BASE" 65;; esac
cp -- "$VCF" "$WORK/in/$BASE"
VCF_SHA256="$(sha256sum "$WORK/in/$BASE" | awk '{print $1}')"

# Inside the guest: copy the read-only input to guest-local scratch (PharmCAT writes .vcf.gz next to its
# input), run the pipeline, then probe the network so the transcript shows the guest is offline.
GUEST='set -u
mkdir -p /tmp/w && cp "/in/$VCF_NAME" /tmp/w/ || exit 90
pharmcat_pipeline "/tmp/w/$VCF_NAME" -o /out -reporterJson -reporterHtml; rc=$?
if wget -q -T 5 -O /dev/null https://pharmcat.clinpgx.org/ 2>/dev/null || curl -sS -m 5 -o /dev/null https://pharmcat.clinpgx.org/ 2>/dev/null; then
  echo "guest network probe: OPEN (unexpected)"; [ $rc -eq 0 ] && rc=91
else echo "guest network probe: blocked"; fi
exit $rc'

cmd=("$SMOLVM" machine run --image "$IMAGE" --cpus "$CPUS" --mem "$MEM_MB" --timeout "$TIMEOUT"
     -e "VCF_NAME=$BASE" -v "$WORK/in:/in:ro" -v "$WORK/out:/out" -- sh -c "$GUEST")

STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"; t0=$(date +%s.%N)
echo "pharmcat.sh: smolvm $SMOLVM_VERSION · image $IMAGE · cpus $CPUS · mem ${MEM_MB}MiB · network: $NETWORK_POLICY"
echo "pharmcat.sh: input $BASE sha256=$VCF_SHA256"
echo "+ smolvm machine run --image $IMAGE --cpus $CPUS --mem $MEM_MB --timeout $TIMEOUT -e VCF_NAME=$BASE -v <work>/in:/in:ro -v <work>/out:/out -- sh -c '<copy; pharmcat_pipeline /tmp/w/$BASE -o /out -reporterJson; network probe>'"

set +e
"${cmd[@]}" </dev/null > >(tee "$LOG") 2>&1 &
SMOL_PID=$!
wait "$SMOL_PID"; RC=$?
set -e
sleep 0.2  # let tee flush
ENDED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
SECONDS_TAKEN="$(awk -v a="$t0" -v b="$(date +%s.%N)" 'BEGIN{printf "%.1f", b-a}')"

REPORT_SRC="$(find "$WORK/out" -maxdepth 1 -name '*.report.json' | head -n1)"
REPORT_NAME=""
if [ "$RC" -eq 0 ] && [ -z "$REPORT_SRC" ]; then echo "pharmcat.sh: PharmCAT exited 0 but wrote no *.report.json" >&2; RC=92; fi
if [ "$RC" -eq 0 ] && grep -q 'guest network probe: OPEN' "$LOG"; then RC=91; fi
if [ -n "$REPORT_SRC" ]; then
  REPORT_NAME="$(basename "$REPORT_SRC")"
  find "$WORK/out" -maxdepth 1 -type f \( -name '*.json' -o -name '*.html' \) -exec cp -- {} "$OUT/" \;
fi

cat > "$OUT/run.json" <<EOF
{
  "vcf": "$BASE",
  "vcfSha256": "$VCF_SHA256",
  "image": "$IMAGE",
  "command": "pharmcat_pipeline /tmp/w/$BASE -o /out -reporterJson -reporterHtml",
  "startedAt": "$STARTED_AT",
  "endedAt": "$ENDED_AT",
  "seconds": $SECONDS_TAKEN,
  "smolvmVersion": "$SMOLVM_VERSION",
  "cpus": $CPUS,
  "memMiB": $MEM_MB,
  "networkPolicy": "$NETWORK_POLICY",
  "guestNetworkProbe": "$(grep -o 'guest network probe: .*' "$LOG" | sed 's/guest network probe: //' | head -n1)",
  "mounts": ["in:/in:ro", "out:/out"],
  "report": "$REPORT_NAME",
  "exitCode": $RC
}
EOF

echo "pharmcat.sh: exit $RC after ${SECONDS_TAKEN}s · report: ${REPORT_NAME:-none} -> $OUT"
exit "$RC"
