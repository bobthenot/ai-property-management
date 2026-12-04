import { describe, expect, it } from "vitest";

import { allocatePayments, importLedgerCsv, parseAmountMinor, parseLedgerDate, scheduleForTenancy, type RentPayment } from "@/modules/money";

import { onboardedTenancy } from "../../support/tenancy-fixtures";

const ids = () => {
  let n = 0;
  return () => `pay-${++n}`;
};
const pay = (id: string, receivedOn: string, amountMinor: number, extra: Partial<RentPayment> = {}): RentPayment => ({
  id,
  tenancyId: "ten-nsw",
  receivedOn,
  amount: { amountMinor, currency: "AUD" },
  reference: "RENT",
  source: "owner_entry",
  sourceKey: id,
  ...extra,
});
const charges = () => scheduleForTenancy(onboardedTenancy("nsw"), "2026-03-01");

describe("expected versus received", () => {
  it("never treats rent as paid without a recorded payment", () => {
    const b = allocatePayments({ tenancyId: "ten-nsw", currency: "AUD", charges: charges(), payments: [], asOf: "2026-02-20" });
    expect(b.receivedMinor).toBe(0);
    expect(b.paidTo).toBeNull();
    expect(b.arrearsMinor).toBe(b.expectedToDateMinor);
    expect(b.charges.filter((c) => c.charge.dueOn <= "2026-02-20").every((c) => c.status === "unpaid" && c.overdue)).toBe(true);
  });

  it("allocates oldest first, supports partial payments and reports the paid-to date", () => {
    const b = allocatePayments({
      tenancyId: "ten-nsw",
      currency: "AUD",
      charges: charges(),
      payments: [pay("p1", "2026-02-01", 9286 + 65000), pay("p2", "2026-02-10", 30000)],
      asOf: "2026-02-10",
    });
    expect(b.paidTo).toBe("2026-02-08");
    expect(b.charges[2]).toMatchObject({ status: "part_paid", allocatedMinor: 30000, outstandingMinor: 35000, overdue: true });
    expect(b.arrearsMinor).toBe(35000);
  });

  it("holds an overpayment as credit and ignores payments for another tenancy or currency", () => {
    const b = allocatePayments({
      tenancyId: "ten-nsw",
      currency: "AUD",
      charges: charges().slice(0, 2),
      payments: [pay("p1", "2026-02-01", 100000), pay("p2", "2026-02-02", 5000, { tenancyId: "other" }), pay("p3", "2026-02-02", 5000, { amount: { amountMinor: 5000, currency: "EUR" } })],
      asOf: "2026-02-05",
    });
    expect(b.creditMinor).toBe(100000 - 9286 - 65000);
    expect(b.unallocatedPayments.map((p) => p.id)).toEqual(["p2", "p3"]);
  });
});

describe("rent ledger import", () => {
  const csv = [
    "Date,Description,Amount",
    "02/02/2026,RENT R CHEN,650.00",
    '09/02/2026,RENT R CHEN,"1,300.00"',
    '09/02/2026,RENT R CHEN,"1,300.00"',
    "10/02/2026,Bank fee,-2.50",
    "31/02/2026,Bad date,650",
    "16/02/2026,RENT,abc",
  ].join("\n");

  it("parses dates and amounts in common Australian formats", () => {
    expect(parseLedgerDate("2/2/2026")).toBe("2026-02-02");
    expect(parseLedgerDate("2026-02-02")).toBe("2026-02-02");
    expect(parseLedgerDate("31/02/2026")).toBeNull();
    expect(parseAmountMinor("$1,234.5")).toBe(123450);
    expect(parseAmountMinor("(20.00)")).toBe(-2000);
  });

  it("accepts receipts, reports every problem row, and is safe to re-import", () => {
    const first = importLedgerCsv({ csv, currency: "AUD", tenancyId: "ten-nsw", source: "ledger_import", newId: ids() });
    expect(first.payments.map((p) => [p.receivedOn, p.amount.amountMinor])).toEqual([
      ["2026-02-02", 65000],
      ["2026-02-09", 130000],
    ]);
    expect(first.issues.map((i) => i.code)).toEqual(["duplicate_in_file", "debit_ignored", "invalid_date", "invalid_amount"]);
    expect(first.totals).toEqual({ rows: 6, accepted: 2, ignored: 4, amountMinor: 195000 });
    const again = importLedgerCsv({ csv, currency: "AUD", tenancyId: "ten-nsw", source: "ledger_import", newId: ids(), knownSourceKeys: new Set(first.payments.map((p) => p.sourceKey)) });
    expect(again.payments).toEqual([]);
    // Rows 2–4 are all already recorded (row 4 duplicates row 3).
    expect(again.issues.filter((i) => i.code === "already_imported")).toHaveLength(3);
  });

  it("requires date and amount columns", () => {
    expect(importLedgerCsv({ csv: "Foo,Bar\n1,2", currency: "AUD", tenancyId: null, source: "bank_import", newId: ids() }).issues[0]?.code).toBe("missing_column");
  });
});
