import { startDisputeInBackground } from "@/lib/genomecare/dispute";
import { read } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  return Response.json(await startDisputeInBackground());
}

/** Latest dispute run, so a reload picks up where it was. */
export async function GET() {
  const db = read();
  const run = db.runs.filter((r) => r.choreId === "genomecare-dispute").at(-1);
  const approval = run && db.approvals.find((a) => a.runId === run.id && a.status === "pending");
  return Response.json({ run: run ?? null, approval: approval ?? null });
}
