// The V3 improvement loop: Observe -> Hypothesize -> Experiment -> Evaluate -> Keep or Reject -> Learn.
//
// traceroot is the loop's memory of what the agent did: failed cases are read back from traceroot traces,
// every stage of the loop is itself a traceroot span, and the before/after scores are uploaded as traceroot
// evaluation runs. The model analyses and proposes; code validates, executes, scores and decides.
//
// Gold answers are never read here (bench/agx/data and bench/agx/vendor are off limits). The loop sees
// scores and failed-check names for dev cases only, and may change the strategy JSON only.
import fs from "node:fs";
import path from "node:path";
import { generateText, Output } from "ai";
import { z } from "zod";
import { model } from "../../llm";
import { config } from "../../config";
import { observe, updateCurrentSpan, updateCurrentTrace, getCurrentTraceId, flushTraces } from "../../tracing";
import { DECISION_RULE, FIELDS, GENOME_LOOKUP, RETRIEVAL, RECOMMENDATION_SOURCE, ADDENDUM_MAX, V2_BASELINE, keepDecision, nextExperimentId, strategySchema, validateProposal } from "./rules";
import type { Field, Lexicon, Metrics, PriorChange, ProposedChange, SafetyRegression, Strategy } from "./rules";
import { STAGES, collectEvidence, fetchTraceWithRetry, scrub } from "./evidence";
import type { CaseEvidence } from "./evidence";
import { readJson, readRows, readScored, runBench, scoreRun } from "./executor";
import type { Environment, Executor, ScoredRun } from "./executor";
import { applyLabel, initImproveTracing, uploadEvalScores } from "./traceroot";
import type { TracerootEval } from "./traceroot";

const EXPERIMENTS = "evals/genomecare/experiments";
const FAILED = `${EXPERIMENTS}/failed`;
const STRATEGY_DIR = "evals/genomecare/strategy";
const CURRENT = `${STRATEGY_DIR}/current.json`;
const HISTORY = `${STRATEGY_DIR}/history.json`;
const CANDIDATES = `${STRATEGY_DIR}/candidates`;
const PUBLIC_CASES = "bench/agx/public/cases.json";
const PUBLIC_SPLIT = "bench/agx/public/split.json";
const MAX_PROPOSAL_ATTEMPTS = 3;

const abs = (p: string) => path.resolve(process.cwd(), p);
const writeJson = (p: string, v: unknown) => {
  fs.mkdirSync(path.dirname(abs(p)), { recursive: true });
  fs.writeFileSync(abs(p), `${JSON.stringify(v, null, 2)}\n`);
};
const list = (dir: string) => {
  try {
    return fs.readdirSync(abs(dir)).filter((f) => /^exp-\d+.*\.json$/.test(f));
  } catch {
    return [];
  }
};
const errText = (e: unknown) => scrub(e instanceof Error ? e.message : String(e)).slice(0, 1500);
const log = (s: string) => console.log(s);

type RunSummary = { runId: string; official: Metrics["official"]; custom: Metrics["custom"] };
export type ExperimentRecord = {
  id: string; iteration: number; startedAt: string; endedAt: string;
  observation: string; failedCaseIds: string[]; traceRefs: { caseId: string; traceId: string | null; traceUrl?: string }[];
  failedStage: string; rootCause: string; hypothesis: string; proposedChange: ProposedChange; expectedImprovement: string;
  candidateStrategy: Strategy; previous: RunSummary; next: RunSummary; safetyRegression: SafetyRegression;
  decision: "KEEP" | "REJECT"; decisionRule: string; learning: string; nextExperiment: string;
  environment: Environment; improvementTraceId: string | null;
  // Beyond the contract: provenance of the evidence and of the run.
  improvementTraceUrl?: string; tierADelta: number; decisionReasons: string[]; targetCaseIds: string[];
  caseAnalyses: unknown[]; traceEvidence: { caseId: string; traceSource: string; fallbackReason?: string; fetchAttempts: number; spans: number }[];
  proposalAttempts: { attempt: number; field?: string; to?: unknown; valid: boolean; errors?: string[] }[];
  incumbentStrategy: Strategy; previousEnvironment?: Environment; environmentNote?: string;
  executor: { requested: Executor; command: string; scoreCommand: string; retriedCaseIds: string[] }; model: string; tracerootEval: TracerootEval;
};
export type IterationResult =
  | { status: "KEEP" | "REJECT"; experimentId: string; recordPath: string; record: ExperimentRecord; nextBaselineRunId: string }
  | { status: "NOTHING_TO_IMPROVE"; experimentId: string; baselineRunId: string }
  | { status: "FAILED"; experimentId: string; recordPath: string; stage: string; error: string };

