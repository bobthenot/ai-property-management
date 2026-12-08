import { describe, expect, it } from "vitest";

import {
  checkDecision,
  checkSummary,
  evaluate,
  factsRead,
  isProtectedFactName,
  redactFacts,
  starterCriteria,
  validateCriteria,
  type CriteriaSet,
  type Facts,
} from "@/modules/screening";

const c = (v: Facts[string]["value"]) => ({ value: v, status: "confirmed" as const });
const full: Facts = {
  household_monthly_income: c(3000),
  monthly_rent: c(1000),
  positive_references: c(1),
  eviction_order_dates: c([]),
  occupants: c(2),
};

describe("criteria validation", () => {
  it("accepts the starter set", () => {
    expect(validateCriteria(starterCriteria())).toEqual([]);
  });

  it("refuses custom facts that are protected attributes or proxies", () => {
    for (const fact of ["applicant_age", "nationality", "has_children", "marital_status", "religion", "receives_benefits", "first_name", "postcode", "disability"]) {
      expect(isProtectedFactName(fact), fact).toBe(true);
      const set: CriteriaSet = { ...starterCriteria(), criteria: [{ key: "x", label: "x", kind: "fact_yes_no", fact, passIf: true, onFail: "deny" }] };
      expect(validateCriteria(set).some((p) => p.problem.includes("protected"))).toBe(true);
    }
  });

  it("allows ordinary landlord-specific facts", () => {
    for (const fact of ["has_pet", "smoker", "employed_months", "parking_spaces_needed", "deposit_available"]) expect(isProtectedFactName(fact), fact).toBe(false);
  });

  it("needs conditions on offer when a criterion fails with conditions", () => {
    const set = { ...starterCriteria(), conditions: [] };
    expect(validateCriteria(set).some((p) => p.problem.includes("no conditions"))).toBe(true);
  });

  it("rejects duplicate keys and out-of-range numbers", () => {
    const set: CriteriaSet = {
      ...starterCriteria(),
      criteria: [
        { key: "a", label: "a", kind: "income_multiple", multiple: 0, onFail: "deny" },
        { key: "a", label: "b", kind: "max_occupants", max: 0, onFail: "deny" },
      ],
    };
    const problems = validateCriteria(set).map((p) => p.problem);
    expect(problems).toContain("Duplicate key.");
    expect(problems.some((p) => p.includes("Income multiple"))).toBe(true);
    expect(problems.some((p) => p.includes("Occupants"))).toBe(true);
  });
});

describe("rules engine", () => {
  const set = starterCriteria();

  it("approves when everything passes, exactly at the boundary", () => {
    const e = evaluate(set, full, "2026-12-08");
    expect(e.results.every((r) => r.result === "pass")).toBe(true);
    expect(e.recommendation).toBe("approve");
  });

  it("is deterministic and ignores facts the set does not read", () => {
    const noisy: Facts = { ...full, applicant_name: c(true), nationality: c(true) };
    expect(evaluate(set, noisy, "2026-12-08")).toEqual(evaluate(set, full, "2026-12-08"));
    expect(Object.keys(redactFacts(set, noisy)).sort()).toEqual(factsRead(set));
  });

  it("income just below the multiple fails with conditions", () => {
    const e = evaluate(set, { ...full, household_monthly_income: c(2999.99) }, "2026-12-08");
    expect(e.results.find((r) => r.key === "income")?.result).toBe("fail");
    expect(e.recommendation).toBe("approve_with_conditions");
  });

  it("a draft fact counts as missing and holds for review", () => {
    const e = evaluate(set, { ...full, monthly_rent: { value: 1000, status: "draft" } }, "2026-12-08");
    expect(e.results.find((r) => r.key === "income")?.result).toBe("needs_review");
    expect(e.recommendation).toBe("hold");
  });

  it("eviction lookback counts only orders inside the window", () => {
    expect(evaluate(set, { ...full, eviction_order_dates: c(["2021-12-08"]) }, "2026-12-08").results.find((r) => r.key === "evictions")?.result).toBe("pass");
    const e = evaluate(set, { ...full, eviction_order_dates: c(["2022-01-01"]) }, "2026-12-08");
    expect(e.results.find((r) => r.key === "evictions")?.result).toBe("fail");
    expect(e.recommendation).toBe("hold");
  });

  it("a deny criterion failing recommends deny", () => {
    expect(evaluate(set, { ...full, occupants: c(3) }, "2026-12-08").recommendation).toBe("deny");
  });

  it("custom number and yes/no criteria", () => {
    const custom: CriteriaSet = {
      requiredDocuments: [],
      conditions: [],
      criteria: [
        { key: "no_smoking", label: "Non-smoker", kind: "fact_yes_no", fact: "smoker", passIf: false, onFail: "deny" },
        { key: "employment", label: "6+ months in current job", kind: "fact_number", fact: "employed_months", op: ">=", value: 6, onFail: "review" },
      ],
    };
    const e = evaluate(custom, { smoker: c(false), employed_months: c(6) }, "2026-12-08");
    expect(e.recommendation).toBe("approve");
    expect(evaluate(custom, { smoker: c(true), employed_months: c(12) }, "2026-12-08").recommendation).toBe("deny");
  });
});

