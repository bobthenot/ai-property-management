import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { getProperty } from "@/modules/records";
import { publishCriteria } from "@/modules/screening";

const body = z.object({ setId: z.uuid() }).strict();

/** Publishes the draft: it is frozen, and new vacancies use it. */
export const POST = apiRoute({ params: ["workspaceId", "propertyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await getProperty(supabase, params.workspaceId, params.propertyId);
  return { body: { published: await publishCriteria(supabase, input.setId, { correlationId }) } };
});
