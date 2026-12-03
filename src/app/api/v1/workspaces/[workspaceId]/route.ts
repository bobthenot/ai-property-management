import { apiRoute } from "@/lib/api/handler";
import { getWorkspace } from "@/modules/records";

export const GET = apiRoute({ params: ["workspaceId"] }, async ({ supabase, user, params }) => ({
  body: await getWorkspace(supabase, params.workspaceId, user.id),
}));
