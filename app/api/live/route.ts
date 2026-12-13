import { read } from "@/lib/store";
import { config } from "@/lib/config";
import { handleUserMessage } from "@/lib/genomecare/assistant";
import { ensurePhonePoller, phoneStatus } from "@/lib/genomecare/phone";
import { loadRetrievedRecords } from "@/lib/genomecare/records";
import { loadGenotype } from "@/lib/genomecare/pharmcat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Everything the live screen shows: the conversation, the run in progress, and its trace steps. */
export async function GET() {
  ensurePhonePoller();
  const db = read();
  const runs = db.runs.filter((r) => r.choreId.startsWith("genomecare-"));
  const live = runs.find((r) => r.status === "running" || r.status === "waiting_approval");
  const run = live ?? runs.at(-1) ?? null;
  const approval = db.approvals.find((a) => a.status === "pending") ?? null;
  return Response.json({
    messages: db.messages.filter((m) => m.channel !== "email").slice(-40).map(({ id, channel, direction, text, at, mocked }) => ({ id, channel, direction, text, at, mocked: Boolean(mocked) })),
    run,
    approval: approval && { id: approval.id, action: approval.action, payee: approval.payee, amountUsd: approval.amountUsd, reason: approval.reason },
    history: runs.slice(-8).reverse().map((r) => ({ id: r.id, choreId: r.choreId, status: r.status, summary: r.summary ?? r.error ?? "", traceId: r.traceId ?? null, traceUrl: (r.result as { traceUrl?: string } | undefined)?.traceUrl ?? null, startedAt: r.startedAt, steps: r.steps.length })),
    setup: { recordsConnected: Boolean(loadRetrievedRecords()), genomeProcessed: Boolean(loadGenotype()) },
    phone: { live: !config.photon.mock && Boolean(db.photonSpace?.spaceId), reading: phoneStatus.enabled, lastPollAt: phoneStatus.lastPollAt, error: phoneStatus.lastError || null },
  });
}

/** A message typed on the live screen instead of on the phone. Same assistant, same rules. */
export async function POST(req: Request) {
  const { text } = (await req.json()) as { text?: string };
  if (!text?.trim()) return Response.json({ error: "empty" }, { status: 400 });
  await handleUserMessage(text.trim().slice(0, 500), "console");
  return Response.json({ ok: true });
}
