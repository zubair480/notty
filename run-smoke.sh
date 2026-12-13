#!/usr/bin/env bash
# Run from WSL: bash run-smoke.sh   (reads keys from .env)
set -euo pipefail
cd "$(dirname "$0")"
set -a; source <(tr -d '\r' < .env); set +a
export PATH="$HOME/.local/bin:$PATH"
cd traceroot-harbor
if [ -n "${ANTHROPIC_API_KEY:-}" ]; then A=(-a claude-code -m anthropic/claude-sonnet-5-5); else A=(-a codex -m openai/gpt-5-mini); fi
exec sg kvm -c "harbor run -p ./examples/smol-notte-smoke-test -e smol ${A[*]} --plugin traceroot -y"
