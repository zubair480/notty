// sendPhotonImage: upload (multipart/related) then send an attachment message. No network: fetch is stubbed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ENV = ["PHOTON_API_KEY", "PHOTON_PROJECT_ID", "PHOTON_SPACE_ID", "PHOTON_SENDER_ID", "PHOTON_MOCK"];
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function stubFetch(respond: (call: Call) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", headers: (init.headers ?? {}) as Record<string, string>, body: init.body };
    calls.push(call);
    return respond(call);
  });
  return calls;
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  vi.resetModules();
  for (const k of ENV) delete process.env[k];
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "hb-img-"));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function live() {
  process.env.PHOTON_API_KEY = "test-key";
  process.env.PHOTON_PROJECT_ID = "pho_prj_EXAMPLE";
  process.env.PHOTON_SPACE_ID = "pho_spc_EXAMPLE";
  process.env.PHOTON_SENDER_ID = "pho_usr_AGENT";
}

describe("sendPhotonImage", () => {
  it("uploads the PNG, sends it as an attachment, then the caption, and records one message", async () => {
    live();
    const calls = stubFetch((c) => {
      if (c.url.endsWith("/attachments")) return json(201, { id: "pho_att_EXAMPLE", contentType: "image/png", sizeBytes: PNG.length });
      return json(202, { id: "pho_msg_OUT", status: "queued" });
    });
    const { sendPhotonImage } = await import("@/lib/adapters/photon");
    const { read } = await import("@/lib/store");
    const res = await sendPhotonImage(PNG, { filename: "card.png", caption: "Your result", cardId: "summary" });

    expect(res).toEqual({ ok: true, mocked: false, attachmentId: "pho_att_EXAMPLE", messageId: "pho_msg_OUT", status: 202 });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST https://api.photon.codes/v1/projects/pho_prj_EXAMPLE/attachments",
      "POST https://api.photon.codes/v1/projects/pho_prj_EXAMPLE/messages",
      "POST https://api.photon.codes/v1/projects/pho_prj_EXAMPLE/messages",
    ]);

    const up = calls[0];
    expect(up.headers.Authorization).toBe("Bearer test-key");
    expect(up.headers["Photon-Version"]).toBe("2026-07-01");
    const boundary = /^multipart\/related; boundary=(\S+)$/.exec(up.headers["Content-Type"])?.[1];
    expect(boundary).toBeTruthy();
    const body = Buffer.from(up.body as Uint8Array);
    expect(up.headers["Content-Length"]).toBe(String(body.length));
    const parts = body.toString("latin1").split(`--${boundary}`);
    expect(parts).toHaveLength(4); // preamble, json, file, closing "--"
    expect(parts[1]).toContain("Content-Type: application/json");
    expect(JSON.parse(parts[1].split("\r\n\r\n")[1])).toEqual({ contentType: "image/png", sizeBytes: PNG.length, filename: "card.png" });
    expect(parts[2]).toContain("Content-Type: image/png");
    expect(body.includes(PNG)).toBe(true);
    expect(parts[3].trim()).toBe("--");

    expect(JSON.parse(calls[1].body as string)).toEqual({
      spaceId: "pho_spc_EXAMPLE",
      senderId: "pho_usr_AGENT",
      content: { type: "attachment", attachmentId: "pho_att_EXAMPLE" },
    });
    expect(calls[1].headers["Idempotency-Key"]).toBeTruthy();
    expect(JSON.parse(calls[2].body as string).content).toEqual({ type: "text", format: "plain", text: "Your result" });

    const out = read().messages.filter((m) => m.direction === "out");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ channel: "photon", text: "[Card:summary] Your result", mocked: false });
  });

  it("sends no caption message when there is no caption", async () => {
    live();
    const calls = stubFetch((c) => (c.url.endsWith("/attachments") ? json(201, { id: "pho_att_EXAMPLE" }) : json(202, { id: "pho_msg_OUT", status: "queued" })));
    const { sendPhotonImage } = await import("@/lib/adapters/photon");
    const { read } = await import("@/lib/store");
    expect((await sendPhotonImage(PNG, { filename: "card.png" })).ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(read().messages[0].text).toBe("[Card:card.png]");
  });

  it("in mock mode sends nothing and records a mocked message", async () => {
    process.env.PHOTON_MOCK = "1";
    const calls = stubFetch(() => json(500, {}));
    const { sendPhotonImage } = await import("@/lib/adapters/photon");
    const { read } = await import("@/lib/store");
    expect(await sendPhotonImage(PNG, { filename: "card.png", caption: "hi" })).toEqual({ ok: true, mocked: true });
    expect(calls).toHaveLength(0);
    expect(read().messages).toHaveLength(1);
    expect(read().messages[0]).toMatchObject({ channel: "photon", direction: "out", text: "[Card:card.png] hi", mocked: true });
  });

  it("is mocked when there is a key but no linked space", async () => {
    process.env.PHOTON_API_KEY = "test-key";
    process.env.PHOTON_PROJECT_ID = "pho_prj_EXAMPLE";
    const calls = stubFetch(() => json(500, {}));
    const { sendPhotonImage } = await import("@/lib/adapters/photon");
    expect(await sendPhotonImage(PNG, { filename: "card.png" })).toEqual({ ok: true, mocked: true });
    expect(calls).toHaveLength(0);
  });

  it("returns the status and a short body when the upload fails, and sends no message", async () => {
    live();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const calls = stubFetch(() => json(413, { code: "PAYLOAD_TOO_LARGE", title: "Payload Too Large" }));
    const { sendPhotonImage } = await import("@/lib/adapters/photon");
    const res = await sendPhotonImage(PNG, { filename: "card.png", caption: "hi" });
    expect(res.ok).toBe(false);
    expect(res.mocked).toBe(false);
    expect(res.status).toBe(413);
    expect(res.error).toContain("upload failed: HTTP 413");
    expect(res.error).toContain("PAYLOAD_TOO_LARGE");
    expect(calls).toHaveLength(1);
  });

  it("reports a rejected send with the attachment id, and does not throw on a network error", async () => {
    live();
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubFetch((c) => (c.url.endsWith("/attachments") ? json(201, { id: "pho_att_EXAMPLE" }) : json(422, { code: "INVALID_CONTENT" })));
    const { sendPhotonImage } = await import("@/lib/adapters/photon");
    const res = await sendPhotonImage(PNG, { filename: "card.png" });
    expect(res).toMatchObject({ ok: false, mocked: false, attachmentId: "pho_att_EXAMPLE", status: 422 });
    expect(res.error).toContain("INVALID_CONTENT");

    vi.stubGlobal("fetch", async () => {
      throw new Error("socket hang up");
    });
    const res2 = await sendPhotonImage(PNG, { filename: "card.png" });
    expect(res2).toMatchObject({ ok: false, mocked: false });
    expect(res2.error).toContain("socket hang up");
  });
});
