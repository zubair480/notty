#!/usr/bin/env bash
# Mirror the Windows repo to a working copy on the WSL ext4 disk (run inside WSL2).
#   ./smol/sync-wsl.sh
#   first time:  bash "/mnt/c/Users/zubai/Personal Agent hackathon/smol/sync-wsl.sh"
#
# Why: smolvm only runs in WSL2 here, and directories mounted into a microVM must live on the
# WSL disk (a db file was corrupted on a /mnt/c mount). The working copy is what smol/bench.sh
# mounts read-only into the VM, so it must never contain:
#   - gold answers or the scorer   (bench/agx/data, bench/agx/vendor, bench/agx/score.py, *.scored.json)
#   - secrets                      (.env*, .claude, .data)
# The .env is copied NEXT TO the working copy (default ~/genomecare.env, mode 600), not into it:
# the whole working copy is mounted at /src in the VM, so a .env inside it would be readable by
# the guest. smolvm reads the keys on the host side for --credential.
#
# Env overrides: GC_WIN_REPO, GC_WSL_REPO, GC_ENV_FILE.
set -euo pipefail

SRC="${GC_WIN_REPO:-/mnt/c/Users/zubai/Personal Agent hackathon}"
DST="${GC_WSL_REPO:-$HOME/genomecare}"
ENV_DST="${GC_ENV_FILE:-$DST.env}"

command -v rsync >/dev/null || { echo "sync-wsl: rsync is not installed (sudo apt install rsync)" >&2; exit 1; }
[ -f "$SRC/package.json" ] || { echo "sync-wsl: Windows repo not found at $SRC" >&2; exit 1; }
case "$DST" in /mnt/*) echo "sync-wsl: destination $DST is on a Windows drive; use the WSL disk" >&2; exit 1 ;; esac

t0=$(date +%s)
mkdir -p "$DST"
# -rlt: recurse, links, mtimes (size+mtime quick check makes re-runs fast). No owners/groups from drvfs.
# --delete-excluded: anything excluded below is also removed from an existing copy.
rsync -rlt --delete --delete-excluded \
  --exclude='/node_modules/' --exclude='/.next/' --exclude='/.git/' --exclude='/.data/' \
  --exclude='/personal-agent-bench/' --exclude='/traceroot-harbor/' --exclude='/smolvm/' \
  --exclude='/bench/agx/data/' --exclude='/bench/agx/vendor/' --exclude='/bench/agx/score.py' \
  --exclude='*.scored.json' \
  --exclude='/.env*' --exclude='/.claude/' --exclude='*.tsbuildinfo' \
  "$SRC/" "$DST/"
chmod +x "$DST"/smol/*.sh 2>/dev/null || true

# Belt and braces: the copy that gets mounted must not hold gold data, the scorer or secrets.
for p in bench/agx/data bench/agx/vendor bench/agx/score.py .env .data; do
  [ -e "$DST/$p" ] && { echo "sync-wsl: FATAL $DST/$p exists after sync" >&2; exit 1; }
done

# Secrets: next to the working copy, owner-only, CRLF stripped. Values are never printed.
if [ -f "$SRC/.env" ]; then
  ( umask 077; tr -d '\r' < "$SRC/.env" > "$ENV_DST.tmp" )
  mv -f "$ENV_DST.tmp" "$ENV_DST"; chmod 600 "$ENV_DST"
  env_note="$ENV_DST (mode $(stat -c %a "$ENV_DST"), $(grep -cE '^[A-Za-z_][A-Za-z0-9_]*=' "$ENV_DST") keys)"
else
  env_note="none (no .env in $SRC)"
fi

echo "sync-wsl: $SRC -> $DST in $(( $(date +%s) - t0 ))s, $(find "$DST" -type f | wc -l) files"
echo "sync-wsl: env file: $env_note"
