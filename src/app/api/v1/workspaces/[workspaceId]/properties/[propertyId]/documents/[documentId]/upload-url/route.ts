import { apiRoute } from "@/lib/api/handler";
import { assertInPropertyScope, getProperty, issueLeaseUploadUrl } from "@/modules/records";

/** A fresh signed upload URL for the caller's own open reservation (retry after an interrupted upload). */
export const POST = apiRoute({ params: ["workspaceId", "propertyId", "documentId"], mutation: true }, async ({ supabase, params }) => {
  await getProperty(supabase, params.workspaceId, params.propertyId);
  await assertInPropertyScope(supabase, "documents", params.documentId, params.workspaceId, params.propertyId);
  return { status: 200, body: await issueLeaseUploadUrl(supabase, params.workspaceId, params.propertyId, params.documentId) };
});
