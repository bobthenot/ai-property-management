import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { openCase } from "@/modules/cases";
import { getProperty } from "@/modules/records";

const body = z
  .object({
    requestId: z.uuid().optional(),
    title: z.string().trim().min(1).max(200).optional(),
    category: z.enum(["appliance", "plumbing", "electrical", "heating_cooling", "structure", "pest", "safety", "other"]).optional(),
    urgency: z.enum(["routine", "urgent", "emergency"]).optional(),
    summary: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

/** Open a maintenance case from a logged request, or from the owner's own report. */
export const POST = apiRoute({ params: ["workspaceId", "propertyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await getProperty(supabase, params.workspaceId, params.propertyId);
  return { status: 201, body: await openCase(supabase, params.propertyId, input, { correlationId }) };
});
