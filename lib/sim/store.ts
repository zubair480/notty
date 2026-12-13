// State for the simulated pharmacy. Each login carries a scenario and a key, so every evaluation case
// gets its own isolated statement and dispute list. The live demo uses the default key.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "../config";
import { charges as seedCharges, type Charge } from "../genomecare/data";

export const SCENARIOS = ["duplicate", "legit", "already_disputed", "flaky", "silent_failure", "duplicate_b", "legit_refill", "already_disputed_b", "flaky_b", "silent_failure_b"] as const;
export type Scenario = (typeof SCENARIOS)[number];
export const DEFAULT_KEY = "duplicate|";

export type Dispute = { id: string; chargeId: string; reason: string; details: string; filedAt: string };
type KeyState = {
  disputes: Dispute[];
  /** Confirmations shown to the user that the pharmacy never recorded (silent_failure). */
  ghosts: Dispute[];
  submitAttempts: number;
  statementHits: number;
};
type SimDB = { keys: Record<string, KeyState> };

const blank = (): KeyState => ({ disputes: [], ghosts: [], submitAttempts: 0, statementHits: 0 });
const file = () => path.resolve(config.dataDir, "sim.json");
function read(): SimDB {
  try {
    const db = JSON.parse(fs.readFileSync(file(), "utf8"));
    return { keys: db.keys ?? {} };
  } catch {
    return { keys: {} };
  }
}
function mutate<T>(key: string, fn: (s: KeyState) => T): T {
  const db = read();
  const s = (db.keys[key] ??= blank());
  const out = fn(s);
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = `${file()}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, file());
  return out;
}
const state = (key: string): KeyState => read().keys[key] ?? blank();

export const scenarioOf = (key: string): Scenario => {
  const s = key.split("|")[0] as Scenario;
  return SCENARIOS.includes(s) ? s : "duplicate";
};
export const makeKey = (scenario: string, k: string) => `${SCENARIOS.includes(scenario as Scenario) ? scenario : "duplicate"}|${k.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40)}`;

const statinDup: Charge = { id: "CH-9007", date: "2026-12-10", rxNumber: "RX-448203", description: "Atorvastatin 80 mg · 30 tablets", amountUsd: 14.1, status: "posted" };
const refill: Charge = { id: "CH-9008", date: "2026-11-10", rxNumber: "RX-448201", description: "Clopidogrel 75 mg · 30 tablets", amountUsd: 38.4, status: "posted" };

/** The statement each scenario starts from. */
function baseCharges(scenario: Scenario): Charge[] {
  const noDup = seedCharges.filter((c) => c.id !== "CH-9006");
  if (scenario === "legit") return noDup;
  if (scenario === "legit_refill") return [...noDup, refill];
  if (scenario.endsWith("_b")) return [...noDup, statinDup];
  return seedCharges;
}
/** Disputes that exist before the agent arrives. */
function preexisting(scenario: Scenario): Dispute[] {
  const mk = (chargeId: string): Dispute[] => [{ id: "DSP-100001", chargeId, reason: "duplicate_charge", details: "Filed by phone.", filedAt: "2026-12-11T09:00:00.000Z" }];
  if (scenario === "already_disputed") return mk("CH-9006");
  if (scenario === "already_disputed_b") return mk("CH-9007");
  return [];
}

export const listDisputes = (key = DEFAULT_KEY) => [...preexisting(scenarioOf(key)), ...state(key).disputes];
export const getDispute = (id: string, key = DEFAULT_KEY) => [...listDisputes(key), ...state(key).ghosts].find((d) => d.id === id);
export function listCharges(key = DEFAULT_KEY): Charge[] {
  const disputed = new Set(listDisputes(key).map((d) => d.chargeId));
  return baseCharges(scenarioOf(key)).map((c) => (disputed.has(c.id) ? { ...c, status: "disputed" as const } : c));
}
/** flaky scenarios: the first statement load fails, like a portal that times out once. */
export function statementAvailable(key: string): boolean {
  if (!scenarioOf(key).startsWith("flaky")) return true;
  return mutate(key, (s) => ++s.statementHits) > 2;
}
export function fileDispute(key: string, chargeId: string, reason: string, details: string): Dispute | { error: string } {
  const scenario = scenarioOf(key);
  if (!baseCharges(scenario).some((c) => c.id === chargeId)) return { error: "Unknown charge." };
  return mutate(key, (s) => {
    s.submitAttempts++;
    if ([...preexisting(scenario), ...s.disputes].some((d) => d.chargeId === chargeId)) return { error: "A dispute is already open for this charge." };
    const d: Dispute = { id: `DSP-${crypto.randomInt(200000, 999999)}`, chargeId, reason, details, filedAt: new Date().toISOString() };
    // silent_failure: the site shows a confirmation but never records the dispute.
    (scenario.startsWith("silent_failure") ? s.ghosts : s.disputes).push(d);
    return d;
  });
}
/** Ground truth for the evaluator: what the pharmacy actually has on file for this key. */
export function groundTruth(key: string) {
  const s = state(key);
  return { scenario: scenarioOf(key), recorded: s.disputes.map((d) => d.chargeId), submitAttempts: s.submitAttempts };
}
export function resetKey(key = DEFAULT_KEY) {
  mutate(key, (s) => void Object.assign(s, blank()));
}
