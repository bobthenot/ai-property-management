import { apiRoute, readJson } from "@/lib/api/handler";
import { createAsset, createAssetInput, getProperty, listAssets } from "@/modules/records";

export const GET = apiRoute({ params: ["workspaceId", "propertyId"] }, async ({ request, supabase, params }) => {
  await getProperty(supabase, params.workspaceId, params.propertyId);
  const includeInactive = request.nextUrl.searchParams.get("include") === "inactive";
  return { body: { assets: await listAssets(supabase, params.workspaceId, params.propertyId, { includeInactive }) } };
});

export const POST = apiRoute(
  { params: ["workspaceId", "propertyId"], mutation: true },
  async ({ request, supabase, params, correlationId, idempotencyKey }) => {
    const input = await readJson(request, createAssetInput);
    const asset = await createAsset(supabase, params.workspaceId, params.propertyId, input, {
      correlationId,
      idempotencyKey,
    });
    return { status: 201, body: { asset } };
  },
);
