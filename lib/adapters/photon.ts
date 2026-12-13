// Photon: talk to your agent over iMessage / WhatsApp / Telegram / SMS.
// THIN ADAPTER for the Photon beta REST API (https://api.photon.codes/v1, API version 2026-07-01).
// Checked against https://photon.codes/docs/beta (send-messages, webhook, event-types) and, read-only, against the
// live project: GET project / spaces / users / messages return the shapes used below.
// Without PHOTON_API_KEY (or with PHOTON_MOCK=1) messages are only logged and stored, so the demo still works.
//
// A shared iMessage line cannot start a conversation: it only sends in a direct space, to a person who has texted
// it first. So the space (and the agent user to send as) is captured from the first inbound message.
import crypto from "node:crypto";
import { config } from "../config";
import { read, update, id, now } from "../store";

const API = "https://api.photon.codes/v1";
const VERSION = "2026-07-01";

const headers = (extra: Record<string, string> = {}) => ({
  Authorization: `Bearer ${config.photon.apiKey}`,
  "Photon-Version": VERSION,
  ...extra,
});

type Target = { spaceId: string; senderId?: string };

/** Where updates go: the space captured from the last inbound message, else PHOTON_SPACE_ID (+ PHOTON_SENDER_ID). */
function target(): Target | undefined {
  const stored = read().photonSpace;
  if (stored?.spaceId) return stored;
  if (config.photon.spaceId) return { spaceId: config.photon.spaceId, senderId: process.env.PHOTON_SENDER_ID || undefined };
  return undefined;
}

/**
 * `senderId` is required by POST /messages: the project's agent user that is a participant of the space.
 * Normally it comes from the inbound message's `receivedBy.id`. If only a space id was configured by hand,
 * look it up with two read-only calls (GET spaces, GET users) and pick the agent participant.
 */
async function resolveSenderId(spaceId: string): Promise<string | undefined> {
  const base = `${API}/projects/${config.photon.projectId}`;
  const get = async (path: string) => {
    const res = await fetch(`${base}${path}`, { headers: headers() });
    if (!res.ok) throw new Error(`GET ${path.split("?")[0]} -> HTTP ${res.status}`);
    return ((await res.json()) as { items?: Array<Record<string, unknown>> }).items ?? [];
  };
  try {
    const [spaces, users] = await Promise.all([get("/spaces?pageSize=200"), get("/users?pageSize=200")]);
    const participants = (spaces.find((s) => s.id === spaceId)?.participantIds as string[] | undefined) ?? [];
    const agents = users.filter((u) => u.kind === "agent");
    const agent = agents.find((u) => participants.includes(u.id as string)) ?? (agents.length === 1 ? agents[0] : undefined);
    return agent?.id as string | undefined;
  } catch (err) {
    console.error(`[photon] could not resolve the agent user: ${(err as Error).message}`);
    return undefined;
  }
}

export type SendPhotonOptions = {
  /** Inbound message this answers. Makes the idempotency key `reply-<id>` (as the docs suggest), so a retried webhook cannot double-send. */
  replyTo?: string;
  /** Send into this space instead of the stored one (e.g. the space the inbound message came from). */
  spaceId?: string;
  senderId?: string;
};

export async function sendPhoton(text: string, opts: SendPhotonOptions = {}): Promise<void> {
  const stored = target();
  const space: Target | undefined = opts.spaceId
    ? { spaceId: opts.spaceId, senderId: opts.senderId ?? (stored?.spaceId === opts.spaceId ? stored.senderId : undefined) }
    : stored;
  const mocked = config.photon.mock || !space;
  update((db) => void db.messages.push({ id: id("msg"), channel: "photon", direction: "out", text, at: now(), mocked }));
  if (mocked || !space) {
    console.log(`[photon:mock] ${text.slice(0, 120)}`);
    return;
  }
  let senderId = space.senderId;
  if (!senderId) {
    senderId = await resolveSenderId(space.spaceId);
    if (senderId && read().photonSpace?.spaceId === space.spaceId) update((db) => void (db.photonSpace = { spaceId: space.spaceId, senderId }));
  }
  if (!senderId) {
    console.error("[photon] send skipped: no agent user (senderId) for this space. Text the Photon line once, or set PHOTON_SENDER_ID.");
    return;
  }
  try {
    const res = await fetch(`${API}/projects/${config.photon.projectId}/messages`, {
      method: "POST",
      headers: headers({
        "Content-Type": "application/json",
        "Idempotency-Key": opts.replyTo ? `reply-${opts.replyTo}` : crypto.randomUUID(),
      }),
      body: JSON.stringify({
        spaceId: space.spaceId,
        senderId,
        content: { type: "text", format: "plain", text },
      }),
    });
    // 202 = persisted for asynchronous delivery. `status` can still be "failed" in the body.
    if (!res.ok) return void console.error(`[photon] send failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    const sent = (await res.json().catch(() => ({}))) as { status?: string; failure?: { code?: string } };
    if (sent.status === "failed") console.error(`[photon] message failed: ${sent.failure?.code ?? "unknown"}`);
  } catch (err) {
    console.error(`[photon] send failed: ${(err as Error).message}`);
  }
}

type PhotonUser = { id?: string; kind?: string; handle?: string; platform?: string };

/**
 * The `message.received` event (only the fields we read). Envelope: { id, type, apiVersion, source, timestamp, data }.
 * `data.object` is the Message: `sentBy` is the person, `receivedBy` is our agent user (optional in the schema),
 * `space` is the conversation, `content` is `{ type: "text", format, text }` for a text message.
 */
export type PhotonEvent = {
  id?: string;
  type: string;
  apiVersion?: string;
  source?: string;
  data?: {
    projectId?: string;
    object?: {
      id?: string;
      platform?: string;
      status?: string;
      content?: { type?: string; format?: string; text?: string };
      sentBy?: PhotonUser;
      receivedBy?: PhotonUser;
      space?: { id?: string; kind?: string; platform?: string };
    };
  };
};

export type PhotonInbound = { text: string; messageId?: string; spaceId?: string; senderId?: string; from?: string };

/** Parse an inbound text message from a person. Anything else (other event types, non-text, agent echoes) is undefined. */
export function parsePhotonInbound(evt: PhotonEvent): PhotonInbound | undefined {
  const msg = evt?.data?.object;
  if (evt?.type !== "message.received" || !msg) return undefined;
  if (msg.content?.type && msg.content.type !== "text") return undefined;
  if (msg.sentBy?.kind === "agent") return undefined;
  const text = msg.content?.text?.trim();
  if (!text) return undefined;
  return { text, messageId: msg.id, spaceId: msg.space?.id, senderId: msg.receivedBy?.id, from: msg.sentBy?.id };
}

/** Pull the text out of an inbound event and remember the conversation so updates go back to it. */
export function recordPhotonInbound(evt: PhotonEvent): string | undefined {
  const inbound = parsePhotonInbound(evt);
  if (!inbound) return undefined;
  update((db) => {
    if (inbound.spaceId) {
      // Keep a known senderId if this event (schema: receivedBy is optional) does not carry one.
      const known = db.photonSpace?.spaceId === inbound.spaceId ? db.photonSpace.senderId : undefined;
      db.photonSpace = { spaceId: inbound.spaceId, senderId: inbound.senderId ?? known };
    }
    db.messages.push({ id: id("msg"), channel: "photon", direction: "in", text: inbound.text, from: inbound.from, at: now() });
  });
  return inbound.text;
}
