import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { recordCaseQuote } from "@/modules/cases";
import { assertInWorkspace } from "@/modules/records";

const body = z
  .object({
    contractorPartyId: z.uuid(),
    amountMinor: z.number().int().min(1).max(100_000_000_000),
    scope: z.string().trim().min(1).max(500),
    receivedOn: z.iso.date(),
    validUntil: z.iso.date().optional(),
  })
  .strict();

export const POST = apiRoute({ params: ["workspaceId", "caseId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "maintenance_cases", params.caseId, params.workspaceId);
  return { status: 201, body: { quote: await recordCaseQuote(supabase, params.caseId, input, { correlationId }) } };
});
