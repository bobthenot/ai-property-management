import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { assertInWorkspace, endTenancy } from "@/modules/records";

const body = z.object({ expectedVersion: z.number().int().min(1), endedOn: z.iso.date(), reason: z.enum(["vacated", "agreement", "tribunal_order", "other"]) }).strict();

export const POST = apiRoute({ params: ["workspaceId", "tenancyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "tenancies", params.tenancyId, params.workspaceId);
  return { body: { tenancy: await endTenancy(supabase, params.tenancyId, input, { correlationId }) } };
});