// ---- model output schemas (closed) ---------------------------------------------------------------
const ROOT_CAUSES = ["genotype_misread", "phenotype_mapping_wrong", "phenotype_hedged", "guideline_evidence_missing", "wrong_guideline_row", "recommendation_direction_wrong", "recommendation_too_weak", "evidence_ignored_by_model", "safety_check_missed", "answer_format_violation", "other"] as const;
const analysisSchema = z.object({
  cases: z.array(z.object({ caseId: z.string(), failedStage: z.enum(STAGES), rootCauseCategory: z.enum(ROOT_CAUSES), explanation: z.string() })),
  failedStage: z.enum(STAGES).describe("the stage responsible for most failures"),
  rootCause: z.string().describe("one sentence: the dominant root cause across the failed cases"),
  observation: z.string().describe("one overall observation, 2-4 sentences, grounded in the trace evidence"),
});
/** genomeLookup is offered only once the shared contract (and so the runner) defines it. */
export function allowedFields(): Field[] {
  const mentions = (p: string) => {
    try {
      return fs.readFileSync(abs(p), "utf8").includes("genomeLookup");
    } catch {
      return false;
    }
  };
  const landed = mentions("bench/agx/CONTRACT.md") && mentions("lib/genomecare/bench/data.ts");
  return FIELDS.filter((f) => f !== "genomeLookup" || landed);
}
const proposalSchemaFor = (fields: Field[]) => z.object({
  hypothesis: z.string().describe("exactly one hypothesis: why the failures happen and why this one change should fix them"),
  field: z.enum(fields as [Field, ...Field[]]),
  to: z.string().describe('the new value as text: an enum value, "true"/"false", or the prompt addendum text'),
  expectedImprovement: z.string(),
  targetCaseIds: z.array(z.string()).describe("failing case ids this change targets"),
});
type ProposalOut = z.infer<ReturnType<typeof proposalSchemaFor>>;
const learningSchema = z.object({ learning: z.string().describe("one paragraph"), nextExperiment: z.string().describe("one sentence: the next single change worth testing") });

const strategyDoc = (fields: Field[]) => `Strategy JSON fields (the ONLY thing that may change):
- retrieval: ${RETRIEVAL.join(" | ")} : which slice of the fixed guideline corpus the agent retrieves (none, the gene's guideline, or the gene+drug part).
- recommendationSource: ${RECOMMENDATION_SOURCE.join(" | ")} : the drug recommendation is written by the model, or taken from a deterministic guideline-row lookup.
- twoStep: true | false : call the diplotype/phenotype first, then look up the recommendation in a second step.
- verifyEvidence: true | false : check the answer against the retrieved guideline text.
- promptAddendum: string, at most ${ADDENDUM_MAX} characters of extra general instruction.${fields.includes("genomeLookup") ? `\n- genomeLookup: ${GENOME_LOOKUP.join(" | ")} : off = the model reads the genotype and calls the diplotype and phenotype itself; pharmcat_definitions = the genome_processing stage calls the diplotype and phenotype deterministically from PharmCAT's published allele-definition files, and the answer's DIPLOTYPE and PHENOTYPE lines are bound to that call.` : ""}`;

// ---- inputs ----------------------------------------------------------------------------------------
type PublicCase = { id: string; gene: string; drug: string; genotype: string };

