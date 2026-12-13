# notty: evaluation and self-improvement evidence

Everything below was run on December 13, 2026 against live services (Notte, OpenAI `gpt-5.4-mini`,
traceroot, smol machines, Photon). Raw logs are in this folder. Money is fake: the chore pays a
$42.50 electricity bill on ParaBank, a public demo bank.

## 1. Our own eval: same chore, repeated, lessons carried forward

`npm run eval -- pay-electric-bill 3` ([pay-electric-bill-run1.txt](pay-electric-bill-run1.txt))

| Run | Status | Steps | Seconds | Lessons at start | Blocked clicks | Trace |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | succeeded | 15 | 16 | 3 | 0 | `c840db84f234985d9031a3541c88c8fd` |
| 2 | succeeded | 15 | 20 | 6 | 0 | `8ae8273b289ebf1f1e5fd7787982529e` |
| 3 | succeeded | 14 | 19 | 8 | 0 | `6df1dbd5b14bb72cd20b241d214e6884` |

Success is defined by the site, not the model: a run only counts if Notte's `check` agrees the
final page confirms the payment.

What this shows and what it does not:

- 3/3 succeeded, and the agent wrote new lessons after every run (3 → 6 → 8).
- The very first live run (before any lessons) took about 50 seconds including the human approval;
  the eval runs auto-approve, so the timings are not directly comparable.
- Steps went 15 → 15 → 14. That is too small a sample to claim the lessons made it faster. A fair
  before/after needs the same N runs on an empty lesson store, which we have not run yet.

## 2. Trust and spending limits

`MAX_PER_PAYMENT_USD=20 npm run chore -- pay-electric-bill` ([spend-cap-demo.txt](spend-cap-demo.txt))

- The agent filled the form, asked for approval of $42.50, and the policy denied it without asking
  a human, because it was over the $20 per-payment cap.
- Run `run_ab9e2d3f300a` ended `failed` with the reason reported to the user. No payment was sent.
- Trace: `f395d24decad2a64a29b3b7b8e7f2380`.

With the default $100 cap the same payment stops at the approval gate and waits for a person
(web app, terminal, or an iMessage reply through Photon).

## 3. All three tools in one run

`./smol/run.sh pay-electric-bill` from WSL ([smol-run.txt](smol-run.txt))

- **smol machines:** the agent ran in an ephemeral `node:24-alpine` microVM with an egress
  allowlist; API keys stayed on the host (`--credential`).
- **Notte:** drove the real browser on the saved ParaBank login.
- **traceroot:** run `run_deee03098711`, trace `42b8ec970b3eb2b947fefc1c1871e8a9`.
- Result: `succeeded`, 15 steps, payment confirmed by the site. The approval came from the host.

Separately, the Harbor smoke test from the organisers' guide (Harbor + Smol Cloud + Notte hosted
MCP + traceroot plugin) scored reward 1.0, traceroot run `cmxm6drea00bntay1ae7rfdbe`.

## 4. Failures we hit, and what we changed

| What failed | Cause | Fix |
| --- | --- | --- |
| Smoke test, first two runs | The guide's model `gpt-5-mini` is deprecated | Switched to `gpt-5.4-mini` |
| Smoke test, third run: no reward file | Git on Windows checked out the grader with CRLF line endings, so `test.sh` would not start | `core.autocrlf=false` and re-checkout |
| Smoke test, fourth run: reward 0 | The model reported "no h1 present" for example.com | None needed; the next run scored 1.0. The test is flaky with a small model |
| Login session would not start | Notte's free plan caps sessions at 15 minutes; the boilerplate asked for 30 | Cap is now configurable (`NOTTE_MAX_SESSION_MINUTES`) |
| smol run crashed and emptied the app database | Inside the VM, on a Windows-drive mount, `read()` failed and silently returned an empty store, which the next write persisted | `read()` now retries before giving up; smol runs use a copy on WSL's own disk |
| Harbor's local smol backend in WSL2 | VM fork/snapshot fails under nested virtualisation | Use Smol Cloud for Harbor; plain `smolvm machine run` works locally |

The database wipe is the most important one: a read error was treated as "no data", and the next
write made that permanent. The retry reduces the chance; it does not remove the design flaw. A
proper fix would refuse to write when the previous read failed.

## 5. personal-agent-bench

Not reported yet. The first attempt produced no scores: all four tasks that finished had timed out
during agent setup (installing Node in each container took longer than 360 seconds on this
machine). A re-run with a longer setup timeout is in progress.
