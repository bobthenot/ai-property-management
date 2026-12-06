import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { assertInWorkspace, startLeaseIntake } from "@/modules/records";

const body = z
  .object({
    propertyId: z.uuid().nullable(),
    label: z.string().trim().max(120).optional(),
    jurisdictionCode: z.string().regex(/^[A-Z]{2}-[A-Z0-9]{1,3}$/).optional(),
    timezone: z.string().max(64).optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    amendsTenancyId: z.uuid().optional(),
  })
  .strict();

/** Start bringing in a lease: for an existing property, or creating a minimal one. */
export const POST = apiRoute({ params: ["workspaceId"], mutation: true }, async ({ request, supabase, params, correlationId, idempotencyKey }) => {
  const input = await readJson(request, body);
  // The database checks membership and role, and that the property (and any
  // amended tenancy) belong to this workspace; a foreign id is a 404.
  if (input.amendsTenancyId) await assertInWorkspace(supabase, "tenancies", input.amendsTenancyId, params.workspaceId, input.propertyId ?? undefined);
  const intake = await startLeaseIntake(supabase, params.workspaceId, input, { correlationId, idempotencyKey });
  return { status: 201, body: { intake } };
});
