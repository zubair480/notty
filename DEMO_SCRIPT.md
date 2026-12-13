# GenomeCare: three-minute demo script

Numbers as of 2026-12-13T21:19Z (last read of `evals/genomecare/`). Every number below names its file. If a file has changed since, read the new value from the file, not from this page.

Steps marked **[pending: ...]** have no supporting result yet. Do not claim them.

## Before you go on stage

1. App running (`npm run dev`), tunnel up, and the tunnel URL in `.data/public-url.txt` (see `docs/REPRODUCE.md`, steps 3 and 4).
2. Reset the simulated pharmacy so the duplicate charge is open again: `curl -X DELETE <app URL>/sim/api/state`.
3. In the app's Records section, click **Disconnect patient portal** if it shows "Connected", so the connection can be shown live.
4. Tabs open, in this order: (a) a terminal or editor showing `evals/pharmcat-smol-run.txt`, (b) the patient app at `/` on the welcome screen, (c) `/eval`, (d) traceroot, signed in.
5. Phone unlocked on the iMessage conversation with the agent's line. That conversation must already exist: the line cannot text first.
6. Check `/eval` still shows experiment `exp-005` as KEEP. If newer experiments have landed, use the newest record's numbers.

## Things you must not say

- Not "it is safe", not "you should stop or switch". The app flags items for professional review.
- Not "real patient", "real pharmacy" or "real refund". The patient is synthetic and both sites are simulated.
- Not "on-device" or "private by design". The microVM isolates the workload; browser, model and traces are cloud services.
- Not "V3 beats the baseline". V3 scored 0.8417 and the plain model scored 0.8333 on 20 dev cases, one run each, and two runs of the same strategy have differed by 0.025. Say "improved over our own V2" only.
- Not "validated on held-out cases". The held-out split has not been run.
- Not "the loop wrote the fix". The loop chose to switch on a lookup that a developer built.

## Script

| Time | On screen | Do | Say (one sentence) |
|---|---|---|---|
| 0:00-0:20 | `evals/pharmcat-smol-run.txt` | Point at the `smolvm machine run` line, then at "guest network probe: blocked" and "exit 0 after 21.5s". | "The genome is processed by the official PharmCAT 3.3.0 image, unmodified, inside a smol microVM with no network: 21.5 seconds, and the guest proves it cannot reach the internet." |
| 0:20-0:40 | Patient app, welcome screen | Click **Load synthetic patient**. Scroll to Records, click **Connect patient portal**. Steps appear as the cloud browser signs in. | "A real Notte cloud browser signs in to the patient portal, which is a simulated site we serve, and reads the medication and lab tables." |
| 0:40-0:55 | Records: Genetic results table | Point at CYP2C19 `*2/*2`, Poor Metabolizer, and at CYP2D6 "Not called". Read the note under the table. | "PharmCAT called 19 of 23 genes from the example file; CYP2C19 is a poor metabolizer, and CYP2D6 cannot be called from a VCF, which we show rather than hide." |
| 0:55-1:15 | Overview: "For your care team to review" and "Missing information" | Open the clopidogrel finding, expand its sources (CPIC guideline, FDA label). Point at the metoprolol and atorvastatin gaps and at aspirin "Not checked". | "Fixed rules, not a model, flag clopidogrel with this genotype and the omeprazole combination for professional review, each with a cited source, and say plainly what could not be checked." |
| 1:15-1:25 | Billing: "Possible duplicate charge" | Point at CH-9001 and CH-9006: same prescription RX-448201, same date, $38.40 each. | "The same prescription was charged twice on the same day, $38.40 each." |
| 1:25-1:40 | Billing | Click **Have the agent check my pharmacy bill**. The live browser view opens; the run pauses at "Authorize a dispute". Hold up the phone: the same request has arrived by iMessage. Click **Authorize** in the app. | "The agent stops and asks me, in the app and by iMessage, and one authorization allows exactly one submit click." |
| 1:40-2:00 | Live browser view, then the result card | Watch the form get filled and submitted. Point at **Dispute reference** `DSP-` plus six digits, and at the outcome. | "It files the dispute on the simulated pharmacy site and only reports success after reading the confirmation and reference back from the page." |
| 2:00-2:10 | Result card, then traceroot | Click the **traceroot trace** link on the result card. Show the span list: browser steps, the permission step, the validation step. | "Every step is a traceroot span, with credentials and patient identifiers kept out." |
| 2:10-2:25 | `/eval`, **Failed cases** | Pick `cyp2c19_cital_um` in run `dev-v2-smol`: A1 0, A2 0, checks `A1_phenotype_wrong`, `A2_direction_wrong`. | "On the public AgenticGenomics benchmark our own pipeline got this case wrong: it misread the genotype, and the official scorer says so." |
| 2:25-2:35 | `/eval`, **Journey**, experiment `exp-005` | Point at Observation, Hypothesis, Proposed change: `genomeLookup` from `off` to `pharmcat_definitions`. | "The improvement agent read the failed traces back from traceroot and proposed one change: call the phenotype deterministically from PharmCAT's allele definitions." |
| 2:35-2:45 | Same card, "Where it ran"; then "Latest smol machine" | Point at `smol-microvm`, machine `gcbench-exp-005-dev`, 39.1 s, machine deleted. | "The experiment ran in a fresh smol microVM with an egress allow-list and placeholder credentials, and the machine was deleted afterwards." |
| 2:45-3:00 | Same card: decision, before and after, safety check | Point at KEEP, 0.7083 to 0.8417, critical misses 1 to 1. Then point at `exp-003`: REJECT, +0.0083. | "A fixed rule in code, not the model, kept it: dev score 0.71 to 0.84 with no new safety misses, and it rejected the previous idea for gaining less than one point; it still misses the one lethal-class dev case, and held-out is not run yet." |

