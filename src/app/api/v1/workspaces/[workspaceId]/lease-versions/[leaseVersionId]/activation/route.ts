import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { activateTenancy, assertInWorkspace, leaseActivationCheck } from "@/modules/records";

/** Why this agreement cannot be activated yet (empty when it can). */
export const GET = apiRoute({ params: ["workspaceId", "leaseVersionId"] }, async ({ supabase, params }) => {
  await assertInWorkspace(supabase, "lease_versions", params.leaseVersionId, params.workspaceId);
  return { body: await leaseActivationCheck(supabase, params.leaseVersionId) };
});

const body = z.object({ expectedTenancyVersion: z.number().int().min(1), scope: z.enum(["whole_property", "part"]).optional() }).strict();

/** Activate the tenancy (or accept an amendment). Atomic, idempotent, audited in the database. */
export const POST = apiRoute({ params: ["workspaceId", "leaseVersionId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "lease_versions", params.leaseVersionId, params.workspaceId);
  return { body: await activateTenancy(supabase, params.leaseVersionId, input, { correlationId }) };
});
