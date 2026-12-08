import { describe, expect, it } from "vitest";
import type { InboundMessage } from "../../../src/integrations/channels/types.js";
import { SmsAdapter } from "../../../src/integrations/sms/adapter.js";
import { FakeSmsProvider } from "../../../src/integrations/sms/fake-provider.js";
import type { SmsProvider } from "../../../src/integrations/sms/provider.js";
import { InMemorySmsStore } from "../../../src/integrations/sms/store.js";

const TENANT = "+13105550123";
const LINE = "+13105550199";
let seq = 0;
const msg = (body: string, extra: Partial<InboundMessage> = {}): InboundMessage => ({
  channel: "sms",
  providerMessageId: `in-${++seq}`,
  from: TENANT,
  to: LINE,
  body,
  media: [],
  receivedAt: new Date(Date.UTC(2026, 11, 1, 0, seq)),
  redacted: [],
  ...extra,
});

function setup(cfg: Partial<ConstructorParameters<typeof SmsAdapter>[2]> = {}, provider: SmsProvider = new FakeSmsProvider()) {
  const store = new InMemorySmsStore();
  const adapter = new SmsAdapter(provider, store, {
    senderName: "Oak St",
    helpContact: "call 555-0100",
    liveSendsEnabled: false,
    allowedRecipients: [],
    sleep: async () => undefined,
    ...cfg,
  });
  return { adapter, store, provider: provider as FakeSmsProvider };
}

