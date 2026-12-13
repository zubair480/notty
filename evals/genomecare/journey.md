# GenomeCare benchmark agent: what the traces changed

Generated 2026-12-13T22:59:22.662Z from the files under `evals/genomecare/`. Built by lib/genomecare/improve/journey.ts from the experiment records and scored run files only. Dev split (20 cases) unless a row says held-out. KEEP or REJECT was decided by the rule in code.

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

## Held-out runs on disk (90 cases each; every row is one look)

| Run | Agent | Strategy | tier_a | A1 | A2 | A3 | Lethal-class misses | False positives |
|---|---|---|---|---|---|---|---|---|
| `heldout-v1-smol` | v1 | v1-standard | 0.8722 | 0.8111 | 0.8056 | 1 | 0 of 13 | 9 |
| `heldout-v2-smol` | v2 | v2-baseline | 0.713 | 0.7444 | 0.4722 | 0.9222 | 7 of 13 | 5 |
| `heldout-v3-exp009-smol` | v3 | v3-exp009 | 0.887 | 0.8889 | 0.7944 | 0.9778 | 2 of 13 | 2 |
| `heldout-v3-smol` | v3 | v3-exp005 | 0.8074 | 0.8778 | 0.6 | 0.9444 | 5 of 13 | 4 |
