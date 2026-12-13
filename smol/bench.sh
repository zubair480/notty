#!/usr/bin/env bash
# Run the GenomeCare benchmark runner (scripts/gc-bench.ts) inside ONE smol machines microVM.
#   ./smol/bench.sh --version v1 --split dev --limit 5 --run-id p2-v1-smol --out evals/genomecare/agx/p2-v1-smol.jsonl
# All flags are passed to the runner unchanged, except --out, which is rewritten to a read-write
# results mount inside the VM. Run it inside WSL2 from the working copy made by smol/sync-wsl.sh.
#
# - No fallback: if smolvm is missing or the VM cannot start, this exits non-zero. It never runs
#   the benchmark in Docker or as a local process.
# - Gold answers and the scorer are never mounted: the script refuses to start if they are in the tree.
# - API keys never enter the VM (--credential): the guest holds a placeholder that the host swaps
#   in only on HTTPS requests to the matching host. Egress is allow-listed (--allow-host).
# - The machine is named gcbench-<run-id>, and is stopped and deleted when the run ends.
#
# Env overrides: SMOLVM, GC_ENV_FILE (default <working copy>.env), GC_RESULTS_DIR, GC_NPM_CACHE,
#   GC_WIN_REPO, GC_CPUS (2), GC_MEM_MB (2048), GC_TIMEOUT (2h), GC_MAX_VMS (2),
#   GC_GUEST_CMD (wrapper self-test only: a shell command run in the VM instead of the runner;
#   it receives the rewritten runner flags as "$@" and the output path as $GC_OUT).
set -euo pipefail
cd "$(dirname "$0")/.."
TREE="$PWD"
IMAGE="node:24-alpine"
CPUS="${GC_CPUS:-2}"
MEM_MB="${GC_MEM_MB:-2048}"
TIMEOUT="${GC_TIMEOUT:-2h}"
MAX_VMS="${GC_MAX_VMS:-2}"
ENV_FILE="${GC_ENV_FILE:-$TREE.env}"
RESULTS="${GC_RESULTS_DIR:-$HOME/genomecare-results/agx}"
NPM_CACHE="${GC_NPM_CACHE:-$HOME/.cache/gcbench-npm}"
WIN_REPO="${GC_WIN_REPO:-/mnt/c/Users/zubai/Personal Agent hackathon}"

die() { echo "bench.sh: $*" >&2; exit "${RC:-2}"; }
now() { date +%s.%N; }
since() { awk -v a="$1" -v b="$(now)" 'BEGIN{printf "%.1f", b-a}'; }
iso() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# ---- 1. smolvm or nothing ---------------------------------------------------------------------
SMOLVM="${SMOLVM:-$(command -v smolvm || echo "$HOME/.local/bin/smolvm")}"
[ -x "$SMOLVM" ] || RC=127 die "smolvm not found (looked in PATH and ~/.local/bin). Refusing to run the benchmark outside a microVM."
SMOLVM_VERSION="$("$SMOLVM" --version 2>/dev/null | awk '{print $NF}')"
[ -n "$SMOLVM_VERSION" ] || RC=127 die "smolvm --version failed. Refusing to run the benchmark outside a microVM."

# ---- 2. flags: find --run-id, rewrite --out ---------------------------------------------------
RUN_ID=""; OUT=""; args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --run-id)   RUN_ID="${2:-}"; args+=("$1" "${2:-}"); shift 2 || die "--run-id needs a value" ;;
    --run-id=*) RUN_ID="${1#*=}"; args+=("$1"); shift ;;
    --out)      OUT="${2:-}"; shift 2 || die "--out needs a value" ;;
    --out=*)    OUT="${1#*=}"; shift ;;
    *)          args+=("$1"); shift ;;
  esac
done
[ -n "$RUN_ID" ] || die "--run-id is required"
case "$RUN_ID" in *[!A-Za-z0-9._-]*) die "--run-id may only contain letters, digits, dot, underscore and dash" ;; esac
OUT_BASE="$(basename "${OUT:-$RUN_ID.jsonl}")"
GUEST_OUT="/results/$OUT_BASE"
args+=(--out "$GUEST_OUT")
MACHINE="gcbench-$RUN_ID"

