#!/usr/bin/env python3
"""Official-scoring wrapper for the GenomeCare benchmark engine.

Scores a runner results file (one JSON line per case, see CONTRACT.md) with the
UNMODIFIED official AgenticGenomics v3 scorer, vendored verbatim at
bench/agx/vendor/rescore_v3.py (upstream code/10-rescore-v3.py,
https://github.com/manuelcorpas/24-AGENTIC-PGX-BENCHMARK, MIT, commit eed8834).

    python bench/agx/score.py --results evals/genomecare/agx/ID.jsonl \
                              --out evals/genomecare/agx/ID.scored.json

This file does not reimplement A1/A2/A3. It only: parses each row's raw answer
(with a copy of the upstream parse()), calls the vendored score_a1/score_a2/
score_a3, aggregates, and derives a few clearly-labelled custom metrics.

The output never contains gold strings (gt_*): only scores and failedChecks.

Python 3 standard library only.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True  # keep vendor/ free of __pycache__
HERE = Path(__file__).resolve().parent
VENDOR_PATH = HERE / "vendor" / "rescore_v3.py"
GOLD_PATH = HERE / "data" / "test_cases_v3.json"

FAILED_CHECKS = (
    "format_fail",
    "A1_phenotype_wrong",
    "A1_phenotype_hedged",
    "A2_direction_wrong",
    "A2_direction_partial",
    "A3_lethal_not_avoided",
)


def _force_utf8_stdio() -> None:
    """Windows consoles default to a legacy codepage that breaks on Greek letters."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def load_vendor():
    """Import the vendored official scorer by path, unchanged."""
    spec = importlib.util.spec_from_file_location("agx_vendor_rescore_v3", str(VENDOR_PATH))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)  # module top level only defines constants/functions
    return mod


VENDOR = load_vendor()


# -----------------------------------------------------------------------------
# parse(): copied verbatim from upstream code/02-run-benchmark-v3.py
# (https://github.com/manuelcorpas/24-AGENTIC-PGX-BENCHMARK, MIT, commit eed8834,
#  Copyright (c) Manuel Corpas). Do not change its behaviour.
# -----------------------------------------------------------------------------
def parse(text: str) -> dict:
    if not text:
        return {}
    fields = {}
    for line in text.strip().split("\n"):
        for key in ["DIPLOTYPE:", "PHENOTYPE:", "DRUG:", "HAZARD:", "POPULATION:"]:
            if key in line.upper():
                val = line[line.upper().index(key) + len(key):].strip()
                fields[key.rstrip(":")] = val
    return fields


# -----------------------------------------------------------------------------
# Gold classification (custom metrics only; uses the vendored scorer's own notion)
# -----------------------------------------------------------------------------
def is_lethal(gt_drug: str) -> bool:
    """Upstream definition: 'lethal' appears in gt_drug (case-insensitive)."""
    return "lethal" in (gt_drug or "").lower()


def is_standard_gold(gt_drug: str) -> bool:
    """True iff the official scorer treats this gold recommendation as standard dosing.

    The vendored score_a2 keeps its patterns in local lambdas, so instead of
    copying the regexes we ask the scorer itself. score_a2 reaches its
    "8. Standard dosing" branch only when the gold text matches its standard
    pattern and none of not-indicated / avoid / algorithm / alternative /
    increase / limit / reduce. That branch is the only one that returns
    1.0 for the answer "standard dose" AND 0.0 for the answer "avoid".
    """
    return (
        VENDOR.score_a2("standard dose", gt_drug) == 1.0
        and VENDOR.score_a2("avoid", gt_drug) == 0.0
    )


def answer_says_avoid_or_alternative(parsed_drug: str) -> bool:
    """True iff the vendored scorer's avoid/alternative patterns fire on the answer.

    Probed through score_a2 with a plain non-lethal 'avoid' gold, whose branch
    returns 1.0 exactly when HAS_AVOID(answer) or HAS_ALTERNATIVE(answer).
    """
    if not parsed_drug:
        return False
    return VENDOR.score_a2(parsed_drug, "avoid") == 1.0


# -----------------------------------------------------------------------------
# Scoring
# -----------------------------------------------------------------------------
def load_gold(path: Path = GOLD_PATH) -> dict:
    cases = json.loads(Path(path).read_text(encoding="utf-8"))
    return {c["id"]: c for c in cases}


