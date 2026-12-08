import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { fromDatabaseError } from "@/modules/governance";

const body = z.object({ phone: z.string().regex(/^\+[1-9]\d{6,14}$/) }).strict();

/**
 * Links the signed-in member's phone to the owner texting line. Returns a
 * 6-digit code, shown once; the member texts it to the property's number
 * from that phone within 15 minutes. Only a hash of the code is stored.
 */
export const POST = apiRoute({ params: ["workspaceId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  const r = await supabase.rpc("start_owner_phone_enrolment", { p_workspace_id: params.workspaceId, p_phone: input.phone, p_correlation_id: correlationId });
  if (r.error) throw fromDatabaseError(r.error as { code?: string; message?: string; details?: string });
  return { status: 201, body: r.data };
});
