// Tiny JSON-file store. Good enough for a hackathon; swap for Postgres/SQLite when you need to.
// The web app and the CLI share it, so approvals clicked in the browser unblock a CLI run.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config";

export type User = { id: string; name: string; profileId?: string };
export type Site = { id: string; userId: string; name: string; loginUrl: string; connectedAt?: string };
export type Step = { at: string; tool: string; input: unknown; output: unknown; blocked?: boolean };
export type Run = {
  id: string;
  userId: string;
  choreId: string;
  status: "running" | "waiting_approval" | "succeeded" | "failed";
  sessionId?: string;
  viewerUrl?: string;
  traceId?: string;
  steps: Step[];
  summary?: string;
  error?: string;
  /** Structured outcome for workflows that have one (e.g. the GenomeCare dispute). */
  result?: Record<string, unknown>;
  startedAt: string;
  endedAt?: string;
};
export type Approval = {
  id: string;
  runId: string;
  action: string;
  payee: string;
  amountUsd: number;
  reason: string;
  status: "pending" | "approved" | "denied" | "expired";
  decidedBy?: string;
  createdAt: string;
  decidedAt?: string;
  used?: boolean;
  /** false for actions that move no money (a dispute, a message): they do not count against spend limits. */
  spend?: boolean;
};
export type Lesson = { choreId: string; text: string; fromRunId: string; at: string };
/** Every message in or out of Photon / Primitive (or their mocks), so the UI can show the conversation. */
export type Message = { id: string; channel: "photon" | "email" | "console"; direction: "in" | "out"; text: string; from?: string; at: string; mocked?: boolean };
type DB = {
  users: User[];
  sites: Site[];
  runs: Run[];
  approvals: Approval[];
  lessons: Lesson[];
  messages: Message[];
  /** Where to send Photon updates. Captured from the first inbound message. */
  photonSpace?: { spaceId: string; senderId?: string };
};

const empty = (): DB => ({ users: [], sites: [], runs: [], approvals: [], lessons: [], messages: [] });
const file = () => path.resolve(config.dataDir, "db.json");

export function read(): DB {
  // On a shared mount (smol VM <-> host) a read can land mid-rename and see a missing or partial file.
  // Retry briefly before treating the db as empty, or a running chore would lose its own run record.
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      return { ...empty(), ...JSON.parse(fs.readFileSync(file(), "utf8")) };
    } catch (err) {
      const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
      if (missing && attempt >= 2) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
    }
  }
  return empty();
}

/** Read-modify-write. Atomic rename so a crash never leaves half a file. */
export function update<T>(fn: (db: DB) => T): T {
  const db = read();
  const out = fn(db);
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = `${file()}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, file());
  return out;
}

export const id = (prefix: string) => `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
export const now = () => new Date().toISOString();

export function getOrCreateUser(userId = "me"): User {
  return update((db) => {
    let u = db.users.find((x) => x.id === userId);
    if (!u) db.users.push((u = { id: userId, name: userId }));
    return u;
  });
}
