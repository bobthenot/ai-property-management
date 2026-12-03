import { z } from "zod";

/**
 * M2 occupancy domain contracts (infrastructure-contract.md §2 P0-B).
 *
 * `Tenancy` and `LeaseVersion` mirror the tables already defined in the
 * consolidation stack (public.tenancies, public.lease_versions). The other
 * three records follow the contract's planned tables:
 * tenancy_participants, tenancy_space_rights, occupancy_assignments.
 *
 * Legal RIGHTS (what an agreement grants) and actual OCCUPANCY (who lives
 * where, when) are separate records and are never derived from each other.
 * Nothing here is inferred from an unverified document: only verified
 * records count when the domain answers "who has a right" or "who is
 * affected".
 *
 * Dates are local calendar dates (YYYY-MM-DD) in the property's time zone.
 * Ranges are inclusive at both ends; a null end means open-ended.
 */

export const isoDate = z.iso.date();
const id = z.string().min(1);

export const TENANCY_STATUSES = ["draft", "active", "ended"] as const;
export const LEASE_VERSION_STATUSES = ["proposed", "verified", "superseded"] as const;
export const PARTICIPANT_ROLES = ["leaseholder", "co_tenant", "occupant", "guarantor"] as const;
export const VERIFICATION_STATUSES = ["proposed", "verified", "rejected"] as const;
export const RIGHT_KINDS = ["exclusive", "shared"] as const;
export const ASSIGNMENT_STATUSES = ["recorded", "cancelled"] as const;

export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
export type RightKind = (typeof RIGHT_KINDS)[number];
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];

/** Mirrors public.tenancies (agent_records migration in the consolidation stack). */
export const tenancySchema = z.object({
  id,
  propertyId: id,
  label: z.string().trim().min(1).max(120),
  status: z.enum(TENANCY_STATUSES),
  startOn: isoDate.nullable(),
  endOn: isoDate.nullable(),
  version: z.number().int().min(1),
});
export type Tenancy = z.infer<typeof tenancySchema>;

/** Mirrors public.lease_versions: an amendment is a new version, never an edit. */
export const leaseVersionSchema = z.object({
  id,
  tenancyId: id,
  versionNo: z.number().int().min(1),
  title: z.string().trim().min(1).max(200),
  status: z.enum(LEASE_VERSION_STATUSES),
  effectiveFrom: isoDate.nullable(),
  effectiveTo: isoDate.nullable(),
  sourceDocumentId: id.nullable(),
});
export type LeaseVersion = z.infer<typeof leaseVersionSchema>;

/** Planned public.tenancy_participants. A person may hold sequential tenancies. */
export const tenancyParticipantSchema = z.object({
  id,
  tenancyId: id,
  partyId: id,
  /** Display label of the party (fictional in fixtures); never contact details. */
  displayName: z.string().trim().min(1).max(120),
  role: z.enum(PARTICIPANT_ROLES),
  effectiveFrom: isoDate,
  effectiveTo: isoDate.nullable(),
  verification: z.enum(VERIFICATION_STATUSES),
});
export type TenancyParticipant = z.infer<typeof tenancyParticipantSchema>;

/** Planned public.tenancy_space_rights: what the agreement grants, per space. */
export const tenancySpaceRightSchema = z.object({
  id,
  tenancyId: id,
  spaceId: id,
  rightKind: z.enum(RIGHT_KINDS),
  effectiveFrom: isoDate,
  effectiveTo: isoDate.nullable(),
  /** Evidence (M3) supporting the right; required before it can be verified. */
  sourceEvidenceId: id.nullable(),
  reviewStatus: z.enum(VERIFICATION_STATUSES),
});
export type TenancySpaceRight = z.infer<typeof tenancySpaceRightSchema>;

/** Planned public.occupancy_assignments: who actually occupies which space. */
export const occupancyAssignmentSchema = z.object({
  id,
  tenancyParticipantId: id,
  spaceId: id,
  startOn: isoDate,
  endOn: isoDate.nullable(),
  status: z.enum(ASSIGNMENT_STATUSES),
});
export type OccupancyAssignment = z.infer<typeof occupancyAssignmentSchema>;

/**
 * Agreed maximum number of concurrent occupants for a space. Comes from a
 * verified fact (M3) or owner entry. Absent means "not recorded" — the domain
 * then flags joint occupancy for review instead of assuming one per room.
 */
export const spaceCapacitySchema = z.object({ spaceId: id, maxOccupants: z.number().int().min(1).max(20) });
export type SpaceCapacity = z.infer<typeof spaceCapacitySchema>;

/** Minimal space reference the domain needs (subset of records.Space). */
export const occupancySpaceSchema = z.object({
  id,
  propertyId: id,
  parentSpaceId: id.nullable(),
  label: z.string().min(1),
  kind: z.string().min(1),
  accessClass: z.string().min(1),
  status: z.string().min(1),
});
export type OccupancySpace = z.infer<typeof occupancySpaceSchema>;

export const occupancyAssetSchema = z.object({ id, propertyId: id, spaceId: id.nullable(), label: z.string().min(1), status: z.string() });
export type OccupancyAsset = z.infer<typeof occupancyAssetSchema>;

/** Everything the occupancy domain knows about one property. */
export const occupancyModelSchema = z.object({
  propertyId: id,
  spaces: z.array(occupancySpaceSchema),
  assets: z.array(occupancyAssetSchema),
  tenancies: z.array(tenancySchema),
  leaseVersions: z.array(leaseVersionSchema),
  participants: z.array(tenancyParticipantSchema),
  rights: z.array(tenancySpaceRightSchema),
  assignments: z.array(occupancyAssignmentSchema),
  capacities: z.array(spaceCapacitySchema),
});
export type OccupancyModel = z.infer<typeof occupancyModelSchema>;

export type IssueSeverity = "error" | "warning";
export interface OccupancyIssue {
  severity: IssueSeverity;
  code:
    | "unknown_reference"
    | "cross_property_reference"
    | "invalid_range"
    | "outside_tenancy_period"
    | "outside_participant_period"
    | "duplicate_participant"
    | "exclusive_right_overlap"
    | "unverified_exclusive_conflict"
    | "verified_without_evidence"
    | "lease_version_overlap"
    | "capacity_exceeded"
    | "capacity_unrecorded"
    | "assignment_without_right"
    | "occupancy_conflicts_with_exclusive_right"
    | "archived_space";
  message: string;
  refs: string[];
}
