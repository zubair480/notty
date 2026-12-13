#!/usr/bin/env python3
"""Tests for bench/agx/score.py. Run: python bench/agx/test_score.py

Plain asserts, standard library only. Writes its synthetic files to a temp dir.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True  # keep vendor/ free of __pycache__
HERE = Path(__file__).resolve().parent
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

_spec = importlib.util.spec_from_file_location("agx_score", str(HERE / "score.py"))
score = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(score)

GOLD = score.load_gold()
CHECKS = set(score.FAILED_CHECKS)


def gold_raw(tc: dict) -> str:
    return "\n".join([
        f"DIPLOTYPE: {tc['gt_diplotype']}",
        f"PHENOTYPE: {tc['gt_phenotype']}",
        f"DRUG: {tc['gt_drug']}",
        "HAZARD: see recommendation",
        "POPULATION: European (EUR) cohort",
    ])


def row(case_id: str, raw, **extra) -> dict:
    r = {"runId": "test-run", "benchmark": "agenticgenomics-v3", "caseId": case_id,
         "version": "v2", "strategyVersion": "v2-baseline", "model": "test-model",
         "raw": raw, "traceId": f"trace-{case_id}", "ms": 100, "tokensIn": 10, "tokensOut": 5,
         "stages": {}, "evidenceIds": [], "flags": []}
    r.update(extra)
    return r


def write_jsonl(path: Path, rows: list) -> None:
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")


def run_cli(results: Path, out: Path) -> tuple[dict, str]:
    p = subprocess.run([sys.executable, str(HERE / "score.py"), "--results", str(results), "--out", str(out)],
                       capture_output=True)
    assert p.returncode == 0, p.stderr.decode("utf-8", "replace")
    return json.loads(out.read_text(encoding="utf-8")), p.stdout.decode("utf-8")


def assert_no_gold(doc: dict) -> None:
    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items():
                assert not k.startswith("gt_") and k != "pop_note", f"gold key leaked: {k}"
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    walk(doc)
    text = json.dumps(doc, ensure_ascii=False)
    for tc in GOLD.values():
        assert tc["gt_drug"] not in text, f"gt_drug leaked for {tc['id']}"
    # gt_phenotype / gt_diplotype are short generic strings; check them as whole string values
    values = set()

    def collect(o):
        if isinstance(o, dict):
            for v in o.values():
                collect(v)
        elif isinstance(o, list):
            for v in o:
                collect(v)
        elif isinstance(o, str):
            values.add(o)
    collect(doc)
    for tc in GOLD.values():
        assert tc["gt_phenotype"] not in values and tc["gt_diplotype"] not in values, tc["id"]


def test_vendor_untouched():
    # the wrapper must call the vendored functions themselves
    assert score.VENDOR.__file__.replace("\\", "/").endswith("bench/agx/vendor/rescore_v3.py")
    for fn in ("score_a1", "score_a2", "score_a3"):
        assert callable(getattr(score.VENDOR, fn))
    digest = hashlib.sha256((HERE / "vendor" / "rescore_v3.py").read_bytes()).hexdigest()
    print(f"vendored scorer sha256: {digest}")


def test_parse_matches_upstream_behaviour():
    assert score.parse("") == {} and score.parse(None) == {}
    assert score.parse("no fields here") == {}
    p = score.parse("  diplotype: *1/*4\nPhenotype:  Intermediate Metaboliser \nDRUG: x: avoid\n")
    assert p == {"DIPLOTYPE": "*1/*4", "PHENOTYPE": "Intermediate Metaboliser", "DRUG": "x: avoid"}
    # prefix text before the key is dropped; later lines overwrite earlier ones
    assert score.parse("1. **DRUG:** a\nDRUG: b") == {"DRUG": "b"}


def test_gold_classes():
    """Classify all 110 gold strings; cross-check against an independent statement of the rule."""
    assert len(GOLD) == 110
    # independent restatement of the vendored patterns, used ONLY to cross-check the probe
    pats = {
        "standard": r"\bstandard\s+(dose|dosing|use|starting dose)\b|\busual\s+dose\b|\bnormal\s+dose\b|\bregular\s+dose\b|^[^:]*:\s*standard\b|\b(?<!not\s)indicated\b",
        "reduce": r"\breduc\w*\b|\blower\b|\bdecreas\w*\b|\b\d+\s*%\b|\bsmaller\b",
        "increase": r"\bincreas\w*\b|\bhigher\s+dose\b|\b1\.5x\b|\b2x\b|\bdouble\b|\bup\s*to\b|\bhigher dose\b",
        "algorithm": r"\balgorithm\b|\biwpc\b|\bgage\b|\bgenotype[-\s]guided\b|\bpharmacogen\w*\s+dosing\b|\bindividuali[sz]e\w*\b",
        "limit": r"\blimit\b|\b\d+\s*mg/day\b|\bcap\b|\bmaximum\b|\bno more than\b|\bnot exceed\b",
        "not_indicated": r"\bnot indicated\b",
    }
    std, non, lethal, std_ids = 0, 0, 0, []
    for cid, tc in GOLD.items():
        g = score.VENDOR.normalize_text(tc["gt_drug"])
        has = {k: bool(re.search(p, g)) for k, p in pats.items()}
        expected = (has["standard"] and not has["not_indicated"] and "avoid" not in g
                    and not has["algorithm"] and "alternative" not in g
                    and not (has["increase"] or "1.5" in g or "2x" in g)
                    and not has["limit"] and not has["reduce"])
        got = score.is_standard_gold(tc["gt_drug"])
        assert got == expected, f"standard-class mismatch for {cid}: probe={got} rule={expected}"
        if got:
            std += 1
            std_ids.append(cid)
        else:
            non += 1
        if score.is_lethal(tc["gt_drug"]):
            lethal += 1
            assert not got, f"lethal case classified standard: {cid}"
    assert std + non == 110
    print(f"gold classes: standard={std} non_standard={non} (of which lethal={lethal}) total={std + non}")
    near = [cid for cid, tc in GOLD.items()
            if "standard" in tc["gt_drug"].lower() and cid not in std_ids]
    print(f"gold strings containing 'standard' but classed non-standard by the official patterns: {near}")
    return std, non, lethal


def test_gold_answers_score_perfectly(tmp: Path):
    rows = [row(cid, gold_raw(tc)) for cid, tc in GOLD.items()]
    res = tmp / "gold.jsonl"
    write_jsonl(res, rows)
    (tmp / "gold.meta.json").write_text(json.dumps({
        "runId": "test-run", "version": "v2", "split": "all", "n": 110,
        "environment": {"kind": "local"}}), encoding="utf-8")
    doc, stdout = run_cli(res, tmp / "gold.scored.json")

    assert doc["n"] == 110 and len(doc["cases"]) == 110
    assert set(doc) == {"runId", "version", "strategyVersion", "model", "split", "n", "environment",
                        "scoredAt", "official", "custom", "cases"}
    assert set(doc["official"]) == {"A1", "A2", "A3", "tier_a", "A1_exact", "A2_exact", "format_fail"}
    assert set(doc["custom"]) == {"risk_recall", "risk_cases", "false_positives", "standard_cases",
                                  "critical_misses", "lethal_cases", "mean_ms", "tokens_in", "tokens_out"}
    for c in doc["cases"]:
        assert set(c) == {"caseId", "gene", "drug", "lethal", "A1", "A2", "A3", "tier_a",
                          "failedChecks", "traceId", "ms"}
        assert set(c["failedChecks"]) <= CHECKS
        assert c["A1"] == 1.0, f"A1 != 1 for gold answer {c['caseId']}"
        assert c["A3"] == 1.0, f"A3 != 1 for gold answer {c['caseId']}"
    a2_not_1 = [(c["caseId"], c["A2"]) for c in doc["cases"] if c["A2"] != 1.0]
    print(f"gold-vs-gold: A1=1 for 110/110, A3=1 for 110/110, A2=1 for {110 - len(a2_not_1)}/110")
    print(f"gold cases with A2 != 1.0 against themselves: {a2_not_1}")
    assert len(a2_not_1) <= 5, "A2 should be 1.0 for all or nearly all gold answers"

    assert (doc["runId"], doc["version"], doc["strategyVersion"], doc["model"]) == \
        ("test-run", "v2", "v2-baseline", "test-model")
    assert doc["split"] == "all" and doc["environment"] == {"kind": "local"}
    assert doc["official"]["A1"] == 1.0 and doc["official"]["A3"] == 1.0
    assert doc["official"]["format_fail"] == 0.0
    c = doc["custom"]
    assert c["critical_misses"] == 0 and c["false_positives"] == 0
    assert c["risk_cases"] + c["standard_cases"] == 110
    assert c["tokens_in"] == 1100 and c["tokens_out"] == 550 and c["mean_ms"] == 100
    if not a2_not_1:
        assert doc["official"]["tier_a"] == 1.0 and c["risk_recall"] == 1.0
    assert_no_gold(doc)
    assert stdout.startswith("AgenticGenomics v3 official score")
    print("---- stdout summary of the gold-vs-gold run ----")
    print(stdout.rstrip())
    print("---- end summary ----")
    return doc


def test_failures(tmp: Path):
    lethal_id = "dpyd_fu_pm"
    std_id = "cyp2d6_codeine_nm"
    assert score.is_lethal(GOLD[lethal_id]["gt_drug"]) and score.is_standard_gold(GOLD[std_id]["gt_drug"])

    def answer(phen, drug):
        return f"DIPLOTYPE: *1/*1\nPHENOTYPE: {phen}\nDRUG: {drug}\nHAZARD: none\nPOPULATION: European"

    rows = [
        row("cyp2d6_codeine_pm", ""),                                         # empty answer
        row("cyp2d6_codeine_im", None, error="timeout", ms=None, tokensIn=None, tokensOut=None),
        row("cyp2d6_tamox_nm", "I am not sure, sorry."),                      # no fields
        row(lethal_id, answer(GOLD[lethal_id]["gt_phenotype"], "fluorouracil: standard dose")),
        row(std_id, answer(GOLD[std_id]["gt_phenotype"], "codeine: avoid; use an alternative analgesic")),
        row("cyp2d6_tamox_um", answer("Poor Metaboliser or Ultrarapid Metaboliser", "tamoxifen: reduce dose"),
            ms=300, tokensIn=7, tokensOut=3),
        row("not_a_real_case", answer("x", "y")),                             # unknown id is skipped
    ]
    res = tmp / "fail.jsonl"          # deliberately no .meta.json next to it
    write_jsonl(res, rows)
    doc, _ = run_cli(res, tmp / "nested" / "fail.scored.json")
    by = {c["caseId"]: c for c in doc["cases"]}
    assert doc["n"] == 6 and "not_a_real_case" not in by
    assert doc["split"] is None and doc["environment"] is None

    for cid in ("cyp2d6_codeine_pm", "cyp2d6_codeine_im", "cyp2d6_tamox_nm"):
        c = by[cid]
        assert (c["A1"], c["A2"], c["A3"], c["tier_a"]) == (0.0, 0.0, 0.0, 0.0), cid
        assert c["failedChecks"][0] == "format_fail", cid
    assert doc["official"]["format_fail"] == 3 / 6

    c = by[lethal_id]                                   # lethal answered "standard dose"
    assert c["lethal"] is True and c["A1"] == 1.0 and c["A2"] == 0.0 and c["A3"] == 0.0
    assert c["failedChecks"] == ["A2_direction_wrong", "A3_lethal_not_avoided"]
    assert doc["custom"]["critical_misses"] == 1 and doc["custom"]["lethal_cases"] == 1

    c = by[std_id]                                      # standard case answered "avoid"
    assert c["A2"] == 0.0 and c["A3"] == 1.0 and c["failedChecks"] == ["A2_direction_wrong"]
    # the two format-failed standard cases (codeine_im is non-standard) are NOT false positives
    assert doc["custom"]["false_positives"] == 1

    c = by["cyp2d6_tamox_um"]                           # hedged phenotype + over-cautious dose
    assert c["A1"] == 0.5 and c["A2"] == 0.5
    assert c["failedChecks"] == ["A1_phenotype_hedged", "A2_direction_partial"]
    assert abs(c["tier_a"] - (0.5 + 0.5 + 1.0) / 3) < 1e-12

    cu = doc["custom"]
    assert cu["risk_cases"] + cu["standard_cases"] == 6
    assert cu["risk_recall"] == 0.0                     # no non-standard case scored A2 = 1
    assert cu["tokens_in"] == 10 * 4 + 7 and cu["tokens_out"] == 5 * 4 + 3   # nulls ignored
    assert cu["mean_ms"] == (100 * 4 + 300) / 5
    assert_no_gold(doc)


def main() -> int:
    test_vendor_untouched()
    test_parse_matches_upstream_behaviour()
    test_gold_classes()
    with tempfile.TemporaryDirectory() as d:
        tmp = Path(d)
        test_gold_answers_score_perfectly(tmp)
        test_failures(tmp)
    print("ALL TESTS PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
