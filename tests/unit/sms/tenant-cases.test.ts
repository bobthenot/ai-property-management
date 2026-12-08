import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import type { LeaseRulesV1 } from "../../../src/integrations/contracts/lease-rules.js";
import { DIRECTOR_PROMPT } from "../../../src/intelligence/director.js";
import type { LlmClient, LlmRequest, LlmResult } from "../../../src/intelligence/llm.js";
import type { PropertyContextV1 } from "../../../src/intelligence/property-context.js";
import {
  COMPLAINT_PROMPT,
  InMemoryTenantCaseStore,
  addMonths,
  cancelIntent,
  earliestMoveOut,
  moveOutIntent,
  moveOutNotice,
  parseDay,
  renewalIntent,
  rentQuestion,
  termWanted,
} from "../../../src/intelligence/tenant-cases/index.js";
import { RecordingOwnerHandoffs, TestLineResponder } from "../../../src/intelligence/test-line-responder.js";

/**
 * Plans 10-12: complaints, move-outs and renewal requests in the SMS agent.
 * Code decides dates and completion; nothing is accepted, quoted or promised.
 */

const property = JSON.parse(
  readFileSync(new URL("../../fixtures/integrations/property-context.co-living.v1.json", import.meta.url), "utf8"),
) as PropertyContextV1;

type Complaint = { category: string; timing: string; location?: string; summary?: string; unsafe?: boolean; question?: string };

/** Fake models: the director by a function, the complaint reader by a queue. */
class FakeLlm implements LlmClient {
  calls: LlmRequest[] = [];
  constructor(
    private readonly director: (text: string) => string,
    private readonly complaints: Complaint[] = [],
  ) {}
  async complete(req: LlmRequest): Promise<LlmResult> {
    this.calls.push(req);
    const last = req.messages.at(-1)?.content ?? "";
    if (req.system === DIRECTOR_PROMPT) {
      const agent = this.director(last.split("New message from the tenant:\n").at(-1) ?? "");
      return { refused: false, text: JSON.stringify({ agent, hazard: "none", lease_topic: "other", confidence: 0.9, summary: "s" }) };
    }
    if (req.system === COMPLAINT_PROMPT) {
      const c = this.complaints.shift() ?? { category: "unknown", timing: "unknown" };
      return {
        refused: false,
        text: JSON.stringify({ location: "", summary: "Loud music from upstairs late at night.", unsafe: false, question: "", ...c }),
      };
    }
    return { refused: false, text: JSON.stringify({ reply: "General reply.", needs_landlord: false, reason: "" }) };
  }
}

const NOW = new Date("2027-03-01T10:00:00Z");
const rules = (statement: string): LeaseRulesV1 => ({
  schemaVersion: 1,
  propertyId: property.property.id,
  leaseVersion: { id: "00000000-0000-4000-8000-00000000f001", title: "Test lease", sourceSha256: "a".repeat(64), verificationStatus: "verified" },
  extractedBy: { agentId: "test", agentVersion: "1", model: "fake" },
  extractedAt: "2027-01-01T00:00:00.000Z",
  rules: [{ id: "R1", topic: "move_out_and_notice", clause: null, effect: "required", statement, evidence: [{ page: 1, quote: "notice" }], verificationStatus: "verified" }],
} as unknown as LeaseRulesV1);

function setup(director: (t: string) => string, complaints: Complaint[] = [], extra: { leaseRules?: LeaseRulesV1 } = {}) {
  const llm = new FakeLlm(director, complaints);
  const store = new InMemoryTenantCaseStore(() => NOW.getTime());
  const owner = new RecordingOwnerHandoffs();
  const responder = new TestLineResponder({
    model: "m",
    directorModel: "d",
    property,
    llm,
    tenantCases: store,
    ownerHandoffs: owner,
    now: () => NOW,
    ...extra,
  });
  return { llm, store, owner, responder };
}

describe("intents (code)", () => {
  it("opens a move-out only when the tenant says they're leaving", () => {
    expect(moveOutIntent("I'm moving out on the 30th")).toBe(true);
    expect(moveOutIntent("we want to give notice")).toBe(true);
    expect(moveOutIntent("me voy a mudar a finales de abril")).toBe(true);
    expect(moveOutIntent("how much notice do I need to give?")).toBe(false);
    expect(moveOutIntent("what happens if I move out early?")).toBe(false);
  });
  it("spots renewals, rent questions, terms and cancelling", () => {
    expect(renewalIntent("can I renew my lease?")).toBe(true);
    expect(renewalIntent("we'd like to stay on another year")).toBe(true);
    expect(renewalIntent("quiero renovar el contrato")).toBe(true);
    expect(renewalIntent("the fridge is broken")).toBe(false);
    expect(rentQuestion("will the rent go up?")).toBe(true);
    expect(termWanted("another year please")).toBe("another year");
    expect(termWanted("6 months")).toBe("6 months");
    expect(cancelIntent("never mind, I'm staying")).toBe(true);
  });
});

