import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

import { fromDatabaseError } from "./errors";

type Client = SupabaseClient<Database>;

export interface ActivityEntry {
  seq: number;
  id: string;
  propertyId: string | null;
  actorKind: "user" | "system" | "admin_operation";
  actorDisplayName: string | null;
  eventType: string;
  entityType: string;
  entityId: string;
  entityVersion: number | null;
  entityLabel: string | null;
  occurredAt: string;
  metadata: Record<string, unknown>;
}

const ACTIVITY_COLUMNS =
  "seq, id, property_id, actor_kind, actor_display_name, event_type, entity_type, entity_id, entity_version, entity_label, occurred_at, safe_metadata";

/**
 * Activity feed from real audit events (never fabricated). RLS restricts it
 * to the caller's workspaces; the explicit filters keep it in route scope.
 */
export async function listActivity(
  client: Client,
  scope: { workspaceId: string; propertyId?: string; limit?: number; beforeSeq?: number },
): Promise<ActivityEntry[]> {
  let query = client
    .from("activity_events")
    .select(ACTIVITY_COLUMNS)
    .eq("workspace_id", scope.workspaceId)
    .order("seq", { ascending: false })
    .limit(Math.min(Math.max(scope.limit ?? 50, 1), 200));
  if (scope.propertyId) query = query.eq("property_id", scope.propertyId);
  if (scope.beforeSeq) query = query.lt("seq", scope.beforeSeq);

  const { data, error } = await query;
  if (error) throw fromDatabaseError(error);
  return (data ?? []).map((row) => ({
    seq: Number(row.seq),
    id: row.id as string,
    propertyId: row.property_id,
    actorKind: row.actor_kind as ActivityEntry["actorKind"],
    actorDisplayName: row.actor_display_name,
    eventType: row.event_type as string,
    entityType: row.entity_type as string,
    entityId: row.entity_id as string,
    entityVersion: row.entity_version,
    entityLabel: row.entity_label,
    occurredAt: row.occurred_at as string,
    metadata: (row.safe_metadata ?? {}) as Record<string, unknown>,
  }));
}

/**
 * A cheap version stamp for polling: the highest audit sequence visible to
 * the caller in this scope. Clients refetch when it changes.
 */
export async function getChangeCursor(
  client: Client,
  scope: { workspaceId: string; propertyId?: string },
): Promise<number> {
  let query = client
    .from("audit_events")
    .select("seq")
    .eq("workspace_id", scope.workspaceId)
    .order("seq", { ascending: false })
    .limit(1);
  if (scope.propertyId) query = query.eq("property_id", scope.propertyId);
  const { data, error } = await query;
  if (error) throw fromDatabaseError(error);
  return data?.[0] ? Number(data[0].seq) : 0;
}
