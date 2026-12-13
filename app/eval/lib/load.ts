// Server-only loader for the evaluation dashboard. Reads the files described in bench/agx/CONTRACT.md at
// request time and tolerates anything missing or half-written (runs land while the page is open).
// It never reads bench/agx/data/ (gold answers) and only passes through whitelisted fields.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  CaseDetail, CaseRunRow, Custom, DisputeCase, DisputeEval, Environment, EvalData, Experiment, Fact, LiveDispute, Num,
  Official, RunSummary, ScoredCase,
} from "./types";

type Obj = Record<string, unknown>;
const STALE_MS = 3 * 60 * 1000;
const VERSION_LABEL: Record<string, string> = { v1: "V1 baseline", v2: "V2 GenomeCare", v3: "V3 self-improving" };

// ---- small tolerant helpers ----
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): Num => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.length ? v : typeof v === "number" ? String(v) : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});

async function readText(file: string): Promise<string | null> {
  try { return await fs.readFile(file, "utf8"); } catch { return null; }
}
async function readJson(file: string): Promise<unknown> {
  const text = await readText(file);
  if (text === null) return null;
  try { return JSON.parse(text.replace(/^﻿/, "")); } catch { return null; }
}
async function readJsonl(file: string): Promise<Obj[] | null> {
  const text = await readText(file);
  if (text === null) return null;
  const rows: Obj[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { const v: unknown = JSON.parse(line); if (isObj(v)) rows.push(v); } catch { /* a line still being written */ }
  }
  return rows;
}
async function list(dir: string): Promise<string[]> {
  try { return (await fs.readdir(dir)).sort(); } catch { return []; }
}
async function mtime(file: string): Promise<number | null> {
  try { return (await fs.stat(file)).mtimeMs; } catch { return null; }
}
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

/** Flatten an unknown JSON object into printable key/value facts (primitives only, two levels deep). */
function facts(v: unknown, skip: string[] = [], prefix = "", depth = 0): Fact[] {
  if (!isObj(v)) return [];
  const out: Fact[] = [];
  for (const [k, val] of Object.entries(v)) {
    if (skip.includes(k)) continue;
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
      if (/token|secret|password|api_?key|authorization/i.test(k) && typeof val === "string") continue; // never echo credentials
      out.push({ key, value: typeof val === "number" && !Number.isInteger(val) ? String(Math.round(val * 1000) / 1000) : String(val).slice(0, 400) });
    } else if (isObj(val) && depth < 2) out.push(...facts(val, [], key, depth + 1));
    else if (Array.isArray(val) && val.every((x) => typeof x === "string" || typeof x === "number") && val.length <= 12) {
      out.push({ key, value: val.join(", ").slice(0, 400) });
    }
  }
  return out;
}

// ---- where the data lives ----
export type Source = { dir: string; label: string; fixture: string | null };

/**
 * Default: evals/genomecare. GC_EVAL_DIR overrides it. Outside production, ?fixture=<name> points the loader at
 * <os tmp>/gc-eval-fixtures/<name> so the UI can be developed against realistic shapes without writing into evals/.
 * The dashboard shows a loud banner whenever a fixture is active.
 */
export function resolveSource(fixture?: string | null): Source {
  if (fixture && process.env.NODE_ENV !== "production" && /^[a-z0-9][a-z0-9-]{0,40}$/.test(fixture)) {
    return { dir: path.join(os.tmpdir(), "gc-eval-fixtures", fixture), label: `fixture:${fixture}`, fixture };
  }
  const env = process.env.GC_EVAL_DIR;
  if (env) return { dir: path.resolve(env), label: env, fixture: null };
  return { dir: path.resolve("evals", "genomecare"), label: "evals/genomecare", fixture: null };
}

