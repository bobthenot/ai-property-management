import type { RentCharge } from "./schedule";

/**
 * Agency statement review (Priority 3, workflow W2). A statement is what the
 * agency REPORTS; findings are questions for the owner to ask, not
 * conclusions. Every check is deterministic.
 */

export type StatementLineKind = "rent_collected" | "management_fee" | "letting_fee" | "repairs" | "other_disbursement" | "paid_to_owner";

export interface StatementLine {
  kind: StatementLineKind;
  description: string;
  amountMinor: number;
  date: string;
}

export interface AgencyStatement {
  id: string;
  propertyId: string;
  periodFrom: string;
  periodTo: string;
  currency: string;
  lines: StatementLine[];
  printed: { incomeMinor: number; expensesMinor: number; paidToOwnerMinor: number };
}

export interface StatementFinding {
  code: "printed_totals_mismatch" | "rent_below_expected" | "rent_above_expected" | "management_fee_rate_differs" | "undescribed_disbursement";
  severity: "question" | "info";
  message: string;
  amountMinor: number | null;
}

const fmt = (minor: number, currency: string) => new Intl.NumberFormat("en-AU", { style: "currency", currency }).format(minor / 100);

export function reviewAgencyStatement(input: {
  statement: AgencyStatement;
  /** Confirmed schedule charges for the property's tenancies. */
  expectedCharges: RentCharge[];
  /** Agreed management fee as a fraction of rent collected (e.g. 0.055), if known. */
  agreedManagementFeeRate: number | null;
}): { findings: StatementFinding[]; computed: { incomeMinor: number; expensesMinor: number; paidToOwnerMinor: number; expectedRentMinor: number } } {
  const s = input.statement;
  const sum = (kinds: StatementLineKind[]) => s.lines.filter((l) => kinds.includes(l.kind)).reduce((a, l) => a + l.amountMinor, 0);
  const income = sum(["rent_collected"]);
  const expenses = sum(["management_fee", "letting_fee", "repairs", "other_disbursement"]);
  const paid = sum(["paid_to_owner"]);
  const expectedRent = input.expectedCharges
    .filter((c) => c.dueOn >= s.periodFrom && c.dueOn <= s.periodTo && c.amount.currency === s.currency)
    .reduce((a, c) => a + c.amount.amountMinor, 0);
  const findings: StatementFinding[] = [];

  if (income !== s.printed.incomeMinor || expenses !== s.printed.expensesMinor || paid !== s.printed.paidToOwnerMinor || income - expenses !== paid) {
    findings.push({
      code: "printed_totals_mismatch",
      severity: "question",
      message: `The statement's lines do not add up to its printed totals (income ${fmt(income, s.currency)}, costs ${fmt(expenses, s.currency)}, paid to you ${fmt(paid, s.currency)}).`,
      amountMinor: null,
    });
  }
  if (expectedRent > 0 && income < expectedRent) {
    findings.push({ code: "rent_below_expected", severity: "question", message: `Rent collected is ${fmt(expectedRent - income, s.currency)} less than the confirmed schedule for this period. Ask the agency whether rent is in arrears.`, amountMinor: expectedRent - income });
  } else if (expectedRent > 0 && income > expectedRent) {
    findings.push({ code: "rent_above_expected", severity: "info", message: `Rent collected exceeds the schedule by ${fmt(income - expectedRent, s.currency)} (possibly arrears paid or rent in advance).`, amountMinor: income - expectedRent });
  }
  const fee = sum(["management_fee"]);
  if (input.agreedManagementFeeRate !== null && income > 0) {
    const expectedFee = Math.round(income * input.agreedManagementFeeRate);
    if (Math.abs(fee - expectedFee) > Math.max(100, Math.round(expectedFee * 0.01))) {
      findings.push({ code: "management_fee_rate_differs", severity: "question", message: `The management fee is ${fmt(fee, s.currency)}; the agreed rate gives ${fmt(expectedFee, s.currency)}.`, amountMinor: fee - expectedFee });
    }
  }
  for (const l of s.lines.filter((x) => x.kind === "other_disbursement" && x.description.trim().length < 4)) {
    findings.push({ code: "undescribed_disbursement", severity: "question", message: `A ${fmt(l.amountMinor, s.currency)} payment on ${l.date} has no description.`, amountMinor: l.amountMinor });
  }
  return { findings, computed: { incomeMinor: income, expensesMinor: expenses, paidToOwnerMinor: paid, expectedRentMinor: expectedRent } };
}
