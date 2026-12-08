import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { workspaceFormatter, type WorkspaceFormatter } from "@/modules/locale";

/**
 * Money and date formatters for a workspace's pages, following each
 * property's locale (TRI-008). One small read of the workspace's properties;
 * RLS limits it to what the member can see.
 */
export async function workspaceFormatting(client: SupabaseClient<Database>, workspaceId: string): Promise<WorkspaceFormatter> {
  const { data } = await client
    .from("properties")
    .select("id, currency, locale, country_code, jurisdiction_code, timezone")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: true });
  return workspaceFormatter(
    (data ?? []).map((p) => ({
      id: p.id,
      currency: p.currency,
      locale: p.locale,
      countryCode: p.country_code,
      jurisdictionCode: p.jurisdiction_code,
      timezone: p.timezone,
    })),
  );
}
