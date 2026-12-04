import type { Expense } from "@/modules/money";
import type { tenancy } from "@/modules/records";

import { deriveImpact } from "./impact";
import type { CaseCategory, CaseReport, DispatchLink, MaintenanceCase, PropertyCaseContext, Quote, RepairStatus, ResponsibilityStatus, Urgency } from "./types";

/**
 * Pure case commands. Each returns a new case or a typed refusal. No command
 * sends, dispatches, pays, or decides responsibility on its own.
 */

export type CaseResult = { ok: true; case: MaintenanceCase } | { ok: false; error: CaseError };
export type CaseError =
  | "invalid_transition"
  | "owner_confirmation_required"
  | "unknown_quote"
  | "quote_not_open"
  | "quote_expired"
  | "completion_date_required"
  | "expense_case_mismatch"
  | "nothing_to_link"
  | "unknown_space";

const ok = (c: MaintenanceCase): CaseResult => ({ ok: true, case: c });
const fail = (error: CaseError): CaseResult => ({ ok: false, error });
const log = (c: MaintenanceCase, at: string, kind: MaintenanceCase["events"][number]["kind"], detail: string): MaintenanceCase => ({
  ...c,
  events: [...c.events, { at, kind, detail }],
});

const OPEN: RepairStatus[] = ["reported", "triaged", "awaiting_quote", "awaiting_approval", "approved", "scheduled"];
export const isOpen = (c: MaintenanceCase) => OPEN.includes(c.repairStatus);

export const REPAIR_TRANSITIONS: Record<RepairStatus, RepairStatus[]> = {
  reported: ["triaged", "cancelled"],
  triaged: ["awaiting_quote", "awaiting_approval", "completed", "cancelled"],
  awaiting_quote: ["awaiting_approval", "cancelled"],
  awaiting_approval: ["approved", "awaiting_quote", "cancelled"],
  approved: ["scheduled", "completed", "cancelled"],
  scheduled: ["completed", "cancelled"],
  completed: ["closed", "triaged"],
  closed: [],
  cancelled: [],
};

// ---------------------------------------------------------------- intake

export type IntakeOutcome =
  | { kind: "opened"; case: MaintenanceCase }
  | { kind: "linked_to_existing"; case: MaintenanceCase; reason: string }
  | { kind: "already_recorded"; caseId: string };

const sourceKey = (r: CaseReport): string | null =>
  r.source.kind === "maintenance_request" ? `req:${r.source.requestId}` : r.source.kind === "maintenance_proposal" ? `prop:${r.source.idempotencyKey}` : null;

const URGENCY_FROM_SIGNALS = (signals: string[]): Urgency =>
  signals.some((s) => /gas|fire|smoke|electrocution|flood|sewage|no_power|structural/.test(s)) ? "emergency" : signals.length > 0 ? "urgent" : "routine";

/**
 * Turns a report into a case, or links it to an open case for the same
 * problem. A redelivered event (same request or proposal key) is recorded
 * once. Similarity is deliberately narrow: same category AND an overlapping
 * space or asset; anything else opens a new case the owner can merge.
 */
export function intakeReport(input: {
  ctx: PropertyCaseContext;
  existing: MaintenanceCase[];
  report: CaseReport;
  category: CaseCategory;
  caseId: string;
}): IntakeOutcome {
  const { ctx, report } = input;
  const key = sourceKey(report);
  if (key) {
    const dup = input.existing.find((c) => c.reports.some((r) => sourceKey(r) === key));
    if (dup) return { kind: "already_recorded", caseId: dup.id };
  }
  const reporter = report.reportedByTenancyId ? [report.reportedByTenancyId] : [];
  const knownSpaces = report.reportedSpaceIds.filter((s) => s in ctx.spaceLabels);

  const match = input.existing.find(
    (c) =>
      c.propertyId === ctx.propertyId &&
      isOpen(c) &&
      c.category === input.category &&
      (c.spaceIds.some((s) => knownSpaces.includes(s)) || c.assetIds.some((a) => report.reportedAssetIds.includes(a))),
  );
  if (match) {
    const spaceIds = [...new Set([...match.spaceIds, ...knownSpaces])];
    const reporters = [...new Set([...match.reports.map((r) => r.reportedByTenancyId).filter((x): x is string => !!x), ...reporter])];
    let c: MaintenanceCase = { ...match, reports: [...match.reports, report], spaceIds, affected: deriveImpact(ctx, spaceIds, reporters) };
    if (URGENCY_FROM_SIGNALS(report.safetySignals) === "emergency") c = { ...c, urgency: "emergency" };
    return { kind: "linked_to_existing", case: log(c, report.receivedAt, "report_linked", report.summary), reason: "Same kind of problem in the same place as an open case." };
  }

  const c: MaintenanceCase = {
    id: input.caseId,
    propertyId: ctx.propertyId,
    title: report.summary.slice(0, 120),
    category: input.category,
    urgency: URGENCY_FROM_SIGNALS(report.safetySignals),
    spaceIds: knownSpaces,
    assetIds: report.reportedAssetIds,
    locationCertainty: knownSpaces.length > 0 || report.reportedAssetIds.length > 0 ? "reported" : "unknown",
    repairStatus: "reported",
    responsibility: { status: "not_assessed" },
    affected: deriveImpact(ctx, knownSpaces, reporter),
    reports: [report],
    quotes: [],
    dispatches: [],
    expenseIds: [],
    completedOn: null,
    events: [],
  };
  return { kind: "opened", case: log(c, report.receivedAt, "opened", report.summary) };
}

