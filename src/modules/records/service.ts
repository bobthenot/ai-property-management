import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { DomainError, fromDatabaseError } from "@/modules/governance";

import type {
  CreateAssetInput,
  CreatePartyInput,
  CreatePropertyInput,
  CreateSpaceInput,
  LinkPropertyPartyInput,
  UpdateAssetInput,
  UpdateMembershipInput,
  UpdatePartyInput,
  UpdatePropertyInput,
  UpdatePropertyPartyInput,
  UpdateSpaceInput,
} from "./schemas";
import { buildSpaceTree, type SpaceNode } from "./tree";
import {
  toAsset,
  toAuthorityVersion,
  toMembership,
  toParty,
  toProperty,
  toSpace,
  toWorkspace,
  type Asset,
  type AuthorityVersion,
  type Membership,
  type Party,
  type Property,
  type PropertyParty,
  type Space,
  type Workspace,
  type WorkspaceSummary,
} from "./types";

/**
 * Records domain services. Every function receives a request-scoped client
 * carrying the user's JWT: reads go through RLS, writes through database
 * commands. Route scope (workspace and property IDs in the URL) is checked
 * explicitly here as well, so a valid ID from another scope is a 404.
 */

type Client = SupabaseClient<Database>;

export interface CommandMeta {
  correlationId: string;
  idempotencyKey?: string | null;
}

function unwrap<T>(result: { data: T; error: unknown }): NonNullable<T> {
  if (result.error) throw fromDatabaseError(result.error as { code?: string; message?: string; details?: string });
  if (result.data === null || result.data === undefined) throw new DomainError(404, "not_found");
  return result.data as NonNullable<T>;
}

function assertVersion(expected: number, current: number, entity: string, id: string) {
  if (expected !== current) {
    throw new DomainError(409, "version_conflict", { entity, id, current_version: current });
  }
}

/** Patch semantics: an omitted key keeps the current value; null clears it. */
function pick<T>(patch: T | undefined, current: T): T {
  return patch === undefined ? current : patch;
}

// ---------------------------------------------------------------------------
// Workspaces and memberships
// ---------------------------------------------------------------------------

export async function listMyWorkspaces(client: Client, userId: string): Promise<WorkspaceSummary[]> {
  const memberships = unwrap(
    await client.from("workspace_memberships").select("workspace_id, role").eq("user_id", userId).eq("status", "active"),
  );
  if (memberships.length === 0) return [];
  const workspaces = unwrap(
    await client
      .from("workspaces")
      .select("*")
      .in(
        "id",
        memberships.map((m) => m.workspace_id),
      )
      .order("name"),
  );
  const roles = new Map(memberships.map((m) => [m.workspace_id, m.role]));
  return workspaces.map((w) => ({ ...toWorkspace(w), role: roles.get(w.id) ?? "viewer" }));
}

export async function getWorkspace(
  client: Client,
  workspaceId: string,
  userId: string,
): Promise<{ workspace: Workspace; role: string }> {
  const workspace = unwrap(await client.from("workspaces").select("*").eq("id", workspaceId).maybeSingle());
  const membership = unwrap(
    await client
      .from("workspace_memberships")
      .select("role")
      .eq("workspace_id", workspaceId)
      .eq("user_id", userId)
      .eq("status", "active")
      .maybeSingle(),
  );
  return { workspace: toWorkspace(workspace), role: membership.role };
}

export async function listMembers(client: Client, workspaceId: string): Promise<Membership[]> {
  const rows = unwrap(
    await client
      .from("workspace_memberships")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("status")
      .order("display_name"),
  );
  return rows.map(toMembership);
}

export async function updateMembership(
  client: Client,
  workspaceId: string,
  membershipId: string,
  input: UpdateMembershipInput,
  meta: CommandMeta,
): Promise<Membership> {
  const current = unwrap(
    await client
      .from("workspace_memberships")
      .select("*")
      .eq("id", membershipId)
      .eq("workspace_id", workspaceId)
      .maybeSingle(),
  );
  assertVersion(input.expectedVersion, current.version, "membership", membershipId);
  const row =
    input.action === "revoke"
      ? unwrap(
          await client.rpc("revoke_membership", {
            p_membership_id: membershipId,
            p_expected_version: input.expectedVersion,
            p_correlation_id: meta.correlationId,
          }),
        )
      : unwrap(
          await client.rpc("change_membership_role", {
            p_membership_id: membershipId,
            p_expected_version: input.expectedVersion,
            p_role: input.role,
            p_correlation_id: meta.correlationId,
          }),
        );
  return toMembership(row);
}

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

