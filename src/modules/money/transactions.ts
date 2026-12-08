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
  /** Data row number in the file (1 = first row after the header). */
  row: number;
  code: "invalid_date" | "invalid_amount" | "debit_ignored" | "possible_duplicate" | "duplicate_transaction" | "missing_column";
  message: string;
}

/** One credit row of an imported file, with its identity in that file. */
export interface LedgerRow {
  row: number;
  receivedOn: string;
  amountMinor: number;
  reference: string;
  /** The bank's own transaction id, when the export has one. */
  transactionId: string | null;
  /**
   * none: recorded as is. in_file / existing: looks like an earlier row of
   * this file or a payment already recorded (same date, amount and
   * reference). Two real payments can look alike, so the owner decides.
   */
  similarity: "none" | "in_file" | "existing";
}

export interface LedgerImportResult {
  /** Rows recorded without a question (similarity none), as payments for previews. */
  payments: RentPayment[];
  /** Every credit row with its identity, including those that need a decision. */
  rows: LedgerRow[];
  issues: ImportRowIssue[];
  totals: { rows: number; accepted: number; ignored: number; needsDecision: number; amountMinor: number };
}

/** Same normalisation as the database's payment_similarity_key. */
export function similarityKey(receivedOn: string, amountMinor: number, reference: string): string {
  return `${receivedOn}|${amountMinor}|${reference.trim().replace(/\s+/g, " ").toLowerCase()}`;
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

/**
 * Bank amounts in either number style → integer minor units (negative for
 * debits). Both "$1,234.50" (en) and "1.234,50 €" (es) are read correctly:
 *   - with both separators, the last one is the decimal mark;
 *   - with one kind only, it is a decimal mark when 1 or 2 digits follow it
 *     ("12,50", "12.5") and a thousands separator when every group after it
 *     has exactly 3 digits ("1,234", "1.234.567").
 * Anything else (three decimals, mixed grouping) is refused rather than guessed.
 */
export function parseAmountMinor(s: string): number | null {
  const v = s.trim().replace(/[$€£\s\u00a0\u202f]/g, "");
  // Only a leading minus or surrounding parentheses mean negative; a hyphen
  // anywhere else (a date, "1-2.50") is not an amount.
  const paren = /^\((.*)\)$/.exec(v);
  const negative = Boolean(paren) || v.startsWith("-");
  const raw = paren ? paren[1]! : v.startsWith("-") ? v.slice(1) : v;
  const normalised = normaliseAmount(raw);
  if (normalised === null || !/^\d+(\.\d{1,2})?$/.test(normalised)) return null;
  const [whole, frac = ""] = normalised.split(".");
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return negative ? -minor : minor;
}

/** "1.234,50" / "1,234.50" / "12,50" → "1234.50" / "1234.50" / "12.50"; null when ambiguous or malformed. */
function normaliseAmount(raw: string): string | null {
  if (!/^[\d.,]+$/.test(raw)) return null;
  const lastDot = raw.lastIndexOf(".");
  const lastComma = raw.lastIndexOf(",");
  const grouped = (intPart: string, sep: string) =>
    new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`).test(intPart) ? intPart.split(sep).join("") : null;
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? "." : ",";
    const group = decimal === "." ? "," : ".";
    const idx = Math.max(lastDot, lastComma);
    const intPart = raw.slice(0, idx);
    const frac = raw.slice(idx + 1);
    if (intPart.includes(decimal)) return null;
    const whole = intPart.includes(group) ? grouped(intPart, group) : intPart;
    return whole === null ? null : `${whole}.${frac}`;
  }
  const sep = lastDot >= 0 ? "." : lastComma >= 0 ? "," : null;
  if (!sep) return raw;
  const parts = raw.split(sep);
  if (parts.length === 2 && /^\d{1,2}$/.test(parts[1]!)) return `${parts[0]}.${parts[1]}`;
  return grouped(raw, sep);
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
  /** Similarity keys of payments already recorded for the tenancy. */
  knownSimilarityKeys?: ReadonlySet<string>;
  /** Bank transaction ids already recorded for the tenancy (definite duplicates). */
  knownTransactionIds?: ReadonlySet<string>;
}): LedgerImportResult {
  const [header, ...data] = parseCsv(input.csv);
  const issues: ImportRowIssue[] = [];
  const rows: LedgerRow[] = [];
  const cols = (header ?? []).map((h) => h.trim().toLowerCase());
  const find = (...names: string[]) => cols.findIndex((c) => names.some((n) => c === n || c.includes(n)));
  const dateCol = find("date", "fecha");
  // Amount: an exact header first, then one containing a money word but never a date column.
  const exact = (...names: string[]) => cols.findIndex((c) => names.includes(c));
  const amountCol = [exact("credit", "amount", "paid", "paid in", "deposit", "credit amount", "importe", "abono", "ingreso", "haber"),
    cols.findIndex((c, i) => i !== dateCol && !c.includes("date") && !c.includes("fecha") && ["credit", "amount", "paid", "importe"].some((n) => c.includes(n)))].find((i) => i >= 0) ?? -1;
  const refCol = find("reference", "description", "details", "memo", "concepto", "descripci");
  const txnCol = cols.findIndex((c) => /^(transaction|txn|bank)[ _]?(id|ref|reference|number)$|^id$/.test(c));
  if (dateCol < 0 || amountCol < 0) {
    return {
      payments: [],
      rows: [],
      issues: [{ row: 0, code: "missing_column", message: "The file needs a date column and an amount (or credit) column." }],
      totals: { rows: data.length, accepted: 0, ignored: data.length, needsDecision: 0, amountMinor: 0 },
    };
  }
  const seenKeys = new Set<string>();
  const seenTxn = new Set<string>();
  data.forEach((cells, i) => {
    const row = i + 1;
    const date = parseLedgerDate(cells[dateCol] ?? "");
    const amount = parseAmountMinor(cells[amountCol] ?? "");
    const reference = (refCol >= 0 ? cells[refCol] ?? "" : "").trim().slice(0, 200);
    const transactionId = txnCol >= 0 ? (cells[txnCol] ?? "").trim().slice(0, 120) || null : null;
    if (!date) return issues.push({ row, code: "invalid_date", message: `Row ${row}: unrecognised date.` });
    if (amount === null) return issues.push({ row, code: "invalid_amount", message: `Row ${row}: unrecognised amount.` });
    if (amount <= 0) return issues.push({ row, code: "debit_ignored", message: `Row ${row}: not a payment received; ignored.` });
    if (transactionId && (seenTxn.has(transactionId) || input.knownTransactionIds?.has(transactionId))) {
      return issues.push({ row, code: "duplicate_transaction", message: `Row ${row}: bank transaction ${transactionId} is already recorded; skipped.` });
    }
    const key = similarityKey(date, amount, reference);
    const similarity: LedgerRow["similarity"] = seenKeys.has(key) ? "in_file" : input.knownSimilarityKeys?.has(key) ? "existing" : "none";
    if (similarity !== "none") {
      issues.push({
        row,
        code: "possible_duplicate",
        message: `Row ${row}: same date, amount and reference as ${similarity === "in_file" ? "an earlier row" : "a payment already recorded"}. Keep it or skip it.`,
      });
    }
    seenKeys.add(key);
    if (transactionId) seenTxn.add(transactionId);
    rows.push({ row, receivedOn: date, amountMinor: amount, reference, transactionId, similarity });
  });
  const clear = rows.filter((r) => r.similarity === "none");
  const payments: RentPayment[] = clear.map((r) => ({
    id: input.newId(),
    tenancyId: input.tenancyId,
    receivedOn: r.receivedOn,
    amount: { amountMinor: r.amountMinor, currency: input.currency },
    reference: r.reference,
    source: input.source,
    sourceKey: similarityKey(r.receivedOn, r.amountMinor, r.reference),
  }));
  const needsDecision = rows.length - clear.length;
  return {
    payments,
    rows,
    issues,
    totals: {
      rows: data.length,
      accepted: payments.length,
      ignored: data.length - rows.length,
      needsDecision,
      amountMinor: payments.reduce((s, p) => s + p.amount.amountMinor, 0),
    },
  };
}
