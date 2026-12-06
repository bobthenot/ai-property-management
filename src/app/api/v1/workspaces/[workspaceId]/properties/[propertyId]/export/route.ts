import { apiRoute } from "@/lib/api/handler";
import { EXPECTED_SCHEMA_VERSION } from "@/lib/readiness";
import { portability } from "@/modules/records";

/**
 * Portable property export (format v1). Read-only and RLS-scoped: members
 * of the workspace only; outsiders get 404 like every other route. Contains
 * no users, memberships, credentials, audit history or record versions.
 */
export const GET = apiRoute({ params: ["workspaceId", "propertyId"] }, async ({ supabase, user, params }) => ({
  body: await portability.exportProperty(supabase, user.id, params.workspaceId, params.propertyId, EXPECTED_SCHEMA_VERSION),
}));
