import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { assertInWorkspace, recordBond } from "@/modules/records";

const body = z
  .object({
    amountMinor: z.number().int().min(1),
    status: z.enum(["held_not_lodged", "lodged", "claim_lodged", "refunded"]),
    reference: z.string().trim().max(80).optional(),
    lodgedOn: z.iso.date().optional(),
    note: z.string().trim().max(500).optional(),
    expectedVersion: z.number().int().min(1).nullable().optional(),
  })
  .strict();

export const POST = apiRoute({ params: ["workspaceId", "tenancyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "tenancies", params.tenancyId, params.workspaceId);
  return { body: { bond: await recordBond(supabase, params.tenancyId, input, { correlationId }) } };
});
