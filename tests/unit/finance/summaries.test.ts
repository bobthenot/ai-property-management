import { describe, expect, it } from "vitest";

import { propertySummary, reviewAgencyStatement, scheduleForTenancy, type AgencyStatement, type Expense } from "@/modules/money";

import { onboardedTenancy } from "../../support/tenancy-fixtures";

const expense = (over: Partial<Expense>): Expense => ({
  id: "e",
  propertyId: "prop-nsw",
  tenancyId: null,
  maintenanceCaseId: null,
  category: "repairs_maintenance",
  incurredOn: "2026-03-01",
  paidOn: "2026-03-05",
  amount: { amountMinor: 18000, currency: "AUD" },
  payee: "Fictional Plumbing Pty Ltd",
  description: "Tap washer",
  invoiceDocumentId: "doc-inv",
  status: "recorded",
  ...over,
});

describe("property income and expense summary (cash basis)", () => {
  it("counts received rent and paid expenses in the period, excluding estimates", () => {
    const s = propertySummary({
      propertyId: "prop-nsw",
      tenancyIds: ["ten-nsw"],
      currency: "AUD",
      from: "2026-03-01",
      to: "2026-03-31",
      payments: [
        { id: "p1", tenancyId: "ten-nsw", receivedOn: "2026-03-02", amount: { amountMinor: 65000, currency: "AUD" }, reference: "", source: "owner_entry", sourceKey: "1" },
        { id: "p2", tenancyId: "ten-nsw", receivedOn: "2026-04-02", amount: { amountMinor: 65000, currency: "AUD" }, reference: "", source: "owner_entry", sourceKey: "2" },
      ],
      expenses: [expense({}), expense({ id: "e2", invoiceDocumentId: null, category: "utilities", amount: { amountMinor: 9000, currency: "AUD" } }), expense({ id: "e3", status: "estimated" })],
    });
    expect(s).toMatchObject({ incomeMinor: 65000, expensesMinor: 27000, netMinor: 38000, expensesWithoutInvoice: 1, estimatedExcluded: 1 });
    expect(s.expensesByCategory).toEqual({ repairs_maintenance: 18000, utilities: 9000 });
  });
});

describe("agency statement review", () => {
  const expected = scheduleForTenancy(onboardedTenancy("nsw"), "2026-03-31").filter((c) => c.dueOn >= "2026-03-01");
  const statement = (over: Partial<AgencyStatement> = {}): AgencyStatement => ({
    id: "st-1",
    propertyId: "prop-nsw",
    periodFrom: "2026-03-01",
    periodTo: "2026-03-31",
    currency: "AUD",
    lines: [
      { kind: "rent_collected", description: "Rent", amountMinor: 325000, date: "2026-03-31" },
      { kind: "management_fee", description: "Management fee 5.5%", amountMinor: 17875, date: "2026-03-31" },
      { kind: "paid_to_owner", description: "EFT to owner", amountMinor: 307125, date: "2026-03-31" },
    ],
    printed: { incomeMinor: 325000, expensesMinor: 17875, paidToOwnerMinor: 307125 },
    ...over,
  });

  it("raises no questions for a statement that matches the schedule and agreed fee", () => {
    expect(expected.reduce((a, c) => a + c.amount.amountMinor, 0)).toBe(325000);
    expect(reviewAgencyStatement({ statement: statement(), expectedCharges: expected, agreedManagementFeeRate: 0.055 }).findings).toEqual([]);
  });

  it("asks about totals that do not add up, short rent and a fee above the agreed rate", () => {
    const st = statement({
      lines: [
        { kind: "rent_collected", description: "Rent", amountMinor: 195000, date: "2026-03-31" },
        { kind: "management_fee", description: "Management fee", amountMinor: 16000, date: "2026-03-31" },
        { kind: "other_disbursement", description: "", amountMinor: 5000, date: "2026-03-20" },
        { kind: "paid_to_owner", description: "EFT", amountMinor: 174000, date: "2026-03-31" },
      ],
      printed: { incomeMinor: 195000, expensesMinor: 21000, paidToOwnerMinor: 175000 },
    });
    const codes = reviewAgencyStatement({ statement: st, expectedCharges: expected, agreedManagementFeeRate: 0.055 }).findings.map((f) => f.code);
    expect(codes).toEqual(["printed_totals_mismatch", "rent_below_expected", "management_fee_rate_differs", "undescribed_disbursement"]);
  });
});
