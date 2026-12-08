import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import {
  maintenanceContactInput,
  maintenanceContactV1,
  type MaintenanceContactV1,
} from "@/integrations/contracts/maintenance-contacts";
import type { Database } from "@/lib/supabase/database.types";
import { fromDatabaseError } from "@/modules/governance";

type Client = SupabaseClient<Database>;

/**
 * The owner's maintenance vendors: read through RLS (members), written only
 * through save_maintenance_contacts (editor or above), the same tables and
 * rules the maintenance agent uses (supabase/migrations/20261203233000 and
 * 20261209100000).
 */

/** One vendor to save; expectedVersion is required when contactId is set. */
export const saveVendorInput = maintenanceContactInput.and(z.object({ expectedVersion: z.number().int().min(1).optional() }));

export const saveVendorsInput = z
  .object({ contacts: z.array(saveVendorInput).min(1).max(200) })
  .strict()
  .superRefine((v, ctx) => {
    v.contacts.forEach((c, i) => {
      if (c.contactId && !c.expectedVersion) ctx.addIssue({ code: "custom", path: ["contacts", i, "expectedVersion"], message: "required with contactId" });
    });
  });
export type SaveVendorsInput = z.infer<typeof saveVendorsInput>;

type Row = {
  id: string;
  party_id: string;
  all_properties: boolean;
  notes: string | null;
  status: string;
  version: number;
  parties: { display_name: string; kind: string } | null;
  maintenance_contact_methods: { method: string; address: string; availability: string; label: string | null; status: string; rank: number }[];
  maintenance_contact_services: { category: string; urgencies: string[]; priority: number; status: string }[];
};

export async function listVendors(client: Client, workspaceId: string): Promise<MaintenanceContactV1[]> {
  const [contacts, links] = await Promise.all([
    client
      .from("maintenance_contacts")
      .select(
        "id, party_id, all_properties, notes, status, version, parties(display_name, kind), maintenance_contact_methods(method, address, availability, label, status, rank), maintenance_contact_services(category, urgencies, priority, status)",
      )
      .eq("workspace_id", workspaceId)
      .neq("status", "archived"),
    client.from("property_parties").select("party_id, property_id").eq("workspace_id", workspaceId).eq("role", "contractor").eq("status", "active"),
  ]);
  if (contacts.error) throw fromDatabaseError(contacts.error);
  if (links.error) throw fromDatabaseError(links.error);
  const byParty = new Map<string, string[]>();
  for (const l of links.data ?? []) byParty.set(l.party_id, [...(byParty.get(l.party_id) ?? []), l.property_id]);
  return ((contacts.data ?? []) as unknown as Row[])
    .map((c) =>
      maintenanceContactV1.parse({
        contactId: c.id,
        partyId: c.party_id,
        name: c.parties?.display_name ?? "",
        kind: c.parties?.kind === "person" ? "person" : "organization",
        status: c.status,
        version: c.version,
        allProperties: c.all_properties,
        notes: c.notes,
        methods: c.maintenance_contact_methods
          .filter((m) => m.status === "active")
          .sort((a, b) => a.rank - b.rank)
          .map(({ method, address, rank, availability, label }) => ({ method, address, rank, availability, label })),
        services: c.maintenance_contact_services
          .filter((s) => s.status === "active")
          .map((s) => ({ category: s.category, urgencies: s.urgencies, priority: s.priority, notes: null })),
        propertyIds: (byParty.get(c.party_id) ?? []).sort(),
      }),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveVendors(client: Client, workspaceId: string, input: SaveVendorsInput, meta: { correlationId: string }): Promise<MaintenanceContactV1[]> {
  const r = await client.rpc("save_maintenance_contacts", {
    p_workspace_id: workspaceId,
    p_contacts: input.contacts,
    p_correlation_id: meta.correlationId,
  });
  if (r.error) throw fromDatabaseError(r.error as { code?: string; message?: string; details?: string });
  return z.array(maintenanceContactV1).parse(r.data);
}
