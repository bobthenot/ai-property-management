import { apiRoute, readJson } from "@/lib/api/handler";
import { createProperty, createPropertyInput, getWorkspace, listProperties } from "@/modules/records";

export const GET = apiRoute({ params: ["workspaceId"] }, async ({ supabase, user, params }) => {
  await getWorkspace(supabase, params.workspaceId, user.id);
  return { body: { properties: await listProperties(supabase, params.workspaceId) } };
});

export const POST = apiRoute(
  { params: ["workspaceId"], mutation: true },
  async ({ request, supabase, params, correlationId, idempotencyKey }) => {
    const input = await readJson(request, createPropertyInput);
    const property = await createProperty(supabase, params.workspaceId, input, { correlationId, idempotencyKey });
    return { status: 201, body: { property } };
  },
);
