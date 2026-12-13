import { cookies } from "next/headers";
import { CARE_TEAM, sendMessage } from "@/lib/sim/messages";

export const runtime = "nodejs";
const go = (to: string) => new Response(null, { status: 303, headers: { Location: to } });

export async function POST(req: Request) {
  if (!(await cookies()).get("sim_portal")) return go("/sim/portal");
  const form = await req.formData();
  const recipient = String(form.get("recipient") ?? "");
  const subject = String(form.get("subject") ?? "").trim().slice(0, 160);
  const body = String(form.get("message") ?? "").trim().slice(0, 4000);
  if (!CARE_TEAM.includes(recipient) || !subject || !body) return go(`/sim/portal/messages/new?error=${encodeURIComponent("Choose a recipient and write a subject and a message.")}`);
  return go(`/sim/portal/messages/${sendMessage(recipient, subject, body).id}`);
}
