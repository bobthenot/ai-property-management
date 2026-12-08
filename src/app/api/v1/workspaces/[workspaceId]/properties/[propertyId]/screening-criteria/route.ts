import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { getProperty } from "@/modules/records";
import { getCriteria, saveCriteria, type CriteriaSet } from "@/modules/screening";

const body = z.object({ criteria: z.object({}).passthrough() }).strict();

/** The property's screening criteria: the draft being edited and the published set. */
export const GET = apiRoute({ params: ["workspaceId", "propertyId"] }, async ({ supabase, params }) => {
  await getProperty(supabase, params.workspaceId, params.propertyId);
  return { body: await getCriteria(supabase, params.propertyId) };
});

/** Saves the draft. It is validated in full (including protected-attribute names) before it reaches the database. */
export const POST = apiRoute({ params: ["workspaceId", "propertyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body, { maxBytes: 32 * 1024 });
  await getProperty(supabase, params.workspaceId, params.propertyId);
  const set = input.criteria as unknown as CriteriaSet;
  if (!Array.isArray(set.criteria) || !Array.isArray(set.conditions) || !Array.isArray(set.requiredDocuments)) {
    return { status: 422, body: { error: { code: "invalid_criteria", details: { problems: [{ key: null, problem: "criteria, conditions and requiredDocuments must be lists" }] } } } };
  }
  return { body: { draft: await saveCriteria(supabase, params.propertyId, set, { correlationId }) } };
});
