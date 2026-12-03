import { apiRoute, readJson } from "@/lib/api/handler";
import { getCurrentAuthority, getProperty, updateProperty, updatePropertyInput } from "@/modules/records";

export const GET = apiRoute({ params: ["workspaceId", "propertyId"] }, async ({ supabase, params }) => {
  const property = await getProperty(supabase, params.workspaceId, params.propertyId);
  const authority = await getCurrentAuthority(supabase, params.workspaceId, params.propertyId);
  return { body: { property, authority } };
});

export const PATCH = apiRoute(
  { params: ["workspaceId", "propertyId"], mutation: true },
  async ({ request, supabase, params, correlationId }) => {
    const input = await readJson(request, updatePropertyInput);
    const property = await updateProperty(supabase, params.workspaceId, params.propertyId, input, { correlationId });
    return { body: { property } };
  },
);
