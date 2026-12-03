import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DIRECTOR_PROMPT } from "../../../src/intelligence/director.js";
import { FileLegalCaseStore, InMemoryLegalCaseStore } from "../../../src/intelligence/legal/case-store.js";
import { hasLegalTrigger, legalCategories, mentionsRepair } from "../../../src/intelligence/legal/categories.js";
import { LEGAL_ACK, LEGAL_ACK_PENDING, LEGAL_FOLLOW_UP, LegalAgent, accommodationAck, shortId } from "../../../src/intelligence/legal/legal-agent.js";
import type { LlmClient, LlmRequest, LlmResult } from "../../../src/intelligence/llm.js";
import { RecordingOwnerNotifier, SmsOwnerNotifier } from "../../../src/intelligence/owner-notifier.js";
import type { PropertyContextV1 } from "../../../src/intelligence/property-context.js";
import { TestLineResponder } from "../../../src/intelligence/test-line-responder.js";

const property = JSON.parse(
  readFileSync(new URL("../../fixtures/integrations/property-context.co-living.v1.json", import.meta.url), "utf8"),
) as PropertyContextV1;

/** Director that always says "general" (so code triggers and stickiness are what route to legal), or a fixed pick. */
class FakeLlm implements LlmClient {
  calls: LlmRequest[] = [];
  constructor(private readonly pick: (text: string) => { agent: string; hazard?: string } = () => ({ agent: "general" })) {}
  async complete(req: LlmRequest): Promise<LlmResult> {
    this.calls.push(req);
    if (req.system === DIRECTOR_PROMPT) {
      const text = (req.messages.at(-1)?.content ?? "").split("New message from the tenant:\n").at(-1) ?? "";
      const d = this.pick(text);
      return { refused: false, text: JSON.stringify({ agent: d.agent, hazard: d.hazard ?? "none", lease_topic: "other", confidence: 0.9, summary: "s" }) };
    }
    return { refused: false, text: "general reply" };
  }
}

function clock(start = "2026-12-03T10:00:00.000Z") {
  let t = new Date(start).getTime();
  return { now: () => new Date(t), advanceHours: (h: number) => (t += h * 3_600_000) };
}

function setup(opts: { sent?: boolean; pick?: (text: string) => { agent: string; hazard?: string } } = {}) {
  const store = new InMemoryLegalCaseStore();
  const notifier = new RecordingOwnerNotifier(opts.sent === false ? { sent: false, reason: "down" } : { sent: true });
  const c = clock();
  const llm = new FakeLlm(opts.pick);
  const bot = new TestLineResponder({ model: "m", directorModel: "d", property, llm, legalCases: store, ownerNotifier: notifier, now: c.now });
  return { store, notifier, clock: c, llm, bot };
}

describe("legal categories", () => {
  it.each([
    ["I need a ramp for my wheelchair", "accommodation"],
    ["can I have an emotional support animal?", "accommodation"],
    ["my doctor says I need a ground floor room", "accommodation"],
    ["I'm pregnant and the stairs are hard", "accommodation"],
    ["the other tenant keeps making racist comments", "discrimination_harassment"],
    ["the agent keeps harassing me", "discrimination_harassment"],
    ["you raised my rent because I complained", "retaliation"],
    ["are you trying to evict me?", "retaliation"],
    ["I'm taking this to NCAT", "lawyer_court_agency"],
    ["I've contacted Fair Trading", "lawyer_court_agency"],
    ["talking to the tenants union tomorrow", "lawyer_court_agency"],
    ["I'm withholding my rent", "rent_withholding"],
    ["rent strike starts monday", "rent_withholding"],
    ["I want to dispute the cleaning charge", "charge_dispute"],
    ["you overcharged me for water", "charge_dispute"],
  ])("%s -> %s", (text, cat) => {
    expect(legalCategories(text)).toContain(cat);
  });
  it.each(["the fridge is broken", "are guests allowed?", "how much is the deposit?", "when is rent due?", "thanks!", "can I paint my room?"])(
    "leaves ordinary messages alone: %s",
    (text) => expect(hasLegalTrigger(text)).toBe(false),
  );
  it("spots repairs inside legal messages", () => {
    expect(mentionsRepair("the heater is broken so I'm withholding rent")).toBe(true);
    expect(mentionsRepair("I'm calling my lawyer")).toBe(false);
  });
});

