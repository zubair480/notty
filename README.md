# GenomeCare

**A personal health agent that lives in iMessage. It knows your genes, your medications and your lab results, checks them against each other using clinical guidelines, and then does the follow-up for you: messaging your doctor, reading your patient portal, disputing a wrong bill. Always with your yes.**

Built for the Personal Agents Hackathon on **Photon**, **Notte**, **smol machines**, **traceroot** and **OpenAI**.

| | |
|---|---|
| **Works end to end** | Text "check my meds" and get an answer, a picture card and an offer to message your doctor. Reply YES and it is sent, with a reference number. |
| **Improves itself** | A trace-driven loop took the agent from **0.74 to 0.89** on 90 held-out benchmark cases, repeated six times. |
| **Built to be trusted** | Nothing is sent or filed without approval. Medical facts come from guideline tables, not from the model. Every step is traced. |
| **Evidence in the repo** | 3,005 traced benchmark cases, 17 scored experiments, 227 passing tests, all result files committed under [`evals/`](evals/genomecare). |

---

## The problem

The same pill that helps one person can harm the next, and a gene often decides which.

- Medication harm causes more than **1.5 million** US emergency visits a year.
- About **99%** of people carry at least one gene variant that changes how a common drug should be prescribed.
- The information usually exists in a lab report nobody reads, disconnected from the pills the person actually takes.

## What GenomeCare does

You text it. There is no new app to learn.

| You text | GenomeCare does |
|---|---|
| **Process my genome** | Reads the genome file with PharmCAT inside a sealed microVM and reports how you process certain drugs |
| **Check my meds** | Signs in to your patient portal, reads your medications and labs, and checks each one against your genes using CPIC and FDA guidance |
| **Ask my doctor** | Drafts a review request, shows it to you, and on YES sends it through the portal and returns the reference number |
| **Check my bill** | Signs in to your pharmacy account, finds the duplicate charge, and on YES files the dispute and confirms it on the statement |
| **Show my labs / genes / prescriptions** | Sends a picture card drawn from your records |
| Any health question, or a photo of food | Answers in a line or two using your own records, with a card when a picture is clearer |

A real exchange from the demo:

> **You:** Check my meds
> **GenomeCare:** Checked your 5 medications. Ask your doctor about Clopidogrel. Your genes may affect how well it works. Could not fully check Metoprolol, Atorvastatin. Keep taking everything as prescribed. Reply DOCTOR and I will ask your cardiologist.
> **You:** DOCTOR
> **GenomeCare:** Here is the message I will send. Send it? Reply YES.
> **You:** YES
> **GenomeCare:** Sent. Reference MSG-589977.

---

## How every sponsor is used

Each sponsor carries a part of the product that would not work without it.

### Photon: the entire user experience
The product **is** the iMessage thread.
- Inbound texts and photos, outbound replies, and **native image attachments** for picture cards.
- Approval happens in the thread: the agent asks, the person replies YES or NO from their phone.
- iPhone photos (HEIC) are converted and read, so "can I eat this?" works with a picture.
- Code: [`lib/adapters/photon.ts`](lib/adapters/photon.ts), [`lib/genomecare/phone.ts`](lib/genomecare/phone.ts), [`lib/genomecare/assistant.ts`](lib/genomecare/assistant.ts)

### Notte: the agent's hands
A Notte cloud browser does the real work on the web, step by step and visibly.
- **Records:** signs in to the patient portal and reads the medication and lab tables (5 medications and 4 labs in 6.9 seconds).
- **Doctor message:** 11 browser steps, including choosing the recipient, writing the message, pausing for approval, sending, and reading back the confirmation.
- **Billing dispute:** 15 steps, including reading every charge, checking for open disputes, finding the duplicate, pausing for approval, filing, and re-opening the statement to verify.
- The live console embeds the Notte session so you watch the browser being driven.
- Code: [`lib/genomecare/records.ts`](lib/genomecare/records.ts), [`lib/genomecare/followup.ts`](lib/genomecare/followup.ts), [`lib/genomecare/dispute.ts`](lib/genomecare/dispute.ts)

### smol machines: where sensitive work happens
Three separate jobs run inside smol microVMs with **no guest network**.
- **Genome analysis:** PharmCAT 3.3.0 runs unmodified in a microVM. The genome file never leaves the box. 19 of 23 genes read on the demo file.
- **Picture cards:** every card is rendered by a headless browser inside a microVM, then checked against the source records before it is sent. A warm microVM keeps this to about 5 seconds end to end.
- **Benchmark runs:** the improvement loop runs its benchmark cases inside microVMs, with the held-out answers never mounted.
- Code: [`smol/pharmcat.sh`](smol/pharmcat.sh), [`smol/render-warm.sh`](smol/render-warm.sh), [`smol/bench.sh`](smol/bench.sh), [`lib/genomecare/visual/render.ts`](lib/genomecare/visual/render.ts)

