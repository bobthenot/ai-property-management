import { apiRoute, readJson } from "@/lib/api/handler";
import { updateMembership, updateMembershipInput } from "@/modules/records";

/** Owners/admins change a member's role or revoke access (version-checked). */
export const PATCH = apiRoute(
  { params: ["workspaceId", "membershipId"], mutation: true },
  async ({ request, supabase, params, correlationId }) => {
    const input = await readJson(request, updateMembershipInput);
    const member = await updateMembership(supabase, params.workspaceId, params.membershipId, input, { correlationId });
    return { body: { member } };
  },
);
