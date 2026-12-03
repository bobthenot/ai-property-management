import { apiRoute } from "@/lib/api/handler";
import { getWorkspace, listMembers } from "@/modules/records";

export const GET = apiRoute({ params: ["workspaceId"] }, async ({ supabase, user, params }) => {
  await getWorkspace(supabase, params.workspaceId, user.id);
  return { body: { members: await listMembers(supabase, params.workspaceId) } };
});
