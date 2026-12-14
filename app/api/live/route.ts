import { read } from "@/lib/store";
import { config } from "@/lib/config";
import { handleUserMessage, demoState, startDemo } from "@/lib/genomecare/assistant";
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
  const demo = demoState();
  // Everything the agent has done since the walkthrough started, so the whole workflow is visible in one place.
  const since = demo.startedAt ? runs.filter((r) => r.startedAt >= demo.startedAt) : [];
  const lastOf = (chore: string) => runs.filter((r) => r.choreId === chore && r.status === "succeeded").at(-1);
  return Response.json({
    demo: { ...demo, runs: since },
    // Where traces are kept: the project's trace page, taken from a link traceroot itself returned. A run's trace id is appended.
    traceBase: (() => {
      const u = runs.map((r) => (r.result as { traceUrl?: string } | undefined)?.traceUrl).find((x): x is string => typeof x === "string" && x.includes("traceId="));
      return u ? u.slice(0, u.indexOf("traceId=") + "traceId=".length) : "";
    })(),
    connected: {
      genome: { on: demo.startedAt ? since.some((r) => r.choreId === "genomecare-genome" && r.status === "succeeded") : Boolean(loadGenotype()), note: lastOf("genomecare-genome")?.summary ?? "" },
      portal: { on: Boolean(loadRetrievedRecords()), note: loadRetrievedRecords() ? `${loadRetrievedRecords()!.medications.length} medications, ${loadRetrievedRecords()!.labs.length} lab results` : "" },
      doctor: { on: Boolean(since.find((r) => r.choreId === "genomecare-followup" && (r.result as { outcome?: string } | undefined)?.outcome === "message_sent")), note: String((since.find((r) => r.choreId === "genomecare-followup")?.result as { reference?: string } | undefined)?.reference ?? "") },
      pharmacy: { on: Boolean(since.find((r) => r.choreId === "genomecare-dispute" && (r.result as { outcome?: string } | undefined)?.outcome === "dispute_filed")), note: String((since.find((r) => r.choreId === "genomecare-dispute")?.result as { reference?: string } | undefined)?.reference ?? "") },
      phone: { on: !config.photon.mock && Boolean(db.photonSpace?.spaceId), note: "" },
    },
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
  const { text, demo, image } = (await req.json()) as { text?: string; demo?: boolean; image?: string };
  if (demo) return Response.json(startDemo());
  const photo = typeof image === "string" && /^data:image\/(png|jpe?g|webp|gif);base64,/.test(image) && image.length < 8_000_000 ? image : undefined;
  if (!text?.trim() && !photo) return Response.json({ error: "empty" }, { status: 400 });
  await handleUserMessage((text ?? "").trim().slice(0, 500), "console", photo);
  return Response.json({ ok: true });
}
