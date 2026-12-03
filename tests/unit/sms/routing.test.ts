import { describe, expect, it } from "vitest";
import { LEGAL_ACK, MAINTENANCE_PROMPT } from "../../../src/intelligence/agents.js";
import type { LlmClient, LlmRequest, LlmResult } from "../../../src/intelligence/llm.js";
import { ROUTER_PROMPT, hasLegalTrigger, routeMessage } from "../../../src/intelligence/router.js";
import { TestLineResponder } from "../../../src/intelligence/test-line-responder.js";

/** Fake Claude: answers by which prompt it was given. */
class FakeLlm implements LlmClient {
  calls: LlmRequest[] = [];
  constructor(
    private readonly route: (text: string) => { category: string; confidence: number },
    private readonly maintenanceComplete = false,
  ) {}
  async complete(req: LlmRequest): Promise<LlmResult> {
    this.calls.push(req);
    const last = req.messages.at(-1)?.content ?? "";
    if (req.system === ROUTER_PROMPT) {
      const r = this.route(last.split("New message from the tenant:\n").at(-1) ?? "");
      return { refused: false, text: JSON.stringify({ ...r, summary: "s" }) };
    }
    if (req.system === MAINTENANCE_PROMPT) {
      return {
        refused: false,
        text: JSON.stringify({
          reply: "Where is it?",
          work_order: { problem: "sink", location: "", since: "", entry_permission: "unknown", pets: "", preferred_times: "", urgency: "routine", complete: this.maintenanceComplete },
        }),
      };
    }
    return { refused: false, text: "general reply" };
  }
}

const keyword = (text: string) =>
  /sink|leak|broken/.test(text) ? { category: "maintenance", confidence: 0.95 }
  : /rent/.test(text) ? { category: "payment", confidence: 0.9 }
  : { category: "general", confidence: 0.5 };

const make = (llm: LlmClient) => new TestLineResponder({ model: "agent-model", routerModel: "router-model", emergencyNumber: "911", llm });

describe("router", () => {
  it("uses the router model and a JSON schema", async () => {
    const llm = new FakeLlm(keyword);
    expect((await routeMessage(llm, "router-model", "my sink is broken")).category).toBe("maintenance");
    expect(llm.calls[0]).toMatchObject({ model: "router-model", system: ROUTER_PROMPT });
    expect(llm.calls[0]?.jsonSchema).toBeDefined();
  });
  it("sends legal and accommodation words to a person without asking the model", async () => {
    const llm = new FakeLlm(keyword);
    for (const t of ["I'm calling my lawyer", "this feels like discrimination", "I need a support animal for my anxiety", "I'm withholding rent"]) {
      expect(hasLegalTrigger(t)).toBe(true);
      expect((await routeMessage(llm, "m", t)).category).toBe("legal_or_accommodation");
    }
    expect(llm.calls).toHaveLength(0);
  });
  it("falls back to general when the router returns junk", async () => {
    const llm: LlmClient = { complete: async () => ({ refused: false, text: "not json" }) };
    expect((await routeMessage(llm, "m", "hi")).category).toBe("general");
  });
});

describe("TestLineResponder", () => {
  it("routes maintenance to the maintenance agent on the agent model", async () => {
    const llm = new FakeLlm(keyword);
    const r = await make(llm).respond("+1", "my sink is leaking");
    expect(r.agent).toBe("maintenance");
    expect(r.record).toMatchObject({ type: "work_order_draft", problem: "sink" });
    expect(llm.calls.find((c) => c.system === MAINTENANCE_PROMPT)?.model).toBe("agent-model");
  });
  it("keeps an open maintenance request when the follow-up looks like small talk", async () => {
    const llm = new FakeLlm(keyword);
    const bot = make(llm);
    await bot.respond("+1", "my sink is leaking");
    expect((await bot.respond("+1", "the kitchen")).agent).toBe("maintenance");
  });
  it("lets go once the work order is complete", async () => {
    const llm = new FakeLlm(keyword, true);
    const bot = make(llm);
    await bot.respond("+1", "my sink is leaking");
    expect((await bot.respond("+1", "thanks!")).agent).toBe("general");
  });
  it("answers legal messages with the fixed acknowledgement", async () => {
    const r = await make(new FakeLlm(keyword)).respond("+1", "I'm going to sue you");
    expect(r).toMatchObject({ agent: "legal_ack", text: LEGAL_ACK });
  });
  it("runs the hazard check before any model call", async () => {
    const llm = new FakeLlm(keyword);
    const r = await make(llm).respond("+1", "I smell gas");
    expect(r.agent).toBe("safety");
    expect(llm.calls).toHaveLength(0);
  });
  it("sends categories without a specialist to the general agent", async () => {
    expect((await make(new FakeLlm(keyword)).respond("+1", "when is rent due")).agent).toBe("general");
  });
  it("keeps conversations separate per phone number", async () => {
    const llm = new FakeLlm(keyword);
    const bot = make(llm);
    await bot.respond("+1", "my sink is leaking");
    expect((await bot.respond("+2", "the kitchen")).agent).toBe("general");
  });
});
