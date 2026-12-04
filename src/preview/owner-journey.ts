import {
  intakeReport,
  recordDispatchStatus,
  remindersDue,
  requiredActions,
  simulatedInbox,
  tenancyDeadlines,
  type InboxItem,
  type MaintenanceCase,
  type PropertyCaseContext,
  type RequiredAction,
} from "@/modules/cases";
import { allocatePayments, importLedgerCsv, scheduleForTenancy, type LedgerImportResult, type RentCharge, type RentPayment, type TenancyBalance } from "@/modules/money";
import { tenancy } from "@/modules/records";

/**
 * The first integrated acceptance scenario, as one pure composition of the
 * real domain modules on SYNTHETIC data:
 *
 *   upload a synthetic lease → confirm extracted terms → establish a
 *   tenancy → generate the rent schedule → reconcile a payment → receive a
 *   simulated maintenance request → review the owner's required actions.
 *
 * Used by the local review surface (/preview/owner-journey) and by the
 * acceptance test. Nothing here is persisted, sent or deployed: the tenancy
 * tables arrive with Liam's consolidation, and every step that would write
 * is shown as the planned command instead.
 */

export const JOURNEY_TODAY = tenancy.FIXTURE_TODAY;

export const JOURNEY_CONTEXT: tenancy.OnboardingContext = {
  workspaceId: "preview-workspace",
  jurisdictionCode: "AU-NSW",
  timezone: "Australia/Sydney",
  currency: "AUD",
  sourceDocumentId: "doc-synthetic-lease",
  existingProperties: [],
};

export const JOURNEY_IDS = { propertyId: "prop-nsw", tenancyId: "ten-nsw", versionId: "ten-nsw-v1" } as const;

/** Step 3: establish the tenancy from owner-confirmed terms (in memory). */
export function establishFromTerms(terms: tenancy.TenancyTerms): { plan: tenancy.OnboardingPlan; tenancy: tenancy.TenancyRecord } {
  const plan = tenancy.planOnboarding(terms, JOURNEY_CONTEXT);
  const record = tenancy.establishTenancy({
    id: JOURNEY_IDS.tenancyId,
    propertyId: JOURNEY_IDS.propertyId,
    jurisdictionCode: JOURNEY_CONTEXT.jurisdictionCode!,
    versionId: JOURNEY_IDS.versionId,
    terms,
    sourceDocumentId: JOURNEY_CONTEXT.sourceDocumentId,
    participants: terms.tenantNames.value.map((name, i) => ({ partyId: `party-tenant-${i + 1}`, name, role: i === 0 ? "leaseholder" : "co_tenant" })),
    establishedOn: JOURNEY_TODAY,
  });
  return { plan, tenancy: record };
}

/** Step 4: the expected rent, from the confirmed terms only. */
export function journeySchedule(t: tenancy.TenancyRecord): RentCharge[] {
  return scheduleForTenancy(t, JOURNEY_TODAY);
}

/**
 * Step 5 input: a synthetic bank export. Earlier rent was paid as charged; the
 * latest Monday payment was short, one row is repeated, and one is a bank fee.
 */
export function syntheticBankCsv(charges: RentCharge[]): string {
  const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  const paid = charges.filter((c) => c.dueOn <= JOURNEY_TODAY);
  const last = paid.at(-1)!;
  const rows = paid.slice(0, -1).map((c) => `${dmy(c.dueOn)},RENT 14 EXAMPLE LN,${(c.amount.amountMinor / 100).toFixed(2)}`);
  rows.push(`${dmy(last.dueOn)},RENT 14 EXAMPLE LN,400.00`);
  rows.push(`${dmy(last.dueOn)},RENT 14 EXAMPLE LN,400.00`);
  rows.push(`${dmy(last.dueOn)},ACCOUNT FEE,-2.50`);
  return ["Date,Description,Amount", ...rows].join("\n");
}

export function importJourneyLedger(csv: string): LedgerImportResult {
  let n = 0;
  return importLedgerCsv({ csv, currency: "AUD", tenancyId: JOURNEY_IDS.tenancyId, source: "bank_import", newId: () => `pay-${++n}` });
}

