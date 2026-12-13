// Inbound iMessages. Photon can push them to a webhook, but a webhook needs a stable public URL and ours is
// a temporary tunnel, so the app also reads new messages straight from Photon's API every few seconds.
import fs from "node:fs";
import path from "node:path";
import { config } from "../config";
import { recordPhotonInbound, parsePhotonInbound, type PhotonEvent } from "../adapters/photon";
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
 * A photo from the phone. Photon's attachment format has not been seen live yet, so this looks for an image
 * link anywhere in the message content, fetches it, and hands it to the buddy. The shape is logged (keys only)
 * so the first real photo shows what needs adjusting.
 */
async function handlePhoto(content: Record<string, unknown>) {
  const shape = (o: unknown, d = 0): unknown => (o && typeof o === "object" && d < 4 ? (Array.isArray(o) ? [shape(o[0], d + 1)] : Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "object" && v ? shape(v, d + 1) : typeof v]))) : typeof o);
  console.log("[phone] non-text message shape:", JSON.stringify(shape(content)));
  const strings: string[] = [];
  const walk = (o: unknown) => { if (typeof o === "string") strings.push(o); else if (o && typeof o === "object") Object.values(o).forEach(walk); };
  walk(content);
  const caption = typeof content.text === "string" ? content.text : typeof content.caption === "string" ? content.caption : "";
  const link = strings.find((x) => /^data:image\//.test(x)) ?? strings.find((x) => /^https:\/\//.test(x));
  update((db) => void db.messages.push({ id: id("msg"), channel: "photon", direction: "in", text: `[Photo] ${caption}`.trim(), at: now() }));
  if (!link) return handleUserMessage(caption || "I sent a photo", "photon");
  let image = link;
  if (link.startsWith("https://")) {
    const host = new URL(link).hostname;
    // Only send the Photon key to Photon's own hosts.
    const res = await fetch(link, /(^|\.)photon\.codes$/.test(host) ? { headers: { Authorization: `Bearer ${config.photon.apiKey}`, "Photon-Version": "2026-07-01" } } : {});
    if (!res.ok) throw new Error(`could not fetch the photo: HTTP ${res.status}`);
    const type = res.headers.get("content-type") ?? "image/jpeg";
    if (!type.startsWith("image/")) throw new Error(`attachment is ${type}, not an image`);
    image = `data:${type.split(";")[0]};base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
  }
  await handleUserMessage(caption, "photon", image);
}

/** Start reading inbound texts. Safe to call on every request: it only ever starts one poller. */
export function ensurePhonePoller() {
  const g = globalThis as { __gcPhonePoller?: ReturnType<typeof setInterval> };
  if (config.photon.mock || !config.photon.projectId) return;
  phoneStatus.enabled = true;
  if (g.__gcPhonePoller) return;
  let busy = false;
  g.__gcPhonePoller = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await pollOnce();
    } catch (e) {
      phoneStatus.lastError = e instanceof Error ? e.message : String(e);
    }
    busy = false;
  }, 2500);
}
