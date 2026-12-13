// Process the genome for real, on demand: PharmCAT inside a fresh smol machines microVM with no guest network.
// The run is recorded like any other so the live console can show it happening, and its output replaces the
// stored gene calls. smolvm only exists inside WSL on this machine, so the script is started through `wsl`.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { config } from "../config";
import { update, id, now, type Run } from "../store";
import { initTracing, observe, updateCurrentSpan, updateCurrentTrace, getCurrentTraceId, flushTraces } from "../tracing";
import { parsePharmcatReport, genotypePath } from "./pharmcat";

/** PharmCAT's own public example genomes. No personal genome is ever processed here. */
export const EXAMPLE_VCFS = { example2: "pharmcat.example2.vcf", example1: "pharmcat.example.vcf" } as const;

const repoInWsl = () => {
  const p = process.cwd().replace(/\\/g, "/");
  const m = p.match(/^([A-Za-z]):\/(.*)$/);
  return m ? `/mnt/${m[1].toLowerCase()}/${m[2]}` : p;
};

export async function runGenome(opts: { vcf?: keyof typeof EXAMPLE_VCFS; onStart?: (run: Run) => void } = {}): Promise<Run> {
  initTracing();
  const vcf = EXAMPLE_VCFS[opts.vcf ?? "example2"];
  const run: Run = { id: id("run"), userId: "me", choreId: "genomecare-genome", status: "running", steps: [], startedAt: now(), result: { log: [] as string[] } };
  update((db) => void db.runs.push(run));
  const patch = (p: Partial<Run>) => update((db) => void Object.assign(db.runs.find((r) => r.id === run.id)!, p));
  const step = (tool: string, output: unknown) => update((db) => void db.runs.find((r) => r.id === run.id)?.steps.push({ at: now(), tool, input: {}, output }));
  const log: string[] = [];
  const pushLog = (line: string) => {
    const clean = line.replace(/\x1b\[[0-9;]*m/g, "").trimEnd();
    if (!clean) return;
    log.push(clean.slice(0, 200));
    update((db) => {
      const r = db.runs.find((x) => x.id === run.id);
      if (r) r.result = { ...r.result, log: log.slice(-60) };
    });
  };
  opts.onStart?.(run);

  await observe({ name: "genome_processing", type: "tool", sessionId: run.id, captureInput: false, captureOutput: false }, async () => {
    patch({ traceId: getCurrentTraceId() });
    updateCurrentTrace({ tags: ["genomecare", "genome"], metadata: { objective: "Call pharmacogenes from a genome file with PharmCAT in an isolated microVM", workflow: "genomecare-genome", input: vcf } });
    const t0 = Date.now();
    const cmd = `cd "${repoInWsl()}" && ./smol/pharmcat.sh "$HOME/genomecare-work/vcf/${vcf}" .data/pharmcat`;
    // Each stage below is recorded when PharmCAT or smolvm actually prints the matching line.
    const STAGES: [RegExp, string, (m: RegExpMatchArray) => string][] = [
      [/Starting ephemeral machine \(([^)]+)\)/, "tool.start_microvm", (m) => `Fresh microVM ${m[1]}, no network for the guest`],
      [/Pulling image (\S+?)\.\.\. done/, "tool.image_ready", (m) => `Official image ${m[1]}`],
      [/Processing .*?([\w.-]+\.vcf)/, "tool.read_genome", (m) => `Reading ${m[1]}`],
      [/Saving named allele matcher/, "tool.match_alleles", () => "Matched the variants to named alleles"],
      [/Saving phenotyper/, "tool.call_phenotypes", () => "Worked out each gene's function"],
      [/Saving reporter/, "tool.write_report", () => "Wrote the report with drug guidance"],
      [/guest network probe: (\w+)/, "validation.network_probe", (m) => (m[1] === "blocked" ? "The sandbox could not reach the internet" : `Sandbox network: ${m[1]}`)],
    ];
    const seen = new Set<string>();
    const code: number = await new Promise((resolve) => {
      const child = spawn("wsl", ["-e", "bash", "-lc", cmd], { windowsHide: true });
      const onData = (buf: Buffer) => {
        for (const line of buf.toString("utf8").split(/\r?\n/)) {
          pushLog(line);
          for (const [re, tool, text] of STAGES) {
            const m = line.match(re);
            if (m && !seen.has(tool)) {
              seen.add(tool);
              step(tool, text(m));
            }
          }
        }
      };
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.on("error", (e) => { pushLog(`could not start wsl: ${e.message}`); resolve(127); });
      child.on("close", (c) => resolve(c ?? 1));
    });

    let genes: unknown[] = [];
    let outcome = "failed", detail = `PharmCAT did not finish (exit ${code}).`;
    try {
      if (code !== 0) throw new Error(detail);
      const dir = path.resolve(config.dataDir, "pharmcat");
      const facts = JSON.parse(fs.readFileSync(path.join(dir, "run.json"), "utf8")) as { seconds?: number; guestNetworkProbe?: string; image?: string; smolvmVersion?: string; report?: string };
      const calls = parsePharmcatReport(JSON.parse(fs.readFileSync(path.join(dir, facts.report ?? `${vcf.replace(/\.vcf$/, "")}.report.json`), "utf8")));
      fs.writeFileSync(genotypePath(), JSON.stringify(calls, null, 2) + "\n");
      const called = calls.filter((c) => c.diplotype).length;
      const cyp2c19 = calls.find((c) => c.gene === "CYP2C19");
      genes = calls;
      step("validation.gene_calls", cyp2c19?.diplotype ? `CYP2C19 ${cyp2c19.diplotype}, ${cyp2c19.phenotype}` : "CYP2C19 not called");
      outcome = "genome_processed";
      detail = `PharmCAT called ${called} of ${calls.length} genes in ${facts.seconds ?? ((Date.now() - t0) / 1000).toFixed(1)} seconds, inside a microVM with no network.`;
      updateCurrentSpan({ metadata: { ok: true, image: facts.image, smolvmVersion: facts.smolvmVersion, seconds: facts.seconds, guestNetwork: facts.guestNetworkProbe, genes: calls.length, called, ms: Date.now() - t0 } });
    } catch (e) {
      detail = e instanceof Error ? e.message.slice(0, 240) : String(e);
      step("tool.error", { error: detail });
      updateCurrentSpan({ metadata: { ok: false, error: detail, ms: Date.now() - t0 } });
    }
    patch({ status: outcome === "failed" ? "failed" : "succeeded", summary: detail, error: outcome === "failed" ? detail : undefined, endedAt: now(), result: { outcome, log: log.slice(-60), genes, hasReport: outcome !== "failed", ms: Date.now() - t0, toolCalls: seen.size } });
  });
  await flushTraces();
  return update((db) => db.runs.find((r) => r.id === run.id)!);
}
