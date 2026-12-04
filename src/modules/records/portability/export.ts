import type { Asset, Party, Property, PropertyParty, Space } from "../types";
import { PORTABLE_FORMAT, PORTABLE_FORMAT_VERSION, portablePropertyV1, type PortablePropertyV1 } from "./format";

/**
 * Builds the portable document from records the caller was authorised to
 * read (RLS-scoped reads). Pure: no IO, so it is tested without a database.
 * Archived and retired records are kept so history-relevant structure is
 * preserved; the importer decides what to recreate.
 */
export function buildPortableExport(input: {
  property: Property;
  spaces: Space[];
  assets: Asset[];
  relationships: PropertyParty[];
  parties: Party[];
  exportedAt: string;
  sourceSchemaVersion: string;
  dataClassification: string;
}): PortablePropertyV1 {
  if (input.dataClassification !== "synthetic" && input.dataClassification !== "deidentified") {
    throw new Error("Only synthetic or de-identified workspaces can be exported.");
  }
  const partyIds = new Set(input.relationships.map((r) => r.partyId));
  const p = input.property;
  const doc: PortablePropertyV1 = {
    format: PORTABLE_FORMAT,
    formatVersion: PORTABLE_FORMAT_VERSION,
    exportedAt: input.exportedAt,
    sourceSchemaVersion: input.sourceSchemaVersion,
    dataClassification: input.dataClassification,
    property: {
      ref: `property:${p.id}`,
      label: p.label,
      addressLine1: p.addressLine1,
      addressLine2: p.addressLine2,
      locality: p.locality,
      region: p.region,
      postalCode: p.postalCode,
      countryCode: p.countryCode,
      jurisdictionCode: p.jurisdictionCode,
      timezone: p.timezone,
      currency: p.currency,
      managementMode: p.managementMode as PortablePropertyV1["property"]["managementMode"],
      status: p.status as PortablePropertyV1["property"]["status"],
    },
    spaces: [...input.spaces]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((s) => ({
        ref: `space:${s.id}`,
        parentRef: s.parentSpaceId ? `space:${s.parentSpaceId}` : null,
        label: s.label,
        kind: s.kind as never,
        accessClass: s.accessClass as never,
        description: s.description,
        status: s.status as never,
        sortOrder: s.sortOrder,
      })),
    assets: [...input.assets]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((a) => ({
        ref: `asset:${a.id}`,
        spaceRef: a.spaceId ? `space:${a.spaceId}` : null,
        label: a.label,
        category: a.category as never,
        condition: a.condition as never,
        description: a.description,
        manufacturer: a.manufacturer,
        model: a.model,
        installedOn: a.installedOn,
        warrantyExpiresOn: a.warrantyExpiresOn,
        status: a.status as never,
      })),
    parties: input.parties
      .filter((x) => partyIds.has(x.id))
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((x) => ({ ref: `party:${x.id}`, kind: x.kind as never, displayName: x.displayName, status: x.status as never })),
    relationships: [...input.relationships]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((r) => ({ ref: `relationship:${r.id}`, partyRef: `party:${r.partyId}`, role: r.role as never, effectiveFrom: r.effectiveFrom, effectiveTo: r.effectiveTo, status: r.status as never })),
  };
  // Validate our own output: an export that the importer would reject is a bug, not a file to hand out.
  return portablePropertyV1.parse(doc);
}
