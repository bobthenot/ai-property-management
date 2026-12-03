import { apiRoute } from "@/lib/api/handler";
import { documentUrl } from "@/modules/records";

/** A short-lived signed link to the original (members only); the page opens it at ?page=N. */
export const GET = apiRoute({ params: ["workspaceId", "propertyId", "documentId"] }, async ({ request, supabase, params }) => {
  const url = await documentUrl(supabase, params.workspaceId, params.propertyId, params.documentId);
  const page = Number(request.nextUrl.searchParams.get("page"));
  return { body: { url: Number.isInteger(page) && page > 0 ? `${url}#page=${page}` : url } };
});