describe("legal sub-agent", () => {
  it("opens a case, alerts the owner, and only then says 'shared'", async () => {
    const { bot, store, notifier, llm } = setup();
    const r = await bot.respond("+1555", "this is discrimination");
    expect(r).toMatchObject({ responder: "legal", text: LEGAL_ACK });
    expect(r.legalCaseId).toBeDefined();
    expect(notifier.alerts).toHaveLength(1);
    expect(notifier.alerts[0]).toMatchObject({ kind: "legal_new", caseId: r.legalCaseId });
    expect(notifier.alerts[0]!.text).toContain('wrote: "this is discrimination"');
    expect(notifier.alerts[0]!.text).toContain(shortId(r.legalCaseId!));
    const c = await store.get(r.legalCaseId!);
    expect(c).toMatchObject({ status: "open", protectedActivity: true, tenantContact: "+1555", categories: ["discrimination_harassment"], sensitive: false });
    expect(c!.ownerAlertedAt).toBeDefined();
    expect(c!.events.map((e) => e.type)).toEqual(["opened", "tenant_message", "owner_alert", "reply_sent"]);
    // No sub-agent model call: only the director ran.
    expect(llm.calls.every((x) => x.system === DIRECTOR_PROMPT)).toBe(true);
  });

  it("tells the tenant only that a person will contact them when the alert fails, and retries", async () => {
    const { bot, store, notifier, clock: c } = setup({ sent: false });
    const r = await bot.respond("+1555", "I'm calling my lawyer");
    expect(r.text).toBe(LEGAL_ACK_PENDING);
    expect((await store.get(r.legalCaseId!))!.ownerAlertedAt).toBeUndefined();
    await bot.legal.tick();
    expect(notifier.alerts).toHaveLength(1); // too soon to retry
    c.advanceHours(0.5);
    await bot.legal.tick();
    expect(notifier.alerts).toHaveLength(2);
    expect(notifier.alerts[1]!.kind).toBe("legal_new");
  });

  it("records accommodation requests with the date, marks them sensitive, and promises nothing", async () => {
    const { bot, store } = setup();
    const r = await bot.respond("+1555", "I need a support animal for my anxiety");
    expect(r.text).toBe(accommodationAck("3 December 2026", true));
    expect(r.text).not.toMatch(/approved|granted|yes|will be allowed/i);
    expect((await store.get(r.legalCaseId!))!.sensitive).toBe(true);
  });

  it("keeps the conversation with the owner until the case is closed", async () => {
    const { bot, store, notifier, llm } = setup();
    const first = await bot.respond("+1555", "I'm taking you to the tribunal");
    const next = await bot.respond("+1555", "ok, when will they call?");
    expect(next).toMatchObject({ responder: "legal", text: LEGAL_FOLLOW_UP, legalCaseId: first.legalCaseId });
    expect(notifier.alerts.at(-1)).toMatchObject({ kind: "legal_follow_up" });
    expect(llm.calls.some((x) => x.system !== DIRECTOR_PROMPT)).toBe(false);

    await store.append({ type: "closed", at: new Date().toISOString(), caseId: first.legalCaseId!, by: "owner" });
    expect((await bot.respond("+1555", "thanks!")).responder).toBe("general");
  });

  it("keeps cases separate per tenant", async () => {
    const { bot } = setup();
    await bot.respond("+1", "this is harassment");
    expect((await bot.respond("+2", "hello")).responder).toBe("general");
  });

  it("still sends danger to the safety script inside an open legal case", async () => {
    const { bot } = setup();
    await bot.respond("+1555", "I'm calling my lawyer");
    expect((await bot.respond("+1555", "I smell gas")).responder).toBe("safety");
    const viaDirector = setup({ pick: (t) => (/freezing/.test(t) ? { agent: "safety", hazard: "no_heat_in_cold" } : { agent: "general" }) });
    await viaDirector.bot.respond("+1555", "I'm calling my lawyer");
    expect((await viaDirector.bot.respond("+1555", "it's freezing and there's no heat")).responder).toBe("safety");
  });

  it("keeps a repair mentioned in a legal message and tells the owner", async () => {
    const { bot, store, notifier } = setup();
    const r = await bot.respond("+1555", "the heater is broken so I'm withholding rent");
    expect(notifier.alerts[0]!.text).toMatch(/mentions a repair/);
    expect((await store.get(r.legalCaseId!))!.events.some((e) => e.type === "related_repair")).toBe(true);
  });

  it("goes to legal when the director says so even without trigger words", async () => {
    const { bot, store } = setup({ pick: () => ({ agent: "legal" }) });
    const r = await bot.respond("+1555", "my neighbour keeps making comments about my religion");
    expect(r.responder).toBe("legal");
    expect((await store.get(r.legalCaseId!))!.categories).toEqual(["other"]);
  });

  it("reminds the owner after 24 hours, tells the backup after 48, and stops once acknowledged", async () => {
    const { bot, notifier, clock: c } = setup();
    const r = await bot.respond("+1555", "this is discrimination");
    c.advanceHours(23);
    await bot.legal.tick();
    expect(notifier.alerts.map((a) => a.kind)).toEqual(["legal_new"]);
    c.advanceHours(1);
    await bot.legal.tick();
    await bot.legal.tick();
    expect(notifier.alerts.map((a) => a.kind)).toEqual(["legal_new", "legal_reminder"]);
    c.advanceHours(24);
    await bot.legal.tick();
    expect(notifier.alerts.at(-1)).toMatchObject({ kind: "legal_backup", recipient: "backup" });
    expect(notifier.alerts.at(-1)!.text).not.toContain("discrimination\""); // no tenant words to the backup

    const quiet = setup();
    const q = await quiet.bot.respond("+1555", "this is discrimination");
    await quiet.store.append({ type: "owner_acknowledged", at: quiet.clock.now().toISOString(), caseId: q.legalCaseId!, by: "owner" });
    quiet.clock.advanceHours(72);
    await quiet.bot.legal.tick();
    expect(quiet.notifier.alerts.map((a) => a.kind)).toEqual(["legal_new"]);
    expect(r.legalCaseId).not.toBe(q.legalCaseId);
    // Acknowledged cases still collect the tenant's texts.
    expect((await quiet.bot.respond("+1555", "any news?")).text).toBe(LEGAL_FOLLOW_UP);
  });

  it("lists every case for a tenant for the retaliation guard, closed ones included", async () => {
    const { bot, store } = setup();
    const r = await bot.respond("+1555", "this is discrimination");
    await store.append({ type: "closed", at: new Date().toISOString(), caseId: r.legalCaseId!, by: "owner" });
    expect(await store.forTenant("+1555")).toHaveLength(1);
    expect(await store.listOpen()).toHaveLength(0);
  });
});

