import { apiRoute } from "@/lib/api/handler";
import { cancelBroadcast } from "@/modules/notices";

/** Drops a draft notice. */
export const POST = apiRoute({ params: ["workspaceId", "broadcastId"], mutation: true }, async ({ supabase, params, correlationId }) => {
  await cancelBroadcast(supabase, params.broadcastId, { correlationId });
  return { body: { ok: true } };
});
