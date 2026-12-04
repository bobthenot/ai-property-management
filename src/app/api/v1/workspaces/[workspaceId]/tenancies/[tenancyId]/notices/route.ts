import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { assertInWorkspace, recordTenancyNotice } from "@/modules/records";

const body = z.object({ givenBy: z.enum(["landlord", "tenant"]), givenOn: z.iso.date(), endsOn: z.iso.date(), reason: z.string().trim().max(500).optional() }).strict();

export const POST = apiRoute({ params: ["workspaceId", "tenancyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "tenancies", params.tenancyId, params.workspaceId);
  return { status: 201, body: { notice: await recordTenancyNotice(supabase, params.tenancyId, input, { correlationId }) } };
});
