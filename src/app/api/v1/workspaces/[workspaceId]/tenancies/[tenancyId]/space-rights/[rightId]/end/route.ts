import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { assertInWorkspace, endSpaceRight } from "@/modules/records";

const body = z.object({ expectedVersion: z.number().int().min(1) }).strict();

export const POST = apiRoute({ params: ["workspaceId", "tenancyId", "rightId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "tenancy_space_rights", params.rightId, params.workspaceId);
  return { body: { right: await endSpaceRight(supabase, params.rightId, input.expectedVersion, { correlationId }) } };
});
