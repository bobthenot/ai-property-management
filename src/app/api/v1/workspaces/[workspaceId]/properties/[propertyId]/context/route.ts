import { apiRoute } from "@/lib/api/handler";
import { getPropertyContext } from "@/modules/records";

/**
 * Scoped, read-only property context (integration contract v1). The shape
 * agents and channel adapters consume; it contains recorded structure only,
 * and declares capabilities that do not exist yet instead of simulating them.
 */
export const GET = apiRoute({ params: ["workspaceId", "propertyId"] }, async ({ supabase, params }) => ({
  body: await getPropertyContext(supabase, params.workspaceId, params.propertyId),
}));
