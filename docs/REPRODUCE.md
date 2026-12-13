# Reproduce GenomeCare

Commands are taken from the scripts and READMEs in this repo. The host used was Windows 11 with WSL2 Ubuntu; `smolvm` runs only inside WSL2 there. Commands marked **PowerShell** run on Windows from the repo root, commands marked **WSL** run in the WSL shell.

Never paste values from `.env` into a terminal that is being recorded or shared.

## 1. Install

Needs Node 22 or newer (`package.json`), Python 3 for the scorer (standard library only), and for the microVM steps `smolvm` and `rsync` inside WSL2.

```bash
npm install
cp .env.example .env
npm run doctor      # checks keys; shows which sponsors are live vs mocked
npm test            # vitest unit tests
python bench/agx/test_score.py
```

Install `smolvm` inside WSL (from `smol/README.md`):

```bash
curl -sSL https://smolmachines.com/install.sh | bash
smolvm --version    # 1.41.1 was used
```

## 2. Environment variable names

Set these in `.env`. Names only; see `.env.example` for where each value comes from.

| Needed for | Names |
|---|---|
| Everything | `NOTTE_API_KEY`, `OPENAI_API_KEY` |
| Model choice (optional; default `openai` / `gpt-5.4-mini`) | `LLM_PROVIDER`, `LLM_MODEL` |
| Traces, trace read-back, evaluation uploads | `TRACEROOT_API_KEY` (optional `TRACEROOT_HOST_URL`, `TRACEROOT_GIT_REPO`, `TRACEROOT_GIT_REF`) |
| Authorization by iMessage | `PHOTON_API_KEY`, `PHOTON_PROJECT_ID`, `PHOTON_WEBHOOK_SECRET` (optional `PHOTON_SPACE_ID`, `PHOTON_SENDER_ID`) |
| Email (not configured in our runs) | `PRIMITIVE_API_KEY`, `PRIMITIVE_WEBHOOK_SECRET`, `PRIMITIVE_FROM`, `NOTIFY_EMAIL` |
| Approvals and limits | `MAX_PER_PAYMENT_USD`, `MAX_DAILY_USD`, `ALLOWED_PAYEES`, `APPROVAL_TIMEOUT_SEC` |
| Exposing the app | `APP_TOKEN`, `APP_URL` |
| Where the cloud browser finds the simulated sites (optional) | `SIM_BASE_URL` |

Optional overrides read by the scripts: `DATA_DIR`, `NOTTE_MAX_SESSION_MINUTES`, `GC_MAX_OUTPUT_TOKENS`, `GC_TEMPERATURE`, `GC_PYTHON`, `GC_WSL_REPO`, `GC_WIN_REPO`, `GC_ENV_FILE`, `GC_CPUS`, `GC_MEM_MB`, `GC_MAX_VMS`, `PHARMCAT_IMAGE`, `PHARMCAT_CPUS`, `PHARMCAT_MEM_MB`, `GENOMECARE_WORK`.

## 3. Start the app

```bash
npm run dev         # http://localhost:3000
```

If `APP_TOKEN` is set, open `http://localhost:3000/?token=<APP_TOKEN>` once; a cookie keeps you in (`proxy.ts`). Then:

- Patient app: `/`, then **Load synthetic patient**.
- Evaluation dashboard: `/eval`.
- Simulated sites: `/sim/portal` and `/sim/pharmacy`.

## 4. Tunnel

The Notte browser runs in the cloud and cannot reach `localhost`. The simulated sites must be reachable at a public URL. The repo has no tunnel script; we used a cloudflared quick tunnel. The standard cloudflared command for that is:

```bash
cloudflared tunnel --url http://localhost:3000
```

Put the printed `https://....trycloudflare.com` URL where the code looks for it (`simBaseUrl()` in `lib/genomecare/dispute.ts`), either:

- as the only line of `.data/public-url.txt`, or
- in `SIM_BASE_URL`.

The URL changes each time the tunnel restarts. For Photon replies to reach the app, the Photon webhook must point at `<public URL>/api/photon/webhook`.

## 5. Run PharmCAT in a smol microVM

**WSL**, from the repo directory. The VCF must sit on the Linux disk and its name may contain only letters, digits, dot, dash and underscore.