### traceroot: the agent's memory of its own work
Tracing is not an afterthought here. It is the input to self-improvement.
- Every stage is a span: `genome_processing`, `clinical_retrieval`, `medication_check`, `browser_execution`, `evidence_verification`, `safety_validation`, `benchmark_evaluation`, `failure_analysis`, `improvement_hypothesis`, `experiment_execution`, `keep_or_reject`.
- The improvement loop **reads failed traces back** through the traceroot API to find which stage went wrong.
- **3,005 benchmark case traces** recorded, plus the live app's traces. Every task in the live console links to its trace.
- Traces carry no genome, credentials or patient identifiers.
- Code: [`lib/tracing.ts`](lib/tracing.ts), [`lib/genomecare/improve/traceroot.ts`](lib/genomecare/improve/traceroot.ts), [`lib/genomecare/improve/evidence.ts`](lib/genomecare/improve/evidence.ts)

### OpenAI: language, inside guard rails
`gpt-5.4-mini` understands requests, writes short answers, reads food photos and composes picture cards. It is never the source of medical fact: gene results come from PharmCAT's tables and recommendations come from guideline rows.

---

## Self-improvement, with evidence

The agent is tested on **[AgenticGenomics](bench/agx)**, a public pharmacogenomics benchmark: 110 gene-and-drug cases across 21 genes, marked by its official scorer. We split it once: **20 cases to learn from, 90 held out**.

**The loop**

1. Run the practice cases in microVMs, tracing every step.
2. Read the traces of the failed cases back from traceroot.
3. Propose one change.
4. Re-run with and without the change, four runs each.
5. A fixed rule in code decides. The model does not get a vote.

**The rule** ([`lib/genomecare/improve/rules.ts`](lib/genomecare/improve/rules.ts)): keep a change only if the score rises by more than 0.01 **and** missed dangerous cases do not increase **and** false alarms do not increase.

**What it found.** 17 experiments were scored. 15 were rejected. 2 were kept, and both replaced a model guess with a lookup:

| Kept change | What the trace showed | Practice score without it | With it |
|---|---|---|---|
| Look the gene result up in PharmCAT's tables | The model was misreading genotypes | 0.775 | 0.923 |
| State the guideline's own action in fixed words | The right guideline row was found, then reworded loosely | 0.829 | 0.923 |

Each kept change was removed again and re-measured. The score dropped every time.

**Held-out results: 90 cases the loop never studied, six runs per agent**

| Agent | Mean score | Range across runs | False "avoid" calls | Dangerous cases missed, per run (of 13) |
|---|---|---|---|---|
| **GenomeCare pipeline, now** | **0.887** | 0.883 to 0.893 | **2.7** | 2, 2, 2, 2, 2, 2 |
| Plain `gpt-5.4-mini` | 0.847 | 0.819 to 0.872 | 9.0 | 1, 3, 3, 2, 3, 0 |
| GenomeCare pipeline, first version | 0.741 | 0.713 to 0.757 | 5.0 | 6, 6, 6, 6, 5, 7 |

- The current pipeline scored above the plain model in **all six** repeats.
- It raises **70% fewer** false alarms than the plain model.
- It is **consistent**: the same result on the dangerous cases in every run.
- Against its own first version: **0.74 to 0.89**, and dangerous cases caught rose from 7 of 13 to 11 of 13.

Full record, with a failing trace and a passing trace for each kept change: [`evals/genomecare/journey.md`](evals/genomecare/journey.md). Every experiment, kept or rejected: [`evals/genomecare/experiments/`](evals/genomecare/experiments).

**See it live.** The live console has a **Before / after learning** button that answers one practice case twice, as the agent was first built and as it is now, marks both with the official scorer, and links both traces.

```bash
npx tsx --env-file-if-exists=.env scripts/gc-improve.ts --demo
```

**The browser workflows are evaluated too.** Across six billing scenarios (duplicate, legitimate, already disputed, flaky site, silent failure and variants), the dispute workflow went from 3 of 6 to **6 of 6** completed correctly, on both the practice and held-out scenario sets, with zero unauthorized actions. Results: [`evals/genomecare/dispute/`](evals/genomecare/dispute).

---

## Built to be trusted

