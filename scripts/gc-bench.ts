// GenomeCare benchmark case runner (AgenticGenomics v3). See bench/agx/CONTRACT.md.
//
//   npx tsx --env-file-if-exists=.env scripts/gc-bench.ts \
//     --version v1|v2|v3 [--strategy path.json] \
//     --split dev|heldout | --ids id1,id2  [--limit N] \
//     --run-id ID --out evals/genomecare/agx/ID.jsonl [--concurrency 4]
//
// Reads only bench/agx/public (no gold). Writes one JSON line per case as it finishes, then <out>.meta.json.
import fs from "node:fs";
import path from "node:path";
import { initTracing, flushTraces } from "../lib/tracing";
import { config } from "../lib/config";
import { BENCHMARK, loadCases, loadCorpus, loadSplit, loadStrategy, type BenchCase, type Version } from "../lib/genomecare/bench/data";
import { runCase, type ResultRow } from "../lib/genomecare/bench/agent";

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq > 0) out[a.slice(2, eq)] = a.slice(eq + 1);
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--")) out[a.slice(2)] = argv[++i];
    else out[a.slice(2)] = "true";
  }
  return out;
}

function fail(msg: string): never {
  console.error(`gc-bench: ${msg}`);
  process.exit(2);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const version = args.version as Version;
  if (!["v1", "v2", "v3"].includes(version)) fail("--version must be v1, v2 or v3");
  const runId = args["run-id"] || fail("--run-id is required");
  const outPath = path.resolve(args.out || fail("--out is required"));
  const concurrency = Math.max(1, Math.min(16, Number(args.concurrency) || 4));
  if (!args.split && !args.ids) fail("give --split dev|heldout or --ids id1,id2");

  const cases = loadCases();
  const byId = new Map(cases.map((c) => [c.id, c]));
  let ids: string[];
  let splitName: string;
  if (args.ids) {
    ids = args.ids.split(",").map((s) => s.trim()).filter(Boolean);
    splitName = "ids";
  } else {
    if (args.split !== "dev" && args.split !== "heldout") fail("--split must be dev or heldout");
    ids = loadSplit()[args.split as "dev" | "heldout"];
    splitName = args.split;
  }
  const unknown = ids.filter((i) => !byId.has(i));
  if (unknown.length) fail(`unknown case id(s): ${unknown.join(", ")}`);
  if (args.limit) ids = ids.slice(0, Math.max(0, Number(args.limit) || 0));
  const selected = ids.map((i) => byId.get(i)!) as BenchCase[];
  if (!selected.length) fail("no cases selected");

  const { strategy, source } = loadStrategy(version, version === "v1" ? undefined : args.strategy);
  const environment = {
    kind: process.env.GC_ENVIRONMENT || "local",
    ...(process.env.GC_MACHINE ? { machine: process.env.GC_MACHINE } : {}),
    ...(process.env.GC_IMAGE ? { image: process.env.GC_IMAGE } : {}),
    ...(process.env.GC_SMOLVM_VERSION ? { smolvmVersion: process.env.GC_SMOLVM_VERSION } : {}),
  };

  initTracing();
  const corpus = version === "v1" ? {} : loadCorpus();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, "");
  const startedAt = new Date().toISOString();
  console.log(`gc-bench ${runId}: ${version} (${version === "v1" ? "standard baseline" : `strategy ${strategy.version} from ${source}`}), model ${config.llm.model}, ${selected.length} case(s) [${splitName}], concurrency ${concurrency}, env ${environment.kind}, tracing ${config.traceroot.enabled ? "on" : "off"}`);

  const rows: ResultRow[] = [];
  let next = 0;
  let written = 0;
  async function worker() {
    for (;;) {
      const c = selected[next++];
      if (!c) return;
      let row: ResultRow;
      try {
        row = await runCase(c, { runId, version, strategy, corpus, environment: environment.kind });
      } catch (e) {
        // runCase already catches per-case failures; this covers anything outside it (e.g. the tracer itself).
        row = { runId, benchmark: BENCHMARK, caseId: c.id, version, strategyVersion: strategy.version, model: config.llm.model, raw: "", traceId: null, ms: 0, tokensIn: null, tokensOut: null, stages: {}, evidenceIds: [], flags: [], error: (e instanceof Error ? e.message : String(e)).slice(0, 300) };
      }
      rows.push(row);
      fs.appendFileSync(outPath, JSON.stringify(row) + "\n");
      written++;
      console.log(`  [${written}/${selected.length}] ${c.id} ${row.error ? `ERROR ${row.error}` : "ok"} ${row.ms}ms tok ${row.tokensIn ?? "-"}/${row.tokensOut ?? "-"} trace ${row.traceId ?? "-"}${row.flags.length ? ` flags ${row.flags.join(",")}` : ""}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, selected.length) }, worker));

  const meta = {
    runId,
    version,
    strategy: version === "v1" ? null : strategy,
    strategyVersion: strategy.version,
    model: config.llm.model,
    split: splitName,
    n: rows.length,
    errors: rows.filter((r) => r.error).length,
    startedAt,
    endedAt: new Date().toISOString(),
    environment,
  };
  fs.writeFileSync(`${outPath}.meta.json`, JSON.stringify(meta, null, 2) + "\n");
  await flushTraces();
  const sum = (k: "tokensIn" | "tokensOut" | "ms") => rows.reduce((n, r) => n + (r[k] ?? 0), 0);
  console.log(`gc-bench ${runId}: wrote ${written} row(s) to ${outPath} (${meta.errors} error(s)), tokens ${sum("tokensIn")}/${sum("tokensOut")}, mean ${Math.round(sum("ms") / rows.length)}ms per case`);
  process.exit(written > 0 ? 0 : 1);
}

main().catch(async (e) => {
  console.error("gc-bench failed:", e instanceof Error ? e.message : e);
  await flushTraces();
  process.exit(1);
});
