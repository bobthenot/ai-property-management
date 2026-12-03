import { apiRoute, readJson } from "@/lib/api/handler";
import { createSpace, createSpaceInput, getProperty, listSpaces } from "@/modules/records";

export const GET = apiRoute({ params: ["workspaceId", "propertyId"] }, async ({ request, supabase, params }) => {
  await getProperty(supabase, params.workspaceId, params.propertyId);
  const includeArchived = request.nextUrl.searchParams.get("include") === "archived";
  return { body: { spaces: await listSpaces(supabase, params.workspaceId, params.propertyId, { includeArchived }) } };
});

export const POST = apiRoute(
  { params: ["workspaceId", "propertyId"], mutation: true },
  async ({ request, supabase, params, correlationId, idempotencyKey }) => {
    const input = await readJson(request, createSpaceInput);
    const space = await createSpace(supabase, params.workspaceId, params.propertyId, input, {
      correlationId,
      idempotencyKey,
    });
    return { status: 201, body: { space } };
  },
);
