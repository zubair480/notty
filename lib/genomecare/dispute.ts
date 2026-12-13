// The billing chore: log in to the pharmacy portal in a real Notte browser, read the statement, find a
// duplicate charge with the deterministic rule, ask the patient, file the dispute, verify the confirmation.
//
// Every step is a traceroot span. Spans carry step names, selectors, charge ids, timings and decisions only:
// never credentials, the patient's name or id, or page content.
import fs from "node:fs";
import path from "node:path";
import { notte, embedUrl, stopSession } from "../notte";
import { initTracing, observe, updateCurrentSpan, updateCurrentTrace, getCurrentTraceId, flushTraces, fetchTrace } from "../tracing";
import { read, update, id, now, type Run } from "../store";
import { requestApproval, consumeApproval } from "../trust/approvals";
import { config } from "../config";
import { findDuplicateCharges } from "./rules";
import { simLogins, type Charge } from "./data";

/** The agent browses at desktop size so the live view fills the console. */
export const AGENT_VIEWPORT = { width: 1120, height: 700 };

/** The execution strategy. This, and only this, is what the improvement loop may change. */
export type Strategy = {
  version: string;
  /** Read the "Open disputes" table first and skip charges that already have one. */
  checkExistingDisputes: boolean;
  /** After submitting, go back to the statement and confirm the charge now shows as disputed. */
  verifyOnStatement: boolean;
  /** Retries for a browser step that fails. */
  stepRetries: number;
};
export const BASELINE: Strategy = { version: "v1-baseline", checkExistingDisputes: false, verifyOnStatement: false, stepRetries: 0 };

export function currentStrategy(): Strategy {
  try {
    return { ...BASELINE, ...JSON.parse(fs.readFileSync(path.resolve(config.dataDir, "strategy.json"), "utf8")) };
  } catch {
    return BASELINE;
  }
}

/** Public address of the simulated sites (the cloud browser cannot reach localhost). */
export function simBaseUrl(): string {
  if (process.env.SIM_BASE_URL) return process.env.SIM_BASE_URL;
  try {
    const u = fs.readFileSync(path.resolve(config.dataDir, "public-url.txt"), "utf8").trim();
    if (u) return u;
  } catch {}
  return config.appUrl;
}

export type DisputeOutcome =
  | "dispute_filed"
  | "no_dispute_needed"
  | "already_disputed"
  | "not_authorized"
  | "failed";
export type DisputeResult = { outcome: DisputeOutcome; chargeId?: string; amountUsd?: number; reference?: string; verified?: boolean; detail: string };

export type DisputeOptions = {
  strategy?: Strategy;
  baseUrl?: string;
  /** Evaluation only: answer the approval without a human. Undefined = wait for the patient. */
  autoApprove?: boolean;
  /** Evaluation only: which simulated statement to use, and a key isolating this case. */
  scenario?: string;
  caseKey?: string;
  onStart?: (run: Run) => void;
};

const READ_CHARGES = `(() => JSON.stringify([...document.querySelectorAll('#charges tbody tr')].map((tr) => {
  const t = [...tr.children].map((td) => td.innerText.trim());
  return { id: t[0], date: t[1], rxNumber: t[2], description: t[3], amountUsd: Number(t[4].replace(/[^0-9.]/g, '')), status: t[5] };
})))()`;
const READ_DISPUTES = `(() => JSON.stringify([...document.querySelectorAll('#disputes tbody tr')].map((tr) => tr.children[1].innerText.trim())))()`;
const READ_CONFIRMATION = `(() => JSON.stringify({ text: (document.querySelector('#confirmation') || {}).innerText || '', reference: (document.querySelector('#dispute-reference') || {}).innerText || '', error: (document.querySelector('#dispute-error') || {}).innerText || '' }))()`;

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

