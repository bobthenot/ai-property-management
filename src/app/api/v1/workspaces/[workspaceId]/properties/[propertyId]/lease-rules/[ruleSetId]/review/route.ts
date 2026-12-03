import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { assertInPropertyScope, getProperty, reviewLeaseRules } from "@/modules/records";

const input = z
  .object({
    ruleKeys: z.array(z.string().regex(/^R\d{1,4}$/)).min(1).max(500),
    status: z.enum(["proposed", "verified", "rejected"]),
  })
  .strict();

export const POST = apiRoute({ params: ["workspaceId", "propertyId", "ruleSetId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const body = await readJson(request, input);
  await getProperty(supabase, params.workspaceId, params.propertyId);
  await assertInPropertyScope(supabase, "lease_rule_sets", params.ruleSetId, params.workspaceId, params.propertyId);
  const changed = await reviewLeaseRules(supabase, { ruleSetId: params.ruleSetId, ...body }, { correlationId });
  return { body: { changed } };
});
