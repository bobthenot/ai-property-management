import { apiRoute, readJson } from "@/lib/api/handler";
import { getAsset, updateAsset, updateAssetInput } from "@/modules/records";

export const GET = apiRoute({ params: ["workspaceId", "propertyId", "assetId"] }, async ({ supabase, params }) => ({
  body: { asset: await getAsset(supabase, params.workspaceId, params.propertyId, params.assetId) },
}));

export const PATCH = apiRoute(
  { params: ["workspaceId", "propertyId", "assetId"], mutation: true },
  async ({ request, supabase, params, correlationId }) => {
    const input = await readJson(request, updateAssetInput);
    const asset = await updateAsset(supabase, params.workspaceId, params.propertyId, params.assetId, input, {
      correlationId,
    });
    return { body: { asset } };
  },
);
