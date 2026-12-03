import { apiRoute } from "@/lib/api/handler";
import { listMyWorkspaces } from "@/modules/records";

export const GET = apiRoute({ params: [] }, async ({ supabase, user }) => ({
  body: { workspaces: await listMyWorkspaces(supabase, user.id) },
}));