describe("SmsAdapter inbound", () => {
  it("drops webhook retries", async () => {
    const { adapter } = setup();
    const m = msg("hello");
    expect((await adapter.handleInbound(m, {})).action).toBe("pipeline");
    expect(await adapter.handleInbound(m, {})).toEqual({ action: "duplicate" });
  });

  it("records first-reply consent and hands free text to the pipeline", async () => {
    const { adapter, store } = setup();
    const out = await adapter.handleInbound(msg("when is trash day?"), {});
    expect(out.action).toBe("pipeline");
    expect(store.consent).toHaveLength(1);
    expect(store.consent[0]?.method).toBe("first_reply");
  });

  it("STOP opts out, confirms once, and blocks later replies", async () => {
    const { adapter, store, provider } = setup();
    await adapter.handleInbound(msg("hi"), {});
    await adapter.handleInbound(msg("STOP"), {});
    await adapter.handleInbound(msg("stop"), {}); // second STOP: no second confirmation
    expect(provider.sent.filter((s) => s.text.includes("won't get any more texts"))).toHaveLength(1);
    const reply = await adapter.send({ to: TENANT, from: LINE, body: "Trash day is Tuesday.", purpose: "reply" });
    expect(reply).toEqual({ sent: false, reason: "tenant opted out of SMS" });
    const again = await adapter.handleInbound(msg("is anyone there?"), {});
    expect(again.action).toBe("opted_out_message");
    expect(store.reviews.some((r) => r.reason.includes("opted-out"))).toBe(true);
  });

  it("START turns texts back on", async () => {
    const { adapter } = setup();
    await adapter.handleInbound(msg("STOP"), {});
    await adapter.handleInbound(msg("START"), {});
    expect((await adapter.send({ to: TENANT, from: LINE, body: "ok", purpose: "reply" })).sent).toBe(true);
  });

  it("HELP replies with the AI disclosure and does not record consent", async () => {
    const { adapter, store, provider } = setup();
    expect(await adapter.handleInbound(msg("HELP"), {})).toEqual({ action: "keyword", keyword: "help" });
    expect(provider.sent[0]?.text).toMatch(/AI assistant/);
    expect(store.consent).toHaveLength(0);
  });

  it("flags possible opt-outs but still sends them through the pipeline", async () => {
    const { adapter, store } = setup();
    const out = await adapter.handleInbound(msg("stop texting me, also I smell gas"), {});
    expect(out).toMatchObject({ action: "pipeline", possibleOptOut: true });
    expect(store.reviews[0]?.reason).toMatch(/possible opt-out/);
  });

  it("warns the tenant when sensitive numbers were redacted", async () => {
    const { adapter, provider } = setup();
    await adapter.handleInbound(msg("card [card number removed]", { redacted: ["card_number"] }), {});
    expect(provider.sent[0]?.text).toMatch(/don't send card/);
  });
});

describe("SmsAdapter send", () => {
  it("refuses replies before consent", async () => {
    const { adapter } = setup();
    expect(await adapter.send({ to: TENANT, from: LINE, body: "hi", purpose: "reply" })).toEqual({ sent: false, reason: "no SMS consent yet" });
  });

  it("strips markdown, splits long text and refuses shorteners", async () => {
    const { adapter, provider } = setup({ maxSegmentsPerPart: 1 });
    await adapter.handleInbound(msg("hi"), {});
    const long = "**Note:** " + "The plumber comes Thursday morning between nine and eleven. ".repeat(6);
    const r = await adapter.send({ to: TENANT, from: LINE, body: long, purpose: "reply" });
    expect(r.sent && r.parts).toBeGreaterThan(1);
    expect(provider.sent.every((s) => !s.text.includes("**"))).toBe(true);
    expect((await adapter.send({ to: TENANT, from: LINE, body: "pay at https://bit.ly/x", purpose: "reply" })).sent).toBe(false);
  });

  it("never texts a live number that is not on the allowed list", async () => {
    const live: SmsProvider = { name: "live", live: true, send: async () => ({ providerMessageId: "x" }) };
    expect(() => setup({ liveSendsEnabled: true, allowedRecipients: [] }, live)).toThrow();
    const off = setup({ liveSendsEnabled: false, allowedRecipients: [TENANT] }, live);
    expect(await off.adapter.send({ to: TENANT, from: LINE, body: "hi", purpose: "landlord" })).toEqual({ sent: false, reason: "live sends are disabled" });
    const on = setup({ liveSendsEnabled: true, allowedRecipients: [TENANT] }, live);
    expect((await on.adapter.send({ to: "+19995550000", from: LINE, body: "hi", purpose: "landlord" })).sent).toBe(false);
    expect((await on.adapter.send({ to: TENANT, from: LINE, body: "hi", purpose: "landlord" })).sent).toBe(true);
  });

  it("retries a send with no answer, with the same key each time, then flags it (audit M12)", async () => {
    const { adapter, provider, store } = setup();
    await adapter.handleInbound(msg("hi"), {});
    provider.failNext = new Error("timeout");
    expect((await adapter.send({ to: TENANT, from: LINE, body: "ok", purpose: "reply" })).sent).toBe(true);

    const keys: string[] = [];
    const broken: SmsProvider = { name: "broken", live: false, send: async (r) => { keys.push(r.idempotencyKey); throw new Error("down"); } };
    const b = setup({}, broken);
    await b.adapter.handleInbound(msg("hi"), {});
    expect((await b.adapter.send({ to: TENANT, from: LINE, body: "ok", purpose: "reply" })).sent).toBe(false);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
    expect(b.store.reviews.some((r) => r.reason.startsWith("send failed"))).toBe(true);
    expect(store.outbound.length).toBeGreaterThan(0);
  });

  it("never retries a refusal (a 4xx other than 429)", async () => {
    let calls = 0;
    const refusing: SmsProvider = { name: "refusing", live: false, send: async () => { calls++; throw Object.assign(new Error("invalid number"), { httpStatus: 422 }); } };
    const b = setup({}, refusing);
    await b.adapter.handleInbound(msg("hi"), {});
    expect((await b.adapter.send({ to: TENANT, from: LINE, body: "ok", purpose: "reply" })).sent).toBe(false);
    expect(calls).toBe(1);
  });

  it("records failed deliveries from status webhooks", async () => {
    const { adapter, store } = setup();
    await adapter.handleEvent({ type: "status", raw: {}, update: { providerMessageId: "o1", status: "failed", errorCode: "30007", at: new Date() } });
    expect(store.deliveries).toHaveLength(1);
    expect(store.reviews[0]?.reason).toMatch(/30007/);
  });
});
