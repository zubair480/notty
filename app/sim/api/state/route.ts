import { groundTruth, makeKey, resetKey } from "@/lib/sim/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Ground truth for the evaluator: what the simulated pharmacy actually recorded for one case. Synthetic data only. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  return Response.json(groundTruth(makeKey(q.get("scenario") ?? "", q.get("k") ?? "")));
}

/** Reset one case (or the live demo statement when no key is given). */
export async function DELETE(req: Request) {
  const q = new URL(req.url).searchParams;
  resetKey(makeKey(q.get("scenario") ?? "", q.get("k") ?? ""));
  return Response.json({ ok: true });
}
