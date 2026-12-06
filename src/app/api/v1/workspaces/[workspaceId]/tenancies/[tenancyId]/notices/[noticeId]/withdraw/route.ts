import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { assertInWorkspace, withdrawTenancyNotice } from "@/modules/records";

const body = z.object({ expectedVersion: z.number().int().min(1) }).strict();

export const POST = apiRoute({ params: ["workspaceId", "tenancyId", "noticeId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "tenancy_notices", params.noticeId, params.workspaceId);
  return { body: { notice: await withdrawTenancyNotice(supabase, params.noticeId, input.expectedVersion, { correlationId }) } };
});
