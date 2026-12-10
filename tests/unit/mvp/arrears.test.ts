import { describe, expect, it } from "vitest";

import { allocatePayments, generateRentSchedule, money, type RentCharge, type RentPayment } from "@/modules/money";
import { tenancy as t } from "@/modules/records";

/**
 * MVP test plan, area F1: rent owed must be right before any landlord trusts
 * the arrears number or the late-rent agent texts a tenant about it.
 *
 * Property-style checks over many generated schedules and payment sets
 * (seeded, so a failure always reproduces), plus the known gap from the
 * Dec 8 new-landlord walkthrough: a lease added partway through shows every
 * past month as unpaid. Free, no database.
 */

const USD = "USD";
const monthly = (amountMinor: number, dueDay = 1): t.RentTerms => ({ amount: { amountMinor, currency: USD }, frequency: "monthly", dueDay });
const weekly = (amountMinor: number, dueDay: t.RentTerms["dueDay"] = "monday"): t.RentTerms => ({ amount: { amountMinor, currency: USD }, frequency: "weekly", dueDay });

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 2 ** 32);
}

const pay = (id: string, tenancyId: string, receivedOn: string, amount: t.Money): RentPayment => ({ id, tenancyId, receivedOn, amount, reference: "rent", source: "owner_entry", sourceKey: id });

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));

describe("F1 schedule invariants (200 generated leases)", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const r = rng(seed);
    const start = addDays("2025-01-01", Math.floor(r() * 500));
    const freq = r() < 0.7 ? "monthly" : "weekly";
    const rent = freq === "monthly" ? monthly(100_00 + Math.floor(r() * 4000_00), 1 + Math.floor(r() * 31)) : weekly(50_00 + Math.floor(r() * 900_00));
    const end = r() < 0.5 ? addDays(start, 30 + Math.floor(r() * 700)) : null;
    const through = "2026-12-10";

    it(`seed ${seed}: ${freq} from ${start}${end ? ` to ${end}` : ""}`, () => {
      const charges = generateRentSchedule({ tenancyId: "x", segments: [{ from: start, to: null, rent }], chargeUntil: end, through });
      // Periods tile the tenancy with no gap and no overlap.
      for (let i = 1; i < charges.length; i++) expect(charges[i]!.periodStart).toBe(addDays(charges[i - 1]!.periodEnd, 1));
      if (charges.length) expect(charges[0]!.periodStart).toBe(start);
      // Nothing after the tenancy ends, nothing due after the horizon.
      for (const c of charges) {
        if (end) expect(c.periodEnd <= end).toBe(true);
        expect(c.dueOn <= through).toBe(true);
        expect(c.amount.amountMinor).toBeGreaterThan(0);
        // A prorated charge is never more than a full period.
        if (c.prorated) expect(c.amount.amountMinor).toBeLessThanOrEqual(rent.amount.amountMinor + 1);
        else expect(c.amount.amountMinor).toBe(rent.amount.amountMinor);
      }
      // Ids are unique (one charge per period).
      expect(new Set(charges.map((c) => c.id)).size).toBe(charges.length);
    });
  }
});

describe("F1 payment allocation invariants (200 generated ledgers)", () => {
  for (let seed = 1; seed <= 200; seed++) {
    it(`seed ${seed}`, () => {
      const r = rng(seed * 7919);
      const charges = generateRentSchedule({ tenancyId: "ten", segments: [{ from: "2026-01-01", to: null, rent: monthly(2000_00) }], chargeUntil: null, through: "2026-12-10" });
      const payments = Array.from({ length: Math.floor(r() * 14) }, (_, i) =>
        pay(`p${i}`, r() < 0.9 ? "ten" : "other", addDays("2026-01-01", Math.floor(r() * 365)), money(Math.floor(r() * 3000_00), r() < 0.95 ? USD : "EUR")),
      );
      const asOf = "2026-12-10";
      const b = allocatePayments({ tenancyId: "ten", currency: USD, charges, payments, asOf });
      // Money is conserved: received = allocated + credit.
      const allocated = b.allocations.reduce((s, a) => s + a.amountMinor, 0);
      expect(b.receivedMinor).toBe(allocated + b.creditMinor);
      // Arrears = expected to date - allocated to charges due to date, never negative.
      expect(b.arrearsMinor).toBeGreaterThanOrEqual(0);
      expect(b.arrearsMinor).toBeLessThanOrEqual(b.expectedToDateMinor);
      // Credit only exists when every charge is paid.
      if (b.creditMinor > 0) expect(b.charges.every((c) => c.outstandingMinor === 0)).toBe(true);
      // Wrong tenancy, wrong currency and future payments never count.
      for (const p of b.unallocatedPayments) expect(p.tenancyId !== "ten" || p.amount.currency !== USD).toBe(true);
      // Paid-to is the end of the last charge in an unbroken run of paid ones.
      if (b.paidTo) {
        const idx = b.charges.findIndex((c) => c.charge.periodEnd === b.paidTo);
        expect(b.charges.slice(0, idx + 1).every((c) => c.status === "paid")).toBe(true);
      }
    });
  }
});

