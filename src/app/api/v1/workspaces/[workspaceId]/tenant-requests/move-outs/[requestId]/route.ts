import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { closeMoveOut, confirmMoveOutNotice } from "@/modules/tenant-requests";

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm"), tenancyId: z.uuid(), givenOn: z.iso.date(), endsOn: z.iso.date() }).strict(),
  z.object({ action: z.enum(["completed", "cancelled"]), note: z.string().trim().min(1).max(500).nullable().optional() }).strict(),
]);

/** The owner confirms a tenant's notice (records the tenancy notice) or closes the move-out. */
export const POST = apiRoute({ params: ["workspaceId", "requestId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  if (input.action === "confirm") await confirmMoveOutNotice(supabase, params.requestId, input, { correlationId });
  else await closeMoveOut(supabase, params.requestId, input.action, input.note ?? null, { correlationId });
  return { body: { ok: true } };
});