describe("owner notifier", () => {
  const sends: { to: string; body: string }[] = [];
  const send = async (to: string, body: string) => {
    sends.push({ to, body });
    return { sent: true };
  };
  it("only texts an owner number that is on the allowlist, with live sends on", async () => {
    const alert = { kind: "legal_new", caseId: "c", text: "hi" };
    expect(await new SmsOwnerNotifier({ ownerPhone: "+1", allowedNumbers: ["+2"], liveSends: true, send }).notify(alert)).toMatchObject({ sent: false });
    expect(await new SmsOwnerNotifier({ ownerPhone: "+1", allowedNumbers: ["+1"], liveSends: false, send }).notify(alert)).toMatchObject({ sent: false });
    expect(await new SmsOwnerNotifier({ allowedNumbers: ["+1"], liveSends: true, send }).notify(alert)).toMatchObject({ sent: false });
    expect(sends).toHaveLength(0);
    expect(await new SmsOwnerNotifier({ ownerPhone: "+1", allowedNumbers: ["+1"], liveSends: true, send }).notify(alert)).toEqual({ sent: true });
    expect(sends).toEqual([{ to: "+1", body: "hi" }]);
  });
  it("sends backup alerts to the backup number", async () => {
    const n = new SmsOwnerNotifier({ ownerPhone: "+1", backupPhone: "+3", allowedNumbers: ["+1", "+3"], liveSends: true, send });
    await n.notify({ kind: "legal_backup", caseId: "c", text: "b", recipient: "backup" });
    expect(sends.at(-1)).toEqual({ to: "+3", body: "b" });
  });
});

describe("file case store", () => {
  it("appends one JSON event per line and reads them back across instances", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "legal-")), "cases.jsonl");
    const agent = new LegalAgent({ store: new FileLegalCaseStore(path), notifier: new RecordingOwnerNotifier(), propertyId: "p", propertyLabel: "Home", timezone: "Australia/Sydney" });
    const t = await agent.handle("+1555", "I'm calling my lawyer");
    expect(readFileSync(path, "utf8").trim().split("\n")).toHaveLength(4);
    const again = new FileLegalCaseStore(path);
    await again.append({ type: "owner_acknowledged", at: new Date().toISOString(), caseId: t.caseId, by: "owner" });
    expect((await new FileLegalCaseStore(path).get(t.caseId))!.status).toBe("acknowledged");
  });
});
