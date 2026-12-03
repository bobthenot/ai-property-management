import { apiRoute } from "@/lib/api/handler";
import { assertInPropertyScope, getProperty, requestLeaseExtraction } from "@/modules/records";

/** Read the lease again (after a failure or with a newer extractor). */
export const POST = apiRoute({ params: ["workspaceId", "propertyId", "documentId"], mutation: true }, async ({ supabase, params, correlationId }) => {
  await getProperty(supabase, params.workspaceId, params.propertyId);
  await assertInPropertyScope(supabase, "documents", params.documentId, params.workspaceId, params.propertyId);
  await requestLeaseExtraction(supabase, params.documentId, { correlationId });
  return { status: 202, body: { queued: true } };
});
