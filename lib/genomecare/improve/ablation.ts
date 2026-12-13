// Ablation: what each kept change is worth. For every change the loop kept that is still in force, the
// current strategy is run on the dev cases with that one field set back to its old value, the same number of
// times as the keep rule uses, and compared with the current strategy's own runs. Nothing is decided or
// changed here: the strategy file is never written. The failing cases' traces are read back from traceroot.
// Dev split only; gold answers are never read (scores and check names only).
import fs from "node:fs";
import path from "node:path";
import { observe, updateCurrentSpan, updateCurrentTrace, getCurrentTraceId, flushTraces } from "../../tracing";
import { RUNS_PER_SIDE, meanMetrics, strategySchema } from "./rules";
import type { Strategy } from "./rules";
import { answerLines, collectEvidence, fetchTraceWithRetry } from "./evidence";
import { AGX_DIR, readJson, readRows, runBench, scoreRun } from "./executor";
import type { Executor, ScoredRun } from "./executor";
import { findRunsOf, loadIncumbent } from "./engine";
import { initImproveTracing } from "./traceroot";

const DIR = "evals/genomecare/ablations";
const HISTORY = "evals/genomecare/strategy/history.json";
const abs = (p: string) => path.resolve(process.cwd(), p);
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const failed = (c: { tier_a: number; failedChecks?: string[] }) => c.tier_a < 1 || (c.failedChecks?.length ?? 0) > 0;

type Kept = { experimentId?: string; proposedChange?: { field: string; from: unknown; to: unknown } };

