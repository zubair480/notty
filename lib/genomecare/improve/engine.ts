// The V3 improvement loop: Observe -> Hypothesize -> Experiment -> Evaluate -> Keep or Reject -> Learn.
//
// traceroot is the loop's memory of what the agent did: failed cases are read back from traceroot traces,
// every stage of the loop is itself a traceroot span, and the before/after scores are uploaded as traceroot
// evaluation runs. The model analyses and proposes; code validates, executes, scores and decides.
//
// Noise control: one 20-case run of the same strategy varies by more than the keep threshold, so the
// incumbent and the candidate are each run RUNS_PER_SIDE times and the decision is made on the means.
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
import { DECISION_RULE, FIELDS, MAX_REJECTED_ADDENDA, GENOME_LOOKUP, OPTIONAL_FIELDS, RETRIEVAL, RECOMMENDATION_SOURCE, RUNS_PER_SIDE, SAFETY_CHECK, VARIANT_ROW_MATCH, ADDENDUM_MAX, V2_BASELINE, keepDecision, meanMetrics, nextExperimentId, openChanges, revertsOfKept, splitRejections, untestedCapabilities, strategyKey, strategySchema, validateProposal } from "./rules";
import type { Field, Lexicon, Metrics, PastRejection, ProposedChange, SafetyRegression, Strategy } from "./rules";
import { STAGES, answerLines, collectEvidence, contrastAnswers, fetchTraceWithRetry, scrub } from "./evidence";
import type { CaseEvidence, OtherAnswer, RunRow, ScoredCase } from "./evidence";
import { AGX_DIR, readJson, readRows, readScored, runBench, scoreRun } from "./executor";
import type { Environment, Executor, RunMeta, ScoredRun } from "./executor";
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
const SUFFIX = ["a", "b", "c", "d", "e", "f"];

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
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

type RunSummary = { runId: string; official: Metrics["official"]; custom: Metrics["custom"]; environment?: Environment };
/** `official` and `custom` are the MEANS over `runs` (the contract fields the dashboard reads). */
export type SideSummary = { runId: string; official: Metrics["official"]; custom: Metrics["custom"]; runs: RunSummary[]; mean: Metrics; spread: { tierAMin: number; tierAMax: number; tierARange: number } };
export type ExperimentRecord = {
  id: string; iteration: number; startedAt: string; endedAt: string;
  observation: string; failedCaseIds: string[]; traceRefs: { caseId: string; traceId: string | null; runId?: string; traceUrl?: string }[];
  failedStage: string; rootCause: string; hypothesis: string; proposedChange: ProposedChange; expectedImprovement: string;
  candidateStrategy: Strategy; previous: SideSummary; next: SideSummary; safetyRegression: SafetyRegression;
  decision: "KEEP" | "REJECT"; decisionRule: string; learning: string; nextExperiment: string;
  environment: Environment; improvementTraceId: string | null;
  // Beyond the contract: provenance of the evidence and of the run.
  improvementTraceUrl?: string; tierADelta: number; decisionReasons: string[]; targetCaseIds: string[];
  caseAnalyses: unknown[]; traceEvidence: { caseId: string; runId?: string; traceId?: string | null; traceUrl?: string; traceSource: string; fallbackReason?: string; fetchAttempts: number; spans: number; failedInRuns: number; failedChecks?: string[]; agentAnswer?: { phenotypeLine: string; drugLine: string }; contrastAnswers?: number }[];
  caseOutcomes: { fixed: string[]; stillFailing: string[]; newlyFailing: string[] };
  proposalAttempts: { attempt: number; field?: string; to?: unknown; valid: boolean; errors?: string[] }[];
  reopenedRejections: { id: string; field: string; to: unknown }[];
  incumbentStrategy: Strategy; environmentNote?: string;
  executor: { requested: Executor; commands: string[]; scoreCommands: string[]; retriedCaseIds: string[] }; model: string; tracerootEval: TracerootEval;
};
export type IterationResult =
  | { status: "KEEP" | "REJECT"; experimentId: string; recordPath: string; record: ExperimentRecord }
  | { status: "NOTHING_TO_IMPROVE"; experimentId: string; baselineRunId: string }
  | { status: "SEARCH_EXHAUSTED"; experimentId: string; incumbent: string }
  | { status: "FAILED"; experimentId: string; recordPath: string; stage: string; error: string };

