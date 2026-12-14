// The V3 improvement loop for the GenomeCare benchmark engine.
//   npx tsx --env-file-if-exists=.env scripts/gc-improve.ts --iterations 1 [--baseline-run <runId>[,<runId>]] [--exec smol|local] [--stop-after-no-keep N]
//   npx tsx --env-file-if-exists=.env scripts/gc-improve.ts --ablate [--exec smol|local] [--fresh] [--field <name>]   (what each kept change is worth: dev runs with it removed)
//   npx tsx --env-file-if-exists=.env scripts/gc-improve.ts --demo [--case <dev case id>]   (one case, before and after learning from traces, live)
//   npx tsx scripts/gc-improve.ts --journey     (rebuild evals/genomecare/journey.json and journey.md from the records; runs nothing)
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
import { writeJourney } from "../lib/genomecare/improve/journey";
import { runAblations } from "../lib/genomecare/improve/ablation";
import { runDemo } from "../lib/genomecare/improve/demo";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0) return process.argv[i + 1];
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
}

async function main() {
  // --journey: rebuild evals/genomecare/journey.{json,md} from the experiment files and stop. Runs nothing.
  if (process.argv.includes("--journey")) {
    const j = writeJourney();
    console.log(`wrote ${j.json} and ${j.md}: ${j.journey.counts.experiments} experiments, ${j.journey.counts.kept} kept`);
    return;
  }
  // --demo [--case <dev case id>]: one case answered before and after learning from traces. Two live model calls.
  if (process.argv.includes("--demo")) {
    await runDemo(arg("case"));
    await flushTraces();
    return;
  }
  // --ablate: measure what each kept change is worth by removing it (dev only; decides nothing, changes nothing).
  if (process.argv.includes("--ablate")) {
    const exec = arg("exec") ?? "smol";
    if (exec !== "smol" && exec !== "local") throw new Error('--exec must be "smol" or "local"');
    const files = await runAblations({ executor: exec, fresh: process.argv.includes("--fresh"), only: arg("field") });
    writeJourney();
    console.log(`\nablations written: ${files.join(", ") || "none (no kept change in force)"}`);
    await flushTraces();
    return;
  }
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
    else if (r.status === "SEARCH_EXHAUSTED") console.log(`${r.experimentId}: not run. Every change the strategy schema allows has already been measured against the incumbent ${r.incumbent}; add a capability or change the incumbent.`);
    else console.log(`${r.experimentId}: nothing to improve (run ${r.baselineRunId} has no failed dev cases)`);
  }
  await flushTraces();
  try {
    writeJourney(); // keep the journey files in step with the experiment records
  } catch (e) {
    console.error(`journey not rebuilt: ${e instanceof Error ? e.message : e}`);
  }
  process.exitCode = results.some((r) => r.status === "FAILED") ? 1 : 0;
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await flushTraces();
  process.exit(1);
});