describe("owner decision rules", () => {
  const set = starterCriteria();
  const ctx = { offeredConditions: ["guarantor" as const], accommodationOpen: false };

  it("blocks denying someone who passed everything without a non-screening reason", () => {
    const e = evaluate(set, full, "2026-12-08");
    expect(checkDecision(e, { outcome: "deny", reasonKeys: [] }, ctx)).toEqual({ ok: false, error: "denial_needs_failed_criterion" });
    expect(checkDecision(e, { outcome: "deny", reasonKeys: ["income"] }, ctx)).toEqual({ ok: false, error: "reason_not_a_failed_criterion" });
    expect(checkDecision(e, { outcome: "deny", reasonKeys: [], nonScreeningReason: "home_no_longer_available" }, ctx)).toEqual({ ok: true, departure: false });
  });

  it("allows the recommended outcome without a reason", () => {
    expect(checkDecision(evaluate(set, full, "2026-12-08"), { outcome: "approve", reasonKeys: [] }, ctx)).toEqual({ ok: true, departure: false });
  });

  it("conditions must come from the menu", () => {
    const e = evaluate(set, { ...full, household_monthly_income: c(2000) }, "2026-12-08");
    expect(checkDecision(e, { outcome: "approve_with_conditions", reasonKeys: ["income"], conditions: ["extra_deposit"] }, ctx)).toEqual({ ok: false, error: "condition_not_offered" });
    expect(checkDecision(e, { outcome: "approve_with_conditions", reasonKeys: ["income"], conditions: ["guarantor"] }, ctx)).toEqual({ ok: true, departure: false });
  });

  it("a departure needs a written reason", () => {
    const e = evaluate(set, { ...full, household_monthly_income: c(2000) }, "2026-12-08");
    expect(checkDecision(e, { outcome: "deny", reasonKeys: ["income"] }, ctx)).toEqual({ ok: false, error: "departure_reason_required" });
    expect(checkDecision(e, { outcome: "deny", reasonKeys: ["income"], departureReason: "Income is far below the rule and no guarantor." }, ctx)).toEqual({ ok: true, departure: true });
  });

  it("missing facts must be confirmed first", () => {
    const e = evaluate(set, { ...full, occupants: { value: 2, status: "draft" } }, "2026-12-08");
    expect(checkDecision(e, { outcome: "approve", reasonKeys: [], departureReason: "Looks fine to me overall." }, ctx)).toEqual({ ok: false, error: "facts_need_review" });
  });

  it("nothing is decided while an accommodation request is open", () => {
    expect(checkDecision(evaluate(set, full, "2026-12-08"), { outcome: "approve", reasonKeys: [] }, { ...ctx, accommodationOpen: true })).toEqual({ ok: false, error: "accommodation_request_open" });
  });
});

describe("packet summary check", () => {
  const set = starterCriteria();
  const e = evaluate(set, { ...full, household_monthly_income: c(2400) }, "2026-12-08");

  it("accepts a summary that restates the engine", () => {
    expect(checkSummary("Household income is 2,400 a month against rent of 1,000, under the 3 times rule. Other criteria pass.", e, [3])).toEqual([]);
  });

  it("drops a summary with a made-up number, a verdict or a judgement", () => {
    expect(checkSummary("Income is 2,500 a month.", e, [3]).length).toBe(1);
    expect(checkSummary("I recommend you deny this one.", e, [3]).length).toBe(1);
    expect(checkSummary("A risky applicant.", e, [3]).length).toBe(1);
  });
});