export interface PropertySummary extends Property {
  spaceCount: number;
  assetCount: number;
}

export async function listProperties(client: Client, workspaceId: string): Promise<PropertySummary[]> {
  const [properties, spaces, assets] = await Promise.all([
    client.from("properties").select("*").eq("workspace_id", workspaceId).order("status").order("label"),
    client.from("spaces").select("property_id").eq("workspace_id", workspaceId).eq("status", "active"),
    client.from("assets").select("property_id").eq("workspace_id", workspaceId).eq("status", "active"),
  ]);
  const count = (rows: { property_id: string }[]) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.property_id, (m.get(r.property_id) ?? 0) + 1);
    return m;
  };
  const spaceCounts = count(unwrap(spaces));
  const assetCounts = count(unwrap(assets));
  return unwrap(properties).map((p) => ({
    ...toProperty(p),
    spaceCount: spaceCounts.get(p.id) ?? 0,
    assetCount: assetCounts.get(p.id) ?? 0,
  }));
}

export async function getProperty(client: Client, workspaceId: string, propertyId: string): Promise<Property> {
  const row = unwrap(
    await client.from("properties").select("*").eq("id", propertyId).eq("workspace_id", workspaceId).maybeSingle(),
  );
  return toProperty(row);
}

export async function createProperty(
  client: Client,
  workspaceId: string,
  input: CreatePropertyInput,
  meta: CommandMeta,
): Promise<Property> {
  const row = unwrap(
    await client.rpc("create_property", {
      p_workspace_id: workspaceId,
      p_label: input.label,
      p_jurisdiction_code: input.jurisdictionCode,
      p_timezone: input.timezone,
      p_currency: input.currency,
      p_management_mode: input.managementMode,
      p_address_line1: input.addressLine1 ?? undefined,
      p_address_line2: input.addressLine2 ?? undefined,
      p_locality: input.locality ?? undefined,
      p_region: input.region ?? undefined,
      p_postal_code: input.postalCode ?? undefined,
      p_country_code: input.countryCode ?? undefined,
      p_idempotency_key: meta.idempotencyKey ?? undefined,
      p_correlation_id: meta.correlationId,
    }),
  );
  const created = toProperty(row);
  // The locale is a display setting with its own command. A replayed create
  // (same idempotency key) that already has it set needs no second write.
  if (input.locale && created.locale !== input.locale) {
    return setPropertyLocale(client, created.id, created.version, input.locale, meta);
  }
  return created;
}

/** Sets (or, with null, clears) the locale a property's money and dates are shown in. */
export async function setPropertyLocale(
  client: Client,
  propertyId: string,
  expectedVersion: number,
  locale: string | null,
  meta: CommandMeta,
): Promise<Property> {
  const row = unwrap(
    await client.rpc("set_property_locale", {
      p_property_id: propertyId,
      p_expected_version: expectedVersion,
      p_locale: locale as string,
      p_correlation_id: meta.correlationId,
    }),
  );
  return toProperty(row);
}

export async function updateProperty(
  client: Client,
  workspaceId: string,
  propertyId: string,
  patch: UpdatePropertyInput,
  meta: CommandMeta,
): Promise<Property> {
  const current = await getProperty(client, workspaceId, propertyId);
  assertVersion(patch.expectedVersion, current.version, "property", propertyId);
  const { locale, expectedVersion: _expected, ...fields } = patch;
  const onlyLocale = locale !== undefined && Object.values(fields).every((v) => v === undefined);
  if (onlyLocale) return setPropertyLocale(client, propertyId, patch.expectedVersion, locale, meta);
  const updated = await updatePropertyFields(client, propertyId, patch, current, meta);
  if (locale === undefined || locale === updated.locale) return updated;
  return setPropertyLocale(client, propertyId, updated.version, locale, meta);
}

