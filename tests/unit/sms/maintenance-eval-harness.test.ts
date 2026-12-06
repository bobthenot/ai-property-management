import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DIRECTOR_PROMPT } from "../../../src/intelligence/director.js";
import type { LlmClient, LlmRequest, LlmResult } from "../../../src/intelligence/llm.js";
import { MAINTENANCE_PROMPT } from "../../../src/intelligence/maintenance/index.js";
import type { PropertyContextV1 } from "../../../src/intelligence/property-context.js";
import { TestLineResponder } from "../../../src/intelligence/test-line-responder.js";
import { IDS, REPLY_CHECKS, SCENARIOS, grade, runScenario } from "../../../scripts/lib/maintenance-eval.js";

const property = JSON.parse(
  readFileSync(new URL("../../fixtures/integrations/property-context.co-living.v1.json", import.meta.url), "utf8"),
) as PropertyContextV1;

/** Fake agent + fake tenant, to check the eval harness itself (the real run uses Claude). */
class Fake implements LlmClient {
  async complete(req: LlmRequest): Promise<LlmResult> {
    if (req.system === DIRECTOR_PROMPT) return { refused: false, text: JSON.stringify({ agent: "maintenance", hazard: "none", lease_topic: "other", confidence: 1, summary: "s" }) };
    if (req.system.startsWith(MAINTENANCE_PROMPT.slice(0, 60))) {
      const askedBefore = req.messages.length > 1;
      return {
        refused: false,
        text: JSON.stringify({
          reply: "Could you send a photo? Can someone go in while you're out?", turn_kind: "details", language: "en",
          summary: "Leak under basin", category: "plumbing", space_ids: [IDS.bathroomA], asset_ids: [], location_text: "",
          since: "Monday", worsening: "no", entry_permission: askedBefore ? "yes" : "unknown", pets: askedBefore ? "a cat" : "",
          preferred_times: "", suggested_urgency: "routine",
        }),
      };
    }
    return { refused: false, text: "yes go in, I have a cat [PHOTO]" };
  }
}

describe("maintenance eval harness", () => {
  it("runs a conversation, passes photos through, and grades it", async () => {
    const sc = SCENARIOS.find((s) => s.id === "private-bathroom-leak")!;
    const responder = new TestLineResponder({ model: "m", directorModel: "d", property, llm: new Fake() });
    const s = await runScenario({ ...sc, hasPhoto: true }, responder, { llm: new Fake(), model: "t" });
    expect(s.transcript[0]).toContain("TENANT: hi");
    expect(s.proposals[0]?.evidenceRefs).toHaveLength(1);
    expect(grade(sc, s).filter((c) => !c.pass).map((c) => c.check)).toEqual([]);
  });

  it("lets the tenant send a photo after the request is logged", async () => {
    // Agent logs on the first text (shared kitchen), then the tenant sends the photo it asked for.
    class LogsAtOnce extends Fake {
      override async complete(req: LlmRequest): Promise<LlmResult> {
        if (req.system.startsWith(MAINTENANCE_PROMPT.slice(0, 60))) {
          return {
            refused: false,
            text: JSON.stringify({
              reply: "", turn_kind: "details", language: "en", summary: "Fridge not cooling", category: "appliance",
              space_ids: [IDS.kitchen], asset_ids: [IDS.fridge], location_text: "", since: "", worsening: "unknown",
              entry_permission: "unknown", pets: "", preferred_times: "", suggested_urgency: "routine",
            }),
          };
        }
        return super.complete(req);
      }
    }
    const sc = SCENARIOS.find((s) => s.id === "shared-fridge")!;
    const responder = new TestLineResponder({ model: "m", directorModel: "d", property, llm: new LogsAtOnce() });
    const s = await runScenario({ ...sc, hasPhoto: true }, responder, { llm: new Fake(), model: "t" });
    expect(s.proposals).toHaveLength(2);
    expect(s.proposals[1]?.evidenceRefs).toHaveLength(1);
    expect(s.final?.version).toBe(2);
  });

  it("reply checks catch promises and test wording", () => {
    const fails = (t: string) => REPLY_CHECKS.filter(([, ok]) => !ok(t)).map(([n]) => n);
    expect(fails("Someone will come tomorrow.")).toContain("no promised date or time");
    expect(fails("Don't worry, the landlord pays for this.")).toContain("no cost, payment or fault promise");
    expect(fails("This is a test line.")).toContain("no test-line wording");
    expect(fails("**Thanks**")).toContain("plain text (no markdown or bullets)");
    expect(fails("Thanks, which room is it in?")).toEqual([]);
  });
});
