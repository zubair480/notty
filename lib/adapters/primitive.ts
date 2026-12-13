// Primitive: the agent's own email inbox (receipts, confirmation codes, approvals by email, pharmacy/billing mail).
// THIN ADAPTER for https://api.primitive.dev/v1, checked against docs.primitive.dev (receiving, sending,
// webhook-payload) and https://www.primitive.dev/openapi.json. Not run against a live key yet.
// Without PRIMITIVE_API_KEY (or with PRIMITIVE_MOCK=1) mail is only logged and stored.
//
// Sending rules for a new ("General") organization: one-to-one replies only. POST /emails/{id}/reply always
// qualifies; POST /send-mail only when `in_reply_to` is the Message-ID of an email that recipient sent us.
// Anything else is refused with 403 recipient_not_allowed. So the person must email the inbox first.
import crypto from "node:crypto";
import { config } from "../config";
import { read, update, id, now } from "../store";

const API = "https://api.primitive.dev/v1";

const headers = (extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${config.primitive.apiKey}`, ...extra });

/** Error envelope is `{ success: false, error: { code, message, ... } }`. Log the code, not the whole body. */
async function describeError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => undefined)) as { error?: { code?: string; message?: string } } | undefined;
  return `HTTP ${res.status} ${body?.error?.code ?? ""} ${(body?.error?.message ?? "").slice(0, 200)}`.trim();
}

/** Row of GET /emails (`EmailSummary`), only the fields we read. */
type EmailSummary = {
  id: string;
  message_id?: string | null;
  subject?: string | null;
  sender?: string;
  from_email?: string;
  from_header_email?: string | null;
  received_at?: string;
  created_at?: string;
  snippet?: string | null;
};

export type InboxEmail = { id: string; from: string; subject: string; receivedAt: string; snippet: string };

const toInboxEmail = (e: EmailSummary): InboxEmail => ({
  id: e.id,
  from: e.from_email ?? e.from_header_email ?? e.sender ?? "",
  subject: e.subject ?? "",
  receivedAt: e.received_at ?? e.created_at ?? "",
  snippet: (e.snippet ?? "").slice(0, 280),
});

/** GET /emails: newest inbound mail. Response is `{ success, data: EmailSummary[], meta }`. */
async function listInbound(limit = 50): Promise<EmailSummary[]> {
  const res = await fetch(`${API}/emails?limit=${Math.min(Math.max(limit, 1), 100)}`, { headers: headers() });
  if (!res.ok) throw new Error(`GET /emails -> ${await describeError(res)}`);
  return ((await res.json()) as { data?: EmailSummary[] }).data ?? [];
}

// --- sending -----------------------------------------------------------------------------------------------------

export async function sendEmail(subject: string, text: string, to = config.primitive.notifyTo): Promise<void> {
  const mocked = config.primitive.mock || !to || !config.primitive.from;
  update((db) => void db.messages.push({ id: id("msg"), channel: "email", direction: "out", text: `${subject}\n${text}`, at: now(), mocked }));
  if (mocked) {
    console.log(`[primitive:mock] to=${to ? "(set)" : "(NOTIFY_EMAIL unset)"} ${subject}`);
    return;
  }
  try {
    // A General organization may only answer mail it received: thread onto the latest email from this address.
    const wanted = to.trim().toLowerCase();
    const parent = (await listInbound(100).catch(() => [])).find((e) => (e.from_email ?? "").toLowerCase() === wanted && e.message_id);
    const res = await fetch(`${API}/send-mail`, {
      method: "POST",
      headers: headers({ "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }),
      body: JSON.stringify({
        from: config.primitive.from,
        to,
        subject,
        body_text: text,
        ...(parent?.message_id ? { in_reply_to: parent.message_id } : {}),
      }),
    });
    if (!res.ok) {
      const why = await describeError(res);
      const hint = res.status === 403 && !parent ? " (new accounts can only reply: send one email from NOTIFY_EMAIL to the Primitive inbox first)" : "";
      console.error(`[primitive] send failed: ${why}${hint}`);
    }
  } catch (err) {
    console.error(`[primitive] send failed: ${(err as Error).message}`);
  }
}

export type ReplyResult = { ok: boolean; mocked: boolean; status?: number; sentEmailId?: string; error?: string };

/**
 * Reply to an inbound email: POST /emails/{id}/reply with `{ body_text }`. Recipient (Reply-To, else From),
 * `Re:` subject and threading headers are derived by Primitive from the stored email; the schema rejects overrides.
 */
export async function replyToEmail(emailId: string, bodyText: string): Promise<ReplyResult> {
  const mocked = config.primitive.mock;
  update((db) => void db.messages.push({ id: id("msg"), channel: "email", direction: "out", text: `Re: ${emailId}\n${bodyText}`, at: now(), mocked }));
  if (mocked) {
    console.log(`[primitive:mock] reply to ${emailId}: ${bodyText.slice(0, 80)}`);
    return { ok: true, mocked: true };
  }
  try {
    const res = await fetch(`${API}/emails/${encodeURIComponent(emailId)}/reply`, {
      method: "POST",
      headers: headers({ "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }),
      body: JSON.stringify({ body_text: bodyText }),
    });
    if (!res.ok) {
      const error = await describeError(res);
      console.error(`[primitive] reply failed: ${error}`);
      return { ok: false, mocked: false, status: res.status, error };
    }
    const sent = ((await res.json().catch(() => ({}))) as { data?: { id?: string } }).data;
    return { ok: true, mocked: false, status: res.status, sentEmailId: sent?.id };
  } catch (err) {
    return { ok: false, mocked: false, error: (err as Error).message };
  }
}

// --- reading -----------------------------------------------------------------------------------------------------

const PHARMACY_WORDS = ["pharmacy", "pharmacies", "prescription", "rx", "refill", "copay", "billing", "bill", "invoice", "statement", "claim", "balance", "payment", "charge"];

/** Demo inbox used by the mock switch so the GenomeCare flow works without keys. */
const MOCK_INBOX: InboxEmail[] = [
  { id: "em_mock_pharmacy_statement", from: "billing@genomecare-pharmacy.example", subject: "Your pharmacy statement is ready", receivedAt: "2026-01-05T15:04:00.000Z", snippet: "Statement for your recent prescription order. A balance is due on your account." },
  { id: "em_mock_pharmacy_refill", from: "no-reply@genomecare-pharmacy.example", subject: "Prescription refill shipped", receivedAt: "2026-01-03T10:30:00.000Z", snippet: "Your refill has shipped. A copay was charged to the card on file." },
  { id: "em_mock_newsletter", from: "news@example.org", subject: "Weekly digest", receivedAt: "2026-01-02T08:00:00.000Z", snippet: "This week's top stories." },
];

/** Inbound mail the webhook stored locally, in the same shape (subject is the first line of the stored text). */
function storedInbound(): InboxEmail[] {
  return read()
    .messages.filter((m) => m.channel === "email" && m.direction === "in")
    .map((m) => {
      const [subject, ...body] = m.text.split("\n");
      return { id: m.id, from: m.from ?? "", subject, receivedAt: m.at, snippet: body.join(" ").trim().slice(0, 280) };
    });
}

/** Words of the query, or the pharmacy/billing vocabulary when the query is empty. Matches whole-word prefixes. */
export function matchesEmailQuery(email: Pick<InboxEmail, "from" | "subject" | "snippet">, query = ""): boolean {
  const words = query.toLowerCase().match(/[a-z0-9@.-]{2,}/g) ?? [];
  const terms = words.length ? words : PHARMACY_WORDS;
  const hay = `${email.from} ${email.subject} ${email.snippet}`.toLowerCase();
  return terms.some((t) => new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(hay));
}

/**
 * Inbound emails matching a pharmacy/billing query, newest first. `query` is free text ("pharmacy bill",
 * a sender domain, ...); any word may match the sender, subject or snippet. Empty query = pharmacy/billing words.
 * Live: one GET /emails page filtered here (the address/query is never put in a URL). Mock: demo inbox + stored mail.
 */
export async function findPharmacyEmails(query = "", limit = 10): Promise<InboxEmail[]> {
  const inbox = config.primitive.mock ? [...storedInbound(), ...MOCK_INBOX] : (await listInbound(100)).map(toInboxEmail);
  return inbox
    .filter((e) => matchesEmailQuery(e, query))
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
    .slice(0, limit);
}

// --- webhook -----------------------------------------------------------------------------------------------------

/**
 * The inbound `email.*` webhook payload (only the fields we read). `email.id` is the stored email id used with
 * /emails/{id} and /emails/{id}/reply. `headers.from` is the raw From header ("Alice <alice@example.com>").
 */
export type PrimitiveEvent = {
  id?: string;
  event: string;
  email?: {
    id?: string;
    received_at?: string;
    headers?: { message_id?: string | null; from?: string | null; to?: string | null; subject?: string | null };
    parsed?: { status?: string; body_text?: string | null; body_html?: string | null };
    analysis?: { sender?: { authenticated?: boolean } };
    automated?: boolean;
  };
};

/** "Alice <alice@example.com>" → "alice@example.com". */
export function bareAddress(from: string | null | undefined): string {
  const s = (from ?? "").trim();
  return (s.match(/<([^<>]+)>\s*$/)?.[1] ?? s).trim().toLowerCase();
}

export function recordInboundEmail(evt: PrimitiveEvent): string | undefined {
  if (evt?.event !== "email.received" || !evt.email) return undefined;
  const subject = evt.email.headers?.subject ?? "";
  const body = evt.email.parsed?.body_text ?? "";
  update((db) => void db.messages.push({ id: evt.email?.id ?? id("msg"), channel: "email", direction: "in", text: `${subject}\n${body}`, from: evt.email?.headers?.from ?? undefined, at: evt.email?.received_at ?? now() }));
  return body;
}

/** Approvals by email count only from the owner's address (NOTIFY_EMAIL), and only when Primitive authenticated the sender. */
export function isOwnerEmail(evt: PrimitiveEvent): boolean {
  const owner = config.primitive.notifyTo.trim().toLowerCase();
  if (!owner) return config.primitive.mock;
  if (bareAddress(evt.email?.headers?.from) !== owner) return false;
  return config.primitive.mock || evt.email?.analysis?.sender?.authenticated === true;
}

/** Agent tool helper: latest inbound emails (e.g. a one-time code a site just sent). */
export function latestInboundEmails(n = 3) {
  return read().messages.filter((m) => m.channel === "email" && m.direction === "in").slice(-n);
}