async function updatePropertyFields(
  client: Client,
  propertyId: string,
  patch: UpdatePropertyInput,
  current: Property,
  meta: CommandMeta,
): Promise<Property> {
  const row = unwrap(
    await client.rpc("update_property", {
      p_property_id: propertyId,
      p_expected_version: patch.expectedVersion,
      p_label: pick(patch.label, current.label),
      p_management_mode: pick(patch.managementMode, current.managementMode),
      p_timezone: pick(patch.timezone, current.timezone),
      p_address_line1: pick(patch.addressLine1, current.addressLine1) as string,
      p_address_line2: pick(patch.addressLine2, current.addressLine2) as string,
      p_locality: pick(patch.locality, current.locality) as string,
      p_region: pick(patch.region, current.region) as string,
      p_postal_code: pick(patch.postalCode, current.postalCode) as string,
      p_country_code: pick(patch.countryCode, current.countryCode) as string,
      p_status: pick(patch.status, current.status),
      p_correlation_id: meta.correlationId,
    }),
  );
  return toProperty(row);
}

export async function getCurrentAuthority(
  client: Client,
  workspaceId: string,
  propertyId: string,
): Promise<AuthorityVersion | null> {
  const rows = unwrap(
    await client
      .from("authority_versions")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("property_id", propertyId)
      .order("version_no", { ascending: false })
      .limit(1),
  );
  return rows[0] ? toAuthorityVersion(rows[0]) : null;
}

// ---------------------------------------------------------------------------
// Spaces
// ---------------------------------------------------------------------------

export async function listSpaces(
  client: Client,
  workspaceId: string,
  propertyId: string,
  options: { includeArchived?: boolean } = {},
): Promise<Space[]> {
  let query = client
    .from("spaces")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("property_id", propertyId)
    .order("sort_order")
    .order("label");
  if (!options.includeArchived) query = query.eq("status", "active");
  return unwrap(await query).map(toSpace);
}

export async function getSpace(client: Client, workspaceId: string, propertyId: string, spaceId: string): Promise<Space> {
  const row = unwrap(
    await client
      .from("spaces")
      .select("*")
      .eq("id", spaceId)
      .eq("workspace_id", workspaceId)
      .eq("property_id", propertyId)
      .maybeSingle(),
  );
  return toSpace(row);
}

export async function createSpace(
  client: Client,
  workspaceId: string,
  propertyId: string,
  input: CreateSpaceInput,
  meta: CommandMeta,
): Promise<Space> {
  await getProperty(client, workspaceId, propertyId);
  const row = unwrap(
    await client.rpc("create_space", {
      p_property_id: propertyId,
      p_label: input.label,
      p_kind: input.kind,
      p_access_class: input.accessClass,
      p_parent_space_id: input.parentSpaceId ?? undefined,
      p_description: input.description ?? undefined,
      p_sort_order: input.sortOrder,
      p_idempotency_key: meta.idempotencyKey ?? undefined,
      p_correlation_id: meta.correlationId,
    }),
  );
  return toSpace(row);
}

