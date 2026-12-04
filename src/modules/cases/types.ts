import type { tenancy } from "@/modules/records";

/**
 * Maintenance cases (Priority 4). A case is the owner's record of a repair
 * problem. It sits ABOVE Liam's intake: a logged `maintenance_requests` row
 * or a `maintenanceProposalV1` becomes a report on a case, and his
 * `maintenance_dispatches` status is read as input. Nothing here sends a
 * message, dispatches a contractor or pays anyone.
 *
 * Three things are tracked independently, because they resolve at
 * different times and by different people:
 *   - repair status (is it fixed?),
 *   - responsibility (who pays / whose fault; never decided by a model),
 *   - impact (which tenancies are affected, and how).
 */

/** Same vocabulary as maintenanceProposalV1.category. */
export const CASE_CATEGORIES = ["appliance", "plumbing", "electrical", "heating_cooling", "structure", "pest", "safety", "other"] as const;
export type CaseCategory = (typeof CASE_CATEGORIES)[number];

/** Same vocabulary as Liam's request urgency. */
export type Urgency = "routine" | "urgent" | "emergency";

/** Mirrors Liam's DISPATCH_STATUSES (maintenance-dispatch contract); read-only input here. */
export const DISPATCH_STATUSES = ["awaiting_owner", "sent", "accepted", "scheduled", "declined", "timed_out", "failed", "owner_declined", "cancelled"] as const;
export type DispatchStatus = (typeof DISPATCH_STATUSES)[number];

export type RepairStatus = "reported" | "triaged" | "awaiting_quote" | "awaiting_approval" | "approved" | "scheduled" | "completed" | "closed" | "cancelled";

export type ResponsibilityStatus =
  | { status: "not_assessed" }
  | { status: "proposed"; party: ResponsibleParty; by: "owner" | "agent"; reason: string }
  | { status: "agreed"; party: ResponsibleParty; agreedOn: string; note: string }
  | { status: "disputed"; claimed: ResponsibleParty; disputedBy: "tenant" | "owner" | "contractor"; since: string; note: string };
export type ResponsibleParty = "landlord" | "tenant" | "shared" | "third_party" | "unknown";

export type ReportSource =
  | { kind: "maintenance_request"; requestId: string }
  | { kind: "maintenance_proposal"; idempotencyKey: string }
  | { kind: "owner_entry" }
  | { kind: "simulated" };

export interface CaseReport {
  id: string;
  receivedAt: string;
  source: ReportSource;
  /** Who reported it, when known (party or tenancy reference; never a raw phone number). */
  reportedByTenancyId: string | null;
  summary: string;
  reportedSpaceIds: string[];
  reportedAssetIds: string[];
  safetySignals: string[];
}

export type ImpactBasis = "exclusive_space" | "shared_space" | "whole_premises" | "reported_by" | "location_unknown";
export interface AffectedTenancy {
  tenancyId: string;
  basis: ImpactBasis;
}

export interface Quote {
  id: string;
  contractorPartyId: string;
  contractorName: string;
  amount: tenancy.Money;
  scope: string;
  receivedOn: string;
  validUntil: string | null;
  documentId: string | null;
  status: "proposed" | "approved" | "declined" | "superseded";
  decision: { by: "owner"; on: string; note: string } | null;
}

export interface DispatchLink {
  dispatchId: string;
  status: DispatchStatus;
  contactName: string;
  updatedAt: string;
}

export type CaseEvent =
  | { at: string; kind: "opened" | "report_linked" | "triaged" | "status_changed" | "quote_recorded" | "quote_decided" | "dispatch_updated" | "responsibility_changed" | "impact_updated" | "expense_linked" | "note"; detail: string };

export interface MaintenanceCase {
  id: string;
  propertyId: string;
  title: string;
  category: CaseCategory;
  urgency: Urgency;
  /** Spaces and assets as confirmed by the owner (reports keep what was reported). */
  spaceIds: string[];
  assetIds: string[];
  locationCertainty: "confirmed" | "reported" | "unknown";
  repairStatus: RepairStatus;
  responsibility: ResponsibilityStatus;
  affected: AffectedTenancy[];
  reports: CaseReport[];
  quotes: Quote[];
  dispatches: DispatchLink[];
  expenseIds: string[];
  completedOn: string | null;
  events: CaseEvent[];
}

/** How each tenancy reaches each space. Supplied by occupancy (optional) or the owner. */
export interface SpaceAccess {
  tenancyId: string;
  spaceId: string;
  kind: "exclusive" | "shared";
}

/** What the platform knows about the property when a report arrives. */
export interface PropertyCaseContext {
  propertyId: string;
  activeTenancyIds: string[];
  /** Empty for a whole-premises tenancy with no room-level rights recorded. */
  spaceAccess: SpaceAccess[];
  /** Parent of each space, to resolve a bathroom inside a bedroom etc. */
  spaceParents: Record<string, string | null>;
  spaceLabels: Record<string, string>;
}
