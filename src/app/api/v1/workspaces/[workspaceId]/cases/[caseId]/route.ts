import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { updateCase } from "@/modules/cases";
import { assertInWorkspace } from "@/modules/records";

const body = z
  .object({
    expectedVersion: z.number().int().min(1),
    title: z.string().trim().min(1).max(200).optional(),
    urgency: z.enum(["routine", "urgent", "emergency"]).optional(),
    spaceIds: z.array(z.uuid()).max(20).optional(),
    repairStatus: z.enum(["reported", "triaged", "awaiting_quote", "awaiting_approval", "approved", "scheduled", "completed", "closed", "cancelled"]).optional(),
    completedOn: z.iso.date().optional(),
  })
  .strict();

export const PATCH = apiRoute({ params: ["workspaceId", "caseId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "maintenance_cases", params.caseId, params.workspaceId);
  return { body: { case: await updateCase(supabase, params.caseId, input, { correlationId }) } };
});
