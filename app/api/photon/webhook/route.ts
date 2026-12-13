// Photon inbound: "pay the electric bill", "yes 3fa9c1", "status".
import { config } from "@/lib/config";
import { verifyStandardWebhook } from "@/lib/adapters/webhooks";
import { parsePhotonInbound, recordPhotonInbound, sendPhoton, type PhotonEvent } from "@/lib/adapters/photon";
import { handleInboundText } from "@/lib/inbound";

export const runtime = "nodejs";

// Photon can deliver an event more than once; `webhook-id` (= the event id) is stable across retries.
const seen = new Set<string>();
const firstTime = (eventId: string | null | undefined) => {
  if (!eventId) return true;
  if (seen.has(eventId)) return false;
  seen.add(eventId);
  if (seen.size > 2000) seen.delete(seen.values().next().value as string);
  return true;
};

export async function POST(req: Request) {
  const raw = await req.text();
  // Docs: return 400 when verification fails (a non-retryable 4xx), and never process the event.
  if (!config.photon.mock && !verifyStandardWebhook(config.photon.webhookSecret, req.headers, raw))
    return new Response("bad signature", { status: 400 });
  let evt: PhotonEvent;
  try {
    evt = JSON.parse(raw) as PhotonEvent;
  } catch {
    return new Response("bad json", { status: 400 });
  }
  // Unknown event types and duplicates are acknowledged with 2xx so Photon does not retry them.
  if (!firstTime(req.headers.get("webhook-id") ?? evt.id)) return Response.json({ ok: true, duplicate: true });
  const inbound = parsePhotonInbound(evt);
  const text = recordPhotonInbound(evt);
  if (text) await sendPhoton(await handleInboundText(text, "photon"), { replyTo: inbound?.messageId, spaceId: inbound?.spaceId, senderId: inbound?.senderId });
  return Response.json({ ok: true });
}
