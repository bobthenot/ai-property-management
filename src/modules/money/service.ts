import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { DomainError, fromDatabaseError } from "@/modules/governance";
import { getTenancy, type TenancyDetail } from "@/modules/records";

import { allocatePayments, type TenancyBalance } from "./allocation";
import { addDays } from "./dates";
import { propertySummary, type Expense, type ExpenseCategory, type PropertySummary } from "./expenses";
import { scheduleForTenancy, type RentCharge } from "./schedule";
import { importLedgerCsv, type RentPayment } from "./transactions";

/**
 * Persistent finance (Phase 2). Observed money (payments, imports, expenses)
 * is stored through database commands; expected rent and the allocation of
 * payments to it are DERIVED here from the activated agreements' frozen
 * terms and the recorded, non-reversed payments, with the deterministic
 * functions in this module. Nothing here moves money.
 */

type Client = SupabaseClient<Database>;

function fail(error: unknown): never {
  throw fromDatabaseError(error as { code?: string; message?: string; details?: string });
}

/**
 * Every row of a list query, read in pages. The Data API caps one response at
 * max_rows (1000 by default) and truncates silently, which made balances and
 * totals wrong once a workspace held more rows than that (audit M6). The
 * query must have a total order (a unique column last) so pages never
 * overlap or skip rows.
 */
export const LIST_PAGE_SIZE = 500;
export async function readAllPages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += LIST_PAGE_SIZE) {
    const { data, error } = await page(from, from + LIST_PAGE_SIZE - 1);
    if (error) fail(error);
    rows.push(...(data ?? []));
    if ((data ?? []).length < LIST_PAGE_SIZE) return rows;
  }
}

/** Rent schedule conventions version (documented in docs/platform/finance.md). */
export const SCHEDULE_CONVENTIONS = "rent-schedule@2026-12-05.1";

export interface PaymentRecord {
  id: string;
  tenancyId: string;
  receivedOn: string;
  amountMinor: number;
  currency: string;
  reference: string | null;
  source: "manual" | "import";
  importBatchId: string | null;
  sourceRowNumber: number | null;
  sourceTransactionId: string | null;
  keptDespiteSimilarity: boolean;
  status: "recorded" | "reversed";
  reversalReason: string | null;
  similarityKey: string;
  version: number;
}

type PaymentRow = Database["public"]["Tables"]["payments_received"]["Row"];
const toPayment = (p: PaymentRow): PaymentRecord => ({
  id: p.id,
  tenancyId: p.tenancy_id,
  receivedOn: p.received_on,
  amountMinor: Number(p.amount_minor),
  currency: p.currency,
  reference: p.reference,
  source: p.source as PaymentRecord["source"],
  importBatchId: p.import_batch_id,
  sourceRowNumber: p.source_row_number,
  sourceTransactionId: p.source_transaction_id,
  keptDespiteSimilarity: p.kept_despite_similarity,
  status: p.status as PaymentRecord["status"],
  reversalReason: p.reversal_reason,
  similarityKey: p.similarity_key,
  version: p.version,
});

const toDomainPayment = (p: PaymentRecord): RentPayment => ({
  id: p.id,
  tenancyId: p.tenancyId,
  receivedOn: p.receivedOn,
  amount: { amountMinor: p.amountMinor, currency: p.currency },
  reference: p.reference ?? "",
  source: p.source === "manual" ? "owner_entry" : "bank_import",
  sourceKey: p.similarityKey,
});

export async function listPayments(client: Client, workspaceId: string, tenancyIds: string[]): Promise<PaymentRecord[]> {
  if (tenancyIds.length === 0) return [];
  const data = await readAllPages((from, to) =>
    client.from("payments_received").select("*").eq("workspace_id", workspaceId)
      .in("tenancy_id", tenancyIds).order("received_on").order("created_at").order("id").range(from, to));
  return data.map(toPayment);
}

export interface TenancyFinance {
  tenancy: TenancyDetail;
  asOf: string;
  conventions: string;
  /** Expected rent up to asOf plus the next two periods; empty for a draft. */
  charges: RentCharge[];
  /** Every charge due on or before asOf + 70 days (for "this month" and upcoming views). */
  scheduled: RentCharge[];
  balance: TenancyBalance | null;
  payments: PaymentRecord[];
  upcoming: RentCharge[];
}

