import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { maintenanceProposalV1 } from "../../../src/integrations/contracts/maintenance-proposal.js";
import { GENERAL_PROMPT, LEASE_NOT_FOUND, LEASE_PROMPT, LEGAL_ACK, MAINTENANCE_PROMPT } from "../../../src/intelligence/agents.js";
import { ALL_LEGAL_REPLIES, LEGAL_ACK_PENDING } from "../../../src/intelligence/legal/legal-agent.js";
import { DIRECTOR_PROMPT, direct, hasLegalTrigger } from "../../../src/intelligence/director.js";
import type { LlmClient, LlmRequest, LlmResult } from "../../../src/intelligence/llm.js";
import type { LeaseRulesV1 } from "../../../src/integrations/contracts/lease-rules.js";
import type { PropertyContextV1 } from "../../../src/intelligence/property-context.js";
import { emergencyNumberFor, hazardSignals, safetyScript } from "../../../src/intelligence/safety-screen.js";
import { RecordingFollowUpStore, TestLineResponder } from "../../../src/intelligence/test-line-responder.js";

const property = JSON.parse(
  readFileSync(new URL("../../fixtures/integrations/property-context.co-living.v1.json", import.meta.url), "utf8"),
) as PropertyContextV1;
const KITCHEN = "00000000-0000-4000-8000-0000000000a4";
const FRIDGE = "00000000-0000-4000-8000-0000000000d1";

type Dir = { hazard?: string; agent: string; topic?: string; confidence?: number };

/** Fake Claude: answers by which prompt it was given. */
class FakeLlm implements LlmClient {
  calls: LlmRequest[] = [];
  constructor(
    private readonly director: (text: string) => Dir,
    private readonly maintenanceComplete = false,
    private readonly leaseCites = true,
  ) {}
  async complete(req: LlmRequest): Promise<LlmResult> {
    this.calls.push(req);
    const last = req.messages.at(-1)?.content ?? "";
    if (req.system === DIRECTOR_PROMPT) {
      const d = this.director(last.split("New message from the tenant:\n").at(-1) ?? "");
      return {
        refused: false,
        text: JSON.stringify({ agent: d.agent, hazard: d.hazard ?? "none", lease_topic: d.topic ?? "other", confidence: d.confidence ?? 0.9, summary: "s" }),
      };
    }
    if (req.system.startsWith(MAINTENANCE_PROMPT.slice(0, 60))) {
      return {
        refused: false,
        // "Complete" here means the model has matched the place; code decides the rest.
        text: JSON.stringify({
          reply: "Got it. Where is it?",
          turn_kind: "details",
          language: "en",
          summary: "Fridge not cooling",
          category: "appliance",
          space_ids: this.maintenanceComplete ? [KITCHEN, "not-a-real-id"] : [],
          asset_ids: this.maintenanceComplete ? [FRIDGE] : [],
          location_text: "",
          since: "yesterday",
          worsening: "unknown",
          entry_permission: "unknown",
          pets: "",
          preferred_times: "",
          suggested_urgency: "routine",
        }),
      };
    }
    if (req.system.startsWith("You answer tenants")) {
      // A made-up id ("R999") must never count as evidence.
      const ids = this.leaseCites ? [...req.system.matchAll(/^(R\d+) /gm)].map((m) => m[1]) : [];
      const reply = this.leaseCites ? "Clause 4 says guests may stay up to 3 nights." : "Probably fine.";
      // The tenant asked where the lease says it: the agent may cite.
      const last = req.messages.at(-1)?.content;
      const cite = typeof last === "string" && /lease|clause/i.test(last);
      return { refused: false, text: JSON.stringify({ reply, rule_ids: [...ids, "R999"], cite }) };
    }
    return { refused: false, text: "general reply" };
  }
}

const byWords = (text: string): Dir =>
  /fridge|sink|broken|kitchen/.test(text) ? { agent: "maintenance" }
  : /guests?/.test(text) ? { agent: "lease", topic: "guests_and_occupants" }
  : /allowed|pets?/.test(text) ? { agent: "lease", topic: "pets" }
  : /radiators.*freezing/.test(text) ? { agent: "safety", hazard: "no_heat_in_cold" }
  : { agent: "general", confidence: 0.5 };

const RULES: LeaseRulesV1 = {
  schemaVersion: 1,
  propertyId: property.property.id,
  leaseVersion: { id: "00000000-0000-4000-8000-00000000f001", title: "Test lease", sourceSha256: "a".repeat(64), verificationStatus: "proposed" },
  extractedBy: { agentId: "lease-rules-extractor", agentVersion: "0.1", model: "m" },
  extractedAt: "2026-12-03T00:00:00.000Z",
  rules: [
    { id: "R1", topic: "guests_and_occupants", clause: "Clause 4", effect: "info", statement: "Guests may stay up to 3 nights.", evidence: [{ locator: "p. 2", excerpt: "Guests may stay up to 3 nights." }], verificationStatus: "verified" },
    { id: "R2", topic: "rent_and_payments", clause: "Clause 2", effect: "info", statement: "Rent is due on the 1st.", evidence: [{ locator: "p. 1", excerpt: "Rent is due on the first day of each month." }], verificationStatus: "verified" },
  ],
};

