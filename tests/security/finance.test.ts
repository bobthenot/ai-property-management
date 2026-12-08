import { createHash } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import { DOCUMENT_BUCKET, processNextLeaseExtraction } from "../../src/intelligence/lease-intake-worker";
import { EXPENSE_CATEGORIES, importLedgerCsv, importPayments, propertyFinanceSummary, recordPayment, tenancyFinance } from "../../src/modules/money";
import { LEASE, fakeLlm, sha } from "../support/fake-lease";
import { admin, createTestUser, createWorkspace, grant, runId, signIn, type UserClient } from "../support/local";
import { activate, enterTerms } from "../support/tenancy";

/**
 * Persistent finance through the real Data API (Phase 2): payments are
 * observed records with source identity; expected rent is derived from the
 * activated agreement; nothing is marked received because rent is due.
 * Synthetic values only.
 */

let owner: UserClient;
let viewer: UserClient;
let outsider: UserClient;
let workspaceId: string;
let propertyId: string;
let tenancyId: string;
let draftTenancyId: string;
const meta = () => ({ correlationId: crypto.randomUUID() });

async function uploadLease(body: string) {
  const bytes = Buffer.from(body);
  const reserved = await owner.rpc("reserve_lease_document", {
    p_property_id: propertyId, p_original_name: "lease.txt", p_media_type: "text/plain",
    p_byte_size: bytes.length, p_sha256: sha(bytes), p_tenancy_label: "Finance tenancy",
  });
  if (reserved.error) throw new Error(reserved.error.message);
  const doc = (reserved.data as { document: { id: string; object_key: string } }).document;
  await owner.storage.from(DOCUMENT_BUCKET).upload(doc.object_key, bytes, { contentType: "text/plain" });
  const fin = await owner.rpc("finalize_lease_document", { p_document_id: doc.id });
  if (fin.error) throw new Error(fin.error.message);
  for (;;) if ((await processNextLeaseExtraction({ db: admin(), llm: fakeLlm(), model: "fake" })).status === "idle") break;
  return fin.data as { lease_version: { id: string; tenancy_id: string } };
}

async function auditCount() {
  const { count } = await owner.from("audit_events").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId);
  return count ?? 0;
}

beforeAll(async () => {
  const [o, v, x] = await Promise.all([createTestUser("fin-owner"), createTestUser("fin-viewer"), createTestUser("fin-outsider")]);
  const ws = await createWorkspace("Finance");
  const other = await createWorkspace("Finance outsider");
  workspaceId = ws.id;
  await grant(ws.id, o, "owner", "Owner (test)");
  await grant(ws.id, v, "viewer", "Viewer (test)");
  await grant(other.id, x, "owner", "Outsider (test)");
  [owner, viewer, outsider] = await Promise.all([signIn(o), signIn(v), signIn(x)]);
  const p = await owner.rpc("create_property", {
    p_workspace_id: ws.id, p_label: `Finance house ${runId} (fictional)`, p_jurisdiction_code: "US-CA",
    p_timezone: "America/Los_Angeles", p_currency: "USD",
  });
  if (p.error) throw new Error(p.error.message);
  propertyId = p.data.id;

  const lease = await uploadLease(`${LEASE}\nFinance ${runId}`);
  await enterTerms(owner, lease.lease_version.id, {
    tenantNames: ["Alex Example"], premises: "12 Test Street, Unit 3", termType: "fixed", start: "2026-01-01", end: "2026-12-31",
    rentMinor: 240000, currency: "USD", frequency: "monthly", dueDay: "1",
  });
  const act = await activate(owner, lease.lease_version.id);
  if (act.error) throw new Error(act.error.message);
  tenancyId = lease.lease_version.tenancy_id;
  // A draft on a part of the property, never activated.
  const draft = await uploadLease(`${LEASE}\nDraft ${runId}`);
  draftTenancyId = draft.lease_version.tenancy_id;
});

describe("expected rent is derived from the activated agreement only", () => {
  it("rent due is not rent received", async () => {
    const f = await tenancyFinance(owner, workspaceId, tenancyId, "2026-12-03");
    expect(f.charges).toHaveLength(12);
    expect(f.balance).toMatchObject({ expectedToDateMinor: 2_880_000, receivedMinor: 0, arrearsMinor: 2_880_000, paidTo: null });
    expect(f.upcoming).toEqual([]); // the fixed term ends 2026-12-31 and the property is not under a continuing-periodic rule
  });

  it("a draft tenancy has no schedule and accepts no payments", async () => {
    const f = await tenancyFinance(owner, workspaceId, draftTenancyId, "2026-12-03");
    expect(f.charges).toEqual([]);
    const r = await owner.rpc("record_payment", { p_tenancy_id: draftTenancyId, p_received_on: "2026-12-01", p_amount_minor: 1000 });
    expect(r.error?.message).toBe("tenancy_not_active");
  });
});

