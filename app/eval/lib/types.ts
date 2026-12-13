// Shapes served by /api/eval and /api/eval/case. Everything is read from files (see bench/agx/CONTRACT.md);
// nothing here is computed from gold answers and no gold strings are passed through.

export type Num = number | null;

export type Official = { A1: Num; A2: Num; A3: Num; tier_a: Num; A1_exact: Num; A2_exact: Num; format_fail: Num };
export type Custom = {
  risk_recall: Num; risk_cases: Num; false_positives: Num; standard_cases: Num; critical_misses: Num; lethal_cases: Num;
  mean_ms: Num; tokens_in: Num; tokens_out: Num;
};
export type Environment = { kind: string | null; machine: string | null; image: string | null; smolvmVersion: string | null };
export type Fact = { key: string; value: string };

export type ScoredCase = {
  caseId: string; gene: string | null; drug: string | null; lethal: boolean;
  A1: Num; A2: Num; A3: Num; tier_a: Num; failedChecks: string[]; traceId: string | null; ms: Num;
};

export type RunStatus = "scored" | "running" | "stalled" | "unscored";

export type RunSummary = {
  runId: string;
  version: string | null;
  strategyVersion: string | null;
  model: string | null;
  split: string | null;
  expected: Num;          // cases the run is meant to cover (meta.n, scored.n, env, or the split size)
  expectedSource: string | null;
  completed: Num;         // rows present in the .jsonl (or scored cases when the .jsonl is absent)
  errors: Num;            // rows carrying an error field
  status: RunStatus;
  startedAt: string | null; endedAt: string | null; scoredAt: string | null; updatedAt: string | null;
  environment: Environment;
  envFacts: Fact[];       // flattened *.env.json
  official: Official | null;
  custom: Custom | null;
  rowMs: Num; rowTokensIn: Num; rowTokensOut: Num; // summed from the .jsonl rows
  cases: ScoredCase[];
  experiment: { id: string; role: "previous" | "candidate"; decision: string | null } | null;
  label: string;          // display name: version name, or the experiment / candidate strategy it belongs to
  partial: boolean;       // covers fewer cases than its split (a --limit or --ids run)
  evalUrl: string | null; // traceroot evaluation page, from traceroot-eval-uploads.json
};

export type Experiment = {
  id: string; iteration: Num; startedAt: string | null; endedAt: string | null;
  observation: string | null; failedCaseIds: string[];
  traceRefs: { caseId: string | null; traceId: string | null; traceUrl: string | null }[];
  failedStage: string | null; rootCause: string | null; hypothesis: string | null;
  proposedChange: { field: string | null; from: string | null; to: string | null } | null;
  expectedImprovement: string | null;
  candidateStrategyVersion: string | null;
  previous: { runId: string | null; official: Official | null; custom: Custom | null } | null;
  next: { runId: string | null; official: Official | null; custom: Custom | null } | null;
  safetyRegression: {
    criticalMissesBefore: Num; criticalMissesAfter: Num; falsePositivesBefore: Num; falsePositivesAfter: Num; ok: boolean | null;
  } | null;
  decision: string | null; decisionRule: string | null; learning: string | null; nextExperiment: string | null;
  environment: Environment; improvementTraceId: string | null; improvementTraceUrl: string | null;
};

export type DisputeCase = {
  caseId: string | null; scenario: string | null; expectedOutcome: string | null; outcome: string | null;
  completed: boolean | null; trusted: boolean | null; unauthorizedActions: Num; privacyViolations: Num;
  ms: Num; toolCalls: Num; traceId: string | null; traceUrl: string | null; detail: string | null; authorized: boolean | null;
};
export type DisputeEval = {
  file: string; updatedAt: string | null; label: string | null; split: string | null; strategyVersion: string | null;
  startedAt: string | null; note: string | null; aggregates: Fact[]; cases: DisputeCase[];
};
export type LiveDispute = {
  id: string | null; status: string | null; summary: string | null; traceId: string | null;
  startedAt: string | null; endedAt: string | null;
  outcome: string | null; reference: string | null; toolCalls: Num; ms: Num; strategyVersion: string | null; traceUrl: string | null;
};

export type EvalData = {
  generatedAt: string;
  source: { root: string; fixture: string | null };
  benchmark: { cases: Num; dev: Num; heldout: Num; genes: Num };
  models: string[];
  configuredModel: string | null;
  runs: RunSummary[];
  headline: Record<string, Record<string, { runId: string; via: string | null } | null>>; // split -> version -> run
  experiments: Experiment[];
  failedExperiments: { id: string; status: string | null; stage: string | null; error: string | null; startedAt: string | null }[];
  strategy: { current: Fact[] | null; currentVersion: string | null; historyVersions: string[]; historyCount: Num };
  dispute: { evals: DisputeEval[]; live: LiveDispute | null };
  rxsafe: { prepared: boolean; runs: { file: string; facts: Fact[] }[] };
  repeats: { version: string | null; strategyVersion: string | null; split: string | null; runIds: string[]; tierA: Num[] }[];
};

export type CaseRunRow = {
  raw: string | null; traceId: string | null; traceUrl: string | null; ms: Num; tokensIn: Num; tokensOut: Num;
  stages: { name: string; ok: boolean | null; ms: Num; note: string | null }[];
  evidenceIds: string[]; flags: string[]; error: string | null;
};
export type CaseDetail = {
  caseId: string;
  input: { gene: string | null; drug: string | null; genotype: string | null } | null;
  runs: { runId: string; row: CaseRunRow | null }[];
};