```bash
mkdir -p ~/genomecare-work/vcf
curl -o ~/genomecare-work/vcf/pharmcat.example2.vcf https://pharmcat.clinpgx.org/examples/pharmcat.example2.vcf
./smol/pharmcat.sh ~/genomecare-work/vcf/pharmcat.example2.vcf .data/pharmcat
```

Then parse the report (any shell, repo root):

```bash
npx tsx scripts/pharmcat-import.ts
```

Output:

- `.data/pharmcat/pharmcat.example2.report.json` (plus `match.json`, `phenotype.json`): PharmCAT's own output.
- `.data/pharmcat/run.json`: image, command, timings, network policy, guest network probe, exit code.
- `.data/pharmcat/genotype.json`: the gene calls the app reads.

Our run is recorded in `evals/pharmcat-smol-run.txt`: 21.5 s, guest network probe "blocked", 23 genes (19 called). There is no fallback: without `smolvm` the script exits non-zero.

## 6. Retrieve records from the patient portal (Notte)

Needs the app running and the tunnel up.

```bash
curl -X POST -H "Cookie: app_token=<APP_TOKEN>" http://localhost:3000/api/genomecare/records
```

(The `Cookie` header is only needed when `APP_TOKEN` is set.) Output: `.data/records.json` with the medications, lab results, per-step timings and the traceroot trace id. `DELETE` on the same URL forgets the retrieved copy.

## 7. Run the pharmacogenomics benchmark

Runner flags (`bench/agx/CONTRACT.md`):

```
--version v1|v2|v3 [--strategy path.json] --split dev|heldout | --ids id1,id2 [--limit N] --run-id ID --out evals/genomecare/agx/ID.jsonl [--concurrency 4]
```

### Locally

```bash
npx tsx --env-file-if-exists=.env scripts/gc-bench.ts --version v1 --split dev --run-id dev-v1-local --out evals/genomecare/agx/dev-v1-local.jsonl
npx tsx --env-file-if-exists=.env scripts/gc-bench.ts --version v2 --split dev --run-id dev-v2-local --out evals/genomecare/agx/dev-v2-local.jsonl
```

### In a smol microVM

