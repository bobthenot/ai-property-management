import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { recordPayment } from "@/modules/money";
import { assertInWorkspace } from "@/modules/records";

const body = z
  .object({
    receivedOn: z.iso.date(),
    amountMinor: z.number().int().min(1).max(100_000_000_000),
    reference: z.string().trim().max(200).optional(),
    transactionId: z.string().trim().max(120).optional(),
    keepIfSimilar: z.boolean().optional(),
  })
  .strict();

/** Record money the owner received (observed, never implied by rent being due). */
export const POST = apiRoute({ params: ["workspaceId", "tenancyId"], mutation: true }, async ({ request, supabase, params, correlationId, idempotencyKey }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "tenancies", params.tenancyId, params.workspaceId);
  return { status: 201, body: { payment: await recordPayment(supabase, params.tenancyId, input, { correlationId, idempotencyKey }) } };
});