describe("move-out dates (code)", () => {
  const today = "2027-03-01";
  it("reads the date the tenant gives", () => {
    expect(parseDay("the 30th of March", today)).toBe("2027-03-30");
    expect(parseDay("March 30", today)).toBe("2027-03-30");
    expect(parseDay("30/4", today)).toBe("2027-04-30");
    expect(parseDay("4/30", today, true)).toBe("2027-04-30");
    expect(parseDay("end of April", today)).toBe("2027-04-30");
    expect(parseDay("el 15 de mayo", today)).toBe("2027-05-15");
    expect(parseDay("in 3 weeks", today)).toBe("2027-03-22");
    expect(parseDay("1 February", today)).toBe("2028-02-01");
    expect(parseDay("soon", today)).toBeNull();
  });
  it("works out the earliest date from the lease's notice", () => {
    expect(earliestMoveOut(today, moveOutNotice(rules("The tenant must give 21 days' written notice to end the tenancy.")))).toBe("2027-03-22");
    expect(earliestMoveOut(today, moveOutNotice(rules("The tenant must give one month's notice in writing.")))).toBe("2027-04-01");
    expect(earliestMoveOut("2027-01-31", moveOutNotice(rules("Two months notice is required.")))).toBe("2027-03-31");
    expect(moveOutNotice(undefined).source).toBe("unknown");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
  });
});

