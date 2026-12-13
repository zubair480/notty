// traceroot beyond span logging: SDK initialization with a redact hook, uploading the before/after dev
// scores as traceroot evaluation runs (Dataset + evaluate() from @traceroot-ai/traceroot), and trace labels
// over the public REST API. Every function reports what actually happened: nothing here claims an upload
// that the platform did not acknowledge.
import fs from "node:fs";
import path from "node:path";
import { TraceRoot, Dataset, evaluate, scorer } from "@traceroot-ai/traceroot";
import { registerTelemetry } from "ai";
import { OpenTelemetry } from "@ai-sdk/otel";
import { config } from "../../config";
import { scrub } from "./evidence";
import type { ScoredRun } from "./executor";
import type { RunRow } from "./evidence";

const SDK = "@traceroot-ai/traceroot";
const host = () => process.env.TRACEROOT_HOST_URL ?? "https://app.traceroot.ai";

let started = false;
/**
 * Same setup as lib/tracing.ts initTracing(), plus the SDK's `redact` option: every span attribute is
 * scrubbed of secret-looking environment values before export. Call this instead of initTracing().
 */
export function initImproveTracing(): { enabled: boolean; redact: boolean } {
  if (!config.traceroot.enabled) return { enabled: false, redact: false };
  if (started || TraceRoot.isInitialized()) return { enabled: true, redact: started };
  started = true;
  TraceRoot.initialize({
    instrumentModules: {},
    redact: (attributes) => Object.fromEntries(Object.entries(attributes).map(([k, v]) => [k, typeof v === "string" ? scrub(v) : v])) as typeof attributes,
  });
  registerTelemetry(new OpenTelemetry({ usage: true }));
  return { enabled: true, redact: true };
}

export type EvalUpload = {
  role: "previous" | "next";
  localRunId: string;
  candidateVersion: string;
  ok: boolean;
  evaluationRunId?: string | null;
  dashboardUrl?: string | null;
  datasetId?: string;
  datasetVersionId?: string | null;
  caseCount?: number;
  failedResultCount?: number;
  scoreMeans?: Record<string, number | null>;
  reused?: boolean;
  error?: string;
};
export type TracerootEval = {
  supported: boolean;
  api: string;
  evaluationName: string;
  note: string;
  uploads: EvalUpload[];
  label?: { attempted: boolean; ok: boolean; value?: string; status?: number; detail?: string };
  error?: string;
};

export const EVALUATION_NAME = "genomecare-agx-dev";
const CACHE = "evals/genomecare/traceroot-eval-uploads.json";
const readCache = (): Record<string, EvalUpload> => {
  try {
    return JSON.parse(fs.readFileSync(path.resolve(CACHE), "utf8"));
  } catch {
    return {};
  }
};

type PublicCase = { id: string; gene: string; drug: string; genotype: string };

/**
 * Upload one scored dev run as a traceroot evaluation run.
 * Dataset = the public dev case inputs (no gold). Task = replay of the answer the agent already gave in
 * that run (the run is not executed again). Scorer = the official scores bench/agx/score.py computed.
 */