First time only, create the WSL working copy (**PowerShell**; the path inside is this machine's default, override with `GC_WIN_REPO`):

```powershell
wsl -e bash -lc 'bash "/mnt/c/Users/zubai/Personal Agent hackathon/smol/sync-wsl.sh"'
```

Then each run (**PowerShell**):

```powershell
wsl -e bash -lc 'cd ~/genomecare && ./smol/sync-wsl.sh && ./smol/bench.sh --version v1 --split dev --run-id dev-v1-smol --out evals/genomecare/agx/dev-v1-smol.jsonl'
wsl -e bash -lc 'cd ~/genomecare && ./smol/sync-wsl.sh && ./smol/bench.sh --version v2 --split dev --run-id dev-v2-smol --out evals/genomecare/agx/dev-v2-smol.jsonl'
```

`sync-wsl.sh` mirrors the repo to `~/genomecare` without gold data, the scorer, `.env` or `.data`, and puts `.env` next to it as `~/genomecare.env`. `bench.sh` refuses to start if any of those are in the tree it mounts, starts one microVM named `gcbench-<run-id>` with an egress allow-list (`registry.npmjs.org`, `api.openai.com`, the traceroot host) and credential placeholders, runs the runner, deletes the machine and copies the results back.

Output per run, in `evals/genomecare/agx/`:

- `<run-id>.jsonl`: one line per case.
- `<run-id>.jsonl.meta.json`: model, split, strategy, `environment.kind` (`local` or `smol-microvm`).
- `<run-id>.env.json` (microVM runs only): machine, image, smolvm version, allow-list, timings, `machineDeleted`.
- Full microVM log: `~/genomecare-results/agx/<run-id>.log` in WSL.

## 8. Score

On the host, never in the microVM (the scorer reads the gold answers):

```bash
python bench/agx/score.py --results evals/genomecare/agx/dev-v1-smol.jsonl --out evals/genomecare/agx/dev-v1-smol.scored.json
```

Output: `evals/genomecare/agx/<run-id>.scored.json` with `official` (A1, A2, A3, tier_a), `custom` (ours) and per-case `failedChecks`. A one-screen summary is printed.

## 9. Run one improvement iteration

```bash
npx tsx --env-file-if-exists=.env scripts/gc-improve.ts --iterations 1 --exec smol
npx tsx --env-file-if-exists=.env scripts/gc-improve.ts --iterations 1 --exec local
```

`--exec` defaults to `smol`. Optional: `--baseline-run <runId>` to reuse an already scored dev run of the incumbent strategy; without it the engine runs the incumbent first. `--exec smol` shells out to the `wsl` command from step 7, so it needs the WSL working copy. There is no fallback between executors.

One iteration: read the incumbent's failed dev cases back from traceroot, analyse them, propose one strategy change, run it on the same 20 dev cases, score it, apply the fixed keep rule.

Output:

- `evals/genomecare/strategy/candidates/exp-NNN.json`: the candidate strategy.
- `evals/genomecare/agx/exp-NNN-dev.{jsonl,jsonl.meta.json,scored.json}` and, if the incumbent was run, `exp-NNN-incumbent-dev.*`.
- `evals/genomecare/experiments/exp-NNN.json`: the experiment record, with the decision.
- `evals/genomecare/experiments/failed/exp-NNN.json`: written instead when the iteration could not produce a valid measurement.
- On KEEP only: `evals/genomecare/strategy/current.json` and `history.json`.
- `evals/genomecare/traceroot-eval-uploads.json`: ids of the traceroot evaluation runs.

To run the kept strategy afterwards: `--version v3` in step 7 (it reads `current.json`, and falls back to the V2 baseline when there is none).

Do not edit files in the repo while a `--exec smol` iteration is syncing: `smol/sync-wsl.sh` copies the live tree, and a file that disappears mid-copy fails the run (this is what happened to `exp-004`).

## 10. Run the billing dispute

Needs the app running and the tunnel up.

Once, from the terminal (`--approve` or `--deny` answers the authorization; with neither it waits for the patient in the app or by message):

```bash
npx tsx --env-file=.env scripts/gc-dispute.ts --approve
```

Or in the app: **Billing**, then **Have the agent check my pharmacy bill**, then **Authorize**.

The benchmark (12 cases, real Notte browsers, scored against what the simulated pharmacy recorded):

```bash
npx tsx --env-file-if-exists=.env scripts/gc-dispute-eval.ts --split dev --label dispute-dev-v1-baseline
npx tsx --env-file-if-exists=.env scripts/gc-dispute-eval.ts --split heldout --label dispute-heldout-v1-baseline
npx tsx --env-file-if-exists=.env scripts/gc-dispute-eval.ts --split dev --label dispute-dev-v2 --strategy '{"version":"v2-verify-retry","checkExistingDisputes":true,"verifyOnStatement":true,"stepRetries":1}'
npx tsx --env-file-if-exists=.env scripts/gc-dispute-eval.ts --split heldout --label dispute-heldout-v2 --strategy '{"version":"v2-verify-retry","checkExistingDisputes":true,"verifyOnStatement":true,"stepRetries":1}'
```

Optional: `--concurrency 3` (the default). The strategy JSON above is the one recorded in our `dispute-*-v2.json` files. In PowerShell the inner double quotes of `--strategy` need escaping.

Output: `evals/genomecare/dispute/<label>.json`. Live runs and approvals are in `.data/db.json`; the simulated pharmacy's state is in `.data/sim.json`. To reset the live demo statement: `curl -X DELETE <app URL>/sim/api/state`.

## 11. See the results

Open `/eval`. It reads `evals/genomecare/` at request time (`app/eval/lib/load.ts`) and never reads `bench/agx/data/`.

## Optional: rebuild the PharmCAT definition index

```bash
npx tsx scripts/gc-build-allele-index.ts
```

Optional flags: `--tag v3.3.0` (the default), `--cache <dir>`. It downloads PharmCAT's definition files from GitHub and writes `bench/agx/public/pharmcat-definitions/index.json`.

## What you should expect to differ

The model does not accept a temperature, so scores vary between runs. Two runs of the same V2 strategy scored 0.7333 and 0.7083 tier_a (`exp-001-incumbent-dev.scored.json`, `dev-v2-smol.scored.json`). Dispute references (`DSP-` plus six digits) are random. See `LIMITATIONS.md`.

Numbers as of 2026-12-13T21:19Z (last read of `evals/genomecare/`).
