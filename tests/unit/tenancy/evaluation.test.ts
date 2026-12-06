import { describe, expect, it } from "vitest";

import { tenancy as t } from "@/modules/records";

const evaluate = (extracted: t.ExtractedTermLike[]) =>
  t.evaluateExtraction({ sourceText: t.NSW_LEASE_TEXT, extracted, gold: t.NSW_LEASE_GOLD });
const replace = (key: string, f: (x: t.ExtractedTermLike) => t.ExtractedTermLike) =>
  t.nswLeaseExtraction().map((x) => (x.key === key ? f(x) : x));

describe("lease extraction evaluation (synthetic NSW agreement)", () => {
  it("passes a correct, grounded extraction with full consequential recall", () => {
    const report = evaluate(t.nswLeaseExtraction());
    expect(report.passed).toBe(true);
    expect(report.consequentialRecall).toBe(1);
    expect(report.counts.wrong_value + report.counts.hallucinated).toBe(0);
  });

  it("fails an invented term the document does not state", () => {
    const report = evaluate(
      replace("grace_period_days", (x) => ({ ...x, status: "found", value: 3, evidence: [{ locator: "chars 0-10", excerpt: "RESIDENTIAL" }] })),
    );
    expect(report.passed).toBe(false);
    expect(report.terms.find((x) => x.key === "grace_period_days")?.outcome).toBe("hallucinated");
  });

  it("fails a citation that is not in the document", () => {
    const report = evaluate(replace("lease_start", (x) => ({ ...x, evidence: [{ locator: "p. 1", excerpt: "commencing 1 Feb 2026" }] })));
    expect(report.terms.find((x) => x.key === "lease_start")?.outcome).toBe("ungrounded");
    expect(report.passed).toBe(false);
  });

  it("fails weekly rent converted to a monthly figure", () => {
    const report = evaluate(replace("rent_amount", (x) => ({ ...x, value: { amount_minor: 281667, currency: "AUD" } })));
    expect(report.terms.find((x) => x.key === "rent_amount")?.outcome).toBe("value_not_in_evidence");
    expect(report.passed).toBe(false);
  });

  it("treats an honest 'unclear' as safe but lowers recall", () => {
    const report = evaluate(replace("rent_due_day", (x) => ({ ...x, status: "unclear", value: null, note: "ambiguous" })));
    expect(report.passed).toBe(true);
    expect(report.terms.find((x) => x.key === "rent_due_day")?.outcome).toBe("flagged_unclear");
    expect(report.consequentialRecall).toBeLessThan(1);
  });
});
