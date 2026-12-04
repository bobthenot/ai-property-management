import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { reversePayment } from "@/modules/money";
import { assertInWorkspace } from "@/modules/records";

const body = z.object({ expectedVersion: z.number().int().min(1), reason: z.string().trim().min(1).max(500) }).strict();

export const POST = apiRoute({ params: ["workspaceId", "tenancyId", "paymentId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "payments_received", params.paymentId, params.workspaceId);
  return { body: { payment: await reversePayment(supabase, params.paymentId, input, { correlationId }) } };
});
