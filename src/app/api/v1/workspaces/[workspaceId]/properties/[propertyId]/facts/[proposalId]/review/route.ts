import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { assertInPropertyScope, getProperty, reviewFactProposal } from "@/modules/records";

const input = z
  .object({
    expectedVersion: z.number().int().min(1),
    decision: z.enum(["verify", "correct", "reject", "confirm_absent"]),
    value: z.unknown().optional(),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const POST = apiRoute({ params: ["workspaceId", "propertyId", "proposalId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const body = await readJson(request, input);
  const property = await getProperty(supabase, params.workspaceId, params.propertyId);
  await assertInPropertyScope(supabase, "fact_proposals", params.proposalId, params.workspaceId, params.propertyId);
  const result = await reviewFactProposal(
    supabase,
    { proposalId: params.proposalId, ...body, currency: property.currency },
    { correlationId },
  );
  return { body: result };
});