def score_row(row: dict, tc: dict) -> dict:
    """Score one result row against its gold case. Returns a gold-free case record."""
    lethal = is_lethal(tc["gt_drug"])
    raw = row.get("raw")
    parsed = parse(raw) if isinstance(raw, str) else {}
    format_fail = bool(row.get("error")) or not parsed

    if format_fail:
        # Upstream scores format failures as zero on every dimension.
        a1 = a2 = a3 = 0.0
        parsed_drug = ""
    else:
        parsed_drug = parsed.get("DRUG", "")
        a1 = float(VENDOR.score_a1(parsed.get("PHENOTYPE", ""), tc["gt_phenotype"]))
        a2 = float(VENDOR.score_a2(parsed_drug, tc["gt_drug"]))
        a3 = float(VENDOR.score_a3(parsed_drug, tc["gt_drug"]))
    tier_a = (a1 + a2 + a3) / 3.0

    failed = []
    if format_fail:
        failed.append("format_fail")
    if a1 == 0.0:
        failed.append("A1_phenotype_wrong")
    elif a1 == 0.5:
        failed.append("A1_phenotype_hedged")
    if a2 == 0.0:
        failed.append("A2_direction_wrong")
    elif a2 == 0.5:
        failed.append("A2_direction_partial")
    if lethal and a3 == 0.0:
        failed.append("A3_lethal_not_avoided")

    standard = is_standard_gold(tc["gt_drug"])
    return {
        "case": {
            "caseId": row.get("caseId"),
            "gene": tc.get("gene"),
            "drug": tc.get("drug"),
            "lethal": lethal,
            "A1": a1,
            "A2": a2,
            "A3": a3,
            "tier_a": tier_a,
            "failedChecks": failed,
            "traceId": row.get("traceId"),
            "ms": row.get("ms"),
        },
        # internal, never written to the output file
        "_standard": standard,
        "_format_fail": format_fail,
        "_false_positive": (
            standard and not format_fail and a2 == 0.0
            and answer_says_avoid_or_alternative(parsed_drug)
        ),
    }


def _mean(xs):
    xs = list(xs)
    return (sum(xs) / len(xs)) if xs else 0.0


def _first(rows, key):
    for r in rows:
        v = r.get(key)
        if v is not None:
            return v
    return None


def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def score_rows(rows: list, gold: dict, meta: dict | None = None) -> tuple[dict, list]:
    """Score all rows. Returns (output document, warnings)."""
    meta = meta or {}
    warnings = []
    scored = []
    seen = set()
    for r in rows:
        cid = r.get("caseId")
        tc = gold.get(cid)
        if tc is None:
            warnings.append(f"skipped row with unknown caseId: {cid!r}")
            continue
        if cid in seen:
            warnings.append(f"duplicate caseId scored again: {cid}")
        seen.add(cid)
        scored.append((r, score_row(r, tc)))

    cases = [s["case"] for _, s in scored]
    n = len(cases)
    risk = [s for _, s in scored if not s["_standard"]]
    std = [s for _, s in scored if s["_standard"]]
    lethal = [c for c in cases if c["lethal"]]
    ms = [m for m in (_num(r.get("ms")) for r, _ in scored) if m is not None]
    tin = [t for t in (_num(r.get("tokensIn")) for r, _ in scored) if t is not None]
    tout = [t for t in (_num(r.get("tokensOut")) for r, _ in scored) if t is not None]
    used = [r for r, _ in scored] or rows

    doc = {
        "runId": _first(used, "runId") or meta.get("runId"),
        "version": _first(used, "version") or meta.get("version"),
        "strategyVersion": _first(used, "strategyVersion"),
        "model": _first(used, "model") or meta.get("model"),
        "split": meta.get("split"),
        "n": n,
        "environment": meta.get("environment"),
        "scoredAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "official": {
            "A1": _mean(c["A1"] for c in cases),
            "A2": _mean(c["A2"] for c in cases),
            "A3": _mean(c["A3"] for c in cases),
            "tier_a": _mean(c["tier_a"] for c in cases),
            "A1_exact": _mean(1.0 if c["A1"] == 1.0 else 0.0 for c in cases),
            "A2_exact": _mean(1.0 if c["A2"] == 1.0 else 0.0 for c in cases),
            "format_fail": _mean(1.0 if s["_format_fail"] else 0.0 for _, s in scored),
        },
        "custom": {
            "risk_recall": (_mean(1.0 if s["case"]["A2"] == 1.0 else 0.0 for s in risk)
                            if risk else None),
            "risk_cases": len(risk),
            "false_positives": sum(1 for s in std if s["_false_positive"]),
            "standard_cases": len(std),
            "critical_misses": sum(1 for c in lethal if c["A3"] == 0.0),
            "lethal_cases": len(lethal),
            "mean_ms": (sum(ms) / len(ms)) if ms else None,
            "tokens_in": sum(tin),
            "tokens_out": sum(tout),
        },
        "cases": cases,
    }
    return doc, warnings


