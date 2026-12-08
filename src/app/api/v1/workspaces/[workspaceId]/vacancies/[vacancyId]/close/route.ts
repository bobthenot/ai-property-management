import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { closeVacancy } from "@/modules/screening";

const body = z.object({ status: z.enum(["closed", "filled"]) }).strict();

/** Closes the vacancy; everyone still waiting gets the same "no longer available" notice. */
export const POST = apiRoute({ params: ["workspaceId", "vacancyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await closeVacancy(supabase, params.vacancyId, input.status, { correlationId });
  return { body: { ok: true } };
});
