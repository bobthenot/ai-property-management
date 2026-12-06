import type { tenancy } from "@/modules/records";

import type { RentPayment } from "./transactions";

/**
 * Expense records and property income/expense summaries (Priority 3).
 * Summaries are CASH BASIS (money received and spent in the period) and are
 * not tax or accounting advice. An expense is a cost, never a charge to a
 * tenant: responsibility is assessed separately (operations workflows).
 */

/** Must equal the database's expenses_category_check (tests/unit/finance/expense-categories.test.ts). */
export const EXPENSE_CATEGORIES = [
  "repairs_maintenance",
  "utilities",
  "cleaning",
  "insurance",
  "rates_taxes",
  "strata_body_corporate",
  "agent_fees",
  "gardening",
  "legal",
  "other",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/** Plain labels for the operator. Spanish equivalents (e.g. IBI, comunidad) are confirmed with the operator first. */
export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  repairs_maintenance: "Repairs and maintenance",
  utilities: "Utilities (electricity, water, gas, internet)",
  cleaning: "Cleaning and supplies",
  insurance: "Insurance",
  rates_taxes: "Property taxes and rates",
  strata_body_corporate: "Building / owners' association fees",
  agent_fees: "Agent or management fees",
  gardening: "Gardening",
  legal: "Legal",
  other: "Other",
};

export interface Expense {
  id: string;
  propertyId: string;
  tenancyId: string | null;
  maintenanceCaseId: string | null;
  category: ExpenseCategory;
  incurredOn: string;
  paidOn: string | null;
  amount: tenancy.Money;
  payee: string;
  description: string;
  /** Supporting invoice (M3 document). Missing invoices are flagged, not invented. */
  invoiceDocumentId: string | null;
  status: "estimated" | "recorded" | "disputed";
}

export interface PropertySummary {
  propertyId: string;
  from: string;
  to: string;
  currency: string;
  incomeMinor: number;
  expensesByCategory: Partial<Record<ExpenseCategory, number>>;
  expensesMinor: number;
  netMinor: number;
  expensesWithoutInvoice: number;
  estimatedExcluded: number;
}

export function propertySummary(input: {
  propertyId: string;
  tenancyIds: string[];
  currency: string;
  from: string;
  to: string;
  payments: RentPayment[];
  expenses: Expense[];
}): PropertySummary {
  const inRange = (d: string | null) => d !== null && d >= input.from && d <= input.to;
  const income = input.payments
    .filter((p) => p.tenancyId !== null && input.tenancyIds.includes(p.tenancyId) && p.amount.currency === input.currency && inRange(p.receivedOn))
    .reduce((s, p) => s + p.amount.amountMinor, 0);
  const counted = input.expenses.filter((e) => e.propertyId === input.propertyId && e.amount.currency === input.currency && e.status !== "estimated" && inRange(e.paidOn));
  const byCategory: Partial<Record<ExpenseCategory, number>> = {};
  for (const e of counted) byCategory[e.category] = (byCategory[e.category] ?? 0) + e.amount.amountMinor;
  const expensesMinor = counted.reduce((s, e) => s + e.amount.amountMinor, 0);
  return {
    propertyId: input.propertyId,
    from: input.from,
    to: input.to,
    currency: input.currency,
    incomeMinor: income,
    expensesByCategory: byCategory,
    expensesMinor,
    netMinor: income - expensesMinor,
    expensesWithoutInvoice: counted.filter((e) => !e.invoiceDocumentId).length,
    estimatedExcluded: input.expenses.filter((e) => e.propertyId === input.propertyId && e.status === "estimated").length,
  };
}
