import { z } from "zod";

import type { tenancy } from "@/modules/records";

import { DOT_DECIMAL_CURRENCIES, detectDecimalStyle, parseAmountMinor, readAmount, type DecimalStyle } from "./amount";

export * from "./amount";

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
  code: "invalid_date" | "invalid_amount" | "debit_ignored" | "possible_duplicate" | "duplicate_transaction" | "missing_column" | "column_mismatch" | "ambiguous_header";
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
export function parseCsv(text: string, delimiter: "," | ";" | "\t" = ","): string[][] {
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
    else if (c === delimiter) {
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
// Day first, one separator throughout: 02/02/2026, 02-02-2026, 02.02.2026.
const DMY = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/;

/** Accepts YYYY-MM-DD or DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY (Australian and Spanish exports). */
export function parseLedgerDate(s: string): string | null {
  const v = s.trim();
  if (isoDate.safeParse(v).success) return v;
  const m = DMY.exec(v);
  if (!m) return null;
  const iso = `${m[4]}-${m[3]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  return isoDate.safeParse(iso).success ? iso : null;
}

/** Lower case, no accents, single spaces: "Fecha  Operación" -> "fecha operacion". */
const headerName = (h: string) =>
  h.replace(/^\uFEFF/, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLowerCase();

interface LedgerColumns {
  dateCol: number;
  amountCol: number;
  refCol: number;
  txnCol: number;
}

/** Finds the columns by name in one candidate header row, or null if it is not a header. */
function ledgerColumns(header: string[]): LedgerColumns | null {
  const cols = header.map(headerName);
  const find = (...names: string[]) => cols.findIndex((c) => names.some((n) => c === n || c.includes(n)));
  const exact = (...names: string[]) => cols.findIndex((c) => names.includes(c));
  const first = (...indexes: number[]) => indexes.find((i) => i >= 0) ?? -1;
  // English names first, exactly as before; then Spanish. FOUNDER DECISION TO
  // CONFIRM: when an export has both a value date ("Fecha valor") and an
  // operation date ("Fecha operación" or a plain "Fecha"), the value date is
  // used: it is the day the money is available in the account.
  const dateCol = first(find("date"), find("fecha valor", "f. valor", "f.valor"), find("fecha operacion", "fecha"));
  const isDate = (c: string) => c.includes("date") || c.includes("fecha");
  // Amount: an exact header first, then one containing a money word but never a date column.
  // A Spanish credit column ("Abono", "Haber") wins over a signed "Importe".
  const amountCol = first(
    exact("credit", "amount", "paid", "paid in", "deposit", "credit amount"),
    cols.findIndex((c, i) => i !== dateCol && !c.includes("date") && ["credit", "amount", "paid"].some((n) => c.includes(n))),
    cols.findIndex((c) => !isDate(c) && ["abono", "haber"].some((n) => c.includes(n))),
    cols.findIndex((c) => !isDate(c) && ["importe", "cantidad"].some((n) => c.includes(n))),
  );
  const refCol = first(find("reference", "description", "details", "memo"), find("concepto", "descripcion", "observaciones", "referencia"));
  const txnCol = cols.findIndex((c) => /^(transaction|txn|bank)[ _]?(id|ref|reference|number)$|^id$/.test(c));
  if (cols.length < 2 || dateCol < 0 || amountCol < 0 || dateCol === amountCol) return null;
  return { dateCol, amountCol, refCol, txnCol };
}

const HEADER_SEARCH_ROWS = 15;

/**
 * Finds the header within the first rows (some banks put account details
 * above it) and the delimiter it uses (",", ";" or tab). The earliest header
 * wins; on the same row, the delimiter giving more cells, then ",".
 */
const isBlank = (cells: string[]) => cells.every((c) => !c.trim());

/**
 * Row alignment compares RAW cell counts: a row lines up with a header of
 * `n` cells when it has exactly `n` cells. Some exports end data lines (but
 * not the header) with a delimiter; that shape (n + 1 cells, the last one
 * empty) is accepted only when EVERY data row has it, decided once per file.
 * Trailing empty cells are never treated as padding row by row: a shifted
 * row whose last value is empty would otherwise pass (an unquoted
 * "1,200.00" read as 1.00).
 */
function rowWidth(header: string[], data: string[][]): { width: number; trailingEmpty: boolean } {
  const filled = data.filter((r) => !isBlank(r));
  const extra = filled.length > 0 && filled.every((r) => r.length === header.length + 1 && !r[header.length]!.trim());
  return { width: header.length + (extra ? 1 : 0), trailingEmpty: extra };
}
const alignedRow = (w: { width: number; trailingEmpty: boolean }) => (cells: string[]) =>
  isBlank(cells) || (cells.length === w.width && (!w.trailingEmpty || !cells[w.width - 1]!.trim()));

/**
 * A header names columns; it holds no dates or long numbers (an account
 * line such as "Movimientos desde fecha 01/11/2026, importe en EUR" is not a
 * header), and the next non-blank row splits into the same number of cells
 * (or one more, empty). "misaligned" means the names matched but that row
 * did not line up.
 */
function headerCandidate(rows: string[][], i: number): LedgerColumns | "misaligned" | null {
  const cells = rows[i]!;
  if (cells.some((c) => /\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}/.test(c) || /\d{5,}/.test(c))) return null;
  const columns = ledgerColumns(cells);
  if (!columns) return null;
  const next = rows.slice(i + 1).find((r) => !isBlank(r));
  if (next && next.length !== cells.length && !(next.length === cells.length + 1 && !next[cells.length]!.trim())) return "misaligned";
  return columns;
}

type HeaderSearch = { rows: string[][]; headerIndex: number; columns: LedgerColumns } | { ambiguous: true } | { misaligned: true } | null;

/**
 * Finds the header within the first rows (some banks put account details
 * above it) and the delimiter it uses (",", ";" or tab). The earliest header
 * wins; on the same row, the delimiter giving more cells. Two header rows in
 * the window (a period summary above the movements) refuse the file rather
 * than guessing which one holds the payments.
 */
function findLedgerHeader(csv: string): HeaderSearch {
  let best: { rows: string[][]; headerIndex: number; columns: LedgerColumns } | null = null;
  let misaligned = false;
  for (const delimiter of [",", ";", "\t"] as const) {
    const rows = parseCsv(csv, delimiter);
    for (let i = 0; i < Math.min(rows.length, HEADER_SEARCH_ROWS) && (!best || i <= best.headerIndex); i++) {
      const columns = headerCandidate(rows, i);
      if (columns === "misaligned") misaligned = true;
      if (!columns || columns === "misaligned") continue;
      // Same row under two delimiters: the one that splits it into more cells.
      if (!best || i < best.headerIndex || rows[i]!.length > best.rows[i]!.length) best = { rows, headerIndex: i, columns };
      break;
    }
  }
  if (!best) return misaligned ? { misaligned: true } : null;
  for (let j = best.headerIndex + 1; j < Math.min(best.rows.length, HEADER_SEARCH_ROWS); j++) {
    const other = headerCandidate(best.rows, j);
    if (other && other !== "misaligned") return { ambiguous: true };
  }
  return best;
}

/**
 * Imports a rent ledger or bank CSV with a header row (within the first 15
 * rows; ",", ";" or tab delimited). Columns are found by name, in English or
 * Spanish: a date column, an amount (or credit) column, and an optional
 * reference/description column. The file's decimal style ("1,234.56" or
 * "1.234,56") is taken from its unambiguous amounts; an amount it does not
 * settle is reported, never guessed. Debits are ignored (rent receipts only).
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
  const issues: ImportRowIssue[] = [];
  const rows: LedgerRow[] = [];
  const found = findLedgerHeader(input.csv);
  if (!found || "ambiguous" in found || "misaligned" in found) {
    const dataRows = Math.max(parseCsv(input.csv).length - 1, 0);
    const issue: ImportRowIssue = !found
      ? { row: 0, code: "missing_column", message: "The file needs a date column and an amount (or credit) column." }
      : "ambiguous" in found
        ? { row: 0, code: "ambiguous_header", message: "The file has more than one header row (perhaps a summary above the movements). Remove the summary rows and import again." }
        : { row: 1, code: "column_mismatch", message: "The row after the header has a different number of columns (a separator inside a value, or a summary line). Fix that row and import again." };
    return { payments: [], rows: [], issues: [issue], totals: { rows: dataRows, accepted: 0, ignored: dataRows, needsDecision: 0, amountMinor: 0 } };
  }
  const { dateCol, amountCol, refCol, txnCol } = found.columns;
  const data = found.rows.slice(found.headerIndex + 1);
  // A row that doesn't split into the header's cells has shifted columns (an
  // unquoted separator inside a value): it is reported, never read.
  const shape = rowWidth(found.rows[found.headerIndex]!, data);
  const aligned = alignedRow(shape);
  // Every amount cell counts, debits included, so the browser preview and the
  // server's re-parse of the same text always agree. When the unambiguous
  // amounts disagree (null style), each is still read in its only possible
  // style and every ambiguous one ("1.234") is rejected. FOUNDER DECISION TO CONFIRM.
  const detected = detectDecimalStyle(data.filter(aligned).map((cells) => cells[amountCol] ?? ""));
  const decimalStyle: DecimalStyle | null = detected === "conflict" ? null : (detected ?? (DOT_DECIMAL_CURRENCIES.has(input.currency) ? "dot" : null));
  const seenKeys = new Set<string>();
  const seenTxn = new Set<string>();
  data.forEach((cells, i) => {
    const row = i + 1;
    if (!aligned(cells)) return issues.push({ row, code: "column_mismatch", message: `Row ${row}: has ${cells.length} columns, the header has ${shape.width} (a separator inside a value, or a missing column). Not read.` });
    if (detected === "conflict") return issues.push({ row, code: "invalid_amount", message: `Row ${row}: the file mixes "1,50" and "1.50" amount styles; not read. Export it again in one format.` });
    const date = parseLedgerDate(cells[dateCol] ?? "");
    const amount = parseAmountMinor(cells[amountCol] ?? "", decimalStyle);
    const reference = (refCol >= 0 ? cells[refCol] ?? "" : "").trim().slice(0, 200);
    const transactionId = txnCol >= 0 ? (cells[txnCol] ?? "").trim().slice(0, 120) || null : null;
    if (!date) return issues.push({ row, code: "invalid_date", message: `Row ${row}: unrecognised date.` });
    if (amount === null) {
      const ambiguous = readAmount(cells[amountCol] ?? "").kind === "ambiguous";
      const message = ambiguous ? `Row ${row}: amount ${(cells[amountCol] ?? "").trim()} could be read two ways; write it with its cents (such as 1.234,00 or 1,234.00).` : `Row ${row}: unrecognised amount.`;
      return issues.push({ row, code: "invalid_amount", message });
    }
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
