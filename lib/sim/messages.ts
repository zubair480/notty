// Messages sent to the care team through the simulated patient portal.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "../config";

export type PortalMessage = { id: string; recipient: string; subject: string; body: string; sentAt: string };
const file = () => path.resolve(config.dataDir, "sim-messages.json");
export function listMessages(): PortalMessage[] {
  try {
    return JSON.parse(fs.readFileSync(file(), "utf8"));
  } catch {
    return [];
  }
}
export const getMessage = (id: string) => listMessages().find((m) => m.id === id);
export function sendMessage(recipient: string, subject: string, body: string): PortalMessage {
  const all = listMessages();
  const m = { id: `MSG-${crypto.randomInt(100000, 999999)}`, recipient, subject, body, sentAt: new Date().toISOString() };
  all.push(m);
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(all, null, 2));
  return m;
}
export const CARE_TEAM = ["Dr. A. Lindqvist · Cardiology", "Harborview Pharmacy team", "Primary care office"];
