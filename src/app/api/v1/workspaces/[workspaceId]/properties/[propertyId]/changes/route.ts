import { apiRoute } from "@/lib/api/handler";
import { getChangeCursor } from "@/modules/governance";

/**
 * Polling endpoint: returns the latest visible audit sequence for this
 * property. Clients refetch their projections when it changes. A property
 * outside the caller's scope simply yields 0 (RLS), so this leaks nothing.
 */
export const GET = apiRoute({ params: ["workspaceId", "propertyId"] }, async ({ supabase, params }) => ({
  body: { cursor: await getChangeCursor(supabase, { workspaceId: params.workspaceId, propertyId: params.propertyId }) },
}));
