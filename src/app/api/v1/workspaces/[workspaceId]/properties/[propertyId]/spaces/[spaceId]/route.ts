import { apiRoute, readJson } from "@/lib/api/handler";
import { getSpace, updateSpace, updateSpaceInput } from "@/modules/records";

export const GET = apiRoute({ params: ["workspaceId", "propertyId", "spaceId"] }, async ({ supabase, params }) => ({
  body: { space: await getSpace(supabase, params.workspaceId, params.propertyId, params.spaceId) },
}));

export const PATCH = apiRoute(
  { params: ["workspaceId", "propertyId", "spaceId"], mutation: true },
  async ({ request, supabase, params, correlationId }) => {
    const input = await readJson(request, updateSpaceInput);
    const space = await updateSpace(supabase, params.workspaceId, params.propertyId, params.spaceId, input, {
      correlationId,
    });
    return { body: { space } };
  },
);
