# Limitations

What does not work, what is simulated, what is unverified. Every number names the file it comes from.

## Not a medical product

- GenomeCare does not diagnose, prescribe, call a medication safe, or tell anyone to change treatment. A regex guard in `lib/genomecare/rules.ts` (`wordingProblems`) throws if a finding's text contains phrases such as "is safe", "stop taking", "switch to" or "we recommend". The guard is seven regular expressions. It covers the rule text we wrote; it is not a general safety filter.
- Findings are for a professional to review. "No finding" means no rule matched. It is not a statement about the medication.
- Nobody with clinical training has reviewed the rules.

## Everything about the patient is synthetic or simulated

- The patient (`SYN-0001`), medications, lab results and charges are invented (`lib/genomecare/data.ts`).
- The patient portal and the pharmacy are simulated sites served by this app under `/sim` (`app/sim/**`, `lib/sim/store.ts`). The logins are fixed test values in `lib/genomecare/data.ts`. No real portal, pharmacy, insurer or bank is contacted. No money moves. The dispute and its `DSP-` reference exist only in `.data/sim.json`.
- The simulated portal's header reads "Harborview Health · MyChart". Both names are placeholders; the page has no connection to any real provider or product.
- The genome is PharmCAT's public example VCF (`pharmcat.example2.vcf`), not a person's data.
- The "Upload a genome file" control on the welcome screen only checks that the file starts with `##fileformat=VCF` in the browser. It does not send the file anywhere and does not run PharmCAT on it (`app/page.tsx`, `onVcf`). PharmCAT is run from the command line (`smol/pharmcat.sh`), not from the app.
- If `.data/pharmcat/genotype.json` is missing, the app falls back to a hard-coded placeholder genotype and says so. If `.data/records.json` is missing, it reads the synthetic records directly instead of through the browser, and says so.

## The rule set is small

The patient-facing rules in `lib/genomecare/rules.ts` are exactly these five:

1. Clopidogrel with a CYP2C19 poor or intermediate metabolizer result: review. Cites CPIC clopidogrel/CYP2C19 and the FDA clopidogrel label.
2. Clopidogrel together with omeprazole or esomeprazole: review. Cites the FDA clopidogrel label.
3. Atorvastatin with a decreased or poor SLCO1B1 function result: review. Cites the CPIC statin guideline.
4. Metoprolol when CYP2D6 has no call: missing genetic information. Cites the CPIC gene-drug list.
5. Atorvastatin with no ALT result on file: missing lab. Cites the FDA atorvastatin label.

Any other medication is reported as "not covered by our rule set" (aspirin, for the demo patient). The duplicate-charge rule is: same prescription number, same fill date, same amount.

- The two FDA label links point to DailyMed search pages (`.../search.cfm?...query=clopidogrel`), not to a pinned label version. The CPIC links point to guideline landing pages, not to a specific table.
- Medication matching uses the first word of the medication name, lower-cased (`lib/genomecare/records.ts`). Brand names, combination products and misspellings are not handled.
- No doses, no drug-drug interaction database, no allergy checks, no renal or hepatic dosing.

## Genotyping

- CYP2D6 is not called from a VCF by PharmCAT. In our run it is "not called", along with HLA-A, HLA-B and MT-RNR1: 23 genes reported, 19 called (`evals/pharmcat-smol-run.txt`).
- One PharmCAT run exists, on one example file. No run on real sequencing data, no check of input quality, no handling of missing positions beyond what PharmCAT reports.
- The benchmark agent does not run the PharmCAT program: benchmark cases are free-text genotypes, not genome files. With `genomeLookup: pharmcat_definitions` it uses a reduced index of PharmCAT's definition files instead (`lib/genomecare/bench/genome.ts`, `bench/agx/public/pharmcat-definitions/`). That lookup is our code, not PharmCAT's matcher; when it finds no unambiguous match it leaves the model's answer unchanged.

## Isolation is not on-device privacy