describe("F1 arrears edge cases", () => {
  const year = generateRentSchedule({ tenancyId: "ten", segments: [{ from: "2026-01-01", to: null, rent: monthly(2000_00) }], chargeUntil: null, through: "2026-12-10" });

  it("a payment received after the as-of date does not reduce arrears yet", () => {
    const b = allocatePayments({ tenancyId: "ten", currency: USD, charges: year, payments: [pay("p", "ten", "2026-12-11", money(24000_00, USD))], asOf: "2026-12-10" });
    expect(b.arrearsMinor).toBe(12 * 2000_00);
  });

  it("rent due today counts as owed today (no grace period in the arrears number)", () => {
    const b = allocatePayments({ tenancyId: "ten", currency: USD, charges: year, payments: [], asOf: "2026-12-01" });
    expect(b.charges.find((c) => c.charge.dueOn === "2026-12-01")?.overdue).toBe(true);
  });

  it("one lump payment for the whole year clears every month, oldest first", () => {
    const b = allocatePayments({ tenancyId: "ten", currency: USD, charges: year, payments: [pay("p", "ten", "2026-01-02", money(24000_00, USD))], asOf: "2026-12-10" });
    expect(b.arrearsMinor).toBe(0);
    expect(b.paidTo).toBe("2026-12-31");
  });

  it("a part payment leaves the oldest month part-paid, not the newest", () => {
    const b = allocatePayments({ tenancyId: "ten", currency: USD, charges: year.slice(0, 3), payments: [pay("p", "ten", "2026-03-05", money(5000_00, USD))], asOf: "2026-03-10" });
    expect(b.charges.map((c) => c.status)).toEqual(["paid", "paid", "part_paid"]);
    expect(b.arrearsMinor).toBe(1000_00);
  });

  it("a $0.01 rounding difference on a prorated first month is never shown as arrears after paying the stated amount", () => {
    const c: RentCharge[] = generateRentSchedule({ tenancyId: "ten", segments: [{ from: "2026-01-15", to: null, rent: monthly(1999_99) }], chargeUntil: null, through: "2026-01-31" });
    const b = allocatePayments({ tenancyId: "ten", currency: USD, charges: c, payments: [pay("p", "ten", "2026-01-15", c[0]!.amount)], asOf: "2026-01-31" });
    expect(b.arrearsMinor).toBe(0);
  });

  it("a $1,999.99 monthly rent is never charged as floating point (integer cents only)", () => {
    const c = generateRentSchedule({ tenancyId: "ten", segments: [{ from: "2026-01-17", to: null, rent: monthly(1999_99) }], chargeUntil: "2026-03-09", through: "2026-12-10" });
    for (const x of c) expect(Number.isInteger(x.amount.amountMinor)).toBe(true);
  });
});

describe("F1 KNOWN GAP: a lease added partway through (no 'paid up to' field)", () => {
  // Owner signs up on Dec 10 2026; tenant moved in Jan 1 2026 and is fully paid.
  // Nothing in onboarding records that, so the platform shows 12 months owed.
  it.fails("an owner who says the tenant is paid up to Nov 30 sees $0 owed before December", () => {
    const charges = generateRentSchedule({ tenancyId: "ten", segments: [{ from: "2026-01-01", to: null, rent: monthly(2000_00) }], chargeUntil: null, through: "2026-11-30" });
    const b = allocatePayments({ tenancyId: "ten", currency: USD, charges, payments: [], asOf: "2026-11-30" });
    expect(b.arrearsMinor).toBe(0);
  });
});
