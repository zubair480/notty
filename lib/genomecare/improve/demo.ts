// Live demo: one dev case answered twice, before and after the agent learned from its traces.
//   OFF = the pipeline as first built (v2 baseline strategy), ON = the strategy the trace-driven loop kept.
// Two real model calls, two real traceroot traces, both scored by the official scorer. Dev cases only.
import fs from "node:fs";
import path from "node:path";
import { runCase } from "../bench/agent";
import { loadCases, loadCorpus, loadSplit, loadStrategy } from "../bench/data";
import { initTracing, flushTraces } from "../../tracing";
import { answerLines } from "./evidence";
import { AGX_DIR, jsonlPath, readJson, scoreRun } from "./executor";
import { traceUrlFor } from "./journey";

const abs = (p: string) => path.resolve(process.cwd(), p);
// Default: a case that failed in every OFF run and passed in every ON run on disk, and whose ON answer is written by code, not by the model.
export const DEFAULT_DEMO_CASE = "cyp2c9_celec_pm";

export async function runDemo(caseId = DEFAULT_DEMO_CASE) {
  if (!loadSplit().dev.includes(caseId)) throw new Error(`"${caseId}" is not a dev case. Dev cases: ${loadSplit().dev.join(", ")}`);
  const c = loadCases().find((x) => x.id === caseId)!;
  const corpus = loadCorpus();
  initTracing();
  const sample = readJson<{ improvementTraceUrl?: string }>("evals/genomecare/experiments/exp-009.json")?.improvementTraceUrl;
  const sides = [
    { label: "OFF  before learning from traces", runId: "demo-off", version: "v2" as const, strategy: loadStrategy("v2").strategy },
    { label: "ON   after learning from traces ", runId: "demo-on", version: "v3" as const, strategy: loadStrategy("v3").strategy },
  ];
  console.log(`\nCase: ${c.gene} + ${c.drug}   genotype: ${c.genotype}\n`);
  const out = [];
  for (const s of sides) {
    const row = await runCase(c, { runId: s.runId, version: s.version, strategy: s.strategy, corpus, environment: "local" });
    await flushTraces();
    fs.mkdirSync(abs(AGX_DIR), { recursive: true });
    fs.writeFileSync(abs(jsonlPath(s.runId)), JSON.stringify(row) + "\n");
    const scored = (await scoreRun(s.runId)).scored.cases[0];
    const a = answerLines(row.raw);
    const pass = scored.tier_a === 1 && !scored.failedChecks.length;
    console.log(`${s.label}  (${s.strategy.version})`);
    console.log(`  phenotype : ${a.phenotypeLine}`);
    console.log(`  answer    : ${a.drugLine}`);
    console.log(`  result    : ${pass ? "PASS" : `FAIL (${scored.failedChecks.join(", ")})`}   phenotype ${scored.A1} | direction ${scored.A2} | safety ${scored.A3}`);
    console.log(`  trace     : ${traceUrlFor(row.traceId, sample) ?? row.traceId ?? "tracing is off"}\n`);
    out.push({ side: s.label.slice(0, 3).trim(), strategyVersion: s.strategy.version, ...a, A1: scored.A1, A2: scored.A2, A3: scored.A3, failedChecks: scored.failedChecks, pass, traceId: row.traceId, traceUrl: traceUrlFor(row.traceId, sample) });
  }
  const file = "evals/genomecare/demo-live.json";
  fs.writeFileSync(abs(file), `${JSON.stringify({ ranAt: new Date().toISOString(), caseId, gene: c.gene, drug: c.drug, genotype: c.genotype, note: "One live run per side on a dev case. A single run can vary; the averaged numbers are in journey.json under demo.", sides: out }, null, 2)}\n`);
  console.log(`saved ${file}`);
  return out;
}
