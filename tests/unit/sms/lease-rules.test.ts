import { describe, expect, it } from "vitest";
import { leaseRulesV1 } from "../../../src/integrations/contracts/lease-rules.js";
import { EXTRACT_PROMPT, extractLeaseRules, parseRuleLines } from "../../../src/intelligence/lease-rules.js";
import type { LlmClient, LlmRequest, Segment } from "../../../src/intelligence/llm.js";

const cite = (locator: string, excerpt: string) => [{ document: "Lease", locator, excerpt }];

// How the API returns cited output: uncited prefixes, cited statements, newlines in between.
const SEGMENTS: Segment[] = [
  { text: "RULE | pets | Clause 7 | needs_consent | ", evidence: [] },
  { text: "No pets without the landlord's written consent.", evidence: cite("p. 3", "No animals shall be kept without written consent of Landlord.") },
  { text: "\nRULE | rent_and_payments | Section 2 | info | ", evidence: [] },
  { text: "Rent is $2,400 a month, due on the 1st.", evidence: cite("p. 1", "Tenant shall pay $2,400 per month on the first day.") },
  { text: "\nRULE | smoking | none | not_allowed | No smoking anywhere.\n", evidence: [] },
  { text: "RULE | flying | Clause 9 | allowed | Drones are fine.", evidence: cite("p. 9", "x") },
];

describe("lease rules", () => {
  it("keeps cited rules with their page and verbatim excerpt", () => {
    const { rules, skipped } = parseRuleLines(SEGMENTS);
    expect(rules).toEqual([
      expect.objectContaining({ topic: "pets", clause: "Clause 7", effect: "needs_consent", evidence: [{ locator: "p. 3", excerpt: "No animals shall be kept without written consent of Landlord." }], verificationStatus: "proposed" }),
      expect.objectContaining({ topic: "rent_and_payments", clause: "Section 2", effect: "info", statement: "Rent is $2,400 a month, due on the 1st." }),
    ]);
    // Uncited (smoking) and unknown topic (flying) are dropped.
    expect(skipped).toHaveLength(2);
  });

  it("extracts with citations on, then numbers and validates the rules", async () => {
    let seen: LlmRequest | undefined;
    const llm: LlmClient = {
      complete: async (req) => {
        seen = req;
        return { refused: false, text: "", evidence: SEGMENTS.flatMap((s) => s.evidence), segments: SEGMENTS };
      },
    };
    const { result } = await extractLeaseRules(llm, "m", { title: "Lease", kind: "text", data: "..." }, {
      propertyId: "00000000-0000-4000-8000-000000000001",
      sourceSha256: "b".repeat(64),
      now: new Date("2026-12-03T00:00:00Z"),
    });
    expect(seen?.documents).toHaveLength(1);
    expect(seen?.jsonSchema).toBeUndefined();
    expect(seen?.system).toBe(EXTRACT_PROMPT);
    expect(result.rules.map((r) => r.id)).toEqual(["R1", "R2"]);
    expect(leaseRulesV1.safeParse(result).success).toBe(true);
  });
});
