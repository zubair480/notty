// Photon + Primitive adapters against the documented payloads. No network: fetch is stubbed where a live path runs.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** `message.received` example from photon.codes/docs/beta/message-delivery/event-types (plus `receivedBy`, see send-messages). */
const photonEvent = (text = "Hello", over: Record<string, unknown> = {}) => ({
  id: "pho_evt_EXAMPLE",
  type: "message.received",
  apiVersion: "2026-07-01",
  source: "imessage.photon",
  timestamp: "2026-07-01T12:00:00.000Z",
  data: {
    projectId: "pho_prj_EXAMPLE",
    organizationId: "pho_org_EXAMPLE",
    object: {
      id: "pho_msg_EXAMPLE",
      projectId: "pho_prj_EXAMPLE",
      platform: "imessage",
      status: "received",
      content: { type: "text", format: "plain", text },
      metadata: {},
      sentBy: { id: "pho_usr_HUMAN", projectId: "pho_prj_EXAMPLE", platform: "imessage", kind: "human", handle: "+12025550101", details: {}, metadata: {} },
      receivedBy: { id: "pho_usr_AGENT", projectId: "pho_prj_EXAMPLE", platform: "imessage", kind: "agent", handle: "+12025550199", details: {}, metadata: {} },
      space: { id: "pho_spc_EXAMPLE", projectId: "pho_prj_EXAMPLE", platform: "imessage", kind: "direct", participantIds: [], details: {}, metadata: {} },
      timestamps: { receivedAt: "2026-07-01T12:00:00.000Z" },
      createdAt: "2026-07-01T12:00:00.000Z",
      updatedAt: "2026-07-01T12:00:00.000Z",
      ...over,
    },
  },
});

/** `email.received` example from docs.primitive.dev/docs/webhook-payload (trimmed to the documented fields we read). */
const primitiveEvent = (bodyText = "Hello", from = "Alice <alice@example.com>", authenticated = true) => ({
  id: "evt_0d4ce769a6f5822afa37417473d33ff8ae0254f280802d94f4eff284cde30567",
  event: "email.received",
  version: "2025-12-14",
  delivery: { endpoint_id: "ep_01HZYABCDEF1234567890", attempt: 1, attempted_at: "2026-01-01T00:00:05.000Z" },
  email: {
    id: "em_01HZYABCDEF1234567890",
    received_at: "2026-01-01T00:00:00.000Z",
    smtp: { helo: "mail.example.com", mail_from: "bounce@example.com", rcpt_to: ["support@your-org.primitive.email"] },
    headers: { message_id: "<message-id@example.com>", subject: "Need help", from, to: "Support <support@your-org.primitive.email>", date: "Thu, 01 Jan 2026 00:00:00 +0000" },
    parsed: { status: "complete", error: null, body_text: bodyText, body_html: "<p>Hello</p>" },
    analysis: { spamassassin: { score: 0.1 }, sender: { authenticated, basis: "dmarc_aligned", reasons: [] } },
    thread_id: "thr_01HZYABCDEF1234567890",
    automated: false,
  },
});

const ENV = ["PHOTON_MOCK", "PHOTON_API_KEY", "PHOTON_PROJECT_ID", "PHOTON_WEBHOOK_SECRET", "PHOTON_SPACE_ID", "PHOTON_SENDER_ID", "PRIMITIVE_MOCK", "PRIMITIVE_API_KEY", "PRIMITIVE_WEBHOOK_SECRET", "PRIMITIVE_FROM", "NOTIFY_EMAIL"];

beforeEach(() => {
  vi.resetModules();
  for (const k of ENV) delete process.env[k];
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "hb-"));
  process.env.PHOTON_MOCK = "1";
  process.env.PRIMITIVE_MOCK = "1";
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const okJson = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
type Call = { url: string; method: string; headers: Record<string, string>; body?: Record<string, unknown> };
/** Stub fetch; nothing leaves the machine. Returns the recorded calls. */
function stubFetch(reply: (call: Call) => Response): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit = {}) => {
    const call: Call = {
      url: String(url),
      method: init.method ?? "GET",
      headers: Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    return reply(call);
  });
  return calls;
}

