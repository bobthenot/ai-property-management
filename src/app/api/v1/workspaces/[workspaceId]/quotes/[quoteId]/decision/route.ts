import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { decideCaseQuote } from "@/modules/cases";
import { assertInWorkspace } from "@/modules/records";

const body = z.object({ expectedVersion: z.number().int().min(1), decision: z.enum(["approve", "decline"]), note: z.string().trim().max(500).optional() }).strict();

/** A member (editor or above) approves or declines spending; checked in the database. */
export const POST = apiRoute({ params: ["workspaceId", "quoteId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "case_quotes", params.quoteId, params.workspaceId);
  await decideCaseQuote(supabase, params.quoteId, input, { correlationId });
  return { body: { ok: true } };
});
