import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { setCaseResponsibility } from "@/modules/cases";
import { assertInWorkspace } from "@/modules/records";

const body = z
  .object({
    expectedVersion: z.number().int().min(1),
    status: z.enum(["not_assessed", "proposed", "agreed", "disputed"]),
    party: z.enum(["landlord", "tenant", "shared", "third_party", "unknown"]).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const POST = apiRoute({ params: ["workspaceId", "caseId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "maintenance_cases", params.caseId, params.workspaceId);
  return { body: { case: await setCaseResponsibility(supabase, params.caseId, input, { correlationId }) } };
});
