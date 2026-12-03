import { apiRoute, readJson } from "@/lib/api/handler";
import { updatePropertyParty, updatePropertyPartyInput } from "@/modules/records";

export const PATCH = apiRoute(
  { params: ["workspaceId", "propertyId", "linkId"], mutation: true },
  async ({ request, supabase, params, correlationId }) => {
    const input = await readJson(request, updatePropertyPartyInput);
    const relationship = await updatePropertyParty(
      supabase,
      params.workspaceId,
      params.propertyId,
      params.linkId,
      input,
      { correlationId },
    );
    return { body: { relationship } };
  },
);