export function reconcile(charges: RentCharge[], payments: RentPayment[]): TenancyBalance {
  return allocatePayments({ tenancyId: JOURNEY_IDS.tenancyId, currency: "AUD", charges, payments, asOf: JOURNEY_TODAY });
}

/** Step 6: the whole-house lease has no room-level rights, so the tenancy is affected as a whole. */
export const JOURNEY_CASE_CONTEXT: PropertyCaseContext = {
  propertyId: JOURNEY_IDS.propertyId,
  activeTenancyIds: [JOURNEY_IDS.tenancyId],
  spaceAccess: [],
  spaceParents: { kitchen: null, laundry: null, bathroom: null },
  spaceLabels: { kitchen: "Kitchen", laundry: "Laundry", bathroom: "Bathroom" },
};

export function simulatedMaintenance(): { message: InboxItem; case: MaintenanceCase } {
  const message = simulatedInbox()[0]!;
  const intake = intakeReport({
    ctx: JOURNEY_CASE_CONTEXT,
    existing: [],
    report: {
      id: "report-1",
      receivedAt: message.receivedAt,
      source: { kind: "simulated" },
      reportedByTenancyId: JOURNEY_IDS.tenancyId,
      summary: "Dishwasher leaking onto the kitchen floor",
      reportedSpaceIds: ["kitchen"],
      reportedAssetIds: [],
      safetySignals: [],
    },
    category: "appliance",
    caseId: "case-dishwasher",
  });
  if (intake.kind === "already_recorded") throw new Error("unexpected duplicate");
  let c = intake.case;
  // The dispatch workflow (Liam's) proposes a fictional contractor and waits for the owner. Nothing is sent.
  const dispatch = recordDispatchStatus(c, { dispatchId: "dispatch-1", status: "awaiting_owner", contactName: "Fictional Appliance Repairs", updatedAt: `${JOURNEY_TODAY}T09:05:00Z` });
  if (dispatch.ok) c = dispatch.case;
  return { message: { ...message, status: "linked", links: { caseId: c.id, tenancyId: JOURNEY_IDS.tenancyId } }, case: c };
}

/** Step 7: everything that needs the owner, from the modules' own outputs. */
export function journeyActions(input: { tenancy: tenancy.TenancyRecord; balance: TenancyBalance; maintenance: MaintenanceCase; inbox: InboxItem[] }): RequiredAction[] {
  // When the bond was received is not known from the agreement, so no lodgement deadline is invented;
  // "no lodgement recorded" comes from tenancy attention instead.
  const deadlines = tenancyDeadlines(input.tenancy, JOURNEY_TODAY, null);
  return requiredActions({
    today: JOURNEY_TODAY,
    tenancies: [input.tenancy],
    balances: [{ tenancyLabel: input.tenancy.label, balance: input.balance }],
    cases: [input.maintenance],
    inbox: input.inbox,
    reminders: remindersDue(deadlines, JOURNEY_TODAY, 90),
  });
}

/** The whole scenario without a UI, with the owner confirming every found term. Used by tests. */
export function runAcceptanceScenario(extracted: tenancy.ExtractedTermLike[]) {
  const review = tenancy.buildReview({ documentId: JOURNEY_CONTEXT.sourceDocumentId, extractedAt: `${JOURNEY_TODAY}T08:00:00Z`, terms: extracted });
  const confirmed = tenancy.confirmAllFound(review);
  const compiled = tenancy.compileTerms(confirmed, `${JOURNEY_TODAY}T08:10:00Z`);
  if (!compiled.ok) return { ok: false as const, review: confirmed, compiled };
  const { plan, tenancy: record } = establishFromTerms(compiled.terms);
  const charges = journeySchedule(record);
  const imported = importJourneyLedger(syntheticBankCsv(charges));
  const balance = reconcile(charges, imported.payments);
  const { message, case: maintenance } = simulatedMaintenance();
  const inbox = [message, ...simulatedInbox().slice(1)];
  const actions = journeyActions({ tenancy: record, balance, maintenance, inbox });
  return { ok: true as const, review: confirmed, terms: compiled.terms, plan, tenancy: record, charges, imported, balance, maintenance, inbox, actions };
}
