import { z } from "zod";

import {
  ACCESS_CLASSES,
  ASSET_CATEGORIES,
  ASSET_CONDITIONS,
  ASSET_STATUSES,
  MANAGEMENT_MODES,
  PARTY_KINDS,
  PROPERTY_PARTY_ROLES,
  PROPERTY_PARTY_STATUSES,
  RECORD_STATUSES,
  SPACE_KINDS,
  currencyCode,
  jurisdictionCode,
  timezone,
} from "../schemas";

/**
 * Portable property format, version 1: one property's recorded structure,
 * independent of any database. Used to preserve local records (for example
 * the founder's local co-living property) across schema changes, and to
 * move a property between local, staging and later environments.
 *
 * INCLUDED: the property's identity and settings, its space tree, assets,
 * the parties linked to it and their dated roles.
 * EXCLUDED, by design: users, memberships, roles, credentials, keys,
 * workspace IDs, audit and event history, record versions, authority
 * (re-recorded by a person in the target), and anything from later
 * milestones (tenancies, documents, money) until their formats exist.
 *
 * References are stable, opaque strings derived from the source record IDs
 * (`space:<id>`), so the same record always exports under the same ref.
 * They are never reused as IDs in the target: import maps them to new IDs.
 */

export const PORTABLE_FORMAT = "property-os.portable-property" as const;
export const PORTABLE_FORMAT_VERSION = 1 as const;

const ref = (prefix: string) => z.string().regex(new RegExp(`^${prefix}:[A-Za-z0-9_-]{1,64}$`), `Expected a ${prefix}: reference`);
const text = (max: number) => z.string().trim().min(1).max(max).refine((v) => !/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(v), "Contains control characters");
const optional = (max: number) => z.string().max(max).nullable();
const isoDate = z.iso.date().nullable();

export const portableSpace = z
  .object({
    ref: ref("space"),
    parentRef: ref("space").nullable(),
    label: text(120),
    kind: z.enum(SPACE_KINDS),
    accessClass: z.enum(ACCESS_CLASSES),
    description: optional(2000),
    status: z.enum(RECORD_STATUSES),
    sortOrder: z.number().int().min(-100000).max(100000),
  })
  .strict();

export const portableAsset = z
  .object({
    ref: ref("asset"),
    spaceRef: ref("space").nullable(),
    label: text(120),
    category: z.enum(ASSET_CATEGORIES),
    condition: z.enum(ASSET_CONDITIONS),
    description: optional(2000),
    manufacturer: optional(120),
    model: optional(120),
    installedOn: isoDate,
    warrantyExpiresOn: isoDate,
    status: z.enum(ASSET_STATUSES),
  })
  .strict();

export const portableParty = z.object({ ref: ref("party"), kind: z.enum(PARTY_KINDS), displayName: text(120), status: z.enum(RECORD_STATUSES) }).strict();

export const portableRelationship = z
  .object({
    ref: ref("relationship"),
    partyRef: ref("party"),
    role: z.enum(PROPERTY_PARTY_ROLES),
    effectiveFrom: isoDate,
    effectiveTo: isoDate,
    status: z.enum(PROPERTY_PARTY_STATUSES),
  })
  .strict();

export const portablePropertyV1 = z
  .object({
    format: z.literal(PORTABLE_FORMAT),
    formatVersion: z.literal(PORTABLE_FORMAT_VERSION),
    exportedAt: z.iso.datetime(),
    /** The database contract the export was read from, for provenance. */
    sourceSchemaVersion: z.string().max(40),
    /** Declared classification of the source workspace (a label, not content inspection). */
    dataClassification: z.enum(["synthetic", "deidentified"]),
    property: z
      .object({
        ref: ref("property"),
        label: text(120),
        addressLine1: optional(200),
        addressLine2: optional(200),
        locality: optional(120),
        region: optional(120),
        postalCode: optional(12),
        countryCode: z.string().regex(/^[A-Z]{2}$/).nullable(),
        jurisdictionCode,
        timezone,
        currency: currencyCode,
        managementMode: z.enum(MANAGEMENT_MODES),
        status: z.enum(RECORD_STATUSES),
      })
      .strict(),
    spaces: z.array(portableSpace).max(2000),
    assets: z.array(portableAsset).max(5000),
    parties: z.array(portableParty).max(1000),
    relationships: z.array(portableRelationship).max(2000),
  })
  .strict();

export type PortablePropertyV1 = z.infer<typeof portablePropertyV1>;
export type PortableSpace = z.infer<typeof portableSpace>;
export type PortableAsset = z.infer<typeof portableAsset>;