// ---------------------------------------------------------------- triage and status

export function triage(
  c: MaintenanceCase,
  input: { ctx: PropertyCaseContext; at: string; spaceIds: string[]; assetIds: string[]; urgency: Urgency; title?: string },
): CaseResult {
  if (c.repairStatus !== "reported" && c.repairStatus !== "triaged") return fail("invalid_transition");
  if (input.spaceIds.some((s) => !(s in input.ctx.spaceLabels))) return fail("unknown_space");
  const reporters = c.reports.map((r) => r.reportedByTenancyId).filter((x): x is string => !!x);
  const next: MaintenanceCase = {
    ...c,
    title: input.title ?? c.title,
    spaceIds: input.spaceIds,
    assetIds: input.assetIds,
    urgency: input.urgency,
    locationCertainty: input.spaceIds.length || input.assetIds.length ? "confirmed" : "unknown",
    repairStatus: "triaged",
    affected: deriveImpact(input.ctx, input.spaceIds, reporters),
  };
  return ok(log(next, input.at, "triaged", `Location confirmed by owner; urgency ${input.urgency}.`));
}

export function setRepairStatus(c: MaintenanceCase, to: RepairStatus, input: { at: string; completedOn?: string; note?: string }): CaseResult {
  if (!REPAIR_TRANSITIONS[c.repairStatus].includes(to)) return fail("invalid_transition");
  if (to === "completed" && !input.completedOn) return fail("completion_date_required");
  const next: MaintenanceCase = { ...c, repairStatus: to, completedOn: to === "completed" ? input.completedOn! : to === "triaged" ? null : c.completedOn };
  return ok(log(next, input.at, "status_changed", `${c.repairStatus} → ${to}${input.note ? `: ${input.note}` : ""}`));
}

// ---------------------------------------------------------------- quotes and approvals

export function recordQuote(c: MaintenanceCase, quote: Omit<Quote, "status" | "decision">, at: string): CaseResult {
  if (!isOpen(c)) return fail("invalid_transition");
  const next: MaintenanceCase = {
    ...c,
    quotes: [...c.quotes, { ...quote, status: "proposed", decision: null }],
    repairStatus: c.repairStatus === "triaged" || c.repairStatus === "awaiting_quote" ? "awaiting_approval" : c.repairStatus,
  };
  return ok(log(next, at, "quote_recorded", `${quote.contractorName}: ${quote.scope}`));
}

/**
 * Only the owner approves or declines spending, explicitly. Approving one
 * quote supersedes the other open quotes. Approval does NOT contact the
 * contractor: sending goes through the central executor (not built).
 */
export function decideQuote(
  c: MaintenanceCase,
  input: { quoteId: string; decision: "approve" | "decline"; on: string; note: string; confirmedByOwner: boolean },
): CaseResult {
  if (input.confirmedByOwner !== true) return fail("owner_confirmation_required");
  const q = c.quotes.find((x) => x.id === input.quoteId);
  if (!q) return fail("unknown_quote");
  if (q.status !== "proposed") return fail("quote_not_open");
  if (input.decision === "approve" && q.validUntil !== null && q.validUntil < input.on) return fail("quote_expired");
  const decision = { by: "owner" as const, on: input.on, note: input.note };
  const quotes: Quote[] = c.quotes.map((x) =>
    x.id === q.id
      ? { ...x, status: input.decision === "approve" ? "approved" : "declined", decision }
      : input.decision === "approve" && x.status === "proposed"
        ? { ...x, status: "superseded" }
        : x,
  );
  const stillOpen = quotes.some((x) => x.status === "proposed");
  const repairStatus: RepairStatus =
    input.decision === "approve" ? "approved" : c.repairStatus === "awaiting_approval" && !stillOpen ? "awaiting_quote" : c.repairStatus;
  return ok(log({ ...c, quotes, repairStatus }, input.on, "quote_decided", `${input.decision === "approve" ? "Approved" : "Declined"} ${q.contractorName}`));
}

