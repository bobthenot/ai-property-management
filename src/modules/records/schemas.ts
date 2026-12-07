import { z } from "zod";

/**
 * Input contracts for the records module. The database enforces the same
 * rules (constraints and commands); these schemas give early, field-level
 * feedback and normalise input (trimming, empty strings to null).
 */

export const SPACE_KINDS = [
  "building",
  "floor",
  "bedroom",
  "bathroom",
  "kitchen",
  "living_room",
  "common_area",
  "hallway",
  "laundry",
  "outdoor",
  "storage",
  "other",
] as const;
export const ACCESS_CLASSES = ["private", "shared", "service", "restricted", "unassigned"] as const;
export const ASSET_CATEGORIES = [
  "appliance",
  "furniture",
  "fixture",
  "plumbing",
  "electrical",
  "heating_cooling",
  "safety",
  "structure",
  "other",
] as const;
export const ASSET_CONDITIONS = ["unknown", "good", "fair", "poor", "not_working"] as const;
export const ASSET_STATUSES = ["active", "retired", "archived"] as const;
export const RECORD_STATUSES = ["active", "archived"] as const;
export const MANAGEMENT_MODES = ["self_managed", "agency_managed", "not_recorded"] as const;
export const PARTY_KINDS = ["person", "organization"] as const;
export const PROPERTY_PARTY_ROLES = [
  "landlord",
  "owner_contact",
  "agency",
  "contractor",
  "strata_manager",
  "emergency_contact",
  "other",
] as const;
export const PROPERTY_PARTY_STATUSES = ["active", "ended"] as const;
export const MEMBER_ROLES = ["owner", "admin", "editor", "viewer"] as const;
export const AUTHORITY_MODES = ["learning_only", "self_managed", "agency_managed"] as const;

export type SpaceKind = (typeof SPACE_KINDS)[number];
export type AccessClass = (typeof ACCESS_CLASSES)[number];
export type AssetCategory = (typeof ASSET_CATEGORIES)[number];
export type AssetCondition = (typeof ASSET_CONDITIONS)[number];
export type MemberRole = (typeof MEMBER_ROLES)[number];

const CONTROL_CHARS = /[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const label = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "Required")
    .max(max, `At most ${max} characters`)
    .refine((v) => !CONTROL_CHARS.test(v), "Contains invalid characters");

/** Optional free text: trimmed; empty becomes null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .refine((v) => !CONTROL_CHARS.test(v.replace(/[\n\r\t]/g, "")), "Contains invalid characters")
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

const optionalDate = z
  .union([z.iso.date(), z.literal("")])
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();

const optionalUuid = z
  .union([z.uuid(), z.literal("")])
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();

export const expectedVersion = z.number().int().min(1);

/** ISO 3166-2 subdivision, e.g. AU-NSW, ES-MD. */
export const jurisdictionCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}-[A-Z0-9]{1,3}$/, "Use an ISO 3166-2 code such as AU-NSW");
export const currencyCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Use an ISO 4217 code such as AUD");
export const timezone = z
  .string()
  .trim()
  .regex(/^(UTC|[A-Za-z]+(\/[A-Za-z0-9_+-]+)+)$/, "Use an IANA time zone such as Australia/Sydney");

/** Display locale (BCP 47) for money and dates, e.g. es-ES. Empty or null clears it (country default). */
export const propertyLocale = z
  .string()
  .trim()
  .regex(/^([a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|\d{3}))?)?$/, "Use a locale such as es-ES or en-US")
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();

const addressFields = {
  addressLine1: optionalText(200),
  addressLine2: optionalText(200),
  locality: optionalText(120),
  region: optionalText(120),
  postalCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9 -]{0,12}$/, "Invalid postcode")
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^([A-Z]{2})?$/, "Use a two-letter country code")
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
};

export const createPropertyInput = z.object({
  label: label(120),
  jurisdictionCode,
  timezone,
  currency: currencyCode,
  managementMode: z.enum(MANAGEMENT_MODES).default("not_recorded"),
  locale: propertyLocale,
  ...addressFields,
});
export type CreatePropertyInput = z.infer<typeof createPropertyInput>;

