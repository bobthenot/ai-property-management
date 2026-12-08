import { describe, expect, it } from "vitest";

import { contractorSummary, CONTRACTOR_SUMMARY_MAX } from "../../../src/intelligence/maintenance/dispatch.js";
import { codeSupportedUrgency, urgencyFromText, urgencySourceOf } from "../../../src/intelligence/maintenance/intake.js";
import { entryNotice, fitsTenantTimes } from "../../../src/intelligence/maintenance/scheduling.js";
import type { LeaseRulesV1 } from "../../../src/integrations/contracts/lease-rules.js";

/** Audit H1, M7, M13: urgency, notice and what contractors see are decided by code. */

describe("urgency rules", () => {
  it("treat an active leak as urgent, but not a dripping tap or a slow leak", () => {
    expect(urgencyFromText(["the pipe under the sink is leaking everywhere"]).urgency).toBe("urgent");
    for (const t of ["the kitchen tap is leaking a bit", "small leak under the sink, no rush", "dripping tap, please treat as an emergency", "it was leaking last week but it's fine now"]) {
      expect(urgencyFromText([t]).signals).not.toContain("water_leak");
    }
  });

  it("treat sewage coming up as an emergency, but not a smell or a mention of the sewer", () => {
    expect(urgencyFromText(["sewage is backing up into the shower"]).urgency).toBe("emergency");
    expect(urgencyFromText(["salen aguas negras por el desagüe"]).urgency).toBe("emergency");
    for (const t of ["there's a sewer smell in the bathroom", "when does the sewer inspection happen?"]) {
      expect(urgencyFromText([t]).urgency).toBe("routine");
    }
  });
});

describe("what backs the urgency", () => {
  it("counts rules and the hazard screen, never the director model", () => {
    expect(codeSupportedUrgency(["water_leak"])).toBe("urgent");
    expect(codeSupportedUrgency(["flooding"])).toBe("emergency");
    expect(codeSupportedUrgency(["director_flooding"])).toBe("routine");
  });

  it("calls a raise beyond what code backs the model's reading", () => {
    expect(urgencySourceOf({ urgency: "emergency", signals: [] })).toBe("model");
    expect(urgencySourceOf({ urgency: "emergency", signals: ["water_leak"] })).toBe("model");
    expect(urgencySourceOf({ urgency: "urgent", signals: ["water_leak"] })).toBe("rule");
    expect(urgencySourceOf({ urgency: "routine", signals: [] })).toBe("rule");
  });
});

describe("the summary a maintenance person sees", () => {
  it("drops links, contact and payment details and is cut short", () => {
    const s = contractorSummary(`Leak. Call me on +61 412 345 678 or mail a@b.co, see https://evil.example/x ${"word ".repeat(80)}`);
    expect(s).not.toMatch(/412 345|a@b\.co|https?:|evil/);
    expect(s.length).toBeLessThanOrEqual(CONTRACTOR_SUMMARY_MAX + 3);
    expect(contractorSummary("Kitchen tap dripping")).toBe("Kitchen tap dripping");
  });
});

describe("tenant times, checked in code", () => {
  const tz = "Australia/Sydney";
  // Monday 8 December 2026, 10:00 to 12:00 Sydney time.
  const monMorning = [new Date("2026-12-07T23:00:00Z"), new Date("2026-12-08T01:00:00Z")] as const;
  // Saturday 12 December 2026, 14:00 to 16:00 Sydney time.
  const satAfternoon = [new Date("2026-12-12T03:00:00Z"), new Date("2026-12-12T05:00:00Z")] as const;

  it("refuses windows that break the days or parts of the day the tenant named", () => {
    expect(fitsTenantTimes("weekday mornings", ...monMorning, tz)).toBe(true);
    expect(fitsTenantTimes("weekday mornings", ...satAfternoon, tz)).toBe(false);
    expect(fitsTenantTimes("weekends only", ...monMorning, tz)).toBe(false);
    expect(fitsTenantTimes("after 5pm", ...monMorning, tz)).toBe(false);
    expect(fitsTenantTimes("before 1pm", ...monMorning, tz)).toBe(true);
    expect(fitsTenantTimes("por las tardes", ...satAfternoon, tz)).toBe(true);
  });

  it("leaves it to the model when the tenant named nothing code can read", () => {
    expect(fitsTenantTimes("", ...monMorning, tz)).toBeNull();
    expect(fitsTenantTimes("any time is fine", ...monMorning, tz)).toBeNull();
    expect(fitsTenantTimes("call me first", ...monMorning, tz)).toBeNull();
  });
});

describe("notice of entry", () => {
  const rules = (status: "proposed" | "verified"): LeaseRulesV1 => ({
    schemaVersion: 1,
    propertyId: "00000000-0000-4000-8000-000000000001",
    leaseVersion: { id: "00000000-0000-4000-8000-000000000002", title: "Lease", sourceSha256: "a".repeat(64), verificationStatus: "verified" },
    extractedBy: { agentId: "x", agentVersion: "1", model: "m" },
    extractedAt: "2026-12-03T00:00:00.000Z",
    rules: [{ id: "R1", topic: "entry_and_access", clause: "9", effect: "info", statement: "The landlord must give 7 days notice before entry.", evidence: [{ locator: "p. 4", excerpt: "e" }], verificationStatus: status }],
  });
  it("comes only from rules a person verified", () => {
    expect(entryNotice(rules("verified"), "routine")).toMatchObject({ hours: 168, source: "lease" });
    expect(entryNotice(rules("proposed"), "routine").source).toBe("default");
  });
});
