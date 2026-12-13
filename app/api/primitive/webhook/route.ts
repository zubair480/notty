// Primitive inbound email: store it for the agent (check_inbox), and accept "yes <id>" approvals by email.
import { config } from "@/lib/config";
import { verifyPrimitiveSignature, parseApprovalReply } from "@/lib/adapters/webhooks";
import { isOwnerEmail, recordInboundEmail, type PrimitiveEvent } from "@/lib/adapters/primitive";
import { decide } from "@/lib/trust/approvals";

export const runtime = "nodejs";

// The top-level event `id` is stable across retries and replays to the same endpoint.
const seen = new Set<string>();

export async function POST(req: Request) {
  const raw = await req.text();
  if (!config.primitive.mock && !verifyPrimitiveSignature(config.primitive.webhookSecret, req.headers.get("primitive-signature"), raw))
    return new Response("bad signature", { status: 401 });
  let evt: PrimitiveEvent;
  try {
    evt = JSON.parse(raw) as PrimitiveEvent;
  } catch {
    return new Response("bad json", { status: 400 });
  }
  if (evt.id && seen.has(evt.id)) return Response.json({ ok: true, duplicate: true });
  if (evt.id) seen.add(evt.id);
  const body = recordInboundEmail(evt);
  // Anyone can email the inbox, so only the owner's (authenticated) address can approve a payment.
  const reply = body && isOwnerEmail(evt) ? parseApprovalReply(body) : undefined;
  if (reply?.id) decide(reply.id, reply.approve, "email");
  return Response.json({ ok: true });
}