/** `fresh`: do not reuse earlier runs of the ablated strategy; `only`: one field. A fresh record is written next to the first one. */
export async function runAblations(opts: { executor: Executor; fresh?: boolean; only?: string }): Promise<string[]> {
  const tracing = initImproveTracing();
  const incumbent = loadIncumbent();
  const devIds = new Set(readJson<{ dev: string[] }>("bench/agx/public/split.json")?.dev ?? []);
  const cases = readJson<{ id: string; genotype: string }[]>("bench/agx/public/cases.json") ?? [];
  const envKind = opts.executor === "smol" ? "smol-microvm" : "local";
  const kept = (readJson<Kept[]>(HISTORY) ?? []).filter((k) => k.proposedChange && JSON.stringify((incumbent as Record<string, unknown>)[k.proposedChange.field] ?? "off") === JSON.stringify(k.proposedChange.to));
  const withRuns = findRunsOf(incumbent, devIds, envKind).slice(0, RUNS_PER_SIDE);
  if (withRuns.length < RUNS_PER_SIDE) throw new Error(`need ${RUNS_PER_SIDE} scored dev runs of the current strategy ${incumbent.version}; found ${withRuns.length}. Run one improvement iteration first.`);
  const written: string[] = [];
  fs.mkdirSync(abs(DIR), { recursive: true });

  for (const k of kept) {
    const { field, from, to } = k.proposedChange!;
    if (opts.only && opts.only !== field) continue;
    const id = `abl-${field}${opts.fresh ? "-fresh" : ""}`;
    const ablated: Strategy = strategySchema.parse({ ...incumbent, [field]: from, version: `${incumbent.version}-without-${field}` });
    const strategyPath = `evals/genomecare/strategy/candidates/${id}.json`;
    fs.writeFileSync(abs(strategyPath), `${JSON.stringify(ablated, null, 2)}\n`);
    const startedAt = new Date().toISOString();
    let traceId: string | null = null;
    let record: Record<string, unknown> | undefined;
    console.log(`\n=== ${id}: ${incumbent.version} with ${field} set back to ${JSON.stringify(from)} (kept by ${k.experimentId}) ===`);

    await observe({ name: "ablation", type: "agent", sessionId: `gc-ablation-${id}`, captureInput: false, captureOutput: false }, async () => {
      traceId = getCurrentTraceId() ?? null;
      updateCurrentTrace({ tags: ["genomecare", "ablation", id], metadata: { workflow: "genomecare-ablation", benchmark: "agenticgenomics-v3", split: "dev", field, keptBy: k.experimentId, executor: opts.executor } });
      // Reuse clean scored dev runs of exactly the ablated strategy (for example the loop's own experiment that removed the change).
      const without: ScoredRun[] = opts.fresh ? [] : findRunsOf(ablated, devIds, envKind).slice(0, RUNS_PER_SIDE);
      const reused = without.map((r) => r.runId);
      if (reused.length) console.log(`  reusing scored dev run(s) of the ablated strategy: ${reused.join(", ")}`);
      const taken = new Set(fs.readdirSync(abs(AGX_DIR)).map((f) => f.split(".jsonl")[0].split(".scored")[0]));
      for (const sfx of ["a", "b", "c", "d", "e", "f"]) {
        if (without.length >= RUNS_PER_SIDE) break;
        const runId = `${id}-dev-${sfx}`;
        if (taken.has(runId)) continue;
        const s = await observe({ name: "experiment_execution", type: "tool", captureInput: false, captureOutput: false }, async () => {
          console.log(`  experiment_execution: ${runId} on ${opts.executor}`);
          const b = await runBench({ executor: opts.executor, version: "v3", strategyPath, runId });
          updateCurrentSpan({ metadata: { runId, role: "ablated", environment: b.environment, rows: b.rows, command: b.command } });
          return b;
        });
        const scored = await observe({ name: "benchmark_evaluation", type: "evaluation", captureInput: false, captureOutput: false }, async () => {
          const r = await scoreRun(runId);
          updateCurrentSpan({ metadata: { runId, official: r.scored.official, custom: r.scored.custom }, output: r.scored.official });
          return { ...r.scored, environment: r.scored.environment ?? s.environment };
        });
        without.push(scored);
      }
      const a = meanMetrics(withRuns);
      const b = meanMetrics(without);
      // Cases that pass in every run with the change and fail in at least one run without it.
      const passWith = [...devIds].filter((cid) => withRuns.every((r) => !failed(r.cases.find((c) => c.caseId === cid)!)));
      const broke = passWith.filter((cid) => without.some((r) => failed(r.cases.find((c) => c.caseId === cid)!))).sort();
      const evidence = await observe({ name: "trace_retrieval", type: "tool", captureInput: false, captureOutput: false }, async () => {
        const ev = await Promise.all(broke.map(async (cid) => {
          const run = without.find((r) => failed(r.cases.find((c) => c.caseId === cid)!))!;
          const scored = run.cases.find((c) => c.caseId === cid)!;
          const row = readRows(run.runId).find((x) => x.caseId === cid);
          const e = await collectEvidence({ scored, row, genotype: cases.find((p) => p.id === cid)?.genotype });
          const okRun = withRuns[0];
          const okRow = readRows(okRun.runId).find((x) => x.caseId === cid);
          const okCase = okRun.cases.find((c) => c.caseId === cid)!;
          return {
            caseId: cid, gene: scored.gene, drug: scored.drug, failedInRuns: without.filter((r) => failed(r.cases.find((c) => c.caseId === cid)!)).length,
            withoutChange: { runId: run.runId, ...answerLines(row?.raw ?? ""), A1: scored.A1, A2: scored.A2, A3: scored.A3, failedChecks: scored.failedChecks, flags: row?.flags ?? [], traceId: e.traceId, traceUrl: e.traceUrl ?? null, traceSource: e.traceSource, ...(e.fallbackReason ? { fallbackReason: e.fallbackReason } : {}), stageNotes: Object.fromEntries(Object.entries(e.stages).map(([n, s]) => [n, { ok: s.ok, note: s.note }])) },
            withChange: { runId: okRun.runId, ...answerLines(okRow?.raw ?? ""), A1: okCase.A1, A2: okCase.A2, A3: okCase.A3, flags: okRow?.flags ?? [], traceId: okCase.traceId || okRow?.traceId || null },
          };
        }));
        const n = ev.filter((x) => x.withoutChange.traceSource === "traceroot").length;
        updateCurrentSpan({ metadata: { requested: ev.length, fromTraceroot: n, localFallback: ev.length - n } });
        console.log(`  traces: ${n}/${ev.length} read from traceroot`);
        return ev;
      });
      const delta = r4(b.mean.official.tier_a - a.mean.official.tier_a);
      updateCurrentSpan({ metadata: { field, tierAWith: a.mean.official.tier_a, tierAWithout: b.mean.official.tier_a, delta, casesFailingWithout: broke }, output: { delta, casesFailingWithout: broke.length } });
      console.log(`  ${field}: mean dev tier_a ${r4(a.mean.official.tier_a)} with, ${r4(b.mean.official.tier_a)} without (${delta}); ${broke.length} case(s) fail only without it`);
      record = {
        id, kind: "ablation", startedAt, endedAt: "", field, valueInForce: to, valueRemovedTo: from, keptBy: k.experimentId ?? null,
        note: "Not an experiment of the loop: nothing was decided and the strategy was not changed. It measures what the kept change is worth by removing it.",
        currentStrategy: incumbent, ablatedStrategy: ablated, runsPerSide: RUNS_PER_SIDE,
        withChange: { runs: withRuns.map((r) => ({ runId: r.runId, tier_a: r.official.tier_a })), official: a.mean.official, custom: a.mean.custom, spread: a.spread },
        withoutChange: { runs: without.map((r) => ({ runId: r.runId, tier_a: r.official.tier_a })), reusedRunIds: reused, official: b.mean.official, custom: b.mean.custom, spread: b.spread },
        tierADelta: delta, casesFailingOnlyWithout: broke, cases: evidence, environment: without[0]?.environment ?? { kind: envKind }, traceId,
      };
    });
    await flushTraces();
    if (!record) continue;
    if (traceId && tracing.enabled) {
      const own = await fetchTraceWithRetry(traceId, { attempts: 4, baseMs: 1500 });
      if (own.trace?.trace_url) record.traceUrl = own.trace.trace_url;
    }
    record.endedAt = new Date().toISOString();
    const out = `${DIR}/${id}.json`;
    fs.writeFileSync(abs(out), `${JSON.stringify(record, null, 2)}\n`);
    console.log(`  wrote ${out}`);
    written.push(out);
  }
  return written;
}