describe("move-out conversation", () => {
  it("asks for the date, records it, and hands it to the owner without accepting it", async () => {
    const { responder, store, owner } = setup(() => "lease", [], { leaseRules: rules("The tenant must give 21 days' written notice.") });
    const a = await responder.respond("+15555550201", "I'm moving out");
    expect(a.responder).toBe("move_out");
    expect(a.text).toMatch(/What date/);
    expect(owner.items).toHaveLength(0);
    const b = await responder.respond("+15555550201", "the 31st of March");
    expect(b.text).toMatch(/Wed 31 March/);
    expect(b.text).not.toMatch(/accepted|confirmed/i);
    expect(store.moveOuts[0]).toMatchObject({ status: "intent", requestedDate: "2027-03-31", early: false });
    expect(owner.items[0]).toMatchObject({ kind: "move_out_notice", subjectKind: "move_out", subjectId: store.moveOuts[0]!.id });
    expect(b.handOff).toMatchObject({ saved: true, kind: "move_out_notice" });
  });

  it("flags a date earlier than the notice allows, and says the earliest date", async () => {
    const { responder, store, owner } = setup(() => "lease", [], { leaseRules: rules("The tenant must give 21 days' written notice.") });
    const r = await responder.respond("+15555550202", "I'm moving out on the 10th of March");
    expect(r.text).toMatch(/earliest date would be Mon 22 March/);
    expect(store.moveOuts[0]).toMatchObject({ early: true, earliestValidDate: "2027-03-22" });
    expect(owner.items[0]!.summary).toMatch(/earlier than the 21 days notice/);
  });

  it("stops asking after two tries and still passes it on", async () => {
    const { responder, owner } = setup(() => "general");
    await responder.respond("+15555550203", "we want to move out");
    await responder.respond("+15555550203", "not sure yet");
    const r = await responder.respond("+15555550203", "dunno");
    expect(r.responder).toBe("move_out");
    expect(owner.items[0]!.summary).toMatch(/didn't give a date/);
  });

  it("cancels when the tenant changes their mind, and tells the owner", async () => {
    const { responder, store, owner } = setup(() => "general");
    await responder.respond("+15555550204", "I'm moving out on 30 April");
    const r = await responder.respond("+15555550204", "never mind, I'm staying");
    expect(store.moveOuts[0]!.status).toBe("cancelled");
    expect(owner.items.at(-1)!.summary).toMatch(/not moving out/);
    expect(r.text).toMatch(/let the landlord know/);
  });

  it("answers 'any update?' from the record, in code", async () => {
    const { responder, llm } = setup(() => "general");
    await responder.respond("+15555550205", "I'm moving out on 30 April");
    const before = llm.calls.length;
    const r = await responder.respond("+15555550205", "any update?");
    expect(r.text).toMatch(/landlord has your request/);
    expect(llm.calls.slice(before).every((c) => c.system === DIRECTOR_PROMPT)).toBe(true);
  });
});

describe("renewal requests", () => {
  it("asks one question, records the answer, and passes it to the owner", async () => {
    const { responder, store, owner } = setup(() => "lease");
    const a = await responder.respond("+15555550301", "can I renew my lease?");
    expect(a.responder).toBe("renewal");
    expect(a.text).toMatch(/another 12 months/);
    expect(owner.items[0]).toMatchObject({ kind: "renewal_request", subjectKind: "renewal_request" });
    const b = await responder.respond("+15555550301", "6 months would be ideal");
    expect(b.text).toMatch(/added that to your request/);
    expect(store.renewals).toHaveLength(1);
    expect(store.renewals[0]!.termWanted).toBe("6 months");
  });

  it("never quotes rent: the question goes on the request", async () => {
    const { responder, store } = setup(() => "lease");
    const r = await responder.respond("+15555550302", "we'd like to renew for another year, will the rent go up?");
    expect(r.text).toMatch(/up to the landlord/);
    expect(r.text).not.toMatch(/\d/);
    expect(store.renewals[0]!.questions[0]).toMatch(/rent go up/);
    expect(store.renewals[0]!.termWanted).toBe("another year");
  });

  it("answers in Spanish", async () => {
    const { responder } = setup(() => "lease");
    const r = await responder.respond("+15555550303", "hola, quiero renovar el contrato");
    expect(r.text).toMatch(/otros 12 meses/);
  });
});

describe("complaints", () => {
  it("asks at most one question, then records the complaint and hands it over", async () => {
    const { responder, store, owner } = setup(() => "complaint", [
      { category: "noise", timing: "unknown", question: "Sorry, that sounds rough. Is it happening right now?" },
      { category: "noise", timing: "now", location: "upstairs" },
    ]);
    const a = await responder.respond("+15555550401", "the guy upstairs is blasting music");
    expect(a.responder).toBe("complaint");
    expect(a.text).toMatch(/happening right now/);
    const b = await responder.respond("+15555550401", "yes right now");
    expect(b.text).toMatch(/passed this on to the landlord/);
    expect(store.complaints[0]).toMatchObject({ category: "noise", happeningNow: true, location: "upstairs" });
    expect(owner.items[0]).toMatchObject({ kind: "complaint", urgency: "today", subjectKind: "tenant_complaint" });
  });

  it("joins a repeat report within 14 days and tells the owner it's a repeat", async () => {
    const { responder, store, owner } = setup(() => "complaint", [
      { category: "noise", timing: "recent" },
      { category: "noise", timing: "recurring" },
    ]);
    await responder.respond("+15555550402", "loud party last night");
    await responder.respond("+15555550402", "it happened again, loud music");
    expect(store.complaints).toHaveLength(1);
    expect(store.complaints[0]!.reportCount).toBe(2);
    expect(owner.items.at(-1)!.summary).toMatch(/Report 2 from this tenant/);
  });

  it("shows another tenant's report as a count, never who", async () => {
    const { responder, owner } = setup(() => "complaint", [
      { category: "shared_space", timing: "recurring" },
      { category: "shared_space", timing: "recurring" },
    ]);
    await responder.respond("+15555550403", "the shared kitchen is always a mess");
    await responder.respond("+15555550404", "nobody cleans the kitchen");
    const s = owner.items.at(-1)!.summary;
    expect(s).toMatch(/Also reported by another tenant/);
    expect(s).not.toContain("+15555550403");
  });

  it("goes to the safety desk when the complaint is about danger", async () => {
    const { responder, store } = setup(() => "complaint", [{ category: "neighbour_behaviour", timing: "now", unsafe: true }]);
    const r = await responder.respond("+15555550405", "my neighbour is banging on my door shouting");
    expect(r.responder).toBe("safety");
    expect(store.complaints).toHaveLength(0);
  });

  it("still hands the complaint over when the model fails", async () => {
    const llm: LlmClient = {
      complete: async (req) => {
        if (req.system === DIRECTOR_PROMPT) return { refused: false, text: JSON.stringify({ agent: "complaint", hazard: "none", lease_topic: "other", confidence: 0.9, summary: "s" }) };
        throw new Error("model_timeout");
      },
    };
    const owner = new RecordingOwnerHandoffs();
    const r = await new TestLineResponder({ model: "m", directorModel: "d", property, llm, ownerHandoffs: owner }).respond("+15555550406", "loud music from next door again");
    expect(r.responder).toBe("complaint");
    expect(owner.items[0]).toMatchObject({ kind: "complaint" });
    expect(owner.items[0]!.summary).toContain("loud music from next door again");
  });
});

describe("replies to a notice (plan 9)", () => {
  it("gives the agents the notice as context and hands unanswered questions back as a notice reply", async () => {
    const llm: LlmClient & { seen: string[] } = {
      seen: [],
      async complete(req) {
        this.seen.push(req.messages.at(-1)?.content ?? "");
        if (req.system === DIRECTOR_PROMPT) return { refused: false, text: JSON.stringify({ agent: "general", hazard: "none", lease_topic: "other", confidence: 0.9, summary: "s" }) };
        return { refused: false, text: JSON.stringify({ reply: "Good question, I'll check with the landlord.", needs_landlord: true, reason: "Asks if the water will be back by noon" }) };
      },
    };
    const store = new InMemoryTenantCaseStore(() => NOW.getTime());
    store.notices.set("+15555550501", { broadcastId: "b1", kind: "water_off", text: "The water will be off on Tue 2 March, 9am to 12pm.", sentAt: "2027-02-28T10:00:00Z" });
    const owner = new RecordingOwnerHandoffs();
    const r = await new TestLineResponder({ model: "m", directorModel: "d", property, llm, tenantCases: store, ownerHandoffs: owner, now: () => NOW }).respond(
      "+15555550501",
      "will it definitely be back by lunch?",
    );
    expect(llm.seen[0]).toContain("The water will be off on Tue 2 March");
    expect(owner.items[0]).toMatchObject({ kind: "notice_reply" });
    expect(r.handOff).toMatchObject({ kind: "notice_reply", saved: true });
  });
});
