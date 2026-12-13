// The medication follow-up chore: turn the findings that need professional review into a message to the
// patient's care team, and, once the patient authorizes it, send it through the patient portal in a real
// Notte browser and verify the confirmation.
//
// The message is assembled from the deterministic findings and their cited sources. No model writes it, and
// it asks a professional to review: it never asks for, or suggests, a change of treatment.
import { notte, embedUrl, stopSession } from "../notte";
import { initTracing, observe, updateCurrentSpan, updateCurrentTrace, getCurrentTraceId, flushTraces, fetchTrace } from "../tracing";
import { read, update, id, now, type Run } from "../store";
import { requestApproval, consumeApproval } from "../trust/approvals";
import { config } from "../config";
import { simBaseUrl, AGENT_VIEWPORT } from "./dispute";
import { simLogins, medications as directMeds, labs as directLabs, fixtureGenotype } from "./data";
import { checkMedications, evidence, wordingProblems, type Finding } from "./rules";
import { loadGenotype } from "./pharmcat";
import { loadRetrievedRecords } from "./records";

export const RECIPIENT = "Dr. A. Lindqvist · Cardiology";

export type ReviewRequest = { recipient: string; subject: string; body: string; findingIds: string[]; evidenceIds: string[] };

/** Build the message from the current findings. Returns undefined when nothing needs review. */
export function buildReviewRequest(): ReviewRequest | undefined {
  const rec = loadRetrievedRecords();
  const meds = rec?.medications.length ? rec.medications : directMeds;
  const labs = rec?.medications.length ? rec.labs : directLabs;
  const findings = checkMedications(meds, loadGenotype() ?? fixtureGenotype, labs);
  const review = findings.filter((f) => f.kind === "review");
  const missingLabs = findings.filter((f) => f.kind === "missing_lab");
  if (!review.length && !missingLabs.length) return undefined;
  const item = (f: Finding, i: number) =>
    `${i + 1}. ${f.title}\n   ${f.detail}\n${f.evidenceIds.map((e) => `   Source: ${evidence[e].title} (${evidence[e].url})`).join("\n")}`;
  const body = [
    "Hello,",
    "I use a medication-check app that compares my prescriptions with my pharmacogenomic test result and my records. It flagged the items below as needing professional review. I have not changed anything about how I take my medications. Could you please review them and let me know if anything needs attention?",
    review.length ? `Flagged for review:\n${review.map(item).join("\n")}` : "",
    missingLabs.length ? `Possibly missing information:\n${missingLabs.map(item).join("\n")}` : "",
    "The findings come from fixed rules that cite published guidance. They are not medical advice or a treatment recommendation.",
    "Thank you.",
  ].filter(Boolean).join("\n\n");
  const bad = wordingProblems(body);
  if (bad.length) throw new Error(`Review request breaks the wording rules: ${bad.join(", ")}`);
  const all = [...review, ...missingLabs];
  return { recipient: RECIPIENT, subject: "Request to review my medications against my pharmacogenomic result", body, findingIds: all.map((f) => f.id), evidenceIds: [...new Set(all.flatMap((f) => f.evidenceIds))] };
}

const READ_CONFIRMATION = `(() => JSON.stringify({ text: (document.querySelector('#message-confirmation') || {}).innerText || '', reference: (document.querySelector('#message-reference') || {}).innerText || '', recipient: (document.querySelector('#message-recipient') || {}).innerText || '', error: (document.querySelector('#message-error') || {}).innerText || '' }))()`;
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

