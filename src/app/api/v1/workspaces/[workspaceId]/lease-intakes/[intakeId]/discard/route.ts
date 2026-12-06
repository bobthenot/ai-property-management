import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { assertInWorkspace, discardLeaseIntake } from "@/modules/records";

const body = z.object({ expectedVersion: z.number().int().min(1) }).strict();

export const POST = apiRoute({ params: ["workspaceId", "intakeId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "lease_intakes", params.intakeId, params.workspaceId);
  return { body: { intake: await discardLeaseIntake(supabase, params.intakeId, input.expectedVersion, { correlationId }) } };
});