describe("payments", () => {
  it("a manual payment is recorded once per idempotency key, and similar payments need confirmation", async () => {
    const key = `pay-${runId}`;
    const a = await recordPayment(owner, tenancyId, { receivedOn: "2026-01-01", amountMinor: 240000, reference: "Rent Jan" }, { ...meta(), idempotencyKey: key });
    const b = await recordPayment(owner, tenancyId, { receivedOn: "2026-01-01", amountMinor: 240000, reference: "Rent Jan" }, { ...meta(), idempotencyKey: key });
    expect(b.id).toBe(a.id);
    const before = await auditCount();
    const similar = await owner.rpc("record_payment", { p_tenancy_id: tenancyId, p_received_on: "2026-01-01", p_amount_minor: 240000, p_reference: "rent  JAN" });
    expect(similar.error?.message).toBe("possible_duplicate_payment");
    expect(await auditCount()).toBe(before);
    const kept = await owner.rpc("record_payment", { p_tenancy_id: tenancyId, p_received_on: "2026-01-01", p_amount_minor: 240000, p_reference: "rent JAN", p_keep_if_similar: true });
    expect(kept.error).toBeNull();
    expect((kept.data as { payment: { kept_despite_similarity: boolean } }).payment.kept_despite_similarity).toBe(true);
  });

  it("viewers and outsiders cannot record or see payments", async () => {
    expect((await viewer.rpc("record_payment", { p_tenancy_id: tenancyId, p_received_on: "2026-02-01", p_amount_minor: 1 })).error).toBeTruthy();
    expect((await outsider.rpc("record_payment", { p_tenancy_id: tenancyId, p_received_on: "2026-02-01", p_amount_minor: 1 })).error?.message).toBe("not_found");
    const { data } = await outsider.from("payments_received").select("id").eq("tenancy_id", tenancyId);
    expect(data).toEqual([]);
  });

  it("a payment's amount never changes; a reversal needs a reason and keeps the record", async () => {
    const { data: rows } = await owner.from("payments_received").select("id, version").eq("tenancy_id", tenancyId).eq("kept_despite_similarity", true);
    const p = rows![0]!;
    expect((await owner.from("payments_received").update({ amount_minor: 1 }).eq("id", p.id).select()).data ?? []).toEqual([]);
    expect((await owner.rpc("reverse_payment", { p_payment_id: p.id, p_expected_version: p.version, p_reason: "" })).error?.message).toBe("reason_required");
    const r = await owner.rpc("reverse_payment", { p_payment_id: p.id, p_expected_version: p.version, p_reason: "Entered twice by mistake" });
    expect(r.error).toBeNull();
    expect((await owner.rpc("reverse_payment", { p_payment_id: p.id, p_expected_version: p.version + 1, p_reason: "again" })).error?.message).toBe("payment_reversed");
    const f = await tenancyFinance(owner, workspaceId, tenancyId, "2026-12-03");
    expect(f.balance?.receivedMinor).toBe(240000);
    expect(f.payments.filter((x) => x.status === "reversed")).toHaveLength(1);
  });
});

