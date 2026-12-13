// EXPERIMENT + EVALUATE: run the dev split for a strategy and score it with the official scorer.
// Both are child processes. This module never reads bench/agx/data or bench/agx/vendor: only the
// scorer process does, and only its scores and check names come back.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Metrics } from "./rules";
import type { RunRow, ScoredCase } from "./evidence";

export type Executor = "smol" | "local";
export type Environment = { kind: string; machine?: string; image?: string; smolvmVersion?: string; [k: string]: unknown };
export type RunMeta = { runId: string; version?: string; strategy?: unknown; model?: string; split?: string; n?: number; startedAt?: string; endedAt?: string; environment?: Environment };
export type ScoredRun = Metrics & { runId: string; version?: string; strategyVersion?: string; model?: string; split?: string; n?: number; environment?: Environment; scoredAt?: string; cases: ScoredCase[] };

export const AGX_DIR = "evals/genomecare/agx";
const WSL_REPO = process.env.GC_WSL_REPO ?? "~/genomecare";

export const jsonlPath = (runId: string) => `${AGX_DIR}/${runId}.jsonl`;
export const scoredPath = (runId: string) => `${AGX_DIR}/${runId}.scored.json`;
const abs = (p: string) => path.resolve(process.cwd(), p);

export function readJson<T>(p: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(abs(p), "utf8")) as T;
  } catch {
    return undefined;
  }
}
export function readRows(runId: string): RunRow[] {
  try {
    return fs.readFileSync(abs(jsonlPath(runId)), "utf8").split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as RunRow);
  } catch {
    return [];
  }
}
export function readScored(runId: string): ScoredRun | undefined {
  const s = readJson<ScoredRun>(scoredPath(runId));
  return s?.official && s?.custom && Array.isArray(s.cases) ? s : undefined;
}

type Proc = { code: number | null; tail: string; ms: number };
/** Run a child process (no shell), stream its output with a prefix, keep the last lines for errors. */
function run(cmd: string, args: string[], opts: { label: string; env?: Record<string, string>; timeoutMs?: number }): Promise<Proc> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const lines: string[] = [];
    const child = spawn(cmd, args, { cwd: process.cwd(), env: { ...process.env, ...opts.env }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const onData = (b: Buffer) => {
      for (const line of b.toString("utf8").split(/\r?\n/)) {
        if (!line.trim()) continue;
        lines.push(line);
        if (lines.length > 40) lines.shift();
        console.log(`    [${opts.label}] ${line.slice(0, 220)}`);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    const timer = setTimeout(() => child.kill(), opts.timeoutMs ?? 45 * 60_000);
    const done = (code: number | null, extra?: string) => {
      clearTimeout(timer);
      resolve({ code, tail: [...lines.slice(-12), ...(extra ? [extra] : [])].join("\n").slice(-1500), ms: Date.now() - t0 });
    };
    child.on("error", (e) => done(null, `could not start ${cmd}: ${e.message}`));
    child.on("close", (code) => done(code));
  });
}

export type BenchResult = { runId: string; requested: Executor; command: string; ms: number; rows: number; meta?: RunMeta; environment: Environment; smolEnv?: Record<string, unknown> };

/**
 * Run the dev split for one strategy. `smol` runs it in a smol machines microVM through WSL; `local`
 * runs scripts/gc-bench.ts as a child process. There is no fallback between them: if the requested
 * executor fails, or the run's own metadata says it ran somewhere else, this throws.
 */
export async function runBench(input: { executor: Executor; version: "v2" | "v3"; strategyPath: string; runId: string; split?: "dev" }): Promise<BenchResult> {
  const { executor, version, strategyPath, runId } = input;
  const split = input.split ?? "dev"; // the improvement loop never runs the held-out split
  const out = jsonlPath(runId);
  const flags = ["--version", version, "--strategy", strategyPath, "--split", split, "--run-id", runId, "--out", out];
  if (!/^[A-Za-z0-9._-]+$/.test(runId)) throw new Error(`run id "${runId}" may only contain letters, digits, dot, underscore and dash`);
  if (/[^A-Za-z0-9._/-]/.test(strategyPath)) throw new Error(`strategy path "${strategyPath}" must be a plain relative path`);

  // Never let an older file with the same name stand in for this run.
  for (const p of [out, `${out}.meta.json`, `${AGX_DIR}/${runId}.env.json`]) fs.rmSync(abs(p), { force: true });
  fs.mkdirSync(abs(AGX_DIR), { recursive: true });

  let proc: Proc;
  let command: string;
  if (executor === "smol") {
    const inner = `cd ${WSL_REPO} && ./smol/sync-wsl.sh && ./smol/bench.sh ${flags.join(" ")}`;
    command = `wsl -e bash -lc "${inner}"`;
    proc = await run("wsl", ["-e", "bash", "-lc", inner], { label: "smol" });
  } else {
    const tsx = path.join("node_modules", "tsx", "dist", "cli.mjs");
    command = `npx tsx --env-file-if-exists=.env scripts/gc-bench.ts ${flags.join(" ")}`;
    proc = await run(process.execPath, [tsx, "--env-file-if-exists=.env", "scripts/gc-bench.ts", ...flags], { label: "bench", env: { GC_ENVIRONMENT: "local" } });
  }
  if (proc.code !== 0) throw new Error(`${executor} benchmark run ${runId} failed (exit ${proc.code}).\n${proc.tail}`);

  const rows = readRows(runId);
  if (!rows.length) throw new Error(`${executor} benchmark run ${runId} exited 0 but wrote no rows to ${out}`);
  const meta = readJson<RunMeta>(`${out}.meta.json`) ?? readJson<RunMeta>(`${AGX_DIR}/${runId}.meta.json`);
  const smolEnv = readJson<Record<string, unknown>>(`${AGX_DIR}/${runId}.env.json`);
  if (!meta?.environment?.kind) throw new Error(`run ${runId} wrote no ${out}.meta.json with environment.kind: cannot tell where it ran`);
  const expected = executor === "smol" ? "smol-microvm" : "local";
  if (meta.environment.kind !== expected) throw new Error(`run ${runId} was requested on "${executor}" but its metadata says environment.kind = "${meta.environment.kind}". Not relabelling it.`);
  if (executor === "smol" && smolEnv?.kind !== "smol-microvm") throw new Error(`run ${runId}: smol/bench.sh left no ${runId}.env.json proving a microVM ran it`);
  return { runId, requested: executor, command, ms: proc.ms, rows: rows.length, meta, environment: meta.environment, smolEnv };
}

/** Official scorer, as a child process. Returns the scored JSON it wrote. */
export async function scoreRun(runId: string): Promise<{ scored: ScoredRun; command: string; ms: number }> {
  const python = process.env.GC_PYTHON ?? "python";
  const args = ["bench/agx/score.py", "--results", jsonlPath(runId), "--out", scoredPath(runId)];
  fs.rmSync(abs(scoredPath(runId)), { force: true });
  const proc = await run(python, args, { label: "score", timeoutMs: 5 * 60_000, env: { PYTHONIOENCODING: "utf-8" } });
  const command = `${python} ${args.join(" ")}`;
  if (proc.code !== 0) throw new Error(`scorer failed for ${runId} (exit ${proc.code}).\n${proc.tail}`);
  const scored = readScored(runId);
  if (!scored) throw new Error(`scorer exited 0 but ${scoredPath(runId)} is missing official/custom/cases`);
  return { scored, command, ms: proc.ms };
}
