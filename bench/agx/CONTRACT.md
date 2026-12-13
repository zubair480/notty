# GenomeCare benchmark engine: shared contract

Primary benchmark: AgenticGenomics v3 (https://github.com/manuelcorpas/24-AGENTIC-PGX-BENCHMARK, MIT, commit eed8834).
110 pharmacogenomic cases, 21 genes. Official scorer: `code/10-rescore-v3.py` (A1 phenotype, A2 recommendation direction, A3 lethal-case safety).

## Hard rules
- Gold answers (`gt_*`, `pop_note`) live only in `bench/agx/data/`. Execution and improvement agents never read that folder and it is never mounted into a microVM.
- Held-out cases are run only for the final frozen comparison. Development and improvement use the 20 dev cases only.
- The improvement loop may change the strategy JSON only. It may not change the scorer, the cases, the corpus, the split, or any clinical rule.
- No invented numbers anywhere. Every number shown comes from a file under `evals/genomecare/`.
- Never print or log values from `.env`.

## Files
| Path | Owner | Content |
|---|---|---|
| `bench/agx/data/test_cases_v3.json`, `cpic_rag_corpus_v3.json` | data | verbatim upstream copies (gold) |
| `bench/agx/vendor/rescore_v3.py` | data | verbatim copy of upstream `code/10-rescore-v3.py` |
| `bench/agx/public/cases.json` | data | `[{id, gene, drug, genotype}]`, no gold fields |
| `bench/agx/public/corpus.json` | data | `{ [gene]: { guideline_excerpt, drugs_covered } }` |
| `bench/agx/public/split.json` | data | `{seed, dev: [20 ids], heldout: [90 ids]}`, stratified by gene |
| `bench/agx/score.py` | data | official scoring wrapper |
| `lib/genomecare/bench/*`, `scripts/gc-bench.ts` | runner | V1/V2/V3 agents and the case runner |
| `smol/bench.sh` | smol | runs `scripts/gc-bench.ts` inside a smol machines microVM |
| `lib/genomecare/improve/*`, `scripts/gc-improve.ts` | improve | the improvement engine |
| `app/eval/*`, `app/api/eval/*` | dashboard | evaluation dashboard |

## Runner CLI
```
npx tsx --env-file-if-exists=.env scripts/gc-bench.ts \
  --version v1|v2|v3 [--strategy path.json] \
  --split dev|heldout | --ids id1,id2  [--limit N] \
  --run-id ID --out evals/genomecare/agx/ID.jsonl [--concurrency 4]
```
- v1: standard baseline. One OpenAI call with the benchmark's official `no_spec` prompt plus one line `Drug: <drug>` (the drug is a case input, not gold). Population context is the benchmark's EUR cohort for every version. One run per case.
- v2: GenomeCare. Same model. Retrieval from the benchmark's fixed CPIC corpus (no browsing: the benchmark supplies a fixed corpus), deterministic guideline-row lookup, evidence verification, missing-information detection, structured safety checks. Behaviour is controlled by the strategy JSON.
- v3: same code as v2, running the strategy the improvement loop kept (`evals/genomecare/strategy/current.json`).
- All versions use `LLM_MODEL` from the environment (same model for all).

Output: one JSON line per case
```
{ runId, benchmark: "agenticgenomics-v3", caseId, version, strategyVersion, model,
  raw,            // the agent's final 5-line answer: DIPLOTYPE/PHENOTYPE/DRUG/HAZARD/POPULATION
  traceId, ms, tokensIn, tokensOut,
  stages: { [spanName]: { ok, ms, note } },
  evidenceIds: [string], flags: [string], error?: string }
```
plus `<out>.meta.json`: `{ runId, version, strategy, model, split, n, startedAt, endedAt, environment: { kind: "smol-microvm" | "local", machine?, image?, smolvmVersion? } }`.
`environment.kind` comes from env `GC_ENVIRONMENT` (default `local`); `machine`, `image`, `smolvmVersion` from `GC_MACHINE`, `GC_IMAGE`, `GC_SMOLVM_VERSION`.

## Strategy JSON (v2/v3)
```
{ "version": "v2-baseline",
  "retrieval": "none" | "gene" | "gene_drug",
  "recommendationSource": "model" | "guideline_row" | "guideline_action",  // guideline_row: the matched row's text verbatim. guideline_action: the matched row's action in fixed words (avoid / consider an alternative / reduce the dose / increase the dose / standard dosing) followed by the row's text; flags recommendation_from_guideline_action, guideline_action_no_row, guideline_action_unreadable; the model's line is kept when no row matches or no action can be read
  "twoStep": false,            // call the diplotype/phenotype first, then look up the recommendation
  "verifyEvidence": true,      // check the answer against the retrieved guideline text
  "genomeLookup": "off" | "pharmcat_definitions",  // deterministic rsID -> diplotype -> phenotype from PharmCAT allele definitions (bench/agx/public/pharmcat-definitions); default "off"
  "safetyCheck": "off" | "guideline_avoid",  // safety_validation: if the guideline row matched for the final phenotype/carrier status says to avoid the drug, the DRUG line is rewritten to say so (flag safety_check_enforced_avoid; safety_check_no_row when no row); default "off"
  "variantRowMatch": "off" | "stated_variant",  // evidence_verification: when the phenotype matches no guideline row, the row is found from the variant the case states (rsID / HGVS position / variant name appearing in the row's own genotype cells; one unambiguous row or nothing; flag row_matched_by_stated_variant); default "off"
  "noTableRecommendation": "off" | "section_text",  // evidence_verification: when no row matched and the drug's section has no recommendation table, the DRUG line is bound to the section's own text: the sentence naming this gene's metabolizer phenotype, or a dose grid whose columns are this gene's diplotypes (the patient's column against the reference diplotype's, row by row), in the fixed action words of guideline_action followed by the quoted text; flags recommendation_from_guideline_text, guideline_text_no_statement, guideline_text_unreadable, guideline_text_ambiguous; nothing changes when no sentence or grid fits or the text points more than one way; default "off"
  "promptAddendum": "" }       // <= 400 chars of extra instruction
```
Default v2 baseline: `{version:"v2-baseline", retrieval:"gene", recommendationSource:"model", twoStep:false, verifyEvidence:true, promptAddendum:""}`.

## traceroot spans (exact names)
Per case, nested under `patient_analysis`: `genome_processing`, `clinical_retrieval`, `medication_check`, `evidence_verification`, `safety_validation`. `browser_execution` is used by the Notte billing workflow. Scoring emits `benchmark_evaluation`. The improvement engine emits `failure_analysis`, `improvement_hypothesis`, `experiment_execution`, `keep_or_reject`.
Trace metadata on every case: benchmark name, case id, agent version, strategy version, environment. Inputs are public benchmark data, so they may be captured.

## Scorer CLI
```
python bench/agx/score.py --results evals/genomecare/agx/ID.jsonl --out evals/genomecare/agx/ID.scored.json
```
Output
```
{ runId, version, strategyVersion, model, split, n, environment, scoredAt,
  official: { A1, A2, A3, tier_a, A1_exact, A2_exact, format_fail },     // means, 0..1; *_exact = share scoring 1.0
  custom:   { risk_recall, risk_cases, false_positives, standard_cases, critical_misses, lethal_cases,
              mean_ms, tokens_in, tokens_out },
  cases: [ { caseId, gene, drug, lethal, A1, A2, A3, tier_a, failedChecks: [string], traceId, ms } ] }
```
`failedChecks` values: `format_fail`, `A1_phenotype_wrong`, `A1_phenotype_hedged`, `A2_direction_wrong`, `A2_direction_partial`, `A3_lethal_not_avoided`.
Custom metrics (ours, not official): `risk_recall` = share of cases whose gold recommendation is not standard dosing that score A2 = 1; `false_positives` = standard-dosing cases answered with avoid or an alternative (A2 = 0); `critical_misses` = lethal-class cases with A3 = 0.
The scored file contains gold-derived results. The improvement agent may read `failedChecks` for dev cases, never gold strings.

## Experiment record
`evals/genomecare/experiments/exp-NNN.json`
```
{ id, iteration, startedAt, endedAt, observation, failedCaseIds, traceRefs: [{caseId, traceId, traceUrl?}],
  failedStage, rootCause, hypothesis, proposedChange: { field, from, to }, expectedImprovement,
  candidateStrategy, previous: { runId, official, custom }, next: { runId, official, custom },
  safetyRegression: { criticalMissesBefore, criticalMissesAfter, falsePositivesBefore, falsePositivesAfter, ok },
  decision: "KEEP" | "REJECT", decisionRule, learning, nextExperiment,
  environment, improvementTraceId }
```
Keep rule (deterministic, in code): KEEP only if dev `official.tier_a` improves by more than 0.01 and critical misses and false positives do not increase.
Kept strategies are written to `evals/genomecare/strategy/current.json` and appended to `evals/genomecare/strategy/history.json`.
