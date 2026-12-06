import type { InboxItem } from "./inbox";
import type { CaseReport, PropertyCaseContext } from "./types";

/**
 * Synthetic fixtures (fictional people and places only) for the seven
 * maintenance scenarios and the simulated inbox.
 */

export const CASES_FIXTURE_TODAY = "2026-12-03";

/** A fictional co-living house: three room agreements, a shared kitchen, a private bathroom inside Room A. */
export function coLivingCaseContext(): PropertyCaseContext {
  return {
    propertyId: "prop-col",
    activeTenancyIds: ["ten-a", "ten-b", "ten-c"],
    spaceAccess: [
      { tenancyId: "ten-a", spaceId: "room-a", kind: "exclusive" },
      { tenancyId: "ten-b", spaceId: "room-b", kind: "exclusive" },
      { tenancyId: "ten-c", spaceId: "room-c", kind: "exclusive" },
      { tenancyId: "ten-a", spaceId: "kitchen", kind: "shared" },
      { tenancyId: "ten-b", spaceId: "kitchen", kind: "shared" },
      { tenancyId: "ten-c", spaceId: "kitchen", kind: "shared" },
      { tenancyId: "ten-b", spaceId: "bath-shared", kind: "shared" },
      { tenancyId: "ten-c", spaceId: "bath-shared", kind: "shared" },
    ],
    spaceParents: { "room-a": null, "bath-a": "room-a", "room-b": null, "room-c": null, kitchen: null, "bath-shared": null, hallway: null },
    spaceLabels: { "room-a": "Room A", "bath-a": "Room A bathroom", "room-b": "Room B", "room-c": "Room C", kitchen: "Shared kitchen", "bath-shared": "Shared bathroom", hallway: "Hallway" },
  };
}

/** The synthetic NSW whole-house lease: no room-level rights recorded. */
export function wholeHouseCaseContext(): PropertyCaseContext {
  return {
    propertyId: "prop-nsw",
    activeTenancyIds: ["ten-nsw"],
    spaceAccess: [],
    spaceParents: { kitchen: null, laundry: null, bathroom: null },
    spaceLabels: { kitchen: "Kitchen", laundry: "Laundry", bathroom: "Bathroom" },
  };
}

export function simulatedReport(over: Partial<CaseReport> & Pick<CaseReport, "id" | "summary">): CaseReport {
  return {
    receivedAt: "2026-12-03T08:00:00Z",
    source: { kind: "simulated" },
    reportedByTenancyId: null,
    reportedSpaceIds: [],
    reportedAssetIds: [],
    safetySignals: [],
    ...over,
  };
}

export function simulatedInbox(): InboxItem[] {
  return [
    { id: "in-1", receivedAt: "2026-12-03T08:00:00Z", channel: "simulated", fromTenancyId: "ten-nsw", fromLabel: "Riley Chen (tenant)", propertyId: "prop-nsw", summary: "The dishwasher is leaking onto the kitchen floor.", status: "new", links: {}, simulated: true },
    { id: "in-2", receivedAt: "2026-12-02T17:30:00Z", channel: "simulated", fromTenancyId: null, fromLabel: "Unknown sender", propertyId: null, summary: "Is the room on Example Lane still available?", status: "new", links: {}, simulated: true },
    { id: "in-3", receivedAt: "2026-11-30T10:00:00Z", channel: "simulated", fromTenancyId: "ten-nsw", fromLabel: "Sam Okafor (tenant)", propertyId: "prop-nsw", summary: "Thanks, rent sent.", status: "archived", links: {}, simulated: true },
  ];
}
