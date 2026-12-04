import { describe, expect, it } from "vitest";

import { tenancy as t } from "@/modules/records";

const NOW = "2026-12-03T09:00:00Z";
const nswReview = () => t.buildReview({ documentId: "doc-nsw", extractedAt: NOW, terms: t.nswLeaseExtraction() });
const ctx = (over: Partial<t.OnboardingContext> = {}): t.OnboardingContext => ({
  workspaceId: "ws",
  jurisdictionCode: "AU-NSW",
  timezone: "Australia/Sydney",
  currency: "AUD",
  sourceDocumentId: "doc-nsw",
  existingProperties: [],
  ...over,
});

describe("review never confirms on the owner's behalf", () => {
  it("starts every term pending and lists found-but-unconfirmed essentials as missing", () => {
    const review = nswReview();
    expect(review.items.every((i) => i.decision.kind === "pending")).toBe(true);
    const compiled = t.compileTerms(review, NOW);
    expect(compiled.ok).toBe(false);
    if (!compiled.ok) {
      expect(compiled.missing.filter((m) => m.need === "essential").map((m) => m.reason)).toEqual(Array(8).fill("awaiting_confirmation"));
    }
  });

  it("uses only the terms the owner confirmed", () => {
    let review = nswReview();
    for (const key of ["tenant_names", "premises_address", "term_type", "lease_start", "lease_end", "rent_amount", "rent_frequency"]) {
      const r = t.decide(review, key, { kind: "confirmed" });
      if (!r.ok) throw new Error(r.error);
      review = r.review;
    }
    const compiled = t.compileTerms(review, NOW);
    expect(compiled.ok).toBe(false);
    if (!compiled.ok) expect(compiled.missing.map((m) => m.key)).toContain("rent_due_day");
  });

  it("compiles confirmed terms with provenance and evidence", () => {
    const compiled = t.compileTerms(t.confirmAllFound(nswReview()), NOW);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.terms.rent.value).toEqual({ amount: { amountMinor: 65000, currency: "AUD" }, frequency: "weekly", dueDay: "monday" });
    expect(compiled.terms.rent.provenance.source).toBe("extracted_confirmed");
    expect(compiled.terms.rent.provenance.evidence[0]?.excerpt).toContain("$650.00 per week");
    expect(compiled.terms.endOn?.value).toBe("2027-01-31");
    expect(compiled.missingRecommended).toEqual([]);
  });
});

describe("owner decisions", () => {
  it("requires a reason to change an extracted value, and validates it", () => {
    const review = nswReview();
    expect(t.decide(review, "rent_amount", { kind: "edited", value: { amount_minor: 66000, currency: "AUD" }, reason: "" })).toMatchObject({ ok: false, error: "reason_required" });
    expect(t.decide(review, "rent_amount", { kind: "edited", value: { amount_minor: -1, currency: "AUD" }, reason: "typo" })).toMatchObject({ ok: false, error: "invalid_value" });
    const ok = t.decide(review, "rent_amount", { kind: "edited", value: { amount_minor: 66000, currency: "AUD" }, reason: "Rent increased by signed variation" });
    expect(ok.ok).toBe(true);
  });

  it("does not allow an essential term to be waived", () => {
    expect(t.decide(nswReview(), "rent_amount", { kind: "not_applicable" })).toMatchObject({ ok: false, error: "essential_cannot_be_not_applicable" });
    expect(t.decide(nswReview(), "managing_agent", { kind: "not_applicable" }).ok).toBe(true);
  });

  it("cannot confirm a term the document does not state", () => {
    expect(t.decide(nswReview(), "grace_period_days", { kind: "confirmed" })).toMatchObject({ ok: false, error: "nothing_to_confirm" });
  });

  it("lets the owner enter a value the document left unclear, recorded as owner-entered", () => {
    const terms = t.nswLeaseExtraction().map((x) => (x.key === "rent_due_day" ? { ...x, status: "unclear" as const, value: null, note: "two different days stated" } : x));
    let review = t.confirmAllFound(t.buildReview({ documentId: "doc", extractedAt: NOW, terms }));
    expect(t.missingTerms(review)).toEqual([expect.objectContaining({ key: "rent_due_day", reason: "unclear_in_document" })]);
    const r = t.decide(review, "rent_due_day", { kind: "entered", value: "tuesday" });
    if (!r.ok) throw new Error(r.error);
    review = r.review;
    const compiled = t.compileTerms(review, NOW);
    expect(compiled.ok && compiled.terms.rent.value.dueDay).toBe("tuesday");
    expect(compiled.ok && compiled.terms.rent.provenance.source).toBe("owner_entered");
  });

  it("onboards a periodic co-living room agreement without any room inventory", () => {
    const review = t.confirmAllFound(t.buildReview({ documentId: "doc-room", extractedAt: NOW, terms: t.coLivingRoomExtraction() }));
    const compiled = t.compileTerms(review, NOW);
    expect(compiled.ok).toBe(true);
    if (compiled.ok) {
      expect(compiled.terms.termType.value).toBe("periodic");
      expect(compiled.terms.endOn).toBeNull();
      expect(compiled.terms.rent.value).toMatchObject({ frequency: "monthly", dueDay: 1, amount: { currency: "EUR" } });
    }
  });
});

describe("onboarding plan", () => {
  const terms = () => {
    const c = t.compileTerms(t.confirmAllFound(nswReview()), NOW);
    if (!c.ok) throw new Error("setup");
    return c.terms;
  };

  it("needs the owner's jurisdiction, time zone and currency for a new property", () => {
    const plan = t.planOnboarding(terms(), ctx({ jurisdictionCode: null, timezone: null, currency: null }));
    expect(plan.blockers).toEqual(["jurisdiction_required", "timezone_required", "currency_required"]);
  });

  it("creates property, parties and tenancy, marking which steps need consolidation", () => {
    const plan = t.planOnboarding(terms(), ctx());
    expect(plan.blockers).toEqual([]);
    expect(plan.steps.map((s) => s.op)).toEqual([
      "create_property",
      "create_party",
      "link_property_party",
      "create_tenancy",
      "create_party",
      "add_tenancy_participant",
      "create_party",
      "add_tenancy_participant",
      "record_lease_version",
    ]);
    expect(plan.steps.filter((s) => s.availability === "consolidation").map((s) => s.op)).toEqual([
      "create_tenancy",
      "add_tenancy_participant",
      "add_tenancy_participant",
      "record_lease_version",
    ]);
  });

  it("reuses an existing property with the same address and flags a currency mismatch", () => {
    const existing = { id: "prop-1", label: "Example Lane", addressLine1: "14 Example Lane", locality: "Sampleton", jurisdictionCode: "AU-NSW", currency: "AUD" };
    const plan = t.planOnboarding(terms(), ctx({ existingProperties: [existing] }));
    expect(plan.matchedPropertyId).toBe("prop-1");
    expect(plan.steps[0]).toMatchObject({ op: "use_existing_property" });
    expect(t.planOnboarding(terms(), ctx({ existingProperties: [{ ...existing, currency: "EUR" }] })).blockers).toEqual(["currency_mismatch"]);
  });
});
