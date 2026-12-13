import { cookies } from "next/headers";
import { fileDispute } from "@/lib/sim/store";

export const runtime = "nodejs";

const go = (to: string) => new Response(null, { status: 303, headers: { Location: to } });

export async function POST(req: Request) {
  const session = (await cookies()).get("sim_pharmacy");
  if (!session) return go("/sim/pharmacy");
  const form = await req.formData();
  const chargeId = String(form.get("charge_id") ?? "");
  const reason = String(form.get("reason") ?? "");
  const details = String(form.get("details") ?? "").slice(0, 500);
  const back = (msg: string) => go(`/sim/pharmacy/dispute?charge=${encodeURIComponent(chargeId)}&error=${encodeURIComponent(msg)}`);
  if (!reason) return back("Choose a reason.");
  const d = fileDispute(decodeURIComponent(session.value), chargeId, reason, details);
  return "error" in d ? back(d.error) : go(`/sim/pharmacy/dispute/${d.id}`);
}