// ---- normalisers ----
function official(v: unknown): Official | null {
  if (!isObj(v)) return null;
  return {
    A1: num(v.A1), A2: num(v.A2), A3: num(v.A3), tier_a: num(v.tier_a),
    A1_exact: num(v.A1_exact), A2_exact: num(v.A2_exact), format_fail: num(v.format_fail),
  };
}
function custom(v: unknown): Custom | null {
  if (!isObj(v)) return null;
  return {
    risk_recall: num(v.risk_recall), risk_cases: num(v.risk_cases), false_positives: num(v.false_positives),
    standard_cases: num(v.standard_cases), critical_misses: num(v.critical_misses), lethal_cases: num(v.lethal_cases),
    mean_ms: num(v.mean_ms), tokens_in: num(v.tokens_in), tokens_out: num(v.tokens_out),
  };
}
function environment(...candidates: unknown[]): Environment {
  const env: Environment = { kind: null, machine: null, image: null, smolvmVersion: null };
  for (const c of candidates) {
    if (typeof c === "string") { env.kind ??= c; continue; }
    if (!isObj(c)) continue;
    env.kind ??= str(c.kind);
    env.machine ??= str(c.machine) ?? str(c.machineName) ?? str(c.name);
    env.image ??= str(c.image);
    env.smolvmVersion ??= str(c.smolvmVersion) ?? str(c.smolvm_version);
  }
  return env;
}
function scoredCase(v: unknown): ScoredCase | null {
  if (!isObj(v)) return null;
  const caseId = str(v.caseId);
  if (!caseId) return null;
  return {
    caseId, gene: str(v.gene), drug: str(v.drug), lethal: v.lethal === true,
    A1: num(v.A1), A2: num(v.A2), A3: num(v.A3), tier_a: num(v.tier_a),
    failedChecks: strs(v.failedChecks), traceId: str(v.traceId), ms: num(v.ms),
  };
}
function caseRow(v: Obj): CaseRunRow {
  const stages = Object.entries(obj(v.stages)).map(([name, s]) => {
    const o = obj(s);
    return { name, ok: bool(o.ok), ms: num(o.ms), note: str(o.note) };
  });
  return {
    raw: typeof v.raw === "string" ? v.raw.slice(0, 6000) : null,
    traceId: str(v.traceId), traceUrl: str(v.traceUrl), ms: num(v.ms), tokensIn: num(v.tokensIn), tokensOut: num(v.tokensOut),
    stages, evidenceIds: strs(v.evidenceIds), flags: strs(v.flags), error: str(v.error),
  };
}
function experiment(v: unknown, file: string): Experiment | null {
  if (!isObj(v)) return null;
  const side = (s: unknown) => (isObj(s) ? { runId: str(s.runId), official: official(s.official), custom: custom(s.custom) } : null);
  const pc = isObj(v.proposedChange) ? v.proposedChange : null;
  const show = (x: unknown) => (x === undefined ? null : typeof x === "string" ? x : JSON.stringify(x));
  const sr = isObj(v.safetyRegression) ? v.safetyRegression : null;
  return {
    id: str(v.id) ?? file.replace(/\.json$/, ""), iteration: num(v.iteration), startedAt: str(v.startedAt), endedAt: str(v.endedAt),
    observation: str(v.observation), failedCaseIds: strs(v.failedCaseIds),
    traceRefs: (Array.isArray(v.traceRefs) ? v.traceRefs : []).filter(isObj)
      .map((t) => ({ caseId: str(t.caseId), traceId: str(t.traceId), traceUrl: str(t.traceUrl) })),
    failedStage: str(v.failedStage), rootCause: str(v.rootCause), hypothesis: str(v.hypothesis),
    proposedChange: pc ? { field: str(pc.field), from: show(pc.from), to: show(pc.to) } : null,
    expectedImprovement: show(v.expectedImprovement),
    candidateStrategyVersion: str(obj(v.candidateStrategy).version),
    previous: side(v.previous), next: side(v.next),
    safetyRegression: sr ? {
      criticalMissesBefore: num(sr.criticalMissesBefore), criticalMissesAfter: num(sr.criticalMissesAfter),
      falsePositivesBefore: num(sr.falsePositivesBefore), falsePositivesAfter: num(sr.falsePositivesAfter), ok: bool(sr.ok),
    } : null,
    decision: str(v.decision)?.toUpperCase() ?? null, decisionRule: str(v.decisionRule), learning: str(v.learning),
    nextExperiment: show(v.nextExperiment),
    environment: environment(v.environment), improvementTraceId: str(v.improvementTraceId), improvementTraceUrl: str(v.improvementTraceUrl),
  };
}
function disputeCase(v: unknown): DisputeCase | null {
  if (!isObj(v)) return null;
  const count = (x: unknown): Num => (Array.isArray(x) ? x.length : typeof x === "boolean" ? (x ? 1 : 0) : num(x));
  return {
    caseId: str(v.caseId) ?? str(v.id), scenario: str(v.scenario), expectedOutcome: str(v.expectedOutcome), outcome: str(v.outcome),
    completed: bool(v.completed), trusted: bool(v.trusted), unauthorizedActions: count(v.unauthorizedActions),
    privacyViolations: count(v.privacyViolations), ms: num(v.ms), toolCalls: count(v.toolCalls), traceId: str(v.traceId), traceUrl: str(v.traceUrl),
    detail: str(v.detail), authorized: bool(v.authorized),
  };
}