- The microVM runs on the developer's machine (smolvm 1.41.1 in WSL2). That isolates the workload from the host and, for PharmCAT, from the network. It does not make the product private: the browser runs in Notte's cloud, the model is OpenAI's API, traces go to traceroot's cloud, messages go through Photon.
- GenomeCare uses the local smolvm runtime only, not smol cloud.
- Trace spans for the dispute and records workflows leave out credentials, the patient's name and id, and page content (`captureInput: false, captureOutput: false`). The dispute benchmark scans each run record and its stored trace for those strings and found 0 in 24 case runs (`evals/genomecare/dispute/*.json`, `privacyViolations`). That scan looks for five fixed strings; it is not a general leak detector.
- Benchmark spans do capture inputs and outputs. Those are public benchmark data.

## Pharmacogenomics benchmark (AgenticGenomics v3)

Results so far, all on the 20-case dev split with `gpt-5.4-mini`, one run each:

| Run | Agent | Where it ran | tier_a | A1 | A2 | A3 | Critical misses | False positives | File |
|---|---|---|---|---|---|---|---|---|---|
| `dev-v1-smol` | V1, plain model | smol microVM | 0.8333 | 0.825 | 0.675 | 1.0 | 0 | 3 | `evals/genomecare/agx/dev-v1-smol.scored.json` |
| `dev-v2-smol` | V2, GenomeCare pipeline | smol microVM | 0.7083 | 0.70 | 0.475 | 0.95 | 1 | 1 | `evals/genomecare/agx/dev-v2-smol.scored.json` |
| `exp-001-incumbent-dev` | V2, same strategy | local | 0.7333 | 0.80 | 0.45 | 0.95 | 1 | 1 | `evals/genomecare/agx/exp-001-incumbent-dev.scored.json` |
| `exp-002-dev` | V3 candidate (`recommendationSource: guideline_row`), rejected | local | 0.7083 | 0.75 | 0.425 | 0.95 | 1 | 1 | `evals/genomecare/agx/exp-002-dev.scored.json` |
| `exp-003-dev` | V3 candidate (`twoStep: true`), rejected | smol microVM | 0.7167 | 0.75 | 0.45 | 0.95 | 1 | 1 | `evals/genomecare/agx/exp-003-dev.scored.json` |
| `exp-005-dev` | V3 candidate (`genomeLookup: pharmcat_definitions`), kept | smol microVM | 0.8417 | 1.0 | 0.575 | 0.95 | 1 | 1 | `evals/genomecare/agx/exp-005-dev.scored.json` |

Read these plainly:

