import type { tenancy } from "@/modules/records";

import type { RentCharge } from "./schedule";
import type { RentPayment } from "./transactions";

/**
 * Deterministic allocation of observed payments to expected charges:
 * oldest charge first, payments in date order, partial payments allowed,
 * any excess held as credit. Only payments linked to the same tenancy and
 * currency are allocated. Nothing is ever marked paid without a payment.
 */

export interface Allocation {
  paymentId: string;
  chargeId: string;
  amountMinor: number;
}

export type ChargeStatus = "paid" | "part_paid" | "unpaid" | "not_yet_due";

export interface ChargeBalance {
  charge: RentCharge;
  allocatedMinor: number;
  outstandingMinor: number;
  status: ChargeStatus;
  overdue: boolean;
}

export interface TenancyBalance {
  tenancyId: string;
  asOf: string;
  currency: string;
  charges: ChargeBalance[];
  allocations: Allocation[];
  /** Due on or before asOf and not covered by payments. */
  arrearsMinor: number;
  /** Payments received beyond everything charged so far. */
  creditMinor: number;
  /** End of the last period fully covered by payments (NSW-style "paid to"), or null. */
  paidTo: string | null;
  /** Payments that could not be allocated (wrong tenancy or currency). */
  unallocatedPayments: RentPayment[];
  receivedMinor: number;
  expectedToDateMinor: number;
}

export function allocatePayments(input: { tenancyId: string; currency: string; charges: RentCharge[]; payments: RentPayment[]; asOf: string }): TenancyBalance {
  const charges = [...input.charges].filter((c) => c.tenancyId === input.tenancyId).sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.id.localeCompare(b.id));
  const eligible: RentPayment[] = [];
  const unallocated: RentPayment[] = [];
  for (const p of [...input.payments].sort((a, b) => a.receivedOn.localeCompare(b.receivedOn) || a.id.localeCompare(b.id))) {
    if (p.receivedOn > input.asOf) continue;
    (p.tenancyId === input.tenancyId && p.amount.currency === input.currency ? eligible : unallocated).push(p);
  }

  const remaining = new Map(charges.map((c) => [c.id, c.amount.amountMinor]));
  const allocations: Allocation[] = [];
  let credit = 0;
  for (const p of eligible) {
    let left = p.amount.amountMinor;
    for (const c of charges) {
      if (left === 0) break;
      const owed = remaining.get(c.id)!;
      if (owed === 0) continue;
      const take = Math.min(owed, left);
      remaining.set(c.id, owed - take);
      allocations.push({ paymentId: p.id, chargeId: c.id, amountMinor: take });
      left -= take;
    }
    credit += left;
  }

  const balances: ChargeBalance[] = charges.map((c) => {
    const outstanding = remaining.get(c.id)!;
    const allocated = c.amount.amountMinor - outstanding;
    const due = c.dueOn <= input.asOf;
    const status: ChargeStatus = outstanding === 0 ? "paid" : !due && allocated === 0 ? "not_yet_due" : allocated > 0 ? "part_paid" : "unpaid";
    return { charge: c, allocatedMinor: allocated, outstandingMinor: outstanding, status, overdue: due && outstanding > 0 };
  });

  let paidTo: string | null = null;
  for (const b of balances) {
    if (b.outstandingMinor === 0) paidTo = b.charge.periodEnd;
    else break;
  }

  const dueToDate = balances.filter((b) => b.charge.dueOn <= input.asOf);
  return {
    tenancyId: input.tenancyId,
    asOf: input.asOf,
    currency: input.currency,
    charges: balances,
    allocations,
    arrearsMinor: dueToDate.reduce((s, b) => s + b.outstandingMinor, 0),
    creditMinor: credit,
    paidTo,
    unallocatedPayments: unallocated,
    receivedMinor: eligible.reduce((s, p) => s + p.amount.amountMinor, 0),
    expectedToDateMinor: dueToDate.reduce((s, b) => s + b.charge.amount.amountMinor, 0),
  };
}

export function money(amountMinor: number, currency: string): tenancy.Money {
  return { amountMinor, currency };
}
