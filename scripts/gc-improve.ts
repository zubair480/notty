// The V3 improvement loop for the GenomeCare benchmark engine.
//   npx tsx --env-file-if-exists=.env scripts/gc-improve.ts --iterations 1 [--baseline-run <runId>[,<runId>]] [--exec smol|local] [--stop-after-no-keep N]
//
// The incumbent and the candidate are each measured with two dev runs; the decision is made on the means.
// Scored dev runs of exactly the incumbent strategy are found automatically (or named with --baseline-run);
// missing ones are run first.
//
// Each iteration: read the incumbent's failed dev cases back from traceroot, analyse them, propose ONE
// strategy change, run it on the same dev cases, score it with the official scorer, and keep it only if
// the deterministic rule says so. Dev split only. See lib/genomecare/improve/engine.ts.
import { runLoop } from "../lib/genomecare/improve/engine";
import { flushTraces } from "../lib/tracing";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0) return process.argv[i + 1];
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
}

async function main() {
  const iterations = Number(arg("iterations") ?? 1);
  const executor = arg("exec") ?? "smol";
  const baselineRunIds = arg("baseline-run")?.split(",").map((s) => s.trim()).filter(Boolean);
  const stopAfterNoKeep = arg("stop-after-no-keep") ? Number(arg("stop-after-no-keep")) : undefined;
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 20) throw new Error("--iterations must be an integer from 1 to 20");
  if (executor !== "smol" && executor !== "local") throw new Error('--exec must be "smol" or "local"');
  if (baselineRunIds?.some((id) => !/^[A-Za-z0-9._-]+$/.test(id))) throw new Error("--baseline-run must be a run id (letters, digits, dot, underscore, dash)");

  const results = await runLoop({ iterations, executor, baselineRunIds, stopAfterNoKeep });
  console.log("\n=== improvement loop summary ===");
  for (const r of results) {
    if ("record" in r)
      console.log(`${r.experimentId}: ${r.status}  ${r.record.proposedChange.field} ${JSON.stringify(r.record.proposedChange.from)} -> ${JSON.stringify(r.record.proposedChange.to)}  mean tier_a ${r.record.previous.official.tier_a.toFixed(4)} -> ${r.record.next.official.tier_a.toFixed(4)}  [${r.record.environment.kind}]  ${r.recordPath}`);
    else if (r.status === "FAILED") console.log(`${r.experimentId}: FAILED at ${r.stage}  ${r.recordPath}`);
    else console.log(`${r.experimentId}: nothing to improve (run ${r.baselineRunId} has no failed dev cases)`);
  }
  await flushTraces();
  process.exitCode = results.some((r) => r.status === "FAILED") ? 1 : 0;
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await flushTraces();
  process.exit(1);
});
