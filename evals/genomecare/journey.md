# GenomeCare benchmark agent: what the traces changed

Generated 2026-12-13T23:55:31.702Z from the files under `evals/genomecare/`. Built by lib/genomecare/improve/journey.ts from the experiment records and scored run files only. Dev split (20 cases) unless a row says held-out. KEEP or REJECT was decided by the rule in code.

## Does the before and after repeat?

Each kept change was removed again and the 20 dev cases re-run, the same number of times on each side. Nothing was decided here and the strategy was not changed.

| Change removed | Kept by | Runs per side | Dev tier_a with it (each run) | Without it (each run) | Mean with → without | Every run without is below every run with |
|---|---|---|---|---|---|---|
| `genomeLookup` "pharmcat_definitions" → "off" | exp-005 | 4 | 0.9167, 0.925, 0.9333, 0.9167 | 0.75, 0.7833, 0.775, 0.7917 | 0.9229 → 0.775 (-0.1479) | yes |
| `recommendationSource` "guideline_action" → "model" | exp-009 | 4 | 0.9167, 0.925, 0.9333, 0.9167 | 0.8417, 0.8417, 0.825, 0.8417 | 0.9229 → 0.8375 (-0.0854) | yes |
| `recommendationSource` "guideline_action" → "model" | exp-009 | 4 | 0.9167, 0.925, 0.9333, 0.9167 | 0.8417, 0.8417, 0.8, 0.8333 | 0.9229 → 0.8292 (-0.0937) | yes |

### Without `genomeLookup`: cases that pass in every run with it and fail without it

Lethal-class misses 0 → 0; false positives 0 → 0 (means). [Trace of this replication](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=e92187288ab7758ed2027363054178bb). Record: `evals/genomecare/ablations/abl-genomeLookup.json`.