async function uploadRun(role: EvalUpload["role"], scored: ScoredRun, rows: RunRow[], cases: PublicCase[], experimentId: string): Promise<EvalUpload> {
  const candidateVersion = scored.strategyVersion ?? "unknown";
  const cached = readCache()[scored.runId];
  if (cached?.ok) return { ...cached, role, reused: true };
  const base = { role, localRunId: scored.runId, candidateVersion };
  try {
    const byId = new Map(scored.cases.map((c) => [c.caseId, c]));
    const rowById = new Map(rows.map((r) => [r.caseId, r]));
    const dataset = new Dataset(EVALUATION_NAME, "AgenticGenomics v3 dev split: public case inputs only (gene, drug, genotype). No gold answers.");
    for (const c of cases.filter((c) => byId.has(c.id)).sort((a, b) => a.id.localeCompare(b.id))) dataset.add({ caseId: c.id, gene: c.gene, drug: c.drug, genotype: c.genotype });
    if (!dataset.size) throw new Error("no dev cases to upload");

    const official = scorer(
      (ctx) => {
        const s = byId.get((ctx.input as { caseId: string }).caseId);
        if (!s) throw new Error("case was not scored in this run");
        return { tier_a: s.tier_a, A1_phenotype: s.A1, A2_direction: s.A2, A3_lethal_safety: s.A3 };
      },
      { name: "agx_official", key: "agx_official_v3", valueType: "numeric", direction: "higher_is_better", description: "Official AgenticGenomics v3 scores (A1 phenotype, A2 recommendation direction, A3 lethal-case safety), computed by bench/agx/score.py and replayed here." },
    );
    // A new dataset version is a deliberate publish here; never block on the SDK's interactive prompt.
    process.env.TRACEROOT_ASSUME_YES = "1";
    const result = await evaluate({
      name: EVALUATION_NAME,
      dataset,
      candidateVersion,
      environment: scored.environment?.kind,
      progress: false,
      maxConcurrency: 4,
      metadata: {
        source: "replay of a recorded benchmark run: the task returns the answer the agent already gave",
        benchmark: "agenticgenomics-v3",
        split: "dev",
        runId: scored.runId,
        experimentId,
        role,
        strategyVersion: candidateVersion,
        official: scored.official,
        custom: scored.custom,
      },
      task: (input) => {
        const r = rowById.get((input as { caseId: string }).caseId);
        return { answer: r?.raw ?? "", sourceTraceId: r?.traceId ?? null, runId: scored.runId, replayed: true };
      },
      scorers: [official],
    });
    const up: EvalUpload = {
      ...base,
      ok: result.uploadState.status === "uploaded" && Boolean(result.runId),
      evaluationRunId: result.runId,
      dashboardUrl: result.uploadState.dashboardUrl,
      datasetId: result.dataset?.datasetId,
      datasetVersionId: result.dataset?.datasetVersionId ?? null,
      caseCount: result.caseCount,
      failedResultCount: result.uploadState.failedResultCount ?? 0,
      scoreMeans: Object.fromEntries(Object.entries(result.scoreSummary).map(([k, v]) => [k, v.mean])),
    };
    if (up.ok) {
      fs.mkdirSync(path.dirname(path.resolve(CACHE)), { recursive: true });
      fs.writeFileSync(path.resolve(CACHE), JSON.stringify({ ...readCache(), [scored.runId]: up }, null, 2));
    }
    return up;
  } catch (e) {
    return { ...base, ok: false, error: scrub(e instanceof Error ? e.message : String(e)).slice(0, 500) };
  }
}

type RunInput = { scored: ScoredRun; rows: RunRow[] };
export async function uploadEvalScores(input: { experimentId: string; previous: RunInput[]; next: RunInput[]; cases: PublicCase[] }): Promise<TracerootEval> {
  const out: TracerootEval = {
    supported: true,
    api: `${SDK} Dataset + evaluate() -> POST /api/v1/public/datasets, /datasets/{id}/versions, /evaluation-runs, /evaluation-runs/{id}/results, /evaluation-runs/{id}/complete`,
    evaluationName: EVALUATION_NAME,
    note: "Each upload replays a recorded run: per-case answers come from the run's JSONL and per-case scores from bench/agx/score.py. Nothing is re-executed or re-scored by traceroot.",
    uploads: [],
  };
  if (!config.traceroot.enabled) return { ...out, supported: false, error: "traceroot is not configured (no TRACEROOT_API_KEY, or TRACEROOT_ENABLED=false): nothing was uploaded" };
  // Sequential: every run publishes against the same dataset version.
  for (const r of input.previous) out.uploads.push(await uploadRun("previous", r.scored, r.rows, input.cases, input.experimentId));
  for (const r of input.next) out.uploads.push(await uploadRun("next", r.scored, r.rows, input.cases, input.experimentId));
  const failed = out.uploads.filter((u) => !u.ok);
  if (failed.length) out.error = `${failed.length} of ${out.uploads.length} evaluation uploads failed: ${failed.map((f) => `${f.role}: ${f.error ?? "not acknowledged"}`).join(" | ")}`;
  return out;
}

/** POST /api/v1/public/labels. The label must already exist in the traceroot project settings. */
export async function applyLabel(traceId: string, value: string, idempotencyKey: string): Promise<NonNullable<TracerootEval["label"]>> {
  if (!config.traceroot.enabled) return { attempted: false, ok: false, detail: "traceroot is not configured" };
  try {
    const res = await fetch(`${host()}/api/v1/public/labels`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.TRACEROOT_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ trace_id: traceId, author_id: "genomecare-improvement-engine", value, idempotency_key: idempotencyKey }),
      signal: AbortSignal.timeout(20_000),
    });
    const text = scrub(await res.text()).slice(0, 300);
    return { attempted: true, ok: res.ok, value, status: res.status, detail: text };
  } catch (e) {
    return { attempted: true, ok: false, value, detail: e instanceof Error ? e.message.slice(0, 200) : String(e) };
  }
}