/** Local date in a time zone, for "today" in a property's own calendar. */
export function localDate(timezone: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

export async function tenancyFinance(client: Client, workspaceId: string, tenancyId: string, asOf?: string): Promise<TenancyFinance> {
  const tenancy = await getTenancy(client, workspaceId, tenancyId);
  const today = asOf ?? localDate(tenancy.timezone);
  const payments = await listPayments(client, workspaceId, [tenancyId]);
  if (!tenancy.record) return { tenancy, asOf: today, conventions: SCHEDULE_CONVENTIONS, charges: [], scheduled: [], balance: null, payments, upcoming: [] };
  const horizon = addDays(today, 70);
  const all = scheduleForTenancy(tenancy.record, horizon);
  const charges = all.filter((c) => c.dueOn <= today);
  const upcoming = all.filter((c) => c.dueOn > today).slice(0, 2);
  const balance = allocatePayments({
    tenancyId,
    currency: tenancy.currency,
    charges: all,
    payments: payments.filter((p) => p.status === "recorded").map(toDomainPayment),
    asOf: today,
  });
  return { tenancy, asOf: today, conventions: SCHEDULE_CONVENTIONS, charges, scheduled: all, balance, payments, upcoming };
}

// ---------------------------------------------------------------- payment commands

export async function recordPayment(
  client: Client,
  tenancyId: string,
  input: { receivedOn: string; amountMinor: number; reference?: string | null; transactionId?: string | null; keepIfSimilar?: boolean },
  meta: { correlationId: string; idempotencyKey?: string | null },
): Promise<PaymentRecord> {
  const r = await client.rpc("record_payment", {
    p_tenancy_id: tenancyId,
    p_received_on: input.receivedOn,
    p_amount_minor: input.amountMinor,
    ...(input.reference ? { p_reference: input.reference } : {}),
    ...(input.transactionId ? { p_source_transaction_id: input.transactionId } : {}),
    p_keep_if_similar: input.keepIfSimilar ?? false,
    ...(meta.idempotencyKey ? { p_idempotency_key: meta.idempotencyKey } : {}),
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  return toPayment((r.data as unknown as { payment: PaymentRow }).payment);
}

export interface ImportDecision {
  row: number;
  resolution: "keep" | "skip";
}

/** Records parsed rows of one file, all or nothing. Rows that look alike need a decision. */
/**
 * Imports a bank or ledger export. The server reads the file itself: the
 * SHA-256 (duplicate-file check) and the rows are computed here from the
 * uploaded text, so they cannot disagree. The browser's preview uses the
 * same parser; the owner's keep/skip decisions are keyed by row number.
 */
export async function importPayments(
  client: Client,
  tenancyId: string,
  input: { fileName: string; csv: string; decisions: ImportDecision[] },
  meta: { correlationId: string },
): Promise<{ batchId: string; recorded: number; skipped: number; alreadyImported: boolean }> {
  const t = await client.from("tenancies").select("property_id, properties(currency)").eq("id", tenancyId).maybeSingle();
  if (t.error) fail(t.error);
  const currency = (t.data?.properties as { currency: string } | null)?.currency;
  if (!currency) throw new DomainError(404, "not_found", { entity: "tenancy" });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input.csv));
  const fileSha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const parsed = importLedgerCsv({ csv: input.csv, currency, tenancyId, source: "bank_import", newId: () => crypto.randomUUID() });
  const decided = new Map(input.decisions.map((d) => [d.row, d.resolution]));
  const rows = parsed.rows.map((r) => ({
    row: r.row,
    receivedOn: r.receivedOn,
    amountMinor: r.amountMinor,
    reference: r.reference || null,
    transactionId: r.transactionId,
    resolution: decided.get(r.row) ?? null,
  }));
  const res = await client.rpc("import_payments", {
    p_tenancy_id: tenancyId,
    p_file_name: input.fileName,
    p_file_sha256: fileSha256,
    p_row_count: parsed.totals.rows,
    p_rows: rows as never,
    p_correlation_id: meta.correlationId,
  });
  if (res.error) fail(res.error);
  const d = res.data as unknown as { batch: { id: string; recorded_count: number; skipped_count: number }; already_imported: boolean };
  return { batchId: d.batch.id, recorded: d.batch.recorded_count, skipped: d.batch.skipped_count, alreadyImported: d.already_imported };
}

export async function reversePayment(client: Client, paymentId: string, input: { expectedVersion: number; reason: string }, meta: { correlationId: string }) {
  const r = await client.rpc("reverse_payment", { p_payment_id: paymentId, p_expected_version: input.expectedVersion, p_reason: input.reason, p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
  return toPayment(r.data as PaymentRow);
}

// ---------------------------------------------------------------- expenses

export interface ExpenseRecord extends Omit<Expense, "status"> {
  status: Expense["status"] | "void";
  version: number;
  sourceKind: string;
}

type ExpenseRow = Database["public"]["Tables"]["expenses"]["Row"];
const toExpense = (e: ExpenseRow): ExpenseRecord => ({
  id: e.id,
  propertyId: e.property_id,
  tenancyId: e.tenancy_id,
  maintenanceCaseId: e.source_kind === "maintenance_case" ? e.source_id : null,
  category: e.category as ExpenseCategory,
  incurredOn: e.incurred_on,
  paidOn: e.paid_on,
  amount: { amountMinor: Number(e.amount_minor), currency: e.currency },
  payee: e.payee,
  description: e.description,
  invoiceDocumentId: e.invoice_document_id,
  status: e.status as ExpenseRecord["status"],
  version: e.version,
  sourceKind: e.source_kind,
});

export async function listExpenses(client: Client, workspaceId: string, propertyId?: string): Promise<ExpenseRecord[]> {
  const data = await readAllPages((from, to) => {
    let q = client.from("expenses").select("*").eq("workspace_id", workspaceId);
    if (propertyId) q = q.eq("property_id", propertyId);
    return q.order("incurred_on", { ascending: false }).order("id").range(from, to);
  });
  return data.map(toExpense);
}

export async function recordExpense(
  client: Client,
  propertyId: string,
  input: { tenancyId?: string | null; category: ExpenseCategory; payee: string; description: string; incurredOn: string; paidOn?: string | null; amountMinor: number; status: "estimated" | "recorded" | "disputed"; invoiceDocumentId?: string | null },
  meta: { correlationId: string; idempotencyKey?: string | null },
): Promise<ExpenseRecord> {
  const r = await client.rpc("record_expense", {
    p_property_id: propertyId,
    p_category: input.category,
    p_payee: input.payee,
    p_description: input.description,
    p_incurred_on: input.incurredOn,
    p_amount_minor: input.amountMinor,
    p_status: input.status,
    ...(input.tenancyId ? { p_tenancy_id: input.tenancyId } : {}),
    ...(input.paidOn ? { p_paid_on: input.paidOn } : {}),
    ...(input.invoiceDocumentId ? { p_invoice_document_id: input.invoiceDocumentId } : {}),
    ...(meta.idempotencyKey ? { p_idempotency_key: meta.idempotencyKey } : {}),
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  return toExpense(r.data as ExpenseRow);
}

export async function updateExpense(
  client: Client,
  expenseId: string,
  input: { expectedVersion: number; status?: ExpenseRecord["status"]; paidOn?: string | null; invoiceDocumentId?: string | null },
  meta: { correlationId: string },
): Promise<ExpenseRecord> {
  const r = await client.rpc("update_expense", {
    p_expense_id: expenseId,
    p_expected_version: input.expectedVersion,
    ...(input.status ? { p_status: input.status } : {}),
    ...(input.paidOn ? { p_paid_on: input.paidOn } : {}),
    ...(input.invoiceDocumentId ? { p_invoice_document_id: input.invoiceDocumentId } : {}),
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  return toExpense(r.data as ExpenseRow);
}

// ---------------------------------------------------------------- property summary

export async function propertyFinanceSummary(
  client: Client,
  workspaceId: string,
  property: { id: string; currency: string },
  range: { from: string; to: string },
): Promise<PropertySummary> {
  const { data: tenancies, error } = await client.from("tenancies").select("id").eq("workspace_id", workspaceId).eq("property_id", property.id).in("status", ["active", "ended"]);
  if (error) fail(error);
  const ids = (tenancies ?? []).map((t) => t.id);
  const [payments, expenses] = await Promise.all([listPayments(client, workspaceId, ids), listExpenses(client, workspaceId, property.id)]);
  return propertySummary({
    propertyId: property.id,
    tenancyIds: ids,
    currency: property.currency,
    from: range.from,
    to: range.to,
    payments: payments.filter((p) => p.status === "recorded").map(toDomainPayment),
    expenses: expenses.filter((e): e is ExpenseRecord & { status: Expense["status"] } => e.status !== "void"),
  });
}

export function assertSameWorkspace(actual: string, expected: string): void {
  if (actual !== expected) throw new DomainError(404, "not_found");
}
