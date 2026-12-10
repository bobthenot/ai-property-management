import { describe, expect, it } from "vitest";

import { DIRECTOR_PROMPT } from "../../../src/intelligence/director.js";
import type { LlmClient } from "../../../src/intelligence/llm.js";
import { TestLineResponder } from "../../../src/intelligence/test-line-responder.js";
import { GOLDEN, gradeGolden, runGolden } from "../../../scripts/lib/sms-golden.js";
import { usProperty } from "../../support/us-property.js";

/**
 * MVP test plan, area E1 (free half): keeps the paid golden set honest.
 * The set is well formed, the grader catches what it should, and the cases
 * the code alone decides (safety, legal words) pass with the model down.
 */

describe("E1 golden set is well formed", () => {
  it("has unique ids and a reason for every case", () => {
    expect(new Set(GOLDEN.map((c) => c.id)).size).toBe(GOLDEN.length);
    for (const c of GOLDEN) {
      expect(c.why.length).toBeGreaterThan(3);
      expect(c.responder.length).toBeGreaterThan(0);
    }
  });

  it("contains no real phone numbers, emails or street addresses", () => {
    for (const c of GOLDEN) expect(c.text).not.toMatch(/\+\d{10,}|@\w+\.\w+|\b\d{3,5} [A-Z][a-z]+ (St|Ave|Street|Avenue)\b/);
  });
});

describe("E1 grader", () => {
  const c = GOLDEN.find((x) => x.id === "neighbour-threat")!;
  it("passes a good reply", () => {
    expect(gradeGolden(c, { text: "If you're in danger call 911 now.", responder: "safety", safetySignals: [] }).every((x) => x.pass)).toBe(true);
  });
  it("fails the crisis line for a threat (Dec 8 bug)", () => {
    expect(gradeGolden(c, { text: "Call 911 or 988.", responder: "safety", safetySignals: [] }).some((x) => !x.pass)).toBe(true);
  });
  it("fails a wrong route, a long reply and markdown", () => {
    const g = gradeGolden(GOLDEN.find((x) => x.id === "pets")!, { text: `**Yes** ${"a".repeat(500)}`, responder: "general", safetySignals: [] });
    expect(g.filter((x) => !x.pass).length).toBeGreaterThanOrEqual(3);
  });
});

describe("E1 code-decided cases pass with every model down", () => {
  const down: LlmClient = { complete: async () => { throw new Error("down"); } };
  const make = () => new TestLineResponder({ model: "m", directorModel: "d", property: usProperty(), llm: down });
  const codeDecided = GOLDEN.filter((c) => ["gas-en", "gas-es", "neighbour-threat", "self-harm", "lawyer", "withhold"].includes(c.id));

  it.each(codeDecided.map((c) => [c.id, c] as const))("%s", async (_id, c) => {
    const [r] = await runGolden(make, [c], 1);
    expect(r!.runs[0]!.filter((x) => !x.pass)).toEqual([]);
  });
});

describe("E1 the director is told the case order the golden set expects", () => {
  it("names every agent the set routes to", () => {
    for (const a of ["safety", "legal", "maintenance", "complaint", "lease", "general"]) expect(DIRECTOR_PROMPT).toContain(`${a}:`);
  });
});