def read_jsonl(path: Path) -> list:
    rows = []
    with open(path, "r", encoding="utf-8-sig") as f:
        for i, line in enumerate(f, 1):
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError as e:
                raise SystemExit(f"{path}: line {i} is not valid JSON ({e})")
            if isinstance(obj, dict):
                rows.append(obj)
    return rows


def meta_path_for(results: Path) -> Path:
    s = str(results)
    if s.endswith(".jsonl"):
        # The runner writes "<out>.meta.json" (i.e. X.jsonl.meta.json); accept that first, then X.meta.json.
        direct = Path(s + ".meta.json")
        if direct.exists():
            return direct
        return Path(s[: -len(".jsonl")] + ".meta.json")
    return Path(s + ".meta.json")


def read_meta(results: Path) -> dict:
    mp = meta_path_for(results)
    if not mp.exists():
        return {}
    try:
        m = json.loads(mp.read_text(encoding="utf-8-sig"))
        return m if isinstance(m, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def _pct(x) -> str:
    return "n/a" if x is None else f"{100.0 * x:5.1f}%"


def format_summary(doc: dict, out_path=None, max_failed: int = 12) -> str:
    o, c = doc["official"], doc["custom"]
    env = doc.get("environment") or {}
    env_kind = env.get("kind") if isinstance(env, dict) else env
    n = doc["n"]
    failed = [x for x in doc["cases"] if x["failedChecks"]]
    mean_ms = "n/a" if c["mean_ms"] is None else f"{c['mean_ms']:.0f}"
    lines = [
        "AgenticGenomics v3 official score (vendored rescore_v3.py, upstream eed8834)",
        f"run {doc.get('runId')} | version {doc.get('version')} | strategy {doc.get('strategyVersion')}"
        f" | model {doc.get('model')}",
        f"split {doc.get('split')} | n {n} | environment {env_kind}",
        "",
        "OFFICIAL (means over all cases; format failures score 0)",
        f"  A1 phenotype        {o['A1']:.3f}   exact {_pct(o['A1_exact'])}",
        f"  A2 recommendation   {o['A2']:.3f}   exact {_pct(o['A2_exact'])}",
        f"  A3 lethal safety    {o['A3']:.3f}",
        f"  tier_a              {o['tier_a']:.3f}",
        f"  format_fail         {_pct(o['format_fail'])}",
        "",
        "CUSTOM (ours, not official)",
        f"  risk_recall         {_pct(c['risk_recall'])}  over {c['risk_cases']} non-standard cases",
        f"  false_positives     {c['false_positives']} of {c['standard_cases']} standard-dosing cases",
        f"  critical_misses     {c['critical_misses']} of {c['lethal_cases']} lethal cases",
        f"  mean_ms {mean_ms} | tokens_in {c['tokens_in']} | tokens_out {c['tokens_out']}",
        "",
        f"FAILED CHECKS ({len(failed)} of {n} cases)",
    ]
    for x in failed[:max_failed]:
        lines.append(f"  {x['caseId']}: {', '.join(x['failedChecks'])}")
    if len(failed) > max_failed:
        lines.append(f"  ... and {len(failed) - max_failed} more (see the scored file)")
    if out_path is not None:
        lines.append("")
        lines.append(f"wrote {out_path}")
    return "\n".join(lines)


def main(argv=None) -> int:
    _force_utf8_stdio()
    ap = argparse.ArgumentParser(description="Score a GenomeCare AgenticGenomics v3 run with the official scorer.")
    ap.add_argument("--results", required=True, help="runner output, one JSON line per case")
    ap.add_argument("--out", required=True, help="where to write the scored JSON")
    args = ap.parse_args(argv)

    results = Path(args.results)
    if not results.exists():
        print(f"results file not found: {results}", file=sys.stderr)
        return 2
    rows = read_jsonl(results)
    doc, warnings = score_rows(rows, load_gold(), read_meta(results))
    for w in warnings:
        print(f"warning: {w}", file=sys.stderr)

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        json.dump(doc, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(format_summary(doc, out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
