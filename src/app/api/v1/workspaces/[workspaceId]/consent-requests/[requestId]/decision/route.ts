import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { decideConsentRequest } from "@/modules/paperwork";
import { assertInWorkspace } from "@/modules/records";

const body = z
  .object({
    expectedVersion: z.number().int().min(1),
    decision: z.enum(["approve", "decline"]),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

/** The owner approves or declines a tenant's request; the tenant gets the text shown with the button. */
export const POST = apiRoute({ params: ["workspaceId", "requestId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "consent_requests", params.requestId, params.workspaceId);
  return { body: { request: await decideConsentRequest(supabase, params.requestId, input, { correlationId }) } };
});
