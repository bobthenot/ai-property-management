import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { setRequestUrgency } from "@/modules/cases";
import { assertInWorkspace } from "@/modules/records";

const body = z.object({ urgency: z.enum(["routine", "urgent", "emergency"]) }).strict();

/** The owner's urgency for a tenant's request. Only an urgency code or the owner backs can use the standing rule. */
export const POST = apiRoute({ params: ["workspaceId", "requestId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "maintenance_requests", params.requestId, params.workspaceId);
  return { body: { request: await setRequestUrgency(supabase, params.requestId, input.urgency, { correlationId }) } };
});
