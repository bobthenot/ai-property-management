import type { Database } from "@/lib/supabase/database.types";

type Tables = Database["public"]["Tables"];

export type WorkspaceRow = Tables["workspaces"]["Row"];
export type MembershipRow = Tables["workspace_memberships"]["Row"];
export type PropertyRow = Tables["properties"]["Row"];
export type AuthorityVersionRow = Tables["authority_versions"]["Row"];
export type PartyRow = Tables["parties"]["Row"];
export type PropertyPartyRow = Tables["property_parties"]["Row"];
export type SpaceRow = Tables["spaces"]["Row"];
export type AssetRow = Tables["assets"]["Row"];

/** API representations (camelCase). Versions travel with every mutable record. */

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  status: string;
  dataClassification: string;
  version: number;
}

export interface WorkspaceSummary extends Workspace {
  role: string;
}

export interface Membership {
  id: string;
  workspaceId: string;
  userId: string;
  displayName: string;
  role: string;
  status: string;
  joinedAt: string | null;
  revokedAt: string | null;
  version: number;
}

export interface Property {
  id: string;
  workspaceId: string;
  label: string;
  addressLine1: string | null;
  addressLine2: string | null;
  locality: string | null;
  region: string | null;
  postalCode: string | null;
  countryCode: string | null;
  jurisdictionCode: string;
  timezone: string;
  currency: string;
  /** Display locale for money and dates; null means the country default (see modules/locale). */
  locale: string | null;
  managementMode: string;
  usageMode: string;
  externalActionsEnabled: boolean;
  status: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface AuthorityVersion {
  id: string;
  propertyId: string;
  versionNo: number;
  mode: string;
  permittedActions: string[];
  effectiveFrom: string;
  effectiveTo: string | null;
  verificationStatus: string;
  note: string | null;
  createdAt: string;
}

export interface Space {
  id: string;
  workspaceId: string;
  propertyId: string;
  parentSpaceId: string | null;
  label: string;
  kind: string;
  accessClass: string;
  description: string | null;
  status: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface Asset {
  id: string;
  workspaceId: string;
  propertyId: string;
  spaceId: string | null;
  label: string;
  category: string;
  condition: string;
  description: string | null;
  manufacturer: string | null;
  model: string | null;
  installedOn: string | null;
  warrantyExpiresOn: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface Party {
  id: string;
  workspaceId: string;
  kind: string;
  displayName: string;
  status: string;
  version: number;
}

export interface PropertyParty {
  id: string;
  propertyId: string;
  partyId: string;
  partyDisplayName: string | null;
  partyKind: string | null;
  role: string;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  status: string;
  version: number;
}

export function toWorkspace(r: WorkspaceRow): Workspace {
  return {
    id: r.id,
    name: r.name,
    slug: r.slug,
    status: r.status,
    dataClassification: r.data_classification,
    version: r.version,
  };
}

export function toMembership(r: MembershipRow): Membership {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    userId: r.user_id,
    displayName: r.display_name,
    role: r.role,
    status: r.status,
    joinedAt: r.joined_at,
    revokedAt: r.revoked_at,
    version: r.version,
  };
}

export function toProperty(r: PropertyRow): Property {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    label: r.label,
    addressLine1: r.address_line1,
    addressLine2: r.address_line2,
    locality: r.locality,
    region: r.region,
    postalCode: r.postal_code,
    countryCode: r.country_code,
    jurisdictionCode: r.jurisdiction_code,
    timezone: r.timezone,
    currency: r.currency,
    locale: r.locale ?? null,
    managementMode: r.management_mode,
    usageMode: r.usage_mode,
    externalActionsEnabled: r.external_actions_enabled,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    version: r.version,
  };
}

export function toAuthorityVersion(r: AuthorityVersionRow): AuthorityVersion {
  return {
    id: r.id,
    propertyId: r.property_id,
    versionNo: r.version_no,
    mode: r.mode,
    permittedActions: r.permitted_actions,
    effectiveFrom: r.effective_from,
    effectiveTo: r.effective_to,
    verificationStatus: r.verification_status,
    note: r.note,
    createdAt: r.created_at,
  };
}

export function toSpace(r: SpaceRow): Space {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    propertyId: r.property_id,
    parentSpaceId: r.parent_space_id,
    label: r.label,
    kind: r.kind,
    accessClass: r.access_class,
    description: r.description,
    status: r.status,
    sortOrder: r.sort_order,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    version: r.version,
  };
}

export function toAsset(r: AssetRow): Asset {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    propertyId: r.property_id,
    spaceId: r.space_id,
    label: r.label,
    category: r.category,
    condition: r.condition,
    description: r.description,
    manufacturer: r.manufacturer,
    model: r.model,
    installedOn: r.installed_on,
    warrantyExpiresOn: r.warranty_expires_on,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    version: r.version,
  };
}

export function toParty(r: PartyRow): Party {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    kind: r.kind,
    displayName: r.display_name,
    status: r.status,
    version: r.version,
  };
}
