// Inbound iMessages. Photon can push them to a webhook, but a webhook needs a stable public URL and ours is
// a temporary tunnel, so the app also reads new messages straight from Photon's API every few seconds.
import fs from "node:fs";
import path from "node:path";
import { config } from "../config";
import { recordPhotonInbound, parsePhotonInbound, sendPhoton, type PhotonEvent } from "../adapters/photon";
import { handleUserMessage } from "./assistant";
import { update, id, now } from "../store";

const file = () => path.resolve(config.dataDir, "phone-seen.json");
function loadSeen(): { ids: string[]; primed: boolean } {
  try {
    return JSON.parse(fs.readFileSync(file(), "utf8"));
  } catch {
    return { ids: [], primed: false };
  }
}
function saveSeen(s: { ids: string[]; primed: boolean }) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify({ ids: s.ids.slice(-500), primed: s.primed }));
}

export const phoneStatus = { enabled: false, lastPollAt: "", lastError: "" };

/** Mark a message id as handled (the webhook calls this too, so nothing is answered twice). */
export function markSeen(messageId?: string): boolean {
  if (!messageId) return true;
  const s = loadSeen();
  if (s.ids.includes(messageId)) return false;
  s.ids.push(messageId);
  saveSeen(s);
  return true;
}

async function pollOnce() {
  const res = await fetch(`https://api.photon.codes/v1/projects/${config.photon.projectId}/messages?direction=received&pageSize=20`, {
    headers: { Authorization: `Bearer ${config.photon.apiKey}`, "Photon-Version": "2026-07-01" },
  });
  phoneStatus.lastPollAt = new Date().toISOString();
  if (!res.ok) throw new Error(`Photon messages: HTTP ${res.status}`);
  const items = (((await res.json()) as { items?: Array<Record<string, unknown>> }).items ?? []) as Array<{ id?: string; createdAt?: string }>;
  const seen = loadSeen();
  // First poll after a fresh start: remember what is already there, answer nothing old.
  if (!seen.primed) return saveSeen({ ids: items.map((m) => String(m.id)), primed: true });
  const fresh = items.filter((m) => m.id && !seen.ids.includes(m.id)).sort((a, b) => String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")));
  for (const m of fresh) {
    if (!markSeen(m.id)) continue;
    const evt = { type: "message.received", data: { object: m } } as PhotonEvent;
    const content = (m as { content?: Record<string, unknown>; sentBy?: { kind?: string } }).content;
    if (content && content.type !== "text" && (m as { sentBy?: { kind?: string } }).sentBy?.kind !== "agent") {
      await handlePhoto(content).catch((e) => console.error("[phone] photo:", e instanceof Error ? e.message : e));
      continue;
    }
    if (!parsePhotonInbound(evt)) continue;
    const text = recordPhotonInbound(evt);
    if (text) await handleUserMessage(text, "photon").catch((e) => console.error("[phone]", e instanceof Error ? e.message : e));
  }
  phoneStatus.lastError = "";
}

/**
 * A photo from the phone. Photon delivers `{ type: "attachment", attachmentId }`; the bytes come from
 * GET /projects/{id}/attachments/{attachmentId}/content. iPhones send HEIC, which is converted to JPEG here
 * because the vision model does not read HEIC.
 */
async function handlePhoto(content: Record<string, unknown>) {
  const attachmentId = typeof content.attachmentId === "string" ? content.attachmentId : undefined;
  const caption = typeof content.text === "string" ? content.text : typeof content.caption === "string" ? content.caption : "";
  update((db) => void db.messages.push({ id: id("msg"), channel: "photon", direction: "in", text: `[Photo] ${caption}`.trim(), at: now() }));
  if (!attachmentId) {
    console.log("[phone] non-text message without an attachment id; keys:", Object.keys(content).join(","));
    return sendPhoton("I got something I could not open. Could you send it as a photo, or tell me in words?");
  }
  const res = await fetch(`https://api.photon.codes/v1/projects/${config.photon.projectId}/attachments/${attachmentId}/content`, {
    headers: { Authorization: `Bearer ${config.photon.apiKey}`, "Photon-Version": "2026-07-01" },
  });
  if (!res.ok) throw new Error(`could not fetch the photo: HTTP ${res.status}`);
  let type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
  let bytes = Buffer.from(await res.arrayBuffer());
  if (!type.startsWith("image/")) return sendPhoton("I can only look at photos for now. Could you send that as a picture, or tell me in words?");
  if (/heic|heif/.test(type)) {
    const convert = (await import("heic-convert")).default as (o: { buffer: Buffer; format: "JPEG"; quality: number }) => Promise<ArrayBuffer>;
    bytes = Buffer.from(await convert({ buffer: bytes, format: "JPEG", quality: 0.8 }));
    type = "image/jpeg";
  }
  if (bytes.length > 12_000_000) return sendPhoton("That photo is too large for me to open. Could you send a smaller one?");
  await handleUserMessage(caption, "photon", `data:${type};base64,${bytes.toString("base64")}`);
}

/** Start reading inbound texts. Safe to call on every request: one timer, which always runs the current code. */
export function ensurePhonePoller() {
  const g = globalThis as { __gcPhoneTimer?: ReturnType<typeof setInterval>; __gcPhonePoll?: () => Promise<void>; __gcPhoneBusy?: boolean; __gcPhonePoller?: ReturnType<typeof setInterval> };
  if (config.photon.mock || !config.photon.projectId) return;
  phoneStatus.enabled = true;
  // After a code reload this points the running timer at the new function.
  g.__gcPhonePoll = pollOnce;
  // A timer left over from an older version of this file runs stale code: replace it.
  if (g.__gcPhonePoller) { clearInterval(g.__gcPhonePoller); g.__gcPhonePoller = undefined; }
  if (g.__gcPhoneTimer) return;
  g.__gcPhoneTimer = setInterval(async () => {
    if (g.__gcPhoneBusy) return;
    g.__gcPhoneBusy = true;
    try {
      await g.__gcPhonePoll?.();
    } catch (e) {
      phoneStatus.lastError = e instanceof Error ? e.message : String(e);
    }
    g.__gcPhoneBusy = false;
  }, 2500);
}
