// Inbound iMessages. Photon can push them to a webhook, but a webhook needs a stable public URL and ours is
// a temporary tunnel, so the app also reads new messages straight from Photon's API every few seconds.
import fs from "node:fs";
import path from "node:path";
import { config } from "../config";
import { recordPhotonInbound, parsePhotonInbound, type PhotonEvent } from "../adapters/photon";
import { handleUserMessage } from "./assistant";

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
    if (!parsePhotonInbound(evt)) continue;
    const text = recordPhotonInbound(evt);
    if (text) await handleUserMessage(text, "photon").catch((e) => console.error("[phone]", e instanceof Error ? e.message : e));
  }
  phoneStatus.lastError = "";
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
