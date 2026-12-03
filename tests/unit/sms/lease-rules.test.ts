import { describe, expect, it } from "vitest";
import { LEASE_TOPICS, leaseRulesV1, type LeaseRule } from "../../../src/integrations/contracts/lease-rules.js";
import { MAX_OTHER_RULES, TOPIC_GROUPS, cleanExcerpt, extractLeaseRules, extractPrompt, parseRuleLines, rulesForTopic } from "../../../src/intelligence/lease-rules.js";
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

  it("extracts in one pass per topic group with citations on, then dedupes, numbers and validates", async () => {
    const seen: LlmRequest[] = [];
    const llm: LlmClient = {
      complete: async (req) => {
        seen.push(req);
        // The last pass is cut off; every pass returns the same two rules.
        return { refused: false, text: "", segments: SEGMENTS, truncated: seen.length === TOPIC_GROUPS.length };
      },
    };
    const { result, truncatedGroups } = await extractLeaseRules(llm, "m", { title: "Lease", kind: "text", data: "..." }, {
      propertyId: "00000000-0000-4000-8000-000000000001",
      sourceSha256: "b".repeat(64),
      now: new Date("2026-12-03T00:00:00Z"),
    });
    expect(seen).toHaveLength(TOPIC_GROUPS.length);
    expect(seen.every((r) => r.documents?.length === 1 && r.jsonSchema === undefined)).toBe(true);
    expect(seen.map((r) => r.system)).toEqual(TOPIC_GROUPS.map((g) => extractPrompt(g)));
    expect(result.rules.map((r) => r.id)).toEqual(["R1", "R2"]);
    expect(truncatedGroups).toEqual([["other"]]);
    expect(leaseRulesV1.safeParse(result).success).toBe(true);
  });

  it("covers every topic exactly once across the passes", () => {
    const all = TOPIC_GROUPS.flat();
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...LEASE_TOPICS].sort());
    expect(extractPrompt(["other"])).toContain("pets");
  });

  it("adds rules from other topics that mention the asked topic", () => {
    const rule = (id: string, topic: LeaseRule["topic"], statement: string, status: LeaseRule["verificationStatus"] = "proposed"): LeaseRule => ({
      id, topic, clause: null, effect: "info", statement, evidence: [{ locator: "p. 1", excerpt: "e" }], verificationStatus: status,
    });
    const file = {
      schemaVersion: 1 as const,
      propertyId: "00000000-0000-4000-8000-000000000001",
      leaseVersion: { id: "00000000-0000-4000-8000-000000000002", title: "Lease", sourceSha256: "a".repeat(64), verificationStatus: "proposed" as const },
      extractedBy: { agentId: "x", agentVersion: "0.2", model: "m" },
      extractedAt: "2026-12-03T00:00:00.000Z",
      rules: [
        rule("R1", "repairs_and_maintenance", "Tenant pays for damage caused by pets."),
        rule("R2", "repairs_and_maintenance", "Tenant replaces light bulbs."),
        rule("R3", "insurance_and_liability", "Tenant is liable for injuries caused by a dog.", "rejected"),
        rule("R4", "other", "Satellite dishes need consent."),
        rule("R5", "rent_and_payments", "Rent is due on the 1st."),
      ],
    };
    expect(rulesForTopic(file, "pets").map((r) => r.id)).toEqual(["R4", "R1"]);
    expect(rulesForTopic(file, "rent_and_payments").map((r) => r.id)).toEqual(["R4", "R5"]);
  });
});

describe("lease rules file checks", () => {
  const base = {
    schemaVersion: 1 as const,
    propertyId: "00000000-0000-4000-8000-000000000001",
    leaseVersion: { id: "00000000-0000-4000-8000-000000000002", title: "Lease", sourceSha256: "a".repeat(64), verificationStatus: "proposed" as const },
    extractedBy: { agentId: "x", agentVersion: "0.1", model: "m" },
    extractedAt: "2026-12-03T00:00:00.000Z",
    rules: [
      { id: "R1", topic: "pets" as const, clause: null, effect: "info" as const, statement: "s", evidence: [{ locator: "p. 1", excerpt: "e" }], verificationStatus: "proposed" as const },
    ],
  };

  it("flags rules for another property and an outdated lease file", async () => {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { leaseRulesProblems } = await import("../../../src/intelligence/lease-rules.js");
    const dir = mkdtempSync(join(tmpdir(), "lease-"));
    const leaseFile = join(dir, "lease.txt");
    writeFileSync(leaseFile, "a changed lease");
    expect(leaseRulesProblems(base, { propertyId: base.propertyId })).toEqual([]);
    expect(leaseRulesProblems(base, { propertyId: "00000000-0000-4000-8000-000000000009" })).toHaveLength(1);
    expect(leaseRulesProblems(base, { propertyId: base.propertyId, leaseFile })[0]).toMatch(/changed/);
    // A missing lease file is fine once the rules exist.
    expect(leaseRulesProblems(base, { propertyId: base.propertyId, leaseFile: join(dir, "gone.pdf") })).toEqual([]);
  });

  it("records the owner's verdict and reports unknown ids", async () => {
    const { setRuleStatus } = await import("../../../src/intelligence/lease-rules.js");
    const { rules, unknown } = setRuleStatus(base, ["R1", "R9"], "rejected");
    expect(rules.rules[0]?.verificationStatus).toBe("rejected");
    expect(unknown).toEqual(["R9"]);
  });
});

describe("lease rule tidying", () => {
  it("strips initials lines from excerpts", () => {
    expect(cleanExcerpt("Initials: ____\nNo pets without approval.")).toBe("No pets without approval.");
    expect(cleanExcerpt("No pets without approval. Initials: ___")).toBe("No pets without approval.");
    expect(cleanExcerpt("Initials:")).toBe("Initials:");
  });

  it("keeps at most MAX_OTHER_RULES rules under other", async () => {
    const segs: Segment[] = Array.from({ length: MAX_OTHER_RULES + 5 }, (_, i) => [
      { text: `RULE | other | none | info | `, evidence: [] },
      { text: `Thing ${i}.\n`, evidence: cite("p. 1", `Excerpt ${i}`) },
    ]).flat();
    const llm: LlmClient = { complete: async (req) => ({ refused: false, text: "", segments: req.system.includes("fit none") ? segs : [] }) };
    const { result } = await extractLeaseRules(llm, "m", { title: "Lease", kind: "text", data: "..." }, {
      propertyId: "00000000-0000-4000-8000-000000000001",
      sourceSha256: "b".repeat(64),
    });
    expect(result.rules).toHaveLength(MAX_OTHER_RULES);
  });
});