/**
 * Reads a dispatch attempt from Liam's maintenance_dispatches (input only).
 * A dispatch "scheduled" moves an approved case to scheduled; nothing else
 * is inferred (a delivered or accepted message does not complete a repair).
 */
export function recordDispatchStatus(c: MaintenanceCase, d: DispatchLink): CaseResult {
  const dispatches = [...c.dispatches.filter((x) => x.dispatchId !== d.dispatchId), d];
  const repairStatus: RepairStatus = d.status === "scheduled" && c.repairStatus === "approved" ? "scheduled" : c.repairStatus;
  return ok(log({ ...c, dispatches, repairStatus }, d.updatedAt, "dispatch_updated", `${d.contactName}: ${d.status}`));
}

// ---------------------------------------------------------------- responsibility (independent of repair)

/**
 * An agent may only PROPOSE responsibility; agreeing, disputing or clearing
 * it is the owner's record of what the people involved said.
 */
export function setResponsibility(c: MaintenanceCase, r: ResponsibilityStatus, input: { at: string; actor: "owner" | "agent" }): CaseResult {
  if (input.actor === "agent" && !(r.status === "proposed" && r.by === "agent")) return fail("owner_confirmation_required");
  return ok(log({ ...c, responsibility: r }, input.at, "responsibility_changed", r.status));
}

// ---------------------------------------------------------------- expenses

/**
 * The expense for an approved quote. It is "estimated" until the owner
 * records payment; the invoice is attached only if one was provided.
 */
export function expenseForApprovedQuote(
  c: MaintenanceCase,
  input: { expenseId: string; quoteId: string; incurredOn: string; paidOn: string | null; finalAmount?: tenancy.Money; invoiceDocumentId: string | null; tenancyId?: string | null },
): { ok: true; expense: Expense; case: MaintenanceCase } | { ok: false; error: CaseError } {
  const q = c.quotes.find((x) => x.id === input.quoteId);
  if (!q) return { ok: false, error: "unknown_quote" };
  if (q.status !== "approved") return { ok: false, error: "quote_not_open" };
  const expense: Expense = {
    id: input.expenseId,
    propertyId: c.propertyId,
    tenancyId: input.tenancyId ?? null,
    maintenanceCaseId: c.id,
    category: "repairs_maintenance",
    incurredOn: input.incurredOn,
    paidOn: input.paidOn,
    amount: input.finalAmount ?? q.amount,
    payee: q.contractorName,
    description: q.scope,
    invoiceDocumentId: input.invoiceDocumentId,
    status: input.paidOn ? (c.responsibility.status === "disputed" ? "disputed" : "recorded") : "estimated",
  };
  return { ok: true, expense, case: log({ ...c, expenseIds: [...c.expenseIds, expense.id] }, input.incurredOn, "expense_linked", expense.id) };
}

/** Merge a case the owner identifies as a duplicate into another; the duplicate is cancelled, reports move. */
export function mergeCases(target: MaintenanceCase, duplicate: MaintenanceCase, input: { ctx: PropertyCaseContext; at: string }): { target: MaintenanceCase; duplicate: MaintenanceCase } | { error: CaseError } {
  if (!isOpen(duplicate) || target.id === duplicate.id || target.propertyId !== duplicate.propertyId) return { error: "invalid_transition" };
  const spaceIds = [...new Set([...target.spaceIds, ...duplicate.spaceIds])];
  const reports = [...target.reports, ...duplicate.reports];
  const reporters = reports.map((r) => r.reportedByTenancyId).filter((x): x is string => !!x);
  return {
    target: log({ ...target, spaceIds, reports, affected: deriveImpact(input.ctx, spaceIds, reporters) }, input.at, "report_linked", `Merged ${duplicate.id}`),
    duplicate: log({ ...duplicate, repairStatus: "cancelled" }, input.at, "status_changed", `Merged into ${target.id}`),
  };
}
