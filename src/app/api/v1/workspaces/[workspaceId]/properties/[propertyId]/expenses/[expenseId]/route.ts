import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { updateExpense } from "@/modules/money";
import { assertInWorkspace } from "@/modules/records";

const body = z
  .object({
    expectedVersion: z.number().int().min(1),
    status: z.enum(["estimated", "recorded", "disputed", "void"]).optional(),
    paidOn: z.iso.date().optional(),
  })
  .strict();

export const PATCH = apiRoute({ params: ["workspaceId", "propertyId", "expenseId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "expenses", params.expenseId, params.workspaceId, params.propertyId);
  return { body: { expense: await updateExpense(supabase, params.expenseId, input, { correlationId }) } };
});