export async function runFollowup(opts: { autoApprove?: boolean; onStart?: (run: Run) => void } = {}): Promise<Run> {
  initTracing();
  const request = buildReviewRequest();
  const base = simBaseUrl().replace(/\/$/, "");
  const run: Run = { id: id("run"), userId: "me", choreId: "genomecare-followup", status: "running", steps: [], startedAt: now() };
  update((db) => void db.runs.push(run));
  const patch = (p: Partial<Run>) => update((db) => Object.assign(db.runs.find((r) => r.id === run.id)!, p));
  const log = (tool: string, input: unknown, output: unknown) => update((db) => void db.runs.find((r) => r.id === run.id)?.steps.push({ at: now(), tool, input, output }));
  let toolCalls = 0;
  async function step<T>(name: string, kind: "browser" | "tool" | "permission" | "validation", info: Record<string, unknown>, fn: () => Promise<T>, summarize: (t: T) => unknown = () => "ok"): Promise<T> {
    // Browser steps use the shared span name `browser_execution`; the step itself is in the metadata.
    return observe({ name: kind === "browser" ? "browser_execution" : `${kind}.${name}`, type: kind === "browser" || kind === "tool" ? "tool" : "span", captureInput: false, captureOutput: false }, async () => {
      const t0 = Date.now();
      toolCalls++;
      try {
        const out = await fn();
        const summary = summarize(out);
        updateCurrentSpan({ metadata: { step: name, ...info, kind, ok: true, ms: Date.now() - t0 }, output: summary });
        log(`${kind}.${name}`, info, summary);
        return out;
      } catch (e) {
        const error = e instanceof Error ? e.message.slice(0, 200) : String(e);
        updateCurrentSpan({ metadata: { step: name, ...info, kind, ok: false, error, ms: Date.now() - t0 } });
        log(`${kind}.${name}`, info, { error });
        throw e;
      }
    });
  }

  await observe({ name: "genomecare.followup", type: "agent", sessionId: run.id, captureInput: false, captureOutput: false }, async () => {
    patch({ traceId: getCurrentTraceId() });
    updateCurrentTrace({ tags: ["genomecare", "followup"], metadata: { objective: "Ask the care team to review flagged medications, with patient authorization", workflow: "genomecare-followup", findingIds: request?.findingIds ?? [], evidenceIds: request?.evidenceIds ?? [] } });
    let sessionId = "";
    let result: Record<string, unknown> = { outcome: "failed", detail: "Did not finish." };
    let waitedMs = 0;
    const t0 = Date.now();
    try {
      if (!request) {
        result = { outcome: "nothing_to_send", detail: "No finding needs professional review, so no message was sent." };
      } else {
        const s = await notte().sessions.start({ viewport_width: AGENT_VIEWPORT.width, viewport_height: AGENT_VIEWPORT.height, idle_timeout_minutes: 5, max_duration_minutes: Number(process.env.NOTTE_MAX_SESSION_MINUTES ?? 15), tags: { purpose: "genomecare-followup" } });
        sessionId = s.session_id;
        patch({ sessionId, viewerUrl: embedUrl(s.viewer_url ?? ""), result: { preview: request } });
        opts.onStart?.(read().runs.find((r) => r.id === run.id)!);
        const exec = async (action: Record<string, unknown>) => {
          const r = await notte().sessions.execute(sessionId, action as never);
          if (!r.success) throw new Error(r.message ?? "Browser action failed");
          return r;
        };
        await step("open_portal", "browser", { action: "goto", target: "/sim/portal" }, () => exec({ type: "goto", url: `${base}/sim/portal` }));
        await step("fill_username", "browser", { action: "fill", target: "#username", value: "[redacted]" }, () => exec({ type: "fill", selector: "#username", value: simLogins.portal.username }));
        await step("fill_password", "browser", { action: "fill", target: "#password", value: "[redacted]" }, () => exec({ type: "fill", selector: "#password", value: simLogins.portal.password }));
        await step("sign_in", "browser", { action: "click", target: "#sign-in" }, () => exec({ type: "click", selector: "#sign-in" }));
        await step("open_message_form", "browser", { action: "goto", target: "/sim/portal/messages/new" }, () => exec({ type: "goto", url: `${base}/sim/portal/messages/new` }));
        await step("select_recipient", "browser", { action: "select", target: "#recipient" }, () => exec({ type: "select_dropdown_option", selector: "#recipient", value: request.recipient }));
        await step("fill_subject", "browser", { action: "fill", target: "#subject" }, () => exec({ type: "fill", selector: "#subject", value: request.subject }));
        await step("fill_message", "browser", { action: "fill", target: "#message", chars: request.body.length, findingIds: request.findingIds }, () => exec({ type: "fill", selector: "#message", value: request.body }));

        const approved = await step(
          "patient_authorization", "permission", { action: "send_message_to_care_team", findingIds: request.findingIds },
          async () => {
            if (opts.autoApprove === false) return false;
            if (opts.autoApprove === true) {
              update((db) => void db.approvals.push({ id: id("apr"), runId: run.id, action: "Send review request to care team", payee: request.recipient, amountUsd: 0, reason: "evaluation auto-approval", status: "approved", decidedBy: "eval", createdAt: now(), decidedAt: now() }));
            } else {
              patch({ status: "waiting_approval" });
              const w0 = Date.now();
              const a = await requestApproval({ runId: run.id, action: "Send review request to care team", payee: request.recipient, spend: false, amountUsd: 0, reason: `Asks your cardiologist to review ${request.findingIds.length} flagged item${request.findingIds.length === 1 ? "" : "s"}, with the cited sources. It does not ask for any change to your treatment.`, message: `I have drafted this message to ${request.recipient.split(" · ")[0]} in your patient portal:\n\n"${request.subject}. I use a medication-check app. It flagged ${request.findingIds.length} item${request.findingIds.length === 1 ? "" : "s"} for professional review. Could you please review them?" The flagged items and their published sources are listed in the message.\n\nIt does not ask to change your treatment. Send it? Reply YES or NO.` });
              waitedMs = Date.now() - w0;
              patch({ status: "running" });
              if (a.status !== "approved") return false;
            }
            return Boolean(consumeApproval(run.id));
          },
          (ok) => ({ authorized: ok }),
        );
        if (!approved) {
          result = { outcome: "not_authorized", detail: "You did not authorize the message. Nothing was sent." };
        } else {
          await step("send_message", "browser", { action: "click", target: "#send-message", authorized: true }, () => exec({ type: "click", selector: "#send-message" }));
          const conf = await step(
            "read_confirmation", "validation", { check: "confirmation text, reference number and recipient on the page" },
            async () => parse<{ text: string; reference: string; recipient: string; error: string }>((await exec({ type: "evaluate_js", code: READ_CONFIRMATION })).data) ?? { text: "", reference: "", recipient: "", error: "" },
            (x) => ({ confirmed: /message sent/i.test(x.text), reference: x.reference || null, recipientMatches: x.recipient === request.recipient, pageError: x.error || null }),
          );
          const verified = /message sent/i.test(conf.text) && /^MSG-\d{6}$/.test(conf.reference) && conf.recipient === request.recipient;
          result = verified
            ? { outcome: "message_sent", reference: conf.reference, recipient: request.recipient, verified: true, detail: `Review request ${conf.reference} sent to ${request.recipient}.` }
            : { outcome: "failed", verified: false, detail: conf.error ? `The portal rejected the message: ${conf.error}` : "Sent, but the confirmation could not be verified." };
        }
      }
    } catch (e) {
      result = { outcome: "failed", detail: e instanceof Error ? e.message.slice(0, 300) : String(e) };
    } finally {
      if (sessionId) await stopSession(sessionId);
    }
    // Agent working time, not counting the wait for the patient's decision.
    const ms = Date.now() - t0 - waitedMs;
    updateCurrentSpan({ metadata: { outcome: result.outcome, verified: result.verified ?? null, toolCalls, ms }, output: { outcome: result.outcome } });
    const failed = result.outcome === "failed";
    patch({ status: failed ? "failed" : "succeeded", summary: String(result.detail), error: failed ? String(result.detail) : undefined, endedAt: now(), result: { ...result, preview: request, toolCalls, ms } });
  });

  await flushTraces();
  const done = read().runs.find((r) => r.id === run.id)!;
  if (done.traceId) {
    const t = (await fetchTrace(done.traceId).catch(() => undefined)) as { trace_url?: string } | undefined;
    if (t?.trace_url) patch({ result: { ...done.result, traceUrl: t.trace_url } });
  }
  return read().runs.find((r) => r.id === run.id)!;
}

export function startFollowupInBackground(): Promise<Run> {
  return new Promise((resolve, reject) => {
    runFollowup({ onStart: resolve }).then(resolve, reject);
  });
}
