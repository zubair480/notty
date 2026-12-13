# Run the agent inside a smol machine

[smol machines](https://smolmachines.com/docs) boots a microVM in under a second. Running the agent there gives you two things judges care about:

- **Isolation.** The agent's code runs in its own VM with an egress allowlist. It can reach the APIs it needs and nothing else.
- **Keys never enter the VM.** `smolvm --credential` gives the guest a placeholder; the host swaps in the real key only on HTTPS requests to the matching host. A prompt-injected agent can't leak what it never had.

## Setup (once)

```bash
curl -sSL https://smolmachines.com/install.sh | bash   # macOS (Apple Silicon) or Linux with /dev/kvm
smolvm --version
```

No Apple Silicon or KVM? smol also runs machines in its cloud; see the [docs](https://smolmachines.com/docs). (`run.sh` is only tested locally.)

## Run a chore

Connect the site first on your laptop (`npm run dev`, then "Open the site and log in"), then:

```bash
./smol/run.sh pay-electric-bill
```

What [`run.sh`](run.sh) does:

1. Reads `.env` on the host.
2. Starts an ephemeral `node:24-alpine` VM with:
   - `--allow-host` for npm, Notte, your LLM, and whichever sponsors you configured. Everything else is blocked.
   - `--credential` for every key: `NOTTE_API_KEY`, the LLM key, traceroot, Photon, Primitive.
   - The repo mounted **read-only** at `/src`, copied to `/app` without `.env`, `node_modules` or `.data`.
   - `.data` mounted read-write, so the run shows up in the web app and you can **approve the payment from your phone/laptop** while the agent waits inside the VM. In a terminal you can also answer `y/N` right there.
3. `npm ci`, then `tsx scripts/chore.ts <chore>`.
4. The VM is discarded on exit.

Check what the guest sees:

```bash
smolvm machine run --image node:24-alpine --allow-host api.notte.cc \
  --credential "NOTTE=NOTTE_API_KEY@api.notte.cc" -- sh -c 'echo $NOTTE_API_KEY'
# -> SMOL_PLACEHOLDER_...  (the real key stays on the host)
```

## From a coding agent

The smol MCP server lets Claude Code, Cursor and friends create and drive machines:

```bash
claude mcp add smol -- npx -y smolmachines-mcp
```

Tools include `smol_create`, `smol_exec`, `smol_checkpoint`, `smol_restore` and `smol_delete`. Checkpoint a machine right before the payment step and restore it to replay the end of a run on stage.

## GenomeCare benchmark in a microVM (Windows host, WSL2)

`smolvm` only runs inside WSL2 on this machine, so the benchmark runner (`scripts/gc-bench.ts`, see [`bench/agx/CONTRACT.md`](../bench/agx/CONTRACT.md)) is started from Windows with one line:

```powershell
wsl -e bash -lc 'cd ~/genomecare && ./smol/sync-wsl.sh && ./smol/bench.sh --version v1 --split dev --limit 5 --run-id p2-v1-smol --out evals/genomecare/agx/p2-v1-smol.jsonl'
```

First time only (the WSL copy does not exist yet):

```powershell
wsl -e bash -lc 'bash "/mnt/c/Users/zubai/Personal Agent hackathon/smol/sync-wsl.sh"'
```

[`sync-wsl.sh`](sync-wsl.sh) mirrors the Windows repo to `~/genomecare` on the WSL ext4 disk with rsync (about 1 s on re-run). Mounted data stays off `/mnt/c`: a db file was corrupted on a Windows-drive mount. The copy never contains `bench/agx/data`, `bench/agx/vendor`, `bench/agx/score.py`, `*.scored.json` (gold answers, scorer, gold-derived results), `.env*`, `.data`, `.git` or `node_modules`. `.env` goes to `~/genomecare.env` (mode 600), next to the copy and not inside it, because the whole copy is mounted into the VM.

[`bench.sh`](bench.sh) takes the same flags as `gc-bench.ts` and:

1. Exits non-zero if `smolvm` is missing or the VM cannot start. There is no Docker or local-process fallback.
2. Refuses to start if gold data, the scorer, a `.env` or a `*.scored.json` is in the tree it is about to mount, or if the tree is on a Windows drive.
3. Starts one microVM named `gcbench-<run-id>` (`node:24-alpine`, `--cpus 2 --mem 2048`; override with `GC_CPUS`, `GC_MEM_MB`). At most 2 `gcbench-*` machines run at once (`GC_MAX_VMS`).
   - Egress allow-list: `registry.npmjs.org`, `api.openai.com`, the traceroot host (`TRACEROOT_HOST_URL`, default `app.traceroot.ai`). Everything else fails to resolve.
   - `--credential` for `OPENAI_API_KEY` and `TRACEROOT_API_KEY`: the guest holds `SMOL_PLACEHOLDER_...`, the host swaps in the real key on HTTPS requests to that host only.
   - Plain env: `LLM_PROVIDER`, `LLM_MODEL`, `TRACEROOT_HOST_URL` (when set), `GC_ENVIRONMENT=smol-microvm`, `GC_MACHINE`, `GC_IMAGE`, `GC_SMOLVM_VERSION`. The runner writes these into `<out>.meta.json`.
   - Mounts: the working copy at `/src` (read-only), `~/genomecare-results/agx` at `/results` (read-write), `~/.cache/gcbench-npm` at `/root/.npm` (npm download cache, kept between runs).
4. In the VM: copies `/src` to `/app`, `npm ci --prefer-offline`, then `npx tsx scripts/gc-bench.ts <flags>` with `--out` rewritten to `/results/<name>.jsonl`.
5. Stops and deletes the machine, checks it is gone from `smolvm machine ls`, then copies `<run-id>.jsonl` and `<run-id>.jsonl.meta.json` to `evals/genomecare/agx/` in both the WSL copy and the Windows repo, and writes `<run-id>.env.json` there: `{machine, image, smolvmVersion, cpus, memMb, allowHosts, startedAt, endedAt, exitCode, seconds, bootSeconds, installSeconds, runSeconds, machineDeleted}`.
6. Prints the wall-clock time and the output paths. The full log is `~/genomecare-results/agx/<run-id>.log`.

Measured on this host (transcript in [`evals/smol-bench-run.txt`](../evals/smol-bench-run.txt)): VM up in 2 to 4 s, copy plus `npm ci` 41 s with the npm cache warm (60 s cold), 5 v1 cases in 8 s, 57 s in total.

Notes:

- `smolvm machine run --name` is ignored in foreground mode, so `bench.sh` uses `machine run -d --name gcbench-<run-id>` plus `machine exec`, then `machine stop` and `machine delete -f`. A stopped named machine stays in `machine ls` until it is deleted.
- `GC_GUEST_CMD='<shell command>'` runs that command in the VM instead of the runner. It is only for testing the wrapper (mounts, copy-back, teardown) and marks the run `"selfTest": true` in `env.json`.

## Card images rendered in a microVM

`renderCards(cards)` in [`lib/genomecare/visual/render.ts`](../lib/genomecare/visual/render.ts) turns self-contained HTML cards into PNG images (3x device pixels) with Playwright inside one ephemeral microVM per batch. It writes the batch to `.data/visual/render-<random>/`, starts [`render.sh`](render.sh) through `wsl`, reads the PNGs back and deletes the folder. There is no local-browser fallback: without smolvm it throws.

```bash
./smol/render.sh <cards-dir> <out-dir>   # cards-dir: <id>.html + manifest.json [{id, width, height?}]
```

- Image: `mcr.microsoft.com/playwright:v1.66.0-noble` (matches `playwright-core` 1.66.0 in `node_modules`; override with `RENDER_IMAGE`). `--cpus 4 --mem 2048 --timeout 90s` (`RENDER_CPUS`, `RENDER_MEM_MB`, `RENDER_TIMEOUT`).
- The guest has no network (no `--net`, no `--allow-host`). [`render-guest.mjs`](render-guest.mjs) also aborts every page request that is not `file:` or `data:` and lists it under `blocked` in `result.json`; `renderCards` returns the count as `blockedRequests`.
- Mounts: the cards at `/in` (read-only, copied to a fresh dir under `~/genomecare-work`), `playwright-core` at `/pw` (read-only; copied from `node_modules` to `~/genomecare-work/cache/playwright-core-<version>` once per version), `/out` for the PNGs. The browser is the image's own headless Chromium shell.
- `<out-dir>` gets `<id>.png`, `result.json` (`{id, ok, widthPx, heightPx, ms, blocked, error?}` per card) and `run.json` (image, smolvm version, machine, seconds with a breakdown, network policy, exit code).
- Fonts: the image has Liberation Sans/Serif/Mono (metric matches for Arial, Times New Roman, Courier New), FreeSans, Noto Color Emoji and a few CJK fonts. There is no Inter, Segoe UI or Helvetica, and the generic `sans-serif` / `system-ui` resolves to WenQuanYi Zen Hei (readable, but not what you designed with). Embed the card font as base64 `@font-face`, or name `"Liberation Sans"` / `Arial` in the stack.
- The image digest is reused for a day (`--seed-digest-ttl 86400`, `RENDER_DIGEST_TTL`), so warm runs do not contact the registry.

Measured on this host (transcript in [`evals/visual-render-run.txt`](../evals/visual-render-run.txt)): first pull of the image 97 s, do it once by hand so the 120 s limit in `renderCards` is not hit (`GC_RENDER_TIMEOUT_MS` changes the limit). After that a batch of two cards takes 3.2 to 3.4 s end to end from Node on Windows: about 1.5 s to boot the VM, 0.6 s to load Playwright and start Chromium, 0.75 s per card (cards render four at a time). `GC_RENDER_DEBUG=1` prints the `render.sh` output.
