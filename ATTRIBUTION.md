# Attribution

What GenomeCare took from other people, and what was written for this hackathon.
Numbers as of 2026-12-13T21:19Z (last read of `evals/genomecare/`).

## Third-party sources

| Source | URL | Licence | What was reused | Where it lives here |
|---|---|---|---|---|
| Notte hackathon boilerplate | https://github.com/nottelabs/hackathon-boilerplate | Not checked: there is no LICENSE file for it in this repo | Code. The app started from it (commit `1ff8b4b`, "Start from Notte hackathon boilerplate"). The original README is kept below the GenomeCare section of `README.md`. | `lib/notte.ts`, `lib/agent/`, `lib/trust/`, `lib/adapters/`, `lib/tracing.ts`, `lib/llm.ts`, `lib/store.ts`, `proxy.ts`, `smol/run.sh`, `scripts/chore.ts`, `connect.ts`, `eval.ts`, `doctor.ts`, `e2e-notte.ts`, `app/api/{connect,runs,approvals,state,photon,primitive}` |
| AgenticGenomics v3 (Manuel Corpas) | https://github.com/manuelcorpas/24-AGENTIC-PGX-BENCHMARK | MIT, pinned to commit `eed8834`; licence copy in `bench/agx/vendor/LICENSE` | Code and data, verbatim: 110 test cases, the CPIC corpus, the official scorer `code/10-rescore-v3.py` (sha256 in `bench/agx/README.md`), and the `parse()` function from `code/02-run-benchmark-v3.py` | `bench/agx/data/test_cases_v3.json`, `bench/agx/data/cpic_rag_corpus_v3.json`, `bench/agx/vendor/rescore_v3.py`, `parse()` inside `bench/agx/score.py`. `bench/agx/public/{cases,corpus,split}.json` are derived from the data with the gold fields removed. The V1 prompt in `lib/genomecare/bench/agent.ts` is the benchmark's `no_spec` prompt plus one `Drug:` line. |
| RxSafeBench | https://github.com/CAS-SIAT-XinHai/RxSafeBench | CC0 1.0, commit `0a608fb` | Data, verbatim: 20 items (7 contraindication, 13 interaction). Citation in `bench/rxsafe/README.md`. | `bench/rxsafe/subset.json`. Prepared only: **not run yet**, there is no result file for it under `evals/`. |
| PharmCAT (program) | https://pharmcat.clinpgx.org , image `pgkb/pharmcat:3.3.0` | MPL-2.0 | The official container image, run unmodified. No PharmCAT source is in this repo. | Run by `smol/pharmcat.sh`; transcript in `evals/pharmcat-smol-run.txt` |
| PharmCAT example VCF | https://pharmcat.clinpgx.org/examples/pharmcat.example2.vcf | Published by PharmCAT as an example (synthetic sample data, per the transcript header) | Used as the demo genome input. The VCF itself is not committed. | A trimmed copy of the PharmCAT report for it is a test fixture: `tests/fixtures/pharmcat.example2.report.trimmed.json` |
| PharmCAT allele and phenotype definition files | https://github.com/PharmGKB/PharmCAT , tag `v3.3.0` (commit `cda4da5`) | MPL-2.0; the derived index stays under MPL-2.0 | Data, reduced: a compact index generated from `definition/alleles/<GENE>_translation.json` and `phenotype/<GENE>.json` for 22 genes. Nothing in it is hand-written. | `bench/agx/public/pharmcat-definitions/index.json` and `README.md`, built by `scripts/gc-build-allele-index.ts`; read by `callGenotype()` in `lib/genomecare/bench/genome.ts` when the strategy sets `genomeLookup: pharmcat_definitions` |
| Personal Agent Bench (traceroot) | https://github.com/traceroot-ai/personal-agent-bench | MIT | Earlier work in this repo ran its tasks and audited it. The clone itself is git-ignored and not committed. | `bench/PLAYBOOK*.md`, `bench/LESSONS*.md`, `bench/loop.sh`, `bench/learn.py`, `bench/loop-scores.txt`, `evals/LOOPHOLES.md`, `evals/BENCH_NOTES.md`, `evals/bench-audit-*` |
| CPIC guidelines | https://cpicpgx.org | Linked only | Links and titles as evidence. No guideline text is copied into the patient rules. (CPIC text does appear in the benchmark corpus, which comes from AgenticGenomics.) | `evidence` registry in `lib/genomecare/rules.ts` |
| FDA labels via DailyMed | https://dailymed.nlm.nih.gov | Linked only | Links and titles as evidence. No label text is copied. | `evidence` registry in `lib/genomecare/rules.ts` |
| npm packages | see `package.json` | Each package's own licence | Dependencies: `next`, `react`, `ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/otel`, `notte-sdk`, `@traceroot-ai/traceroot`, `zod`; dev: `tsx`, `vitest`, `typescript`, `playwright-core` | `node_modules/` (not committed) |

### Reference projects: ideas only, no code or data copied

None of these three repositories has a licence, so nothing was copied from them. This repo contains no file, function or text taken from them (a search of the source for their names finds nothing).

| Project | URL | Licence | Ideas reused | Where the idea shows up |
|---|---|---|---|---|
| MERIDIAN | https://github.com/RealWooblay/medhack | None | Parse PharmCAT reporter JSON; a citation registry that throws on an unknown id; check output against known fact ids | `lib/genomecare/pharmcat.ts`; `checkMedications()` in `lib/genomecare/rules.ts` throws on unknown or missing evidence |
| GenomeVault | https://github.com/gabeykim/GenomeVault | None ("License: TBD") | A regex guard on advice wording; a check for outbound leakage; extracting the drug from a label | `wordingProblems()` in `lib/genomecare/rules.ts`; the `SENSITIVE` scan in `scripts/gc-dispute-eval.ts` |
| ARIA wildfire researcher | https://github.com/ali-amjad52114/aria-wildfire-researcher | None | The loop shape: observe, hypothesize, experiment, evaluate, keep or reject, learn; a closed, validated proposal schema; a deterministic incumbent | `lib/genomecare/improve/` |

