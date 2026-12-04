import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { EXPENSE_CATEGORIES, recordExpense } from "@/modules/money";
import { getProperty } from "@/modules/records";

const body = z
  .object({
    tenancyId: z.uuid().nullable().optional(),
    category: z.enum(EXPENSE_CATEGORIES),
    payee: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(500),
    incurredOn: z.iso.date(),
    paidOn: z.iso.date().nullable().optional(),
    amountMinor: z.number().int().min(1).max(100_000_000_000),
    status: z.enum(["estimated", "recorded", "disputed"]),
  })
  .strict();

export const POST = apiRoute({ params: ["workspaceId", "propertyId"], mutation: true }, async ({ request, supabase, params, correlationId, idempotencyKey }) => {
  const input = await readJson(request, body);
  await getProperty(supabase, params.workspaceId, params.propertyId);
  return { status: 201, body: { expense: await recordExpense(supabase, params.propertyId, input, { correlationId, idempotencyKey }) } };
});
