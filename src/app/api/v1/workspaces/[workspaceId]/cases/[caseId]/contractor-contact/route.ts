import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { proposeContractorContact } from "@/modules/cases";
import { assertInWorkspace } from "@/modules/records";

const body = z.object({ contactId: z.uuid(), method: z.enum(["sms", "email"]), message: z.string().trim().min(1).max(1000) }).strict();

/** Proposes a message to a contractor. It is an outbound action awaiting approval; nothing is sent here. */
export const POST = apiRoute({ params: ["workspaceId", "caseId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "maintenance_cases", params.caseId, params.workspaceId);
  return { status: 201, body: await proposeContractorContact(supabase, params.caseId, input, { correlationId }) };
});
