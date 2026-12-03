import { describe, expect, it } from "vitest";

import type { LeaseSection } from "../../../src/integrations/contracts/lease-sections.js";
import { LEASE_NOT_FOUND, leaseAgent, type AgentDeps } from "../../../src/intelligence/agents.js";
import { parseSectionLines, sectionsForTopic } from "../../../src/intelligence/lease-sections.js";
import type { LlmClient, LlmRequest, Segment } from "../../../src/intelligence/llm.js";
import { loadPropertyContext } from "../../../src/intelligence/property-context.js";

const cite = (locator: string, excerpt: string) => [{ document: "Lease", locator, excerpt }];

describe("lease sections", () => {
  it("keeps cited sections with verbatim text and known topics, drops uncited ones", () => {
    const segments: Segment[] = [
      { text: "SECTION | Clause 7 | Pets | pets, repairs_and_maintenance, flying | ", evidence: [] },
      { text: "No animals without consent.", evidence: cite("p. 3", "No animals shall be kept without written consent.") },
      { text: " ", evidence: cite("p. 4", "Tenant pays for pet damage.") },
      { text: "\nSECTION | none | Smoking | smoking | No smoking.\n", evidence: [] },
      { text: "SECTION | Clause 2 | Rent | rent_and_payments | ", evidence: [] },
      { text: "Rent is due on the 1st.", evidence: cite("p. 1", "Rent is payable on the first day.") },
    ];
    const { sections, skipped } = parseSectionLines(segments);
    expect(sections).toEqual([
      {
        key: "S1",
        clause: "Clause 7",
        heading: "Pets",
        topics: ["pets", "repairs_and_maintenance"],
        text: "No animals shall be kept without written consent.\nTenant pays for pet damage.",
        locators: ["p. 3", "p. 4"],
      },
      { key: "S2", clause: "Clause 2", heading: "Rent", topics: ["rent_and_payments"], text: "Rent is payable on the first day.", locators: ["p. 1"] },
    ]);
    expect(skipped).toHaveLength(1);
    expect(sectionsForTopic(sections, "pets").map((s) => s.key)).toEqual(["S1"]);
  });

  it("the lease agent sees only the asked topic's sections and must cite one", async () => {
    const sections: LeaseSection[] = [
      { key: "S1", clause: "Clause 7", heading: "Pets", topics: ["pets"], text: "No animals without written consent.", locators: ["p. 3"] },
      { key: "S2", clause: "Clause 2", heading: "Rent", topics: ["rent_and_payments"], text: "RENT SECRET TEXT", locators: ["p. 1"] },
    ];
    const seen: LlmRequest[] = [];
    let answer = { reply: "Pets need the landlord's written consent (Clause 7).", rule_ids: [], section_ids: ["S1"] };
    const llm: LlmClient = { complete: async (req) => (seen.push(req), { refused: false, text: JSON.stringify(answer) }) };
    const deps: AgentDeps = {
      llm,
      model: "m",
      property: loadPropertyContext("tests/fixtures/integrations/property-context.co-living.v1.json"),
      leaseSections: sections,
    };
    const reply = await leaseAgent(deps, [{ role: "user", content: "can I get a cat?" }], "pets");
    expect(reply.text).toContain("Clause 7");
    expect(reply.sectionIds).toEqual(["S1"]);
    expect(reply.evidence?.[0]).toMatchObject({ locator: "p. 3" });
    expect(seen[0]?.system).toContain("No animals without written consent.");
    expect(seen[0]?.system).not.toContain("RENT SECRET TEXT");

    answer = { reply: "Sure, cats are fine.", rule_ids: [], section_ids: [] };
    expect((await leaseAgent(deps, [{ role: "user", content: "can I get a cat?" }], "pets")).text).toBe(LEASE_NOT_FOUND);
    expect((await leaseAgent(deps, [{ role: "user", content: "parking?" }], "parking_and_storage")).text).toBe(LEASE_NOT_FOUND);
    expect(seen).toHaveLength(2);
  });
});
