import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

import { getProperty, getWorkspace, listAssets, listParties, listProperties, listPropertyParties, listSpaces } from "../service";
import { buildPortableExport } from "./export";
import type { PortablePropertyV1 } from "./format";
import { planPropertyImport, type ImportPlan, type ImportTarget } from "./import-plan";

type Client = SupabaseClient<Database>;

/**
 * Read-only export through the same RLS-scoped reads as the rest of the
 * app: a user can export only a property in a workspace where they are an
 * active member. Writes nothing (no audit row: it is a read).
 */
export async function exportProperty(client: Client, userId: string, workspaceId: string, propertyId: string, sourceSchemaVersion: string): Promise<PortablePropertyV1> {
  const { workspace } = await getWorkspace(client, workspaceId, userId);
  const property = await getProperty(client, workspaceId, propertyId);
  const [spaces, assets, relationships, parties] = await Promise.all([
    listSpaces(client, workspaceId, propertyId, { includeArchived: true }),
    listAssets(client, workspaceId, propertyId, { includeInactive: true }),
    listPropertyParties(client, workspaceId, propertyId),
    listParties(client, workspaceId),
  ]);
  return buildPortableExport({
    property,
    spaces,
    assets,
    relationships,
    parties,
    exportedAt: new Date().toISOString(),
    sourceSchemaVersion,
    dataClassification: workspace.dataClassification,
  });
}

/** Dry run against a workspace the user belongs to. Executes nothing. */
export async function dryRunPropertyImport(client: Client, userId: string, workspaceId: string, file: unknown, options: Pick<ImportTarget, "reuseParties" | "includeArchived"> = {}): Promise<ImportPlan> {
  const { workspace } = await getWorkspace(client, workspaceId, userId);
  const [properties, parties] = await Promise.all([listProperties(client, workspaceId), listParties(client, workspaceId)]);
  const target: ImportTarget = {
    workspaceClassification: workspace.dataClassification === "deidentified" ? "deidentified" : "synthetic",
    existingProperties: properties.map((p) => ({ id: p.id, label: p.label, addressLine1: p.addressLine1, locality: p.locality, postalCode: p.postalCode })),
    existingParties: parties.map((p) => ({ id: p.id, kind: p.kind, displayName: p.displayName })),
    ...options,
  };
  return planPropertyImport(file, target, () => crypto.randomUUID());
}