# ---- 3. the mounted tree must be clean and on the WSL disk ------------------------------------
case "$TREE" in /mnt/*) die "working copy $TREE is on a Windows drive. Run smol/sync-wsl.sh and use the WSL copy." ;; esac
case "$RESULTS" in /mnt/*) die "results dir $RESULTS is on a Windows drive; keep mounted data on the WSL disk." ;; esac
for p in bench/agx/data bench/agx/vendor bench/agx/score.py .env .data; do
  [ -e "$TREE/$p" ] && die "refusing to mount: $TREE/$p exists (gold answers, scorer and secrets must not enter the VM). Run smol/sync-wsl.sh."
done
leak="$(find "$TREE" -path "$TREE/node_modules" -prune -o \( -name '*.scored.json' -o -name '.env' -o -name '.env.*' \) -print -quit)"
[ -z "$leak" ] || die "refusing to mount: $leak is in the tree (gold-derived or secret file)."
[ -f "$TREE/package-lock.json" ] || die "no package-lock.json in $TREE"

# ---- 4. host-side secrets and the allow-list --------------------------------------------------
[ -f "$ENV_FILE" ] && { set -a; . "$ENV_FILE"; set +a; }
host_of() { echo "$1" | sed -E 's#^[a-z]+://([^/:]+).*#\1#'; }
[ -n "${OPENAI_API_KEY:-}" ] || die "OPENAI_API_KEY is not set on the host (expected in $ENV_FILE)"
TR_HOST="$(host_of "${TRACEROOT_HOST_URL:-https://app.traceroot.ai}")"
hosts=(registry.npmjs.org api.openai.com "$TR_HOST")
creds=(--credential "OPENAI=OPENAI_API_KEY@api.openai.com")
[ -n "${TRACEROOT_API_KEY:-}" ] && creds+=(--credential "TRACEROOT=TRACEROOT_API_KEY@$TR_HOST")
allow=(); for h in "${hosts[@]}"; do allow+=(--allow-host "$h"); done
envs=(-e "GC_ENVIRONMENT=smol-microvm" -e "GC_MACHINE=$MACHINE" -e "GC_IMAGE=$IMAGE" -e "GC_SMOLVM_VERSION=$SMOLVM_VERSION"
      -e "GC_OUT=$GUEST_OUT" -e "npm_config_update_notifier=false")
for v in LLM_PROVIDER LLM_MODEL TRACEROOT_HOST_URL; do
  [ -n "${!v:-}" ] && envs+=(-e "$v=${!v}")
done

mkdir -p "$RESULTS" "$NPM_CACHE"
LOG="$RESULTS/$RUN_ID.log"
exec > >(tee "$LOG") 2>&1

# ---- 5. host limit, leftovers -----------------------------------------------------------------
machines() { "$SMOLVM" machine ls 2>/dev/null | awk 'NR>2 && $1 ~ /^gcbench-/ {print $1, $2}'; }
list="$(machines)"
if grep -q "^$MACHINE running$" <<<"$list"; then die "machine $MACHINE is already running (same --run-id in progress?)"; fi
running="$(grep -c ' running$' <<<"$list" || true)"
[ "$running" -lt "$MAX_VMS" ] || die "$running bench microVMs already running (limit $MAX_VMS). Try again when one finishes."
sweep() {
  "$SMOLVM" machine stop --name "$MACHINE" >/dev/null 2>&1 || true
  "$SMOLVM" machine delete --name "$MACHINE" -f >/dev/null 2>&1 || true
}
sweep                      # a stopped leftover with this name from an earlier crashed run
trap sweep EXIT
rm -f "$RESULTS/$OUT_BASE" "$RESULTS/$OUT_BASE.meta.json"   # never report a stale result as this run's

# ---- 6. boot the microVM ----------------------------------------------------------------------
echo "== gcbench: run $RUN_ID in microVM $MACHINE ($IMAGE, $CPUS vCPU, $MEM_MB MiB, smolvm $SMOLVM_VERSION)"
echo "== egress allow-list: ${hosts[*]}"
echo "== mounts: $TREE -> /src (ro), $RESULTS -> /results (rw), $NPM_CACHE -> /root/.npm (rw)"
STARTED_AT="$(iso)"; T0="$(now)"
"$SMOLVM" machine run -d --name "$MACHINE" --image "$IMAGE" --cpus "$CPUS" --mem "$MEM_MB" \
  "${allow[@]}" "${creds[@]}" "${envs[@]}" \
  -v "$TREE:/src:ro" -v "$RESULTS:/results" -v "$NPM_CACHE:/root/.npm" \
  -- sleep 86400 \
  || RC=125 die "smolvm could not start the microVM. Not falling back to any other runtime."
BOOT_S="$(since "$T0")"
echo "== VM up in ${BOOT_S}s"
vm() { "$SMOLVM" machine exec --name "$MACHINE" --stream --timeout "$TIMEOUT" "${envs[@]}" -- "$@"; }

# ---- 7. inside the VM: copy, install, run -----------------------------------------------------
T1="$(now)"; RC=0
vm sh -c 'set -e
  case "$OPENAI_API_KEY" in sk-*) echo "real key inside the VM, aborting" >&2; exit 90;; esac
  for p in /src/bench/agx/data /src/bench/agx/vendor /src/.env; do [ ! -e "$p" ] || { echo "$p is visible in the VM, aborting" >&2; exit 91; }; done
  mkdir -p /app && cp -a /src/. /app/ && cd /app
  npm ci --prefer-offline --no-audit --no-fund --loglevel=error' || RC=$?
NPM_S="$(since "$T1")"
echo "== copy + npm ci: ${NPM_S}s (exit $RC)"

RUN_S="0.0"
if [ "$RC" -eq 0 ]; then
  T2="$(now)"
  if [ -n "${GC_GUEST_CMD:-}" ]; then
    echo "== SELF-TEST: running GC_GUEST_CMD instead of scripts/gc-bench.ts"
    vm sh -c "cd /app && $GC_GUEST_CMD" sh "${args[@]}" || RC=$?
  else
    echo "== npx tsx scripts/gc-bench.ts ${args[*]}"
    vm sh -c 'cd /app && exec npx tsx scripts/gc-bench.ts "$@"' sh "${args[@]}" || RC=$?
  fi
  RUN_S="$(since "$T2")"
  echo "== runner: ${RUN_S}s (exit $RC)"
fi

# ---- 8. tear down, prove the machine is gone --------------------------------------------------
sweep; trap - EXIT
ENDED_AT="$(iso)"; TOTAL_S="$(since "$T0")"
list="$(machines)"
if grep -q "^$MACHINE " <<<"$list"; then GONE=false; echo "== WARNING: $MACHINE is still listed by smolvm machine ls" >&2
else GONE=true; echo "== machine $MACHINE stopped and deleted (not in smolvm machine ls)"; fi

# ---- 9. copy results back ---------------------------------------------------------------------
dests=("$TREE/evals/genomecare/agx")
[ -d "$WIN_REPO" ] && dests+=("$WIN_REPO/evals/genomecare/agx")
hosts_json="$(printf '"%s",' "${hosts[@]}")"; hosts_json="[${hosts_json%,}]"
have_out=false; [ -s "$RESULTS/$OUT_BASE" ] && have_out=true
cat > "$RESULTS/$RUN_ID.env.json" <<EOF
{
  "runId": "$RUN_ID",
  "kind": "smol-microvm",
  "machine": "$MACHINE",
  "image": "$IMAGE",
  "smolvmVersion": "$SMOLVM_VERSION",
  "cpus": $CPUS,
  "memMb": $MEM_MB,
  "allowHosts": $hosts_json,
  "credentialsInVm": "placeholders only",
  "startedAt": "$STARTED_AT",
  "endedAt": "$ENDED_AT",
  "exitCode": $RC,
  "seconds": $TOTAL_S,
  "bootSeconds": $BOOT_S,
  "installSeconds": $NPM_S,
  "runSeconds": $RUN_S,
  "machineDeleted": $GONE,
  "selfTest": $([ -n "${GC_GUEST_CMD:-}" ] && echo true || echo false)
}
EOF
echo "== wall clock: ${TOTAL_S}s  (boot ${BOOT_S}s, copy+npm ci ${NPM_S}s, runner ${RUN_S}s)"
for d in "${dests[@]}"; do
  mkdir -p "$d"
  cp -f "$RESULTS/$RUN_ID.env.json" "$d/"
  if $have_out; then
    cp -f "$RESULTS/$OUT_BASE" "$d/"
    [ -f "$RESULTS/$OUT_BASE.meta.json" ] && cp -f "$RESULTS/$OUT_BASE.meta.json" "$d/"
  fi
  echo "== wrote $d/$RUN_ID.env.json"
  if $have_out; then
    echo "== wrote $d/$OUT_BASE ($(wc -l < "$RESULTS/$OUT_BASE") lines)"
    if [ -f "$RESULTS/$OUT_BASE.meta.json" ]; then echo "== wrote $d/$OUT_BASE.meta.json"; else echo "== note: the runner wrote no $OUT_BASE.meta.json"; fi
  fi
done
echo "== log: $LOG"
if ! $have_out; then echo "== ERROR: no output at $RESULTS/$OUT_BASE" >&2; [ "$RC" -ne 0 ] || RC=3; fi
$GONE || [ "$RC" -ne 0 ] || RC=4
exit "$RC"
