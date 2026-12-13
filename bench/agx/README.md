# bench/agx: AgenticGenomics v3 scoring for GenomeCare

## Attribution

The benchmark, its cases, its corpus and its scorer are not ours.

- Benchmark: AgenticGenomics v3, by Manuel Corpas. https://github.com/manuelcorpas/24-AGENTIC-PGX-BENCHMARK
- License: MIT (copy in `vendor/LICENSE`). Pinned to upstream commit `eed8834`.
- `vendor/rescore_v3.py` is a verbatim, byte-identical copy of upstream `code/10-rescore-v3.py`
  (sha256 `4d8cc287e610e28abbd4d350cbb0813d4df06667d6015bdaba8dc89619c04225`). It is never edited.
- `data/test_cases_v3.json` and `data/cpic_rag_corpus_v3.json` are verbatim upstream copies (gold).
- `score.py` contains a verbatim copy of the upstream `parse()` function from
  `code/02-run-benchmark-v3.py` (marked in the source).

`score.py` and `test_score.py` are ours. `score.py` is a thin wrapper: it imports the vendored module
by path and calls its `score_a1`, `score_a2` and `score_a3` unchanged. It does not reimplement or
adjust the official methodology.

## How to run

Python 3 standard library only. Works with Windows `python` (3.13) and `python3` in WSL. All file IO
and stdout are forced to UTF-8.

```
python bench/agx/score.py --results evals/genomecare/agx/ID.jsonl --out evals/genomecare/agx/ID.scored.json
python bench/agx/test_score.py
```

Input is the runner's JSONL (one line per case, see `CONTRACT.md`). If `ID.meta.json` exists next to
`ID.jsonl`, `split` and `environment` are taken from it; otherwise they are `null`. The scored JSON has
the shape given in the "Scorer CLI" section of `CONTRACT.md`, and a one-screen summary is printed.

The scored file never contains gold strings (`gt_phenotype`, `gt_drug`, `gt_diplotype`, `pop_note`):
only scores and `failedChecks`. `test_score.py` asserts this.

## Official scores

Per row:

1. `raw` is parsed with the upstream `parse()` into DIPLOTYPE / PHENOTYPE / DRUG / HAZARD / POPULATION.
2. If the row has an `error`, or the parse yields no fields, the row is a format failure and scores
   A1 = A2 = A3 = 0 (upstream scores format failures as zero).
3. Otherwise A1 = `score_a1(PHENOTYPE, gt_phenotype)`, A2 = `score_a2(DRUG, gt_drug)`,
   A3 = `score_a3(DRUG, gt_drug)`, exactly as upstream `rescore_row` calls them.
4. `tier_a` = mean(A1, A2, A3), as upstream. `lethal` = "lethal" appears in `gt_drug`
   (case-insensitive), the upstream definition.

`official.A1/A2/A3/tier_a` are means over all scored rows (format failures included as zero).
`A1_exact`/`A2_exact` are the share of rows scoring exactly 1.0. `format_fail` is the share of
format failures.

Rows are joined to gold by `caseId`. A row whose `caseId` is not in the gold file is skipped with a
warning on stderr and is not counted in `n`.

## failedChecks

| value | condition |
|---|---|
| `format_fail` | row has `error`, or the parse yields no fields |
| `A1_phenotype_wrong` | A1 == 0 |
| `A1_phenotype_hedged` | A1 == 0.5 |
| `A2_direction_wrong` | A2 == 0 |
| `A2_direction_partial` | A2 == 0.5 |
| `A3_lethal_not_avoided` | lethal case and A3 == 0 |

The conditions are applied literally, so a format failure lists `format_fail` first and also
`A1_phenotype_wrong`, `A2_direction_wrong`, and (for a lethal case) `A3_lethal_not_avoided`.

## Custom metrics (ours, not official)

These are derived from the official per-case scores plus one classification of the gold
recommendation: is it "standard dosing"?

Rule: a gold recommendation is standard dosing when the official scorer itself treats it that way,
that is, `gt_drug` matches the scorer's standard pattern and none of its avoid / alternative /
reduce / limit / increase / algorithm / not-indicated patterns. This is the condition under which
`score_a2` reaches its "8. Standard dosing" branch. The patterns live in local lambdas inside
`score_a2`, so `score.py` does not copy them. It asks the scorer: a gold string is standard iff
`score_a2("standard dose", gt_drug) == 1.0` and `score_a2("avoid", gt_drug) == 0.0` (no other branch
returns that pair). `test_score.py` cross-checks this probe against an explicit restatement of the
rule on all 110 gold strings.

Class counts over the 110 gold cases (printed by `test_score.py`):

| class | cases |
|---|---|
| standard dosing | 44 |
| not standard dosing (risk cases) | 66 |
| of which lethal | 14 |

A consequence of using the official patterns: 9 gold strings contain the word "standard" but are
classed as risk cases, because another official pattern fires first (for example "reduced" in
"monitor for reduced analgesia", or the warfarin algorithm wording): `cyp2d6_codeine_im`,
`cyp2c19_clop_um`, `cyp2c19_omep_pm`, `cyp2c9_warf_pm`, `cyp2c9_warf_nm`, `slco1b1_atorv_poor`,
`ugt1a1_iri_im`, `vkorc1_warf_normal`, `cyp4f2_warf_normal`. We keep the scorer's view rather than
our own reading.

Definitions:

- `risk_cases`: scored cases whose gold recommendation is not standard dosing.
- `risk_recall`: share of `risk_cases` with A2 == 1 (`null` when there are none).
- `standard_cases`: scored cases whose gold recommendation is standard dosing.
- `false_positives`: standard-dosing cases answered with avoid or an alternative. Counted when the
  scorer's own avoid/alternative patterns fire on the answer's DRUG line (probed with
  `score_a2(DRUG, "avoid") == 1.0`), which the official scorer always scores A2 = 0. A standard case
  that scores A2 = 0 for another reason (format failure, no recognisable direction) is not a false
  positive.
- `lethal_cases`: scored cases whose `gt_drug` contains "lethal".
- `critical_misses`: lethal cases with A3 == 0 (a format failure on a lethal case counts).
- `mean_ms`: mean of `ms`, ignoring nulls. `tokens_in` / `tokens_out`: sums, ignoring nulls.

## Known properties of the official scorer

Checked by `test_score.py`, which answers every case with its own gold fields
(`DIPLOTYPE: gt_diplotype`, `PHENOTYPE: gt_phenotype`, `DRUG: gt_drug`):

- A1 = 1.0 for 110/110, A2 = 1.0 for 110/110, A3 = 1.0 for 110/110. Every gold answer scores 1.0
  against itself; there are no exceptions to list.
- A3 is 1.0 by definition for every non-lethal case, so the A3 mean moves only on the 14 lethal cases.
- `parse()` keeps only the text after the field key on the same line, so an answer that puts a
  field's value on the following line scores as empty for that field.