export async function updateSpace(
  client: Client,
  workspaceId: string,
  propertyId: string,
  spaceId: string,
  patch: UpdateSpaceInput,
  meta: CommandMeta,
): Promise<Space> {
  const current = await getSpace(client, workspaceId, propertyId, spaceId);
  assertVersion(patch.expectedVersion, current.version, "space", spaceId);
  const row = unwrap(
    await client.rpc("update_space", {
      p_space_id: spaceId,
      p_expected_version: patch.expectedVersion,
      p_label: pick(patch.label, current.label),
      p_kind: pick(patch.kind, current.kind),
      p_access_class: pick(patch.accessClass, current.accessClass),
      p_parent_space_id: pick(patch.parentSpaceId, current.parentSpaceId) as string,
      p_description: pick(patch.description, current.description) as string,
      p_sort_order: pick(patch.sortOrder, current.sortOrder),
      p_status: pick(patch.status, current.status),
      p_correlation_id: meta.correlationId,
    }),
  );
  return toSpace(row);
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

export async function listAssets(
  client: Client,
  workspaceId: string,
  propertyId: string,
  options: { includeInactive?: boolean } = {},
): Promise<Asset[]> {
  let query = client
    .from("assets")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("property_id", propertyId)
    .order("label");
  if (!options.includeInactive) query = query.eq("status", "active");
  return unwrap(await query).map(toAsset);
}

export async function getAsset(client: Client, workspaceId: string, propertyId: string, assetId: string): Promise<Asset> {
  const row = unwrap(
    await client
      .from("assets")
      .select("*")
      .eq("id", assetId)
      .eq("workspace_id", workspaceId)
      .eq("property_id", propertyId)
      .maybeSingle(),
  );
  return toAsset(row);
}

export async function createAsset(
  client: Client,
  workspaceId: string,
  propertyId: string,
  input: CreateAssetInput,
  meta: CommandMeta,
): Promise<Asset> {
  await getProperty(client, workspaceId, propertyId);
  const row = unwrap(
    await client.rpc("create_asset", {
      p_property_id: propertyId,
      p_label: input.label,
      p_category: input.category,
      p_space_id: input.spaceId ?? undefined,
      p_condition: input.condition ?? "unknown",
      p_description: input.description ?? undefined,
      p_manufacturer: input.manufacturer ?? undefined,
      p_model: input.model ?? undefined,
      p_installed_on: input.installedOn ?? undefined,
      p_warranty_expires_on: input.warrantyExpiresOn ?? undefined,
      p_idempotency_key: meta.idempotencyKey ?? undefined,
      p_correlation_id: meta.correlationId,
    }),
  );
  return toAsset(row);
}

export async function updateAsset(
  client: Client,
  workspaceId: string,
  propertyId: string,
  assetId: string,
  patch: UpdateAssetInput,
  meta: CommandMeta,
): Promise<Asset> {
  const current = await getAsset(client, workspaceId, propertyId, assetId);
  assertVersion(patch.expectedVersion, current.version, "asset", assetId);
  const row = unwrap(
    await client.rpc("update_asset", {
      p_asset_id: assetId,
      p_expected_version: patch.expectedVersion,
      p_label: pick(patch.label, current.label),
      p_category: pick(patch.category, current.category),
      p_space_id: pick(patch.spaceId, current.spaceId) as string,
      p_condition: pick(patch.condition, current.condition),
      p_description: pick(patch.description, current.description) as string,
      p_manufacturer: pick(patch.manufacturer, current.manufacturer) as string,
      p_model: pick(patch.model, current.model) as string,
      p_installed_on: pick(patch.installedOn, current.installedOn) as string,
      p_warranty_expires_on: pick(patch.warrantyExpiresOn, current.warrantyExpiresOn) as string,
      p_status: pick(patch.status, current.status),
      p_correlation_id: meta.correlationId,
    }),
  );
  return toAsset(row);
}

// ---------------------------------------------------------------------------
// Parties and property relationships
// ---------------------------------------------------------------------------

export async function listParties(client: Client, workspaceId: string): Promise<Party[]> {
  const rows = unwrap(
    await client.from("parties").select("*").eq("workspace_id", workspaceId).order("status").order("display_name"),
  );
  return rows.map(toParty);
}

export async function createParty(
  client: Client,
  workspaceId: string,
  input: CreatePartyInput,
  meta: CommandMeta,
): Promise<Party> {
  const row = unwrap(
    await client.rpc("create_party", {
      p_workspace_id: workspaceId,
      p_kind: input.kind,
      p_display_name: input.displayName,
      p_idempotency_key: meta.idempotencyKey ?? undefined,
      p_correlation_id: meta.correlationId,
    }),
  );
  return toParty(row);
}

export async function updateParty(
  client: Client,
  workspaceId: string,
  partyId: string,
  patch: UpdatePartyInput,
  meta: CommandMeta,
): Promise<Party> {
  const current = toParty(
    unwrap(await client.from("parties").select("*").eq("id", partyId).eq("workspace_id", workspaceId).maybeSingle()),
  );
  assertVersion(patch.expectedVersion, current.version, "party", partyId);
  const row = unwrap(
    await client.rpc("update_party", {
      p_party_id: partyId,
      p_expected_version: patch.expectedVersion,
      p_display_name: pick(patch.displayName, current.displayName),
      p_status: pick(patch.status, current.status),
      p_correlation_id: meta.correlationId,
    }),
  );
  return toParty(row);
}

export async function listPropertyParties(
  client: Client,
  workspaceId: string,
  propertyId: string,
): Promise<PropertyParty[]> {
  const [links, parties] = await Promise.all([
    client
      .from("property_parties")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("property_id", propertyId)
      .order("status")
      .order("role"),
    client.from("parties").select("id, display_name, kind").eq("workspace_id", workspaceId),
  ]);
  const byId = new Map(unwrap(parties).map((p) => [p.id, p]));
  return unwrap(links).map((r) => ({
    id: r.id,
    propertyId: r.property_id,
    partyId: r.party_id,
    partyDisplayName: byId.get(r.party_id)?.display_name ?? null,
    partyKind: byId.get(r.party_id)?.kind ?? null,
    role: r.role,
    effectiveFrom: r.effective_from,
    effectiveTo: r.effective_to,
    status: r.status,
    version: r.version,
  }));
}

export async function linkPropertyParty(
  client: Client,
  workspaceId: string,
  propertyId: string,
  input: LinkPropertyPartyInput,
  meta: CommandMeta,
): Promise<PropertyParty> {
  await getProperty(client, workspaceId, propertyId);
  const row = unwrap(
    await client.rpc("link_property_party", {
      p_property_id: propertyId,
      p_party_id: input.partyId,
      p_role: input.role,
      p_effective_from: input.effectiveFrom ?? undefined,
      p_effective_to: input.effectiveTo ?? undefined,
      p_idempotency_key: meta.idempotencyKey ?? undefined,
      p_correlation_id: meta.correlationId,
    }),
  );
  const links = await listPropertyParties(client, workspaceId, propertyId);
  return links.find((l) => l.id === row.id) as PropertyParty;
}

export async function updatePropertyParty(
  client: Client,
  workspaceId: string,
  propertyId: string,
  linkId: string,
  patch: UpdatePropertyPartyInput,
  meta: CommandMeta,
): Promise<PropertyParty> {
  const current = (await listPropertyParties(client, workspaceId, propertyId)).find((l) => l.id === linkId);
  if (!current) throw new DomainError(404, "not_found");
  assertVersion(patch.expectedVersion, current.version, "property_party", linkId);
  unwrap(
    await client.rpc("update_property_party", {
      p_property_party_id: linkId,
      p_expected_version: patch.expectedVersion,
      p_effective_from: pick(patch.effectiveFrom, current.effectiveFrom) as string,
      p_effective_to: pick(patch.effectiveTo, current.effectiveTo) as string,
      p_status: pick(patch.status, current.status),
      p_correlation_id: meta.correlationId,
    }),
  );
  return (await listPropertyParties(client, workspaceId, propertyId)).find((l) => l.id === linkId) as PropertyParty;
}

// ---------------------------------------------------------------------------
// Scoped context projection (integration contract v1, read-only)
// ---------------------------------------------------------------------------

export interface PropertyContextV1 {
  schemaVersion: 1;
  workspaceId: string;
  property: Property;
  authority: AuthorityVersion | null;
  spaces: SpaceNode[];
  assets: Asset[];
  relationships: PropertyParty[];
  /** Capabilities that do not exist yet are declared, never simulated. */
  unavailable: { verifiedFacts: "M3"; occupancy: "M2"; cases: "M5" };
}

export async function getPropertyContext(
  client: Client,
  workspaceId: string,
  propertyId: string,
): Promise<PropertyContextV1> {
  const property = await getProperty(client, workspaceId, propertyId);
  const [authority, spaces, assets, relationships] = await Promise.all([
    getCurrentAuthority(client, workspaceId, propertyId),
    listSpaces(client, workspaceId, propertyId),
    listAssets(client, workspaceId, propertyId),
    listPropertyParties(client, workspaceId, propertyId),
  ]);
  return {
    schemaVersion: 1,
    workspaceId,
    property,
    authority,
    spaces: buildSpaceTree(spaces, assets),
    assets,
    relationships: relationships.filter((r) => r.status === "active"),
    unavailable: { verifiedFacts: "M3", occupancy: "M2", cases: "M5" },
  };
}