const make = (llm: LlmClient, withLease = false, followUps: RecordingFollowUpStore = new RecordingFollowUpStore()) =>
  new TestLineResponder({ model: "agent-model", directorModel: "director-model", property, llm, followUps, ...(withLease ? { leaseRules: RULES } : {}) });

describe("prompts", () => {
  it("read like production: no test-line wording, no made-up example answers", () => {
    for (const p of [DIRECTOR_PROMPT, GENERAL_PROMPT, LEASE_PROMPT, MAINTENANCE_PROMPT, safetyScript("112"), ...ALL_LEGAL_REPLIES]) {
      expect(p).not.toMatch(/test line|builders|example answer/i);
    }
    expect(DIRECTOR_PROMPT).toMatch(/never reply/i);
  });
});

describe("safety screen", () => {
  it("names hazard signals", () => {
    expect(hazardSignals("also the stove smells like gas")).toEqual(["gas_smell"]);
    expect(hazardSignals("question about my gas bill")).toEqual([]);
  });
  it("takes the emergency number from the jurisdiction and fails closed", () => {
    expect(emergencyNumberFor("ES-MD")).toBe("112");
    expect(emergencyNumberFor("AU-NSW")).toBe("000");
    expect(emergencyNumberFor("XX")).toBeNull();
    expect(safetyScript("112")).toMatch(/call 112/);
  });
  it("refuses to start without an emergency number", () => {
    const bad = { ...property, property: { ...property.property, jurisdictionCode: "XX" } } as PropertyContextV1;
    expect(() => new TestLineResponder({ model: "m", directorModel: "d", property: bad, llm: new FakeLlm(byWords) })).toThrow(/refusing to start/);
  });
});

describe("director", () => {
  it("uses the director model and a JSON schema", async () => {
    const llm = new FakeLlm(byWords);
    expect((await direct(llm, "director-model", "the fridge is broken")).agent).toBe("maintenance");
    expect(llm.calls[0]).toMatchObject({ model: "director-model", system: DIRECTOR_PROMPT });
    expect(llm.calls[0]?.jsonSchema).toBeDefined();
  });
  it("flags legal words in code even if the model misses them", async () => {
    for (const t of ["I'm calling my lawyer", "this is discrimination", "I need a support animal", "I'm withholding rent"]) {
      expect(hasLegalTrigger(t)).toBe(true);
      expect((await direct(new FakeLlm(() => ({ agent: "general" })), "m", t)).agent).toBe("legal");
    }
  });
  it("falls back to the general agent when the director returns junk", async () => {
    const llm: LlmClient = { complete: async () => ({ refused: false, text: "not json" }) };
    expect(await direct(llm, "m", "hi")).toMatchObject({ agent: "general", hazard: "none" });
  });
  it("sends any hazard to the safety agent, whatever agent the model picked", async () => {
    expect(await direct(new FakeLlm(() => ({ agent: "maintenance", hazard: "flooding" })), "m", "water everywhere")).toMatchObject({ agent: "safety", hazard: "flooding" });
  });
  it("picks the legal agent when the model does", async () => {
    expect((await direct(new FakeLlm(() => ({ agent: "legal" })), "m", "I want to complain about my neighbour's comments")).agent).toBe("legal");
  });
});