| Guarantee | How it is enforced |
|---|---|
| Never tells you to stop, start or change a medication | Every answer passes a wording guard; a failing answer is rewritten once, then replaced with "ask your doctor or pharmacist" ([`lib/genomecare/buddy.ts`](lib/genomecare/buddy.ts)) |
| Never diagnoses, never calls a drug "safe" | Same guard, covered by 24 dedicated tests |
| Emergencies do not wait for a model | Chest pain, bleeding, fainting, dizziness or self-harm get a fixed 911 / 988 reply before anything else runs |
| Nothing is sent or filed without approval | Doctor messages and disputes pause for an explicit YES; spend is capped and payees are allow-listed ([`lib/trust/approvals.ts`](lib/trust/approvals.ts)) |
| Medical facts come from guidelines | A fixed rule set with a CPIC and FDA evidence registry ([`lib/genomecare/rules.ts`](lib/genomecare/rules.ts)) |
| Pictures match the records | Each card's rendered text is read back and compared with the source records; a mismatch blocks the send ([`lib/genomecare/visual/cards.ts`](lib/genomecare/visual/cards.ts)) |
| Sensitive data stays contained | Genome work runs in a microVM with no network; cards are never placed at a public URL; traces carry no genome or identifiers |
| Held-out answers stay held out | Benchmark answers are never read by agent code or mounted into a microVM |

---

## The live console

`/live` shows the whole system working in one screen:

- **Left:** the conversation, exactly as it appears on the phone, including picture cards.
- **Middle:** the Notte browser or the smol sandbox, live, as the agent works.
- **Right:** the trace, one line per step, with a link to open each task in traceroot.

One button runs the full walkthrough (genome, records, medication check, doctor, pharmacy bill), pausing for YES before anything is sent or filed.

## Architecture

```mermaid
flowchart LR
  phone([iPhone · iMessage]) <--> photon[Photon]
  photon <--> agent[GenomeCare agent<br/>safety check · intent · rules · approvals]
  console[Live console /live] <--> agent
  agent --> openai[OpenAI<br/>language only]
  agent --> notte[Notte cloud browser]
  notte --> sites[Patient portal · Pharmacy]
  agent --> smol[smol microVMs · no network]
  smol --> pharmcat[PharmCAT 3.3.0<br/>genome]
  smol --> cards[Picture cards<br/>render + verify]
  smol --> bench[Benchmark cases]
  agent -. spans .-> tr[traceroot]
  bench -. spans .-> tr
  tr -. failed traces .-> loop[Improvement loop<br/>model proposes · code decides]
  loop --> bench
```

## Run it

Needs Node 22+, Python 3 (for the benchmark scorer), and `smolvm` for the microVM steps.

```bash
npm install
cp .env.example .env     # add your keys
npm run doctor           # shows which integrations are live
npm test                 # unit tests
npm run dev              # http://localhost:3000
```

Then open:

| Page | What it is |
|---|---|
| `/` | Setup, and everything the agent knows about you |
| `/live` | The live console and one-click walkthrough |
| `/eval` | The evaluation dashboard, built from the files in `evals/` |
| `/sim/portal`, `/sim/pharmacy` | The demo patient portal and pharmacy |

Useful commands:

```bash
npx tsx --env-file-if-exists=.env scripts/gc-bench.ts      # run the benchmark
npx tsx --env-file-if-exists=.env scripts/gc-improve.ts    # run the improvement loop
npx tsx --env-file-if-exists=.env scripts/gc-cards.ts      # render every picture card
npx tsx --env-file-if-exists=.env scripts/gc-dispute-eval.ts  # evaluate the billing workflow
```

Exact reproduction steps, including the microVM setup: [`docs/REPRODUCE.md`](docs/REPRODUCE.md).

## Repository map

| Path | Contents |
|---|---|
| [`lib/genomecare/`](lib/genomecare) | The agent: assistant, health buddy, rules, browser workflows, genome run |
| [`lib/genomecare/visual/`](lib/genomecare/visual) | Picture cards: templates, sandbox rendering, picture-versus-records check |
| [`lib/genomecare/bench/`](lib/genomecare/bench), [`lib/genomecare/improve/`](lib/genomecare/improve) | Benchmark runner and the trace-driven improvement engine |
| [`app/live/`](app/live), [`app/eval/`](app/eval) | Live console and evaluation dashboard |
| [`smol/`](smol) | microVM scripts for PharmCAT, card rendering and benchmark runs |
| [`evals/genomecare/`](evals/genomecare) | Every result file: runs, experiments, ablations, the journey |
| [`bench/agx/`](bench/agx) | The AgenticGenomics benchmark and scorer wrapper |
| [`pitch/`](pitch) | The presentation |
| [`tests/`](tests) | Unit tests |

## Demo environment

The demonstration uses a synthetic patient and a demo patient portal and pharmacy that this app serves, so that every action can be shown safely and repeated. Payments are simulated. The iMessage delivery, the cloud browser sessions, the microVM runs, the traces and the benchmark scores are all real and reproducible from this repository.

GenomeCare supports informed conversations with a care team. It does not replace a doctor or pharmacist.

## Credits

- **AgenticGenomics** benchmark by Manuel Corpas (MIT).
- **PharmCAT** by the Pharmacogenomics Knowledge Base team, run unmodified.
- **CPIC** guidelines and FDA labelling as the source of clinical rules.
- Full third-party list: [`ATTRIBUTION.md`](ATTRIBUTION.md). Scope notes: [`LIMITATIONS.md`](LIMITATIONS.md).
