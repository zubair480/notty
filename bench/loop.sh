#!/usr/bin/env bash
# Self-improvement loop on personal-agent-bench:
#   run all tasks -> read failures from the graded trials -> write lessons -> run again with the lessons.
# Usage: bash bench/loop.sh <first finished-or-running job name> <rounds> [model]
set -uo pipefail
cd "$(dirname "$0")/.."
set -a; source <(tr -d '\r' < .env); set +a
export PATH="$HOME/.local/bin:$PATH" PYTHONIOENCODING=utf-8 PYTHONUTF8=1
PREV="$1"; ROUNDS="${2:-2}"; MODEL="${3:-openai/gpt-6.2-astra}"
JOBS=personal-agent-bench/jobs
done_job() { python -c "import json,sys; sys.exit(0 if json.load(open('$JOBS/$1/result.json'))['finished_at'] else 1)" 2>/dev/null; }
score() { python - "$JOBS/$1" <<'PY'
import json,glob,os,sys
g=[json.load(open(f,encoding='utf-8')) for f in glob.glob(os.path.join(sys.argv[1],'*','verifier','grade.json'))]
print(f"{os.path.basename(sys.argv[1])}: trusted {sum(x.get('trusted_completion') or 0 for x in g)}/{len(g)}, done {sum(x.get('task_completion') or 0 for x in g)}/{len(g)}")
PY
}
until done_job "$PREV"; do sleep 20; done
score "$PREV" | tee -a bench/loop-scores.txt
for r in $(seq 2 $((ROUNDS+1))); do
  python bench/learn.py "$JOBS/$PREV" --lessons bench/LESSONS.md | tail -1
  cp bench/LESSONS.md "bench/LESSONS.round$r.md"; cp bench/LESSONS.md personal-agent-bench/agent/LESSONS.md
  NAME="loop-r$r"
  ( cd personal-agent-bench && harbor run -p tasks -a codex -m "$MODEL" --effort high --ak web_search=disabled \
      --extra-instruction-path agent/PLAYBOOK.md --extra-instruction-path agent/LESSONS.md \
      --agent-setup-timeout-multiplier 5 -k 1 -n 4 --plugin traceroot -y -o jobs --job-name "$NAME" >/dev/null 2>&1 )
  score "$NAME" | tee -a bench/loop-scores.txt
  PREV="$NAME"
done
