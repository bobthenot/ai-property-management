import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { updateComplaint } from "@/modules/tenant-requests";

const body = z.object({ status: z.enum(["acknowledged", "resolved", "no_action"]), note: z.string().trim().min(1).max(500).nullable().optional() }).strict();

/** The owner moves a tenant's complaint on. */
export const POST = apiRoute({ params: ["workspaceId", "requestId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await updateComplaint(supabase, params.requestId, input.status, input.note ?? null, { correlationId });
  return { body: { ok: true } };
});