## Where each number comes from

| Claim | Value | File |
|---|---|---|
| PharmCAT run time, network, versions | 21.5 s; guest network probe "blocked"; smolvm 1.41.1; `pgkb/pharmcat:3.3.0`; 2 CPUs, 4096 MiB | `evals/pharmcat-smol-run.txt` |
| Genes | 23 reported, 19 called; CYP2C19 `*2/*2` Poor Metabolizer; CYP2D6 not called | `evals/pharmcat-smol-run.txt` |
| Records retrieval | 5 medications, 4 lab results, 6.9 s, trace `417e80d45e07b9772133907cda4b894a` | `.data/records.json` on the demo machine (not committed; rewritten each time the portal is connected) |
| Findings shown | 2 for review (clopidogrel with CYP2C19; omeprazole with clopidogrel), 2 gaps (metoprolol CYP2D6; atorvastatin ALT), aspirin not checked | Follows from `lib/genomecare/rules.ts` and the data above. Confirm on screen in rehearsal. |
| Duplicate charge | CH-9001 and CH-9006, RX-448201, 2026-12-10, $38.40 | `lib/genomecare/data.ts` |
| Failed case | `cyp2c19_cital_um`: A1 0, A2 0 in `dev-v2-smol`; passes in `exp-005-dev` | `evals/genomecare/agx/dev-v2-smol.scored.json`, `exp-005-dev.scored.json` |
| Experiment `exp-005` | `genomeLookup` off to `pharmcat_definitions`; tier_a 0.7083 to 0.8417 (+0.1333); A1 0.70 to 1.00; A2 0.475 to 0.575; A3 0.95 to 0.95; critical misses 1 to 1; false positives 1 to 1; KEEP | `evals/genomecare/experiments/exp-005.json` |
| Where `exp-005` ran | `smol-microvm`, `gcbench-exp-005-dev`, `node:24-alpine`, 39.1 s (boot 1.8, install 28.3, runner 8.1), allow-list of 3 hosts, `machineDeleted: true` | `evals/genomecare/agx/exp-005-dev.env.json` |
| Experiment `exp-003` | `twoStep` false to true; tier_a 0.7083 to 0.7167 (+0.0083); REJECT; also in a microVM | `evals/genomecare/experiments/exp-003.json` |
| Traces read back | 8 of 8 from traceroot | `traceEvidence` in `exp-005.json` |
| V1 plain-model baseline on dev | tier_a 0.8333, 0 critical misses, 3 false positives | `evals/genomecare/agx/dev-v1-smol.scored.json` |
| Model | `gpt-5.4-mini` | every `*.jsonl.meta.json` |

