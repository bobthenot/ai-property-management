import { describe, expect, it } from "vitest";

import {
  coLivingCaseContext,
  decideQuote,
  expenseForApprovedQuote,
  intakeReport,
  recordDispatchStatus,
  recordQuote,
  requiredActions,
  setRepairStatus,
  setResponsibility,
  simulatedReport,
  triage,
  wholeHouseCaseContext,
  type IntakeOutcome,
  type MaintenanceCase,
} from "@/modules/cases";

const ctx = coLivingCaseContext();
const opened = (o: IntakeOutcome): MaintenanceCase => {
  if (o.kind === "already_recorded") throw new Error("expected a case");
  return o.case;
};
const must = <T extends { ok: boolean }>(r: T) => {
  if (!r.ok) throw new Error(`refused: ${JSON.stringify(r)}`);
  return r as Extract<T, { ok: true }>;
};
const fridge = (id: string, by: string, extra = {}) =>
  simulatedReport({ id, summary: "Fridge in the shared kitchen is not cooling", reportedByTenancyId: by, reportedSpaceIds: ["kitchen"], reportedAssetIds: ["asset-fridge"], ...extra });

describe("maintenance scenarios (synthetic)", () => {
  it("1. a broken fridge in the shared kitchen affects every tenancy with kitchen access", () => {
    const c = opened(intakeReport({ ctx, existing: [], report: fridge("r1", "ten-a"), category: "appliance", caseId: "case-1" }));
    expect(c.affected).toEqual([
      { tenancyId: "ten-a", basis: "shared_space" },
      { tenancyId: "ten-b", basis: "shared_space" },
      { tenancyId: "ten-c", basis: "shared_space" },
    ]);
    expect(c.responsibility).toEqual({ status: "not_assessed" });
    expect(c.urgency).toBe("routine");
  });

  it("2. a leak in a private bathroom inside Room A affects only Room A's agreement", () => {
    const c = opened(
      intakeReport({ ctx, existing: [], report: simulatedReport({ id: "r2", summary: "Water leaking under the basin", reportedByTenancyId: "ten-a", reportedSpaceIds: ["bath-a"] }), category: "plumbing", caseId: "case-2" }),
    );
    expect(c.affected).toEqual([{ tenancyId: "ten-a", basis: "exclusive_space" }]);
    // A whole-house lease with no room-level rights: the tenancy is affected as a whole.
    const house = opened(intakeReport({ ctx: wholeHouseCaseContext(), existing: [], report: simulatedReport({ id: "r2b", summary: "Leak", reportedSpaceIds: ["bathroom"] }), category: "plumbing", caseId: "case-2b" }));
    expect(house.affected).toEqual([{ tenancyId: "ten-nsw", basis: "whole_premises" }]);
  });

  it("3. an uncertain source is not guessed: location unknown until the owner confirms it", () => {
    const c = opened(intakeReport({ ctx, existing: [], report: simulatedReport({ id: "r3", summary: "Damp patch on a ceiling", reportedByTenancyId: "ten-b", reportedSpaceIds: ["attic-unknown"] }), category: "structure", caseId: "case-3" }));
    expect(c.locationCertainty).toBe("unknown");
    expect(c.spaceIds).toEqual([]);
    expect(c.affected).toEqual([{ tenancyId: "ten-b", basis: "location_unknown" }]);
    expect(requiredActions({ today: "2026-12-03", cases: [c] }).map((a) => a.kind)).toEqual(["maintenance_location_unknown"]);
    expect(triage(c, { ctx, at: "2026-12-03T10:00:00Z", spaceIds: ["nowhere"], assetIds: [], urgency: "routine" })).toEqual({ ok: false, error: "unknown_space" });
    const t = must(triage(c, { ctx, at: "2026-12-03T10:00:00Z", spaceIds: ["bath-shared"], assetIds: [], urgency: "urgent" })).case;
    expect(t).toMatchObject({ locationCertainty: "confirmed", repairStatus: "triaged" });
    expect(t.affected.map((a) => [a.tenancyId, a.basis])).toEqual([
      ["ten-b", "shared_space"],
      ["ten-c", "shared_space"],
    ]);
  });

  it("4. several tenants reporting the same problem join one case", () => {
    const first = opened(intakeReport({ ctx, existing: [], report: fridge("r4a", "ten-a"), category: "appliance", caseId: "case-4" }));
    const second = intakeReport({ ctx, existing: [first], report: fridge("r4b", "ten-c", { receivedAt: "2026-12-03T09:00:00Z" }), category: "appliance", caseId: "case-unused" });
    expect(second.kind).toBe("linked_to_existing");
    const c = opened(second);
    expect(c.id).toBe("case-4");
    expect(c.reports.map((r) => r.reportedByTenancyId)).toEqual(["ten-a", "ten-c"]);
    // A different kind of problem in the same room is a separate case.
    const other = intakeReport({ ctx, existing: [c], report: simulatedReport({ id: "r4c", summary: "Light flickers", reportedSpaceIds: ["kitchen"] }), category: "electrical", caseId: "case-4c" });
    expect(other.kind).toBe("opened");
  });

  it("5. a completed repair with disputed liability: repair and responsibility move independently", () => {
    let c = opened(intakeReport({ ctx, existing: [], report: simulatedReport({ id: "r5", summary: "Window latch broken", reportedByTenancyId: "ten-b", reportedSpaceIds: ["room-b"] }), category: "structure", caseId: "case-5" }));
    c = must(triage(c, { ctx, at: "2026-12-03T09:00:00Z", spaceIds: ["room-b"], assetIds: [], urgency: "routine" })).case;
    c = must(recordQuote(c, { id: "q1", contractorPartyId: "party-glazier", contractorName: "Fictional Glazing Co", amount: { amountMinor: 22000, currency: "AUD" }, scope: "Replace latch", receivedOn: "2026-12-03", validUntil: "2026-12-31", documentId: null }, "2026-12-03")).case;
    c = must(decideQuote(c, { quoteId: "q1", decision: "approve", on: "2026-12-04", note: "", confirmedByOwner: true })).case;
    c = must(setRepairStatus(c, "completed", { at: "2026-12-06", completedOn: "2026-12-06" })).case;
    // An agent may only propose responsibility.
    expect(setResponsibility(c, { status: "agreed", party: "tenant", agreedOn: "2026-12-06", note: "" }, { at: "2026-12-06", actor: "agent" })).toEqual({ ok: false, error: "owner_confirmation_required" });
    c = must(setResponsibility(c, { status: "disputed", claimed: "tenant", disputedBy: "tenant", since: "2026-12-07", note: "Tenant says the latch was already loose." }, { at: "2026-12-07", actor: "owner" })).case;
    expect(c.repairStatus).toBe("completed");
    const exp = expenseForApprovedQuote(c, { expenseId: "e1", quoteId: "q1", incurredOn: "2026-12-06", paidOn: "2026-12-08", invoiceDocumentId: null });
    if (!exp.ok) throw new Error("expense");
    expect(exp.expense).toMatchObject({ status: "disputed", maintenanceCaseId: "case-5", amount: { amountMinor: 22000 } });
    c = must(setRepairStatus(exp.case, "closed", { at: "2026-12-08" })).case;
    expect(requiredActions({ today: "2026-12-08", cases: [c] }).map((a) => a.kind)).toEqual(["responsibility_disputed"]);
  });

  it("6. a redelivered event is recorded once", () => {
    const report = simulatedReport({ id: "r6", summary: "Oven not heating", source: { kind: "maintenance_request", requestId: "11111111-1111-4111-8111-111111111111" }, reportedSpaceIds: ["kitchen"] });
    const c = opened(intakeReport({ ctx, existing: [], report, category: "appliance", caseId: "case-6" }));
    const again = intakeReport({ ctx, existing: [c], report: { ...report, id: "r6-retry" }, category: "appliance", caseId: "case-6b" });
    expect(again).toEqual({ kind: "already_recorded", caseId: "case-6" });
  });

  it("7. contacting a contractor needs the owner's explicit approval, and nothing is sent here", () => {
    let c = opened(intakeReport({ ctx, existing: [], report: simulatedReport({ id: "r7", summary: "Gas smell near the cooktop", reportedSpaceIds: ["kitchen"], safetySignals: ["gas_smell"] }), category: "safety", caseId: "case-7" }));
    expect(c.urgency).toBe("emergency");
    c = must(triage(c, { ctx, at: "2026-12-03T08:05:00Z", spaceIds: ["kitchen"], assetIds: [], urgency: "emergency" })).case;
    c = must(recordDispatchStatus(c, { dispatchId: "d1", status: "awaiting_owner", contactName: "Fictional Gas Fitters", updatedAt: "2026-12-03T08:06:00Z" })).case;
    const actions = requiredActions({ today: "2026-12-03", cases: [c] });
    expect(actions.map((a) => [a.kind, a.priority])).toEqual([
      ["maintenance_emergency", "urgent"],
      ["dispatch_awaiting_owner", "urgent"],
    ]);
    expect(actions[1]!.detail).toContain("Nothing is sent until you approve");
    c = must(recordQuote(c, { id: "q1", contractorPartyId: "p", contractorName: "Fictional Gas Fitters", amount: { amountMinor: 35000, currency: "AUD" }, scope: "Find and fix leak", receivedOn: "2026-12-03", validUntil: "2026-12-01", documentId: null }, "2026-12-03")).case;
    expect(decideQuote(c, { quoteId: "q1", decision: "approve", on: "2026-12-03", note: "", confirmedByOwner: false })).toEqual({ ok: false, error: "owner_confirmation_required" });
    expect(decideQuote(c, { quoteId: "q1", decision: "approve", on: "2026-12-03", note: "", confirmedByOwner: true })).toEqual({ ok: false, error: "quote_expired" });
    // A scheduled dispatch moves only an approved case; it never completes the repair.
    const stillAwaiting = must(recordDispatchStatus(c, { dispatchId: "d1", status: "scheduled", contactName: "Fictional Gas Fitters", updatedAt: "2026-12-03T09:00:00Z" })).case;
    expect(stillAwaiting.repairStatus).toBe("awaiting_approval");
  });
});

describe("repair status transitions", () => {
  it("refuses skipping steps and requires a completion date", () => {
    const c = opened(intakeReport({ ctx, existing: [], report: fridge("rx", "ten-a"), category: "appliance", caseId: "cx" }));
    expect(setRepairStatus(c, "scheduled", { at: "x" })).toEqual({ ok: false, error: "invalid_transition" });
    const t = must(triage(c, { ctx, at: "x", spaceIds: ["kitchen"], assetIds: [], urgency: "routine" })).case;
    expect(setRepairStatus(t, "completed", { at: "x" })).toEqual({ ok: false, error: "completion_date_required" });
  });
});