describe("TestLineResponder", () => {
  it("answers code-screen hazards with the jurisdiction's number before any model call", async () => {
    const llm = new FakeLlm(byWords);
    const r = await make(llm).respond("+1", "I smell gas");
    expect(r).toMatchObject({ responder: "safety", safetySignals: ["gas_smell"] });
    expect(r.text).toMatch(/call 112/);
    expect(llm.calls).toHaveLength(0);
  });
  it("answers director-detected hazards with the safety script too", async () => {
    const r = await make(new FakeLlm(byWords)).respond("+1", "the radiators are stone cold and it's freezing");
    expect(r.responder).toBe("safety");
    expect(r.safetySignals).toEqual(["director_no_heat_in_cold"]);
  });
  it("answers legal messages with a fixed acknowledgement, and never says 'shared' when no owner was alerted", async () => {
    const r = await make(new FakeLlm(byWords)).respond("+1", "I'm going to sue you");
    expect(r).toMatchObject({ responder: "legal", text: LEGAL_ACK_PENDING });
    expect(r.text).not.toBe(LEGAL_ACK);
  });
  it("gives the lease agent only the rules for the director's topic, and returns their evidence", async () => {
    const llm = new FakeLlm(byWords);
    const r = await make(llm, true).respond("+1", "are guests allowed?");
    expect(r).toMatchObject({ responder: "lease", ruleIds: ["R1"], evidence: [{ document: "Test lease", locator: "p. 2" }] });
    // No page ref unless the tenant asked what the lease says.
    expect(r.text).toBe("Clause 4 says guests may stay up to 3 nights.");
    const sys = llm.calls.at(-1)?.system ?? "";
    expect(sys).toContain("R1 [Clause 4; info]: Guests may stay up to 3 nights.");
    expect(sys).not.toContain("Rent is due");
    expect(llm.calls.at(-1)?.documents).toBeUndefined();
  });
  it("adds the lease page only when the tenant asks what the lease says", async () => {
    const r = await make(new FakeLlm(byWords), true).respond("+1", "what does the lease say about guests?");
    expect(r.text).toBe("Clause 4 says guests may stay up to 3 nights. (lease p. 2)");
  });
  it("shares one human texting style across the model agents", () => {
    for (const p of [GENERAL_PROMPT, LEASE_PROMPT, MAINTENANCE_PROMPT]) {
      expect(p).toContain("Sound like a person, not a document.");
      expect(p).toContain("Don't quote the lease or name clauses");
    }
  });
  it("says it will check with the landlord when there are no rules for the topic, without calling a model", async () => {
    for (const withLease of [false, true]) {
      const llm = new FakeLlm(byWords);
      const followUps = new RecordingFollowUpStore();
      const r = await make(llm, withLease, followUps).respond("+1", "are pets allowed?");
      expect(r).toMatchObject({ responder: "lease", text: LEASE_NOT_FOUND, needsLandlord: true, handOff: { saved: true, notified: false } });
      // The promise to check with the landlord is saved where the owner sees it (audit H3).
      expect(followUps.items).toHaveLength(1);
      expect(followUps.items[0]!.reason).toMatch(/^Tenant is waiting for you: Lease question.*They wrote: "are pets allowed\?"/);
      expect(llm.calls.filter((c) => c.system.startsWith("You answer tenants"))).toHaveLength(0);
    }
  });
  it("never sends a lease answer that rests on no rule it was given", async () => {
    const r = await make(new FakeLlm(byWords, false, false), true).respond("+1", "can guests stay?");
    expect(r.text).toBe(LEASE_NOT_FOUND);
  });
  it("refuses lease rules from another property", () => {
    expect(() => new TestLineResponder({ model: "m", directorModel: "d", property, llm: new FakeLlm(byWords), leaseRules: { ...RULES, propertyId: "00000000-0000-4000-8000-000000000999" } })).toThrow(/different property/);
  });
  it("gives the maintenance agent the property's rooms and assets", async () => {
    const llm = new FakeLlm(byWords);
    await make(llm).respond("+1", "the fridge is broken");
    const sys = llm.calls.find((c) => c.system.startsWith(MAINTENANCE_PROMPT.slice(0, 60)))?.system ?? "";
    expect(sys).toContain(`asset ${FRIDGE}: Refrigerator`);
    expect(sys).toContain("Bathroom A (in Bedroom A)");
  });
  it("produces a valid maintenanceProposalV1 with only real ids once complete", async () => {
    const r = await make(new FakeLlm(byWords, true)).respond("+1", "the fridge is broken");
    expect(r.proposal).toBeDefined();
    expect(maintenanceProposalV1.safeParse(r.proposal).success).toBe(true);
    expect(r.proposal).toMatchObject({
      propertyId: property.property.id,
      category: "appliance",
      reportedSpaceIds: [KITCHEN],
      reportedAssetIds: [FRIDGE],
      responsibility: "not_assessed",
    });
  });
  it("keeps an open repair with maintenance, and lets go once complete", async () => {
    const open = make(new FakeLlm(byWords));
    await open.respond("+1", "the fridge is broken");
    expect((await open.respond("+1", "yesterday")).responder).toBe("maintenance");

    const done = make(new FakeLlm(byWords, true));
    await done.respond("+1", "the fridge is broken");
    expect((await done.respond("+1", "thanks!")).responder).toBe("general");
  });
  it("keeps conversations separate per phone number", async () => {
    const bot = make(new FakeLlm(byWords));
    await bot.respond("+1", "the fridge is broken");
    expect((await bot.respond("+2", "yesterday")).responder).toBe("general");
  });
  it("keeps the general prompt Liam approved", () => {
    expect(GENERAL_PROMPT).toContain("Plain text only. No markdown, no bullet symbols, no emoji.");
    expect(GENERAL_PROMPT).toContain("If asked, say plainly that you are an AI assistant.");
  });
});