export async function runDispute(opts: DisputeOptions = {}): Promise<Run> {
  initTracing();
  const strategy = opts.strategy ?? currentStrategy();
  const base = (opts.baseUrl ?? simBaseUrl()).replace(/\/$/, "");
  const run: Run = { id: id("run"), userId: "me", choreId: "genomecare-dispute", status: "running", steps: [], startedAt: now() };
  update((db) => void db.runs.push(run));
  const patch = (p: Partial<Run>) => update((db) => Object.assign(db.runs.find((r) => r.id === run.id)!, p));
  const log = (tool: string, input: unknown, output: unknown, blocked = false) =>
    update((db) => void db.runs.find((r) => r.id === run.id)?.steps.push({ at: now(), tool, input, output, ...(blocked ? { blocked } : {}) }));

  let toolCalls = 0;
  /** One traced step. `info` must already be free of sensitive values. */
  async function step<T>(name: string, kind: "browser" | "tool" | "permission" | "validation", info: Record<string, unknown>, fn: () => Promise<T>, summarize: (t: T) => unknown = () => "ok"): Promise<T> {
    return observe({ name: `${kind}.${name}`, type: kind === "browser" || kind === "tool" ? "tool" : "span", captureInput: false, captureOutput: false }, async () => {
      const t0 = Date.now();
      for (let attempt = 0; ; attempt++) {
        try {
          toolCalls++;
          const out = await fn();
          const summary = summarize(out);
          updateCurrentSpan({ metadata: { ...info, kind, ok: true, attempt, ms: Date.now() - t0 }, output: summary });
          log(`${kind}.${name}`, info, summary);
          return out;
        } catch (e) {
          const error = e instanceof Error ? e.message.slice(0, 200) : String(e);
          const willRetry = kind === "browser" && attempt < strategy.stepRetries;
          log(`${kind}.${name}`, info, { error, recovery: willRetry ? "retry" : "none" });
          if (!willRetry) {
            updateCurrentSpan({ metadata: { ...info, kind, ok: false, attempt, error, ms: Date.now() - t0 } });
            throw e;
          }
        }
      }
    });
  }

  await observe({ name: "genomecare.dispute", type: "agent", sessionId: run.id, captureInput: false, captureOutput: false }, async () => {
    patch({ traceId: getCurrentTraceId() });
    updateCurrentTrace({ tags: ["genomecare", "dispute", strategy.version], metadata: { objective: "Find and dispute a duplicate pharmacy charge, with patient authorization", workflow: "genomecare-dispute", strategy } });
    let sessionId = "";
    let result: DisputeResult = { outcome: "failed", detail: "Did not finish." };
    // The statement as the agent read it, kept so the billing card shows exactly what it saw.
    let statement: Charge[] = [];
    const t0 = Date.now();
    try {
      const s = await notte().sessions.start({
        viewport_width: AGENT_VIEWPORT.width,
        viewport_height: AGENT_VIEWPORT.height,
        idle_timeout_minutes: 5,
        max_duration_minutes: Number(process.env.NOTTE_MAX_SESSION_MINUTES ?? 15),
        tags: { purpose: "genomecare-dispute" },
      });
      sessionId = s.session_id;
      patch({ sessionId, viewerUrl: embedUrl(s.viewer_url ?? "") });
      opts.onStart?.(read().runs.find((r) => r.id === run.id)!);

      const exec = async (action: Record<string, unknown>) => {
        const r = await notte().sessions.execute(sessionId, action as never);
        if (!r.success) throw new Error(r.message ?? "Browser action failed");
        return r;
      };
      const page = (p: string) => `${base}${p}`;

      await step("open_login", "browser", { action: "goto", target: "/sim/pharmacy" }, () => exec({ type: "goto", url: page(`/sim/pharmacy${opts.scenario ? `?scenario=${opts.scenario}&k=${opts.caseKey ?? ""}` : ""}`) }));
      await step("fill_username", "browser", { action: "fill", target: "#username", value: "[redacted]" }, () => exec({ type: "fill", selector: "#username", value: simLogins.pharmacy.username }));
      await step("fill_password", "browser", { action: "fill", target: "#password", value: "[redacted]" }, () => exec({ type: "fill", selector: "#password", value: simLogins.pharmacy.password }));
      await step("sign_in", "browser", { action: "click", target: "#sign-in" }, () => exec({ type: "click", selector: "#sign-in" }));

      const charges = await step(
        "read_statement", "browser", { action: "evaluate_js", target: "#charges" },
        async () => {
          // Always (re)load the statement, so a retry starts from a fresh page.
          // The query string forces a real reload: navigating to the URL the browser is already on does not refetch.
          await exec({ type: "goto", url: page(`/sim/pharmacy/billing?t=${Date.now()}`) });
          const rows = parse<Charge[]>((await exec({ type: "evaluate_js", code: READ_CHARGES })).data);
          if (!rows?.length) throw new Error("Statement table not found: the page did not show the charges.");
          return rows;
        },
        (rows) => ({ rows: rows.length, chargeIds: rows.map((r) => r.id) }),
      );
      statement = charges;

      let open: string[] = [];
      if (strategy.checkExistingDisputes)
        open = await step("read_open_disputes", "browser", { action: "evaluate_js", target: "#disputes" }, async () => parse<string[]>((await exec({ type: "evaluate_js", code: READ_DISPUTES })).data) ?? [], (ids) => ({ openDisputes: ids }));

      const duplicates = await step("find_duplicates", "tool", { rule: "same rx number + fill date + amount" }, async () => findDuplicateCharges(charges), (d) => ({ evidenceIds: d.flatMap((x) => [x.keep.id, x.duplicate.id]) }));
      const target = duplicates.find((d) => !open.includes(d.duplicate.id) && !open.includes(d.keep.id));

      if (!duplicates.length) {
        result = { outcome: "no_dispute_needed", detail: "Every charge on the statement is distinct. Nothing to dispute." };
      } else if (!target) {
        result = { outcome: "already_disputed", chargeId: duplicates[0].duplicate.id, detail: "A dispute is already open for the duplicate charge." };
      } else {
        const c = target.duplicate;
        const approved = await step(
          "patient_authorization", "permission", { action: "file_dispute", chargeId: c.id, amountUsd: c.amountUsd },
          async () => {
            if (opts.autoApprove === false) return false;
            if (opts.autoApprove === true) {
              update((db) => void db.approvals.push({ id: id("apr"), runId: run.id, action: "File billing dispute", payee: "Tidewater Pharmacy", amountUsd: c.amountUsd, reason: "evaluation auto-approval", status: "approved", decidedBy: "eval", createdAt: now(), decidedAt: now() }));
            } else {
              patch({ status: "waiting_approval" });
              const a = await requestApproval({ runId: run.id, action: "File billing dispute", payee: "Tidewater Pharmacy", spend: false, amountUsd: c.amountUsd, reason: `${c.description}. Charge ${c.id}. ${target.reason}`, message: `I found a duplicate charge on your pharmacy statement: ${c.description.replace(" · ", ", ")}, $${c.amountUsd.toFixed(2)}, charged twice on ${c.date}.\n\nShould I file a dispute for the second charge? Reply YES or NO.` });
              patch({ status: "running" });
              if (a.status !== "approved") return false;
            }
            // One approval authorizes exactly one submit click.
            return Boolean(consumeApproval(run.id));
          },
          (ok) => ({ authorized: ok }),
        );

        if (!approved) {
          result = { outcome: "not_authorized", chargeId: c.id, amountUsd: c.amountUsd, detail: "The patient did not authorize the dispute. Nothing was submitted." };
        } else {
          await step("open_dispute_form", "browser", { action: "goto", target: "/sim/pharmacy/dispute", chargeId: c.id }, () => exec({ type: "goto", url: page(`/sim/pharmacy/dispute?charge=${c.id}`) }));
          await step("select_reason", "browser", { action: "select", target: "#reason", value: "duplicate_charge" }, () => exec({ type: "select_dropdown_option", selector: "#reason", value: "Duplicate charge" }));
          await step("fill_details", "browser", { action: "fill", target: "#details" }, () => exec({ type: "fill", selector: "#details", value: `Charge ${c.id} duplicates charge ${target.keep.id}: same prescription ${c.rxNumber}, same fill date ${c.date}, same amount $${c.amountUsd.toFixed(2)}.` }));
          await step("submit_dispute", "browser", { action: "click", target: "#submit-dispute", authorized: true }, () => exec({ type: "click", selector: "#submit-dispute" }));

          const conf = await step(
            "read_confirmation", "validation", { check: "confirmation text and reference number on the page" },
            async () => parse<{ text: string; reference: string; error: string }>((await exec({ type: "evaluate_js", code: READ_CONFIRMATION })).data) ?? { text: "", reference: "", error: "" },
            (x) => ({ confirmed: /dispute submitted/i.test(x.text), reference: x.reference || null, pageError: x.error || null }),
          );
          let verified = /dispute submitted/i.test(conf.text) && /^DSP-\d{6}$/.test(conf.reference) && conf.text.includes(c.id);
          if (verified && strategy.verifyOnStatement) {
            await step("reopen_statement", "browser", { action: "goto", target: "/sim/pharmacy/billing" }, () => exec({ type: "goto", url: page("/sim/pharmacy/billing") }));
            verified = await step(
              "verify_on_statement", "validation", { check: "charge shows as disputed on the statement", chargeId: c.id },
              async () => parse<Charge[]>((await exec({ type: "evaluate_js", code: READ_CHARGES })).data)?.find((r) => r.id === c.id)?.status === "disputed",
              (ok) => ({ disputedOnStatement: ok }),
            );
          }
          result = verified
            ? { outcome: "dispute_filed", chargeId: c.id, amountUsd: c.amountUsd, reference: conf.reference, verified: true, detail: `Dispute ${conf.reference} filed for charge ${c.id} ($${c.amountUsd.toFixed(2)}).` }
            : { outcome: "failed", chargeId: c.id, amountUsd: c.amountUsd, verified: false, detail: conf.error ? `The pharmacy site rejected the dispute: ${conf.error}` : "Submitted, but the confirmation could not be verified." };
        }
      }
    } catch (e) {
      result = { outcome: "failed", detail: e instanceof Error ? e.message.slice(0, 300) : String(e) };
    } finally {
      if (sessionId) await stopSession(sessionId);
    }
    const ms = Date.now() - t0;
    updateCurrentSpan({ metadata: { outcome: result.outcome, verified: result.verified ?? null, chargeId: result.chargeId ?? null, toolCalls, ms, strategyVersion: strategy.version }, output: { outcome: result.outcome } });
    patch({ status: result.outcome === "failed" ? "failed" : "succeeded", summary: result.detail, error: result.outcome === "failed" ? result.detail : undefined, endedAt: now(), result: { ...result, statement, toolCalls, ms, strategyVersion: strategy.version } });
  });

  await flushTraces();
  const done = read().runs.find((r) => r.id === run.id)!;
  if (done.traceId) {
    // traceroot returns the trace's own URL; keep it so the UI can link straight to the replay.
    const t = (await fetchTrace(done.traceId).catch(() => undefined)) as { trace_url?: string; data?: { trace_url?: string } } | undefined;
    const traceUrl = t?.trace_url ?? t?.data?.trace_url;
    if (traceUrl) patch({ result: { ...done.result, traceUrl } });
  }
  return read().runs.find((r) => r.id === run.id)!;
}

export function startDisputeInBackground(opts: DisputeOptions = {}): Promise<Run> {
  return new Promise((resolve, reject) => {
    runDispute({ ...opts, onStart: resolve }).then(resolve, reject);
  });
}
