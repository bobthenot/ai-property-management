import { z } from "zod";

import type { tenancy } from "@/modules/records";

/**
 * OBSERVED money movements (Priority 3). Kept separate from expected
 * charges: a tenancy agreement never implies a payment. Property OS records
 * what the owner imports or enters; it does not process payments or hold funds.
 */

export interface RentPayment {
  id: string;
  tenancyId: string | null;
  receivedOn: string;
  amount: tenancy.Money;
  reference: string;
  source: "ledger_import" | "bank_import" | "owner_entry";
  /** Row identity in the source file, for duplicate detection. */
  sourceKey: string;
}

export interface ImportRowIssue {
  row: number;
  code: "invalid_date" | "invalid_amount" | "debit_ignored" | "duplicate_in_file" | "already_imported" | "missing_column";
  message: string;
}

export interface LedgerImportResult {
  payments: RentPayment[];
  issues: ImportRowIssue[];
  totals: { rows: number; accepted: number; ignored: number; amountMinor: number };
}

/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

const isoDate = z.iso.date();
const DMY = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

/** Accepts YYYY-MM-DD or DD/MM/YYYY (Australian ledgers). */
export function parseLedgerDate(s: string): string | null {
  const v = s.trim();
  if (isoDate.safeParse(v).success) return v;
  const m = DMY.exec(v);
  if (!m) return null;
  const iso = `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  return isoDate.safeParse(iso).success ? iso : null;
}

/** "$1,234.50", "1234.5", "(20.00)" → integer minor units (negative for debits). */
export function parseAmountMinor(s: string): number | null {
  const v = s.trim().replace(/[$€£\s]/g, "").replace(/,/g, "");
  const negative = /^\(.*\)$/.test(v) || v.startsWith("-");
  const digits = v.replace(/[()-]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(digits)) return null;
  const [whole, frac = ""] = digits.split(".");
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return negative ? -minor : minor;
}

/**
 * Imports a rent ledger or bank CSV with a header row. Columns are found by
 * name: a date column, an amount (or credit) column, and an optional
 * reference/description column. Debits are ignored (rent receipts only).
 */
export function importLedgerCsv(input: {
  csv: string;
  currency: string;
  tenancyId: string | null;
  source: RentPayment["source"];
  newId: () => string;
  /** sourceKeys of previously imported rows, so re-importing is safe. */
  knownSourceKeys?: ReadonlySet<string>;
}): LedgerImportResult {
  const [header, ...rows] = parseCsv(input.csv);
  const issues: ImportRowIssue[] = [];
  const payments: RentPayment[] = [];
  const cols = (header ?? []).map((h) => h.trim().toLowerCase());
  const find = (...names: string[]) => cols.findIndex((c) => names.some((n) => c === n || c.includes(n)));
  const dateCol = find("date");
  const amountCol = find("credit", "amount", "paid");
  const refCol = find("reference", "description", "details", "memo");
  if (dateCol < 0 || amountCol < 0) {
    return { payments: [], issues: [{ row: 1, code: "missing_column", message: "The file needs a date column and an amount (or credit) column." }], totals: { rows: rows.length, accepted: 0, ignored: rows.length, amountMinor: 0 } };
  }
  const seen = new Set<string>();
  rows.forEach((cells, i) => {
    const rowNo = i + 2;
    const date = parseLedgerDate(cells[dateCol] ?? "");
    const amount = parseAmountMinor(cells[amountCol] ?? "");
    const reference = (refCol >= 0 ? cells[refCol] ?? "" : "").trim().slice(0, 200);
    if (!date) return issues.push({ row: rowNo, code: "invalid_date", message: `Row ${rowNo}: unrecognised date.` });
    if (amount === null) return issues.push({ row: rowNo, code: "invalid_amount", message: `Row ${rowNo}: unrecognised amount.` });
    if (amount <= 0) return issues.push({ row: rowNo, code: "debit_ignored", message: `Row ${rowNo}: not a payment received; ignored.` });
    const sourceKey = `${date}|${amount}|${reference.toLowerCase()}`;
    if (seen.has(sourceKey)) return issues.push({ row: rowNo, code: "duplicate_in_file", message: `Row ${rowNo}: same date, amount and reference as an earlier row.` });
    if (input.knownSourceKeys?.has(sourceKey)) return issues.push({ row: rowNo, code: "already_imported", message: `Row ${rowNo}: already imported.` });
    seen.add(sourceKey);
    payments.push({ id: input.newId(), tenancyId: input.tenancyId, receivedOn: date, amount: { amountMinor: amount, currency: input.currency }, reference, source: input.source, sourceKey });
  });
  return {
    payments,
    issues,
    totals: { rows: rows.length, accepted: payments.length, ignored: rows.length - payments.length, amountMinor: payments.reduce((s, p) => s + p.amount.amountMinor, 0) },
  };
}
