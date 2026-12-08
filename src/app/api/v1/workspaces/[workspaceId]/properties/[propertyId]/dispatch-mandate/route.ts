import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { getDispatchMandate, setDispatchMandate } from "@/modules/cases";
import { getProperty } from "@/modules/records";

const body = z.object({ urgencies: z.array(z.enum(["urgent", "emergency"])).max(2) }).strict();

/** The owner's standing rule: which repair urgencies go out without a per-job approval. */
export const GET = apiRoute({ params: ["workspaceId", "propertyId"] }, async ({ supabase, params }) => {
  await getProperty(supabase, params.workspaceId, params.propertyId);
  return { body: { mandate: await getDispatchMandate(supabase, params.workspaceId, params.propertyId) } };
});

/** Grants or changes the rule; an empty list withdraws it, so every job waits for approval. */
export const POST = apiRoute({ params: ["workspaceId", "propertyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await getProperty(supabase, params.workspaceId, params.propertyId);
  return { body: { mandate: await setDispatchMandate(supabase, params.propertyId, input.urgencies, { correlationId }) } };
});
