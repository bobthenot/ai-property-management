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

  it("accepts receipts, reports every problem row, and asks about rows that look alike", () => {
    const first = importLedgerCsv({ csv, currency: "AUD", tenancyId: "ten-nsw", source: "ledger_import", newId: ids() });
    expect(first.payments.map((p) => [p.receivedOn, p.amount.amountMinor])).toEqual([
      ["2026-02-02", 65000],
      ["2026-02-09", 130000],
    ]);
    // Two identical rows may be two real payments: the second is a decision, not a silent skip.
    expect(first.rows.map((r) => [r.row, r.similarity])).toEqual([[1, "none"], [2, "none"], [3, "in_file"]]);
    expect(first.issues.map((i) => [i.row, i.code])).toEqual([[3, "possible_duplicate"], [4, "debit_ignored"], [5, "invalid_date"], [6, "invalid_amount"]]);
    expect(first.totals).toEqual({ rows: 6, accepted: 2, ignored: 3, needsDecision: 1, amountMinor: 195000 });
    // Against recorded payments, every row that looks like one needs a decision.
    const again = importLedgerCsv({ csv, currency: "AUD", tenancyId: "ten-nsw", source: "ledger_import", newId: ids(), knownSimilarityKeys: new Set(first.payments.map((p) => p.sourceKey)) });
    expect(again.payments).toEqual([]);
    expect(again.rows.map((r) => r.similarity)).toEqual(["existing", "existing", "in_file"]);
  });

  it("treats a repeated bank transaction id as a definite duplicate", () => {
    const withIds = ["Date,Description,Amount,Transaction ID", "02/02/2026,RENT,650.00,TX-1", "02/02/2026,RENT,650.00,TX-2", "03/02/2026,RENT,650.00,TX-1"].join("\n");
    const r = importLedgerCsv({ csv: withIds, currency: "AUD", tenancyId: "t", source: "bank_import", newId: ids(), knownTransactionIds: new Set(["TX-9"]) });
    expect(r.rows.map((x) => [x.row, x.transactionId, x.similarity])).toEqual([[1, "TX-1", "none"], [2, "TX-2", "in_file"]]);
    expect(r.issues.map((i) => [i.row, i.code])).toEqual([[2, "possible_duplicate"], [3, "duplicate_transaction"]]);
  });

  it("requires date and amount columns", () => {
    expect(importLedgerCsv({ csv: "Foo,Bar\n1,2", currency: "AUD", tenancyId: null, source: "bank_import", newId: ids() }).issues[0]?.code).toBe("missing_column");
  });
});

describe("ledger import column and amount safety (review fixes)", () => {
  it("never reads a 'Paid Date' column as the amount, and rejects hyphenated non-numbers", () => {
    const csv = ["Paid Date,Reference,Amount", "2026-12-05,RENT,650.00"].join("\n");
    const r = importLedgerCsv({ csv, currency: "AUD", tenancyId: "t", source: "bank_import", newId: () => "x" });
    expect(r.rows.map((x) => [x.receivedOn, x.amountMinor])).toEqual([["2026-12-05", 65000]]);
    expect(parseAmountMinor("2026-12-05")).toBeNull();
    expect(parseAmountMinor("1-2.50")).toBeNull();
    expect(parseAmountMinor("-2.50")).toBe(-250);
    expect(parseAmountMinor("(20.00)")).toBe(-2000);
  });
});

describe("ledger amounts in either number style (audit M5)", () => {
  it("reads comma decimals as decimals, never as 100x the amount", () => {
    expect(parseAmountMinor("12,50")).toBe(1250);
    expect(parseAmountMinor("12,5")).toBe(1250);
    expect(parseAmountMinor("1.234,50 €")).toBe(123450);
    expect(parseAmountMinor("1 234,50 €")).toBe(123450);
    expect(parseAmountMinor("-1.234,50")).toBe(-123450);
    expect(parseAmountMinor("1.234.567,89")).toBe(123456789);
  });
  it("still reads point decimals and thousands groups", () => {
    expect(parseAmountMinor("12.50")).toBe(1250);
    expect(parseAmountMinor("$1,234.50")).toBe(123450);
    expect(parseAmountMinor("1,234")).toBe(123400);
    expect(parseAmountMinor("1.234")).toBe(123400);
    expect(parseAmountMinor("1,234,567.89")).toBe(123456789);
  });
  it("refuses malformed or three-decimal values instead of guessing", () => {
    for (const bad of ["12,345,67", "1.234.56", "1,2,3", "12.345,6.7", "1,23,456.00", "12.3456", ",50", "abc"]) {
      expect(parseAmountMinor(bad), bad).toBeNull();
    }
  });
  it("imports a Spanish bank file at the right amounts", () => {
    const csv = ["Fecha,Concepto,Importe", '05/12/2026,ALQUILER,"1.250,00"', "06/12/2026,PARTE,\"12,50\""].join("\n");
    const r = importLedgerCsv({ csv, currency: "EUR", tenancyId: "t", source: "bank_import", newId: () => "x" });
    expect(r.rows.map((x) => x.amountMinor)).toEqual([125000, 1250]);
  });
});