## Pending: do not claim

- **[pending: a dispute authorized by iMessage reply]** The approval request reaches iMessage (a live, unmocked send is recorded in `.data/db.json`). No dispute run approved by replying "yes <id>" is recorded yet. On stage, authorize in the app. Only reply by iMessage if you have rehearsed it today.
- **[pending: held-out result]** No run covers the 90 held-out cases. Say "dev split" every time you quote a score.
- **[pending: repeated runs]** One run per configuration. Do not describe 0.8417 against 0.8333 as a win over the plain model.
- **[pending: statement re-check in the live app]** The live app runs the baseline dispute strategy, which verifies the confirmation page and reference but does not go back to the statement afterwards (no `.data/strategy.json`). The strategy that does was measured only in the dispute benchmark.
- **[pending: RxSafeBench]** Prepared, not run. Do not mention a score.
- **[pending: traceroot labels]** The KEEP/REJECT label call returns 404. Do not say the trace is labelled.

## Fallback lines (about 20 seconds each)

Use these if a live step fails. Each points to something recorded.

- **Tunnel down, or the cloud browser cannot reach the simulated sites** (both Notte steps fail at the first page load):
  "The cloud browser reaches our simulated sites through a temporary tunnel, and that tunnel has dropped, so here is the same workflow as recorded. In `evals/genomecare/dispute/dispute-dev-v2.json`, case `duplicate-charge`: dispute DSP-994280 filed for charge CH-9006, $38.40, checked against what the pharmacy recorded, trace `e010cab7ffff70193dc7d2446ee25159`." Then open that trace in traceroot and continue at 2:00.

- **Notte slow on the portal connection** (no steps after about 15 seconds):
  "The browser session is slow to start, so I will move on; the last retrieval took 6.9 seconds for 5 medications and 4 lab results, and until it connects the app says on screen that it is showing the synthetic record directly." The app shows "Not connected: showing the synthetic record directly" and the findings are the same. Continue at 0:40.

- **Notte slow on the dispute** (stuck on "Starting a cloud browser…"):
  "While that session starts: we ran this workflow 12 times as a benchmark against isolated copies of the simulated pharmacy. The improved strategy was trusted on 6 of 6 dev and 6 of 6 held-out cases, against 3 of 6 and 3 of 6 for the baseline, with zero unauthorized actions; that improvement was written by a person from the failure traces, not by the loop." Source: `evals/genomecare/dispute/*.json`. Show the **Admin** section of `/eval`.

- **Approval does not reach iMessage:**
  "The message has not arrived, so I will authorize in the app; it is the same approval record either way, and nothing is submitted without it." Click **Authorize**.

- **traceroot will not load:**
  "traceroot is not loading, so here is the trace id on the result card; the improvement engine read 8 of 8 failed-case traces back from the same API, which is recorded in the experiment file." Show `traceEvidence` in `evals/genomecare/experiments/exp-005.json`.

- **`/eval` will not load:**
  "The dashboard only renders files, so here is the file." Open `evals/genomecare/experiments/exp-005.json` and read `proposedChange`, `previous.official.tier_a`, `next.official.tier_a`, `decision` and `environment`.

- **Someone asks to see the microVM live:**
  In WSL: `./smol/pharmcat.sh ~/genomecare-work/vcf/pharmcat.example2.vcf .data/pharmcat`. It takes about 20 seconds once the image is cached. If `smolvm` fails, show `evals/pharmcat-smol-run.txt` again; there is no fallback runtime, by design.

## If asked

- "Is this better than just asking the model?" On dev, about the same tier_a (0.8417 against 0.8333), with fewer false positives (1 against 3) and one more critical miss (1 against 0). One run each. Not established.
- "What did the loop actually change?" One setting out of six in a small strategy JSON. Earlier it tried `recommendationSource` (rejected, local run) and `twoStep` (rejected); the validator also refused a repeat of the rejected change. Two attempts did not produce a valid measurement and are filed under `evals/genomecare/experiments/failed/`.
- "Is any of this real patient data?" No. See `LIMITATIONS.md`.