One deliberate difference from ARIA: there the model decides keep or reject and the code records it. Here the decision is a fixed rule in code (`keepDecision()` in `lib/genomecare/improve/rules.ts`); the model only analyses failures, proposes one change, and explains the measured result.

GenomeVault's README claims a hackathon win. We could not verify that from public pages and do not repeat it as fact.

The licence status of the three reference projects and the "ideas only" statement were established by the team earlier today by reading those repositories. This repo cannot prove what is in another repo; it can only show that nothing of theirs is here.

## Sponsor services

| Service | How it is used | State |
|---|---|---|
| Notte | Cloud browser for the billing dispute (`lib/genomecare/dispute.ts`) and for reading records from the patient portal (`lib/genomecare/records.ts`), through `notte-sdk` | Real sessions against the simulated sites served by this app |
| smol machines | `smolvm` 1.41.1, local runtime in WSL2: PharmCAT with no guest network (`smol/pharmcat.sh`), benchmark runs with an egress allow-list and credential placeholders (`smol/bench.sh`) | Real, local runtime. GenomeCare does not use smol cloud. `SMOL_CLOUD_TOKEN` is read only by `run-smoke.sh`, the organisers' Harbor smoke test from earlier work. |
| traceroot | Spans for every agent step (`lib/tracing.ts`), trace read-back by the improvement engine, evaluation-run uploads (`lib/genomecare/improve/traceroot.ts`) | Real. Trace labels fail (see `LIMITATIONS.md`). |
| OpenAI | The model named in each run's `.meta.json` (`gpt-5.4-mini` in every run so far) answers V1/V2/V3 and writes the failure analysis, the hypothesis and the learning note | Real. Never used for clinical truth in the patient app or for the keep or reject decision. |
| Photon | Approval requests go to the linked iMessage conversation (`lib/adapters/photon.ts`) | Live |
| Primitive | Email adapter (`lib/adapters/primitive.ts`) | Not configured: mocked |

## Reused vs newly implemented

Reused: everything in the first table. In short, the boilerplate's agent loop, trust gate, adapters and tracing setup; the AgenticGenomics cases, corpus and scorer (verbatim); the RxSafeBench subset (verbatim); PharmCAT (unmodified image, plus a generated index of its definition files).

Newly implemented for GenomeCare:

| Component | Paths |
|---|---|
| Patient app (synthetic patient, findings, records, billing, "What is live" list) | `app/page.tsx`, `app/components/`, `app/api/genomecare/route.ts`, `lib/genomecare/data.ts` |
| Deterministic medication rules, evidence registry, wording guard, duplicate-charge rule | `lib/genomecare/rules.ts` |
| Simulated patient portal and pharmacy, with ten scenarios and per-case isolated state | `app/sim/**`, `lib/sim/store.ts` |
| Notte billing dispute workflow (login, read statement, authorization, file, verify) | `lib/genomecare/dispute.ts`, `app/api/genomecare/dispute/route.ts`, `scripts/gc-dispute.ts` |
| Notte record retrieval from the patient portal | `lib/genomecare/records.ts`, `app/api/genomecare/records/route.ts` |
| PharmCAT-in-smol runner and report parser | `smol/pharmcat.sh`, `lib/genomecare/pharmcat.ts`, `scripts/pharmcat-import.ts`, `tests/pharmcat.test.ts` |
| Benchmark runner, V1/V2/V3 agents, genotype parsing, deterministic genotype call from the PharmCAT definition index, guideline table reading | `scripts/gc-bench.ts`, `lib/genomecare/bench/{agent,data,genome,guideline}.ts`, `tests/gc-bench.test.ts` |
| PharmCAT definition index builder | `scripts/gc-build-allele-index.ts` |
| Scorer wrapper and its tests (the scoring functions themselves are upstream, called unchanged) | `bench/agx/score.py`, `bench/agx/test_score.py`, `bench/agx/CONTRACT.md` |
| smol benchmark wrapper and WSL sync | `smol/bench.sh`, `smol/sync-wsl.sh` |
| Improvement engine (trace evidence, proposal validation, executor, keep rule, traceroot evaluation uploads) | `lib/genomecare/improve/{engine,evidence,executor,rules,traceroot}.ts`, `scripts/gc-improve.ts`, `tests/gc-improve.test.ts` |
| Evaluation dashboard | `app/eval/**`, `app/api/eval/**` |
| Billing dispute benchmark (12 of our own cases, scored against the simulated pharmacy's recorded state) | `scripts/gc-dispute-eval.ts`, results in `evals/genomecare/dispute/` |
| Changes to boilerplate files | `proxy.ts` (lets `/sim` through the token gate), `lib/adapters/photon.ts` (reworked against the Photon docs and the live project) and `lib/adapters/primitive.ts` (reworked against the Primitive docs; its header says "Not run against a live key yet") |

Not done, stated so nobody assumes otherwise: the GenomeCare billing engine has not been run against Personal Agent Bench tasks. That bench's sites live on a private Docker network that a Notte cloud browser cannot reach. The earlier Personal Agent Bench work in `bench/` (three rounds with `codex` and `openai/gpt-6.2-astra`, 10/14 trusted each round per `bench/loop-scores.txt`, so no measured gain from that loop) is a separate piece of work and is not a GenomeCare result.
