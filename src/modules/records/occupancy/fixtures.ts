import type { CommandContext } from "./commands";
import type { OccupancyModel } from "./types";

/**
 * SYNTHETIC co-living scenario for the optional room-level extension. The
 * layout is FICTIONAL: it illustrates the shape of a co-living property like
 * Triana (T35) — individually let bedrooms, private ensuites, a shared
 * kitchen — and is not the real inventory, people or agreements.
 *
 * Reference date for deterministic tests and previews: 2026-12-03.
 */

export const FIXTURE_REFERENCE_DATE = "2026-12-03";
export const FIXTURE_PROPERTY_ID = "fixture-coliving-property";

const s = (id: string, label: string, kind: string, accessClass: string, parentSpaceId: string | null = "sp-floor") => ({
  id,
  propertyId: FIXTURE_PROPERTY_ID,
  parentSpaceId,
  label,
  kind,
  accessClass,
  status: "active",
});

export function coLivingFixture(): OccupancyModel {
  return {
    propertyId: FIXTURE_PROPERTY_ID,
    spaces: [
      s("sp-floor", "Main floor", "floor", "unassigned", null),
      s("sp-bed-1", "Bedroom 1", "bedroom", "private"),
      s("sp-ens-1", "Ensuite 1", "bathroom", "private", "sp-bed-1"),
      s("sp-bed-2", "Bedroom 2", "bedroom", "private"),
      s("sp-ens-2", "Ensuite 2", "bathroom", "private", "sp-bed-2"),
      s("sp-bed-3", "Bedroom 3", "bedroom", "private"),
      s("sp-bed-4", "Bedroom 4", "bedroom", "private"),
      s("sp-bath", "Shared bathroom", "bathroom", "shared"),
      s("sp-kitchen", "Shared kitchen", "kitchen", "shared"),
      s("sp-living", "Living room", "living_room", "shared"),
    ],
    assets: [
      { id: "as-fridge", propertyId: FIXTURE_PROPERTY_ID, spaceId: "sp-kitchen", label: "Refrigerator", status: "active" },
      { id: "as-oven", propertyId: FIXTURE_PROPERTY_ID, spaceId: "sp-kitchen", label: "Oven", status: "active" },
      { id: "as-tap-1", propertyId: FIXTURE_PROPERTY_ID, spaceId: "sp-ens-1", label: "Basin tap", status: "active" },
      { id: "as-shower-2", propertyId: FIXTURE_PROPERTY_ID, spaceId: "sp-ens-2", label: "Shower", status: "active" },
      { id: "as-wardrobe-1", propertyId: FIXTURE_PROPERTY_ID, spaceId: "sp-bed-1", label: "Wardrobe", status: "active" },
    ],
    tenancies: [
      { id: "ten-a", propertyId: FIXTURE_PROPERTY_ID, label: "Room 1 agreement", status: "active", startOn: "2026-02-01", endOn: "2027-01-31", version: 1 },
      { id: "ten-b", propertyId: FIXTURE_PROPERTY_ID, label: "Room 2 agreement (joint)", status: "active", startOn: "2026-03-01", endOn: "2027-02-28", version: 1 },
      { id: "ten-c", propertyId: FIXTURE_PROPERTY_ID, label: "Room 3 agreement (former)", status: "ended", startOn: "2025-09-01", endOn: "2026-08-31", version: 2 },
      { id: "ten-d", propertyId: FIXTURE_PROPERTY_ID, label: "Room 3 agreement (incoming)", status: "active", startOn: "2027-01-15", endOn: "2027-12-31", version: 1 },
      { id: "ten-e", propertyId: FIXTURE_PROPERTY_ID, label: "Room 4 draft", status: "draft", startOn: "2027-01-01", endOn: null, version: 1 },
    ],
    leaseVersions: [
      { id: "lv-a1", tenancyId: "ten-a", versionNo: 1, title: "Original agreement", status: "superseded", effectiveFrom: "2026-02-01", effectiveTo: "2026-07-31", sourceDocumentId: "doc-a1" },
      { id: "lv-a2", tenancyId: "ten-a", versionNo: 2, title: "Rent review amendment", status: "verified", effectiveFrom: "2026-08-01", effectiveTo: "2027-01-31", sourceDocumentId: "doc-a2" },
      { id: "lv-b1", tenancyId: "ten-b", versionNo: 1, title: "Joint agreement", status: "verified", effectiveFrom: "2026-03-01", effectiveTo: "2027-02-28", sourceDocumentId: "doc-b1" },
      { id: "lv-c1", tenancyId: "ten-c", versionNo: 1, title: "Original agreement", status: "verified", effectiveFrom: "2025-09-01", effectiveTo: "2026-08-31", sourceDocumentId: "doc-c1" },
      { id: "lv-d1", tenancyId: "ten-d", versionNo: 1, title: "Signed agreement", status: "verified", effectiveFrom: "2027-01-15", effectiveTo: "2027-12-31", sourceDocumentId: "doc-d1" },
    ],
    participants: [
      { id: "pa-a", tenancyId: "ten-a", partyId: "party-a", displayName: "Occupant A (fictional)", role: "leaseholder", effectiveFrom: "2026-02-01", effectiveTo: null, verification: "verified" },
      { id: "pa-b1", tenancyId: "ten-b", partyId: "party-b1", displayName: "Occupant B1 (fictional)", role: "co_tenant", effectiveFrom: "2026-03-01", effectiveTo: null, verification: "verified" },
      { id: "pa-b2", tenancyId: "ten-b", partyId: "party-b2", displayName: "Occupant B2 (fictional)", role: "co_tenant", effectiveFrom: "2026-03-01", effectiveTo: null, verification: "verified" },
      { id: "pa-bg", tenancyId: "ten-b", partyId: "party-bg", displayName: "Guarantor B (fictional)", role: "guarantor", effectiveFrom: "2026-03-01", effectiveTo: null, verification: "verified" },
      { id: "pa-c", tenancyId: "ten-c", partyId: "party-c", displayName: "Former occupant C (fictional)", role: "leaseholder", effectiveFrom: "2025-09-01", effectiveTo: "2026-08-31", verification: "verified" },
      { id: "pa-d", tenancyId: "ten-d", partyId: "party-d", displayName: "Incoming occupant D (fictional)", role: "leaseholder", effectiveFrom: "2027-01-15", effectiveTo: null, verification: "verified" },
      { id: "pa-e", tenancyId: "ten-e", partyId: "party-e", displayName: "Prospective E (fictional)", role: "leaseholder", effectiveFrom: "2027-01-01", effectiveTo: null, verification: "proposed" },
    ],
    rights: [
      ...[
        ["ten-a", "sp-bed-1", "exclusive", "2026-02-01", "2027-01-31"],
        ["ten-b", "sp-bed-2", "exclusive", "2026-03-01", "2027-02-28"],
        ["ten-c", "sp-bed-3", "exclusive", "2025-09-01", "2026-08-31"],
        ["ten-d", "sp-bed-3", "exclusive", "2027-01-15", "2027-12-31"],
        ["ten-a", "sp-kitchen", "shared", "2026-02-01", "2027-01-31"],
        ["ten-b", "sp-kitchen", "shared", "2026-03-01", "2027-02-28"],
        ["ten-c", "sp-kitchen", "shared", "2025-09-01", "2026-08-31"],
        ["ten-d", "sp-kitchen", "shared", "2027-01-15", "2027-12-31"],
        ["ten-a", "sp-living", "shared", "2026-02-01", "2027-01-31"],
        ["ten-b", "sp-living", "shared", "2026-03-01", "2027-02-28"],
        ["ten-c", "sp-bath", "shared", "2025-09-01", "2026-08-31"],
        ["ten-d", "sp-bath", "shared", "2027-01-15", "2027-12-31"],
      ].map(([tenancyId, spaceId, rightKind, effectiveFrom, effectiveTo], i) => ({
        id: `ri-${i + 1}`,
        tenancyId: tenancyId!,
        spaceId: spaceId!,
        rightKind: rightKind as "exclusive" | "shared",
        effectiveFrom: effectiveFrom!,
        effectiveTo: effectiveTo!,
        sourceEvidenceId: `ev-${tenancyId}`,
        reviewStatus: "verified" as const,
      })),
      // Proposed from an unreviewed document: must NOT count as a right.
      { id: "ri-e", tenancyId: "ten-e", spaceId: "sp-bed-4", rightKind: "exclusive", effectiveFrom: "2027-01-01", effectiveTo: null, sourceEvidenceId: "ev-ten-e", reviewStatus: "proposed" },
    ],
    assignments: [
      { id: "oa-a", tenancyParticipantId: "pa-a", spaceId: "sp-bed-1", startOn: "2026-02-01", endOn: null, status: "recorded" },
      { id: "oa-b1", tenancyParticipantId: "pa-b1", spaceId: "sp-bed-2", startOn: "2026-03-01", endOn: null, status: "recorded" },
      { id: "oa-b2", tenancyParticipantId: "pa-b2", spaceId: "sp-bed-2", startOn: "2026-03-01", endOn: null, status: "recorded" },
      { id: "oa-c", tenancyParticipantId: "pa-c", spaceId: "sp-bed-3", startOn: "2025-09-01", endOn: "2026-08-31", status: "recorded" },
      { id: "oa-d", tenancyParticipantId: "pa-d", spaceId: "sp-bed-3", startOn: "2027-01-15", endOn: null, status: "recorded" },
    ],
    capacities: [
      { spaceId: "sp-bed-1", maxOccupants: 1 },
      { spaceId: "sp-bed-2", maxOccupants: 2 },
      { spaceId: "sp-bed-3", maxOccupants: 1 },
      { spaceId: "sp-bed-4", maxOccupants: 1 },
    ],
  };
}

/** Deterministic IDs for fixtures and tests. */
export function sequentialIds(prefix = "gen"): CommandContext {
  let n = 0;
  return { newId: () => `${prefix}-${++n}` };
}

/**
 * In-memory adapter used until the consolidated schema exists (Phase 2).
 * Clearly fixture-backed: nothing it holds is persisted or shared.
 */
export class FixtureOccupancyRepository {
  readonly kind = "fixture" as const;
  private models = new Map<string, OccupancyModel>();
  constructor(initial: OccupancyModel[] = [coLivingFixture()]) {
    for (const m of initial) this.models.set(m.propertyId, structuredClone(m));
  }
  load(propertyId: string): OccupancyModel | null {
    const m = this.models.get(propertyId);
    return m ? structuredClone(m) : null;
  }
  save(model: OccupancyModel): void {
    this.models.set(model.propertyId, structuredClone(model));
  }
}