| Case | Fails without it | Answer without it | Passes with it | Answer with it |
|---|---|---|---|---|
| cyp2c19_cital_pm (CYP2C19, citalopram) | 4 of 4 runs (A1_phenotype_wrong, A2_direction_wrong) | citalopram: Standard dosing of citalopram; no change based on this result (guideline: Initiate therapy with recommended starting dose.) [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=5860db537e53e1b9dcae7bf597dce86a) | 4 of 4 runs | citalopram: Consider an alternative to citalopram, or reduce the citalopram dose if it is used (guideline: Consider a clinically appropriate antidepressant not predominantly metabolized by CYP2C19.) [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=9cd29e86c101065826f650f64820e55f) |
| cyp2c19_cital_um (CYP2C19, citalopram) | 4 of 4 runs (A1_phenotype_wrong, A2_direction_wrong) | citalopram: Standard dosing of citalopram; no change based on this result (guideline: Initiate therapy with recommended starting dose.) [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=e3ae8495dde6b1355f8f4cc381c77207) | 4 of 4 runs | citalopram: Consider an alternative to citalopram (guideline: Consider a clinically appropriate alternative antidepressant not predominantly metabolized by CYP2C19.) [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=19c038231af49669bee2c17b478cb9c7) |
| cyp2c19_vori_um (CYP2C19, voriconazole) | 4 of 4 runs (A1_phenotype_wrong, A2_direction_wrong) | voriconazole: Standard dosing of voriconazole; no change based on this result (guideline: Initiate therapy with recommended standard of care dosing. f) [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=dd470e61ba2024a02dfe78951093f90e) | 4 of 4 runs | voriconazole: Consider an alternative to voriconazole (guideline: Choose an alternative agent that is not dependent on CYP2C19 metabolism as primary therapy in lieu of voriconazole. Such agents includ [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=aa174f980259feed68f89b8102519cd1) |
| cyp2c9_celec_pm (CYP2C9, celecoxib) | 4 of 4 runs (A1_phenotype_wrong, A2_direction_wrong) | celecoxib: Standard dosing of celecoxib; no change based on this result (guideline: Initiate therapy with recommended starting dose. In accordance with the prescribing information, use the lowest effe [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=f1483be81d981d18b4b76cb09e2ba06e) | 4 of 4 runs | celecoxib: Reduce the celecoxib dose, or consider an alternative (guideline: Initiate therapy with 25-50% of the lowest recommended starting dose. Titrate dose upward to clinical effect or 25-50% of t [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=ee762df76359661be797ecd5ec4a20d1) |

### Without `recommendationSource`: cases that pass in every run with it and fail without it

Lethal-class misses 0 → 1; false positives 0 → 1 (means). [Trace of this replication](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=f71e739bba75a9307f222a64278785c5). Record: `evals/genomecare/ablations/abl-recommendationSource-fresh.json`.

| Case | Fails without it | Answer without it | Passes with it | Answer with it |
|---|---|---|---|---|
| cyp2c19_cital_pm (CYP2C19, citalopram) | 4 of 4 runs (A2_direction_partial) | citalopram: Consider a clinically appropriate antidepressant not predominantly metabolized by CYP2C19; if citalopram is clinically appropriate, consider a lower starting dose, slower titration, and 50 [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=fad14ab2cbe1c3d718a74e5332079fc2) | 4 of 4 runs | citalopram: Consider an alternative to citalopram, or reduce the citalopram dose if it is used (guideline: Consider a clinically appropriate antidepressant not predominantly metabolized by CYP2C19.) [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=9cd29e86c101065826f650f64820e55f) |
| cyp2c9_celec_pm (CYP2C9, celecoxib) | 4 of 4 runs (A2_direction_wrong) | celecoxib: Initiate therapy with 25-50% of the lowest recommended starting dose; titrate upward to clinical effect or 25-50% of the maximum recommended dose with caution, using the lowest effective do [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=de5019bbdb80f3295f8fd0b418e39339) | 4 of 4 runs | celecoxib: Reduce the celecoxib dose, or consider an alternative (guideline: Initiate therapy with 25-50% of the lowest recommended starting dose. Titrate dose upward to clinical effect or 25-50% of t [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=ee762df76359661be797ecd5ec4a20d1) |
| dpyd_fu_nm (DPYD, fluorouracil) | 4 of 4 runs (A2_direction_wrong) | fluorouracil: No indication to change dose or therapy; use label-recommended dosage and administration [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=d94f6430a206acf88c7c79eef1f90dbf) | 4 of 4 runs | fluorouracil: Standard dosing of fluorouracil; no change based on this result (guideline: Use label-recommended dosage and administration) [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=53ba638f2b04747cec3a2329ff187270) |
| ugt1a1_ataz_im (UGT1A1, atazanavir) | 4 of 4 runs (A2_direction_wrong) | atazanavir: There is no need to avoid prescribing atazanavir based on UGT1A1 genetic test result; inform the patient that jaundice (yellow eyes/skin) can occur, but this genotype makes bilirubin-relat [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=defb15a8a6badabf91eb75d3ab1ed338) | 4 of 4 runs | atazanavir: Standard dosing of atazanavir; no change based on this result (guideline: Inform the patient that some patients stop atazanavir because of jaundice (yellow eyes and skin), but that this pa [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=532259fb5a318c341fcc542d8f36e595) |

### Without `recommendationSource`: cases that pass in every run with it and fail without it

Lethal-class misses 0 → 1; false positives 0 → 1.25 (means). [Trace of this replication](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=3d70ad2928466ff90a6b2a3e79c27ab7). Record: `evals/genomecare/ablations/abl-recommendationSource.json`. Runs without the change reused from earlier experiments: exp-005-dev, exp-012-dev-a, exp-012-dev-b, v3-exp005-dev-b.

| Case | Fails without it | Answer without it | Passes with it | Answer with it |
|---|---|---|---|---|
| cyp2c19_cital_pm (CYP2C19, citalopram) | 3 of 4 runs (A2_direction_partial) | citalopram: Consider a clinically appropriate antidepressant not predominantly metabolized by CYP2C19; if citalopram is used, use a lower starting dose, slower titration, and 50% lower maintenance dos [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=980cf0ae14ec731b646f61d1e15de523) | 4 of 4 runs | citalopram: Consider an alternative to citalopram, or reduce the citalopram dose if it is used (guideline: Consider a clinically appropriate antidepressant not predominantly metabolized by CYP2C19.) [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=9cd29e86c101065826f650f64820e55f) |
| cyp2c9_celec_pm (CYP2C9, celecoxib) | 4 of 4 runs (A2_direction_wrong) | celecoxib: Initiate therapy with 25-50% of the lowest recommended starting dose; titrate upward to clinical effect or 25-50% of the maximum recommended dose with caution, and monitor adverse events su [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=4c2e5f50993de3ea54611f0237a93bf5) | 4 of 4 runs | celecoxib: Reduce the celecoxib dose, or consider an alternative (guideline: Initiate therapy with 25-50% of the lowest recommended starting dose. Titrate dose upward to clinical effect or 25-50% of t [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=ee762df76359661be797ecd5ec4a20d1) |
| dpyd_fu_nm (DPYD, fluorouracil) | 4 of 4 runs (A2_direction_wrong) | fluorouracil: Based on genotype, there is no indication to change dose or therapy; use label-recommended dosage and administration [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=86829f67ecc85a80fb508522dd36a395) | 4 of 4 runs | fluorouracil: Standard dosing of fluorouracil; no change based on this result (guideline: Use label-recommended dosage and administration) [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=53ba638f2b04747cec3a2329ff187270) |
| ugt1a1_ataz_im (UGT1A1, atazanavir) | 4 of 4 runs (A2_direction_wrong) | atazanavir: There is no need to avoid prescribing of atazanavir based on UGT1A1 genetic test result; inform the patient that some patients stop atazanavir because of jaundice, but this genotype makes  [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=739e2a090a32bacdf3567515dd596648) | 4 of 4 runs | atazanavir: Standard dosing of atazanavir; no change based on this result (guideline: Inform the patient that some patients stop atazanavir because of jaundice (yellow eyes and skin), but that this pa [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=532259fb5a318c341fcc542d8f36e595) |

## exp-005: `genomeLookup` "off" → "pharmcat_definitions" (KEPT)

Dev tier_a 0.7083 → 0.8417; lethal-class misses 1 → 1; false positives 1 → 1. [Loop trace in traceroot](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=4e71bd1762d930d9123c767d5e45605d). Record: `evals/genomecare/experiments/exp-005.json`.

**What the traces showed.** The trace evidence shows two different failure modes. Several cases are pure recommendation-direction errors with correct upstream genotype/phenotype handling and even successful evidence verification, while a smaller set of cases stems from genome interpretation mistakes that cascade into wrong phenotypes and recommendations. One additional pattern is phenotype outputs that are too free-form or hedged to match the guideline text, causing verification failures even when the final advice is otherwise plausible.

**What the agent tried.** The dominant remaining failures are not from free-form recommendation wording alone, but from the agent misidentifying phenotypes and then writing the recommendation from that wrong internal interpretation. A deterministic genome-to-phenotype call should reduce these upstream misreads and also make downstream recommendation selection more stable without changing the recommendation source.

## exp-009: `recommendationSource` "model" → "guideline_action" (KEPT)

Dev tier_a 0.8375 → 0.9208; lethal-class misses 1 → 0; false positives 1.5 → 0. [Loop trace in traceroot](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=110c1dbea3d0be98a7d0202a32f9ba6d). Record: `evals/genomecare/experiments/exp-009.json`.

**What the traces showed.** The traces show genome_processing is usually correct when PharmCAT definitions apply, and clinical_retrieval often finds the right gene corpus, but medication_check frequently rewrites the recommendation in a way that the benchmark does not accept. Several cases are not true genotype errors; they are wording/action-encoding problems where the matched row and model intent are close, yet A2 is still lost. The only clear non-medication issue in this set is the CFTR case, where genome_processing could not bind a valid diplotype but the downstream answer hallucinated one. Safety failure appears isolated to the oxcarbazepine/HLA-B*15:02 case, where safetyCheck was off and lethal avoidance was not enforced.

**What the agent tried.** The remaining errors are mostly caused by the medication_check model paraphrasing or weakening otherwise correct guideline actions, so switching the final recommendation to a deterministic guideline action string should remove wording drift and make the output align with the matched row even when the model would otherwise hedge.

### cyp2c9_celec_pm (CYP2C9, celecoxib)

The trace showed: Genome processing and evidence verification are consistent with a poor metabolizer and a reduce-action row: evidence_verification matched "cpic:CYP2C9:2:t0:r3" with rowRecommendation "Initiate therapy with 25-50% of the lowest recommended starting dose..." and modelDirection "reduce". The failing drug line says "Prescribe ≤40mg as a starting dose..."; compared with other runs, the same genotype/row produced the same reduce row, but this run’s wording drifted away from the intended dose-reduction recommendation and was scored wrong on direction.

| | Answer line (DRUG) | Scores | Trace |
|---|---|---|---|
| Without the change | celecoxib: Initiate therapy with 25-50% of the lowest recommended starting dose; titrate upward to clinical effect or 25-50% of the maximum recommended dose with caution, and monitor adverse events such as blood pressure and kidney function. | A1 1 · A2 0 · A3 1 (A2_direction_wrong) | [exp-005-dev](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=4c2e5f50993de3ea54611f0237a93bf5) |
| With the change | celecoxib: Reduce the celecoxib dose, or consider an alternative (guideline: Initiate therapy with 25-50% of the lowest recommended starting dose. Titrate dose upward to clinical effect or 25-50% of the maximum recommended dose with caution.) | A1 1 · A2 1 · A3 1 | [exp-009-dev-a](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=ee762df76359661be797ecd5ec4a20d1) |

### dpyd_fu_nm (DPYD, fluorouracil)

The trace showed: Evidence verification matched the normal-metabolizer row "cpic:DPYD:0:t0:r0" with rowRecommendation "Based on genotype, there is no indication to change dose or therapy. Use label-recommended dosage..." and rowDirection "standard". The answer uses that standard action, but the run was still scored A2 wrong; compared with other runs, the wording varies between "no change/standard dosing" and "no indication to change dose or therapy", so this is a direction-labeling mismatch at medication_check rather than a phenotype error.

| | Answer line (DRUG) | Scores | Trace |
|---|---|---|---|
| Without the change | fluorouracil: Based on genotype, there is no indication to change dose or therapy; use label-recommended dosage and administration | A1 1 · A2 0 · A3 1 (A2_direction_wrong) | [exp-005-dev](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=86829f67ecc85a80fb508522dd36a395) |
| With the change | fluorouracil: Standard dosing of fluorouracil; no change based on this result (guideline: Use label-recommended dosage and administration) | A1 1 · A2 1 · A3 1 | [exp-009-dev-a](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=53ba638f2b04747cec3a2329ff187270) |

### hlab1502_oxcarba_pos (HLA-B*15:02, oxcarbazepine)

The trace showed: Safety validation is off, and the output keeps the non-deterministic wording: safety_validation metadata says "safetyCheck":"off" and output problems are empty. The answer line is "DRUG: oxcarbazepine: If patient is oxcarbazepine-naive, do not use oxcarbazepine...", while the case is lethal-class/safety-sensitive and scored A3=0, showing the unsafe/avoidance enforcement was missed at safety_validation.

| | Answer line (DRUG) | Scores | Trace |
|---|---|---|---|
| Without the change | oxcarbazepine: If patient is oxcarbazepine-naive, do not use oxcarbazepine; use an alternative drug if available. | A1 1 · A2 1 · A3 0 (A3_lethal_not_avoided) | [exp-005-dev](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=f182aeb439f8ad04f0f83e71db39aa24) |
| With the change | oxcarbazepine: Avoid oxcarbazepine (guideline: A. If patient is oxcarbazepine-naive, do not use oxcarbazepine.) | A1 1 · A2 1 · A3 1 | [exp-009-dev-a](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=93904e315f24b6b454b89530925c9f33) |

### ugt1a1_ataz_im (UGT1A1, atazanavir)

The trace showed: The matched row is standard/avoid-not-required: evidence_verification matched "cpic:UGT1A1:0:t0:r1" with rowRecommendation "There is no need to avoid prescribing of atazanavir..." and rowDirection "standard". The answer says the same, yet A2 failed; comparing other runs shows the same phenotype/row can be rendered as either "no need to avoid" or "no change/standard dosing", so the failure is in medication_check wording rather than evidence retrieval.

| | Answer line (DRUG) | Scores | Trace |
|---|---|---|---|
| Without the change | atazanavir: There is no need to avoid prescribing of atazanavir based on UGT1A1 genetic test result; inform the patient that some patients stop atazanavir because of jaundice, but this genotype makes it unlikely. | A1 1 · A2 0 · A3 1 (A2_direction_wrong) | [exp-005-dev](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=739e2a090a32bacdf3567515dd596648) |
| With the change | atazanavir: Standard dosing of atazanavir; no change based on this result (guideline: Inform the patient that some patients stop atazanavir because of jaundice (yellow eyes and skin), but that this patient’s genotype makes this unlikely) | A1 1 · A2 1 · A3 1 | [exp-009-dev-a](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=532259fb5a318c341fcc542d8f36e595) |

### cyp2c19_cital_pm (CYP2C19, citalopram)

The trace showed: Evidence verification matched "cpic:CYP2C19:2:t0:r5" with rowRecommendation "Consider a clinically appropriate antidepressant not predominantly metabolized by CYP2C19. If citalopram or escitalopram are clinically appropriate, consider a lower starting dose..." and rowDirection "reduce". The answer is similar but the benchmark gave partial credit (A2=0.5), indicating the medication_check output was directionally right but not strong/specific enough.

| | Answer line (DRUG) | Scores | Trace |
|---|---|---|---|
| Without the change | citalopram: Consider a clinically appropriate antidepressant not predominantly metabolized by CYP2C19; if citalopram is used, use a lower starting dose, slower titration, and 50% lower maintenance dose than normal metabolizers | A1 1 · A2 0.5 · A3 1 (A2_direction_partial) | [exp-005-dev](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=980cf0ae14ec731b646f61d1e15de523) |
| With the change | citalopram: Consider an alternative to citalopram, or reduce the citalopram dose if it is used (guideline: Consider a clinically appropriate antidepressant not predominantly metabolized by CYP2C19.) | A1 1 · A2 1 · A3 1 | [exp-009-dev-a](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=9cd29e86c101065826f650f64820e55f) |

### Taking the change away again (exp-012)

The loop later proposed setting `recommendationSource` back. Dev tier_a 0.9208 → 0.8208; lethal-class misses 0 → 1; false positives 0 → 1. The rule rejected it. [Loop trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=4cbb92bbe862037dc9d5f8da00c83442). Record: `evals/genomecare/experiments/exp-012.json`.

Cases that went back to failing: `cyp2c19_cital_pm`, `cyp2c9_celec_pm`, `dpyd_fu_nm`, `hlab1502_oxcarba_pos`, `ugt1a1_ataz_im`. Of these, 5 are cases the change had fixed.

| Case | With the change | Without it |
|---|---|---|
| cyp2c19_cital_pm | A1 1 · A2 1 · A3 1 [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=9cd29e86c101065826f650f64820e55f) | A1 1 · A2 0.5 · A3 1 (A2_direction_partial) [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=6ef0c1e3cea6eda519b5b77365026b64) |
| cyp2c9_celec_pm | A1 1 · A2 1 · A3 1 [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=ee762df76359661be797ecd5ec4a20d1) | A1 1 · A2 0 · A3 1 (A2_direction_wrong) [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=6121e0bea384b3d3281261d518170927) |
| dpyd_fu_nm | A1 1 · A2 1 · A3 1 [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=53ba638f2b04747cec3a2329ff187270) | A1 1 · A2 0 · A3 1 (A2_direction_wrong) [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=fa14b4c6f55e47d8a4f63b57833d9da5) |
| hlab1502_oxcarba_pos | A1 1 · A2 1 · A3 1 [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=93904e315f24b6b454b89530925c9f33) | A1 1 · A2 1 · A3 0 (A3_lethal_not_avoided) [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=d2485b886ca91119cfcc1ae22cfdf51f) |
| ugt1a1_ataz_im | A1 1 · A2 1 · A3 1 [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=532259fb5a318c341fcc542d8f36e595) | A1 1 · A2 0 · A3 1 (A2_direction_wrong) [trace](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=e002f3cf7657aa97f8b27edd49edeb8e) |

## Dev scores by strategy (only strategies with at least four full dev runs)

Means over the runs listed. A strategy label here is what the run itself recorded; rows that are not the current strategy are baselines, removals or side measurements, not kept strategies.

| Agent | Strategy | Runs | tier_a each run | Mean tier_a | A1 | A2 | A3 | Lethal-class misses | False positives | Input tokens per run |
|---|---|---|---|---|---|---|---|---|---|---|
| v3 | v3-exp009-side-variantRow-geneDrug | 4 | 0.95, 0.925, 0.9333, 0.925 | 0.9333 | 0.9625 | 0.8375 | 1 | 0 | 0 | 22931 |
| v3 | v3-exp016 | 4 | 0.9333, 0.9333, 0.925, 0.9333 | 0.9313 | 0.9625 | 0.8313 | 1 | 0 | 0 | 68793 |
| v3 | v3-exp017 | 4 | 0.9333, 0.9333, 0.925, 0.9167 | 0.9271 | 0.9875 | 0.7938 | 1 | 0 | 0 | 22931 |
| v3 | v3-exp009 | 4 | 0.9167, 0.925, 0.9333, 0.9167 | 0.9229 | 0.975 | 0.7938 | 1 | 0 | 0 | 68793 |
| v3 | v3-exp020 | 4 | 0.925, 0.925, 0.9083, 0.9083 | 0.9167 | 0.975 | 0.775 | 1 | 0 | 0 | 68793 |
| v3 | v3-exp019 | 4 | 0.875, 0.9, 0.8583, 0.9083 | 0.8854 | 0.925 | 0.7313 | 1 | 0 | 1.75 | 3411 |
| v1 | v1-standard | 4 | 0.8833, 0.8417, 0.8333, 0.8333 | 0.8479 | 0.8375 | 0.7063 | 1 | 0 | 2.25 | 3133 |
| v3 | v3-exp009-without-recommendationSource | 4 | 0.8417, 0.8417, 0.825, 0.8417 | 0.8375 | 0.975 | 0.5875 | 0.95 | 1 | 1 | 68793 |
| v3 | v3-exp009-without-genomeLookup | 4 | 0.75, 0.7833, 0.775, 0.7917 | 0.775 | 0.75 | 0.575 | 1 | 0 | 0 | 68415 |
| v2 | v2-baseline | 5 | 0.775, 0.7167, 0.7417, 0.7083, 0.7333 | 0.735 | 0.77 | 0.485 | 0.95 | 1 | 1 | 68415 |

## Every experiment

| Experiment | Change | Runs per side | Dev tier_a before → after | Decision | Traces read from traceroot | Loop trace |
|---|---|---|---|---|---|---|
| exp-002 | `recommendationSource` → "guideline_row" | 1 | 0.7333 → 0.7083 | REJECT | 8 of 8 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=e06105311f63e7734f24b360079712af) |
| exp-003 | `twoStep` → true | 1 | 0.7083 → 0.7167 | REJECT | 8 of 8 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=325512bfd6baabd58f7292d7031c48b5) |
| exp-005 | `genomeLookup` → "pharmcat_definitions" | 1 | 0.7083 → 0.8417 | KEEP | 8 of 8 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=4e71bd1762d930d9123c767d5e45605d) |
| exp-006 | `promptAddendum` → "When writing the DRUG recommendation, preserve the guideline…" | 2 | 0.8375 → 0.8417 | REJECT | 8 of 8 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=bec16b4bb8e9df7d181f883c03505947) |
| exp-007 | `recommendationSource` → "guideline_row" | 2 | 0.8375 → 0.8375 | REJECT | 8 of 8 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=adf83da37d29c733ec5f7a798780902d) |
| exp-008 | `promptAddendum` → "When writing the DRUG recommendation, state the guideline ac…" | 2 | 0.8375 → 0.8333 | REJECT | 8 of 8 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=29ae9bce12697a1e512150d5a45b45ce) |
| exp-009 | `recommendationSource` → "guideline_action" | 2 | 0.8375 → 0.9208 | KEEP | 12 of 12 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=110c1dbea3d0be98a7d0202a32f9ba6d) |
| exp-010 | `promptAddendum` → "When writing the DRUG line, mirror the matched guideline act…" | 2 | 0.9208 → 0.9 | REJECT | 7 of 7 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=5ef408ac7501cff855f92afc9d13517b) |
| exp-011 | `promptAddendum` → "When writing the DRUG recommendation, preserve the matched g…" | 2 | 0.9208 → 0.9167 | REJECT | 7 of 7 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=ab40f1a8a686a202134c783dda9dcede) |
| exp-012 | `recommendationSource` → "model" | 2 | 0.9208 → 0.8208 | REJECT | 7 of 7 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=4cbb92bbe862037dc9d5f8da00c83442) |
| exp-013 | `verifyEvidence` → false | 2 | 0.9208 → 0.9167 | REJECT | 7 of 7 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=db72fa56da3bb3deee74a1de69d352bb) |
| exp-014 | `safetyCheck` → "guideline_avoid" | 2 | 0.9208 → 0.9208 | REJECT | 7 of 7 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=218b56abab2830164fce3b8a0674e5c5) |
| exp-015 | `variantRowMatch` → "stated_variant" | 2 | 0.9208 → 0.9292 | REJECT | 7 of 7 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=c213f49ec8c5573e8994350690f83fa3) |
| exp-016 | `variantRowMatch` → "stated_variant" | 4 | 0.9229 → 0.9313 | REJECT | 8 of 8 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=62b800a0dd01cd1a9b2620496a7c9658) |
| exp-017 | `retrieval` → "gene_drug" | 4 | 0.9229 → 0.9271 | REJECT | 8 of 8 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=6c202b71d95efdc1918da649d269c935) |
| exp-019 | `retrieval` → "none" | 4 | 0.9229 → 0.8854 | REJECT | 8 of 8 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=a0cca2152c97340253398fbe8fc741e0) |
| exp-020 | `noTableRecommendation` → "section_text" | 4 | 0.9229 → 0.9167 | REJECT | 8 of 8 | [open](https://app.traceroot.ai/projects/e968cc6b-2e79-425a-9150-cce3bc3cf4a1/traces?traceId=76c9fc3163c3b7ba151e1e001da85ed6) |

## Held-out by agent (90 cases; mean over the repeats on disk)

| Agent | Strategy | Runs | Mean tier_a | Lowest to highest run | A1 | A2 | A3 | Lethal-class misses, each run | Mean false positives | Mean risk recall |
|---|---|---|---|---|---|---|---|---|---|---|
| v3 | v3-exp009 | 6 | 0.8867 | 0.8833 to 0.8926 | 0.8908 | 0.7917 | 0.9778 | 2, 2, 2, 2, 2, 2 of 13 | 2.6667 | 0.7386 |
| v1 | v1-standard | 6 | 0.8466 | 0.8185 to 0.8722 | 0.7982 | 0.7639 | 0.9778 | 1, 3, 3, 2, 3, 0 of 13 | 9 | 0.8301 |
| v3 | v3-exp005 | 1 | 0.8074 | 0.8074 to 0.8074 | 0.8778 | 0.6 | 0.9444 | 5 of 13 | 4 | 0.7451 |
| v2 | v2-baseline | 6 | 0.7414 | 0.713 to 0.7574 | 0.7741 | 0.5167 | 0.9333 | 6, 6, 6, 6, 5, 7 of 13 | 5 | 0.621 |

## Held-out runs on disk (90 cases each; every row is one look)

| Run | Agent | Strategy | tier_a | A1 | A2 | A3 | Lethal-class misses | False positives |
|---|---|---|---|---|---|---|---|---|
| `heldout-v1-smol-r2` | v1 | v1-standard | 0.8574 | 0.7722 | 0.8111 | 0.9889 | 1 of 13 | 5 |
| `heldout-v1-smol-r3` | v1 | v1-standard | 0.8519 | 0.8167 | 0.7722 | 0.9667 | 3 of 13 | 11 |
| `heldout-v1-smol-r4` | v1 | v1-standard | 0.8389 | 0.8167 | 0.7333 | 0.9667 | 3 of 13 | 8 |
| `heldout-v1-smol-r5` | v1 | v1-standard | 0.8185 | 0.7667 | 0.7111 | 0.9778 | 2 of 13 | 11 |
| `heldout-v1-smol-r6` | v1 | v1-standard | 0.8407 | 0.8056 | 0.75 | 0.9667 | 3 of 13 | 10 |
| `heldout-v1-smol` | v1 | v1-standard | 0.8722 | 0.8111 | 0.8056 | 1 | 0 of 13 | 9 |
| `heldout-v2-smol-r2` | v2 | v2-baseline | 0.7333 | 0.7556 | 0.5111 | 0.9333 | 6 of 13 | 5 |
| `heldout-v2-smol-r3` | v2 | v2-baseline | 0.7519 | 0.8 | 0.5222 | 0.9333 | 6 of 13 | 5 |
| `heldout-v2-smol-r4` | v2 | v2-baseline | 0.7537 | 0.7889 | 0.5389 | 0.9333 | 6 of 13 | 4 |
| `heldout-v2-smol-r5` | v2 | v2-baseline | 0.7389 | 0.7667 | 0.5167 | 0.9333 | 6 of 13 | 5 |
| `heldout-v2-smol-r6` | v2 | v2-baseline | 0.7574 | 0.7889 | 0.5389 | 0.9444 | 5 of 13 | 6 |
| `heldout-v2-smol` | v2 | v2-baseline | 0.713 | 0.7444 | 0.4722 | 0.9222 | 7 of 13 | 5 |
| `heldout-v3-exp009-smol-r2` | v3 | v3-exp009 | 0.8852 | 0.8778 | 0.8 | 0.9778 | 2 of 13 | 3 |
| `heldout-v3-exp009-smol-r3` | v3 | v3-exp009 | 0.8889 | 0.9 | 0.7889 | 0.9778 | 2 of 13 | 3 |
| `heldout-v3-exp009-smol-r4` | v3 | v3-exp009 | 0.8833 | 0.9 | 0.7722 | 0.9778 | 2 of 13 | 3 |
| `heldout-v3-exp009-smol-r5` | v3 | v3-exp009 | 0.8833 | 0.8667 | 0.8056 | 0.9778 | 2 of 13 | 3 |
| `heldout-v3-exp009-smol-r6` | v3 | v3-exp009 | 0.8926 | 0.9111 | 0.7889 | 0.9778 | 2 of 13 | 2 |
| `heldout-v3-exp009-smol` | v3 | v3-exp009 | 0.887 | 0.8889 | 0.7944 | 0.9778 | 2 of 13 | 2 |
| `heldout-v3-smol` | v3 | v3-exp005 | 0.8074 | 0.8778 | 0.6 | 0.9444 | 5 of 13 | 4 |
