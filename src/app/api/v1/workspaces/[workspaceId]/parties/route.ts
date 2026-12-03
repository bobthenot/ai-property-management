import { apiRoute, readJson } from "@/lib/api/handler";
import { createParty, createPartyInput, getWorkspace, listParties } from "@/modules/records";

export const GET = apiRoute({ params: ["workspaceId"] }, async ({ supabase, user, params }) => {
  await getWorkspace(supabase, params.workspaceId, user.id);
  return { body: { parties: await listParties(supabase, params.workspaceId) } };
});

export const POST = apiRoute(
  { params: ["workspaceId"], mutation: true },
  async ({ request, supabase, params, correlationId, idempotencyKey }) => {
    const input = await readJson(request, createPartyInput);
    const party = await createParty(supabase, params.workspaceId, input, { correlationId, idempotencyKey });
    return { status: 201, body: { party } };
  },
);