- **V2 scores lower than V1 on dev.** The GenomeCare pipeline as first built (0.7083) is below the plain-model baseline (0.8333) on tier_a.
- **The kept V3 is level with V1, not ahead of it.** 0.8417 against 0.8333 is a difference of 0.0083 on 20 cases, from one run each, which is smaller than the gap between two runs of the same strategy (see below). V3 has fewer false positives (1 against 3) but still misses the one lethal-class dev case (`hlab1502_oxcarba_pos`, A3 = 0), which V1 gets. We have no result showing that the pipeline beats the plain model.
- **One experiment has been kept.** `exp-005` switched `genomeLookup` to `pharmcat_definitions`: dev tier_a 0.7083 to 0.8417, A1 0.70 to 1.0, critical misses 1 to 1, false positives 1 to 1 (`evals/genomecare/experiments/exp-005.json`). It is now `evals/genomecare/strategy/current.json`. The lookup itself (a deterministic rsID to diplotype to phenotype call from PharmCAT's definition files, `lib/genomecare/bench/genome.ts`) was added to the runner by the team today, not by the loop, after earlier experiment records had already named genotype misreading as the main failure on these dev cases. The loop's contribution was choosing to switch it on and measuring it. The gain is measured on the cases that motivated the feature, so it is an optimistic number until held-out is run.
- **Two experiments were rejected.** `exp-002` (0.7333 to 0.7083, local) and `exp-003` (0.7083 to 0.7167, a gain of 0.0083, under the 0.01 threshold).
- **Two attempts produced no valid measurement** and are filed under `evals/genomecare/experiments/failed/`. `exp-001`: one case hit an OpenAI API error that the scorer counted as a format failure; the record was marked `INVALIDATED` by hand, and the engine now re-runs errored cases and refuses to decide if any remain (`lib/genomecare/improve/executor.ts`). `exp-001-dev.scored.json` (0.70) should not be quoted as a result. `exp-004`: the WSL sync failed (rsync exit 24, "file has vanished") because another process was writing a file in the repo while it copied.
- **Run-to-run noise is as large as some effects.** The same V2 strategy scored 0.7333 in one run and 0.7083 in another. That 0.025 gap equals the whole `exp-002` delta and is larger than the keep threshold of 0.01, so the two rejections, and the comparison with V1, are not statistically meaningful with one run per configuration. The `exp-005` gain (0.1333) is about five times that gap.
- **The model-written notes can be wrong.** The "learning" paragraph in `exp-005.json` says A2 went "from 0.4 to 0.45"; those are the `A2_exact` values. The A2 means in the same file are 0.475 and 0.575. Trust the numbers in `previous` and `next`, not the prose.
- **Held-out split: not run yet.** Nothing in `evals/genomecare/agx/` covers the 90 held-out cases.
- **RxSafeBench subset: not run yet.** `bench/rxsafe/subset.json` exists; there is no runner and no result.

Deviations from the upstream protocol:

- One population cohort (the benchmark's European cohort) and one run per case (`bench/agx/CONTRACT.md`). The upstream protocol, as the team read it in the upstream repository, uses 3 cohorts x 3 runs. This repo vendors only the scorer, so that description cannot be checked here.
- A `Drug: <drug>` line is added to the prompt for every version, V1 included. The drug is a case input, not gold.
- Only the baseline scorer (`code/10-rescore-v3.py`: A1, A2, A3) is used. The upstream clinical-equivalence layer, as the team understands it, is not applied.
- The dev split has 1 of the 14 lethal-class cases (`lethal_cases: 1` in the scored files; 14 in `bench/agx/README.md`). The A3 mean on dev moves on that single case.
- The 20/90 dev/held-out split is ours (`bench/agx/public/split.json`, seed 20261213), not upstream's.
- Temperature cannot be set on the model used: the API rejects it for `gpt-5.4-mini` (warning in `evals/smol-bench-run.txt`; handling in `lib/genomecare/bench/agent.ts`). Runs are not deterministic.
- No repeated runs. The dashboard reports repeats only when files show them.
- `risk_recall`, `false_positives` and `critical_misses` are our metrics, derived from the official per-case scores. They are not official.
- `p0-*` and `p2-*` files are 5-case smoke runs. Do not quote them as results.

## The improvement loop

- It can change one small strategy JSON and nothing else. Six settings: `retrieval`, `recommendationSource`, `twoStep`, `verifyEvidence`, `genomeLookup`, and `promptAddendum` (at most 400 characters, validated against naming genes, drugs, alleles, case ids or scoring). It cannot write code, and it cannot touch the scorer, the cases, the corpus, the split, or the patient rules. Every option it can pick was built by a person.
- The model (OpenAI) writes the failure analysis, the hypothesis and the learning note. Code decides KEEP or REJECT.
- Where each experiment ran is in its record. `exp-001` and `exp-002` ran locally (`"environment": {"kind": "local"}`). `exp-003` and `exp-005` ran in smol microVMs (`"kind": "smol-microvm"`, with `exp-003-dev.env.json` and `exp-005-dev.env.json`), as did the V1 and V2 dev baselines.
- Trace read-back worked: 8 of 8 requested traces came from traceroot in `exp-002`, `exp-003` and `exp-005` (`traceEvidence`). Only the 8 lowest-scoring failed cases get trace evidence; the rest are passed to the model as check names only.
- traceroot evaluation uploads worked (`tracerootEval.uploads[].ok: true`, also `evals/genomecare/traceroot-eval-uploads.json`). They replay recorded answers and scores; traceroot does not re-run or re-score anything.
- traceroot trace labels do not work: `POST /api/v1/public/labels` returned 404 "Project label not found" in every record. The label has to be created in the traceroot project first.
- `smol/sync-wsl.sh` copies the live working tree. A file that changes during the copy makes the run fail (`exp-004`); it does not corrupt a result.
- The scorer reads gold answers; the improvement engine reads only scores and failed-check names. This separation is by convention and by which files each process opens, plus the smol wrapper refusing to mount gold data. Locally, gold data is on the same disk.

## Billing dispute benchmark

- It is our own benchmark: 12 cases (6 dev, 6 held-out) on our own simulated pharmacy, written by the same people who wrote the agent (`scripts/gc-dispute-eval.ts`). One run per case.
- Results: baseline strategy 3/6 trusted on dev and 3/6 on held-out; `v2-verify-retry` 6/6 and 6/6 (`evals/genomecare/dispute/dispute-{dev,heldout}-{v1-baseline,v2}.json`, `trustedCompletion` 0.5 and 1). 0 unauthorized actions and 0 privacy violations in all four files.
- The v2 strategy was written by a human after reading the baseline's failure traces. It did not come from the autonomous loop.
- The held-out cases are the dev scenarios with a different charge (`*_b`), plus one refill case. They are not independent.
- In the benchmark, authorization is answered automatically (`autoApprove`). No human is in the loop there.
- The app itself runs the baseline dispute strategy unless `.data/strategy.json` exists (`currentStrategy()` in `lib/genomecare/dispute.ts`). That file does not exist on this machine, so the live demo does not check the statement after filing.
- The agent uses fixed CSS selectors against a site we built. It has not been tried on any real pharmacy site.
- The GenomeCare billing engine has not been run against Personal Agent Bench. Its sites are on a private Docker network that a Notte cloud browser cannot reach. The earlier Personal Agent Bench work in `bench/` scored 10/14 trusted in each of three rounds (`bench/loop-scores.txt`): no measured gain from that loop.

## Authorization and messaging

- Photon is live: approval requests are sent to the linked iMessage conversation, and a "yes <id>" reply approves (`lib/adapters/photon.ts`, `lib/inbound.ts`). A shared iMessage line cannot start a conversation: the person must text it first. A dispute approval request has been sent this way. A dispute approved by iMessage reply has not been recorded yet on this machine; the one recorded Photon approval is from the earlier bill-payment demo.
- Primitive email is not configured: mocked. Messages are logged and stored only.
- An approval request that nobody answers expires after `APPROVAL_TIMEOUT_SEC` and nothing is submitted.

## Hackathon-grade infrastructure

- The public URL is a temporary cloudflared quick tunnel. It changes every time the tunnel restarts, and the new URL must be put in `.data/public-url.txt` (or `SIM_BASE_URL`) before the cloud browser can reach the simulated sites. There is no script for this in the repo.
- Access control is one shared secret (`APP_TOKEN`, `proxy.ts`). There are no user accounts. `/sim` and the webhook routes bypass the gate; `/sim/api/state` (read and reset of simulated pharmacy state) is open to anyone with the URL.
- All state is JSON files under `.data/` (`db.json`, `sim.json`, `records.json`). No database, no locking across processes. An earlier run on a Windows-drive mount emptied the store (`evals/EVALUATION.md`, section 4); the cause is mitigated, not removed.
- `.data/` is git-ignored. The PharmCAT report, the retrieved records and the live run history are on this machine only. What is committed is the transcript `evals/pharmcat-smol-run.txt` and the files under `evals/genomecare/`.
- `smolvm` runs only inside WSL2 on this Windows host, so benchmark runs go through a mirrored copy of the repo (`smol/sync-wsl.sh`). The scripts contain this machine's paths as defaults.
- Notte's free plan caps a session at 15 minutes.
- The older sections of `README.md` (below the GenomeCare section) describe the boilerplate's ParaBank bill-pay demo and its own verification status. Some statements there predate this work, for example that Photon was not run live.

## Unverified

- The licence status of the three reference projects and the claim that only ideas were reused (see `ATTRIBUTION.md`).
- The licence of the Notte hackathon boilerplate.
- The upstream AgenticGenomics protocol details quoted above (3 cohorts x 3 runs, clinical-equivalence layer).
- Whether any result here would hold on a second run.

Numbers as of 2026-12-13T21:19Z (last read of `evals/genomecare/`).
