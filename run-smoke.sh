#!/usr/bin/env bash
# Run from WSL: bash run-smoke.sh   (reads keys from .env)
# Local smol fails in WSL2 (VM fork/snapshot), so this uses Smol Cloud when SMOL_CLOUD_TOKEN is set.
set -euo pipefail
cd "$(dirname "$0")"
set -a; source <(tr -d '\r' < .env); set +a
export PATH="$HOME/.local/bin:$PATH"
cd traceroot-harbor
if [ -n "${ANTHROPIC_API_KEY:-}${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then A="-a claude-code -m anthropic/claude-sonnet-5-5"; else A="-a codex -m openai/gpt-5.4-mini"; fi
T=""; [ -n "${SMOL_CLOUD_TOKEN:-}" ] && T="--ek target=cloud"
exec sg kvm -c "harbor run -p ./examples/smol-notte-smoke-test -e smol $T $A --plugin traceroot -y"
