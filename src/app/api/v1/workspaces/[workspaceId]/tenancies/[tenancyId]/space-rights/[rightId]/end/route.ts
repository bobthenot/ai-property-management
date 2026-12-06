import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { DomainError } from "@/modules/governance";
import { assertInWorkspace, endSpaceRight } from "@/modules/records";

const body = z.object({ expectedVersion: z.number().int().min(1) }).strict();

export const POST = apiRoute({ params: ["workspaceId", "tenancyId", "rightId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "tenancy_space_rights", params.rightId, params.workspaceId);
  // The right must belong to the tenancy in the URL.
  const { data } = await supabase.from("tenancy_space_rights").select("id").eq("id", params.rightId).eq("tenancy_id", params.tenancyId).maybeSingle();
  if (!data) throw new DomainError(404, "not_found");
  return { body: { right: await endSpaceRight(supabase, params.rightId, input.expectedVersion, { correlationId }) } };
});