describe("Photon inbound (message.received)", () => {
  it("reads text, space, sender and agent user from the documented payload", async () => {
    const { parsePhotonInbound } = await import("@/lib/adapters/photon");
    expect(parsePhotonInbound(photonEvent("pay the electric bill"))).toEqual({
      text: "pay the electric bill",
      messageId: "pho_msg_EXAMPLE",
      spaceId: "pho_spc_EXAMPLE",
      senderId: "pho_usr_AGENT",
      from: "pho_usr_HUMAN",
    });
  });

  it("remembers the space and the agent user to send as", async () => {
    const { recordPhotonInbound } = await import("@/lib/adapters/photon");
    const { read } = await import("@/lib/store");
    expect(recordPhotonInbound(photonEvent("status"))).toBe("status");
    expect(read().photonSpace).toEqual({ spaceId: "pho_spc_EXAMPLE", senderId: "pho_usr_AGENT" });
    expect(read().messages.at(-1)).toMatchObject({ channel: "photon", direction: "in", text: "status", from: "pho_usr_HUMAN" });
    // `receivedBy` is optional in the schema: a later event without it must not forget the agent user.
    recordPhotonInbound(photonEvent("again", { receivedBy: undefined }));
    expect(read().photonSpace).toEqual({ spaceId: "pho_spc_EXAMPLE", senderId: "pho_usr_AGENT" });
  });

  it("ignores other event types, non-text content and agent messages", async () => {
    const { parsePhotonInbound } = await import("@/lib/adapters/photon");
    expect(parsePhotonInbound({ ...photonEvent(), type: "message.delivered" })).toBeUndefined();
    expect(parsePhotonInbound(photonEvent("x", { content: { type: "attachment" } }))).toBeUndefined();
    expect(parsePhotonInbound(photonEvent("x", { sentBy: { id: "pho_usr_AGENT", kind: "agent" } }))).toBeUndefined();
    expect(parsePhotonInbound({ type: "call.started", data: { object: {} } })).toBeUndefined();
  });

  it('approves and denies with "yes <id>" / "no <id>" sent over Photon', async () => {
    const { recordPhotonInbound } = await import("@/lib/adapters/photon");
    const { handleInboundText } = await import("@/lib/inbound");
    const { read, update } = await import("@/lib/store");
    const pending = (id: string) => ({ id, runId: "r1", action: "bill payment", payee: "Pharmacy", amountUsd: 42.5, reason: "", status: "pending" as const, createdAt: new Date().toISOString() });
    update((db) => void db.approvals.push(pending("apr_0000003fa9c1"), pending("apr_000000beef02")));

    // Phones capitalise: "Yes 3FA9C1" must still match the lowercase id suffix.
    const yes = recordPhotonInbound(photonEvent("Yes 3FA9C1"))!;
    expect(await handleInboundText(yes, "photon")).toBe("Approved. Paying $42.50 to Pharmacy.");
    const no = recordPhotonInbound(photonEvent("no beef02"))!;
    expect(await handleInboundText(no, "photon")).toBe("Denied. I won't pay.");
    expect(read().approvals.map((a) => [a.id, a.status, a.decidedBy])).toEqual([
      ["apr_0000003fa9c1", "approved", "photon"],
      ["apr_000000beef02", "denied", "photon"],
    ]);
    expect(await handleInboundText("yes", "photon")).toBe("Nothing is waiting for approval.");
  });
});

