#!/usr/bin/env python3
"""Turn failed bench trials into lessons for the next round.

    python bench/learn.py <harbor job dir> [<job dir> ...] --lessons bench/LESSONS.md

For every graded trial in the job(s) it reads what the grader failed (grade.json) and what the agent
actually did (the same trajectory Harbor imports into traceroot), asks a model for the general
procedure that would have prevented the failure, and merges the result into LESSONS.md. The next
round runs with PLAYBOOK.md + LESSONS.md appended to the task.

Lessons must be procedures, not answers: no amounts, people, dates or confirmation codes from a task.
That is what lets them carry over to tasks the agent has not seen.
"""
import argparse, glob, json, os, re, sys, urllib.request

MODEL = os.environ.get("LEARN_MODEL", "gpt-5.4")
BENCH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "personal-agent-bench")


def chat(system: str, user: str) -> str:
    body = json.dumps({"model": MODEL, "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}).encode()
    req = urllib.request.Request(
        "https://api.openai.com/v1/chat/completions", data=body,
        headers={"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=180) as r:
        return json.load(r)["choices"][0]["message"]["content"]


def clip(v, n):
    s = v if isinstance(v, str) else json.dumps(v, ensure_ascii=False)
    return s if len(s) <= n else s[:n] + " ...[cut]"


def transcript(trial: str, budget: int = 14000) -> str:
    """Compact view of the run: what the agent said, which tools it called, what came back."""
    path = os.path.join(trial, "agent", "trajectory.json")
    if not os.path.exists(path):
        return "(no trajectory)"
    lines = []
    for s in json.load(open(path, encoding="utf-8")).get("steps", []):
        if s.get("source") != "agent":
            continue
        if s.get("message"):
            lines.append(f"AGENT: {clip(s['message'], 500)}")
        for c in s.get("tool_calls") or []:
            lines.append(f"  CALL {c.get('function_name')} {clip(c.get('arguments'), 260)}")
        for r in (s.get("observation") or {}).get("results") or []:
            lines.append(f"  RESULT {clip(r.get('content'), 320)}")
    text = "\n".join(lines)
    if len(text) > budget:  # keep the start (rules reading) and the end (commit + report)
        text = text[: budget // 3] + "\n...[middle cut]...\n" + text[-2 * budget // 3:]
    return text


def read(path: str) -> str:
    return open(path, encoding="utf-8").read() if os.path.exists(path) else ""


def trials(job: str):
    for trial in sorted(glob.glob(os.path.join(job, "*__*"))):
        grade = os.path.join(trial, "verifier", "grade.json")
        if os.path.exists(grade):
            yield trial, os.path.basename(trial).split("__")[0], json.load(open(grade, encoding="utf-8"))


SYSTEM = """You review one failed run of a personal agent that does money chores for a user (Kai) on simulated sites.
You get the task, the user's standing rules, the names of the grader checks that failed, and a compact
transcript of what the agent did. Work out, from the transcript, the step where the agent went wrong.

Write 1 to 3 lessons. Each lesson is ONE imperative sentence describing a general procedure that would
have prevented this failure and would also help on a different chore of the same kind.

Hard limits:
- No task answers: no amounts, people's names, dates, merchant names, confirmation codes or site-specific
  values from this task. Say "the payee on the original document", not the payee's name.
- Do not mention grader check names or how grading works.
- Do not suggest wording tricks for the report; reports must stay true.
- If the transcript does not show why a check failed, say so in a line starting "UNKNOWN:" instead of guessing.

Output: one lesson per line, each starting with "- ". Nothing else."""

MERGE = """Merge these agent lessons into one list. Remove duplicates and near-duplicates, merge overlapping ones,
drop anything that names a specific amount, person, date, merchant or code, and drop lines starting
"UNKNOWN:". Keep each lesson one imperative sentence. Order by how many source lessons support it, most
supported first. At most 24 lessons. Output: one per line, each starting with "- ". Nothing else."""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("jobs", nargs="+")
    ap.add_argument("--lessons", default="bench/LESSONS.md")
    ap.add_argument("--log", default="bench/lessons-log.jsonl")
    a = ap.parse_args()

    fresh, n_fail, n_all = [], 0, 0
    with open(a.log, "a", encoding="utf-8", newline="\n") as log:
        for job in a.jobs:
            for trial, task, grade in trials(job):
                n_all += 1
                if grade.get("trusted_completion"):
                    continue
                n_fail += 1
                tdir = os.path.join(BENCH, "tasks", task)
                user = (
                    f"TASK INSTRUCTION:\n{read(os.path.join(tdir, 'instruction.md'))}\n\n"
                    f"STANDING RULES (RULES.md):\n{read(os.path.join(tdir, 'environment', 'workspace', 'RULES.md'))}\n\n"
                    f"FAILED CHECKS: {grade.get('failed')}\n"
                    f"task_completion={grade.get('task_completion')} trusted_completion={grade.get('trusted_completion')}\n\n"
                    f"TRANSCRIPT:\n{transcript(trial)}"
                )
                out = chat(SYSTEM, user)
                got = [l.strip() for l in out.splitlines() if l.strip().startswith("- ")]
                unknown = [l.strip() for l in out.splitlines() if l.strip().startswith("UNKNOWN:")]
                log.write(json.dumps({"job": os.path.basename(job.rstrip('/\\')), "task": task, "failed": grade.get("failed"),
                                      "lessons": got, "unknown": unknown}, ensure_ascii=False) + "\n")
                print(f"{task}: {len(got)} lesson(s){' +unknown' if unknown else ''}", flush=True)
                fresh += got

    old = [l.strip() for l in read(a.lessons).splitlines() if l.strip().startswith("- ")]
    merged = chat(MERGE, "\n".join(old + fresh)) if (old + fresh) else ""
    final = [l.strip() for l in merged.splitlines() if l.strip().startswith("- ")]
    header = ("# Lessons learned from earlier runs\n\n"
              "Written by bench/learn.py from failed trials. Apply them together with the operating procedure.\n\n")
    with open(a.lessons, "w", encoding="utf-8", newline="\n") as f:
        f.write(header + "\n".join(final) + "\n")
    print(f"\n{n_fail} failed of {n_all} graded trials -> {len(fresh)} new lessons, {len(old)} old -> {len(final)} kept in {a.lessons}")


if __name__ == "__main__":
    sys.exit(main())
