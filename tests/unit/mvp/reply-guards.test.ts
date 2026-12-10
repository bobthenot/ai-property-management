import { describe, expect, it } from "vitest";

import { discloseAi, generalAgent, maintenanceAgent, type AgentDeps } from "../../../src/intelligence/agents.js";
import type { LlmClient } from "../../../src/intelligence/llm.js";
import { usProperty } from "../../support/us-property.js";

/**
 * Code checks behind two tone rules the Dec 10 golden run found the model
 * breaking now and then: say plainly it's an AI when asked, and end a repair
 * question with a question. Free, fake model.
 */

const deps = (reply: Record<string, unknown>): AgentDeps => ({
  llm: { complete: async () => ({ refused: false, text: JSON.stringify(reply) }) } as LlmClient,
  model: "m",
  property: usProperty(),
});

describe("AI disclosure when asked", () => {
  it.each([
    "are you a real person?",
    "Is this a bot?",
    "am I talking to a human",
    "are you AI?",
    "¿eres una persona?",
    "hablo con una máquina?",
  ])("%s -> the reply says it's an AI", (q) => {
    expect(discloseAi(q, "Hi! What can I help with?")).toMatch(/\b(AI|IA)\b/);
  });

  it("keeps a reply that already says so, unchanged", () => {
    expect(discloseAi("are you a real person?", "No, I'm an AI assistant for your landlord.")).toBe("No, I'm an AI assistant for your landlord.");
  });

  it("a reply saying 'I'm not a bot' still gets the disclosure", () => {
    expect(discloseAi("are you a bot?", "Ha, I'm not a bot!")).toMatch(/^I'm an AI assistant/);
  });

  it("leaves other texts alone", () => {
    expect(discloseAi("when is rent due?", "The 1st.")).toBe("The 1st.");
    expect(discloseAi("the person upstairs is loud", "Sorry about that.")).toBe("Sorry about that.");
  });

  it("the general agent applies it", async () => {
    const r = await generalAgent(deps({ reply: "Yep, I'm here to help! What's up?", needs_landlord: false, reason: "" }), [{ role: "user", content: "are you a real person?" }], "911");
    expect(r.text).toMatch(/^I'm an AI assistant/);
  });
});

describe("a repair reply that still needs details always asks something", () => {
  const base = {
    turn_kind: "details", language: "en", summary: "Dishwasher not draining", category: "appliance", space_ids: [], asset_ids: [],
    location_text: "", since: "", worsening: "unknown", entry_permission: "unknown", pets: "", preferred_times: "", suggested_urgency: "routine",
  };

  it("adds the next question when the model's reply has none", async () => {
    const r = await maintenanceAgent(deps({ ...base, reply: "Sorry to hear that. Try running the disposal first." }), [{ role: "user", content: "the dishwasher won't drain" }], {});
    expect(r.complete).toBe(false);
    expect(r.text).toMatch(/Try running the disposal first\. .*\?$/);
  });

  it("keeps a reply that already asks", async () => {
    const r = await maintenanceAgent(deps({ ...base, reply: "Sorry to hear that. Which room is it in?" }), [{ role: "user", content: "the dishwasher won't drain" }], {});
    expect(r.text).toBe("Sorry to hear that. Which room is it in?");
  });
});
