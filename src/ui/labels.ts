/** Human labels for domain enumerations (shared by server and client UI). */

export const SPACE_KIND_LABELS: Record<string, string> = {
  building: "Building",
  floor: "Floor",
  bedroom: "Bedroom",
  bathroom: "Bathroom",
  kitchen: "Kitchen",
  living_room: "Living room",
  common_area: "Common area",
  hallway: "Hallway",
  laundry: "Laundry",
  outdoor: "Outdoor area",
  storage: "Storage",
  other: "Other",
};

export const ACCESS_CLASS_LABELS: Record<string, string> = {
  private: "Private",
  shared: "Shared",
  service: "Service / plant",
  restricted: "Restricted",
  unassigned: "Not classified",
};

export const ACCESS_CLASS_HINT =
  "Describes how the space is intended to be used. It is not a permission or a legal right; agreements define rights (occupancy module, M2).";

export const ASSET_CATEGORY_LABELS: Record<string, string> = {
  appliance: "Appliance",
  furniture: "Furniture",
  fixture: "Fixture",
  plumbing: "Plumbing",
  electrical: "Electrical",
  heating_cooling: "Heating / cooling",
  safety: "Safety",
  structure: "Structure",
  other: "Other",
};

export const ASSET_CONDITION_LABELS: Record<string, string> = {
  unknown: "Not recorded",
  good: "Good",
  fair: "Fair",
  poor: "Poor",
  not_working: "Not working",
};

export const ASSET_STATUS_LABELS: Record<string, string> = {
  active: "In place",
  retired: "Retired",
  archived: "Archived",
};

export const MANAGEMENT_MODE_LABELS: Record<string, string> = {
  self_managed: "Self-managed",
  agency_managed: "Agency-managed",
  not_recorded: "Not recorded",
};

export const USAGE_MODE_LABELS: Record<string, string> = {
  learning_only: "Learning only",
  pilot: "Pilot",
  operational: "Operational",
};

export const PARTY_KIND_LABELS: Record<string, string> = {
  person: "Person",
  organization: "Organisation",
};

export const PROPERTY_PARTY_ROLE_LABELS: Record<string, string> = {
  landlord: "Landlord",
  owner_contact: "Owner contact",
  agency: "Managing agency",
  contractor: "Contractor",
  strata_manager: "Strata manager",
  emergency_contact: "Emergency contact",
  other: "Other",
};

export const MEMBER_ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  editor: "Editor",
  viewer: "Viewer",
};

export const AUTHORITY_MODE_LABELS: Record<string, string> = {
  learning_only: "Learning only — no operational mandate",
  self_managed: "Self-managed by the owner",
  agency_managed: "Managed by an agency",
};

/** Common jurisdictions offered in forms (ISO 3166-2). Others can be typed. */
export const JURISDICTION_OPTIONS: { code: string; label: string; currency: string; timezone: string }[] = [
  { code: "AU-NSW", label: "New South Wales, Australia", currency: "AUD", timezone: "Australia/Sydney" },
  { code: "ES-MD", label: "Madrid, Spain (learning only)", currency: "EUR", timezone: "Europe/Madrid" },
];

export function label(map: Record<string, string>, value: string | null | undefined): string {
  if (!value) return "—";
  return map[value] ?? value;
}
