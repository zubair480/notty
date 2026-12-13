import { buildReviewRequest, startFollowupInBackground } from "@/lib/genomecare/followup";
import { read } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Start the follow-up: the browser agent drafts the message in the portal, then waits for authorization. */
export async function POST() {
  return Response.json(await startFollowupInBackground());
}

/** The message that would be sent, plus the latest follow-up run and any pending authorization. */
export async function GET() {
  const db = read();
  const run = db.runs.filter((r) => r.choreId === "genomecare-followup").at(-1);
  const approval = run && db.approvals.find((a) => a.runId === run.id && a.status === "pending");
  return Response.json({ preview: buildReviewRequest() ?? null, run: run ?? null, approval: approval ?? null });
}
