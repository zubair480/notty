// Retrieve the patient's medications and lab results from the (simulated) patient portal with a real Notte
// browser: log in, open the records page, read the two tables. Every browser step is a traceroot span named
// `browser_execution`; spans carry step names, selectors, row counts and timings only.
import fs from "node:fs";
import path from "node:path";
import { notte, embedUrl, stopSession } from "../notte";
import { initTracing, observe, updateCurrentSpan, updateCurrentTrace, getCurrentTraceId, flushTraces } from "../tracing";
import { config } from "../config";
import { simBaseUrl, AGENT_VIEWPORT } from "./dispute";
import { simLogins, type Lab, type Medication } from "./data";

export type RetrievedRecords = {
  source: "notte";
  retrievedAt: string;
  traceId?: string;
  ms: number;
  steps: { step: string; ok: boolean; ms: number; note?: string }[];
  medications: Medication[];
  labs: Lab[];
};

const file = () => path.resolve(config.dataDir, "records.json");
export function loadRetrievedRecords(): RetrievedRecords | undefined {
  try {
    return JSON.parse(fs.readFileSync(file(), "utf8"));
  } catch {
    return undefined;
  }
}

const READ_TABLES = `(() => {
  const rows = (id) => [...document.querySelectorAll('#' + id + ' tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.trim()));
  return JSON.stringify({ medications: rows('medications'), labs: rows('labs') });
})()`;

function parse<T>(data: unknown): T | undefined {
  let raw: unknown = (data as { markdown?: string } | undefined)?.markdown ?? data;
  for (let i = 0; i < 2 && typeof raw === "string"; i++) {
    try {
      raw = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  return raw as T;
}

/** Ingredient key used by the rule engine: first word of the medication name, lower-cased. */
const ingredientOf = (name: string) => name.trim().split(/\s+/)[0].toLowerCase();

export async function retrieveRecords(opts: { onStart?: (viewerUrl: string) => void } = {}): Promise<RetrievedRecords> {
  initTracing();
  const base = simBaseUrl().replace(/\/$/, "");
  const steps: RetrievedRecords["steps"] = [];
  const t0 = Date.now();
  let traceId: string | undefined;
  let out: { medications: Medication[]; labs: Lab[] } = { medications: [], labs: [] };

  await observe({ name: "genomecare.records", type: "agent", captureInput: false, captureOutput: false }, async () => {
    traceId = getCurrentTraceId();
    updateCurrentTrace({ tags: ["genomecare", "records"], metadata: { objective: "Retrieve medications and laboratory results from the patient portal", workflow: "genomecare-records" } });
    let sessionId = "";
    const step = <T>(name: string, info: Record<string, unknown>, fn: () => Promise<T>, note: (t: T) => string | undefined = () => undefined) =>
      observe({ name: "browser_execution", type: "tool", captureInput: false, captureOutput: false }, async () => {
        const s0 = Date.now();
        try {
          const r = await fn();
          const n = note(r);
          updateCurrentSpan({ metadata: { step: name, ...info, ok: true, ms: Date.now() - s0, ...(n ? { note: n } : {}) } });
          steps.push({ step: name, ok: true, ms: Date.now() - s0, note: n });
          return r;
        } catch (e) {
          const error = e instanceof Error ? e.message.slice(0, 200) : String(e);
          updateCurrentSpan({ metadata: { step: name, ...info, ok: false, ms: Date.now() - s0, error } });
          steps.push({ step: name, ok: false, ms: Date.now() - s0, note: error });
          throw e;
        }
      });
    try {
      const s = await notte().sessions.start({
        viewport_width: AGENT_VIEWPORT.width,
        viewport_height: AGENT_VIEWPORT.height,
        idle_timeout_minutes: 3,
        max_duration_minutes: 5,
        tags: { purpose: "genomecare-records" },
      });
      sessionId = s.session_id;
      opts.onStart?.(embedUrl(s.viewer_url ?? ""));
      const exec = async (action: Record<string, unknown>) => {
        const r = await notte().sessions.execute(sessionId, action as never);
        if (!r.success) throw new Error(r.message ?? "Browser action failed");
        return r;
      };
      await step("open_portal", { action: "goto", target: "/sim/portal" }, () => exec({ type: "goto", url: `${base}/sim/portal` }));
      await step("fill_username", { action: "fill", target: "#username", value: "[redacted]" }, () => exec({ type: "fill", selector: "#username", value: simLogins.portal.username }));
      await step("fill_password", { action: "fill", target: "#password", value: "[redacted]" }, () => exec({ type: "fill", selector: "#password", value: simLogins.portal.password }));
      await step("sign_in", { action: "click", target: "#sign-in" }, () => exec({ type: "click", selector: "#sign-in" }));
      const tables = await step(
        "read_records", { action: "evaluate_js", target: "#medications, #labs" },
        async () => {
          const t = parse<{ medications: string[][]; labs: string[][] }>((await exec({ type: "evaluate_js", code: READ_TABLES })).data);
          if (!t?.medications.length) throw new Error("Records tables not found: sign-in may have failed.");
          return t;
        },
        (t) => `${t.medications.length} medications, ${t.labs.length} lab results`,
      );
      out = {
        medications: tables.medications.map(([name, strength, directions, rxNumber, prescriber, startedOn]) => ({ id: ingredientOf(name), name, ingredient: ingredientOf(name), strength, directions, rxNumber, prescriber, startedOn })),
        labs: tables.labs.map(([name, code, value, unit, range, date]) => ({ code, name, value: Number(value), unit, range, date })),
      };
    } finally {
      if (sessionId) await stopSession(sessionId);
    }
    updateCurrentSpan({ metadata: { outcome: "retrieved", medications: out.medications.length, labs: out.labs.length, ms: Date.now() - t0 } });
  });
  await flushTraces();

  const records: RetrievedRecords = { source: "notte", retrievedAt: new Date().toISOString(), traceId, ms: Date.now() - t0, steps, ...out };
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(records, null, 2));
  return records;
}