describe("Photon send", () => {
  const live = () => {
    delete process.env.PHOTON_MOCK;
    process.env.PHOTON_API_KEY = "test-key";
    process.env.PHOTON_PROJECT_ID = "pho_prj_EXAMPLE";
  };

  it("stays mocked until someone has texted the line (no space yet)", async () => {
    live();
    const calls = stubFetch(() => okJson({}));
    const { sendPhoton } = await import("@/lib/adapters/photon");
    const { read } = await import("@/lib/store");
    await sendPhoton("hello");
    expect(calls).toHaveLength(0);
    expect(read().messages.at(-1)).toMatchObject({ direction: "out", mocked: true });
  });

  it("posts the documented request to the captured space as the agent user", async () => {
    live();
    const calls = stubFetch(() => okJson({ id: "pho_msg_OUT", status: "dispatched" }, 202));
    const { recordPhotonInbound, sendPhoton } = await import("@/lib/adapters/photon");
    recordPhotonInbound(photonEvent("status"));
    await sendPhoton("No runs yet.", { replyTo: "pho_msg_EXAMPLE" });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://api.photon.codes/v1/projects/pho_prj_EXAMPLE/messages");
    expect(calls[0].headers).toMatchObject({ authorization: "Bearer test-key", "photon-version": "2026-07-01", "content-type": "application/json", "idempotency-key": "reply-pho_msg_EXAMPLE" });
    expect(calls[0].body).toEqual({ spaceId: "pho_spc_EXAMPLE", senderId: "pho_usr_AGENT", content: { type: "text", format: "plain", text: "No runs yet." } });
  });

  it("looks up the agent user (read-only) when only PHOTON_SPACE_ID is set", async () => {
    live();
    process.env.PHOTON_SPACE_ID = "pho_spc_EXAMPLE";
    const calls = stubFetch((c) => {
      if (c.url.includes("/spaces")) return okJson({ items: [{ id: "pho_spc_EXAMPLE", kind: "direct", participantIds: ["pho_usr_HUMAN", "pho_usr_AGENT"] }] });
      if (c.url.includes("/users")) return okJson({ items: [{ id: "pho_usr_HUMAN", kind: "human" }, { id: "pho_usr_AGENT", kind: "agent" }] });
      return okJson({ status: "dispatched" }, 202);
    });
    const { sendPhoton } = await import("@/lib/adapters/photon");
    await sendPhoton("hi");
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(2);
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({ spaceId: "pho_spc_EXAMPLE", senderId: "pho_usr_AGENT" });
    expect(post.headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("Photon webhook route", () => {
  const key = crypto.randomBytes(24);
  const signed = (body: string, eventId = "pho_evt_EXAMPLE", secretKey = key) => {
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = crypto.createHmac("sha256", secretKey).update(`${eventId}.${ts}.${body}`).digest("base64");
    return new Request("https://example.test/api/photon/webhook", { method: "POST", body, headers: { "webhook-id": eventId, "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` } });
  };

  it("verifies, records, replies once, and acknowledges duplicates", async () => {
    delete process.env.PHOTON_MOCK;
    process.env.PHOTON_API_KEY = "test-key";
    process.env.PHOTON_PROJECT_ID = "pho_prj_EXAMPLE";
    process.env.PHOTON_WEBHOOK_SECRET = `whsec_${key.toString("base64")}`;
    const calls = stubFetch(() => okJson({ status: "dispatched" }, 202));
    const { POST } = await import("@/app/api/photon/webhook/route");
    const { read } = await import("@/lib/store");
    const body = JSON.stringify(photonEvent("status"));

    expect((await POST(signed(body, "pho_evt_A", crypto.randomBytes(24)))).status).toBe(400);
    expect(read().messages).toHaveLength(0);

    expect((await POST(signed(body, "pho_evt_A"))).status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toMatchObject({ spaceId: "pho_spc_EXAMPLE", senderId: "pho_usr_AGENT", content: { text: "No runs yet." } });

    expect(await (await POST(signed(body, "pho_evt_A"))).json()).toEqual({ ok: true, duplicate: true });
    expect(calls).toHaveLength(1);
    // Unknown event types are acknowledged and ignored.
    expect((await POST(signed(JSON.stringify({ id: "pho_evt_B", type: "call.started", data: { object: {} } }), "pho_evt_B"))).status).toBe(200);
    expect(calls).toHaveLength(1);
  });
});

describe("Primitive signature (worked example from the docs)", () => {
  it("matches the documented header for secret whsec_example", async () => {
    const { verifyPrimitiveSignature } = await import("@/lib/adapters/webhooks");
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1797588005 * 1000 + 10_000));
    const body = '{"id":"9f1c3a52-7d4e-4b8a-9c21-5e6f7a8b9c0d","event":"sent_email.completed"}';
    const header = "t=1797588005,v1=4f93d0ceb7f6fdd4a71f4d6beb08a5624a753a376841fd4aa93c62ecaa42c9b2";
    expect(verifyPrimitiveSignature("whsec_example", header, body)).toBe(true);
    expect(verifyPrimitiveSignature("example", header, body)).toBe(false);
    vi.setSystemTime(new Date(1797588005 * 1000 + 301_000));
    expect(verifyPrimitiveSignature("whsec_example", header, body)).toBe(false);
    expect(verifyPrimitiveSignature("whsec_example", "t=abc,v1=00", body)).toBe(false);
  });
});

describe("Primitive inbound (email.received)", () => {
  it("stores subject, body, sender and the email id from the documented payload", async () => {
    const { recordInboundEmail, latestInboundEmails, bareAddress } = await import("@/lib/adapters/primitive");
    expect(recordInboundEmail(primitiveEvent("Your code is 123456"))).toBe("Your code is 123456");
    expect(latestInboundEmails()).toEqual([
      { id: "em_01HZYABCDEF1234567890", channel: "email", direction: "in", text: "Need help\nYour code is 123456", from: "Alice <alice@example.com>", at: "2026-01-01T00:00:00.000Z" },
    ]);
    expect(bareAddress("Alice <alice@example.com>")).toBe("alice@example.com");
    expect(bareAddress("ALICE@example.com")).toBe("alice@example.com");
    expect(recordInboundEmail({ ...primitiveEvent(), event: "email.bounced" })).toBeUndefined();
    expect(recordInboundEmail({ event: "sent_email.completed" })).toBeUndefined();
  });

  it("only lets the owner's authenticated address approve by email", async () => {
    delete process.env.PRIMITIVE_MOCK;
    process.env.PRIMITIVE_API_KEY = "prim_test";
    process.env.PRIMITIVE_WEBHOOK_SECRET = "whsec_test";
    process.env.NOTIFY_EMAIL = "owner@example.com";
    const { POST } = await import("@/app/api/primitive/webhook/route");
    const { read, update } = await import("@/lib/store");
    update((db) => void db.approvals.push({ id: "apr_0000003fa9c1", runId: "r1", action: "bill payment", payee: "Pharmacy", amountUsd: 10, reason: "", status: "pending", createdAt: new Date().toISOString() }));
    const post = (evt: Record<string, unknown>, secret = "whsec_test") => {
      const body = JSON.stringify(evt);
      const t = String(Math.floor(Date.now() / 1000));
      const v1 = crypto.createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
      return POST(new Request("https://example.test/api/primitive/webhook", { method: "POST", body, headers: { "primitive-signature": `t=${t},v1=${v1}` } }));
    };
    const status = () => read().approvals[0].status;

    expect((await post(primitiveEvent("yes 3fa9c1", "Owner <owner@example.com>"), "wrong")).status).toBe(401);
    await post({ ...primitiveEvent("yes 3fa9c1", "Mallory <mallory@example.com>"), id: "evt_1" });
    expect(status()).toBe("pending");
    await post({ ...primitiveEvent("yes 3fa9c1", "Owner <owner@example.com>", false), id: "evt_2" });
    expect(status()).toBe("pending");
    expect((await post({ ...primitiveEvent("Yes 3FA9C1\n\nOn Thu, the agent wrote:\n> Approve?", "Owner <Owner@Example.com>"), id: "evt_3" })).status).toBe(200);
    expect(status()).toBe("approved");
    expect(read().approvals[0].decidedBy).toBe("email");
  });
});

describe("Primitive inbox search and reply", () => {
  it("finds pharmacy/billing mail in the mock inbox, plus mail the webhook stored", async () => {
    const { findPharmacyEmails, recordInboundEmail } = await import("@/lib/adapters/primitive");
    const found = await findPharmacyEmails("pharmacy billing");
    expect(found.map((e) => e.id)).toEqual(["em_mock_pharmacy_statement", "em_mock_pharmacy_refill"]);
    expect(Object.keys(found[0]).sort()).toEqual(["from", "id", "receivedAt", "snippet", "subject"]);
    expect((await findPharmacyEmails()).map((e) => e.id)).toEqual(["em_mock_pharmacy_statement", "em_mock_pharmacy_refill"]);
    expect(await findPharmacyEmails("zebra")).toEqual([]);

    recordInboundEmail({ ...primitiveEvent("Your invoice from the pharmacy is attached."), email: { ...primitiveEvent("Your invoice from the pharmacy is attached.").email, received_at: "2026-02-01T00:00:00.000Z" } });
    expect((await findPharmacyEmails("pharmacy"))[0]).toEqual({ id: "em_01HZYABCDEF1234567890", from: "Alice <alice@example.com>", subject: "Need help", receivedAt: "2026-02-01T00:00:00.000Z", snippet: "Your invoice from the pharmacy is attached." });
  });

  const live = () => {
    delete process.env.PRIMITIVE_MOCK;
    process.env.PRIMITIVE_API_KEY = "prim_test";
    process.env.PRIMITIVE_FROM = "agent@brave-otter.primitive.email";
  };
  /** Rows shaped like `EmailSummary` in the OpenAPI spec. */
  const rows = [
    { id: "11111111-1111-4111-8111-111111111111", message_id: "<a@pharmacy.example>", status: "completed", sender: "bounce@pharmacy.example", recipient: "agent@brave-otter.primitive.email", subject: "Billing statement", from_email: "billing@pharmacy.example", received_at: "2026-03-02T00:00:00.000Z", created_at: "2026-03-02T00:00:01.000Z", snippet: "Balance due" },
    { id: "22222222-2222-4222-8222-222222222222", message_id: "<b@example.com>", status: "completed", sender: "owner@example.com", recipient: "agent@brave-otter.primitive.email", subject: "hi", from_email: "owner@example.com", received_at: "2026-03-01T00:00:00.000Z", created_at: "2026-03-01T00:00:01.000Z", snippet: "testing" },
  ];

  it("lists GET /emails and maps EmailSummary rows, without putting the query in the URL", async () => {
    live();
    const calls = stubFetch(() => okJson({ success: true, data: rows, meta: {} }));
    const { findPharmacyEmails } = await import("@/lib/adapters/primitive");
    expect(await findPharmacyEmails("pharmacy bill")).toEqual([{ id: rows[0].id, from: "billing@pharmacy.example", subject: "Billing statement", receivedAt: "2026-03-02T00:00:00.000Z", snippet: "Balance due" }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "GET", url: "https://api.primitive.dev/v1/emails?limit=100" });
    expect(calls[0].headers.authorization).toBe("Bearer prim_test");
  });

  it("replies with POST /emails/{id}/reply and only body_text", async () => {
    live();
    const calls = stubFetch(() => okJson({ success: true, data: { id: "sent_1", status: "submitted_to_agent" } }));
    const { replyToEmail } = await import("@/lib/adapters/primitive");
    expect(await replyToEmail(rows[0].id, "I dispute this charge.")).toEqual({ ok: true, mocked: false, status: 200, sentEmailId: "sent_1" });
    expect(calls[0]).toMatchObject({ method: "POST", url: `https://api.primitive.dev/v1/emails/${rows[0].id}/reply`, body: { body_text: "I dispute this charge." } });
    expect(Object.keys(calls[0].body!)).toEqual(["body_text"]);
    expect(calls[0].headers["idempotency-key"]).toBeTruthy();
  });

  it("reports a refused reply instead of throwing, and mocks without a key", async () => {
    live();
    stubFetch(() => okJson({ success: false, error: { code: "recipient_not_allowed", message: "nope" } }, 403));
    const live1 = await import("@/lib/adapters/primitive");
    expect(await live1.replyToEmail("x", "hi")).toMatchObject({ ok: false, mocked: false, status: 403, error: expect.stringContaining("recipient_not_allowed") });

    vi.resetModules();
    process.env.PRIMITIVE_MOCK = "1";
    const calls = stubFetch(() => okJson({}));
    const mock = await import("@/lib/adapters/primitive");
    expect(await mock.replyToEmail("em_mock_pharmacy_statement", "hi")).toEqual({ ok: true, mocked: true });
    expect(calls).toHaveLength(0);
  });

  it("threads notifications onto the owner's last email (new accounts may only reply)", async () => {
    live();
    process.env.NOTIFY_EMAIL = "owner@example.com";
    const calls = stubFetch((c) => (c.method === "GET" ? okJson({ success: true, data: rows, meta: {} }) : okJson({ success: true, data: { id: "sent_2" } })));
    const { sendEmail } = await import("@/lib/adapters/primitive");
    await sendEmail("Approval needed", "Reply yes 3fa9c1");
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toBe("https://api.primitive.dev/v1/send-mail");
    expect(post.body).toEqual({ from: "agent@brave-otter.primitive.email", to: "owner@example.com", subject: "Approval needed", body_text: "Reply yes 3fa9c1", in_reply_to: "<b@example.com>" });
  });
});
