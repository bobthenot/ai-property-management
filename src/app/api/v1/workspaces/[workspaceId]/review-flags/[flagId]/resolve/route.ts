import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { resolveReviewFlag } from "@/modules/cases";
import { assertInWorkspace } from "@/modules/records";

const body = z.object({ expectedVersion: z.number().int().min(1) }).strict();

/** Marks an Inbox item from the texting agents (a review flag or a landlord follow-up) done. */
export const POST = apiRoute({ params: ["workspaceId", "flagId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "review_flags", params.flagId, params.workspaceId);
  return { body: { flag: await resolveReviewFlag(supabase, params.flagId, input.expectedVersion, { correlationId }) } };
});