export const updatePropertyInput = z
  .object({
    expectedVersion,
    label: label(120).optional(),
    managementMode: z.enum(MANAGEMENT_MODES).optional(),
    timezone: timezone.optional(),
    locale: propertyLocale,
    status: z.enum(RECORD_STATUSES).optional(),
    ...addressFields,
  })
  .strict();
export type UpdatePropertyInput = z.infer<typeof updatePropertyInput>;

export const createSpaceInput = z.object({
  label: label(120),
  kind: z.enum(SPACE_KINDS),
  accessClass: z.enum(ACCESS_CLASSES).default("unassigned"),
  parentSpaceId: optionalUuid,
  description: optionalText(2000),
  sortOrder: z.number().int().min(-100000).max(100000).default(0),
});
export type CreateSpaceInput = z.infer<typeof createSpaceInput>;

export const updateSpaceInput = z
  .object({
    expectedVersion,
    label: label(120).optional(),
    kind: z.enum(SPACE_KINDS).optional(),
    accessClass: z.enum(ACCESS_CLASSES).optional(),
    parentSpaceId: optionalUuid,
    description: optionalText(2000),
    sortOrder: z.number().int().min(-100000).max(100000).optional(),
    status: z.enum(RECORD_STATUSES).optional(),
  })
  .strict();
export type UpdateSpaceInput = z.infer<typeof updateSpaceInput>;

const assetFields = {
  spaceId: optionalUuid,
  condition: z.enum(ASSET_CONDITIONS).optional(),
  description: optionalText(2000),
  manufacturer: optionalText(120),
  model: optionalText(120),
  installedOn: optionalDate,
  warrantyExpiresOn: optionalDate,
};

export const createAssetInput = z.object({
  label: label(120),
  category: z.enum(ASSET_CATEGORIES),
  ...assetFields,
});
export type CreateAssetInput = z.infer<typeof createAssetInput>;

export const updateAssetInput = z
  .object({
    expectedVersion,
    label: label(120).optional(),
    category: z.enum(ASSET_CATEGORIES).optional(),
    status: z.enum(ASSET_STATUSES).optional(),
    ...assetFields,
  })
  .strict();
export type UpdateAssetInput = z.infer<typeof updateAssetInput>;

export const createPartyInput = z.object({
  kind: z.enum(PARTY_KINDS),
  displayName: label(120),
});
export type CreatePartyInput = z.infer<typeof createPartyInput>;

export const updatePartyInput = z
  .object({
    expectedVersion,
    displayName: label(120).optional(),
    status: z.enum(RECORD_STATUSES).optional(),
  })
  .strict();
export type UpdatePartyInput = z.infer<typeof updatePartyInput>;

export const linkPropertyPartyInput = z
  .object({
    partyId: z.uuid(),
    role: z.enum(PROPERTY_PARTY_ROLES),
    effectiveFrom: optionalDate,
    effectiveTo: optionalDate,
  })
  .refine((v) => !v.effectiveFrom || !v.effectiveTo || v.effectiveTo >= v.effectiveFrom, {
    message: "End date must be on or after the start date",
    path: ["effectiveTo"],
  });
export type LinkPropertyPartyInput = z.infer<typeof linkPropertyPartyInput>;

export const updatePropertyPartyInput = z
  .object({
    expectedVersion,
    effectiveFrom: optionalDate,
    effectiveTo: optionalDate,
    status: z.enum(PROPERTY_PARTY_STATUSES).optional(),
  })
  .strict();
export type UpdatePropertyPartyInput = z.infer<typeof updatePropertyPartyInput>;

export const updateMembershipInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("change_role"), expectedVersion, role: z.enum(MEMBER_ROLES) }).strict(),
  z.object({ action: z.literal("revoke"), expectedVersion }).strict(),
]);
export type UpdateMembershipInput = z.infer<typeof updateMembershipInput>;

export const idempotencyKey = z
  .string()
  .regex(/^[A-Za-z0-9_.:-]{8,128}$/, "Invalid Idempotency-Key header");
