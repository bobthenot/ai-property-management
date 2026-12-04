import { describe, expect, it } from "vitest";

import { tenancy } from "@/modules/records";
import { extractSyntheticLease } from "../../support/extract-synthetic-lease";
import { runAcceptanceScenario } from "@/preview/owner-journey";

/**
 * First integrated acceptance scenario (synthetic data, no persistence):
 * upload a synthetic lease → confirm extracted terms → establish a tenancy →
 * generate the rent schedule → reconcile a payment → receive a simulated
 * maintenance request → review the owner's required actions.
 */
describe("acceptance scenario: tenancy-first owner journey", () => {
  it("runs end to end on the real modules", async () => {
    // 1. Upload + extract through the gateway pipeline (fake provider).
    const { terms, provenance } = await extractSyntheticLease();
    expect(provenance).toMatchObject({ operation: "extractLeaseTerms", provider: "fake", status: "unverified_proposal", evidenceProblems: [] });
    const evalResult = tenancy.evaluateExtraction({ sourceText: tenancy.NSW_LEASE_TEXT, extracted: terms, gold: tenancy.NSW_LEASE_GOLD });
    expect(evalResult.passed).toBe(true);

    // Nothing is confirmed until the owner acts.
    const untouched = tenancy.buildReview({ documentId: "d", extractedAt: "t", terms });
    expect(tenancy.compileTerms(untouched, "t").ok).toBe(false);

    const s = runAcceptanceScenario(terms);
    if (!s.ok) throw new Error("scenario did not compile");

    // 2–3. Confirmed terms establish the tenancy; persistence steps are flagged for consolidation.
    expect(s.terms.rent.value).toEqual({ amount: { amountMinor: 65000, currency: "AUD" }, frequency: "weekly", dueDay: "monday" });
    expect(s.terms.rent.provenance.source).toBe("extracted_confirmed");
    expect(s.plan.blockers).toEqual([]);
    expect(s.plan.steps.filter((p) => p.availability === "consolidation").map((p) => p.op)).toEqual(["create_tenancy", "add_tenancy_participant", "add_tenancy_participant", "record_lease_version"]);
    expect(tenancy.tenancyStateAt(s.tenancy, "2026-12-03")).toMatchObject({ state: "fixed_term", endsOn: "2027-01-31", daysRemaining: 59 });

    // 4. Rent schedule from confirmed terms.
    expect(s.charges[0]).toMatchObject({ dueOn: "2026-02-01", prorated: true, amount: { amountMinor: 9286 } });
    expect(s.charges.at(-1)).toMatchObject({ dueOn: "2026-11-30", amount: { amountMinor: 65000 } });

    // 5. Bank import and reconciliation: short last payment, duplicate and fee flagged.
    expect(s.imported.issues.map((i) => i.code)).toEqual(["possible_duplicate", "debit_ignored"]);
    expect(s.balance).toMatchObject({ arrearsMinor: 25000, creditMinor: 0, paidTo: "2026-11-29" });

    // 6. Simulated maintenance request becomes a case affecting the whole tenancy.
    expect(s.maintenance).toMatchObject({ repairStatus: "reported", locationCertainty: "reported", affected: [{ tenancyId: "ten-nsw", basis: "whole_premises" }] });

    // 7. Required actions, most urgent first.
    const kinds = s.actions.map((a) => a.kind);
    expect(kinds).toEqual(expect.arrayContaining(["rent_overdue", "maintenance_triage", "dispatch_awaiting_owner", "tenancy_attention", "inbox_new"]));
    // No invented deadline: the bond's receipt date is unknown, so only "no lodgement recorded" is raised.
    expect(kinds).not.toContain("deadline");
    expect(s.actions.find((a) => a.id === "tenancy:ten-nsw:bond_not_recorded")).toBeTruthy();
    expect(s.actions.find((a) => a.kind === "rent_overdue")?.title).toContain("$250.00");
  });
});
