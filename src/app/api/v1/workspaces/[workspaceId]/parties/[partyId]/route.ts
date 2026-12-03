import { apiRoute, readJson } from "@/lib/api/handler";
import { updateParty, updatePartyInput } from "@/modules/records";

export const PATCH = apiRoute(
  { params: ["workspaceId", "partyId"], mutation: true },
  async ({ request, supabase, params, correlationId }) => {
    const input = await readJson(request, updatePartyInput);
    const party = await updateParty(supabase, params.workspaceId, params.partyId, input, { correlationId });
    return { body: { party } };
  },
);