describe("CSV import", () => {
  const months = ["02", "03", "04", "05", "06", "07", "08", "09", "10", "11"];
  const csv = [
    "Date,Description,Amount,Transaction ID",
    ...months.map((m) => `01/${m}/2026,RENT 12 TEST ST,"2,400.00",TX-${m}-${runId}`),
    `01/11/2026,RENT 12 TEST ST,"2,400.00",`,
    "15/11/2026,Bank fee,-5.00,",
  ].join("\n");
  const fileSha = createHash("sha256").update(csv).digest("hex");

  it("rows that look like other payments must be decided; an undecided import records nothing", async () => {
    const preview = importLedgerCsv({ csv, currency: "USD", tenancyId, source: "bank_import", newId: () => crypto.randomUUID() });
    expect(preview.rows.filter((r) => r.similarity !== "none").map((r) => r.row)).toEqual([11]);
    const before = await auditCount();
    const undecided = await owner.rpc("import_payments", {
      p_tenancy_id: tenancyId, p_file_name: "bank.csv", p_file_sha256: fileSha, p_row_count: 12,
      p_rows: preview.rows.map((r) => ({ row: r.row, receivedOn: r.receivedOn, amountMinor: r.amountMinor, reference: r.reference, transactionId: r.transactionId })) as never,
    });
    expect(undecided.error?.message).toBe("duplicates_unresolved");
    expect(await auditCount()).toBe(before);
    const { count } = await owner.from("payments_received").select("id", { count: "exact", head: true }).eq("tenancy_id", tenancyId).eq("source", "import");
    expect(count).toBe(0);
  });

  it("a decided import is recorded atomically with row identity; the same file again changes nothing", async () => {
    // The server parses and hashes the file itself.
    const done = await importPayments(owner, tenancyId, { fileName: "bank.csv", csv, decisions: [{ row: 11, resolution: "skip" }] }, meta());
    expect(done).toMatchObject({ recorded: 10, skipped: 1, alreadyImported: false });
    const { data: batch } = await owner.from("payment_import_batches").select("source_sha256").eq("id", done.batchId).single();
    expect(batch?.source_sha256).toBe(fileSha);
    const again = await importPayments(owner, tenancyId, { fileName: "bank.csv", csv, decisions: [{ row: 11, resolution: "skip" }] }, meta());
    expect(again).toMatchObject({ batchId: done.batchId, alreadyImported: true });
    const { data } = await owner.from("payments_received").select("source_row_number, source_transaction_id").eq("import_batch_id", done.batchId).order("source_row_number");
    expect(data?.map((r) => r.source_row_number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // The same bank transactions in a different file are definite duplicates.
    const other = `${csv}\n`;
    const otherPreview = importLedgerCsv({ csv: other, currency: "USD", tenancyId, source: "bank_import", newId: () => crypto.randomUUID(), knownTransactionIds: new Set(data!.map((r) => r.source_transaction_id!)) });
    expect(otherPreview.issues.filter((i) => i.code === "duplicate_transaction")).toHaveLength(10);
  });

  it("the derived balance reflects only what was recorded", async () => {
    const f = await tenancyFinance(owner, workspaceId, tenancyId, "2026-12-03");
    expect(f.balance).toMatchObject({ expectedToDateMinor: 2_880_000, receivedMinor: 2_640_000, arrearsMinor: 240_000, creditMinor: 0, paidTo: "2026-11-30" });
    expect(f.balance?.charges.at(-1)).toMatchObject({ status: "unpaid", overdue: true });
  });
});

describe("expenses and summaries", () => {
  it("expenses are recorded by command; estimates are excluded from the summary; void keeps history", async () => {
    const e = await owner.rpc("record_expense", {
      p_property_id: propertyId, p_category: "repairs_maintenance", p_payee: "Fictional Plumbing", p_description: "Fix tap",
      p_incurred_on: "2026-06-10", p_paid_on: "2026-06-12", p_amount_minor: 18000, p_status: "recorded",
    });
    expect(e.error).toBeNull();
    const est = await owner.rpc("record_expense", {
      p_property_id: propertyId, p_category: "gardening", p_payee: "Fictional Gardens", p_description: "Quote only",
      p_incurred_on: "2026-07-01", p_amount_minor: 5000, p_status: "estimated",
    });
    expect(est.error).toBeNull();
    expect((await viewer.rpc("record_expense", { p_property_id: propertyId, p_category: "other", p_payee: "x", p_description: "x", p_incurred_on: "2026-07-01", p_amount_minor: 1, p_status: "recorded" })).error).toBeTruthy();
    const summary = await propertyFinanceSummary(owner, workspaceId, { id: propertyId, currency: "USD" }, { from: "2026-01-01", to: "2026-12-31" });
    expect(summary).toMatchObject({ incomeMinor: 2_640_000, expensesMinor: 18000, netMinor: 2_622_000, expensesWithoutInvoice: 1, estimatedExcluded: 1 });
    const v = await owner.rpc("update_expense", { p_expense_id: e.data!.id, p_expected_version: e.data!.version, p_status: "void" });
    expect(v.error).toBeNull();
    expect((await owner.rpc("update_expense", { p_expense_id: e.data!.id, p_expected_version: v.data!.version, p_status: "recorded" })).error?.message).toBe("expense_void");
  });

  it("every category the app offers is accepted by the database", async () => {
    for (const category of EXPENSE_CATEGORIES) {
      const r = await owner.rpc("record_expense", {
        p_property_id: propertyId, p_category: category, p_payee: "Fictional Payee", p_description: `Category ${category}`,
        p_incurred_on: "2026-06-15", p_paid_on: "2026-06-15", p_amount_minor: 100, p_status: "recorded",
      });
      expect(r.error, category).toBeNull();
      expect((await owner.rpc("update_expense", { p_expense_id: r.data!.id, p_expected_version: r.data!.version, p_status: "void" })).error).toBeNull();
    }
  });
});

describe("review fixes", () => {
  it("a payment cannot be dated in the future or more than a year before the tenancy", async () => {
    const future = await owner.rpc("record_payment", { p_tenancy_id: tenancyId, p_received_on: "2099-01-01", p_amount_minor: 100, p_reference: "FUTURE" });
    expect(future.error?.message).toBe("invalid_field");
    const ancient = await owner.rpc("record_payment", { p_tenancy_id: tenancyId, p_received_on: "2001-01-01", p_amount_minor: 100, p_reference: "OLD" });
    expect(ancient.error?.message).toBe("invalid_field");
  });

  it("a skipped look-alike row still marks its bank transaction id", async () => {
    const day = "2026-12-02";
    await recordPayment(owner, tenancyId, { receivedOn: day, amountMinor: 1234, reference: "LOOKALIKE" }, meta());
    // The second row reuses the first row's bank transaction id: the server's parser drops it,
    // and the skipped look-alike records nothing.
    const csv = ["Date,Description,Amount,Transaction ID", `02/12/2026,LOOKALIKE,12.34,TX-L-${runId}`, `03/12/2026,OTHER,9.99,TX-L-${runId}`].join("\n");
    const done = await importPayments(owner, tenancyId, { fileName: "lookalike.csv", csv, decisions: [{ row: 1, resolution: "skip" }] }, meta());
    expect(done).toMatchObject({ recorded: 0, skipped: 1 });
  });
});
