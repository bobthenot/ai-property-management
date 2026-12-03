import { apiRoute, readJson } from "@/lib/api/handler";
import { getProperty, linkPropertyParty, linkPropertyPartyInput, listPropertyParties } from "@/modules/records";

export const GET = apiRoute({ params: ["workspaceId", "propertyId"] }, async ({ supabase, params }) => {
  await getProperty(supabase, params.workspaceId, params.propertyId);
  return { body: { relationships: await listPropertyParties(supabase, params.workspaceId, params.propertyId) } };
});

export const POST = apiRoute(
  { params: ["workspaceId", "propertyId"], mutation: true },
  async ({ request, supabase, params, correlationId, idempotencyKey }) => {
    const input = await readJson(request, linkPropertyPartyInput);
    const relationship = await linkPropertyParty(supabase, params.workspaceId, params.propertyId, input, {
      correlationId,
      idempotencyKey,
    });
    return { status: 201, body: { relationship } };
  },
);
