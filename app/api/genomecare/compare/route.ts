// Before/after comparison: one practice case answered by the agent as first built and as it is now.
// Runs the same command as `scripts/gc-improve.ts --demo` (two live model calls, two traces, official scorer).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const dynamic = "force-dynamic";

type State = { running: boolean; startedAt?: string; error?: string };
const holder = globalThis as { __gcCompare?: State };
const state = (): State => (holder.__gcCompare ??= { running: false });
const resultFile = () => path.resolve(process.cwd(), "evals/genomecare/demo-live.json");
const readResult = () => {
  try { return JSON.parse(fs.readFileSync(resultFile(), "utf8")) as unknown; } catch { return null; }
};

export async function GET() {
  return Response.json({ ...state(), result: readResult() });
}

export async function POST() {
  const s = state();
  if (s.running) return Response.json({ ok: false, reason: "Already running." });
  Object.assign(s, { running: true, startedAt: new Date().toISOString(), error: undefined });
  let tail = "";
  const child = spawn("npx tsx --env-file-if-exists=.env scripts/gc-improve.ts --demo", { cwd: process.cwd(), shell: true, windowsHide: true });
  const keep = (b: Buffer) => { tail = (tail + b.toString()).slice(-600); };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  const timer = setTimeout(() => child.kill(), 120_000);
  child.on("close", (code) => {
    clearTimeout(timer);
    s.running = false;
    if (code !== 0) s.error = `The comparison did not finish (exit ${code}). ${tail.split(/\r?\n/).filter(Boolean).slice(-2).join(" ").slice(0, 240)}`;
  });
  child.on("error", (e) => { clearTimeout(timer); s.running = false; s.error = e.message.slice(0, 200); });
  return Response.json({ ok: true });
}
