import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { decideAction } from "@/modules/cases";
import { assertInWorkspace } from "@/modules/records";

const body = z
  .object({
    expectedVersion: z.number().int().min(1),
    decision: z.enum(["approve", "reject", "revoke"]),
    payloadSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

/** Approve exactly what was shown (payload hash), reject, or revoke an approval not yet used. */
export const POST = apiRoute({ params: ["workspaceId", "actionId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "outbound_actions", params.actionId, params.workspaceId);
  return { body: { action: await decideAction(supabase, params.actionId, input, { correlationId }) } };
});