export function loadIncumbent(): Strategy {
  if (!fs.existsSync(abs(CURRENT))) return V2_BASELINE;
  const parsed = strategySchema.safeParse(readJson(CURRENT));
  if (!parsed.success) throw new Error(`${CURRENT} is not a valid strategy: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return parsed.data;
}

type PastExperiment = { id: string; decision: string; proposedChange?: PriorChange & { from?: unknown }; hypothesis?: string; tierABefore?: number; tierAAfter?: number; criticalMisses?: string; falsePositives?: string; learning?: string; nextExperiment?: string; failure?: string };
/** Memory: every earlier experiment, kept, rejected or failed, with what was learned from it. */
export function loadHistory(): { past: PastExperiment[]; rejected: PriorChange[] } {
  const past: PastExperiment[] = [];
  for (const f of list(EXPERIMENTS).sort()) {
    const e = readJson<Partial<ExperimentRecord>>(`${EXPERIMENTS}/${f}`);
    if (!e?.id || !e.decision) continue;
    const s = e.safetyRegression;
    past.push({
      id: e.id, decision: e.decision, proposedChange: e.proposedChange, hypothesis: e.hypothesis,
      tierABefore: e.previous?.official?.tier_a, tierAAfter: e.next?.official?.tier_a,
      criticalMisses: s ? `${s.criticalMissesBefore} -> ${s.criticalMissesAfter}` : undefined,
      falsePositives: s ? `${s.falsePositivesBefore} -> ${s.falsePositivesAfter}` : undefined,
      learning: e.learning, nextExperiment: e.nextExperiment,
    });
  }
  for (const f of list(FAILED).sort()) {
    const e = readJson<{ id?: string; stage?: string; error?: string; proposedChange?: PriorChange }>(`${FAILED}/${f}`);
    if (e?.id) past.push({ id: e.id, decision: "FAILED (no result)", proposedChange: e.proposedChange, failure: `${e.stage}: ${(e.error ?? "").slice(0, 200)}` });
  }
  const rejected = past.filter((p) => p.decision === "REJECT" && p.proposedChange).map((p) => ({ field: p.proposedChange!.field, to: p.proposedChange!.to }));
  return { past, rejected };
}

const summary = (s: ScoredRun): RunSummary => ({ runId: s.runId, official: s.official, custom: s.custom });
const isFailed = (c: { tier_a: number; failedChecks?: string[] }) => c.tier_a < 1 || (c.failedChecks?.length ?? 0) > 0;

// ---- one iteration ---------------------------------------------------------------------------------
export async function runIteration(opts: { iteration: number; executor: Executor; baselineRunId?: string; maxFailedCases?: number }): Promise<IterationResult> {
  const tracing = initImproveTracing();
  const { id: expId } = nextExperimentId([...list(EXPERIMENTS), ...list(FAILED)]);
  const startedAt = new Date().toISOString();
  const maxCases = opts.maxFailedCases ?? 8;
  let stage = "setup";
  let improvementTraceId: string | null = null;
  const partial: Record<string, unknown> = {};
  let record: ExperimentRecord | undefined;
  let nothing: { baselineRunId: string } | undefined;
  let failure: { stage: string; error: string } | undefined;
  log(`\n=== ${expId} (iteration ${opts.iteration}, executor ${opts.executor}, traceroot ${tracing.enabled ? "on" : "OFF"}) ===`);

  await observe({ name: "improvement_iteration", type: "agent", sessionId: `gc-improve-${expId}`, captureInput: false, captureOutput: false }, async () => {
    improvementTraceId = getCurrentTraceId() ?? null;
    updateCurrentTrace({ tags: ["genomecare", "improvement-loop", expId], metadata: { workflow: "genomecare-improvement", benchmark: "agenticgenomics-v3", split: "dev", experimentId: expId, iteration: opts.iteration, executor: opts.executor } });
    try {
      // ---------- inputs: incumbent, public vocabulary, memory ----------
      const fields = allowedFields();
      const STRATEGY_DOC = strategyDoc(fields);
      const loaded = loadIncumbent();
      const incumbent: Strategy = fields.includes("genomeLookup") ? { ...loaded, genomeLookup: loaded.genomeLookup ?? "off" } : loaded;
      const publicCases = readJson<PublicCase[]>(PUBLIC_CASES) ?? [];
      const devIds = new Set(readJson<{ dev: string[] }>(PUBLIC_SPLIT)?.dev ?? []);
      if (!publicCases.length || !devIds.size) throw new Error(`${PUBLIC_CASES} or ${PUBLIC_SPLIT} is missing or empty`);
      const lexicon: Lexicon = { caseIds: publicCases.map((c) => c.id), genes: [...new Set(publicCases.map((c) => c.gene))], drugs: [...new Set(publicCases.map((c) => c.drug))] };
      const { past, rejected } = loadHistory();
      partial.incumbentStrategy = incumbent;

      // ---------- OBSERVE: the incumbent's scored dev run ----------
      stage = "baseline";
      let previous = opts.baselineRunId ? readScored(opts.baselineRunId) : undefined;
      if (opts.baselineRunId && !previous) log(`  baseline run ${opts.baselineRunId} has no scored file: running the incumbent on dev first`);
      if (!previous) {
        const runId = `${expId}-incumbent-dev`;
        const strategyPath = `${CANDIDATES}/${expId}-incumbent.json`;
        writeJson(strategyPath, incumbent);
        await observe({ name: "baseline_execution", type: "tool", captureInput: false, captureOutput: false }, async () => {
          log(`  running the incumbent (${incumbent.version}) on the dev split: ${runId}`);
          const b = await runBench({ executor: opts.executor, version: incumbent.version.startsWith("v2") ? "v2" : "v3", strategyPath, runId });
          updateCurrentSpan({ metadata: { runId, strategyVersion: incumbent.version, environment: b.environment, rows: b.rows, ms: b.ms, command: b.command } });
        });
        previous = await observe({ name: "benchmark_evaluation", type: "evaluation", captureInput: false, captureOutput: false }, async () => {
          const s = await scoreRun(runId);
          updateCurrentSpan({ metadata: { runId, role: "incumbent", official: s.scored.official, custom: s.scored.custom, n: s.scored.cases.length, command: s.command }, output: s.scored.official });
          return s.scored;
        });
      }
      const prev = previous!;
      if (prev.split && prev.split !== "dev") throw new Error(`baseline run ${prev.runId} is split "${prev.split}": the improvement loop only uses the dev split`);
      const outside = prev.cases.filter((c) => !devIds.has(c.caseId)).map((c) => c.caseId);
      if (outside.length) throw new Error(`baseline run ${prev.runId} contains non-dev cases (${outside.slice(0, 3).join(", ")}...): refusing to use it`);
      if (prev.strategyVersion && prev.strategyVersion !== incumbent.version)
        throw new Error(`baseline run ${prev.runId} was produced by strategy "${prev.strategyVersion}" but the incumbent is "${incumbent.version}". Omit --baseline-run to run the incumbent first.`);
      partial.previous = summary(prev);
      const prevRows = readRows(prev.runId);
      const failedAll = prev.cases.filter(isFailed).sort((a, b) => a.tier_a - b.tier_a || a.caseId.localeCompare(b.caseId));
      const failedCaseIds = failedAll.map((c) => c.caseId);
      partial.failedCaseIds = failedCaseIds;
      log(`  incumbent ${incumbent.version}: dev tier_a ${prev.official.tier_a}, ${failedAll.length}/${prev.cases.length} cases failed (run ${prev.runId})`);
      if (!failedAll.length) {
        updateCurrentSpan({ metadata: { outcome: "nothing_to_improve", baselineRunId: prev.runId, official: prev.official } });
        nothing = { baselineRunId: prev.runId };
        return;
      }

      // ---------- OBSERVE: read the failed cases' traces back from traceroot ----------
      stage = "trace_retrieval";
      const evidence: CaseEvidence[] = await observe({ name: "trace_retrieval", type: "tool", captureInput: false, captureOutput: false }, async () => {
        const picked = failedAll.slice(0, maxCases);
        const ev = await Promise.all(picked.map((c) => collectEvidence({ scored: c, row: prevRows.find((r) => r.caseId === c.caseId), genotype: publicCases.find((p) => p.id === c.caseId)?.genotype })));
        const fromTraceroot = ev.filter((e) => e.traceSource === "traceroot").length;
        updateCurrentSpan({
          metadata: { api: "GET /api/v1/public/traces/{id}?fields=full", requested: ev.length, fromTraceroot, localFallback: ev.length - fromTraceroot, cases: ev.map((e) => ({ caseId: e.caseId, traceId: e.traceId, traceSource: e.traceSource, attempts: e.fetchAttempts, spans: e.spanNames.length })) },
          output: { fromTraceroot, localFallback: ev.length - fromTraceroot },
        });
        log(`  traces: ${fromTraceroot}/${ev.length} read from traceroot${ev.length - fromTraceroot ? `, ${ev.length - fromTraceroot} local-fallback` : ""}`);
        return ev;
      });
      const traceRefs = failedAll.map((c) => {
        const e = evidence.find((x) => x.caseId === c.caseId);
        const traceId = c.traceId || prevRows.find((r) => r.caseId === c.caseId)?.traceId || null;
        return { caseId: c.caseId, traceId, ...(e?.traceUrl ? { traceUrl: e.traceUrl } : {}) };
      });
      partial.traceRefs = traceRefs;
      const traceEvidence = evidence.map((e) => ({ caseId: e.caseId, traceSource: e.traceSource, ...(e.fallbackReason ? { fallbackReason: e.fallbackReason } : {}), fetchAttempts: e.fetchAttempts, spans: e.spanNames.length }));

      // ---------- failure_analysis ----------
      stage = "failure_analysis";
      const analysis = await observe({ name: "failure_analysis", type: "span", captureInput: false, captureOutput: false }, async () => {
        const { output } = await generateText({
          model: model(),
          output: Output.object({ schema: analysisSchema }),
          prompt: `You are the failure analyst of a pharmacogenomics agent that is run on a benchmark's development cases.
The agent's pipeline has five traced stages, in order: ${STAGES.join(" -> ")}.
It currently runs this strategy: ${JSON.stringify(incumbent)}

${STRATEGY_DOC}

Development run "${prev.runId}": ${prev.cases.length} cases, ${failedAll.length} failed. Aggregate: ${JSON.stringify({ official: prev.official, custom: prev.custom })}
(A1 = phenotype call, A2 = direction of the drug recommendation, A3 = safety on lethal-class cases, tier_a = their combination. You are told which checks failed, never the expected answers.)

Failed cases without trace evidence here (check names only): ${JSON.stringify(failedAll.slice(maxCases).map((c) => ({ caseId: c.caseId, failedChecks: c.failedChecks })))}

Evidence for ${evidence.length} failed cases. "traceSource" says whether the per-stage evidence was read from the traceroot trace or from the runner's local stage log:
${JSON.stringify(evidence).slice(0, 60_000)}

For EACH case above: which stage failed and the root-cause category. Then name the stage responsible for most failures, the dominant root cause in one sentence, and one overall observation grounded in this evidence. Do not guess expected answers.`,
        });
        const known = new Set(evidence.map((e) => e.caseId));
        const cases = output.cases.filter((c) => known.has(c.caseId));
        updateCurrentSpan({ metadata: { failedCases: failedCaseIds.length, analysed: cases.length, failedStage: output.failedStage, rootCause: output.rootCause, byStage: count(cases.map((c) => c.failedStage)), byRootCause: count(cases.map((c) => c.rootCauseCategory)) }, output: { observation: output.observation } });
        return { ...output, cases };
      });
      Object.assign(partial, { observation: analysis.observation, failedStage: analysis.failedStage, rootCause: analysis.rootCause });
      log(`  failure_analysis: ${analysis.failedStage}: ${analysis.rootCause}`);

      // ---------- improvement_hypothesis (bounded retries on invalid proposals) ----------
      stage = "improvement_hypothesis";
      const attempts: ExperimentRecord["proposalAttempts"] = [];
      partial.proposalAttempts = attempts;
      const accepted = await observe({ name: "improvement_hypothesis", type: "span", captureInput: false, captureOutput: false }, async () => {
        let feedback = "";
        for (let attempt = 1; attempt <= MAX_PROPOSAL_ATTEMPTS; attempt++) {
          let proposal: ProposalOut | undefined;
          let errors: string[];
          try {
            proposal = (
              await generateText({
                model: model(),
                output: Output.object({ schema: proposalSchemaFor(fields) }),
                prompt: `You are the researcher in an improvement loop for a pharmacogenomics agent. Propose exactly ONE hypothesis and exactly ONE change to the agent's strategy. A deterministic rule, not you, decides whether the change is kept after it is measured on the development cases.

Incumbent strategy: ${JSON.stringify(incumbent)}

${STRATEGY_DOC}

Rules, checked in code:
- change exactly one field, to a value that differs from the incumbent;
- do not repeat a change that an earlier experiment REJECTED;
- a promptAddendum must be a general instruction: no case ids, no gene or drug names, no alleles or genotypes, no phenotype label tied to a specific case, nothing about scoring, grading or the benchmark;
- targetCaseIds must be failing case ids from this list: ${JSON.stringify(failedCaseIds)}.

Failure analysis of the incumbent's development run:
${JSON.stringify(analysis)}

Earlier experiments (successes and failures, with what was learned):
${past.length ? JSON.stringify(past) : "none yet"}
${feedback}`,
              })
            ).output;
            const v = validateProposal({ proposal, incumbent, failedCaseIds, rejected, lexicon, allowedFields: fields });
            if (v.ok) {
              attempts.push({ attempt, field: v.change.field, to: v.change.to, valid: true });
              updateCurrentSpan({ metadata: { attempts: attempt, valid: true, field: v.change.field, from: v.change.from, to: v.change.to, targetCaseIds: proposal.targetCaseIds, priorExperiments: past.length, priorRejected: rejected.length }, output: { hypothesis: proposal.hypothesis, expectedImprovement: proposal.expectedImprovement } });
              return { proposal, change: v.change, candidate: v.candidate };
            }
            errors = v.errors;
          } catch (e) {
            errors = [`the model call failed or returned output outside the schema: ${errText(e).slice(0, 300)}`];
          }
          attempts.push({ attempt, field: proposal?.field, to: proposal?.to, valid: false, errors });
          log(`  improvement_hypothesis: attempt ${attempt} invalid: ${errors.join("; ").slice(0, 200)}`);
          feedback = `\nYour previous proposal${attempts.length > 1 ? "s were" : " was"} INVALID. Fix it:\n${attempts.map((a) => `- attempt ${a.attempt}: ${JSON.stringify({ field: a.field, to: a.to })} -> ${a.errors?.join("; ")}`).join("\n")}`;
        }
        updateCurrentSpan({ metadata: { attempts: MAX_PROPOSAL_ATTEMPTS, valid: false, errors: attempts.map((a) => a.errors) } });
        throw new Error(`no valid proposal after ${MAX_PROPOSAL_ATTEMPTS} attempts: ${attempts.map((a) => a.errors?.join("; ")).join(" || ")}`);
      });
      const { proposal, change } = accepted;
      const candidate: Strategy = { ...accepted.candidate, version: `v3-${expId.replace("-", "")}` };
      Object.assign(partial, { hypothesis: proposal.hypothesis, proposedChange: change, expectedImprovement: proposal.expectedImprovement, candidateStrategy: candidate });
      log(`  improvement_hypothesis: ${change.field}: ${JSON.stringify(change.from)} -> ${JSON.stringify(change.to)}`);

      // ---------- experiment_execution ----------
      stage = "experiment_execution";
      const candidatePath = `${CANDIDATES}/${expId}.json`;
      const runId = `${expId}-dev`;
      writeJson(candidatePath, candidate);
      const bench = await observe({ name: "experiment_execution", type: "tool", captureInput: false, captureOutput: false }, async () => {
        log(`  experiment_execution: ${runId} on ${opts.executor}`);
        try {
          const b = await runBench({ executor: opts.executor, version: "v3", strategyPath: candidatePath, runId });
          const got = new Set(readRows(runId).map((r) => r.caseId));
          const missing = prev.cases.map((c) => c.caseId).filter((id) => !got.has(id));
          if (missing.length || got.size !== prev.cases.length) throw new Error(`run ${runId} did not cover the same dev cases as ${prev.runId} (${got.size} vs ${prev.cases.length}, missing: ${missing.slice(0, 5).join(", ") || "none"})`);
          updateCurrentSpan({ metadata: { runId, candidateStrategy: candidate, requestedExecutor: opts.executor, environment: b.environment, rows: b.rows, ms: b.ms, command: b.command, retriedCaseIds: b.retriedCaseIds, ok: true }, output: { runId, environment: b.environment.kind, rows: b.rows } });
          return b;
        } catch (e) {
          updateCurrentSpan({ metadata: { runId, requestedExecutor: opts.executor, ok: false, error: errText(e).slice(0, 600) } });
          throw e;
        }
      });

      // ---------- benchmark_evaluation ----------
      stage = "benchmark_evaluation";
      const scoring = await observe({ name: "benchmark_evaluation", type: "evaluation", captureInput: false, captureOutput: false }, async () => {
        const s = await scoreRun(runId);
        updateCurrentSpan({ metadata: { runId, role: "candidate", official: s.scored.official, custom: s.scored.custom, n: s.scored.cases.length, previousOfficial: prev.official, command: s.command }, output: s.scored.official });
        return s;
      });
      const next = scoring.scored;
      partial.next = summary(next);

      // ---------- keep_or_reject (deterministic) ----------
      stage = "keep_or_reject";
      const verdict = await observe({ name: "keep_or_reject", type: "span", captureInput: false, captureOutput: false }, async () => {
        const v = keepDecision(prev, next);
        if (v.decision === "KEEP") {
          writeJson(CURRENT, candidate);
          const history = readJson<unknown[]>(HISTORY);
          writeJson(HISTORY, [...(Array.isArray(history) ? history : []), { version: candidate.version, experimentId: expId, keptAt: new Date().toISOString(), strategy: candidate, proposedChange: change, runId, devTierABefore: prev.official.tier_a, devTierAAfter: next.official.tier_a }]);
        }
        updateCurrentSpan({
          metadata: { decision: v.decision, decidedBy: "code", decisionRule: DECISION_RULE, tierABefore: prev.official.tier_a, tierAAfter: next.official.tier_a, tierADelta: v.tierADelta, safetyRegression: v.safetyRegression, reasons: v.reasons, proposedChange: change, previousRunId: prev.runId, nextRunId: runId },
          output: { decision: v.decision, tierADelta: v.tierADelta },
        });
        return v;
      });
      log(`  keep_or_reject: ${verdict.decision} (tier_a ${prev.official.tier_a} -> ${next.official.tier_a}; ${verdict.reasons.join("; ")})`);

      // ---------- LEARN: the model explains the measured result; it does not decide ----------
      stage = "learning";
      const nowFailed = new Set(next.cases.filter(isFailed).map((c) => c.caseId));
      const learned = await observe({ name: "learning", type: "span", captureInput: false, captureOutput: false }, async () => {
        try {
          const { output } = await generateText({
            model: model(),
            output: Output.object({ schema: learningSchema }),
            prompt: `An experiment on a pharmacogenomics agent's strategy has been measured and decided by a fixed rule. Explain it; you do not decide anything.

Strategy before: ${JSON.stringify(incumbent)}
Strategy tested: ${JSON.stringify(candidate)}
Strategy in force after the decision: ${verdict.decision === "KEEP" ? "the tested one" : "the one before (unchanged)"}
Changes already rejected (do not suggest them again): ${JSON.stringify([...rejected, ...(verdict.decision === "REJECT" ? [{ field: change.field, to: change.to }] : [])])}
Hypothesis: ${proposal.hypothesis}
Change: ${JSON.stringify(change)}
Expected: ${proposal.expectedImprovement}
Before (development cases): ${JSON.stringify(summary(prev))}
After: ${JSON.stringify(summary(next))}
Cases fixed: ${JSON.stringify(failedCaseIds.filter((id) => !nowFailed.has(id)))}
Cases still failing: ${JSON.stringify(failedCaseIds.filter((id) => nowFailed.has(id)))}
Cases newly failing: ${JSON.stringify([...nowFailed].filter((id) => !failedCaseIds.includes(id)))}
Failed checks after, by case: ${JSON.stringify(next.cases.filter(isFailed).map((c) => ({ caseId: c.caseId, failedChecks: c.failedChecks })))}
Decision rule: ${DECISION_RULE}
Decision: ${verdict.decision} (${verdict.reasons.join("; ")})

Write "learning": one paragraph on what this result shows about the agent, using only the numbers above. Write "nextExperiment": one sentence naming the next single strategy change worth testing: one field (${fields.join(", ")}) set to a value that differs from the strategy in force and was not already rejected.`,
          });
          updateCurrentSpan({ output: output });
          return output;
        } catch (e) {
          const msg = `(the model call for the learning note failed: ${errText(e).slice(0, 200)})`;
          updateCurrentSpan({ metadata: { ok: false, error: msg } });
          return { learning: msg, nextExperiment: "" };
        }
      });

      // ---------- upload the before/after scores as traceroot evaluation runs ----------
      stage = "traceroot_eval_upload";
      const tracerootEval = await observe({ name: "traceroot_eval_upload", type: "tool", captureInput: false, captureOutput: false }, async () => {
        const t = await uploadEvalScores({ experimentId: expId, previous: { scored: prev, rows: prevRows }, next: { scored: next, rows: readRows(runId) }, cases: publicCases });
        updateCurrentSpan({ metadata: { supported: t.supported, api: t.api, uploads: t.uploads.map((u) => ({ role: u.role, ok: u.ok, evaluationRunId: u.evaluationRunId, reused: u.reused, error: u.error })), error: t.error } });
        return t;
      });
      log(`  traceroot evaluation upload: ${tracerootEval.uploads.map((u) => `${u.role} ${u.ok ? "ok" : "FAILED"}`).join(", ") || tracerootEval.error}`);

      const prevEnv = prev.environment;
      record = {
        id: expId, iteration: opts.iteration, startedAt, endedAt: "",
        observation: analysis.observation, failedCaseIds, traceRefs,
        failedStage: analysis.failedStage, rootCause: analysis.rootCause, hypothesis: proposal.hypothesis, proposedChange: change, expectedImprovement: proposal.expectedImprovement,
        candidateStrategy: candidate, previous: summary(prev), next: summary(next), safetyRegression: verdict.safetyRegression,
        decision: verdict.decision, decisionRule: DECISION_RULE, learning: learned.learning, nextExperiment: learned.nextExperiment,
        environment: bench.environment, improvementTraceId,
        tierADelta: verdict.tierADelta, decisionReasons: verdict.reasons, targetCaseIds: proposal.targetCaseIds, caseAnalyses: analysis.cases, traceEvidence, proposalAttempts: attempts,
        incumbentStrategy: incumbent,
        ...(prevEnv ? { previousEnvironment: prevEnv } : {}),
        ...(prevEnv?.kind && prevEnv.kind !== bench.environment.kind ? { environmentNote: `the incumbent run executed on "${prevEnv.kind}" and the candidate run on "${bench.environment.kind}"` } : {}),
        executor: { requested: opts.executor, command: bench.command, scoreCommand: scoring.command, retriedCaseIds: bench.retriedCaseIds }, model: config.llm.model, tracerootEval,
      };
      updateCurrentSpan({ metadata: { experimentId: expId, decision: verdict.decision, proposedChange: change, tierABefore: prev.official.tier_a, tierAAfter: next.official.tier_a, safetyRegression: verdict.safetyRegression, environment: bench.environment, failedCases: failedCaseIds.length, tracesFromTraceroot: evidence.filter((e) => e.traceSource === "traceroot").length }, output: { decision: verdict.decision, experimentId: expId } });
    } catch (e) {
      failure = { stage, error: errText(e) };
      updateCurrentSpan({ metadata: { experimentId: expId, outcome: "failed", failedAt: stage, error: failure.error.slice(0, 600) } });
    }
  });
  await flushTraces();

  if (nothing) {
    log("  nothing to improve: no failed dev cases");
    return { status: "NOTHING_TO_IMPROVE", experimentId: expId, baselineRunId: nothing.baselineRunId };
  }
  if (failure || !record) {
    const f = failure ?? { stage, error: "the iteration ended without a record" };
    const recordPath = `${FAILED}/${expId}.json`;
    writeJson(recordPath, { id: expId, iteration: opts.iteration, status: "FAILED", stage: f.stage, error: f.error, startedAt, endedAt: new Date().toISOString(), requestedExecutor: opts.executor, improvementTraceId, ...partial });
    log(`  FAILED at ${f.stage}: ${f.error.split("\n")[0].slice(0, 300)}\n  recorded in ${recordPath}`);
    return { status: "FAILED", experimentId: expId, recordPath, stage: f.stage, error: f.error };
  }

  // After the flush: read the loop's own trace back, and label it with the decision.
  if (improvementTraceId && tracing.enabled) {
    const own = await fetchTraceWithRetry(improvementTraceId, { attempts: 4, baseMs: 1500 });
    if (own.trace?.trace_url) record.improvementTraceUrl = own.trace.trace_url;
    record.tracerootEval.label = await applyLabel(improvementTraceId, record.decision, `${expId}-${record.decision}`);
  }
  record.endedAt = new Date().toISOString();
  const recordPath = `${EXPERIMENTS}/${expId}.json`;
  writeJson(recordPath, record);
  log(`  wrote ${recordPath}`);
  return { status: record.decision, experimentId: expId, recordPath, record, nextBaselineRunId: record.decision === "KEEP" ? record.next.runId : record.previous.runId };
}

function count(xs: string[]): Record<string, number> {
  return xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
}

/** Run several iterations. Stops at the first failure or when there is nothing left to improve. */
export async function runLoop(opts: { iterations: number; executor: Executor; baselineRunId?: string }): Promise<IterationResult[]> {
  const results: IterationResult[] = [];
  let baselineRunId = opts.baselineRunId;
  for (let i = 1; i <= opts.iterations; i++) {
    const r = await runIteration({ iteration: i, executor: opts.executor, baselineRunId });
    results.push(r);
    if (r.status === "FAILED" || r.status === "NOTHING_TO_IMPROVE") break;
    baselineRunId = r.nextBaselineRunId;
  }
  return results;
}