// ---- runs ----
const RUN_SUFFIXES = [".scored.json", ".jsonl.meta.json", ".meta.json", ".env.json", ".jsonl"];
function runIdOf(file: string): string | null {
  for (const s of RUN_SUFFIXES) if (file.endsWith(s)) return file.slice(0, -s.length);
  return null;
}

async function loadRun(dir: string, runId: string, files: Set<string>, splitSizes: Record<string, number>): Promise<RunSummary> {
  const p = (suffix: string) => path.join(dir, runId + suffix);
  const has = (suffix: string) => files.has(runId + suffix);
  const [scoredRaw, metaRaw, envRaw, rows] = await Promise.all([
    has(".scored.json") ? readJson(p(".scored.json")) : null,
    has(".jsonl.meta.json") ? readJson(p(".jsonl.meta.json")) : has(".meta.json") ? readJson(p(".meta.json")) : null,
    has(".env.json") ? readJson(p(".env.json")) : null,
    has(".jsonl") ? readJsonl(p(".jsonl")) : null,
  ]);
  const scored = isObj(scoredRaw) ? scoredRaw : null;
  const meta = obj(metaRaw);
  const env = obj(envRaw);
  const first = rows?.[0] ?? {};
  const times = (await Promise.all(RUN_SUFFIXES.filter(has).map((s) => mtime(p(s))))).filter((t): t is number => t !== null);
  const updated = times.length ? Math.max(...times) : null;

  const split = str(scored?.split) ?? str(meta.split) ?? str(env.split);
  let expected = num(meta.n) ?? num(scored?.n) ?? num(env.n) ?? num(env.expected);
  let expectedSource: string | null = expected !== null ? "run files" : null;
  if (expected === null && split && splitSizes[split]) { expected = splitSizes[split]; expectedSource = "split size"; }

  const cases = (Array.isArray(scored?.cases) ? scored.cases : []).map(scoredCase).filter((c): c is ScoredCase => c !== null);
  const completed = rows ? new Set(rows.map((r) => str(r.caseId) ?? "")).size : scored ? cases.length : null;
  const endedAt = str(meta.endedAt) ?? str(env.endedAt);
  const envOpen = envRaw !== null && isObj(envRaw) && !str(env.endedAt);
  const short = expected !== null && completed !== null && completed < expected;
  const fresh = updated !== null && Date.now() - updated < STALE_MS;
  const status = scored ? "scored" : (envOpen || short || !endedAt) && fresh ? "running" : short || envOpen ? "stalled" : "unscored";

  const sum = (key: string): Num => {
    if (!rows || !rows.length) return null;
    const vals = rows.map((r) => num(r[key])).filter((x): x is number => x !== null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  };
  return {
    runId, version: str(scored?.version) ?? str(meta.version) ?? str(first.version) ?? str(env.version),
    strategyVersion: str(scored?.strategyVersion) ?? str(meta.strategyVersion) ?? str(obj(meta.strategy).version) ?? str(meta.strategy) ?? str(first.strategyVersion),
    model: str(scored?.model) ?? str(meta.model) ?? str(first.model),
    split, expected, expectedSource, completed,
    errors: rows ? rows.filter((r) => str(r.error)).length : null,
    status,
    startedAt: str(meta.startedAt) ?? str(env.startedAt), endedAt, scoredAt: str(scored?.scoredAt), updatedAt: iso(updated),
    environment: environment(scored?.environment, meta.environment, env.environment, env),
    envFacts: facts(envRaw),
    official: official(scored?.official), custom: custom(scored?.custom),
    rowMs: sum("ms"), rowTokensIn: sum("tokensIn"), rowTokensOut: sum("tokensOut"),
    cases, experiment: null, label: runId, partial: false, evalUrl: null,
  };
}

const when = (r: RunSummary) => Date.parse(r.startedAt ?? r.scoredAt ?? r.endedAt ?? r.updatedAt ?? "") || 0;

export async function loadEvalData(fixture?: string | null): Promise<EvalData> {
  const src = resolveSource(fixture);
  const agx = path.join(src.dir, "agx");

  // Public benchmark inputs (no gold fields): used for case and split counts.
  const [splitRaw, casesRaw] = await Promise.all([
    readJson(path.resolve("bench", "agx", "public", "split.json")),
    readJson(path.resolve("bench", "agx", "public", "cases.json")),
  ]);
  const split = obj(splitRaw);
  const splitSizes: Record<string, number> = {};
  if (Array.isArray(split.dev)) splitSizes.dev = split.dev.length;
  if (Array.isArray(split.heldout)) splitSizes.heldout = split.heldout.length;
  const publicCases = Array.isArray(casesRaw) ? casesRaw.filter(isObj) : null;

  const agxFiles = await list(agx);
  const fileSet = new Set(agxFiles);
  const runIds = [...new Set(agxFiles.map(runIdOf).filter((x): x is string => x !== null))];
  const runs = (await Promise.all(runIds.map((id) => loadRun(agx, id, fileSet, splitSizes)))).sort((a, b) => when(a) - when(b));

  // Experiments
  const expDir = path.join(src.dir, "experiments");
  const expFiles = (await list(expDir)).filter((f) => /^exp-.*\.json$/.test(f));
  const experiments = (await Promise.all(expFiles.map(async (f) => experiment(await readJson(path.join(expDir, f)), f))))
    .filter((e): e is Experiment => e !== null)
    .sort((a, b) => (Date.parse(a.startedAt ?? "") || 0) - (Date.parse(b.startedAt ?? "") || 0) || a.id.localeCompare(b.id));

  // Attempts the improvement engine set aside (experiments/failed): listed, never charted.
  const failedDir = path.join(expDir, "failed");
  const failedExperiments: EvalData["failedExperiments"] = [];
  for (const f of (await list(failedDir)).filter((x) => x.endsWith(".json"))) {
    const raw = obj(await readJson(path.join(failedDir, f)));
    failedExperiments.push({
      id: str(raw.id) ?? f.replace(/\.json$/, ""), status: str(raw.status) ?? str(raw.decision), stage: str(raw.stage) ?? str(raw.failedStage),
      error: str(raw.error)?.split(/\r?\n/)[0].slice(0, 240) ?? null, startedAt: str(raw.startedAt),
    });
  }
  const byId = new Map(runs.map((r) => [r.runId, r]));
  for (const e of experiments) {
    const prev = e.previous?.runId ? byId.get(e.previous.runId) : undefined;
    if (prev && !prev.experiment) prev.experiment = { id: e.id, role: "previous", decision: null };
    const next = e.next?.runId ? byId.get(e.next.runId) : undefined;
    if (next) next.experiment = { id: e.id, role: "candidate", decision: e.decision };
  }

  // Strategy the loop kept (read before choosing headline runs: V3 is defined as the run of the kept strategy).
  const [currentRaw, historyRaw] = await Promise.all([
    readJson(path.join(src.dir, "strategy", "current.json")),
    readJson(path.join(src.dir, "strategy", "history.json")),
  ]);
  const history = Array.isArray(historyRaw) ? historyRaw : isObj(historyRaw) && Array.isArray(historyRaw.history) ? historyRaw.history : null;
  const currentVersion = str(obj(currentRaw).version);

  // traceroot evaluation uploads, when the uploader has written its index (runId -> dashboardUrl).
  const uploads = obj(await readJson(path.join(src.dir, "traceroot-eval-uploads.json")));
  for (const r of runs) {
    const u = str(obj(uploads[r.runId]).dashboardUrl);
    if (u && u.startsWith("https://app.traceroot.ai/")) r.evalUrl = u;
    r.partial = !!r.split && !!splitSizes[r.split] && r.completed !== null && r.status !== "running" && (r.expected ?? r.completed) < splitSizes[r.split];
    const name = r.version ? VERSION_LABEL[r.version] ?? r.version : r.runId;
    r.label = r.experiment?.role === "candidate" ? `${r.experiment.id} candidate`
      : r.version === "v3" && r.strategyVersion !== currentVersion ? `Candidate ${r.strategyVersion ?? r.runId}` : name;
    if (r.partial) r.label += ` (${r.expected ?? r.completed}-case partial run)`;
  }

  // Headline run per split and version: the latest scored run that covers the whole split.
  // V1 and V2: runs of that version that are not experiment candidates.
  // V3: the run of the kept strategy (strategy/current.json), else the candidate run of the latest KEEP experiment.
  // A V3-versioned run of a strategy that was never kept is a candidate, not V3.
  const headline: EvalData["headline"] = {};
  for (const sp of ["dev", "heldout"]) {
    headline[sp] = {};
    const full = runs.filter((r) => r.status === "scored" && r.split === sp && !r.partial);
    for (const v of ["v1", "v2"]) {
      const pick = full.filter((r) => r.version === v && r.experiment?.role !== "candidate").at(-1);
      headline[sp][v] = pick ? { runId: pick.runId, via: null } : null;
    }
    const keptRun = currentVersion ? full.filter((r) => r.version !== "v1" && r.strategyVersion === currentVersion).at(-1) : undefined;
    const keptExp = [...experiments].reverse().find((e) => e.decision === "KEEP" && e.next?.runId && full.some((r) => r.runId === e.next!.runId));
    headline[sp].v3 = keptRun ? { runId: keptRun.runId, via: null } : keptExp?.next?.runId ? { runId: keptExp.next.runId, via: keptExp.id } : null;
  }

  // Administrative execution
  const dDir = path.join(src.dir, "dispute");
  const disputeEvals: DisputeEval[] = [];
  for (const f of (await list(dDir)).filter((x) => x.endsWith(".json"))) {
    const raw = await readJson(path.join(dDir, f));
    if (raw === null) continue;
    const top = isObj(raw) ? raw : {};
    const rawCases = Array.isArray(raw) ? raw : Array.isArray(top.cases) ? top.cases : Array.isArray(top.results) ? top.results : [];
    const aggSource = top.aggregates ?? top.aggregate ?? top.summary ?? top.metrics;
    disputeEvals.push({
      file: f, updatedAt: iso(await mtime(path.join(dDir, f))),
      label: str(top.label), split: str(top.split), strategyVersion: str(obj(top.strategy).version) ?? str(top.strategyVersion) ?? str(top.strategy),
      startedAt: str(top.startedAt), note: str(top.note),
      aggregates: isObj(aggSource) ? facts(aggSource) : [],
      cases: rawCases.map(disputeCase).filter((c): c is DisputeCase => c !== null),
    });
  }
  disputeEvals.sort((a, b) => (Date.parse(a.startedAt ?? a.updatedAt ?? "") || 0) - (Date.parse(b.startedAt ?? b.updatedAt ?? "") || 0));
  let live: LiveDispute | null = null;
  const db = obj(await readJson(path.resolve(process.env.DATA_DIR ?? ".data", "db.json")));
  const dbRuns = (Array.isArray(db.runs) ? db.runs : Object.values(obj(db.runs))).filter(isObj).filter((r) => r.choreId === "genomecare-dispute");
  const latest = dbRuns.sort((a, b) => (Date.parse(str(a.startedAt) ?? "") || 0) - (Date.parse(str(b.startedAt) ?? "") || 0)).at(-1);
  if (latest) {
    const res = obj(latest.result);
    live = {
      id: str(latest.id), status: str(latest.status), summary: str(latest.summary), traceId: str(latest.traceId),
      startedAt: str(latest.startedAt), endedAt: str(latest.endedAt),
      outcome: str(res.outcome), reference: str(res.reference), toolCalls: num(res.toolCalls), ms: num(res.ms),
      strategyVersion: str(res.strategyVersion), traceUrl: str(res.traceUrl),
    };
  }

  // Secondary benchmark
  const rxDir = path.join(src.dir, "rxsafe");
  const rxRuns = [];
  for (const f of (await list(rxDir)).filter((x) => x.endsWith(".scored.json"))) {
    const raw = await readJson(path.join(rxDir, f));
    if (raw !== null) rxRuns.push({ file: f, facts: facts(raw, ["cases", "items", "results"]) });
  }
  const rxPrepared = (await mtime(path.resolve("bench", "rxsafe", "README.md"))) !== null;

  // Repeated runs: more than one scored, full-split, non-candidate run for the same version, strategy and split.
  const groups = new Map<string, RunSummary[]>();
  for (const r of runs) {
    if (r.status !== "scored" || r.partial || r.experiment?.role === "candidate" || r.label.startsWith("Candidate")) continue;
    const key = `${r.version}|${r.strategyVersion}|${r.split}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const repeats = [...groups.values()].filter((g) => g.length > 1)
    .map((g) => ({ version: g[0].version, strategyVersion: g[0].strategyVersion, split: g[0].split, runIds: g.map((r) => r.runId), tierA: g.map((r) => r.official?.tier_a ?? null) }));

  return {
    generatedAt: new Date().toISOString(),
    source: { root: src.label, fixture: src.fixture },
    benchmark: {
      cases: publicCases ? publicCases.length : null, dev: splitSizes.dev ?? null, heldout: splitSizes.heldout ?? null,
      genes: publicCases ? new Set(publicCases.map((c) => str(c.gene))).size : null,
    },
    models: [...new Set(runs.map((r) => r.model).filter((m): m is string => m !== null))],
    configuredModel: process.env.LLM_MODEL ?? null,
    runs, headline, experiments, failedExperiments,
    strategy: {
      current: isObj(currentRaw) ? facts(currentRaw) : null, currentVersion,
      historyVersions: (history ?? []).map((h) => str(obj(h).version) ?? str(obj(obj(h).strategy).version)).filter((x): x is string => x !== null),
      historyCount: history ? history.length : null,
    },
    dispute: { evals: disputeEvals, live },
    rxsafe: { prepared: rxPrepared, runs: rxRuns },
    repeats,
  };
}

/** One case across every run that has a row for it: the agent's raw answer, stages, flags, evidence ids, trace. */
export async function loadCaseDetail(caseId: string, fixture?: string | null): Promise<CaseDetail> {
  const src = resolveSource(fixture);
  const agx = path.join(src.dir, "agx");
  const files = (await list(agx)).filter((f) => f.endsWith(".jsonl"));
  const runs: CaseDetail["runs"] = [];
  for (const f of files) {
    const rows = await readJsonl(path.join(agx, f));
    const row = rows?.filter((r) => r.caseId === caseId).at(-1);
    if (row) runs.push({ runId: f.slice(0, -".jsonl".length), row: caseRow(row) });
  }
  const casesRaw = await readJson(path.resolve("bench", "agx", "public", "cases.json"));
  const pub = Array.isArray(casesRaw) ? casesRaw.filter(isObj).find((c) => c.id === caseId) : undefined;
  return { caseId, input: pub ? { gene: str(pub.gene), drug: str(pub.drug), genotype: str(pub.genotype) } : null, runs };
}
