import { apiRoute } from "@/lib/api/handler";
import { listActivity } from "@/modules/governance";
import { getProperty } from "@/modules/records";

export const GET = apiRoute({ params: ["workspaceId", "propertyId"] }, async ({ request, supabase, params }) => {
  await getProperty(supabase, params.workspaceId, params.propertyId);
  const search = request.nextUrl.searchParams;
  const limit = Number(search.get("limit") ?? 50);
  const before = Number(search.get("before") ?? 0);
  const activity = await listActivity(supabase, {
    workspaceId: params.workspaceId,
    propertyId: params.propertyId,
    limit: Number.isFinite(limit) ? limit : 50,
    beforeSeq: Number.isFinite(before) && before > 0 ? before : undefined,
  });
  return { body: { activity } };
});