// ---- model output schemas (closed) ---------------------------------------------------------------
const ROOT_CAUSES = ["genotype_misread", "phenotype_mapping_wrong", "phenotype_hedged", "guideline_evidence_missing", "wrong_guideline_row", "recommendation_direction_wrong", "recommendation_too_weak", "evidence_ignored_by_model", "safety_check_missed", "answer_format_violation", "other"] as const;
const analysisSchema = z.object({
  cases: z.array(z.object({ caseId: z.string(), failedStage: z.enum(STAGES), rootCauseCategory: z.enum(ROOT_CAUSES), explanation: z.string().describe("what the trace shows for this case: cite the stage output or flag you relied on") })),
  failedStage: z.enum(STAGES).describe("the stage responsible for most failures"),
  rootCause: z.string().describe("one sentence: the dominant root cause across the failed cases"),
  observation: z.string().describe("one overall observation, 2-4 sentences, grounded in the trace evidence"),
});
/** Optional fields are offered only once the shared contract and the runner both define them. */
export function allowedFields(): Field[] {
  const text = (p: string) => {
    try {
      return fs.readFileSync(abs(p), "utf8");
    } catch {
      return "";
    }
  };
  const contract = text("bench/agx/CONTRACT.md");
  const runner = text("lib/genomecare/bench/data.ts");
  return FIELDS.filter((f) => !(OPTIONAL_FIELDS as readonly string[]).includes(f) || (contract.includes(f) && runner.includes(f)));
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

const PIPELINE_DOC = `Who writes each line of the answer (read the flags of a case to see which path it took):
- DIPLOTYPE and PHENOTYPE: written by the model in medication_check. When genomeLookup finds a definition match (flag genotype_from_pharmcat_definitions) both lines are replaced by the deterministic call.
- DRUG: written by the model in medication_check. With recommendationSource guideline_row or guideline_action, code in evidence_verification REPLACES it when a guideline row was matched and its action could be read (flag recommendation_from_guideline_action). safetyCheck can rewrite it once more in safety_validation.
- A case flagged no_guideline_row_matched or guideline_action_no_row had no row matched: its DRUG line is still the model's own. A case flagged guideline_action_unreadable matched a row whose action the code could not read: also the model's own.
- promptAddendum only changes what the model writes. It cannot change a line that code replaces afterwards, so it cannot help a case whose DRUG line carries recommendation_from_guideline_action. For a case with no matched row, only a change that lets a row be found (retrieval, variantRowMatch), noTableRecommendation where the section has no recommendation table at all (then the flag is recommendation_from_guideline_text), or the model's own wording, can change the DRUG line.`;

const strategyDoc = (fields: Field[]) => `${PIPELINE_DOC}

Strategy JSON fields (the ONLY thing that may change):
- retrieval: ${RETRIEVAL.join(" | ")} : which slice of the fixed guideline corpus the agent retrieves (none, the gene's guideline, or the gene+drug part).
- recommendationSource: ${RECOMMENDATION_SOURCE.join(" | ")} : model = the drug recommendation is written by the model; guideline_row = the DRUG line is the matched guideline row's text, verbatim; guideline_action = deterministic: the DRUG line states the matched row's action in fixed plain words (avoid / consider an alternative / reduce the dose / increase the dose / standard dosing) followed by the row's text, and is left as the model wrote it when no row matches or the row's action cannot be read.
- twoStep: true | false : call the diplotype/phenotype first, then look up the recommendation in a second step.
- verifyEvidence: true | false : check the answer against the retrieved guideline text.
- promptAddendum: string, at most ${ADDENDUM_MAX} characters : text appended to the prompt of the medication_check stage (the model call that writes the answer). This is the one field where you write the value yourself.${fields.includes("genomeLookup") ? `\n- genomeLookup: ${GENOME_LOOKUP.join(" | ")} : off = the model reads the genotype and calls the diplotype and phenotype itself; pharmcat_definitions = the genome_processing stage calls the diplotype and phenotype deterministically from PharmCAT's published allele-definition files, and the answer's DIPLOTYPE and PHENOTYPE lines are bound to that call.` : ""}${fields.includes("safetyCheck") ? `\n- safetyCheck: ${SAFETY_CHECK.join(" | ")} : off = the DRUG line is left as written; guideline_avoid = deterministic: when the matched guideline row says avoid or contraindicated, the DRUG line must say so.` : ""}${fields.includes("variantRowMatch") ? `\n- variantRowMatch: ${VARIANT_ROW_MATCH.join(" | ")} : off = a guideline row is only found through the phenotype (or HLA carrier status, or a listed diplotype); stated_variant = deterministic: when that finds no row, the row is looked up by the variant the case states (an rsID or variant name that appears in the row's own genotype cells), so tables keyed by variant instead of phenotype can be used by recommendationSource and safetyCheck. It does nothing when the case states no variant or more than one row fits.` : ""}${fields.includes("noTableRecommendation") ? `\n- noTableRecommendation: off | section_text : off = when the drug's guideline section has no recommendation table (flags no_guideline_row_matched and guideline_action_no_row with "0 table(s)" in the evidence_verification note) the DRUG line stays the model's own; section_text = deterministic: in that situation the DRUG line is bound to the section's own text, either the sentence that names this gene's metabolizer phenotype, or a dose grid whose columns are this gene's diplotypes (the patient's column compared with the reference diplotype's), stated in the same fixed action words as guideline_action followed by the quoted text (flag recommendation_from_guideline_text). It does nothing when the section has a recommendation table, when no sentence or grid fits, or when the text points more than one way.` : ""}`;

// ---- inputs ----------------------------------------------------------------------------------------
type PublicCase = { id: string; gene: string; drug: string; genotype: string };

export function loadIncumbent(): Strategy {
  if (!fs.existsSync(abs(CURRENT))) return V2_BASELINE;
  const parsed = strategySchema.safeParse(readJson(CURRENT));
  if (!parsed.success) throw new Error(`${CURRENT} is not a valid strategy: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return parsed.data;
}

type PastExperiment = { id: string; decision: string; proposedChange?: { field: string; from?: unknown; to: unknown }; testedAgainst?: string; status?: string; hypothesis?: string; tierABefore?: number; tierAAfter?: number; criticalMisses?: string; falsePositives?: string; learning?: string; nextExperiment?: string; failure?: string };
/** Memory: every earlier experiment, kept, rejected or failed, with what was learned from it. */
export function loadHistory(incumbent: Strategy): { past: PastExperiment[]; blocked: PastRejection[]; reopened: PastRejection[] } {
  const past: PastExperiment[] = [];
  const rejections: PastRejection[] = [];
  for (const f of list(EXPERIMENTS).sort()) {
    const e = readJson<Partial<ExperimentRecord>>(`${EXPERIMENTS}/${f}`);
    if (!e?.id || !e.decision) continue;
    const s = e.safetyRegression;
    if (e.decision === "REJECT" && e.proposedChange) rejections.push({ id: e.id, field: e.proposedChange.field, to: e.proposedChange.to, incumbent: e.incumbentStrategy, runsPerSide: e.next?.runs?.length ?? 1, tierADelta: e.tierADelta, safetyOk: e.safetyRegression?.ok });
    past.push({
      id: e.id, decision: e.decision, proposedChange: e.proposedChange, testedAgainst: e.incumbentStrategy?.version, hypothesis: e.hypothesis,
      tierABefore: e.previous?.official?.tier_a, tierAAfter: e.next?.official?.tier_a,
      criticalMisses: s ? `${s.criticalMissesBefore} -> ${s.criticalMissesAfter}` : undefined,
      falsePositives: s ? `${s.falsePositivesBefore} -> ${s.falsePositivesAfter}` : undefined,
      learning: e.learning, nextExperiment: e.nextExperiment,
    });
  }
  const { blocked, reopened } = splitRejections(rejections, incumbent);
  for (const p of past) {
    if (p.decision !== "REJECT") continue;
    p.status = blocked.some((b) => b.id === p.id)
      ? "BLOCKED: rejected against the current incumbent strategy, may not be proposed again"
      : reopened.some((r) => r.id === p.id)
        ? strategyKey(rejections.find((r) => r.id === p.id)?.incumbent) === strategyKey(incumbent)
          ? `INCONCLUSIVE, MEASURE AGAIN: rejected against the current incumbent with fewer runs per side than the rule now uses (${RUNS_PER_SIDE}), although its mean was above the incumbent's; it is open to be measured again`
          : `OPEN AGAIN: rejected against a different incumbent (${p.testedAgainst ?? "unknown"}); the incumbent has changed since, so this change may be proposed again`
        : "rejected against a different incumbent, and rejected again since";
  }
  for (const f of list(FAILED).sort()) {
    const e = readJson<{ id?: string; status?: string; stage?: string; error?: string; proposedChange?: PastExperiment["proposedChange"]; incumbentStrategy?: Strategy }>(`${FAILED}/${f}`);
    if (e?.id) past.push({ id: e.id, decision: "NO RESULT", status: `${e.status ?? "FAILED"}: produced no valid measurement, so the change is untested and may be proposed`, proposedChange: e.proposedChange, testedAgainst: e.incumbentStrategy?.version, failure: `${e.stage}: ${(e.error ?? "").slice(0, 200)}` });
  }
  return { past, blocked, reopened };
}

const runSummary = (s: ScoredRun): RunSummary => ({ runId: s.runId, official: s.official, custom: s.custom, ...(s.environment ? { environment: s.environment } : {}) });
function side(runs: ScoredRun[]): SideSummary {
  const { mean, spread } = meanMetrics(runs);
  return { runId: runs.map((r) => r.runId).join("+"), official: mean.official, custom: mean.custom, runs: runs.map(runSummary), mean, spread };
}
const isFailed = (c: { tier_a: number; failedChecks?: string[] }) => c.tier_a < 1 || (c.failedChecks?.length ?? 0) > 0;
/** Case ids that failed in at least one of the runs. */
const failedIn = (runs: ScoredRun[]) => new Set(runs.flatMap((r) => r.cases.filter(isFailed).map((c) => c.caseId)));

/**
 * Scored dev runs that measured exactly this strategy: same behaviour (from the run's own metadata), all
 * 20 dev cases and nothing else, no runner errors. Held-out runs can never match (their cases are not dev).
 */
export function findRunsOf(strategy: Strategy, devIds: Set<string>, envKind: string | undefined, only?: string[]): ScoredRun[] {
  let files: string[] = [];
  try {
    files = fs.readdirSync(abs(AGX_DIR)).filter((f) => f.endsWith(".scored.json")).sort();
  } catch {}
  const out: ScoredRun[] = [];
  for (const f of files) {
    const runId = f.replace(/\.scored\.json$/, "");
    if (only && !only.includes(runId)) continue;
    const scored = readScored(runId);
    const meta = readJson<RunMeta>(`${AGX_DIR}/${runId}.jsonl.meta.json`);
    if (!scored || !meta?.strategy || strategyKey(meta.strategy as Strategy) !== strategyKey(strategy)) continue;
    if (scored.cases.length !== devIds.size || scored.cases.some((c) => !devIds.has(c.caseId))) continue;
    if (readRows(runId).some((r) => r.error)) continue;
    if (!only && envKind && meta.environment?.kind !== envKind) continue;
    out.push({ ...scored, environment: scored.environment ?? meta.environment });
  }
  return out;
}

/**
 * What each dev case was answered in every clean, scored, full dev run on disk (any agent version), with the
 * scores it got. Dev cases only: a run that contains any other case is skipped, so held-out runs never enter.
 */
export function devAnswerHistory(devIds: Set<string>, exclude: string[] = []): Map<string, OtherAnswer[]> {
  const out = new Map<string, OtherAnswer[]>();
  let files: string[] = [];
  try {
    files = fs.readdirSync(abs(AGX_DIR)).filter((f) => f.endsWith(".scored.json")).sort();
  } catch {}
  for (const f of files) {
    const runId = f.replace(/\.scored\.json$/, "");
    if (exclude.includes(runId)) continue;
    const scored = readScored(runId);
    if (!scored || scored.cases.length !== devIds.size || scored.cases.some((c) => !devIds.has(c.caseId))) continue;
    const rows = readRows(runId);
    if (!rows.length || rows.some((r) => r.error)) continue;
    for (const c of scored.cases) {
      const row = rows.find((r) => r.caseId === c.caseId);
      if (!row?.raw) continue;
      out.set(c.caseId, [...(out.get(c.caseId) ?? []), { runId, strategyVersion: row.strategyVersion, ...answerLines(row.raw), A1: c.A1, A2: c.A2, A3: c.A3 }]);
    }
  }
  return out;
}

// ---- one iteration ---------------------------------------------------------------------------------
export async function runIteration(opts: { iteration: number; executor: Executor; baselineRunIds?: string[]; maxFailedCases?: number }): Promise<IterationResult> {
  const tracing = initImproveTracing();
  const { id: expId } = nextExperimentId([...list(EXPERIMENTS), ...list(FAILED)]);
  const startedAt = new Date().toISOString();
  const maxCases = opts.maxFailedCases ?? 20; // every failed dev case gets trace evidence (there are 20 dev cases)
  const envKind = opts.executor === "smol" ? "smol-microvm" : "local";
  let stage = "setup";
  let improvementTraceId: string | null = null;
  const partial: Record<string, unknown> = {};
  let record: ExperimentRecord | undefined;
  let nothing: { baselineRunId: string } | undefined;
  let exhausted: { incumbent: string } | undefined;
  let failure: { stage: string; error: string } | undefined;
  log(`\n=== ${expId} (iteration ${opts.iteration}, executor ${opts.executor}, traceroot ${tracing.enabled ? "on" : "OFF"}) ===`);

  await observe({ name: "improvement_iteration", type: "agent", sessionId: `gc-improve-${expId}`, captureInput: false, captureOutput: false }, async () => {
    improvementTraceId = getCurrentTraceId() ?? null;
    updateCurrentTrace({ tags: ["genomecare", "improvement-loop", expId], metadata: { workflow: "genomecare-improvement", benchmark: "agenticgenomics-v3", split: "dev", experimentId: expId, iteration: opts.iteration, executor: opts.executor } });
    const commands: string[] = [];
    const scoreCommands: string[] = [];
    const retried: string[] = [];
    /** Run one dev pass of a strategy on the requested executor and score it, each as its own span. */
    const execute = async (spanName: string, role: string, version: "v2" | "v3", strategyPath: string, runId: string, strategyVersion: string): Promise<ScoredRun> => {
      const b = await observe({ name: spanName, type: "tool", captureInput: false, captureOutput: false }, async () => {
        log(`  ${spanName}: ${runId} on ${opts.executor}`);
        try {
          const r = await runBench({ executor: opts.executor, version, strategyPath, runId });
          updateCurrentSpan({ metadata: { runId, role, strategyVersion, requestedExecutor: opts.executor, environment: r.environment, rows: r.rows, ms: r.ms, command: r.command, retriedCaseIds: r.retriedCaseIds, ok: true }, output: { runId, environment: r.environment.kind, rows: r.rows } });
          return r;
        } catch (e) {
          updateCurrentSpan({ metadata: { runId, role, requestedExecutor: opts.executor, ok: false, error: errText(e).slice(0, 600) } });
          throw e;
        }
      });
      commands.push(b.command);
      retried.push(...b.retriedCaseIds);
      return observe({ name: "benchmark_evaluation", type: "evaluation", captureInput: false, captureOutput: false }, async () => {
        const s = await scoreRun(runId);
        scoreCommands.push(s.command);
        updateCurrentSpan({ metadata: { runId, role, strategyVersion, official: s.scored.official, custom: s.scored.custom, n: s.scored.cases.length, command: s.command }, output: s.scored.official });
        return { ...s.scored, environment: s.scored.environment ?? b.environment };
      });
    };

    try {
      // ---------- inputs: incumbent, public vocabulary, memory ----------
      const fields = allowedFields();
      const STRATEGY_DOC = strategyDoc(fields);
      const loaded = loadIncumbent();
      const incumbent: Strategy = { ...loaded };
      for (const f of OPTIONAL_FIELDS) if (fields.includes(f) && incumbent[f] === undefined) Object.assign(incumbent, { [f]: "off" });
      const publicCases = readJson<PublicCase[]>(PUBLIC_CASES) ?? [];
      const devIds = new Set(readJson<{ dev: string[] }>(PUBLIC_SPLIT)?.dev ?? []);
      if (!publicCases.length || !devIds.size) throw new Error(`${PUBLIC_CASES} or ${PUBLIC_SPLIT} is missing or empty`);
      const lexicon: Lexicon = { caseIds: publicCases.map((c) => c.id), genes: [...new Set(publicCases.map((c) => c.gene))], drugs: [...new Set(publicCases.map((c) => c.drug))] };
      const { past, blocked, reopened } = loadHistory(incumbent);
      const keptHistory = readJson<{ proposedChange?: { field: string; from: unknown; to: unknown } }[]>(HISTORY);
      const reverts = revertsOfKept(Array.isArray(keptHistory) ? keptHistory : [], incumbent);
      // Tried first: capabilities never measured, then inconclusive results that the current rule measures again.
      const untested = [
        ...untestedCapabilities(past.filter((p) => p.proposedChange && p.decision !== "NO RESULT").map((p) => ({ field: p.proposedChange!.field, to: p.proposedChange!.to })), incumbent, fields),
        ...reopened.filter((r) => strategyKey(r.incumbent) === strategyKey(incumbent)).map((r) => ({ field: r.field, to: r.to })),
      ];
      partial.incumbentStrategy = incumbent;
      const priority0 = untested;
      const open = openChanges(incumbent, blocked, reverts, fields);
      if (!open.closedValue.length && !open.promptAddendumOpen && !priority0.length) {
        // Every change the strategy schema allows has been measured against this incumbent: nothing left to run.
        updateCurrentSpan({ metadata: { outcome: "search_exhausted", incumbent: incumbent.version, rejectedAgainstIncumbent: blocked.map((b) => ({ id: b.id, field: b.field, to: b.to })) } });
        exhausted = { incumbent: incumbent.version };
        return;
      }

      // ---------- OBSERVE: two scored dev runs of exactly the incumbent strategy ----------
      stage = "baseline";
      if (opts.baselineRunIds?.length) {
        const ok = findRunsOf(incumbent, devIds, undefined, opts.baselineRunIds).map((r) => r.runId);
        const bad = opts.baselineRunIds.filter((id) => !ok.includes(id));
        if (bad.length) throw new Error(`--baseline-run ${bad.join(", ")}: not a clean, scored, full dev run of the incumbent strategy "${incumbent.version}" (needs the same strategy in its meta.json, all ${devIds.size} dev cases, no runner errors, a .scored.json)`);
      }
      const prevRuns = [...(opts.baselineRunIds?.length ? findRunsOf(incumbent, devIds, undefined, opts.baselineRunIds) : []), ...findRunsOf(incumbent, devIds, envKind).filter((r) => !opts.baselineRunIds?.includes(r.runId))].slice(0, RUNS_PER_SIDE);
      if (prevRuns.length) log(`  incumbent ${incumbent.version}: reusing scored dev run(s) ${prevRuns.map((r) => r.runId).join(", ")}`);
      if (prevRuns.length < RUNS_PER_SIDE) {
        const strategyPath = `${CANDIDATES}/${expId}-incumbent.json`;
        writeJson(strategyPath, incumbent);
        const taken = new Set(fs.readdirSync(abs(AGX_DIR)).map((f) => f.split(".jsonl")[0].split(".scored")[0]));
        for (const sfx of ["a", "b", "c", "d", "e", "f"].slice(prevRuns.length)) {
          if (prevRuns.length >= RUNS_PER_SIDE) break;
          const runId = `${incumbent.version}-dev-${sfx}`;
          if (taken.has(runId)) continue;
          prevRuns.push(await execute("baseline_execution", "incumbent", incumbent.version.startsWith("v2") ? "v2" : "v3", strategyPath, runId, incumbent.version));
        }
        if (prevRuns.length < RUNS_PER_SIDE) throw new Error(`could not obtain ${RUNS_PER_SIDE} dev runs of the incumbent`);
      }
      const previous = side(prevRuns);
      partial.previous = previous;
      const prevRows = new Map(prevRuns.map((r) => [r.runId, readRows(r.runId)]));

      // A case counts as failed if it failed in either incumbent run; its evidence comes from its worst run.
      const byCase = new Map<string, { scored: ScoredCase; runId: string; failedInRuns: number; meanTierA: number }>();
      for (const id of devIds) {
        const seen = prevRuns.map((r) => ({ runId: r.runId, c: r.cases.find((c) => c.caseId === id)! }));
        const failedRuns = seen.filter((s) => isFailed(s.c));
        if (!failedRuns.length) continue;
        const worst = failedRuns.sort((a, b) => a.c.tier_a - b.c.tier_a)[0];
        byCase.set(id, { scored: worst.c, runId: worst.runId, failedInRuns: failedRuns.length, meanTierA: seen.reduce((n, s) => n + s.c.tier_a, 0) / seen.length });
      }
      const failedAll = [...byCase.entries()].sort((a, b) => a[1].meanTierA - b[1].meanTierA || a[0].localeCompare(b[0]));
      const failedCaseIds = failedAll.map(([id]) => id);
      partial.failedCaseIds = failedCaseIds;
      log(`  incumbent ${incumbent.version}: mean dev tier_a ${r4(previous.official.tier_a)} over ${prevRuns.map((r) => `${r.runId} (${r4(r.official.tier_a)})`).join(", ")}; ${failedAll.length}/${devIds.size} cases failed in at least one run`);
      if (!failedAll.length) {
        updateCurrentSpan({ metadata: { outcome: "nothing_to_improve", baselineRunIds: prevRuns.map((r) => r.runId), official: previous.official } });
        nothing = { baselineRunId: previous.runId };
        return;
      }

      // ---------- OBSERVE: read the failed cases' traces back from traceroot ----------
      stage = "trace_retrieval";
      const history = devAnswerHistory(devIds);
      const evidence: (CaseEvidence & { runId: string; failedInRuns: number; otherRuns: OtherAnswer[] })[] = await observe({ name: "trace_retrieval", type: "tool", captureInput: false, captureOutput: false }, async () => {
        const picked = failedAll.slice(0, maxCases);
        const ev = await Promise.all(
          picked.map(async ([id, f]) => {
            const row: RunRow | undefined = prevRows.get(f.runId)?.find((r) => r.caseId === id);
            const otherRuns = contrastAnswers((history.get(id) ?? []).filter((a) => a.runId !== f.runId));
            return { ...(await collectEvidence({ scored: f.scored, row, genotype: publicCases.find((p) => p.id === id)?.genotype })), runId: f.runId, failedInRuns: f.failedInRuns, otherRuns };
          }),
        );
        const fromTraceroot = ev.filter((e) => e.traceSource === "traceroot").length;
        updateCurrentSpan({
          metadata: { api: "GET /api/v1/public/traces/{id}?fields=full", requested: ev.length, fromTraceroot, localFallback: ev.length - fromTraceroot, cases: ev.map((e) => ({ caseId: e.caseId, runId: e.runId, traceId: e.traceId, traceSource: e.traceSource, attempts: e.fetchAttempts, spans: e.spanNames.length })) },
          output: { fromTraceroot, localFallback: ev.length - fromTraceroot },
        });
        log(`  traces: ${fromTraceroot}/${ev.length} read from traceroot${ev.length - fromTraceroot ? `, ${ev.length - fromTraceroot} local-fallback` : ""}`);
        return ev;
      });
      const traceRefs = failedAll.map(([id, f]) => {
        const e = evidence.find((x) => x.caseId === id);
        const traceId = f.scored.traceId || prevRows.get(f.runId)?.find((r) => r.caseId === id)?.traceId || null;
        return { caseId: id, traceId, runId: f.runId, ...(e?.traceUrl ? { traceUrl: e.traceUrl } : {}) };
      });
      partial.traceRefs = traceRefs;
      const traceEvidence = evidence.map((e) => ({ caseId: e.caseId, runId: e.runId, traceId: e.traceId, ...(e.traceUrl ? { traceUrl: e.traceUrl } : {}), traceSource: e.traceSource, ...(e.fallbackReason ? { fallbackReason: e.fallbackReason } : {}), fetchAttempts: e.fetchAttempts, spans: e.spanNames.length, failedInRuns: e.failedInRuns, failedChecks: e.failedChecks, agentAnswer: answerLines(e.agentOutput), contrastAnswers: e.otherRuns.length }));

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

The strategy was run ${prevRuns.length} times on the same ${devIds.size} development cases (runs ${prevRuns.map((r) => r.runId).join(", ")}). Mean over the runs: ${JSON.stringify({ official: previous.official, custom: previous.custom })}
(A1 = phenotype call, A2 = direction of the drug recommendation, A3 = safety on lethal-class cases, tier_a = their combination. You are told which checks failed, never the expected answers.)
${failedAll.length} cases failed in at least one run. "failedInRuns" says in how many of the ${prevRuns.length} runs a case failed: ${prevRuns.length} means it fails consistently, 1 means it is unstable.

Failed cases without trace evidence here (check names only): ${JSON.stringify(failedAll.slice(maxCases).map(([id, f]) => ({ caseId: id, failedChecks: f.scored.failedChecks, failedInRuns: f.failedInRuns })))}

Evidence for ${evidence.length} failed cases, each from the run where it scored worst. "traceSource" says whether the per-stage evidence was read from the traceroot trace or from the runner's local stage log:
${JSON.stringify(evidence).slice(0, 140_000)}

"otherRuns" lists answers the same case received in other development runs (other strategies, the plain-model baseline, or another run of this strategy) with the scores each got. Compare them with the failing answer: when the genotype call and the matched guideline row are the same but the scores differ, the difference is in how the answer line is worded or in which action it names. Say so when you see it, and quote both lines.

For EACH case above: which stage failed, the root-cause category, and what the trace shows (quote the stage output, note or flag you relied on). Then name the stage responsible for most failures, the dominant root cause in one sentence, and one overall observation grounded in this evidence. Do not guess expected answers.`,
        });
        const known = new Set(evidence.map((e) => e.caseId));
        const cases = output.cases.filter((c) => known.has(c.caseId));
        updateCurrentSpan({ metadata: { failedCases: failedCaseIds.length, analysed: cases.length, failedStage: output.failedStage, rootCause: output.rootCause, byStage: count(cases.map((c) => c.failedStage)), byRootCause: count(cases.map((c) => c.rootCauseCategory)) }, output: { observation: output.observation } });
        return { ...output, cases };
      });
      Object.assign(partial, { observation: analysis.observation, failedStage: analysis.failedStage, rootCause: analysis.rootCause, caseAnalyses: analysis.cases });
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
                prompt: `You are the researcher in an improvement loop for a pharmacogenomics agent. Propose exactly ONE hypothesis and exactly ONE change to the agent's strategy. A deterministic rule, not you, decides whether the change is kept after it is measured twice on the development cases.

Incumbent strategy: ${JSON.stringify(incumbent)}

${STRATEGY_DOC}

Rules, checked in code:
- change exactly one field, to a value that differs from the incumbent;
- do not repeat a change that was REJECTED against the current incumbent (marked BLOCKED below). A change rejected against an earlier, different incumbent is marked OPEN AGAIN and may be proposed: the agent has changed since, so the old result no longer settles it;
- capabilities that no experiment has measured yet are tried before anything else${untested.length ? ` (still unmeasured: ${JSON.stringify(untested)}; your proposal must be one of these)` : " (none unmeasured now)"};
- do not undo a change the loop kept (not allowed now: ${JSON.stringify(reverts)});
- at most ${MAX_REJECTED_ADDENDA} prompt addenda may be rejected against one incumbent; after that promptAddendum is closed until the incumbent changes;
- changes still OPEN against this incumbent, computed in code (anything else will be refused): ${JSON.stringify(open.closedValue)}${open.promptAddendumOpen ? "; promptAddendum (your own text)" : "; promptAddendum is CLOSED"};
- targetCaseIds must be failing case ids from this list: ${JSON.stringify(failedCaseIds)}. Target only cases whose failing line your change can actually alter (see "Who writes each line").

About promptAddendum: you may write a concrete instruction for the medication_check prompt, derived from what the traces below show about how the answer is written (for example, how the recommendation must be worded when the retrieved guideline text says to avoid a drug, or what to do when the guideline gives a dose change). It must be a general instruction that holds for any case: no case ids, no gene or drug names, no alleles or genotypes, no phenotype label tied to a specific case, nothing about scoring, grading or the benchmark. At most ${ADDENDUM_MAX} characters.

Failure analysis of the incumbent's development runs (per case: what the trace showed):
${JSON.stringify(analysis)}

Earlier experiments (successes and failures, with what was learned and whether each rejected change is BLOCKED or OPEN AGAIN):
${past.length ? JSON.stringify(past) : "none yet"}
${feedback}`,
              })
            ).output;
            const v = validateProposal({ proposal, incumbent, failedCaseIds, rejected: blocked, lexicon, allowedFields: fields, reverts, untested });
            if (v.ok) {
              attempts.push({ attempt, field: v.change.field, to: v.change.to, valid: true });
              updateCurrentSpan({ metadata: { attempts: attempt, valid: true, field: v.change.field, from: v.change.from, to: v.change.to, targetCaseIds: proposal.targetCaseIds, priorExperiments: past.length, blockedRejections: blocked.length, reopenedRejections: reopened.length }, output: { hypothesis: proposal.hypothesis, expectedImprovement: proposal.expectedImprovement } });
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

      // ---------- experiment_execution + benchmark_evaluation, twice ----------
      stage = "experiment_execution";
      const candidatePath = `${CANDIDATES}/${expId}.json`;
      writeJson(candidatePath, candidate);
      const nextRuns: ScoredRun[] = [];
      for (const sfx of SUFFIX.slice(0, RUNS_PER_SIDE)) {
        const s = await execute("experiment_execution", "candidate", "v3", candidatePath, `${expId}-dev-${sfx}`, candidate.version);
        const got = new Set(s.cases.map((c) => c.caseId));
        if (got.size !== devIds.size || [...devIds].some((id) => !got.has(id))) throw new Error(`run ${s.runId} did not cover the same ${devIds.size} dev cases as the incumbent runs`);
        nextRuns.push(s);
      }
      const next = side(nextRuns);
      partial.next = next;
      const environment = nextRuns[0].environment ?? { kind: envKind };

      // ---------- keep_or_reject (deterministic, on the means) ----------
      stage = "keep_or_reject";
      const verdict = await observe({ name: "keep_or_reject", type: "span", captureInput: false, captureOutput: false }, async () => {
        const v = keepDecision(previous.mean, next.mean);
        if (v.decision === "KEEP") {
          writeJson(CURRENT, candidate);
          const history = readJson<unknown[]>(HISTORY);
          writeJson(HISTORY, [...(Array.isArray(history) ? history : []), { version: candidate.version, experimentId: expId, keptAt: new Date().toISOString(), strategy: candidate, proposedChange: change, runIds: nextRuns.map((r) => r.runId), devTierABefore: previous.official.tier_a, devTierAAfter: next.official.tier_a }]);
        }
        updateCurrentSpan({
          metadata: { decision: v.decision, decidedBy: "code", decisionRule: DECISION_RULE, meanTierABefore: previous.official.tier_a, meanTierAAfter: next.official.tier_a, tierADelta: v.tierADelta, runsBefore: previous.runs.map((r) => ({ runId: r.runId, tier_a: r.official.tier_a })), runsAfter: next.runs.map((r) => ({ runId: r.runId, tier_a: r.official.tier_a })), spreadBefore: previous.spread, spreadAfter: next.spread, safetyRegression: v.safetyRegression, reasons: v.reasons, proposedChange: change },
          output: { decision: v.decision, tierADelta: v.tierADelta },
        });
        return v;
      });
      log(`  keep_or_reject: ${verdict.decision} (mean tier_a ${r4(previous.official.tier_a)} -> ${r4(next.official.tier_a)}; runs ${nextRuns.map((r) => r4(r.official.tier_a)).join(", ")}; ${verdict.reasons.join("; ")})`);

      // ---------- LEARN: the model explains the measured result; it does not decide ----------
      stage = "learning";
      const before = failedIn(prevRuns);
      const after = failedIn(nextRuns);
      const caseOutcomes = { fixed: failedCaseIds.filter((id) => !after.has(id)), stillFailing: failedCaseIds.filter((id) => after.has(id)), newlyFailing: [...after].filter((id) => !before.has(id)).sort() };
      const nowBlocked = [...blocked.map((b) => ({ field: b.field, to: b.to })), ...(verdict.decision === "REJECT" ? [{ field: change.field, to: change.to }] : [])];
      const learned = await observe({ name: "learning", type: "span", captureInput: false, captureOutput: false }, async () => {
        try {
          const { output } = await generateText({
            model: model(),
            output: Output.object({ schema: learningSchema }),
            prompt: `An experiment on a pharmacogenomics agent's strategy has been measured and decided by a fixed rule. Explain it; you do not decide anything.

Strategy before: ${JSON.stringify(incumbent)}
Strategy tested: ${JSON.stringify(candidate)}
Strategy in force after the decision: ${verdict.decision === "KEEP" ? "the tested one" : "the one before (unchanged)"}
Changes rejected against the strategy now in force (do not suggest them again): ${JSON.stringify(verdict.decision === "KEEP" ? [] : nowBlocked)}
Hypothesis: ${proposal.hypothesis}
Change: ${JSON.stringify(change)}
Expected: ${proposal.expectedImprovement}
Before, ${prevRuns.length} runs of the development cases: ${JSON.stringify(previous.runs.map((r) => ({ runId: r.runId, official: r.official, custom: r.custom })))} mean ${JSON.stringify(previous.mean)}
After, ${nextRuns.length} runs: ${JSON.stringify(next.runs.map((r) => ({ runId: r.runId, official: r.official, custom: r.custom })))} mean ${JSON.stringify(next.mean)}
A case counts as failing if it failed in at least one run of that side.
Cases fixed: ${JSON.stringify(caseOutcomes.fixed)}
Cases still failing: ${JSON.stringify(caseOutcomes.stillFailing)}
Cases newly failing: ${JSON.stringify(caseOutcomes.newlyFailing)}
Failed checks after, by case and run: ${JSON.stringify(nextRuns.map((r) => ({ runId: r.runId, failed: r.cases.filter(isFailed).map((c) => ({ caseId: c.caseId, failedChecks: c.failedChecks })) })))}
Decision rule: ${DECISION_RULE}
Decision: ${verdict.decision} (${verdict.reasons.join("; ")})

Write "learning": one paragraph on what this result shows about the agent, using only the numbers above; say whether the difference between the means is larger than the spread between runs of the same strategy. Write "nextExperiment": one sentence naming the next single strategy change worth testing: one field (${fields.join(", ")}) set to a value that differs from the strategy in force and is not in the rejected list above.`,
          });
          updateCurrentSpan({ output: output });
          return output;
        } catch (e) {
          const msg = `(the model call for the learning note failed: ${errText(e).slice(0, 200)})`;
          updateCurrentSpan({ metadata: { ok: false, error: msg } });
          return { learning: msg, nextExperiment: "" };
        }
      });

      // ---------- upload every run's scores as traceroot evaluation runs ----------
      stage = "traceroot_eval_upload";
      const tracerootEval = await observe({ name: "traceroot_eval_upload", type: "tool", captureInput: false, captureOutput: false }, async () => {
        const t = await uploadEvalScores({
          experimentId: expId,
          previous: prevRuns.map((s) => ({ scored: s, rows: prevRows.get(s.runId) ?? [] })),
          next: nextRuns.map((s) => ({ scored: s, rows: readRows(s.runId) })),
          cases: publicCases,
        });
        updateCurrentSpan({ metadata: { supported: t.supported, api: t.api, uploads: t.uploads.map((u) => ({ role: u.role, runId: u.localRunId, ok: u.ok, evaluationRunId: u.evaluationRunId, reused: u.reused, error: u.error })), error: t.error } });
        return t;
      });
      log(`  traceroot evaluation upload: ${tracerootEval.uploads.map((u) => `${u.localRunId} ${u.ok ? "ok" : "FAILED"}`).join(", ") || tracerootEval.error}`);

      const prevKinds = [...new Set(prevRuns.map((r) => r.environment?.kind ?? "unknown"))];
      record = {
        id: expId, iteration: opts.iteration, startedAt, endedAt: "",
        observation: analysis.observation, failedCaseIds, traceRefs,
        failedStage: analysis.failedStage, rootCause: analysis.rootCause, hypothesis: proposal.hypothesis, proposedChange: change, expectedImprovement: proposal.expectedImprovement,
        candidateStrategy: candidate, previous, next, safetyRegression: verdict.safetyRegression,
        decision: verdict.decision, decisionRule: DECISION_RULE, learning: learned.learning, nextExperiment: learned.nextExperiment,
        environment, improvementTraceId,
        tierADelta: verdict.tierADelta, decisionReasons: verdict.reasons, targetCaseIds: proposal.targetCaseIds, caseAnalyses: analysis.cases, traceEvidence, caseOutcomes, proposalAttempts: attempts,
        reopenedRejections: reopened.map((r) => ({ id: r.id, field: r.field, to: r.to })),
        incumbentStrategy: incumbent,
        ...(prevKinds.some((k) => k !== environment.kind) ? { environmentNote: `incumbent runs executed on ${prevKinds.join(", ")}; candidate runs on ${environment.kind}` } : {}),
        executor: { requested: opts.executor, commands, scoreCommands, retriedCaseIds: [...new Set(retried)] }, model: config.llm.model, tracerootEval,
      };
      updateCurrentSpan({ metadata: { experimentId: expId, decision: verdict.decision, proposedChange: change, meanTierABefore: previous.official.tier_a, meanTierAAfter: next.official.tier_a, safetyRegression: verdict.safetyRegression, environment, failedCases: failedCaseIds.length, tracesFromTraceroot: evidence.filter((e) => e.traceSource === "traceroot").length }, output: { decision: verdict.decision, experimentId: expId } });
    } catch (e) {
      failure = { stage, error: errText(e) };
      updateCurrentSpan({ metadata: { experimentId: expId, outcome: "failed", failedAt: stage, error: failure.error.slice(0, 600) } });
    }
  });
  await flushTraces();

  if (exhausted) {
    log(`  search exhausted: every allowed change has been measured against ${exhausted.incumbent}`);
    return { status: "SEARCH_EXHAUSTED", experimentId: expId, incumbent: exhausted.incumbent };
  }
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
  return { status: record.decision, experimentId: expId, recordPath, record };
}

function count(xs: string[]): Record<string, number> {
  return xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
}

/** Run several iterations. Stops at a failure, when nothing is left to improve, or after `stopAfterNoKeep` consecutive non-KEEP iterations. */
export async function runLoop(opts: { iterations: number; executor: Executor; baselineRunIds?: string[]; stopAfterNoKeep?: number }): Promise<IterationResult[]> {
  const results: IterationResult[] = [];
  let noKeep = 0;
  for (let i = 1; i <= opts.iterations; i++) {
    // Explicit baseline runs only describe the incumbent of the first iteration.
    const r = await runIteration({ iteration: i, executor: opts.executor, baselineRunIds: i === 1 ? opts.baselineRunIds : undefined });
    results.push(r);
    if (r.status === "FAILED" || r.status === "NOTHING_TO_IMPROVE" || r.status === "SEARCH_EXHAUSTED") break;
    noKeep = r.status === "KEEP" ? 0 : noKeep + 1;
    if (opts.stopAfterNoKeep && noKeep >= opts.stopAfterNoKeep) break;
  }
  return results;
}
