import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TelnyxSendError, TelnyxSmsProvider } from "../../../src/integrations/sms/telnyx/client.js";
import { parseTelnyxEvent, verifyTelnyxSignature } from "../../../src/integrations/sms/telnyx/webhook.js";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicKeyBase64 = publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64");
const now = new Date("2026-12-01T20:00:00Z");
const ts = String(Math.floor(now.getTime() / 1000));
const signed = (body: string, t = ts) => sign(null, Buffer.from(`${t}|${body}`), privateKey).toString("base64");

const inbound = JSON.stringify({
  data: {
    event_type: "message.received",
    occurred_at: "2026-12-01T20:00:00Z",
    payload: {
      id: "msg-1",
      direction: "inbound",
      from: { phone_number: "+13105550123" },
      to: [{ phone_number: "+13105550199" }],
      text: "Sink is leaking, card 4242 4242 4242 4242",
      media: [{ url: "https://media.example/1.jpg", content_type: "image/jpeg" }],
    },
  },
});

describe("verifyTelnyxSignature", () => {
  it("accepts a valid signature", () => {
    expect(verifyTelnyxSignature({ rawBody: inbound, signature: signed(inbound), timestamp: ts, publicKeyBase64, now })).toEqual({ ok: true });
  });
  it("rejects a tampered body, missing headers and stale timestamps", () => {
    const sig = signed(inbound);
    expect(verifyTelnyxSignature({ rawBody: inbound + " ", signature: sig, timestamp: ts, publicKeyBase64, now }).ok).toBe(false);
    expect(verifyTelnyxSignature({ rawBody: inbound, signature: undefined, timestamp: ts, publicKeyBase64, now }).ok).toBe(false);
    const old = String(Number(ts) - 600);
    expect(verifyTelnyxSignature({ rawBody: inbound, signature: signed(inbound, old), timestamp: old, publicKeyBase64, now })).toEqual({ ok: false, reason: "stale timestamp" });
  });
});

describe("parseTelnyxEvent", () => {
  it("normalizes an inbound message and redacts it", () => {
    const e = parseTelnyxEvent(inbound);
    expect(e.type).toBe("inbound");
    if (e.type !== "inbound") return;
    expect(e.message).toMatchObject({
      channel: "sms",
      providerMessageId: "msg-1",
      from: "+13105550123",
      to: "+13105550199",
      body: "Sink is leaking, card [card number removed]",
      redacted: ["card_number"],
      media: [{ url: "https://media.example/1.jpg", contentType: "image/jpeg" }],
    });
    // The stored raw envelope keeps the redacted text, never the card number.
    expect(JSON.stringify(e.raw)).not.toContain("4242 4242");
    expect(JSON.stringify(e.raw)).toContain("[card number removed]");
  });
  it("maps delivery statuses", () => {
    const body = (status: string) =>
      JSON.stringify({ data: { event_type: "message.finalized", occurred_at: "2026-12-01T20:00:00Z", payload: { id: "out-1", from: { phone_number: "+1" }, to: [{ phone_number: "+2", status }], errors: status === "delivery_failed" ? [{ code: "40002" }] : [] } } });
    const ok = parseTelnyxEvent(body("delivered"));
    expect(ok.type === "status" && ok.update.status).toBe("delivered");
    const bad = parseTelnyxEvent(body("delivery_failed"));
    expect(bad.type === "status" && bad.update).toMatchObject({ status: "failed", errorCode: "40002" });
  });
  it("ignores other events", () => {
    expect(parseTelnyxEvent(JSON.stringify({ data: { event_type: "call.initiated", payload: { id: "x", from: { phone_number: "" }, to: [] } } })).type).toBe("ignored");
  });
});

describe("TelnyxSmsProvider", () => {
  it("posts to the messages API and returns the id", async () => {
    let captured: { url: string; init: RequestInit } | undefined;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      captured = { url, init };
      return new Response(JSON.stringify({ data: { id: "tx-1", parts: 1 } }), { status: 200 });
    }) as unknown as typeof fetch;
    const p = new TelnyxSmsProvider({ apiKey: "KEY", messagingProfileId: "prof", fetchImpl });
    expect(await p.send({ from: "+1", to: "+2", text: "hi", idempotencyKey: "k" })).toEqual({ providerMessageId: "tx-1", segments: 1 });
    expect(captured?.url).toBe("https://api.telnyx.com/v2/messages");
    expect((captured?.init.headers as Record<string, string>).Authorization).toBe("Bearer KEY");
    // Audit M12: a stable key and a timeout on every send.
    expect((captured?.init.headers as Record<string, string>)["Idempotency-Key"]).toBe("k");
    expect(captured?.init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(captured?.init.body as string)).toEqual({ from: "+1", to: "+2", text: "hi", messaging_profile_id: "prof" });
  });
  it("throws a typed error on failure", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ errors: [{ code: "40310", detail: "Invalid to number" }] }), { status: 422 })) as unknown as typeof fetch;
    const p = new TelnyxSmsProvider({ apiKey: "KEY", fetchImpl });
    await expect(p.send({ from: "+1", to: "bad", text: "hi", idempotencyKey: "k" })).rejects.toBeInstanceOf(TelnyxSendError);
  });
});
