import { z } from "zod";

import {
  CONTACT_CATEGORIES,
  CONTACT_URGENCIES,
  contactMatchV1,
  maintenanceContactInput,
  maintenanceContactV1,
  type ContactCategory,
  type ContactMatchV1,
  type ContactUrgency,
  type MaintenanceContactInput,
  type MaintenanceContactV1,
} from "../../integrations/contracts/maintenance-contacts.js";
import { call, type AgentClient } from "../../integrations/supabase/agent-db.js";

/**
 * The maintenance contacts directory, read from and written to Supabase.
 *
 * The maintenance agent needs one call:
 *
 *   const who = await contacts.forRequest({ propertyId, category, urgency });
 *   // who[0].contactNow -> { method: "sms", address: "+1...", ... } or null
 *
 * `who` is already in the order to try: the owner's priority for that
 * category, then name. An empty list means nobody on file handles it, and the
 * request goes to the owner.
 */
export interface MaintenanceContactDirectory {
  forRequest(q: { propertyId: string; category: ContactCategory; urgency: ContactUrgency; at?: Date }): Promise<ContactMatchV1[]>;
}

export class SupabaseMaintenanceContacts implements MaintenanceContactDirectory {
  constructor(private readonly db: AgentClient) {}

  async forRequest(q: { propertyId: string; category: ContactCategory; urgency: ContactUrgency; at?: Date }): Promise<ContactMatchV1[]> {
    const rows = await call(this.db, "agent_maintenance_contacts_for", {
      p_property_id: q.propertyId,
      p_category: q.category,
      p_urgency: q.urgency,
      ...(q.at ? { p_at: q.at.toISOString() } : {}),
    });
    return z.array(contactMatchV1).parse(rows);
  }

  async list(workspaceId: string, includeArchived = false): Promise<MaintenanceContactV1[]> {
    const rows = await call(this.db, "agent_maintenance_contacts", { p_workspace_id: workspaceId, p_include_archived: includeArchived });
    return z.array(maintenanceContactV1).parse(rows);
  }

  /**
   * Adds or changes one contact. Without contactId, a contact with the same
   * name is updated (so an import can be run again). With contactId, pass
   * the version you read; a stale one throws a version_conflict.
   */
  async save(workspaceId: string, input: MaintenanceContactInput, expectedVersion?: number): Promise<MaintenanceContactV1> {
    const parsed = maintenanceContactInput.parse(input);
    const row = await call(this.db, "agent_save_maintenance_contact", {
      p_workspace_id: workspaceId,
      p_contact: JSON.parse(JSON.stringify(parsed)),
      ...(expectedVersion !== undefined ? { p_expected_version: expectedVersion } : {}),
    });
    return maintenanceContactV1.parse(row);
  }
}

/** In-memory directory for unit tests only (Liam's rule: real data lives in Supabase). */
export class InMemoryMaintenanceContacts implements MaintenanceContactDirectory {
  constructor(private readonly matches: (q: { category: ContactCategory; urgency: ContactUrgency }) => ContactMatchV1[]) {}
  async forRequest(q: { propertyId: string; category: ContactCategory; urgency: ContactUrgency }): Promise<ContactMatchV1[]> {
    return this.matches(q);
  }
}

export interface CoverageCell {
  category: ContactCategory;
  urgency: ContactUrgency;
  /** Names in the order they would be tried; empty = a gap. */
  names: string[];
}

/**
 * Who covers what at one property: every category and urgency, with the
 * contacts the agent would try. Gaps (no one) are what the owner should fill
 * before relying on the maintenance agent.
 */
export async function coverage(dir: MaintenanceContactDirectory, propertyId: string, at?: Date): Promise<CoverageCell[]> {
  const cells: CoverageCell[] = [];
  for (const category of CONTACT_CATEGORIES) {
    for (const urgency of CONTACT_URGENCIES) {
      const who = await dir.forRequest({ propertyId, category, urgency, ...(at ? { at } : {}) });
      cells.push({ category, urgency, names: who.map((w) => w.name) });
    }
  }
  return cells;
}
